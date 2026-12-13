import { afterEach, describe, expect, it, vi } from 'vitest';
import { callSarvamTts, sanitizeTtsRequest, type TtsRequest } from '../../../server/sarvam';
import { Speaker } from '../voice/speaker';

const wav = Buffer.from('RIFFdemoWAVE');
const ok = () => new Response(JSON.stringify({ audios: [wav.toString('base64')] }), { status: 200 });
const speakerOf = (init?: RequestInit) => (JSON.parse(String(init?.body)) as { speaker: string }).speaker;
const base: TtsRequest = { text: 'Hello', lang: 'en-IN', slow: false };

describe("Saathi's voice choice", () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps male and turns anything else into female', () => {
    expect(sanitizeTtsRequest({ text: 'Hi', lang: 'en-IN', voice: 'male' })?.voice).toBe('male');
    for (const junk of ['robot', 7, null, undefined, {}, 'MALE']) {
      expect(sanitizeTtsRequest({ text: 'Hi', lang: 'en-IN', voice: junk })?.voice ?? 'female').toBe('female');
    }
  });

  it('sends shubh for male and ritu for female', async () => {
    const seen: Array<RequestInit | undefined> = [];
    const fetchImpl: typeof fetch = async (_url, init) => { seen.push(init); return ok(); };
    await callSarvamTts('k', { ...base, voice: 'male' }, fetchImpl, {});
    await callSarvamTts('k', { ...base, voice: 'female' }, fetchImpl, {});
    await callSarvamTts('k', base, fetchImpl, {});
    expect(seen.map(speakerOf)).toEqual(['shubh', 'ritu', 'ritu']);
  });

  it('uses a good env override and ignores a bad one', async () => {
    const seen: Array<RequestInit | undefined> = [];
    const fetchImpl: typeof fetch = async (_url, init) => { seen.push(init); return ok(); };
    await callSarvamTts('k', { ...base, voice: 'male' }, fetchImpl, { SARVAM_TTS_SPEAKER_MALE: 'aditya' });
    await callSarvamTts('k', { ...base, voice: 'male' }, fetchImpl, { SARVAM_TTS_SPEAKER_MALE: 'Bad Name!' });
    await callSarvamTts('k', base, fetchImpl, { SARVAM_TTS_SPEAKER_FEMALE: 'x'.repeat(40) });
    expect(seen.map(speakerOf)).toEqual(['aditya', 'shubh', 'ritu']);
  });

  it("with Sarvam's newest model, one person speaks Hindi and English, and Kannada has its own voice", async () => {
    const seen: Array<RequestInit | undefined> = [];
    const fetchImpl: typeof fetch = async (_url, init) => { seen.push(init); return ok(); };
    const env = { SARVAM_TTS_MODEL: 'bulbul:v4-flash', SARVAM_TTS_SPEAKER_FEMALE: 'priya' };
    await callSarvamTts('k', base, fetchImpl, env);
    await callSarvamTts('k', { ...base, lang: 'hi-IN' }, fetchImpl, env);
    await callSarvamTts('k', { ...base, lang: 'kn-IN' }, fetchImpl, env);
    await callSarvamTts('k', { ...base, voice: 'male' }, fetchImpl, env);
    // A name saved for the older model is not sent to the newest one, which would refuse it.
    expect(seen.map(speakerOf)).toEqual(['shalini_enhi_companion', 'shalini_enhi_companion', 'chaitra_kn_conversation', 'shubh_enhi_companion']);
    expect(seen.map((i) => (JSON.parse(String(i?.body)) as { model: string }).model)).toEqual(Array(4).fill('bulbul:v4-flash'));
  });

  it('falls back to the older model when the newest one refuses a line, so she is never left in silence', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const seen: Array<{ model: string; speaker: string }> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string; speaker: string };
      seen.push({ model: body.model, speaker: body.speaker });
      return body.model === 'bulbul:v3' ? ok() : new Response('no', { status: 400 });
    };
    const buf = await callSarvamTts('k', base, fetchImpl, { SARVAM_TTS_MODEL: 'bulbul:v4-flash' });
    expect(buf?.toString()).toBe('RIFFdemoWAVE');
    expect(seen).toEqual([{ model: 'bulbul:v4-flash', speaker: 'shalini_enhi_companion' }, { model: 'bulbul:v3', speaker: 'ritu' }]);
  });

  it('the app asks for the man only for English lines', () => {
    const asked: Array<{ lang: string; voice: string }> = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      asked.push(JSON.parse(String(init?.body)));
      return new Response(new Blob(['x']), { status: 200 });
    }) as unknown as typeof fetch;
    const speaker = new Speaker({ fetch: fetchImpl, serverTts: true, playAudio: async () => {} });
    speaker.setVoice('male');
    speaker.say('Hello there.', { lang: 'en-IN' });
    speaker.say('नमस्ते।', { lang: 'hi-IN' });
    speaker.say('ಹೌದು.', { lang: 'kn-IN' });
    expect(asked.map((a) => [a.lang, a.voice])).toEqual([['en-IN', 'male'], ['hi-IN', 'female'], ['kn-IN', 'female']]);
    speaker.cancel(true);
  });

  it('retries once with ritu when Sarvam refuses the male speaker', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: Array<RequestInit | undefined> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      seen.push(init);
      return speakerOf(init) === 'ritu' ? ok() : new Response('no', { status: 400 });
    };
    const buf = await callSarvamTts('k', { ...base, voice: 'male' }, fetchImpl, {});
    expect(buf?.toString()).toBe('RIFFdemoWAVE');
    expect(seen.map(speakerOf)).toEqual(['shubh', 'ritu']);

    const always400: typeof fetch = async (_url, init) => { seen.push(init); return new Response('no', { status: 400 }); };
    seen.length = 0;
    expect(await callSarvamTts('k', { ...base, voice: 'male' }, always400, {})).toBeNull();
    expect(seen).toHaveLength(2);
    seen.length = 0;
    expect(await callSarvamTts('k', base, always400, {})).toBeNull();
    expect(seen).toHaveLength(1);
  });
});
