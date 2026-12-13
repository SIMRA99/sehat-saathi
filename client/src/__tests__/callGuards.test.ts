import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { createDailyCap, hasSameOriginProof } from '../../../server/security';

const closers: Array<() => Promise<void>> = [];

const ENV = {
  STT_URL: '', LLM_PROVIDER: 'none',
  PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000',
  RENDER_EXTERNAL_URL: 'https://saathi.example.com',
  CALL_FAMILY_NUMBER: '+919000000000', CALL_GUARDIAN_NUMBER: '+919000000001', CALL_HELPLINE_NUMBER: '+919000000002',
};

interface Reply {
  status: number;
  text: string;
  headers: http.IncomingHttpHeaders;
  json: () => Record<string, unknown>;
}

// node:http rather than global fetch, so the test decides exactly which headers go out.
function rawRequest(base: string, method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  let req!: http.ClientRequest;
  const done = new Promise<Reply>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    req = http.request(
      `${base}${path}`,
      { method, agent: false, headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode ?? 0, text, headers: res.headers, json: () => JSON.parse(text) as Record<string, unknown> });
        });
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
  return { req, done };
}

const send = (base: string, method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
  rawRequest(base, method, path, headers, body).done;

async function listen(app: http.RequestListener) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  closers.push(() => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
  return `http://127.0.0.1:${port}`;
}

async function startApp(env: Record<string, string> = {}, status: () => number = () => 201) {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: status() }));
  const clock = { t: Date.UTC(2026, 0, 5, 6, 0, 0) };
  const base = await listen(createApp({ env: { ...ENV, ...env }, fetchImpl, now: () => clock.t }));
  return { base, fetchImpl, clock, origin: { origin: base } };
}

afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

describe('phone routes need proof the app sent the request', () => {
  const phoneRoutes: Array<[string, unknown]> = [
    ['/api/call', { role: 'family', name: 'Amma' }],
    ['/api/fasttrack', { phone: '+919000000003', lang: 'en' }],
    ['/api/daily-calls', { phone: '+919000000003', times: ['08:00'] }],
    ['/api/daily-calls/test', { phone: '+919000000003' }],
    ['/api/daily-calls/status', { phone: '+919000000003' }],
    ['/api/daily-calls/remove', { phone: '+919000000003' }],
  ];

  it('refuses a header-less POST to every phone route and never calls the phone service', async () => {
    const { base, fetchImpl } = await startApp();
    for (const [path, body] of phoneRoutes) {
      const r = await send(base, 'POST', path, {}, body);
      expect(r.status, path).toBe(403);
      expect(r.json()).toEqual({ status: 'forbidden' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('lets the phone-placing POSTs through with a matching Origin', async () => {
    const { base, fetchImpl, origin } = await startApp();
    const bodies: unknown[] = [{ role: 'family', name: 'Amma' }, { phone: '+919000000003', lang: 'en' }, { phone: '+919000000003' }];
    const paths = ['/api/call', '/api/fasttrack', '/api/daily-calls/test'];
    for (const [i, path] of paths.entries()) {
      const r = await send(base, 'POST', path, origin, bodies[i]);
      expect(r.status, path).toBe(200);
      expect(r.json().status).toBe('ok');
      expect(fetchImpl).toHaveBeenCalledTimes(i + 1);
      expect(String(fetchImpl.mock.calls[i][0])).toMatch(/^https:\/\/api\.plivo\.com\/v1\/Account\/MAXXXX\/Call\//);
    }
  });

  it('accepts Sec-Fetch-Site: same-origin alone', async () => {
    const { base } = await startApp();
    const r = await send(base, 'POST', '/api/call', { 'sec-fetch-site': 'same-origin' }, { role: 'guardian', name: 'Amma' });
    expect(r.status).toBe(200);
    expect(r.json().status).toBe('ok');
  });

  it('accepts a matching Referer alone', async () => {
    const { base } = await startApp();
    const r = await send(base, 'POST', '/api/call', { referer: `${base}/` }, { role: 'helpline', name: 'Amma' });
    expect(r.status).toBe(200);
    expect(r.json().status).toBe('ok');
  });

  it('refuses Sec-Fetch-Site: same-site alone', async () => {
    const { base } = await startApp();
    const r = await send(base, 'POST', '/api/call', { 'sec-fetch-site': 'same-site' }, { role: 'family' });
    expect(r.status).toBe(403);
  });

  it('refuses Sec-Fetch-Site: cross-site even with a matching Origin', async () => {
    const { base, origin } = await startApp();
    const r = await send(base, 'POST', '/api/call', { ...origin, 'sec-fetch-site': 'cross-site' }, { role: 'family' });
    expect(r.status).toBe(403);
  });

  it('refuses a foreign Origin even with Sec-Fetch-Site: same-origin', async () => {
    const { base } = await startApp();
    const r = await send(base, 'POST', '/api/call', { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }, { role: 'family' });
    expect(r.status).toBe(403);
  });

  it('refuses a foreign Referer alone', async () => {
    const { base } = await startApp();
    const r = await send(base, 'POST', '/api/call', { referer: 'https://evil.example/x' }, { role: 'family' });
    expect(r.status).toBe(403);
  });

  it('keeps Plivo webhooks working with no browser headers', async () => {
    const { base, fetchImpl, origin } = await startApp();
    const call = await send(base, 'POST', '/api/call', origin, { role: 'family', name: 'Amma' });
    expect(call.json().status).toBe('ok');
    const answerUrl = (JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)) as { answer_url: string }).answer_url;

    const answer = await send(base, 'POST', new URL(answerUrl).pathname);
    expect(answer.status).toBe(200);
    expect(String(answer.headers['content-type'])).toContain('xml');
    expect(answer.text).toContain('Amma');

    const incoming = await send(base, 'POST', '/voice/incoming');
    expect(incoming.status).toBe(200);
    expect(String(incoming.headers['content-type'])).toContain('xml');
    expect(incoming.text).toContain('call 112');

    expect((await send(base, 'POST', '/voice/hangup')).status).toBe(200);

    const unknown = await send(base, 'POST', '/voice/answer/made-up');
    expect(unknown.status).toBe(200);
    expect(unknown.text).toContain('<Hangup/>');

    const ft = await send(base, 'POST', '/voice/fasttrack/answer/made-up');
    expect(ft.status).toBe(200);
    expect(ft.text).toContain('<Hangup/>');

    const daily = await send(base, 'POST', '/voice/daily/made-up/480');
    expect(daily.status).toBe(200);
    expect(String(daily.headers['content-type'])).toContain('xml');
  });

  it('leaves the other routes as they were with no headers at all', async () => {
    const { base } = await startApp();
    const health = await send(base, 'GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.json().ok).toBe(true);

    const chat = await send(base, 'POST', '/api/chat', {}, {});
    expect(chat.status).toBe(200);
    expect(chat.json()).toEqual({ status: 'key_not_set' });

    const poll = await send(base, 'GET', '/api/fasttrack/made-up');
    expect(poll.status).toBe(404);
    expect(poll.json()).toEqual({ status: 'gone' });
  });
});

describe('hasSameOriginProof', () => {
  const host = 'saathi.example.com';

  it('is false with no browser headers', () => {
    expect(hasSameOriginProof({ headers: { host } })).toBe(false);
  });

  it('is true for a matching Origin', () => {
    expect(hasSameOriginProof({ headers: { host, origin: `https://${host}` } })).toBe(true);
  });

  it('is false for an Origin that does not match', () => {
    expect(hasSameOriginProof({ headers: { host, origin: 'https://evil.example' } })).toBe(false);
  });

  it('is true for Sec-Fetch-Site same-origin in any case, false for same-site, none and cross-site', () => {
    expect(hasSameOriginProof({ headers: { host, 'sec-fetch-site': 'Same-Origin' } })).toBe(true);
    expect(hasSameOriginProof({ headers: { host, 'sec-fetch-site': 'same-site' } })).toBe(false);
    expect(hasSameOriginProof({ headers: { host, 'sec-fetch-site': 'none' } })).toBe(false);
    expect(hasSameOriginProof({ headers: { host, 'sec-fetch-site': 'cross-site', origin: `https://${host}` } })).toBe(false);
  });

  it('is true for a matching Referer alone and false for another one', () => {
    expect(hasSameOriginProof({ headers: { host, referer: `https://${host}/page` } })).toBe(true);
    expect(hasSameOriginProof({ headers: { host, referer: 'https://evil.example/x' } })).toBe(false);
  });

  it('prefers x-forwarded-host over host', () => {
    const headers = { host: 'internal:10000', 'x-forwarded-host': host, origin: `https://${host}` };
    expect(hasSameOriginProof({ headers })).toBe(true);
    expect(hasSameOriginProof({ headers: { host, 'x-forwarded-host': 'other.example', origin: `https://${host}` } })).toBe(false);
  });
});

describe('daily caps count what really happened', () => {
  it('does not count calls the phone service refused', async () => {
    let n = 0;
    const { base, fetchImpl, clock, origin } = await startApp({ DAILY_LIMIT_CALLS: '2' }, () => (++n <= 5 ? 500 : 201));
    const call = () => {
      clock.t += 11 * 60_000;
      return send(base, 'POST', '/api/call', origin, { role: 'family', name: 'Amma' });
    };
    for (let i = 0; i < 5; i++) {
      const r = await call();
      expect(r.status).toBe(200);
      expect(r.json()).toEqual({ status: 'error' });
    }
    for (let i = 0; i < 2; i++) expect((await call()).json()).toEqual({ status: 'ok' });

    const calls = fetchImpl.mock.calls.length;
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toEqual({ status: 'daily_limit' });
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(fetchImpl).toHaveBeenCalledTimes(calls);

    clock.t += 24 * 60 * 60_000;
    expect((await call()).json()).toEqual({ status: 'ok' });
  });

  it('does not count requests refused before the provider', async () => {
    const { base, clock, origin } = await startApp({ DAILY_LIMIT_CALLS: '1' });
    for (let i = 0; i < 3; i++) {
      clock.t += 11 * 60_000;
      expect((await send(base, 'POST', '/api/call', origin, { role: 'stranger' })).status).toBe(400);
    }
    expect((await send(base, 'POST', '/api/call', {}, { role: 'family' })).status).toBe(403);
    clock.t += 11 * 60_000;
    expect((await send(base, 'POST', '/api/call', origin, { role: 'family', name: 'Amma' })).json()).toEqual({ status: 'ok' });
  });

  it('does not count a refused registration call', async () => {
    let n = 0;
    const { base, clock, origin } = await startApp({ DAILY_LIMIT_REGISTER_CALLS: '1' }, () => (++n === 1 ? 400 : 201));
    const ask = (phone: string) => {
      clock.t += 11 * 60_000;
      return send(base, 'POST', '/api/fasttrack', origin, { phone, lang: 'en' });
    };
    expect((await ask('+919000000003')).json()).toEqual({ status: 'error' });
    const ok = (await ask('+919000000003')).json();
    expect(ok.status).toBe('ok');
    expect(ok).toHaveProperty('id');
    const blocked = await ask('+919000000004');
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toEqual({ status: 'daily_limit' });
  });

  it('stops failures hammering the provider once the attempt limit is reached', async () => {
    const { base, fetchImpl, clock, origin } = await startApp({ DAILY_LIMIT_CALLS: '1' }, () => 500);
    const call = () => {
      clock.t += 11 * 60_000;
      return send(base, 'POST', '/api/call', origin, { role: 'family', name: 'Amma' });
    };
    // maxAttempts is the larger of 3 * 1 and 1 + 20.
    for (let i = 0; i < 21; i++) expect((await call()).json()).toEqual({ status: 'error' });
    const blocked = await call();
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toEqual({ status: 'daily_limit' });
    expect(fetchImpl).toHaveBeenCalledTimes(21);
  });
});

describe('createDailyCap on its own', () => {
  async function capApp(options: { max: number; maxAttempts?: number }) {
    const clock = { t: Date.UTC(2026, 0, 5, 6, 0, 0) };
    const gate = { entered: () => {}, release: Promise.resolve(), result: 'ok' };
    const hang = { entered: () => {} };
    const app = express();
    app.post('/x', express.json(), createDailyCap({ ...options, now: () => clock.t }), async (req, res) => {
      const reply = (req.body as { reply?: string }).reply;
      if (reply === 'error') return void res.json({ status: 'error' });
      if (reply === 'key') return void res.json({ status: 'key_not_set' });
      if (reply === 'bad') return void res.status(400).json({ status: 'error' });
      if (reply === 'audio') return void res.status(200).type('audio/wav').send(Buffer.from('RIFF'));
      if (reply === 'hang') return void hang.entered();
      if (reply === 'wait') {
        gate.entered();
        await gate.release;
        return void res.json({ status: gate.result });
      }
      res.json({ status: 'ok' });
    });
    const base = await listen(app);
    return { base, clock, gate, hang, post: (reply: string) => send(base, 'POST', '/x', {}, { reply }) };
  }

  it('counts only the answers that succeeded', async () => {
    const { post } = await capApp({ max: 2 });
    expect((await post('error')).json()).toEqual({ status: 'error' });
    expect((await post('bad')).status).toBe(400);
    expect((await post('key')).json()).toEqual({ status: 'key_not_set' });
    expect((await post('ok')).status).toBe(200);
    expect((await post('ok')).status).toBe(200);
    const blocked = await post('ok');
    expect(blocked.status).toBe(429);
    expect(blocked.json()).toEqual({ status: 'daily_limit' });
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('counts audio sent with res.send', async () => {
    const { post } = await capApp({ max: 1 });
    expect((await post('audio')).status).toBe(200);
    expect((await post('audio')).status).toBe(429);
  });

  it('stops after maxAttempts even when every request fails', async () => {
    const { post } = await capApp({ max: 5, maxAttempts: 3 });
    for (let i = 0; i < 3; i++) expect((await post('error')).status).toBe(200);
    expect((await post('error')).status).toBe(429);
  });

  it('refuses everything when max is 0', async () => {
    const { post } = await capApp({ max: 0 });
    expect((await post('ok')).status).toBe(429);
  });

  it('holds a place for a request still in flight', async () => {
    const { post, gate } = await capApp({ max: 1 });
    let release!: () => void;
    gate.release = new Promise<void>((resolve) => { release = resolve; });
    gate.result = 'error';
    const entered = new Promise<void>((resolve) => { gate.entered = resolve; });

    const first = post('wait');
    await entered;
    expect((await post('ok')).status).toBe(429);

    release();
    expect((await first).json()).toEqual({ status: 'error' });
    expect((await post('ok')).status).toBe(200);
  });

  it('counts a request that never answers once two minutes have passed', async () => {
    const { base, clock, hang, post } = await capApp({ max: 1 });
    const arrived = new Promise<void>((resolve) => { hang.entered = resolve; });
    const stuck = rawRequest(base, 'POST', '/x', {}, { reply: 'hang' });
    stuck.done.catch(() => {});
    await arrived;

    clock.t += 3 * 60_000;
    expect((await post('ok')).status).toBe(429);
    stuck.req.destroy();
  });
});
