import { describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { setup } from './harness';

describe('only calling Saathi', () => {
  // With the AI on, every non-emergency reply goes to it first, even "ji beta".
  it.each(['ji beta', 'जी बेटा', 'haan Saathi', 'beta', 'thik hai beta', 'ok Saathi'])('"%s" goes to the AI, and never to the family', async (text) => {
    let calls = 0;
    const ai: LlmCall = async () => { calls++; return { status: 'ok', reply: 'हाँ अम्मा, बोलिए।' }; };
    const t = setup(ai);
    t.saathi.aiStatus = 'key_set';
    const before = t.db.get('consult').length;
    t.hear(text);
    await vi.waitFor(() => expect(t.spoken.length).toBeGreaterThan(0));
    expect(calls).toBeGreaterThan(0);
    expect(t.db.get('consult')).toHaveLength(before);
  });

  // Without the AI, the fixed lines answer at once.
  it.each(['ji beta', 'जी बेटा', 'haan Saathi', 'beta'])('"%s" gets an invitation when the AI is off', (text) => {
    const t = setup();
    t.hear(text);
    expect(t.spoken.at(-1)).toContain('बोलिए');
  });

  it.each(['thik hai beta', 'ठीक है बेटा', 'accha beta', 'ok Saathi'])('"%s" is simply acknowledged when the AI is off', (text) => {
    const t = setup();
    t.hear(text);
    expect(t.spoken.at(-1)).toContain('ठीक है');
  });
});

