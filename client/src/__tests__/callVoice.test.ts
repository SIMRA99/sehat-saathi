import express from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { AUDIO_PATH, createCallVoice } from '../../../server/callVoice';

const PUB = 'https://saathi.example.com';
const audio = Buffer.from('RIFFdemoWAVE');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Sent = { text: string; target_language_code: string; speaker: string; speech_sample_rate?: number };

function fakeSarvam(opts: { delayMs?: number; status?: number } = {}) {
  const sent: Sent[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    if (opts.delayMs) await sleep(opts.delayMs);
    if (opts.status && opts.status !== 200) return new Response('no', { status: opts.status });
    return new Response(JSON.stringify({ audios: [audio.toString('base64')] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
}

const speak = (text: string, lang = 'en-IN', extra = '') => `<Speak voice="Polly.Raveena" language="${lang}"${extra}>${text}</Speak>`;
const response = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
const plays = (xml: string) => [...xml.matchAll(/<Play>([^<]+)<\/Play>/g)].map((m) => m[1]);

let server: Server | undefined;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

function setup(over: Partial<Parameters<typeof createCallVoice>[1]> = {}, fetchImpl: typeof fetch = fakeSarvam().fetchImpl) {
  const app = express();
  const voice = createCallVoice(app, { env: {}, sarvamKey: 'test-key', fetchImpl, now: Date.now, publicUrl: PUB, ...over });
  server = app.listen(0);
  return { voice, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('phone calls in the Bulbul voice', () => {
  it('turns a Speak inside GetInput into Play and asks for 8 kHz audio', async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const { voice } = setup({}, fetchImpl);
    const open = '<GetInput action="https://x.test/turn" method="POST" inputType="speech" language="en-IN" executionTimeout="20">';
    const xml = await voice.voiced(response(`${open}${speak('Please speak now.')}</GetInput>`));
    expect(xml).not.toContain('<Speak');
    expect(xml).toContain(open);
    expect(plays(xml)).toHaveLength(1);
    expect(plays(xml)[0]).toMatch(new RegExp(`^${PUB}${AUDIO_PATH}/[0-9a-f-]{36}\\.wav$`));
    expect(sent).toHaveLength(1);
    expect(sent[0].speech_sample_rate).toBe(8000);
  });

  it('serves the audio at that address, and nothing at an unknown one', async () => {
    const { voice, base } = setup();
    const url = plays(await voice.voiced(response(speak('Hello.'))))[0];
    const ok = await fetch(`${base}${url.slice(PUB.length)}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('audio/wav');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await ok.arrayBuffer()).equals(audio)).toBe(true);

    const unknown = await fetch(`${base}${AUDIO_PATH}/00000000-0000-4000-8000-000000000000.wav`);
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe('');
    expect((await fetch(`${base}${AUDIO_PATH}/nonsense`)).status).toBe(404);
  });

  it('does not ask Sarvam again for a line it already has', async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const { voice } = setup({}, fetchImpl);
    const first = await voice.voiced(response(speak('Same line.')));
    const second = await voice.voiced(response(speak('Same line.')));
    expect(sent).toHaveLength(1);
    expect(plays(second)).toEqual(plays(first));
  });

  it('leaves the XML as it was when Sarvam fails', async () => {
    const { fetchImpl } = fakeSarvam({ status: 500 });
    const { voice } = setup({}, fetchImpl);
    const xml = response(speak('Hello.'));
    expect(await voice.voiced(xml)).toBe(xml);
  });

  it('leaves the XML as it was when Sarvam is slower than the budget, and has the line ready next time', async () => {
    const { sent, fetchImpl } = fakeSarvam({ delayMs: 80 });
    const { voice } = setup({ budgetMs: 20 }, fetchImpl);
    const xml = response(speak('A slow line.'));
    expect(await voice.voiced(xml)).toBe(xml);
    await sleep(120);
    const again = await voice.voiced(xml);
    expect(plays(again)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("uses the man's voice for English only; Hindi stays with the woman", async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const { voice } = setup({}, fetchImpl);
    voice.setChoice('male');
    voice.setChoice('robot');
    expect(voice.choice()).toBe('male');
    const xml = await voice.voiced(response(speak('नमस्ते, मैं सेहत साथी बोल रही हूँ।', 'hi-IN') + speak('This is Sehat Saathi.')));
    expect(plays(xml)).toHaveLength(2);
    const speakerFor = (lang: string) => sent.find((s) => s.target_language_code === lang)?.speaker;
    expect(speakerFor('en-IN')).toBe('shubh');
    expect(speakerFor('hi-IN')).toBe('ritu');
  });

  it('plays sentences in order and repeats the whole sequence for loop', async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const { voice } = setup({}, fetchImpl);
    const one = `One ${'x'.repeat(200)}.`;
    const two = `Two ${'y'.repeat(200)}.`;
    const xml = await voice.voiced(response(speak(`${one} ${two}`)));
    expect(plays(xml)).toHaveLength(2);
    expect(sent.map((s) => s.text)).toEqual([one, two]);

    const looped = plays(await voice.voiced(response(speak(`${one} ${two}`, 'en-IN', ' loop="2"'))));
    expect(looped).toHaveLength(4);
    expect(looped.slice(0, 2)).toEqual(looped.slice(2));
    expect(looped[0]).not.toBe(looped[1]);
    expect(sent).toHaveLength(2);
  });

  it('changes nothing without a key, a public address, or when Polly is asked for', async () => {
    const xml = response(speak('Hello.'));
    for (const over of [{ sarvamKey: null }, { publicUrl: undefined }, { env: { CALL_VOICE_ENGINE: 'polly' } }]) {
      const { sent, fetchImpl } = fakeSarvam();
      const { voice } = setup(over, fetchImpl);
      expect(await voice.voiced(xml)).toBe(xml);
      expect(sent).toHaveLength(0);
      server?.close();
    }
  });

  it('sends the words to Sarvam unescaped', async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const { voice } = setup({}, fetchImpl);
    await voice.voiced(response(speak('Tom &amp; Jerry&apos;s &quot;pills&quot; &lt;now&gt;.')));
    expect(sent[0].text).toBe('Tom & Jerry\'s "pills" <now>.');
  });
});

describe('through the app', () => {
  const ENV = {
    CALL_FAMILY_NUMBER: '+919000000000', CALL_GUARDIAN_NUMBER: '+919000000003',
    PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: PUB,
    LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model', SARVAM_API_KEY: 'test-sarvam-key',
  };
  const form = (fields: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
  const json = (body: object) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('answers an incoming call with Play, and speaks in the voice the app chose', async () => {
    const { sent, fetchImpl } = fakeSarvam();
    const app = createApp({ env: ENV, fetchImpl, clientDir: '.' });
    server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const first = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000009' }))).text();
    expect(first).toContain('<Play>');
    expect(first).not.toContain('<Speak');
    expect(sent.map((s) => s.speaker)).not.toContain('shubh');

    const record = { elder: 'Amma', family: 'Rahul', today: 'No doses are scheduled today.', voice: 'male' };
    expect((await fetch(`${base}/api/family-brief`, json(record))).status).toBe(200);
    sent.length = 0;
    const second = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000009' }))).text();
    expect(second).toContain('<Play>');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((s) => s.speaker === 'shubh')).toBe(true);
  });
});
