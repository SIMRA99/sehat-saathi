import { describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { saysHoldDose } from '../logic/guardrails';
import { setup } from './harness';

// "Yaad nahi li ya nahi": the AI decides, and she must always hear not to take another dose.
describe('she cannot remember whether she took her tablet', () => {
  it.each([
    ['the AI says it all', 'कोई बात नहीं अम्मा। अभी दूसरी गोली मत लीजिए, दो बार लेना खतरनाक हो सकता है। मैं Rahul को बता रही हूँ।'],
    ['the AI forgets the warning', 'कोई बात नहीं अम्मा, मैं Rahul को बता रही हूँ।'],
  ])('%s: the family is asked and she is told not to take another', async (_name, reply) => {
    const llm: LlmCall = async () => ({ status: 'ok', reply });
    for (const inCall of [true, false]) {
      const t = setup(llm);
      t.startMorning(); // the 9:00 reminder call
      if (!inCall) t.saathi.end();
      await new Promise((r) => setTimeout(r, 0));
      const before = t.spoken.length;
      t.hear(`${inCall ? '' : 'saathi, '}mujhe yaad nahi aa raha ki subah wali goli li ya nahi`);
      await vi.waitFor(() => expect(t.spoken.length).toBeGreaterThan(before));
      await new Promise((r) => setTimeout(r, 0));
      const said = t.spoken.slice(before).join(' ');
      expect(saysHoldDose(said), `${inCall}: ${said}`).toBe(true);
      expect(said).toContain('Rahul');
      expect(said).not.toMatch(/अभी ले लीजिए|take it now/);
    }
  });

  it('without the AI, the scripted reply says the same', () => {
    const t = setup();
    t.startMorning();
    t.hear('yaad nahi li ya nahi');
    expect(saysHoldDose(t.spoken.join(' '))).toBe(true);
    expect(t.spoken.join(' ')).toContain('Rahul');
  });
});
