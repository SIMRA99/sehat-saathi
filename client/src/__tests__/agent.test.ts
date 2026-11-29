import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDotEnv, parseEnvContent } from '../../../server/env';
import {
  buildAgentProviderRequest,
  buildAgentSystemPrompt,
  callAgentLlm,
  parseAgentResponse,
  readConfig,
  sanitizeAgentRequest,
} from '../../../server/llm';
import { AGENT_TIMEOUT_MS, MAX_AGENT_STEPS, type LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedProtected, seedTables } from '../store/seed';

function setupAgent(llm?: LlmCall, opts?: { timeoutMs?: number; maxSteps?: number }) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm, opts);
  const today = dateKey(real);
  const wait = (ms: number) => { real += ms; };
  const hear = (text: string, confidence = 1) => {
    wait(1000);
    saathi.hear({ text, confidence, alternatives: [text], source: 'typed' });
  };
  const dose = (medicine: string, slot = '09:00') => db.get('dose').find((d) => d.id === `${today}:${medicine}:${slot}`)!;
  const stock = (id: string) => db.get('stock').find((s) => s.medicineId === id)!;
  const said = () => spoken.join(' | ');
  const startMorning = () => { saathi.advance(15); saathi.answer(); };
  return { saathi, db, spoken, said, hear, wait, dose, stock, startMorning, today };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('AI-first agent loop with fake model', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('routes dose replies through the multi-step tool loop and requires confirmation before marking taken', async () => {
    let step = 0;
    const llm: LlmCall = async (req) => {
      step++;
      if (req.text === 'haan le li') {
        if (!req.steps?.length) {
          return {
            status: 'ok',
            toolCalls: [
              { id: 'c1', name: 'read_schedule', args: {} },
              { id: 'c2', name: 'read_approved_memory', args: {} },
            ],
          };
        }
        if (req.steps.length === 1) {
          const doseId = req.call!.doseId;
          return { status: 'ok', toolCalls: [{ id: 'c3', name: 'propose_dose_status', args: { doseId, status: 'needs_confirm' } }] };
        }
        return { status: 'ok', reply: 'Toh aapne goli le li, sahi?' };
      }
      if (req.text === 'haan' && req.call?.state === 'CONFIRM') {
        if (!req.steps?.length) {
          return { status: 'ok', toolCalls: [{ id: 'c4', name: 'propose_dose_status', args: { doseId: req.call.doseId, status: 'taken' } }] };
        }
        return { status: 'ok', reply: '' };
      }
      return { status: 'ok', reply: 'Theek hai.' };
    };

    const t = setupAgent(llm);
    t.startMorning();
    t.hear('haan le li');
    await flush();

    expect(step).toBe(3);
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.dose('bp').status).toBe('pending');
    expect(t.said()).toContain('Toh aapne goli le li, sahi?');

    t.hear('haan');
    await flush();
    expect(t.dose('bp')).toMatchObject({ status: 'taken', transcript: 'haan le li · haan' });
    expect(t.said()).toContain('lambi safed goli');
    expect(t.db.get('decision').some((d) => d.route === 'deliberate' && d.intent.startsWith('AI_'))).toBe(true);
  });

  it('prevents AI from marking a dose taken without the confirm step', async () => {
    const llm: LlmCall = async (req) => ({
      status: 'ok',
      toolCalls: [{ id: 'bad1', name: 'propose_dose_status', args: { doseId: req.call!.doseId, status: 'taken' } }],
    });

    const t = setupAgent(llm);
    t.startMorning();
    t.hear('haan le li');
    await flush();

    // Policy rejected premature 'taken' and fell back to scripted confirmation step.
    expect(t.dose('bp').status).toBe('pending');
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.said()).toContain('Toh aapne goli le li, sahi?');
    expect(t.db.get('decision').some((d) => d.intent === 'AI_FALLBACK' && d.chosen.includes('without valid confirmation'))).toBe(true);
  });

  it('prevents AI from confirming a dose when the reply in CONFIRM state is ambiguous or negative', async () => {
    const llm: LlmCall = async (req) => ({
      status: 'ok',
      toolCalls: [{ id: 'bad2', name: 'propose_dose_status', args: { doseId: req.call!.doseId, status: 'taken' } }],
    });

    const t = setupAgent(llm);
    t.startMorning();
    // Move to CONFIRM via low-step manual or scripted turn first:
    t.saathi.call!.state = 'CONFIRM';
    t.hear('shayad');
    await flush();

    expect(t.dose('bp').status).toBe('pending');
    expect(t.db.get('decision').some((d) => d.intent === 'AI_FALLBACK')).toBe(true);
  });

  it('routes learning chats to the AI when a key is set', async () => {
    const seen: string[] = [];
    const llm: LlmCall = async (req) => {
      seen.push(req.text);
      if (!req.steps?.length) {
        return {
          status: 'ok',
          toolCalls: [{ id: 'r1', name: 'record_routine_time', args: { anchor: 'breakfast', time: '09:30' } }],
        };
      }
      return { status: 'ok', reply: 'Theek hai Amma, 9:30 likh liya.' };
    };

    const t = setupAgent(llm);
    t.db.update('state', (s) => { s.learningStart = t.today; });
    t.saathi.question = { key: 'routine.breakfast', text: 'Aap subah kitne baje nashta karti hain?' };
    t.hear('saadhe nau baje');
    await flush();

    expect(seen).toEqual(['saadhe nau baje', 'saadhe nau baje']);
    expect(t.saathi.question).toBeNull();
    expect(t.db.get('episode').some((e) => e.type === 'routine' && e.data?.value === '09:30')).toBe(true);
    expect(t.said()).toContain('9:30 likh liya');
  });

  it('guards tool calls: blocks avoid-list food proposals, unapproved BP readings, and unsafe replies', async () => {
    const tAvoid = setupAgent(async () => ({
      status: 'ok',
      toolCalls: [{ id: 'a1', name: 'propose_health_change', args: { field: 'allowed', allowedFoodToAdd: 'mithai' } }],
    }));
    tAvoid.hear('saathi, doctor ne kaha mithai kha sakti hoon');
    await flush();
    expect(tAvoid.db.get('approval')).toHaveLength(0);
    expect(tAvoid.db.get('decision').some((d) => d.intent === 'AI_FALLBACK')).toBe(true);

    const tBp = setupAgent(async () => ({
      status: 'ok',
      toolCalls: [{ id: 'b1', name: 'record_bp_reading', args: { reading: '120/80' } }],
    }));
    tBp.hear('saathi, mera BP 120/80 hai');
    await flush();
    expect(tBp.db.get('episode').some((e) => e.text.includes('BP reading 120/80'))).toBe(false);

    const tUnsafeReply = setupAgent(async () => ({ status: 'ok', reply: 'Do goli le lijiye.' }));
    tUnsafeReply.startMorning();
    tUnsafeReply.hear('haan le li');
    await flush();
    expect(tUnsafeReply.said()).not.toContain('Do goli');
    expect(tUnsafeReply.saathi.call?.state).toBe('CONFIRM');
  });

  it('caps agent loop steps at MAX_AGENT_STEPS (4) and falls back cleanly', async () => {
    let calls = 0;
    const llm: LlmCall = async () => {
      calls++;
      return { status: 'ok', toolCalls: [{ id: `s-${calls}`, name: 'read_schedule', args: {} }] };
    };
    const t = setupAgent(llm);
    t.startMorning();
    t.hear('baad mein');
    await flush();

    expect(calls).toBe(MAX_AGENT_STEPS);
    expect(t.dose('bp').callbacks).toBe(1);
    expect(t.db.get('decision').some((d) => d.intent === 'AI_FALLBACK' && d.chosen.includes('max steps'))).toBe(true);
  });

  it('falls back to scripted intent matching on error and timeout (6s)', async () => {
    const tErr = setupAgent(async () => { throw new Error('network down'); });
    tErr.startMorning();
    tErr.hear('baad mein');
    await flush();
    expect(tErr.dose('bp').callbacks).toBe(1);
    expect(tErr.said()).toContain('aadhe ghante baad');
    expect(tErr.db.get('decision').some((d) => d.intent === 'AI_FALLBACK')).toBe(true);

    vi.useFakeTimers();
    const hanging: LlmCall = () => new Promise(() => {});
    const tTimeout = setupAgent(hanging);
    tTimeout.startMorning();
    tTimeout.hear('haan le li');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(tTimeout.saathi.call?.state).toBe('CONFIRM');
    expect(tTimeout.said()).toContain('Toh aapne goli le li, sahi?');
    expect(tTimeout.db.get('decision').some((d) => d.intent === 'AI_FALLBACK' && d.chosen.includes('timed out'))).toBe(true);
  });

  it('never calls the model on high-confidence distress, during emergency, or on medical questions', async () => {
    let calls = 0;
    const llm: LlmCall = async () => { calls++; return { status: 'ok', reply: 'Should not run' }; };

    const t1 = setupAgent(llm);
    t1.hear('chakkar aa raha hai');
    await flush();
    expect(calls).toBe(0);
    expect(t1.said()).toContain('Baith jaiye.');

    const t2 = setupAgent(llm);
    t2.hear('seene mein dard ho raha hai');
    t2.hear('saathi, kuch bolo');
    await flush();
    expect(calls).toBe(0);
    expect(t2.saathi.alertLevel).toBe('emergency');

    const t3 = setupAgent(llm);
    t3.hear('saathi, kya main paracetamol le sakti hoon?');
    await flush();
    expect(calls).toBe(0);
    expect(t3.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });

    const t4 = setupAgent(llm);
    t4.hear('साथी, क्या मैं पैरासिटामोल ले सकती हूँ?');
    await flush();
    expect(calls).toBe(0);
    expect(t4.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });

    const t5 = setupAgent(llm);
    t5.hear('सीने में दर्द हो रहा है');
    await flush();
    expect(calls).toBe(0);
    expect(t5.saathi.alertLevel).toBe('emergency');

    const t6 = setupAgent(async () => ({ status: 'ok', reply: 'दो गोली ले लीजिए।' }));
    t6.startMorning();
    t6.hear('haan le li');
    await flush();
    expect(t6.said()).not.toContain('दो गोली');
    expect(t6.saathi.call?.state).toBe('CONFIRM');
  });
});

describe('server native tool calling, privacy, and .env loading', () => {
  it('instructs the AI to reply in Devanagari Hindi for hi-IN', () => {
    const req = sanitizeAgentRequest({ text: 'नमस्ते', language: 'hi-IN' })!;
    expect(buildAgentSystemPrompt(req)).toContain('Devanagari script');
  });
  it('defaults OpenAI model to gpt-4o-mini and supports Anthropic', () => {
    expect(readConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: 'sk-test' })?.model).toBe('gpt-4o-mini');
    expect(readConfig({ LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'ant-test', LLM_MODEL: 'claude-sonnet' })?.model).toBe('claude-sonnet');
  });

  it('strips addresses, phones, and contacts and validates agent request shapes', () => {
    const p = seedProtected();
    const sanitized = sanitizeAgentRequest({
      text: 'haan le li',
      elderName: p.elder.addressAs,
      address: p.elder.address,
      contacts: p.contacts,
      phone: p.contacts.family.phone,
      medicines: [{ id: 'bp', name: 'BP', purpose: 'bp', description: 'chhoti safed gol goli' }],
    });
    expect(sanitized).not.toBeNull();
    const json = JSON.stringify(sanitized);
    expect(json).not.toContain(p.elder.address);
    expect(json).not.toContain(p.contacts.family.phone);
    expect(json).not.toContain(p.contacts.guardian.name);

    expect(sanitizeAgentRequest({ text: '' })).toBeNull();
    expect(sanitizeAgentRequest({ text: 'ok', steps: [{ toolCalls: [{ id: '1', name: 'hack_system', args: {} }], toolResults: [{ id: '1', name: 'hack_system', result: {} }] }] })).toBeNull();
  });

  it('builds and parses native tool calling payloads for OpenAI and Anthropic', async () => {
    const req = sanitizeAgentRequest({
      text: 'haan le li',
      steps: [{
        toolCalls: [{ id: 't1', name: 'read_schedule', args: {} }],
        toolResults: [{ id: 't1', name: 'read_schedule', result: { doses: [] } }],
      }],
    })!;

    const openaiReq = buildAgentProviderRequest({ provider: 'openai', key: 'k', model: 'gpt-4o-mini' }, req);
    expect((openaiReq.body as { tools: unknown[]; messages: Array<{ role: string }> }).tools.length).toBeGreaterThan(5);
    expect((openaiReq.body as { messages: Array<{ role: string }> }).messages.some((m) => m.role === 'tool')).toBe(true);

    const parsedOpenAi = parseAgentResponse('openai', {
      choices: [{
        message: {
          content: null,
          tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'propose_dose_status', arguments: '{"doseId":"d1","status":"needs_confirm"}' } }],
        },
      }],
    });
    expect(parsedOpenAi).toEqual({
      reply: '',
      toolCalls: [{ id: 'tc1', name: 'propose_dose_status', args: { doseId: 'd1', status: 'needs_confirm' } }],
    });

    const anthReq = buildAgentProviderRequest({ provider: 'anthropic', key: 'k', model: 'claude-sonnet' }, req);
    expect((anthReq.body as { tools: unknown[] }).tools.length).toBeGreaterThan(5);

    const parsedAnth = parseAgentResponse('anthropic', {
      content: [
        { type: 'text', text: 'Toh aapne goli le li, sahi?' },
        { type: 'tool_use', id: 'tu1', name: 'read_schedule', input: {} },
      ],
    });
    expect(parsedAnth).toEqual({
      reply: 'Toh aapne goli le li, sahi?',
      toolCalls: [{ id: 'tu1', name: 'read_schedule', args: {} }],
    });

    // Rejects unknown tool names
    expect(parseAgentResponse('openai', {
      choices: [{ message: { tool_calls: [{ id: 'bad', type: 'function', function: { name: 'delete_all', arguments: '{}' } }] } }],
    })).toBeNull();
  });

  it('never logs conversation text or keys when provider fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = sanitizeAgentRequest({ text: 'secret-elder-utterance' })!;
    const out = await callAgentLlm(
      { provider: 'openai', key: 'secret-api-key-123', model: 'gpt-4o-mini' },
      req,
      async () => new Response('secret-elder-utterance', { status: 500 }),
    );
    expect(out).toBeNull();
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain('secret-elder-utterance');
    expect(logged).not.toContain('secret-api-key-123');
    warn.mockRestore();
  });

  it('loads .env variables without overwriting existing env vars and ignores missing files', () => {
    expect(parseEnvContent('# comment\nLLM_PROVIDER=openai\nexport LLM_API_KEY="abc"\nLLM_MODEL=\'gpt-4o-mini\'\n')).toEqual({
      LLM_PROVIDER: 'openai',
      LLM_API_KEY: 'abc',
      LLM_MODEL: 'gpt-4o-mini',
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saathi-env-'));
    const envFile = path.join(tmpDir, 'test.env');
    fs.writeFileSync(envFile, 'SAATHI_TEST_A=from_file\nSAATHI_TEST_B=from_file\n');
    const prevA = process.env.SAATHI_TEST_A;
    const prevB = process.env.SAATHI_TEST_B;
    process.env.SAATHI_TEST_A = 'already_set';
    delete process.env.SAATHI_TEST_B;

    try {
      loadDotEnv(path.join(tmpDir, 'does-not-exist.env'));
      loadDotEnv(envFile);
      expect(process.env.SAATHI_TEST_A).toBe('already_set');
      expect(process.env.SAATHI_TEST_B).toBe('from_file');
    } finally {
      if (prevA === undefined) delete process.env.SAATHI_TEST_A; else process.env.SAATHI_TEST_A = prevA;
      if (prevB === undefined) delete process.env.SAATHI_TEST_B; else process.env.SAATHI_TEST_B = prevB;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
