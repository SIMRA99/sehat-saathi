import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { setup } from './harness';

describe('only calling Saathi', () => {
  it.each(['ji beta', 'जी बेटा', 'haan Saathi', 'beta'])('"%s" gets an invitation, not an AI call or a family question', (text) => {
    let calls = 0;
    const ai: LlmCall = async () => { calls++; return { status: 'error' }; };
    const t = setup(ai);
    t.saathi.aiStatus = 'key_set';
    const before = t.db.get('consult').length;
    t.hear(text);
    expect(t.spoken.at(-1)).toContain('बोलिए');
    expect(calls).toBe(0);
    expect(t.db.get('consult')).toHaveLength(before);
  });

  it.each(['thik hai beta', 'ठीक है बेटा', 'accha beta', 'ok Saathi'])('"%s" is simply acknowledged', (text) => {
    let calls = 0;
    const ai: LlmCall = async () => { calls++; return { status: 'error' }; };
    const t = setup(ai);
    t.saathi.aiStatus = 'key_set';
    t.hear(text);
    expect(t.spoken.at(-1)).toContain('ठीक है');
    expect(calls).toBe(0);
  });
});
