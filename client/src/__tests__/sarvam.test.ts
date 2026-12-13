import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { callSarvamStt, callSarvamTts, readSarvamKey, sanitizeTtsRequest } from '../../../server/sarvam';
import { createRateLimiter, isSameOriginRequest } from '../../../server/security';
import { pickVoice, Speaker } from '../voice/speaker';

async function startTestServer(opts: Parameters<typeof createApp>[0]) {
  const app = createApp(opts);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('server Sarvam TTS/STT and security', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores missing or placeholder SARVAM_API_KEY values', () => {
    expect(readSarvamKey({})).toBeNull();
    expect(readSarvamKey({ SARVAM_API_KEY: '' })).toBeNull();
    expect(readSarvamKey({ SARVAM_API_KEY: 'your-key-here' })).toBeNull();
    expect(readSarvamKey({ SARVAM_API_KEY: 'your-sarvam-key-here' })).toBeNull();
    expect(readSarvamKey({ SARVAM_API_KEY: '  sk-sarvam-real  ' })).toBe('sk-sarvam-real');
  });

  it('validates /api/tts inputs and limits text length', () => {
    expect(sanitizeTtsRequest({ text: 'नमस्ते अम्मा।', lang: 'hi-IN' })).toEqual({ text: 'नमस्ते अम्मा।', lang: 'hi-IN', slow: false });
    expect(sanitizeTtsRequest({ text: 'Hello', lang: 'en-IN', slow: true })).toEqual({ text: 'Hello', lang: 'en-IN', slow: true });
    expect(sanitizeTtsRequest({ text: 'ನಮಸ್ಕಾರ', lang: 'kn-IN' })).toEqual({ text: 'ನಮಸ್ಕಾರ', lang: 'kn-IN', slow: false });
    expect(sanitizeTtsRequest({ text: '', lang: 'hi-IN' })).toBeNull();
    expect(sanitizeTtsRequest({ text: 'a'.repeat(501), lang: 'hi-IN' })).toBeNull();
    expect(sanitizeTtsRequest({ text: 'hello', lang: 'fr-FR' })).toBeNull();
  });

  it('calls Sarvam TTS and STT with fake fetch and never logs keys or text on error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fakeWav = Buffer.from('RIFFdemoWAVE');
    const seen: Array<{ url: string; init?: RequestInit }> = [];

    const okFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      seen.push({ url, init });
      if (url.includes('/text-to-speech')) {
        return new Response(JSON.stringify({ audios: [fakeWav.toString('base64')] }), { status: 200 });
      }
      return new Response(JSON.stringify({ transcript: 'हाँ ले ली', language_code: 'hi-IN' }), { status: 200 });
    };

    const ttsBuf = await callSarvamTts('secret-sarvam-key-1', { text: 'नमस्ते अम्मा', lang: 'hi-IN', slow: false }, okFetch);
    expect(ttsBuf?.toString()).toBe('RIFFdemoWAVE');
    const ttsBody = JSON.parse(String(seen[0].init?.body)) as Record<string, unknown>;
    expect(ttsBody).toMatchObject({ text: 'नमस्ते अम्मा', target_language_code: 'hi-IN', model: 'bulbul:v3', speaker: 'ritu', output_audio_codec: 'wav' });
    expect((seen[0].init?.headers as Record<string, string>)['api-subscription-key']).toBe('secret-sarvam-key-1');

    const sttRes = await callSarvamStt('secret-sarvam-key-1', fakeWav, 'kn', okFetch);
    expect(sttRes).toEqual({ text: 'हाँ ले ली', confidence: 0, language: 'kn' });
    const form = seen[1].init?.body as FormData;
    expect(form.get('language_code')).toBe('kn-IN');
    expect(form.get('model')).toBe('saaras:v4');

    const failFetch: typeof fetch = async () => new Response('sensitive-secret-text', { status: 500 });
    expect(await callSarvamTts('secret-sarvam-key-1', { text: 'secret-spoken-text', lang: 'hi-IN', slow: false }, failFetch)).toBeNull();
    expect(await callSarvamStt('secret-sarvam-key-1', fakeWav, 'hi', failFetch)).toBeNull();
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain('secret-sarvam-key-1');
    expect(logged).not.toContain('secret-spoken-text');
    expect(logged).not.toContain('sensitive-secret-text');
  });

  it('never leaks keys in /api/health, /api/tts, or /api/stt responses and rejects cross-origin requests', async () => {
    const fakeWav = Buffer.from('RIFFtest');
    const secretKey = 'sarvam-top-secret-key-999';
    let failUpstream = false;

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (failUpstream) return new Response(`upstream error ${secretKey}`, { status: 500 });
      if (url.includes('/text-to-speech')) {
        return new Response(JSON.stringify({ audios: [fakeWav.toString('base64')] }), { status: 200 });
      }
      if (url.includes('/speech-to-text')) {
        return new Response(JSON.stringify({ transcript: 'नमस्ते', language_code: 'hi-IN' }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const srv = await startTestServer({
      env: { SARVAM_API_KEY: secretKey, STT_URL: '', LLM_PROVIDER: 'none' },
      fetchImpl: fakeFetch,
    });

    try {
      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      const healthText = await healthRes.text();
      expect(healthRes.status).toBe(200);
      expect(healthText).not.toContain(secretKey);
      expect(JSON.parse(healthText)).toMatchObject({ ok: true, stt: 'ok', sttEngine: 'sarvam', ttsEngine: 'sarvam' });

      const ttsRes = await fetch(`${srv.baseUrl}/api/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: srv.baseUrl },
        body: JSON.stringify({ text: 'नमस्ते', lang: 'hi-IN' }),
      });
      expect(ttsRes.status).toBe(200);
      expect(Buffer.from(await ttsRes.arrayBuffer()).toString()).toBe('RIFFtest');

      failUpstream = true;
      const ttsErrRes = await fetch(`${srv.baseUrl}/api/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: srv.baseUrl },
        body: JSON.stringify({ text: 'नमस्ते अम्मा', lang: 'hi-IN' }),
      });
      const ttsErrText = await ttsErrRes.text();
      expect(ttsErrRes.status).toBe(502);
      expect(ttsErrText).not.toContain(secretKey);

      failUpstream = false;
      const sttRes = await fetch(`${srv.baseUrl}/api/stt?lang=kn`, {
        method: 'POST',
        headers: { 'content-type': 'audio/wav', origin: srv.baseUrl },
        body: fakeWav,
      });
      const sttBody = await sttRes.text();
      expect(sttRes.status).toBe(200);
      expect(sttBody).not.toContain(secretKey);
      expect(JSON.parse(sttBody)).toMatchObject({ status: 'ok', text: 'नमस्ते', language: 'kn', engine: 'sarvam' });

      for (const path of ['/api/tts', '/api/stt', '/api/chat', '/api/read-photo']) {
        const cross = await fetch(`${srv.baseUrl}${path}`, {
          method: 'POST',
          headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
          body: '{}',
        });
        expect(cross.status).toBe(403);
      }
    } finally {
      await srv.close();
    }
  });

  it('uses local Whisper for /api/stt when SARVAM_API_KEY is unset and enforces rate limits', async () => {
    const whisperCalls: string[] = [];
    const srv = await startTestServer({
      env: { STT_URL: 'http://whisper.local', LLM_PROVIDER: 'none' },
      fetchImpl: async (input) => {
        const url = String(input);
        whisperCalls.push(url);
        if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, model: 'small' }), { status: 200 });
        return new Response(JSON.stringify({ text: 'hello', confidence: 0.9, language: 'kn' }), { status: 200 });
      },
    });

    try {
      const h = await (await fetch(`${srv.baseUrl}/api/health`)).json() as Record<string, unknown>;
      expect(h).toMatchObject({ stt: 'ok', sttEngine: 'whisper', sttModel: 'small', ttsEngine: 'browser' });

      const stt = await fetch(`${srv.baseUrl}/api/stt?lang=kn`, {
        method: 'POST',
        headers: { 'content-type': 'audio/wav', origin: srv.baseUrl },
        body: Buffer.from('RIFFdemo'),
      });
      expect(stt.status).toBe(200);
      expect(whisperCalls).toContain('http://whisper.local/transcribe?lang=kn');
    } finally {
      await srv.close();
    }

    expect(isSameOriginRequest({ headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } })).toBe(true);
    expect(isSameOriginRequest({ headers: { host: 'localhost:3000', origin: 'https://attacker.test' } })).toBe(false);
    expect(isSameOriginRequest({ headers: { host: 'localhost:3000', 'sec-fetch-site': 'cross-site' } })).toBe(false);

    let now = 1_000;
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000, now: () => now });
    const statuses: number[] = [];
    const runOne = () => {
      let code = 200;
      limiter(
        { ip: '1.2.3.4', baseUrl: '', path: '/api/tts', socket: {} } as never,
        { setHeader: () => {}, status: (s: number) => ({ json: () => { code = s; } }) } as never,
        () => { code = 200; },
      );
      statuses.push(code);
    };
    runOne(); runOne(); runOne();
    expect(statuses).toEqual([200, 200, 429]);
    now += 61_000;
    runOne();
    expect(statuses[3]).toBe(200);
  });
});

describe('client Speaker Sarvam TTS and browser fallback', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function makeFakeSynth() {
    const spoken: Array<{ text: string; lang: string }> = [];
    class FakeUtterance {
      lang = '';
      rate = 1;
      pitch = 1;
      voice: SpeechSynthesisVoice | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const synth = {
      speak: (u: FakeUtterance) => {
        spoken.push({ text: u.text, lang: u.lang });
        u.onend?.();
      },
      cancel: vi.fn(),
      getVoices: () => [],
    } as unknown as SpeechSynthesis;
    return { synth, spoken };
  }

  it('falls back to browser speech when /api/tts returns an error or times out', async () => {
    const { synth, spoken } = makeFakeSynth();
    let asked = 0;
    const errSpeaker = new Speaker({
      serverTts: true,
      synth,
      fetch: async () => { asked++; return new Response('fail', { status: 502 }); },
    });
    errSpeaker.say('Namaste Amma.');
    await new Promise((r) => setTimeout(r, 0));
    // A line refused at once is asked a second time before the voice changes.
    expect(spoken.length).toBe(0);
    await new Promise((r) => setTimeout(r, 600));
    expect(asked).toBe(2);
    expect(spoken.length).toBe(1);
    expect(spoken[0].text).toContain('नमस्ते');

    vi.useFakeTimers();
    const { synth: synth2, spoken: spoken2 } = makeFakeSynth();
    const hangingSpeaker = new Speaker({
      serverTts: true,
      synth: synth2,
      ttsTimeoutMs: 3_000,
      fetch: (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
    });
    hangingSpeaker.say('Madad aa rahi hai, Amma.', { priority: true });
    await vi.advanceTimersByTimeAsync(3_100);
    expect(spoken2.length).toBe(1);
    expect(spoken2[0].text).toContain('मदद');
  });

  it('keeps the server voice when a refused line works the second time', async () => {
    const { synth, spoken } = makeFakeSynth();
    let asked = 0;
    const played: Blob[] = [];
    const speaker = new Speaker({
      serverTts: true,
      synth,
      playAudio: async (blob) => { played.push(blob); },
      fetch: async () => (++asked === 1
        ? new Response('busy', { status: 429 })
        : new Response(new Blob([new Uint8Array(64)], { type: 'audio/wav' }), { status: 200 })),
    });
    speaker.say('Namaste Amma.');
    await new Promise((r) => setTimeout(r, 600));
    expect(asked).toBe(2);
    expect(played.length).toBe(1);
    expect(spoken.length).toBe(0);
  });

  it('holds the first line until the server says which voice it has', async () => {
    const { synth, spoken } = makeFakeSynth();
    const played: Blob[] = [];
    const speaker = new Speaker({
      synth,
      playAudio: async (blob) => { played.push(blob); },
      fetch: async () => new Response(new Blob([new Uint8Array(64)], { type: 'audio/wav' }), { status: 200 }),
    });
    speaker.awaitServer(1_000);
    speaker.say('Namaste Amma.');
    await new Promise((r) => setTimeout(r, 20));
    expect(spoken.length + played.length).toBe(0);
    speaker.setServerTts(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(played.length).toBe(1);
    expect(spoken.length).toBe(0);

    // No answer in time: she is not left silent, the browser's voice speaks.
    const { synth: synth2, spoken: spoken2 } = makeFakeSynth();
    const quiet = new Speaker({ synth: synth2 });
    quiet.awaitServer(30);
    quiet.say('Namaste Amma.');
    await new Promise((r) => setTimeout(r, 80));
    expect(spoken2.length).toBe(1);
  });

  it('keeps priority speech uninterruptible while cancelling non-priority speech during TTS fetch', async () => {
    const { synth, spoken } = makeFakeSynth();
    let aborted = false;
    const speaker = new Speaker({
      serverTts: true,
      synth,
      fetch: (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
    });
    speaker.say('Main yahin hoon.');
    expect(speaker.interruptible).toBe(true);
    speaker.cancel();
    await new Promise((r) => setTimeout(r, 0));
    expect(aborted).toBe(true);
    expect(spoken).toEqual([]);

    const prioSpeaker = new Speaker({
      serverTts: true,
      synth,
      playAudio: async () => {},
      fetch: async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), { status: 200 }),
    });
    prioSpeaker.say('Madad aa rahi hai.', { priority: true });
    expect(prioSpeaker.interruptible).toBe(false);
    prioSpeaker.cancel(false);
    expect(prioSpeaker.speaking).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(prioSpeaker.speaking).toBe(false);
    expect(prioSpeaker.echoText()).toContain('Madad aa rahi hai.');
  });

  it('prefers Swara, Neerja, Sapna, then other female voices, then Google voices', () => {
    const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
    expect(pickVoice([v('Google हिन्दी', 'hi-IN'), v('Apple Lekha', 'hi-IN'), v('Microsoft Swara Online (Natural) - Hindi (India)', 'hi-IN')], 'hi-IN')?.name)
      .toBe('Microsoft Swara Online (Natural) - Hindi (India)');
    expect(pickVoice([v('Google हिन्दी', 'hi-IN'), v('Apple Lekha', 'hi-IN')], 'hi-IN')?.name)
      .toBe('Apple Lekha');
    expect(pickVoice([v('Microsoft Madhur', 'hi-IN'), v('Google हिन्दी', 'hi-IN')], 'hi-IN')?.name)
      .toBe('Google हिन्दी');
    expect(pickVoice([v('Google US English', 'en-IN'), v('Microsoft Heera', 'en-IN'), v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN')], 'en-IN')?.name)
      .toBe('Microsoft Neerja Online (Natural) - English (India)');
    expect(pickVoice([v('Google Kannada', 'kn-IN'), v('Microsoft Sapna Online (Natural) - Kannada (India)', 'kn-IN')], 'kn-IN')?.name)
      .toBe('Microsoft Sapna Online (Natural) - Kannada (India)');
  });
});
