import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { hasSameOriginProof } from '../../../server/security';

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
