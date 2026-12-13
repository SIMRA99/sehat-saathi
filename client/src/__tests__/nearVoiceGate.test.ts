import { describe, expect, it } from 'vitest';
import { NearVoiceGate } from '../voice/nearVoiceGate';

const MS = 40;
const frame = (level: number) => new Float32Array(1920).fill(level);
const feed = (g: NearVoiceGate, level: number, n: number) => Array.from({ length: n }, () => g.pass(frame(level), level, MS));
const silent = (f: Float32Array | null) => f !== null && f.every((x) => x === 0);

describe('only the near voice reaches the live speech-to-text', () => {
  it('sends a noisy room out as silence', () => {
    const g = new NearVoiceGate();
    const out = feed(g, 0.02, 100); // steady talk across the hall
    expect(out.slice(-40).every(silent)).toBe(true);
  });

  it('lets a near voice through over that room, with the start of the word kept', () => {
    const g = new NearVoiceGate();
    feed(g, 0.02, 100);
    g.pass(frame(0.021), 0.021, MS);              // the last quiet frame before she speaks
    const atOnset = g.pass(frame(0.2), 0.2, MS);  // she speaks: the frame just before comes out whole
    expect(silent(atOnset)).toBe(false);
    const during = feed(g, 0.2, 10);
    expect(during.every((f) => f !== null && f[0] === Math.fround(0.2))).toBe(true);
  });

  it('keeps a short tail after she stops, then goes back to silence', () => {
    const g = new NearVoiceGate();
    feed(g, 0.02, 100);
    feed(g, 0.2, 10);
    const after = feed(g, 0.02, 40);
    expect(silent(after[5])).toBe(false);  // 240 ms after: still open
    expect(silent(after[39])).toBe(true);  // 1.6 s after: closed
  });

  it('passes quiet speech in a quiet room', () => {
    const g = new NearVoiceGate();
    feed(g, 0.002, 50);
    feed(g, 0.03, 2);
    expect(silent(g.pass(frame(0.03), 0.03, MS))).toBe(false);
  });

  it('the first frame has nothing before it to send', () => {
    expect(new NearVoiceGate().pass(frame(0.1), 0.1, MS)).toBeNull();
  });
});
