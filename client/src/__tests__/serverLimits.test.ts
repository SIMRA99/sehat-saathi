import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../server/app';
import { readLimit } from '../../../server/security';

const closers: Array<() => Promise<void>> = [];

async function startTestServer(opts: Parameters<typeof createApp>[0]) {
  const server = http.createServer(createApp(opts));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  closers.push(() => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  return `http://127.0.0.1:${port}`;
}

const noFetch: typeof fetch = async () => new Response('{}', { status: 500 });
const baseEnv = { STT_URL: '', LLM_PROVIDER: 'none' };

function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

describe('server daily caps and demo passcode', () => {
  afterEach(async () => {
    while (closers.length) await closers.pop()!();
  });

  it('parses limit env values with sensible fallbacks', () => {
    expect(readLimit(undefined, 2000)).toBe(2000);
    expect(readLimit('', 2000)).toBe(2000);
    expect(readLimit(' 5 ', 2000)).toBe(5);
    expect(readLimit('0', 2000)).toBe(0);
    expect(readLimit('-1', 2000)).toBe(2000);
    expect(readLimit('abc', 2000)).toBe(2000);
  });

  it('returns 429 daily_limit once a route cap is reached and resets after 24h', async () => {
    let t = 1_000_000;
    const base = await startTestServer({ env: { ...baseEnv, DAILY_LIMIT_CHAT: '2' }, fetchImpl: noFetch, now: () => t });
    for (let i = 0; i < 2; i++) {
      const r = await postJson(`${base}/api/chat`, {});
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ status: 'key_not_set' });
    }
    const blocked = await postJson(`${base}/api/chat`, {});
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ status: 'daily_limit' });

    // Other routes have their own caps.
    const tts = await postJson(`${base}/api/tts`, { text: 'hi', lang: 'en-IN' });
    expect(tts.status).toBe(503);

    t += 24 * 60 * 60 * 1000;
    const again = await postJson(`${base}/api/chat`, {});
    expect(again.status).toBe(200);
  });

  it('caps TTS, STT and photo routes independently', async () => {
    const base = await startTestServer({
      env: { ...baseEnv, DAILY_LIMIT_TTS: '1', DAILY_LIMIT_STT: '1', DAILY_LIMIT_PHOTO: '0' },
      fetchImpl: noFetch,
    });
    expect((await postJson(`${base}/api/tts`, { text: 'hi', lang: 'en-IN' })).status).toBe(503);
    expect((await postJson(`${base}/api/tts`, { text: 'hi', lang: 'en-IN' })).status).toBe(429);

    const wav = () => fetch(`${base}/api/stt?lang=hi`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array([1, 2, 3]) });
    expect((await wav()).status).toBe(503);
    const sttBlocked = await wav();
    expect(sttBlocked.status).toBe(429);
    expect(await sttBlocked.json()).toEqual({ status: 'daily_limit' });

    const photo = await postJson(`${base}/api/read-photo`, {});
    expect(photo.status).toBe(429);
  });

  it('leaves /api unchanged when DEMO_PASSCODE is unset', async () => {
    const base = await startTestServer({ env: baseEnv, fetchImpl: noFetch });
    expect((await postJson(`${base}/api/chat`, {})).status).toBe(200);
  });

  it('requires x-demo-pass header or ?pass= when DEMO_PASSCODE is set, except /api/health', async () => {
    const base = await startTestServer({ env: { ...baseEnv, DEMO_PASSCODE: 'open-sesame' }, fetchImpl: noFetch });

    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);

    const missing = await postJson(`${base}/api/chat`, {});
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ status: 'passcode_required' });

    expect((await postJson(`${base}/api/chat`, {}, { 'x-demo-pass': 'wrong' })).status).toBe(401);
    expect((await postJson(`${base}/api/chat`, {}, { 'x-demo-pass': 'open-sesame' })).status).toBe(200);
    expect((await postJson(`${base}/api/chat?pass=open-sesame`, {})).status).toBe(200);
    expect((await postJson(`${base}/api/chat?pass=nope`, {})).status).toBe(401);
  });

  it('answers 404 for a missing /assets file instead of the page', async () => {
    const base = await startTestServer({ env: baseEnv, fetchImpl: noFetch, clientDir: '.' });
    const res = await fetch(`${base}/assets/index-gone.js`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type') ?? '').not.toContain('text/html');
  });
});
