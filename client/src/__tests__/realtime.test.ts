import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type CreateAppOptions } from '../../../server/app';
import type { UpstreamCtor } from '../../../server/realtime';
import { RealtimeStream, toPcm16, type StreamEvent } from '../voice/realtimeStream';
import { WhisperRecognizer, type StreamHooks } from '../voice/whisperRecognizer';

const KEY = 'test-sarvam-key';

/** A stand-in for Sarvam's socket: no network. */
function fakeSarvam() {
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    readyState = 0;
    sent: Array<{ event: string; audio?: string }> = [];
    private listeners: Record<string, Array<(e: { data?: unknown }) => void>> = {};
    constructor(public url: string, public init: { headers: Record<string, string> }) { sockets.push(this); }
    addEventListener(type: string, fn: (e: { data?: unknown }) => void) { (this.listeners[type] ??= []).push(fn); }
    send(data: string) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; }
    fire(type: string, data?: unknown) {
      if (type === 'open') this.readyState = 1;
      this.listeners[type]?.forEach((fn) => fn({ data: data === undefined ? undefined : JSON.stringify(data) }));
    }
  }
  return { Ctor: FakeSocket as unknown as UpstreamCtor, sockets };
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

async function start(opts: CreateAppOptions = {}) {
  const sarvam = fakeSarvam();
  const server = http.createServer(createApp({ webSocketImpl: sarvam.Ctor, ...opts, env: { STT_URL: '', SARVAM_API_KEY: KEY, ...opts.env } }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const open = (body: unknown = { lang: 'hi' }, headers: Record<string, string> = {}) =>
    fetch(`${base}/api/stt-stream`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const audio = (id: string, bytes = 3200) =>
    fetch(`${base}/api/stt-stream/audio?id=${id}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
  const health = async () => (await (await fetch(`${base}/api/health`)).json()) as { sttStream: boolean };
  return { base, open, audio, health, sockets: sarvam.sockets };
}

/** Read the event stream one message at a time. */
function events(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return async function next(): Promise<{ type: string; id?: string; text?: string; reason?: string }> {
    for (;;) {
      const at = buffer.indexOf('\n\n');
      if (at >= 0) {
        const message = buffer.slice(6, at);
        buffer = buffer.slice(at + 2);
        return JSON.parse(message);
      }
      const { done, value } = await reader.read();
      if (done) return { type: 'eof' };
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

describe('realtime speech-to-text relay', () => {
  it('relays audio to Sarvam and transcripts back, without leaking or logging the key or words', async () => {
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await start();
    expect((await s.health()).sttStream).toBe(true);
    const res = await s.open({ lang: 'hi', keyterms: ['Amlodipine', 'x'.repeat(100), 7] });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const next = events(res);
    const { id } = await next();
    const socket = s.sockets[0];
    const url = new URL(socket.url);
    expect(url.host + url.pathname).toBe('api.sarvam.ai/speech-to-text-realtime/ws');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ language_code: 'hi-IN', stream_type: 'fast', model: 'saaras:v4', silence_duration_ms: '700' });
    expect(JSON.parse(url.searchParams.get('keyterms')!)).toEqual(['Amlodipine', 'x'.repeat(64)]);
    expect(socket.init.headers['api-subscription-key']).toBe(KEY);
    expect(socket.url).not.toContain(KEY);

    // Audio sent before the socket opens is not lost.
    expect((await s.audio(id!)).status).toBe(204);
    socket.fire('open');
    expect((await s.audio(id!)).status).toBe(204);
    expect(socket.sent.map((m) => m.event)).toEqual(['audio_input', 'audio_input']);
    expect(Buffer.from(socket.sent[0].audio!, 'base64')).toHaveLength(3200);

    socket.fire('message', { event: 'session.begin' });
    socket.fire('message', { event: 'vad.speech_start' });
    socket.fire('message', { event: 'transcript.partial', text: 'ले' });
    socket.fire('message', { event: 'transcript.final', text: 'ले ली' });
    expect(await next()).toEqual({ type: 'speech_start' });
    expect(await next()).toEqual({ type: 'partial', text: 'ले' });
    expect(await next()).toEqual({ type: 'final', text: 'ले ली' });
    socket.fire('message', { event: 'error', code: 'invalid_request', message: `bad ${KEY}`, is_fatal: true });
    expect(await next()).toEqual({ type: 'end', reason: 'upstream' });
    expect((await s.audio(id!)).status).toBe(404);
    expect(JSON.stringify([...log.mock.calls, ...warn.mock.calls])).not.toMatch(/ले ली|test-sarvam-key|Amlodipine/);
    log.mockRestore();
    warn.mockRestore();
  });

  it('ends the session on request, telling Sarvam', async () => {
    const s = await start();
    const next = events(await s.open());
    const { id } = await next();
    s.sockets[0].fire('open');
    await fetch(`${s.base}/api/stt-stream/end?id=${id}`, { method: 'POST' });
    expect(await next()).toEqual({ type: 'end', reason: 'client' });
    expect(s.sockets[0].sent).toEqual([{ event: 'end' }]);
  });

  it.each([
    ['idle', { idleMs: 40 }], ['max_length', { maxSessionMs: 40 }], ['upstream', { connectMs: 40 }],
  ])('closes the session: %s', async (reason, streamLimits) => {
    const s = await start({ streamLimits });
    const next = events(await s.open());
    await next();
    expect(await next()).toEqual({ type: 'end', reason });
  });

  it('limits how many streams are open at once', async () => {
    const s = await start({ env: { STT_STREAM_MAX_SESSIONS: '1' } });
    await events(await s.open())();
    const second = await s.open();
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ status: 'busy' });
  });

  it('stops at the daily audio cap', async () => {
    const s = await start({ env: { DAILY_LIMIT_STT_STREAM: '1' } });
    const next = events(await s.open());
    const { id } = await next();
    expect((await s.audio(id!, 16_000)).status).toBe(204);
    expect((await s.audio(id!, 16_000)).status).toBe(204);
    expect((await s.audio(id!)).status).toBe(429);
    expect(await next()).toEqual({ type: 'end', reason: 'daily_limit' });
    expect((await s.open()).status).toBe(429);
  });

  it('refuses oversized or odd chunks', async () => {
    const s = await start();
    const { id } = await events(await s.open())();
    expect((await s.audio(id!, 16_002)).status).toBe(413);
    expect((await s.audio(id!, 3)).status).toBe(400);
  });

  it('applies the demo passcode and the same-origin rule', async () => {
    const s = await start({ env: { DEMO_PASSCODE: 'open' } });
    expect((await s.open()).status).toBe(401);
    expect((await s.audio('x')).status).toBe(401);
    expect((await s.open({}, { 'x-demo-pass': 'open', origin: 'https://evil.example' })).status).toBe(403);
    expect((await s.open({}, { 'x-demo-pass': 'open' })).status).toBe(200);
  });

  it.each([[{ SARVAM_API_KEY: '' }], [{ DAILY_LIMIT_STT_STREAM: '0' }]])('is off with %o', async (env) => {
    const s = await start({ env });
    expect((await s.health()).sttStream).toBe(false);
    expect((await s.open()).status).toBe(503);
  });

  it('works end to end with the browser-side client', async () => {
    const s = await start();
    const got: StreamEvent[] = [];
    const local: typeof fetch = (input, init) => fetch(`${s.base}${String(input)}`, init);
    const stream = new RealtimeStream({ lang: 'hi', keyterms: [], fetch: local }, (e) => got.push(e));
    stream.push(new Float32Array(3200));
    await vi.waitFor(() => expect(s.sockets).toHaveLength(1));
    s.sockets[0].fire('open');
    await vi.waitFor(() => expect(s.sockets[0].sent.some((m) => m.event === 'audio_input')).toBe(true));
    s.sockets[0].fire('message', { event: 'transcript.final', text: 'haan' });
    await vi.waitFor(() => expect(got).toEqual([{ type: 'final', text: 'haan' }]));
    s.sockets[0].fire('close');
    await vi.waitFor(() => expect(got.at(-1)).toEqual({ type: 'closed', failed: true }));
  });

  it('writes little-endian 16-bit samples', () => {
    expect([...toPcm16(new Float32Array([0, 1, -1]))]).toEqual([0, 0, 0xff, 0x7f, 0, 0x80]);
  });
});

describe('the microphone switching between streaming and recorded clips', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function make() {
    const state = { wanted: false, busy: false };
    const log = { opened: 0, closed: 0, pushed: 0, finals: [] as string[], starts: 0, clips: 0 };
    let emit: (e: StreamEvent) => void = () => {};
    const hooks: StreamHooks = {
      wanted: () => state.wanted,
      keyterms: () => [],
      open: (_opts, onEvent) => {
        log.opened++;
        emit = onEvent;
        return { push: () => { log.pushed++; }, close: () => { log.closed++; } };
      },
    };
    vi.stubGlobal('fetch', async () => { log.clips++; return new Response(JSON.stringify({ text: 'clip' })); });
    const mic = new WhisperRecognizer({
      onFinal: (u) => log.finals.push(u.text), onInterim: () => {}, onSpeechStart: () => { log.starts++; }, onStatus: () => {},
    }, () => state.busy, hooks);
    mic.streaming = true;
    // Feed 100 ms frames straight in: there is no real microphone here.
    const inner = mic as unknown as { ctx: { sampleRate: number }; frame(d: Float32Array): void };
    inner.ctx = { sampleRate: 16000 };
    const frames = (n: number, loud: number) => { for (let i = 0; i < n; i++) inner.frame(new Float32Array(1600).fill(loud)); };
    return { state, log, frames, emit: (e: StreamEvent) => emit(e) };
  }

  it('does not stream while nothing is going on', () => {
    const t = make();
    t.frames(5, 0);
    expect(t.log.opened).toBe(0);
  });

  it('keeps streaming while Saathi speaks, and closes when the conversation ends', () => {
    const t = make();
    t.state.wanted = true;
    t.state.busy = true;
    t.frames(5, 0.2);
    expect(t.log).toMatchObject({ opened: 1, pushed: 4, starts: 0 }); // the near-voice gate sends each frame one frame late
    t.state.wanted = false;
    t.frames(1, 0);
    expect(t.log.closed).toBe(1);
  });

  it('uses the transcript from the stream and never also sends a clip', async () => {
    const t = make();
    t.state.wanted = true;
    t.frames(5, 0.2);
    t.frames(9, 0);
    t.emit({ type: 'final', text: 'haan' });
    t.emit({ type: 'closed', failed: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(t.log).toMatchObject({ finals: ['haan'], clips: 0 });
  });

  it('falls back to a clip, and stays there for a while, when streaming fails', async () => {
    const t = make();
    t.state.wanted = true;
    t.frames(5, 0.2);
    t.frames(9, 0);
    t.emit({ type: 'closed', failed: true });
    await vi.waitFor(() => expect(t.log.finals).toEqual(['clip']));
    t.frames(5, 0.2);
    expect(t.log).toMatchObject({ opened: 1, starts: 1 });
  });
});
