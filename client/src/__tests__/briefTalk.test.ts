import { describe, expect, it, vi } from 'vitest';
import { buildAgentSystemPrompt, callAgentLlm, MAX_PROMPT_CHARS, sanitizeAgentRequest, type LlmConfig } from '../../../server/llm';
import type { LlmCall } from '../logic/deliberate';
import { LINE_BROKE } from '../logic/engine';
import { shortReply, tidyReply } from '../logic/tidyReply';
import { setup } from './harness';

describe('nothing unspeakable is spoken', () => {
  it.each([
    ['**Okay** Amma, I am here.', 'Okay Amma, I am here.'],
    ['[risk:high] Please sit down.', 'Please sit down.'],
    ['{"tool":"alert_family"} Please sit down.', 'Please sit down.'],
    ['<think>she is sad</think> I am with you.', 'I am with you.'],
    ['(note: reply in Hindi) I am with you.', 'I am with you.'],
    ['Saathi: I am with you.', 'I am with you.'],
    ['- I am with you 😊', 'I am with you'],
    ['Let me check. Your tablet is the white one.', 'Your tablet is the white one.'],
    ['Okay, one moment. I am with you.', 'I am with you.'],
    ['One sec.', ''],
  ])('%s', (raw, spoken) => {
    expect(tidyReply(raw, 'en-IN')).toBe(spoken);
  });

  it('refuses a reply in the wrong script', () => {
    expect(tidyReply('ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ।', 'hi-IN')).toBe('');
    expect(tidyReply('मैं यहीं हूँ।', 'kn-IN')).toBe('');
    expect(tidyReply('मैं यहीं हूँ।', 'en-IN')).toBe('');
    expect(tidyReply('नान ঠিক', 'hi-IN')).toBe('');
    expect(tidyReply('ठीक है अम्मा, Rahul को बता दूँगी।', 'hi-IN')).toBe('ठीक है अम्मा, Rahul को बता दूँगी।');
    expect(tidyReply('ಸರಿ ಅಮ್ಮ।', 'kn-IN')).toBe('ಸರಿ ಅಮ್ಮ।');
  });

  it('keeps small talk to two sentences and keeps the question', () => {
    const long = 'That sounds like a very tiring day for you. The weather has been warm lately in the city. Many people feel sleepy. Did you rest?';
    expect(shortReply(long)).toBe('That sounds like a very tiring day for you. Did you rest?');
    expect(shortReply('I am here. Please tell me.')).toBe('I am here. Please tell me.');
    expect(shortReply('I met Dr. Rao. He is kind.')).toBe('I met Dr. Rao. He is kind.');
  });

  it('speaks the cleaned reply, and the safety rules still see the whole of it', async () => {
    const llm: LlmCall = async () => ({ status: 'ok', reply: '**अच्छा** अम्मा, मैं सुन रही हूँ। {debug}', toolCalls: [] });
    const t = setup(llm);
    t.hear('saathi, kuch baat karo');
    await vi.waitFor(() => expect(t.said()).toContain('अच्छा अम्मा, मैं सुन रही हूँ।'));
    expect(t.said()).not.toMatch(/[*{}]/);

    // Advice hidden in a third sentence is not simply trimmed away: the family hears of it.
    const bad = setup(async () => ({ status: 'ok', reply: 'अच्छा अम्मा। मैं सुन रही हूँ। आप दो गोली ले लीजिए।', toolCalls: [] }));
    bad.hear('saathi, kuch baat karo');
    await vi.waitFor(() => expect(bad.db.get('alert').some((a) => a.title === 'An AI reply was blocked')).toBe(true));
    expect(bad.said()).not.toContain('दो गोली');
  });
});

describe('a failed reply is never silence', () => {
  it.each([
    ['saathi, kuch baat karo', LINE_BROKE['hi-IN']],
    ['saathi, please talk with me about the garden', LINE_BROKE['en-IN']],
  ])('says the line broke up, in her language: %s', async (said, line) => {
    const t = setup(async () => ({ status: 'error' }));
    t.hear(said);
    await vi.waitFor(() => expect(t.spoken).toContain(line));
  });

  const config = { provider: 'openai', model: 'm', key: 'k' } as LlmConfig;
  const request = sanitizeAgentRequest({ text: 'hello', language: 'en-IN' })!;
  const good = () => new Response(JSON.stringify({ choices: [{ message: { content: 'Hello.' } }] }), { status: 200 });

  it('tries a second time after a dropped call or a server fault, and not after a bad key', async () => {
    const dropped = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(good());
    expect(await callAgentLlm(config, request, dropped)).toMatchObject({ reply: 'Hello.' });
    const faulty = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(good());
    expect(await callAgentLlm(config, request, faulty)).toMatchObject({ reply: 'Hello.' });
    const refused = vi.fn().mockResolvedValue(new Response('', { status: 401 }));
    expect(await callAgentLlm(config, request, refused)).toBeNull();
    expect(refused).toHaveBeenCalledTimes(1);
    const down = vi.fn().mockRejectedValue(new Error('network'));
    expect(await callAgentLlm(config, request, down)).toBeNull();
    expect(down).toHaveBeenCalledTimes(2);
  });
});

describe('the prompt', () => {
  const full = (n: number, fill: string) => Array.from({ length: n }, () => fill.repeat(40));

  it('ends with the length rule: two examples in Hindi, the English one and the language line in English', () => {
    const hindi = buildAgentSystemPrompt(sanitizeAgentRequest({ text: 'hello', language: 'hi-IN' })!);
    expect(hindi.slice(hindi.indexOf('HOW LONG TO SPEAK')).match(/^Example\./gm)).toHaveLength(2);
    expect(hindi.trim().endsWith('"How lovely, that must have cheered you up. What did you two talk about?"')).toBe(true);
    const prompt = buildAgentSystemPrompt(sanitizeAgentRequest({ text: 'hello', language: 'en-IN' })!);
    expect(prompt.slice(prompt.indexOf('HOW LONG TO SPEAK')).match(/^Example\./gm)).toHaveLength(1);
    expect(prompt.trim().endsWith('LANGUAGE: English words only. No Hindi, no Hinglish.')).toBe(true);
    expect(prompt.length).toBeLessThan(MAX_PROMPT_CHARS);
  });

  it(`never exceeds ${MAX_PROMPT_CHARS} characters, however long the history`, () => {
    const request = sanitizeAgentRequest({
      text: 'hello', language: 'hi-IN',
      conditions: full(50, 'condition '), allergies: full(50, 'allergy '), avoid: full(50, 'avoid '), allowedFoods: full(50, 'food '),
      comfortPlan: full(40, 'step ').map((s) => ({ symptom: s, steps: full(10, 'rest ') })),
      turns: full(30, 'turn ').map((text) => ({ who: 'amma', text })),
      importantEpisodes: full(40, 'episode ').map((text) => ({ date: '2026-12-01', time: '10:00', type: 'note', text, salience: 1 })),
      dailySummaries: full(10, 'summary ').map((text) => ({ date: '2026-12-01', text })),
    })!;
    const prompt = buildAgentSystemPrompt(request);
    expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_CHARS);
    expect(prompt).toContain('Safety rules');
    expect(prompt).toContain('HOW LONG TO SPEAK');
  });
});
