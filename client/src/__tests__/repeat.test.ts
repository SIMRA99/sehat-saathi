import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { setup } from './harness';

/** A model that only talks: it claims to record the dose but calls no tool. */
const chatty: LlmCall = async () => ({ status: 'ok', reply: 'बहुत अच्छा अम्मा, मैं रिकॉर्ड कर देती हूँ। तबियत कैसी है?', toolCalls: [] });

describe('a clear dose answer is recorded even when the AI only chats', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks once, confirms once, logs the dose and moves on', async () => {
    const t = setup(chatty);
    t.saathi.aiStatus = 'key_set';
    t.startMorning();
    await vi.advanceTimersByTimeAsync(10_000);
    t.hear('haan le li');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.saathi.call?.state).toBe('CONFIRM');
    t.hear('haan');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.dose('bp').status).toBe('taken');
  });
});
