import { describe, expect, it } from 'vitest';
import { callAgentLlm, readUsage, sanitizeAgentRequest, type LlmConfig } from '../../../server/llm';
import { readRates } from '../../../server/rates';
import { conversations } from '../logic/conversations';
import { costInr, Meter } from '../logic/meter';
import { MINUTE } from '../logic/time';
import { memoryStorage } from '../store/db';
import { setup } from './harness';

const record = (t: ReturnType<typeof setup>) => ({ alerts: t.db.get('alert'), consults: t.db.get('consult'), tasks: t.db.get('task') });

describe('conversations read back from the record', () => {
  it('splits on a long pause and shows language, urgency, flags and what was promised', () => {
    const t = setup();
    t.db.update('transcript', () => []);
    t.db.update('consult', () => []);
    t.db.update('alert', () => []);
    t.hear('Saathi, can I take two tablets?');
    t.wait(10 * MINUTE);
    t.hear('mere seene mein dard ho raha hai');
    const [first, second] = conversations(t.db.get('transcript'), record(t), 'Rahul');
    expect(first).toMatchObject({ why: 'Saathi, can I take two tablets?', language: 'en-IN' });
    expect(first.promised[0]).toMatch(/^Ask Rahul:/);
    expect(first.urgency).not.toBe('emergency');
    expect(second).toMatchObject({ urgency: 'emergency', language: 'hi-IN' });
    expect(second.flags.join()).toMatch(/EMERGENCY: chest pain/);
  });
});

describe('the cost meter', () => {
  it('adds up what happened inside a conversation and survives a reload', () => {
    let now = 1_000_000;
    const storage = memoryStorage();
    const meter = new Meter(storage, () => now);
    meter.record({ listenSeconds: 3, spokenChars: 100 });
    now += 60_000;
    meter.record({ inputTokens: 1000, cachedTokens: 500, outputTokens: 40 });
    meter.flush();
    const again = new Meter(storage, () => now);
    expect(again.between(0, now)).toMatchObject({ listenSeconds: 3, spokenChars: 100, inputTokens: 1000, cachedTokens: 500, outputTokens: 40 });
    expect(again.between(now - 1000, now).spokenChars).toBe(0);
    expect(costInr(again.between(0, now), { sttPerHour: 3600, ttsPer10kChars: 100, inputPerMillion: 1000, cachedPerMillion: 0, outputPerMillion: 1000 })).toBeCloseTo(3 + 1 + 1 + 0.04);
  });

  it('shows no money unless the owner gave the rates', () => {
    expect(readRates({})).toBeNull();
    expect(readRates({ RATE_INR_STT_PER_HOUR: '30', RATE_INR_TTS_PER_10K_CHARS: '', RATE_INR_LLM_INPUT_PER_M: '1', RATE_INR_LLM_OUTPUT_PER_M: '2' })).toBeNull();
    expect(readRates({ RATE_INR_STT_PER_HOUR: '30', RATE_INR_TTS_PER_10K_CHARS: '30', RATE_INR_LLM_INPUT_PER_M: '10', RATE_INR_LLM_OUTPUT_PER_M: '40' }))
      .toMatchObject({ cachedPerMillion: 10 });
  });

  it('reads token counts from either provider', async () => {
    expect(readUsage({ usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 80 }, completion_tokens: 9 } }))
      .toEqual({ inputTokens: 20, cachedTokens: 80, cacheWriteTokens: 0, outputTokens: 9 });
    expect(readUsage({ usage: { input_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 3, output_tokens: 2 } }))
      .toEqual({ inputTokens: 5, cachedTokens: 7, cacheWriteTokens: 3, outputTokens: 2 });
    expect(readUsage({})).toBeUndefined();
    const body = { choices: [{ message: { content: 'Hello.' } }], usage: { prompt_tokens: 10, completion_tokens: 2 } };
    const reply = await callAgentLlm({ provider: 'openai', model: 'm', key: 'k' } as LlmConfig, sanitizeAgentRequest({ text: 'hello' })!, async () => new Response(JSON.stringify(body)));
    expect(reply?.usage).toMatchObject({ inputTokens: 10, outputTokens: 2 });
  });
});
