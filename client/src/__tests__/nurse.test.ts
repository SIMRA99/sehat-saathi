import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeAgentRequest } from '../../../server/llm';
import { consolidate } from '../logic/consolidation';
import { PROACTIVE_TIMEOUT_MS, type LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { assembleMemoryContext } from '../logic/memory';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedProtected, seedTables } from '../store/seed';
import type { Episode } from '../store/types';

const flush = () => new Promise((r) => setTimeout(r, 0));

function setupNurse(llm?: LlmCall, storage = memoryStorage()) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(storage, () => seedTables(real));
  // A configured deployment also has the second ("police") AI; here it approves risky wording.
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm, { police: async () => ({ status: 'ok', verdict: 'approve', reason: '' }) });
  const today = dateKey(real);
  const hear = (text: string, confidence = 1) => {
    real += 1000;
    saathi.hear({ text, confidence, alternatives: [text], source: 'typed' });
  };
  const dose = (medicine: string, slot = '09:00') => db.get('dose').find((d) => d.id === `${today}:${medicine}:${slot}`)!;
  return { saathi, db, spoken, hear, dose, today, storage, getReal: () => real };
}

describe('Nurse-like AI phrasing, safety, memory, and persistence', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('AI-words proactive reminders (one line, keeping medicine & question) and falls back on ~3s timeout', async () => {
    const aiLine = 'अम्मा, सुबह का समय हो गया, क्या आपने नाश्ते के बाद वाली छोटी सफेद गोल गोली ले ली?';
    const tOk = setupNurse(async (req) => {
      expect(req.phrase?.action).toBe('ring_greeting_reminder');
      return { status: 'ok', reply: aiLine };
    });
    tOk.saathi.advance(15);
    expect(tOk.saathi.ringing).toBe(true);
    const before = tOk.spoken.length;
    tOk.saathi.answer();
    await flush();

    expect(tOk.spoken.slice(before)).toEqual([aiLine]);
    expect(tOk.db.get('decision').at(-1)?.chosen).toContain('AI-worded:');

    // Rejects AI reminder that drops medicine in her words or question
    const tBad = setupNurse(async () => ({ status: 'ok', reply: 'नमस्ते अम्मा, समय हो गया।' }));
    tBad.saathi.advance(15);
    tBad.saathi.answer();
    await flush();
    expect(tBad.spoken.at(-1)).toContain('छोटी सफेद गोल गोली');
    expect(tBad.db.get('decision').at(-1)?.chosen).toContain('Scripted fallback (missing_required_content)');

    // Timeout (~3s) falls back cleanly to the scripted reminder
    vi.useFakeTimers();
    const hanging: LlmCall = (_req, opts) => new Promise((_resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
    const tTimeout = setupNurse(hanging);
    tTimeout.saathi.advance(15);
    tTimeout.saathi.answer();
    await vi.advanceTimersByTimeAsync(PROACTIVE_TIMEOUT_MS + 10);

    expect(tTimeout.spoken.at(-1)).toContain('छोटी सफेद गोल गोली');
    expect(tTimeout.db.get('decision').at(-1)?.chosen).toContain(`timeout (${PROACTIVE_TIMEOUT_MS}ms)`);
  });

  it('AI-words check-backs, learning questions, consult replies, approval relays, care follow-ups, repeats, and goodbyes', async () => {
    const seenActions: string[] = [];
    const llm: LlmCall = async (req) => {
      const action = req.phrase?.action ?? '';
      seenActions.push(action);
      if (action === 'consult_family') return { status: 'ok', reply: 'अम्मा, यह सवाल मैं Rahul से पूछकर आपको बताऊंगी।' };
      if (action === 'approval_relay') {
        return { status: 'ok', reply: 'अम्मा, Rahul ने कहा है इस बार शुगर की लंबी सफेद गोली नहीं लेनी है।' };
      }
      if (action === 'care_comfort') {
        return { status: 'ok', reply: 'अम्मा, घबराइए मत। बैठ जाइए। शुगर चेक कीजिए। शुगर कितनी आई?' };
      }
      if (action === 'care_checkback') return { status: 'ok', reply: 'अम्मा, पहले चक्कर आ रहे थे, अब कैसा लग रहा है?' };
      if (action === 'learning_question') return { status: 'ok', reply: 'अम्मा, आप सुबह कितने बजे उठती हैं?' };
      if (action === 'repeat_last') return { status: 'ok', reply: 'अम्मा, मैं फिर से पूछती हूँ, अब कैसा लग रहा है?' };
      if (action === 'goodbye') return { status: 'ok', reply: 'अम्मा, ध्यान रखिएगा, फिर बात करेंगे।' };
      return { status: 'ok', reply: '' };
    };

    const t = setupNurse(llm);
    t.hear('saathi, kya main crocin le sakti hoon?');
    await flush();
    // The AI heard it and did not pass it on, so code asks the family with the fixed, safe line.
    expect(t.spoken.at(-1)).toBe('यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।');
    const c = t.db.get('consult').at(-1)!;
    t.saathi.answerConsult(c.id, { choice: 'will_call' });
    await flush();

    // Trigger consult relay with a medicine dose
    t.saathi.triggerDose({ medicineId: 'sugar' });
    t.saathi.answer();
    await flush();
    t.hear('yaad nahi');
    await flush();
    const sugarConsult = t.db.get('consult').at(-1)!;
    t.saathi.answerConsult(sugarConsult.id, { choice: 'skip' });
    await flush();
    expect(t.spoken.at(-1)).toContain('Rahul ने कहा है');

    // Mild care + check-back + repeat + goodbye
    t.hear('chakkar aa raha hai');
    await flush();
    expect(t.spoken.at(-1)).toContain('बैठ जाइए');
    t.hear('110');
    await flush();
    t.saathi.advance(15);
    await flush();
    expect(seenActions).toContain('care_checkback');
    t.saathi.silence();
    await flush();
    expect(seenActions).toContain('repeat_last');
    t.saathi.end();
    await flush();
    expect(seenActions).toContain('goodbye');

    // Learning question after finishing a dose call + stock ask on low-stock medicine
    const tLearn = setupNurse(async (req) => {
      const action = req.phrase?.action ?? '';
      if (action) seenActions.push(action);
      if (action === 'learning_question') return { status: 'ok', reply: 'अम्मा, आप सुबह कितने बजे उठती हैं?' };
      if (!req.phrase && !req.steps?.length && req.call) {
        return {
          status: 'ok',
          toolCalls: [{
            id: 'p1',
            name: 'propose_dose_status',
            args: { doseId: req.call.doseId, status: req.call.state === 'CONFIRM' ? 'taken' : 'needs_confirm' },
          }],
        };
      }
      return { status: 'ok', reply: '' };
    });
    tLearn.db.update('state', (s) => { s.learningStart = tLearn.today; });
    tLearn.saathi.triggerDose({ medicineId: 'bp' });
    tLearn.saathi.answer();
    await flush();
    tLearn.hear('haan le li');
    await flush();
    tLearn.hear('haan');
    await flush();
    expect(seenActions).toContain('learning_question');
    expect(seenActions).toContain('goodbye');
    expect(seenActions).toContain('approval_relay');
    expect(seenActions).toContain('care_comfort');
  });

  it('never waits for the AI to raise an emergency, and only speaks approved words afterwards', async () => {
    let calls = 0;
    const t = setupNurse(async () => {
      calls++;
      return { status: 'ok', reply: 'Should never run' };
    });

    t.hear('seene mein dard ho raha hai');
    await flush();
    expect(calls).toBe(0);
    expect(t.saathi.alertLevel).toBe('emergency');

    t.hear('saathi, kya haal hai');
    t.saathi.advance(1);
    await flush();
    // Afterwards the AI does answer her; this setup's second AI approves what it said.
    expect(calls).toBe(1);
    expect(t.spoken.at(-1)).toBe('Should never run');
  });

  it('assembles memory context with all pinned items, salience-ranked episodes, budget trimming, and no address or phone', () => {
    const now = atTime('2026-11-27', '12:00');
    const tables = seedTables(now);
    tables.belief.push({ key: 'name.bp', value: 'chhoti goli', confidence: 0.9, evidence_episode_ids: [], next_check: now + 1000 });
    tables.summary.push({ date: '2026-11-26', text: 'Amma took 3 of 4 doses.', generatedAt: now - 12 * 60 * 60_000 });
    tables.transcript.push(
      { id: 't1', ts: now - 5000, who: 'amma', text: 'subah thoda chakkar tha', context: 'chat' },
      { id: 't2', ts: now - 2000, who: 'saathi', text: 'Aaram kijiye Amma', context: 'chat' },
    );
    tables.episode.push({
      id: 'ep-low',
      ts: now - 1000,
      type: 'note',
      text: `Low salience chatter near ${tables.protected_item.elder.address} call ${tables.protected_item.contacts.family.phone}`,
      confidence: 1,
      salience: 0.1,
    });
    tables.episode.push({
      id: 'ep-high',
      ts: now - 100_000,
      type: 'distress',
      text: 'Reported dizziness: "chakkar"',
      confidence: 0.9,
      salience: 1,
    });

    const ctx = assembleMemoryContext({
      p: tables.protected_item,
      beliefs: tables.belief,
      doses: tables.dose,
      tasks: tables.task,
      episodes: tables.episode,
      consults: tables.consult,
      summaries: tables.summary,
      transcripts: tables.transcript,
      now,
      alertLevel: 'calm',
      learningDay: 10,
    });

    // Pinned items present
    expect(ctx.elderName).toBe('Amma');
    expect(ctx.familyName).toBe('Rahul');
    expect(ctx.familyRelation).toBe('son');
    expect(ctx.conditions).toEqual(tables.protected_item.elder.conditions);
    expect(ctx.allergies).toEqual(tables.protected_item.elder.allergies);
    expect(ctx.avoid).toEqual(tables.protected_item.elder.avoid);
    expect(ctx.allowedFoods).toEqual(tables.protected_item.elder.allowed);
    expect(ctx.combinations).toEqual(tables.protected_item.combinations);
    expect(ctx.comfortPlan.length).toBeGreaterThan(0);
    expect(ctx.routine.breakfast).toBe('09:00');
    expect(ctx.medicineNames.bp).toBe('chhoti goli');
    expect(ctx.medicines[0]).toMatchObject({ name: 'BP', herName: 'chhoti goli' });
    expect(ctx.medicines[0].times.length).toBeGreaterThan(0);
    expect(ctx.dailySummaries.at(-1)?.date).toBe('2026-11-26');
    expect(ctx.importantEpisodes[0].salience).toBeGreaterThanOrEqual(ctx.importantEpisodes.at(-1)!.salience);

    // Zero address, phone, or guardian leaks
    const serialized = JSON.stringify(ctx);
    const p = seedProtected();
    for (const secret of [p.elder.address, p.contacts.family.phone, p.contacts.guardian.phone, p.contacts.guardian.name, p.contacts.emergency.phone]) {
      expect(serialized).not.toContain(secret);
    }

    // Tight budget trims lowest-salience history first while preserving all pinned items
    const trimmed = assembleMemoryContext({
      p: tables.protected_item,
      beliefs: tables.belief,
      doses: tables.dose,
      tasks: tables.task,
      episodes: tables.episode,
      consults: tables.consult,
      summaries: tables.summary,
      transcripts: tables.transcript,
      now,
    }, 2200);
    expect(trimmed.conditions).toEqual(p.elder.conditions);
    expect(trimmed.allergies).toEqual(p.elder.allergies);
    expect(trimmed.medicines).toHaveLength(3);
    expect(trimmed.familyRelation).toBe('son');
    expect(trimmed.importantEpisodes.length).toBeLessThanOrEqual(ctx.importantEpisodes.length);

    // Server whitelisting strips address/phones/contacts if injected
    const serverSanitized = sanitizeAgentRequest({
      ...ctx,
      text: 'hello',
      address: p.elder.address,
      phone: p.contacts.family.phone,
      contacts: p.contacts,
    });
    expect(serverSanitized).not.toBeNull();
    const serverJson = JSON.stringify(serverSanitized);
    expect(serverJson).not.toContain(p.elder.address);
    expect(serverJson).not.toContain(p.contacts.family.phone);
    expect(serverJson).not.toContain(p.contacts.guardian.name);
  });

  it('rejects generated medical answers, reading interpretations, and nurse claims', async () => {
    const badReplies = [
      'आप पैरासिटामोल ले सकती हैं।',
      'Your BP is normal, no need to worry.',
      'I am a human nurse, you can take ibuprofen.',
    ];
    for (const bad of badReplies) {
      const t = setupNurse(async () => ({ status: 'ok', reply: bad }));
      t.hear('saathi, aaj kaisa lag raha hai?');
      await flush();
      expect(t.spoken.join(' ')).not.toContain(bad);
      expect(t.db.get('alert').some((a) => a.title === 'An AI reply was blocked')).toBe(true);
    }

    // Even when phrasing a consult reply, a generated medical answer is rejected and falls back to scripted consult
    const tConsult = setupNurse(async () => ({ status: 'ok', reply: 'Rahul से पूछने की ज़रूरत नहीं, आप पैरासिटामोल ले सकती हैं।' }));
    tConsult.hear('saathi, kya main paracetamol le sakti hoon?');
    await flush();
    expect(tConsult.spoken.at(-1)).toBe('यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।');
  });

  it('drops a stale AI line when a newer utterance or emergency happens while waiting', async () => {
    let resolveSlow!: (v: { status: 'ok'; reply: string }) => void;
    const t = setupNurse((req) => {
      if (req.phrase?.action === 'ring_greeting_reminder') {
        return new Promise((resolve) => { resolveSlow = resolve; });
      }
      return Promise.resolve({ status: 'ok', reply: 'ठीक है अम्मा, मैं सुन रही हूँ।' });
    });

    t.saathi.advance(15);
    t.saathi.answer();
    const countBeforeEmergency = t.spoken.length;

    // Emergency happens before slow AI reminder returns
    t.hear('seene mein dard');
    expect(t.saathi.alertLevel).toBe('emergency');

    // Slow AI line arrives late -> must be dropped completely
    resolveSlow({ status: 'ok', reply: 'अम्मा, आपकी छोटी सफेद गोल गोली का समय हो गया, ले ली?' });
    await flush();
    expect(t.spoken.slice(countBeforeEmergency).join(' ')).not.toContain('छोटी सफेद गोल गोली');

    // Newer utterance also drops stale AI chat line
    let resolveSlowChat!: (v: { status: 'ok'; reply: string }) => void;
    const t2 = setupNurse((req) => {
      if (req.text === 'first message') {
        return new Promise((resolve) => { resolveSlowChat = resolve; });
      }
      return Promise.resolve({ status: 'ok', reply: 'हाँ अम्मा, बोलिए।' });
    });
    t2.hear('saathi, first message');
    t2.hear('saathi, second message');
    await flush();
    const afterSecond = [...t2.spoken];
    resolveSlowChat({ status: 'ok', reply: 'STALE_REPLY_SHOULD_DROP' });
    await flush();
    expect(t2.spoken).toEqual(afterSecond);
    expect(t2.spoken.join(' ')).not.toContain('STALE_REPLY_SHOULD_DROP');
  });

  it('supports agentic history lookup, observation recording, and check-in scheduling within step caps', async () => {
    const llm: LlmCall = async (req) => {
      if (req.phrase?.action === 'care_checkback') {
        return { status: 'ok', reply: 'अम्मा, आपने थोड़ा आराम किया, अब कैसा लग रहा है?' };
      }
      if (!req.steps?.length) {
        return {
          status: 'ok',
          toolCalls: [
            { id: 'h1', name: 'read_history_patterns', args: { days: 30 } },
            { id: 'o1', name: 'record_observation', args: { kind: 'mood', summary: 'Feeling tired in the afternoon', salience: 0.6 } },
            { id: 's1', name: 'schedule_checkin', args: { minutes: 20, topic: 'tiredness check-in' } },
          ],
        };
      }
      const hist = req.steps[0].toolResults[0].result as { symptomPatterns?: Array<{ symptom: string; count: number }> };
      expect(hist.symptomPatterns?.some((s) => s.symptom === 'dizziness' && s.count >= 1)).toBe(true);
      return { status: 'ok', reply: 'अम्मा, मैंने लिख लिया है, मैं 20 मिनट में फिर से हाल पूछूंगी।' };
    };

    const t = setupNurse(llm);
    t.hear('saathi, aaj dopahar ko thoda thakan lag rahi hai');
    await flush();

    expect(t.db.get('episode').some((e) => e.text === 'Feeling tired in the afternoon')).toBe(true);
    expect(t.db.get('task').some((tk) => tk.kind === 'checkback' && tk.symptom === 'tiredness check-in' && !tk.done)).toBe(true);

    t.saathi.advance(20);
    await flush();
    expect(t.spoken.at(-1)).toBe('अम्मा, आपने थोड़ा आराम किया, अब कैसा लग रहा है?');
  });

  it('consolidation processes highest-salience episodes first', () => {
    const now = atTime('2026-11-27', '23:00');
    const episodes: Episode[] = [
      { id: 'e-low', ts: atTime('2026-11-27', '11:00'), type: 'routine', text: '', confidence: 1, salience: 0.2, data: { key: 'routine.breakfast', value: '10:30' } },
      { id: 'e-high', ts: atTime('2026-11-27', '09:00'), type: 'routine', text: '', confidence: 1, salience: 0.9, data: { key: 'routine.breakfast', value: '09:15' } },
    ];
    const res = consolidate({
      episodes,
      beliefs: [{ key: 'routine.breakfast', value: '08:30', confidence: 0.8, evidence_episode_ids: [], next_check: 0 }],
      transcripts: [],
      learningStart: '2026-11-25',
      now,
    });
    expect(res.beliefs.find((b) => b.key === 'routine.breakfast')?.value).toBe('09:15');
  });

  it('persists an unfinished dose call across a page refresh', () => {
    const storage = memoryStorage();
    let real = atTime('2026-11-27', '12:00');
    const db1 = new Db(storage, () => seedTables(real));
    const spoken1: string[] = [];
    const s1 = new Saathi(db1, { say: (t) => spoken1.push(t), stop() {} }, () => real);
    s1.advance(15);
    s1.answer();
    s1.hear({ text: 'haan le li', confidence: 1, alternatives: ['haan le li'], source: 'typed' });
    expect(s1.call?.state).toBe('CONFIRM');

    // Simulate page refresh: new Db & Saathi backed by the same storage
    const db2 = new Db(storage, () => seedTables(real));
    const spoken2: string[] = [];
    const s2 = new Saathi(db2, { say: (t) => spoken2.push(t), stop() {} }, () => real);
    expect(s2.call?.state).toBe('CONFIRM');
    expect(s2.call?.doses[s2.call.index].medicineId).toBe('bp');

    s2.hear({ text: 'haan', confidence: 1, alternatives: ['haan'], source: 'typed' });
    const today = dateKey(real);
    expect(db2.get('dose').find((d) => d.id === `${today}:bp:09:00`)?.status).toBe('taken');
  });

  it('answers a sugar reading with a fixed line, never an AI-worded one', async () => {
    const seen: string[] = [];
    const t = setupNurse(async (req) => {
      if (req.phrase?.action) seen.push(req.phrase.action);
      // What a model tends to say once it is given the number: a judgement on the reading.
      return { status: 'ok', reply: 'अच्छा है, अम्मा। शुगर ठीक है, आप आराम से बैठें।' };
    });
    t.hear('chakkar aa raha hai');
    await flush();
    const before = t.spoken.length;
    t.hear('110');
    await flush();

    expect(t.spoken.slice(before)).toEqual(['ठीक है, अम्मा। मैं थोड़ी देर में फिर पूछूंगी।']);
    expect(seen).not.toContain('care_sugar_ok');
    expect(t.spoken.join(' ')).not.toContain('शुगर ठीक है');
  });
});
