import { describe, expect, it, vi } from 'vitest';
import { callLlm, parseReply, readConfig, sanitizeContext } from '../../../server/llm';
import { buildRequest, type LlmResponse } from '../logic/deliberate';
import { FALLBACK_LINE } from '../logic/engine';
import { seedProtected } from '../store/seed';
import { setup } from './harness';

describe('server LLM route', () => {
  it('is off without a real key', () => {
    expect(readConfig({})).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: '' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'your-key-here' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'k', LLM_MODEL: 'model-name-here' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'k', LLM_MODEL: 'my-model' })?.model).toBe('my-model');
    expect(readConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: 'k' })?.model).toBe('gpt-4o-mini');
  });
  it('rejects malformed replies', () => {
    expect(parseReply('{"reply":"Theek hai","action":"none","params":{}}')?.action).toBe('none');
    expect(parseReply('```json\n{"reply":"ok","action":"none"}\n```')?.reply).toBe('ok');
    for (const bad of ['hello', '{"reply":"x","action":"dance"}', '{"action":"none"}', '{"reply":"x","action":"none","params":[1]}']) expect(parseReply(bad)).toBeNull();
  });
  it('never forwards the address or contacts', () => {
    const p = seedProtected();
    const request = buildRequest(p, [], [], 'kaisi ho');
    const sent = JSON.stringify(sanitizeContext({ ...request, address: p.elder.address, contacts: p.contacts }));
    for (const secret of [p.elder.address, p.contacts.family.phone, p.contacts.guardian.name]) {
      expect(JSON.stringify(request)).not.toContain(secret);
      expect(sent).not.toContain(secret);
    }
  });
  it('returns null when the provider fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = { provider: 'openai' as const, key: 'k', model: 'm' };
    const context = sanitizeContext({ text: 'hi' })!;
    expect(await callLlm(config, context, async () => new Response('no', { status: 500 }))).toBeNull();
    expect(await callLlm(config, context, async () => { throw new Error('timeout'); })).toBeNull();
  });
});

describe('client handling of AI replies', () => {
  const ask = async (response: LlmResponse) => {
    const t = setup(async () => response);
    t.hear('saathi, kuch baat karo');
    await new Promise((r) => setTimeout(r, 0));
    return t;
  };
  it('uses the scripted line when no key is set', async () => {
    const t = await ask({ status: 'key_not_set' });
    expect(t.said()).toContain(FALLBACK_LINE);
    expect(t.saathi.aiStatus).toBe('key_not_set');
  });
  it('speaks a safe reply', async () => {
    expect((await ask({ status: 'ok', reply: 'Main yahin hoon Amma.', action: 'none' })).said()).toContain('Main yahin hoon Amma.');
  });
  it('blocks dose advice and tells the family', async () => {
    const t = await ask({ status: 'ok', reply: 'Do goli le lijiye.', action: 'none' });
    expect(t.said()).not.toContain('Do goli');
    expect(t.db.get('alert').at(-1)!.title).toBe('An AI reply was blocked');
  });
  it('never blocks an emergency action', async () => {
    const t = await ask({ status: 'ok', reply: 'Do goli lo', action: 'emergency', params: { symptom: 'chest pain' } });
    expect(t.saathi.alertLevel).toBe('emergency');
    expect(t.said()).not.toContain('Do goli');
  });
});
