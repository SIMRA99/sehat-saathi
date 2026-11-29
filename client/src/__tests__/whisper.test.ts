import { describe, expect, it } from 'vitest';
import { matchIntent } from '../logic/intents';
import { detectDistress } from '../logic/distress';
import { downsample, encodeWav } from '../voice/whisperRecognizer';

describe('audio for local Whisper', () => {
  it('downsamples 48 kHz to 16 kHz', () => {
    const input = new Float32Array(4800).fill(0.5);
    const out = downsample(input, 48000, 16000);
    expect(out.length).toBe(1600);
    expect(out[10]).toBeCloseTo(0.5);
  });
  it('writes a valid 16-bit mono WAV header', async () => {
    const wav = encodeWav(new Float32Array(160), 16000);
    const bytes = new Uint8Array(await wav.arrayBuffer());
    const text = (a: number, b: number) => String.fromCharCode(...bytes.slice(a, b));
    expect([text(0, 4), text(8, 12), text(36, 40)]).toEqual(['RIFF', 'WAVE', 'data']);
    expect(bytes.length).toBe(44 + 320);
  });
});

describe('Whisper writes Hindi in Devanagari: the same meaning is understood', () => {
  it.each([
    ['हाँ, ले ली।', 'TAKEN'], ['अभी लेती हूँ', 'TAKING_NOW'], ['बाद में', 'LATER'], ['याद नहीं', 'UNSURE'],
    ['मैं भूल गई', 'FORGOT'], ['नहीं ली', 'NOT_TAKEN'], ['ठीक है', 'OK'], ['शुगर वाली कौन सी है?', 'WHICH_PILL'],
  ])('%s -> %s', (text, intent) => expect(matchIntent(text).intent).toBe(intent));
  it.each([['मुझे चक्कर आ रहा है', 'dizzy'], ['सीने में दर्द हो रहा है', 'chest pain'], ['बचाओ!', 'a call for help'], ['मैं गिर गई', 'a fall']])(
    '%s is distress', (text, symptom) => expect(detectDistress(text)?.symptom).toBe(symptom),
  );
});
