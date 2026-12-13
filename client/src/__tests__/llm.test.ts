import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import {
  AGENT_TOOLS,
  callAgentLlm,
  callLlm,
  callPhotoLlm,
  parseAgentResponse,
  parseReply,
  readConfig,
  sanitizeAgentRequest,
  sanitizeContext,
  sanitizePhotoRequest,
} from '../../../server/llm';
import { buildRequest, type LlmResponse } from '../logic/deliberate';
import { FALLBACK_LINE } from '../logic/engine';
import { NOT_UNDERSTOOD } from '../logic/offScript';
import { seedProtected } from '../store/seed';
import { setup } from './harness';

describe('server LLM route', () => {
  it('is off without a real key', () => {
    expect(readConfig({})).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: '' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'your-key-here' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'k', LLM_MODEL: 'model-name-here' })).toBeNull();
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'k', LLM_MODEL: 'my-model' })?.model).toBe('my-model');
    // Anthropic's own key and model leave the Azure settings untouched, so switching back is one setting.
    const both = { LLM_API_KEY: 'azure-k', LLM_MODEL: 'gpt-dep', AZURE_OPENAI_ENDPOINT: 'https://x.openai.azure.com', ANTHROPIC_API_KEY: 'ant-k' };
    expect(readConfig({ ...both, LLM_PROVIDER: 'anthropic' })).toMatchObject({ provider: 'anthropic', key: 'ant-k', model: 'claude-haiku-5-5' });
    expect(readConfig({ ...both, LLM_PROVIDER: 'anthropic', ANTHROPIC_MODEL: 'claude-sonnet-5-5' })?.model).toBe('claude-sonnet-5-5');
    expect(readConfig({ ...both, LLM_PROVIDER: 'azure' })).toMatchObject({ provider: 'azure', key: 'azure-k', model: 'gpt-dep' });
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

describe('"say" inside tool calls', () => {
  const SAY_TOOLS = ['ask_family', 'alert_family', 'record_observation', 'record_routine_time', 'remember_fact', 'schedule_checkin'];

  it('is required on exactly the pass-on tools', () => {
    for (const t of AGENT_TOOLS) {
      const params = t.parameters as { properties: Record<string, unknown>; required?: string[] };
      if (SAY_TOOLS.includes(t.name)) {
        expect(params.required).toContain('say');
        expect(params.properties.say).toBeTruthy();
      } else {
        expect(params.properties.say).toBeUndefined();
      }
    }
  });

  it('is kept, cut at 600 characters, and loses a trailing risk tag (OpenAI shape)', () => {
    const args = JSON.stringify({ reason: 'r', say: `${'a'.repeat(700)} [risk:high]` });
    const out = parseAgentResponse('openai', { choices: [{ message: { content: '', tool_calls: [{ id: '1', function: { name: 'ask_family', arguments: args } }] } }] });
    expect((out?.toolCalls[0].args.say as string).length).toBe(600);
    const tagged = JSON.stringify({ reason: 'r', say: 'I will ask Rahul. [risk:high]' });
    const out2 = parseAgentResponse('openai', { choices: [{ message: { content: 'Ok [risk:medium]', tool_calls: [{ id: '1', function: { name: 'ask_family', arguments: tagged } }] } }] });
    expect(out2?.toolCalls[0].args.say).toBe('I will ask Rahul.');
    expect(out2?.risk).toBe('high');
  });

  it('is kept and cleaned the same way (Anthropic shape)', () => {
    const out = parseAgentResponse('anthropic', {
      content: [{ type: 'tool_use', id: '1', name: 'alert_family', input: { title: 't', message: 'm', say: 'I am telling Rahul. [risk:high]' } }],
    });
    expect(out?.toolCalls[0].args.say).toBe('I am telling Rahul.');
    expect(out?.risk).toBe('high');
  });
});

describe('Azure OpenAI provider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const baseAzureEnv = {
    LLM_PROVIDER: 'azure',
    LLM_API_KEY: 'az-secret-key',
    LLM_MODEL: 'my-gpt4o-deploy',
    AZURE_OPENAI_ENDPOINT: 'https://my-resource.openai.azure.com/',
  };

  it('requires key, deployment name, and an https endpoint, with default api-version', () => {
    expect(readConfig({ ...baseAzureEnv, LLM_API_KEY: '' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, LLM_API_KEY: 'your-key-here' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, LLM_MODEL: '' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, LLM_MODEL: 'model-name-here' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, AZURE_OPENAI_ENDPOINT: '' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, AZURE_OPENAI_ENDPOINT: 'https://your-resource.openai.azure.com' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, AZURE_OPENAI_ENDPOINT: 'http://my-resource.openai.azure.com' })).toBeNull();
    expect(readConfig({ ...baseAzureEnv, AZURE_OPENAI_ENDPOINT: 'not-a-url' })).toBeNull();

    expect(readConfig(baseAzureEnv)).toEqual({
      provider: 'azure',
      key: 'az-secret-key',
      model: 'my-gpt4o-deploy',
      endpoint: 'https://my-resource.openai.azure.com',
      apiVersion: '2024-12-01-preview',
    });

    expect(readConfig({ ...baseAzureEnv, AZURE_OPENAI_API_VERSION: '2025-01-01-preview' })?.apiVersion).toBe('2025-01-01-preview');
  });

  it('uses Azure deployment URL and api-key header (no Authorization) across chat, agent, and photo reading', async () => {
    const config = readConfig(baseAzureEnv)!;
    const expectedUrl = 'https://my-resource.openai.azure.com/openai/deployments/my-gpt4o-deploy/chat/completions?api-version=2024-12-01-preview';
    const seen: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];

    const makeFetch = (content: string | null, toolCalls?: unknown[]): typeof fetch => async (input, init) => {
      const headers = Object.fromEntries(
        Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]),
      );
      seen.push({
        url: String(input),
        headers,
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({
        choices: [{ message: { content, ...(toolCalls ? { tool_calls: toolCalls } : {}) } }],
      }), { status: 200 });
    };

    const chatReply = await callLlm(
      config,
      sanitizeContext({ text: 'namaste' })!,
      makeFetch('{"reply":"ठीक है अम्मा।","action":"none","params":{}}'),
    );
    expect(chatReply).toEqual({ reply: 'ठीक है अम्मा।', action: 'none', params: {} });

    const agentReply = await callAgentLlm(
      config,
      sanitizeAgentRequest({ text: 'haan le li' })!,
      makeFetch(null, [{ id: 'tc1', type: 'function', function: { name: 'read_schedule', arguments: '{}' } }]),
    );
    expect(agentReply).toEqual({ reply: '', toolCalls: [{ id: 'tc1', name: 'read_schedule', args: {} }] });

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const photoReply = await callPhotoLlm(
      config,
      sanitizePhotoRequest({ kind: 'prescription', dataUrl: tinyPng })!,
      makeFetch(JSON.stringify({
        allowedFoods: ['dal'],
        avoidFoods: [],
        conditions: [],
        allergies: [],
        hasBpMachine: null,
        medicineSuggestions: [{ name: 'Metformin', description: 'white tablet', scheduleNote: 'after breakfast' }],
        notes: '',
      })),
    );
    expect(photoReply?.allowedFoods).toEqual(['dal']);
    expect(photoReply?.medicineSuggestions[0].name).toBe('Metformin');

    expect(seen).toHaveLength(3);
    for (const call of seen) {
      expect(call.url).toBe(expectedUrl);
      expect(call.headers['api-key']).toBe('az-secret-key');
      expect(call.headers.authorization).toBeUndefined();
    }
    expect(Array.isArray(seen[1].body.tools)).toBe(true);
    expect(JSON.stringify(seen[2].body.messages)).toContain('image_url');
  });

  it('never logs or leaks the Azure key or endpoint to the client', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const secretKey = 'az-top-secret-key-999';
    const secretHost = 'secret-az-host.openai.azure.com';
    const env = {
      LLM_PROVIDER: 'azure',
      LLM_API_KEY: secretKey,
      LLM_MODEL: 'deploy-1',
      AZURE_OPENAI_ENDPOINT: `https://${secretHost}/`,
      STT_URL: '',
    };

    const config = readConfig(env)!;
    await callAgentLlm(
      config,
      sanitizeAgentRequest({ text: 'hello' })!,
      async () => new Response(`${secretHost} ${secretKey}`, { status: 500 }),
    );
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain(secretKey);
    expect(logged).not.toContain(secretHost);

    const app = createApp({
      env,
      fetchImpl: async () => new Response(`${secretHost} ${secretKey}`, { status: 500 }),
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const healthText = await (await fetch(`${baseUrl}/api/health`)).text();
      expect(JSON.parse(healthText)).toMatchObject({ ok: true, llm: 'key_set', llmProvider: 'azure' });
      expect(healthText).not.toContain(secretKey);
      expect(healthText).not.toContain(secretHost);

      const chatText = await (await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseUrl },
        body: JSON.stringify({ text: 'namaste' }),
      })).text();
      expect(chatText).not.toContain(secretKey);
      expect(chatText).not.toContain(secretHost);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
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
    // Heard clearly, so not "I couldn't hear you": an honest "I did not understand" and what Saathi can do.
    expect(t.said()).toContain(NOT_UNDERSTOOD['hi-IN']('अम्मा'));
    expect(t.said()).not.toContain(FALLBACK_LINE);
    expect(t.saathi.aiStatus).toBe('key_not_set');
  });
  it('speaks a safe reply', async () => {
    expect((await ask({ status: 'ok', reply: 'Main yahin hoon Amma.', action: 'none' })).said()).toContain('Main yahin hoon Amma.');
  });
  it('blocks dose advice and asks the family instead', async () => {
    const t = await ask({ status: 'ok', reply: 'Do goli le lijiye.', action: 'none' });
    expect(t.said()).not.toContain('Do goli');
    expect(t.db.get('alert').some((a) => a.title === 'An AI reply was blocked')).toBe(true);
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'blocked', status: 'open' });
    expect(t.spoken.at(-1)).toBe('यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।');
  });
  it('asks the family when the AI itself is not sure', async () => {
    const t = await ask({ status: 'ok', reply: 'Pata nahi.', action: 'ask_family' });
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'blocked' });
    expect(t.said()).not.toContain('Pata nahi');
  });
  it('never blocks an emergency action', async () => {
    const t = await ask({ status: 'ok', reply: 'Do goli lo', action: 'emergency', params: { symptom: 'chest pain' } });
    expect(t.saathi.alertLevel).toBe('emergency');
    expect(t.said()).not.toContain('Do goli');
  });
});
