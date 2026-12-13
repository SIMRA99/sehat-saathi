import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../server/app';
import { sentencesOf, TtsCache } from '../../../server/ttsCache';
import { splitSentences } from '../voice/speaker';

const wav = (text: string) => Buffer.from(text);

describe('TtsCache', () => {
  it('makes a line once and shares the work between simultaneous askers', async () => {
    const cache = new TtsCache({ now: () => 0 });
    let made = 0;
    let finish!: (b: Buffer) => void;
    const make = () => { made++; return new Promise<Buffer>((resolve) => { finish = resolve; }); };
    const key = TtsCache.key('ritu', 'en-IN', false, 'Hello.');
    const a = cache.fetch(key, make);
    const b = cache.fetch(key, make);
    expect(cache.has(key)).toBe(true);
    finish(wav('A'));
    expect((await a)?.toString()).toBe('A');
    expect((await b)?.toString()).toBe('A');
    expect((await cache.fetch(key, make))?.toString()).toBe('A');
    expect(made).toBe(1);
  });

  it('does not keep a failure', async () => {
    const cache = new TtsCache({ now: () => 0 });
    let made = 0;
    expect(await cache.fetch('k', async () => { made++; return null; })).toBeNull();
    expect(await cache.fetch('k', async () => { made++; throw new Error('down'); })).toBeNull();
    expect(cache.has('k')).toBe(false);
    expect((await cache.fetch('k', async () => { made++; return wav('ok'); }))?.toString()).toBe('ok');
    expect(made).toBe(3);
  });

  it('drops the least recently used first, and what is older than keepMs', async () => {
    let t = 0;
    const cache = new TtsCache({ now: () => t, maxItems: 2, keepMs: 1000 });
    await cache.fetch('a', async () => wav('a'));
    await cache.fetch('b', async () => wav('b'));
    await cache.fetch('a', async () => wav('x')); // use a, so b is the oldest
    await cache.fetch('c', async () => wav('c'));
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);

    t = 2000;
    let made = 0;
    await cache.fetch('a', async () => { made++; return wav('a2'); });
    expect(made).toBe(1);
  });
});

describe('sentencesOf', () => {
  it('splits exactly as the browser does', () => {
    const samples = [
      'नमस्ते अम्मा। आपने दवा ली? बहुत अच्छा!',
      'Take your tablet now. Then drink water! Did you eat?',
      'एक॥ दो। three? four!',
      'no ending punctuation',
      '  ... ?! ',
      '',
    ];
    for (const text of samples) expect(sentencesOf(text)).toEqual(splitSentences(text));
  });
});

describe('server audio cache', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (closers.length) await closers.pop()!();
  });

  async function start(opts: Parameters<typeof createApp>[0]) {
    const server = http.createServer(createApp(opts));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    closers.push(() => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))));
    return `http://127.0.0.1:${port}`;
  }

  const post = (base: string, path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  function fakes(opts: { sarvamFails?: () => boolean } = {}) {
    const speakers: string[] = [];
    const texts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/text-to-speech')) {
        if (opts.sarvamFails?.()) return new Response('no', { status: 500 });
        const sent = JSON.parse(String(init?.body)) as { speaker: string; text: string; pace: number };
        speakers.push(sent.speaker);
        texts.push(sent.text);
        return new Response(JSON.stringify({ audios: [Buffer.from(`WAV-${sent.speaker}-${sent.pace}-${sent.text}`).toString('base64')] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Take your tablet now. Then drink some water.' } }],
      }), { status: 200 });
    };
    return { fetchImpl, speakers, texts };
  }

  const env = { STT_URL: '', SARVAM_API_KEY: 'test-sarvam-key', LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-llm-key' };

  it('answers a repeated line from the cache, and keeps voice and pace apart', async () => {
    const f = fakes();
    const base = await start({ env, fetchImpl: f.fetchImpl });
    const line = { text: 'So you have taken the tablet, right?', lang: 'en-IN' };
    const first = await post(base, '/api/tts', line);
    const second = await post(base, '/api/tts', line);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(Buffer.from(await first.arrayBuffer()).equals(Buffer.from(await second.arrayBuffer()))).toBe(true);
    expect(f.speakers).toHaveLength(1);

    await post(base, '/api/tts', { ...line, voice: 'male' });
    await post(base, '/api/tts', { ...line, slow: true });
    expect(f.speakers).toEqual(['ritu', 'shubh', 'ritu']);
  });

  it('does not cache a Sarvam failure', async () => {
    let failing = true;
    const f = fakes({ sarvamFails: () => failing });
    const base = await start({ env, fetchImpl: f.fetchImpl });
    const line = { text: 'Hello there.', lang: 'en-IN' };
    expect((await post(base, '/api/tts', line)).status).toBe(502);
    failing = false;
    expect((await post(base, '/api/tts', line)).status).toBe(200);
    expect(f.speakers).toHaveLength(1);
  });

  it('makes the first sentences of an AI reply ahead of the browser', async () => {
    const f = fakes();
    const base = await start({ env, fetchImpl: f.fetchImpl });
    const chat = await post(base, '/api/chat', { text: 'hello', language: 'en-IN' });
    const body = (await chat.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: 'ok', reply: 'Take your tablet now. Then drink some water.' });
    expect(body).not.toHaveProperty('tts');
    await settle();
    expect(f.texts).toEqual(['Take your tablet now.', 'Then drink some water.']);

    const spoken = await post(base, '/api/tts', { text: 'Take your tablet now.', lang: 'en-IN' });
    expect(spoken.status).toBe(200);
    expect(f.texts).toHaveLength(2);
  });

  it('uses the man\'s voice ahead only when asked, in English', async () => {
    const f = fakes();
    const base = await start({ env, fetchImpl: f.fetchImpl });
    await post(base, '/api/chat', { text: 'hello', language: 'en-IN', tts: { voice: 'male' } });
    await settle();
    expect(f.speakers).toEqual(['shubh', 'shubh']);
  });
});
