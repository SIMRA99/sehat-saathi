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
import { AGENT_TIMEOUT_MS, MAX_AGENT_STEPS, PROACTIVE_TIMEOUT_MS, type AgentRequest, type LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { atTime, dateKey } from '../logic/time';
import { todayObservations } from '../logic/today';
import { Db, memoryStorage } from '../store/db';
import { seedProtected, seedTables } from '../store/seed';

function setupAgent(llm?: LlmCall, opts?: { timeoutMs?: number; maxSteps?: number; fastClearAnswers?: boolean }) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm, { fastClearAnswers: false, ...opts });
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
      if (req.phrase) return { status: 'ok', reply: '' };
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
        return { status: 'ok', reply: 'आपने ग़ोलि ली, सही?' };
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
    const spokenBeforeConfirm = t.spoken.length;
    t.hear('haan le li');
    await flush();

    expect(step).toBe(3);
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.dose('bp').status).toBe('pending');
    expect(t.spoken.slice(spokenBeforeConfirm)).toEqual(['तो आपने गोली ले ली है ना?']);
    expect(t.saathi.lastLine).toBe('तो आपने गोली ले ली है ना?');
    expect(t.saathi.lastLine).not.toContain('आपने ग़ोलि ली');

    t.hear('haan');
    await flush();
    expect(t.dose('bp')).toMatchObject({ status: 'taken', transcript: 'haan le li · haan' });
    expect(t.said()).toContain('लंबी सफेद गोली');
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
    expect(t.said()).toContain('तो आपने गोली ले ली है ना?');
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
    // startMorning() is a separate proactive ring-greeting turn; cap applies to this user turn.
    calls = 0;
    t.hear('baad mein');
    await flush();

    expect(calls).toBe(MAX_AGENT_STEPS);
    expect(t.dose('bp').callbacks).toBe(1);
    expect(t.db.get('decision').some((d) => d.intent === 'AI_FALLBACK' && d.chosen.includes('max steps'))).toBe(true);

    // Even when a 4-step user turn finishes a call into a learning question or comfort step, total calls stay <= 4.
    let comfortTurnCalls = 0;
    const tComfort = setupAgent(async (req) => {
      comfortTurnCalls++;
      if ((req.steps?.length ?? 0) < 3) {
        return { status: 'ok', toolCalls: [{ id: `r-${comfortTurnCalls}`, name: 'read_schedule', args: {} }] };
      }
      if (req.steps?.length === 3) {
        return { status: 'ok', toolCalls: [{ id: 'cm1', name: 'suggest_comfort_step', args: { symptom: 'dizzy' } }] };
      }
      return { status: 'ok', reply: '' };
    });
    tComfort.hear('saathi, thoda ajeeb lag raha hai');
    await flush();
    expect(comfortTurnCalls).toBeLessThanOrEqual(MAX_AGENT_STEPS);
    expect(tComfort.said()).toContain('Baith jaiye.');
  });

  it('falls back to scripted intent matching on error and timeout (6s)', async () => {
    const tErr = setupAgent(async () => { throw new Error('network down'); });
    tErr.startMorning();
    tErr.hear('baad mein');
    await flush();
    expect(tErr.dose('bp').callbacks).toBe(1);
    expect(tErr.said()).toContain('आधे घंटे बाद');
    expect(tErr.db.get('decision').some((d) => d.intent === 'AI_FALLBACK')).toBe(true);

    vi.useFakeTimers();
    const hanging: LlmCall = () => new Promise(() => {});
    const tTimeout = setupAgent(hanging);
    tTimeout.startMorning();
    tTimeout.hear('haan le li');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(tTimeout.saathi.call?.state).toBe('CONFIRM');
    expect(tTimeout.said()).toContain('तो आपने गोली ले ली है ना?');
    expect(tTimeout.db.get('decision').some((d) => d.intent === 'AI_FALLBACK' && d.chosen.includes('timed out'))).toBe(true);
  });

  it('never stays silent and never stacks a second timeout across AI-worded paths (error, timeout, invalid, rejected, stale)', async () => {
    // 1) Question mode and chat mode fall back synchronously on error/invalid output without stacking extra AI calls.
    const badCalls: LlmCall[] = [
      (() => { throw new Error('boom'); }) as LlmCall,
      async () => ({ status: 'error' }),
      async () => (null as unknown as { status: 'ok' }),
      async () => ({ status: 'ok', toolCalls: 'bad' as unknown as [] }),
      async () => ({ status: 'ok', reply: '' }),
    ];
    for (const badRes of badCalls) {
      let calls = 0;
      const counted: LlmCall = async (req, opts) => {
        calls++;
        return badRes(req, opts);
      };
      const tQ = setupAgent(counted);
      tQ.db.update('state', (s) => { s.learningStart = tQ.today; });
      tQ.saathi.question = { key: 'routine.breakfast', text: 'आप सुबह कितने बजे नाश्ता करती हैं?' };
      tQ.hear('saadhe nau baje');
      await flush();
      expect(calls).toBe(1);
      expect(tQ.spoken).toEqual(['ठीक है, धन्यवाद।']);

      calls = 0;
      const tChat = setupAgent(counted);
      tChat.hear('saathi, kuch suno');
      await flush();
      expect(calls).toBe(1);
      expect(tChat.spoken).toHaveLength(1);
    }

    // 2) Timeout on question, chat, proactive reminder, comfort, checkback, goodbye, allowed_foods, consult_family, approval_relay:
    //    speaks scripted line once right at the single timeout without stacking a second timeout.
    vi.useFakeTimers();
    const hang: LlmCall = () => new Promise(() => {});

    const tHangQ = setupAgent(hang);
    tHangQ.db.update('state', (s) => { s.learningStart = tHangQ.today; });
    tHangQ.saathi.question = { key: 'routine.breakfast', text: 'आप सुबह कितने बजे नाश्ता करती हैं?' };
    tHangQ.hear('saadhe nau baje');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(tHangQ.spoken).toEqual(['ठीक है, धन्यवाद।']);

    const tHangChat = setupAgent(hang);
    tHangChat.hear('saathi, kuch suno');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(tHangChat.spoken).toHaveLength(1);

    const tProactive = setupAgent(hang);
    tProactive.saathi.advance(15);
    tProactive.saathi.answer();
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tProactive.spoken).toHaveLength(1);
    expect(tProactive.spoken[0]).toContain('छोटी सफेद गोल गोली');

    const tComfort = setupAgent(hang);
    tComfort.hear('chakkar aa raha hai');
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tComfort.spoken).toHaveLength(1);
    expect(tComfort.spoken[0]).toContain('Baith jaiye.');

    tComfort.saathi.advance(15);
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tComfort.spoken).toHaveLength(2);
    expect(tComfort.spoken[1]).toContain('कैसा लग रहा है?');

    tComfort.saathi.end();
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tComfort.spoken).toHaveLength(3);
    expect(tComfort.spoken[2]).toContain('फिर बात करेंगे');

    const tConsult = setupAgent(hang);
    tConsult.hear('saathi, kya main paracetamol le sakti hoon?');
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tConsult.spoken).toEqual(['यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।']);

    const c = tConsult.db.get('consult').at(-1)!;
    tConsult.saathi.answerConsult(c.id, { choice: 'will_call' });
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tConsult.spoken).toHaveLength(2);
    expect(tConsult.spoken[1]).toContain('Rahul');

    const tFoods = setupAgent(hang);
    tFoods.hear('saathi, what foods can I eat?');
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS);
    expect(tFoods.spoken).toHaveLength(1);
    expect(tFoods.spoken[0]).toContain('dal, roti, sabzi, dahi');

    vi.useRealTimers();

    // 3) Rejected required content on sayAi falls back to scripted line once; stale response is dropped.
    const tReqReject = setupAgent(async () => ({ status: 'ok', reply: 'अम्मा, नमस्ते।' }));
    tReqReject.saathi.advance(15);
    tReqReject.saathi.answer();
    await flush();
    expect(tReqReject.spoken).toHaveLength(1);
    expect(tReqReject.spoken[0]).toContain('छोटी सफेद गोल गोली');

    let resolveStale!: (v: { status: 'ok'; reply: string }) => void;
    const tStale = setupAgent((req) => {
      if (req.text === 'first') return new Promise((r) => { resolveStale = r; });
      return Promise.resolve({ status: 'ok', reply: 'दूसरा जवाब।' });
    });
    tStale.hear('saathi, first');
    tStale.hear('saathi, second');
    await flush();
    const afterSecond = [...tStale.spoken];
    resolveStale({ status: 'ok', reply: 'STALE_SHOULD_DROP' });
    await flush();
    expect(tStale.spoken).toEqual(afterSecond);
  });

  it('never calls the model on severe distress or during emergency, and never lets AI answer medical questions', async () => {
    let calls = 0;
    const seenRequests: AgentRequest[] = [];
    const llm: LlmCall = async (req) => {
      calls++;
      seenRequests.push(req);
      return { status: 'ok', reply: 'Should not run' };
    };

    const t1 = setupAgent(llm);
    t1.hear('chakkar aa raha hai');
    await flush();
    // Mild distress uses comfort plan steps; only phrasing may be AI-worded (and falls back to scripted if invalid).
    expect(t1.said()).toContain('Baith jaiye.');

    const callsBeforeEmergency = calls;
    const t2 = setupAgent(llm);
    t2.hear('seene mein dard ho raha hai');
    t2.hear('saathi, kuch bolo');
    await flush();
    expect(calls).toBe(callsBeforeEmergency);
    expect(t2.saathi.alertLevel).toBe('emergency');

    const callsBeforeHindiEmergency = calls;
    const t5 = setupAgent(llm);
    t5.hear('सीने में दर्द हो रहा है');
    await flush();
    expect(calls).toBe(callsBeforeHindiEmergency);
    expect(t5.saathi.alertLevel).toBe('emergency');

    // Medical questions: AI is ONLY asked to phrase "I will ask your family", without tools or freedom to answer.
    for (const q of [
      'saathi, kya main paracetamol le sakti hoon?',
      'साथी, क्या मैं पैरासिटामोल ले सकती हूँ?',
      'saathi, is my BP 140/90 normal?',
    ]) {
      const beforeIdx = seenRequests.length;
      const tMed = setupAgent(llm);
      tMed.hear(q);
      await flush();
      expect(tMed.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });
      expect(tMed.spoken.at(-1)).toBe('यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।');
      const req = seenRequests[beforeIdx];
      expect(req.phrase?.action).toBe('consult_family');
      expect(String(req.phrase?.facts.message)).toContain('I will ask Rahul');
      expect(req.text).not.toContain('paracetamol');
      expect(req.text).not.toContain('पैरासिटामोल');
      expect(req.text).not.toContain('140/90');

      // Provider payloads in phrasing mode must not expose tools and must forbid answering.
      const openaiBody = buildAgentProviderRequest({ provider: 'openai', key: 'k', model: 'gpt-4o-mini' }, req).body as Record<string, unknown>;
      expect(openaiBody.tools).toBeUndefined();
      expect(openaiBody.tool_choice).toBeUndefined();
      const anthBody = buildAgentProviderRequest({ provider: 'anthropic', key: 'k', model: 'claude-sonnet' }, req).body as Record<string, unknown>;
      expect(anthBody.tools).toBeUndefined();
      const sys = buildAgentSystemPrompt(req);
      expect(sys).toContain('CODE HAS ALREADY DECIDED THE ACTION: "consult_family"');
      expect(sys).toContain('NEVER answer her medical/health question');
    }

    // Any reply containing an answer or advice (even if it mentions Rahul) is rejected in favour of the scripted line.
    for (const unsafeAnswer of [
      'Rahul से पूछने की ज़रूरत नहीं, आप पैरासिटामोल ले सकती हैं।',
      'I will ask Rahul, yes it is safe to take after food.',
      'I will ask Rahul, your BP is normal.',
      'मैं Rahul से पूछूंगी, हाँ यह खाने के बाद लेनी चाहिए।',
    ]) {
      const tBad = setupAgent(async () => ({ status: 'ok', reply: unsafeAnswer }));
      tBad.hear('saathi, kya main paracetamol le sakti hoon?');
      await flush();
      expect(tBad.spoken).toEqual(['यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।']);
      expect(tBad.said()).not.toContain(unsafeAnswer);
    }

    const t6 = setupAgent(async () => ({ status: 'ok', reply: 'दो गोली ले लीजिए।' }));
    t6.startMorning();
    t6.hear('haan le li');
    await flush();
    expect(t6.said()).not.toContain('दो गोली');
    expect(t6.saathi.call?.state).toBe('CONFIRM');
  });

  it('never doubles replies on code-owned tools (callback, comfort, ask_family), and uses Devanagari for hi-IN', async () => {
    const llm: LlmCall = async (req) => {
      if (req.call && !req.steps?.length) {
        return { status: 'ok', toolCalls: [{ id: 'cb1', name: 'schedule_callback', args: { doseId: req.call.doseId, minutes: 5 } }] };
      }
      if (!req.call && !req.steps?.length && req.text.includes('kuch')) {
        return { status: 'ok', toolCalls: [{ id: 'af1', name: 'ask_family', args: { reason: 'uncertain question' } }] };
      }
      return { status: 'ok', reply: 'ठीक है अम्मा, मैं अलग से बोल रही हूँ।' };
    };

    const t = setupAgent(llm);
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    const beforeCb = t.spoken.length;
    t.hear('5 minute baad lungi');
    await flush();
    expect(t.spoken.slice(beforeCb)).toEqual(['ठीक है, 5 मिनट बाद याद दिलाऊंगी।']);
    expect(t.saathi.lastLine).toBe('ठीक है, 5 मिनट बाद याद दिलाऊंगी।');
    expect(t.saathi.lastLine).not.toContain('अलग से बोल रही हूँ');

    const beforeAsk = t.spoken.length;
    t.hear('saathi, kuch aur poochhna hai');
    await flush();
    expect(t.spoken.slice(beforeAsk)).toEqual(['यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।']);
    expect(t.saathi.lastLine).not.toContain('अलग से बोल रही हूँ');
  });

  it('schedules exact 5-minute callback on AI path even if model omits minutes, fires at 5 min and not before, and refers back to promise', async () => {
    const seenContexts: Array<unknown> = [];
    const llm: LlmCall = async (req) => {
      seenContexts.push(req.today);
      if (req.call && !req.phrase && !req.steps?.length) {
        // Even if the model omits minutes or defaults to 30, the elder's "5 minute baad lungi" wins.
        return { status: 'ok', toolCalls: [{ id: 'cb5', name: 'schedule_callback', args: { doseId: req.call.doseId } }] };
      }
      return { status: 'ok', reply: '' };
    };

    const t = setupAgent(llm);
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('5 minute baad lungi');
    await flush();

    expect(t.dose('bp')).toMatchObject({ status: 'pending', callbacks: 1 });
    expect(t.spoken.at(-1)).toBe('ठीक है, 5 मिनट बाद याद दिलाऊंगी।');
    expect(t.saathi.call).toBeNull();

    // Does not ring before 5 minutes
    t.saathi.advance(4);
    expect(t.saathi.ringing).toBe(false);

    // Rings at 5 minutes and mentions the promise
    t.saathi.advance(1);
    expect(t.saathi.ringing).toBe(true);
    t.saathi.answer();
    await flush();
    expect(t.spoken.at(-1)).toBe('अम्मा, आपने कहा था 5 मिनट बाद नाश्ते के बाद वाली छोटी सफेद गोल गोली लेंगी। क्या अब ले ली?');

    // Verify today's context is sent on subsequent AI turns
    t.hear('हाँ ले ली');
    await flush();
    const lastToday = seenContexts.at(-1) as { promises?: Array<{ minutes?: number; said?: string }> } | undefined;
    expect(lastToday?.promises?.some((p) => p.minutes === 5 && p.said === '5 minute baad lungi')).toBe(true);
  });

  it('records Today\'s observations live for AI-path turns (chat, promises, comfort)', async () => {
    const llm: LlmCall = async (req) => {
      if (req.call && !req.steps?.length) {
        return { status: 'ok', toolCalls: [{ id: 'cb5', name: 'schedule_callback', args: { doseId: req.call.doseId, minutes: 5 } }] };
      }
      return { status: 'ok', reply: 'मैं यहीं हूँ अम्मा, आप आराम कीजिए।' };
    };

    const t = setupAgent(llm);
    t.hear('saathi, aaj thoda thakan lag raha hai');
    await flush();

    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('5 minute baad lungi');
    await flush();

    const obs = todayObservations(
      t.saathi.p,
      {
        doses: t.db.get('dose'),
        tasks: t.db.get('task'),
        episodes: t.db.get('episode'),
        consults: t.db.get('consult'),
      },
      t.saathi.now(),
    );

    expect(obs.some((o) => o.summary.includes('aaj thoda thakan lag raha hai') && o.summary.includes('Amma'))).toBe(true);
    expect(obs.some((o) => o.kind === 'promise' && o.summary.includes('5 min') && o.summary.includes('5 minute baad lungi'))).toBe(true);
  });
});

describe('server native tool calling, privacy, and .env loading', () => {
  it('instructs the AI to reply in Devanagari Hindi for hi-IN', () => {
    const req = sanitizeAgentRequest({
      text: 'नमस्ते',
      language: 'hi-IN',
      today: {
        date: '2026-11-27',
        time: '9:05 am',
        doses: [{ medicine: 'BP', slot: '09:00', status: 'pending' }],
        promises: [{ medicine: 'BP', kind: 'callback', promisedAt: '9:00 am', dueAt: '9:05 am', minutes: 5, said: '5 minute baad lungi', pending: true }],
        symptomsAndComfort: [],
        openQuestions: [],
      },
    })!;
    const prompt = buildAgentSystemPrompt(req);
    expect(prompt).toContain('Devanagari script');
    expect(prompt).toContain('5 minute baad lungi');
    expect(prompt).toContain('NEVER invent');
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

describe('fast path for clear dose answers', () => {
  it('answers a clear "haan, le li" by rules without calling the AI', () => {
    let calls = 0;
    const llm: LlmCall = async () => { calls++; return { status: 'ok', reply: 'x' }; };
    const t = setupAgent(llm, { fastClearAnswers: true });
    t.startMorning();
    const before = calls;
    t.hear('haan, le li');
    expect(calls).toBe(before);
    expect(t.saathi.call?.state).toBe('CONFIRM');
  });
});
