import { afterEach, describe, expect, it, vi } from 'vitest';
import { callSarvamTts, sanitizeTtsRequest, type TtsRequest } from '../../../server/sarvam';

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
