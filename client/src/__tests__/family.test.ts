import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { setup } from './harness';

/** A model that wrongly sends everything to the family, then replies once it is told no. */
const eager: LlmCall = async (req) => req.steps?.length
  ? { status: 'ok', reply: 'अच्छा अम्मा।' }
  : { status: 'ok', toolCalls: [{ id: 'f1', name: 'ask_family', args: { reason: 'unsure' } }] };

describe('only real questions reach the family', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([['aaj mera din achha tha', 0], ['kya aap Rahul se pooch sakti hain', 1]])('"%s"', async (text, added) => {
    const t = setup(eager);
    t.saathi.aiStatus = 'key_set';
    const before = t.db.get('consult').length;
    t.hear(`saathi ${text}`);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.db.get('consult').length - before).toBe(added);
  });
});
