import { describe, expect, it, vi } from 'vitest';
import { buildAgentSystemPrompt, callAgentLlm, lengthBlock, parseAgentResponse, sanitizeAgentRequest, type LlmConfig } from '../../../server/llm';

const openai = (content: string, tool_calls?: unknown) => ({ choices: [{ message: { content, ...(tool_calls ? { tool_calls } : {}) } }] });

describe('spoken replies in one step', () => {
  it('carries the dose id through sanitizeAgentRequest', () => {
    const today = {
      date: '2026-01-01', time: '9:00 AM',
      doses: [{ doseId: 'dose-1', medicine: 'Metformin', slot: '08:00', status: 'pending' }],
      promises: [], symptomsAndComfort: [], openQuestions: [],
    };
    const req = sanitizeAgentRequest({ text: 'hello', language: 'en-IN', today })!;
    expect(req.today?.doses[0].doseId).toBe('dose-1');
  });

  it('keeps English prompts English and Hindi prompts Hindi', () => {
    const en = buildAgentSystemPrompt(sanitizeAgentRequest({ text: 'hello', language: 'en-IN' })!);
    expect(en.split('\n').pop()).toBe('LANGUAGE: English words only. No Hindi, no Hinglish.');
    expect(lengthBlock('en-IN').join('\n')).not.toMatch(/[\u0900-\u097F]/);
    const hi = buildAgentSystemPrompt(sanitizeAgentRequest({ text: 'namaste', language: 'hi-IN' })!);
    expect(hi).toContain('अरे, रात लंबी लगी होगी');
  });

  it('accepts a 400 character reply and rejects a 700 character one', () => {
    expect(parseAgentResponse('openai', openai('a'.repeat(400)))?.reply).toHaveLength(400);
    expect(parseAgentResponse('openai', openai('a'.repeat(700)))).toBeNull();
  });

  it('returns both the text and the tool call', () => {
    const call = [{ id: 'c1', type: 'function', function: { name: 'ask_family', arguments: '{}' } }];
    const reply = parseAgentResponse('openai', openai('I will ask them, Amma.', call));
    expect(reply?.reply).toBe('I will ask them, Amma.');
    expect(reply?.toolCalls).toHaveLength(1);
    const anthropic = parseAgentResponse('anthropic', {
      content: [{ type: 'text', text: 'I will ask them, Amma.' }, { type: 'tool_use', id: 'c1', name: 'ask_family', input: {} }],
    });
    expect(anthropic?.reply).toBe('I will ask them, Amma.');
    expect(anthropic?.toolCalls).toHaveLength(1);
  });

  it('retries once without reasoning_effort after HTTP 400', async () => {
    const config = { provider: 'openai', key: 'test', model: 'm', reasoningEffort: 'minimal' } as unknown as LlmConfig;
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? new Response('{}', { status: 400 })
        : new Response(JSON.stringify(openai('Hello Amma.')), { status: 200 });
    });
    const req = sanitizeAgentRequest({ text: 'hello', language: 'en-IN' })!;
    const reply = await callAgentLlm(config, req, fetchImpl as unknown as typeof fetch);
    expect(reply?.reply).toBe('Hello Amma.');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(bodies[0]).toHaveProperty('reasoning_effort');
    expect(bodies[1]).not.toHaveProperty('reasoning_effort');
  });
});
