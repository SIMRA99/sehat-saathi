import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { buildId, stampServiceWorker, BUILD_PLACEHOLDER } from '../pwa/buildId';
import { shouldReload } from '../pwa/swRegister';

const SW_PATH = fileURLToPath(new URL('../../public/sw.js', import.meta.url));
const ORIGIN = 'https://saathi.test';

const closers: Array<() => Promise<void>> = [];

async function startTestServer(opts: Parameters<typeof createApp>[0]) {
  const server = http.createServer(createApp(opts));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  closers.push(() => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

type CacheMap = Map<string, Map<string, Response>>;
type Req = { method: string; url: string; mode: string };

/** A same-origin answer as the browser hands it to the worker: Node's own Response says 'default'. */
const basic = (res: Response): Response => Object.defineProperty(res, 'type', { value: 'basic' });
const html = (text: string, status = 200) =>
  basic(new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } }));
const plain = (text: string, type = 'text/plain') => basic(new Response(text, { headers: { 'content-type': type } }));
const req = (path: string, mode = 'navigate'): Req => ({ method: 'GET', url: ORIGIN + path, mode });

function seedCaches(seed: Record<string, Record<string, Response>> = {}): CacheMap {
  const store: CacheMap = new Map();
  for (const [name, entries] of Object.entries(seed)) store.set(name, new Map(Object.entries(entries)));
  return store;
}

function loadWorker(build = 'test-1', seed?: Record<string, Record<string, Response>>, shared?: CacheMap) {
  const source = stampServiceWorker(fs.readFileSync(SW_PATH, 'utf8'), build);
  const store: CacheMap = shared ?? seedCaches(seed);
  const caches = {
    async open(name: string) {
      if (!store.has(name)) store.set(name, new Map());
      const entries = store.get(name)!;
      return {
        async match(key: string) {
          return entries.get(key)?.clone();
        },
        async put(key: string, res: Response) {
          entries.set(key, res);
        },
      };
    },
    async keys() {
      return [...store.keys()];
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    addEventListener(type: string, fn: (e: unknown) => void) {
      handlers[type] = fn;
    },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
    location: { origin: ORIGIN },
  };
  const net: { fetch: (r: string | Req, init?: unknown) => Promise<Response> } = {
    fetch: async () => {
      throw new Error('network down');
    },
  };
  const fetchSpy = vi.fn((...a: [string | Req, unknown?]) => net.fetch(...a));
  const context = vm.createContext({ self, caches, fetch: fetchSpy, URL, Response, Promise, console });
  vm.runInContext(source, context);
  const strategyFor = vm.runInContext('strategyFor', context) as (m: string, h: string, mode: string, o: string) => string;

  async function dispatch(type: string, extra: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    const event = {
      ...extra,
      waitUntil(p: Promise<unknown>) {
        waits.push(p);
      },
      respondWith(p: Promise<Response>) {
        responded = p;
      },
    };
    handlers[type](event);
    // The worker may ask for more time after its answer is ready (the background refresh).
    await (responded as Promise<Response> | undefined)?.catch(() => {});
    await Promise.all(waits);
    return { responded };
  }

  return { store, self, net, fetchSpy, strategyFor, dispatch };
}

describe('service worker strategy', () => {
  it.each([
    ['GET', '/api/chat', 'cors', 'bypass'],
    ['GET', '/api', 'cors', 'bypass'],
    ['GET', '/voice/turn', 'cors', 'bypass'],
    ['GET', '/voice/progress/x/answer', 'cors', 'bypass'],
    ['POST', '/', 'navigate', 'bypass'],
    ['GET', '/sw.js', 'cors', 'bypass'],
    ['GET', '/', 'navigate', 'page'],
    ['GET', '/family', 'navigate', 'page'],
    ['GET', '/favicon.svg', 'navigate', 'bypass'],
    ['GET', '/assets/index-abc123.js', 'cors', 'asset'],
    ['GET', '/icons/icon-192.png', 'no-cors', 'static'],
    ['GET', '/manifest.webmanifest', 'cors', 'static'],
    ['GET', '/apiary', 'cors', 'static'],
  ])('%s %s (%s) is %s', (method, path, mode, expected) => {
    const { strategyFor } = loadWorker();
    expect(strategyFor(method, ORIGIN + path, mode, ORIGIN)).toBe(expected);
  });

  it('leaves another origin to the browser', () => {
    const { strategyFor } = loadWorker();
    expect(strategyFor('GET', 'https://other.test/x.js', 'cors', ORIGIN)).toBe('bypass');
  });
});

describe('service worker fetching', () => {
  it('does not answer or store /api/ and /voice/ requests', async () => {
    const w = loadWorker();
    const a = await w.dispatch('fetch', { request: req('/api/chat', 'cors') });
    const b = await w.dispatch('fetch', { request: req('/voice/turn', 'cors') });
    expect(a.responded).toBeUndefined();
    expect(b.responded).toBeUndefined();
    expect(w.fetchSpy).not.toHaveBeenCalled();
    expect(w.store.size).toBe(0);
  });

  it('fetches a page from the network first and replaces the saved copy', async () => {
    const w = loadWorker('test-1', { 'saathi-test-1': { '/': html('old') } });
    w.net.fetch = async () => html('new');
    const { responded } = await w.dispatch('fetch', { request: req('/') });
    expect(await (await responded)!.text()).toBe('new');
    expect(await w.store.get('saathi-test-1')!.get('/')!.text()).toBe('new');
  });

  it('serves the saved page when offline', async () => {
    const w = loadWorker('test-1', { 'saathi-test-1': { '/': html('saved') } });
    const { responded } = await w.dispatch('fetch', { request: req('/family') });
    expect(await (await responded)!.text()).toBe('saved');
  });

  it('gives an error response when offline with nothing saved', async () => {
    const w = loadWorker();
    const { responded } = await w.dispatch('fetch', { request: req('/') });
    expect((await responded)!.type).toBe('error');
  });

  it('serves the saved page while the server restarts', async () => {
    const w = loadWorker('test-1', { 'saathi-test-1': { '/': html('saved') } });
    w.net.fetch = async () => html('bad gateway', 502);
    const { responded } = await w.dispatch('fetch', { request: req('/') });
    expect(await (await responded)!.text()).toBe('saved');
  });

  it('returns the 502 when the server restarts and nothing is saved', async () => {
    const w = loadWorker();
    w.net.fetch = async () => html('bad gateway', 502);
    const { responded } = await w.dispatch('fetch', { request: req('/') });
    expect((await responded)!.status).toBe(502);
  });

  it('does not save a non-HTML answer to a navigation as the page', async () => {
    const w = loadWorker();
    w.net.fetch = async () => plain('{}', 'application/json');
    await w.dispatch('fetch', { request: req('/family') });
    expect(w.store.get('saathi-test-1')?.has('/') ?? false).toBe(false);
  });

  it('fetches a built file once and then serves it from the cache', async () => {
    const w = loadWorker();
    w.net.fetch = async () => plain('console.log(1)', 'text/javascript');
    const first = await w.dispatch('fetch', { request: req('/assets/app-1.js', 'cors') });
    const second = await w.dispatch('fetch', { request: req('/assets/app-1.js', 'cors') });
    expect(w.fetchSpy).toHaveBeenCalledTimes(1);
    expect(await (await first.responded)!.text()).toBe(await (await second.responded)!.text());
  });

  it('does not save a missing built file that was answered with HTML', async () => {
    const w = loadWorker();
    w.net.fetch = async () => html('<html>page</html>');
    await w.dispatch('fetch', { request: req('/assets/gone.js', 'cors') });
    expect(w.store.get('saathi-test-1')?.has(ORIGIN + '/assets/gone.js') ?? false).toBe(false);
  });

  it('serves a static file from the saved copy and refreshes it in the background', async () => {
    const key = ORIGIN + '/icons/icon-192.png';
    const w = loadWorker('test-1', { 'saathi-test-1': { [key]: plain('old icon') } });
    w.net.fetch = async () => plain('new icon');
    const { responded } = await w.dispatch('fetch', { request: req('/icons/icon-192.png', 'no-cors') });
    expect(await (await responded)!.text()).toBe('old icon');
    expect(await w.store.get('saathi-test-1')!.get(key)!.text()).toBe('new icon');
  });
});

describe('service worker lifecycle', () => {
  it('installs even when every precache request fails', async () => {
    const w = loadWorker();
    await w.dispatch('install');
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  it('saves the page shell on install when the network works', async () => {
    const w = loadWorker();
    w.net.fetch = async () => html('shell');
    await w.dispatch('install');
    expect(w.store.get('saathi-test-1')!.has('/')).toBe(true);
  });

  it('deletes older Saathi caches, keeps other apps\u2019 caches and claims the pages', async () => {
    const w = loadWorker('test-1', { 'saathi-v1': {}, 'saathi-old': {}, 'saathi-test-1': {}, 'other-cache': {} });
    await w.dispatch('activate');
    expect([...w.store.keys()]).toEqual(['saathi-test-1', 'other-cache']);
    expect(w.self.clients.claim).toHaveBeenCalled();
  });

  it('answers the build question', async () => {
    const w = loadWorker();
    const postMessage = vi.fn();
    await w.dispatch('message', { data: { type: 'saathi-build' }, ports: [{ postMessage }] });
    expect(postMessage).toHaveBeenCalledWith({ build: 'test-1' });
  });

  it('uses a new cache name for each build and removes the old one', async () => {
    const shared: CacheMap = new Map();
    const a = loadWorker('a-1', undefined, shared);
    a.net.fetch = async () => html('shell');
    await a.dispatch('install');
    const b = loadWorker('b-2', undefined, shared);
    b.net.fetch = async () => html('shell');
    await b.dispatch('install');
    await b.dispatch('activate');
    expect([...shared.keys()]).toEqual(['saathi-b-2']);
  });
});

describe('build id', () => {
  it('formats the time in India', () => {
    expect(buildId(new Date('2026-12-13T10:42:33Z'))).toBe('20261213-161233');
    expect(buildId(new Date('2026-12-13T20:00:00Z'))).toBe('20261214-013000');
  });

  it('differs between times and has a fixed shape', () => {
    const a = buildId(new Date('2026-12-13T10:42:33Z'));
    const b = buildId(new Date('2026-12-13T10:42:34Z'));
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\d{8}-\d{6}$/);
  });

  it('stamps the worker and refuses a missing placeholder or a bad id', () => {
    const source = fs.readFileSync(SW_PATH, 'utf8');
    expect(source).toContain(BUILD_PLACEHOLDER);
    expect(stampServiceWorker(source, 'x-1')).not.toContain(BUILD_PLACEHOLDER);
    expect(() => stampServiceWorker('const a = 1;', 'x-1')).toThrow('sw.js has no __BUILD_ID__ placeholder');
    expect(() => stampServiceWorker(source, "a'b")).toThrow();
    expect(() => stampServiceWorker(source, 'a b')).toThrow();
  });
});

describe('shouldReload', () => {
  it('reloads only for a different, real build not already reloaded for', () => {
    expect(shouldReload('a', 'a', null)).toBe(false);
    expect(shouldReload('a', 'b', null)).toBe(true);
    expect(shouldReload('a', 'b', 'b')).toBe(false);
    for (const bad of [undefined, '', 42, '__BUILD_ID__']) expect(shouldReload('a', bad, null)).toBe(false);
  });
});

describe('server caching headers', () => {
  const noFetch: typeof fetch = async () => new Response('{}', { status: 500 });
  const env = { STT_URL: '', LLM_PROVIDER: 'none' };

  it('tells the browser to recheck the worker and manifest every time', async () => {
    const clientDir = fileURLToPath(new URL('../../public', import.meta.url));
    const base = await startTestServer({ env, fetchImpl: noFetch, clientDir });
    expect((await fetch(`${base}/sw.js`)).headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(`${base}/manifest.webmanifest`)).headers.get('cache-control')).toBe('no-cache');
  });

  it('tells the browser to recheck the page every time', async () => {
    const clientDir = fileURLToPath(new URL('../..', import.meta.url));
    const base = await startTestServer({ env, fetchImpl: noFetch, clientDir });
    const res = await fetch(`${base}/`);
    const cc = res.headers.get('cache-control') ?? '';
    expect(res.status).toBe(200);
    expect(cc).toContain('max-age=0');
    expect(cc).not.toContain('immutable');
  });
});
