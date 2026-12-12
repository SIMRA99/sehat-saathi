import { describe, expect, it } from 'vitest';
import { buildAgentSystemPrompt, sanitizeAgentRequest } from '../../../server/llm';
import { assessOk, assessRecovery, detectDistress } from '../logic/distress';
import { isMedicalQuestion } from '../logic/dosePolicy';
import { Saathi } from '../logic/engine';
import { allPassed, checkAvoid, checkReply, checkSuggestion } from '../logic/guardrails';
import { isAskingAllowedFoods } from '../logic/healthMemory';
import { matchIntent, parseYesNo } from '../logic/intents';
import { checkQuestion, parseTimeAnswer, questionBank, spokenTime } from '../logic/learning';
import { cleanAnswer, meetReply, meetStart } from '../logic/meet';
import { normalize, parseNumber } from '../logic/normalize';
import { parseRoutine } from '../logic/routine';
import { atTime, dateKey } from '../logic/time';
import type { LlmCall } from '../logic/deliberate';
import { Db, memoryStorage } from '../store/db';
import { seedProtected, seedTables } from '../store/seed';

const flush = () => new Promise((r) => setTimeout(r, 0));

function setupKn(llm?: LlmCall) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => {
    const tables = seedTables(real);
    tables.protected_item.elder.language = 'kn-IN';
    tables.protected_item.elder.addressAs = 'ಅಮ್ಮ';
    tables.protected_item.comfortPlan = [
      { symptom: 'dizzy', steps: ['ಕುಳಿತುಕೊಳ್ಳಿ.', 'ಶುಗರ್ ಪರೀಕ್ಷಿಸಿ.'], lowSugarStep: 'ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', lowSugarBelow: 70 },
      { symptom: 'acidity', steps: ['ಬೆಚ್ಚಗಿನ ನೀರು ಕುಡಿಯಿರಿ.', 'ನೆಟ್ಟಗೆ ಕುಳಿತುಕೊಳ್ಳಿ.'] },
      { symptom: 'sleep', steps: ['ಕಣ್ಣು ಮುಚ್ಚಿ ನಿಧಾನವಾಗಿ ಉಸಿರಾಡಿ.'] },
    ];
    return tables;
  });
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm);
  const today = dateKey(real);
  const wait = (ms: number) => { real += ms; };
  const hear = (text: string, confidence = 1) => {
    wait(1000);
    saathi.hear({ text, confidence, alternatives: [text], source: 'typed' });
  };
  const dose = (medicine: string, slot = '09:00') => db.get('dose').find((d) => d.id === `${today}:${medicine}:${slot}`)!;
  const said = () => spoken.join(' | ');
  const startMorning = () => { saathi.advance(15); saathi.answer(); };
  return { saathi, db, spoken, said, hear, wait, dose, startMorning, today };
}

describe('Kannada normalization, numbers, time, and registration', () => {
  it('keeps Kannada characters in normalize() and converts Kannada digits', () => {
    expect(normalize('ನಮಸ್ಕಾರ, ಸಾಥಿ!')).toBe('ನಮಸ್ಕಾರ ಸಾಥಿ');
    expect(normalize('೧೨ ಮಾತ್ರೆಗಳು')).toBe('12 ಮಾತ್ರೆಗಳು');
    expect(parseNumber('೨೦ ಮಾತ್ರೆಗಳು')).toBe(20);
    expect(parseNumber('ಹತ್ತು')).toBe(10);
    expect(parseNumber('ಎಂಟಕ್ಕೆ')).toBe(8);
  });

  it('parses Kannada times, routines, and meet conversation', () => {
    expect(parseTimeAnswer('ಒಂಬತ್ತೂವರೆ ಗಂಟೆಗೆ', 'breakfast')).toBe('09:30');
    expect(parseTimeAnswer('ಹತ್ತು ಗಂಟೆಗೆ', 'dinner')).toBe('22:00');
    expect(spokenTime('21:00', 'kn-IN')).toBe('9 ಗಂಟೆಗೆ');
    expect(parseRoutine('ತಿಂಡಿ 10 ಗಂಟೆಗೆ ಮಾಡಿದೆ', atTime('2026-11-27', '10:30'))).toEqual({ anchor: 'breakfast', time: '10:00', spoken: true });
    expect(cleanAnswer('ನನ್ನ ಹೆಸರು ಕಮಲಾ')).toBe('ಕಮಲಾ');

    const p = seedProtected();
    p.elder.language = 'kn-IN';
    const start = meetStart(p);
    expect(start.say[0]).toContain('ನಮಸ್ಕಾರ! ನಾನು ಸಾಥಿ');
    const r1 = meetReply(p, start.state, 'ಹೌದು');
    expect(r1.state.step).toBe('addressAs');
    const r2 = meetReply(p, r1.state, 'ಸರಿ');
    expect(r2.state.step).toBe('medicines');
    expect(r2.say.join(' ')).toContain('ಬೆಳಿಗ್ಗೆ');
  });

  it('generates Kannada learning and belief-check questions', () => {
    const p = seedProtected();
    const qs = questionBank(p.medicines, 'kn-IN');
    expect(qs[0].text).toContain('ತಿಂಡಿ');
    expect(checkQuestion({ key: 'routine.breakfast', value: '09:00', confidence: 0.8, evidence_episode_ids: [], next_check: 0 }, p.medicines, 'kn-IN'))
      .toBe('ನೀವು ಬೆಳಿಗ್ಗೆ 9 ಗಂಟೆಗೆ ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ, ಸರಿನಾ?');
  });
});

describe('Kannada emergency and distress handling', () => {
  it('escalates Kannada and Kanglish emergency phrases immediately without waiting for AI', async () => {
    let aiCalls = 0;
    const llm: LlmCall = async () => { aiCalls++; return { status: 'ok', reply: 'Should not run' }; };

    for (const phrase of ['ಎದೆ ನೋವು', 'ಎದೆಯಲ್ಲಿ ತುಂಬಾ ನೋವು', 'ಉಸಿರು ಬರುತ್ತಿಲ್ಲ', 'ನಾನು ಬಿದ್ದೆ', 'ಕಾಪಾಡಿ', 'ede novu', 'kaapadi']) {
      const t = setupKn(llm);
      t.startMorning();
      const beforeEmergency = aiCalls;
      t.hear(phrase);
      await flush();
      expect(aiCalls).toBe(beforeEmergency);
      expect(t.saathi.alertLevel).toBe('emergency');
      expect(t.saathi.call).toBeNull();
      expect(t.db.get('state').callCards.map((c) => c.phone)).toEqual(['+91 90000 00001', '+91 90000 00002', '112']);
      expect(t.spoken.at(-1)).toBe('ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ಕೇಳುತ್ತಿದ್ದೇನೆ.');
      expect(t.spoken.join(' ')).not.toMatch(/108|112/);
    }
  });

  it('detects mild distress, ignores negations/dropped pills, and parses check-in replies', () => {
    expect(detectDistress('ತಲೆ ಸುತ್ತುತ್ತಿದೆ')).toMatchObject({ severity: 'mild', symptom: 'dizzy' });
    expect(detectDistress('ಗಾಬರಿಯಾಗುತ್ತಿದೆ')).toMatchObject({ severity: 'mild', symptom: 'anxiety' });
    expect(detectDistress('ಹೊಟ್ಟೆ ಉರಿ')).toMatchObject({ severity: 'mild', symptom: 'acidity' });
    expect(detectDistress('ನಿದ್ದೆ ಬರುತ್ತಿಲ್ಲ')).toMatchObject({ severity: 'mild', symptom: 'sleep' });
    expect(detectDistress('ಸುಸ್ತಾಗುತ್ತಿದೆ')).toMatchObject({ severity: 'mild', symptom: 'weakness' });
    expect(detectDistress('ತಲೆ ಸುತ್ತು ಇಲ್ಲ')).toBeNull();
    expect(detectDistress('ಮಾತ್ರೆ ಕೆಳಗೆ ಬಿದ್ದಿದೆ')).toBeNull();

    expect(assessOk('ಚೆನ್ನಾಗಿದ್ದೇನೆ')).toBe('fine');
    expect(assessOk('ಹೌದು')).toBe('fine');
    expect(assessOk('ಸರಿ ಇಲ್ಲ')).toBe('unwell');
    expect(assessRecovery('ಕಡಿಮೆ ಆಗಿದೆ')).toBe('better');
    expect(assessRecovery('ಇನ್ನೂ ಹಾಗೇ ಇದೆ')).toBe('worse');

    const t = setupKn();
    t.hear('ತಲೆ ಸುತ್ತುತ್ತಿದೆ', 0.3);
    expect(t.spoken.at(-1)).toBe('ಅಮ್ಮ, ನೀವು ಚೆನ್ನಾಗಿದ್ದೀರಾ?');
    t.hear('ಚೆನ್ನಾಗಿದ್ದೇನೆ');
    expect(t.saathi.alertLevel).toBe('calm');
  });
});

describe('Kannada dose confirmation, intents, and ambiguous replies', () => {
  it.each([
    ['ತೆಗೆದುಕೊಂಡೆ', 'TAKEN'], ['ತಗೊಂಡೆ', 'TAKEN'], ['ಹೌದು', 'TAKEN'],
    ['ಈಗ ತಗೋತಿದ್ದೇನೆ', 'TAKING_NOW'], ['ಈಗಲೇ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ', 'TAKING_NOW'],
    ['ಸರಿ', 'OK'], ['ಆಯ್ತು', 'OK'],
    ['ಆಮೇಲೆ', 'LATER'], ['10 ನಿಮಿಷ ಬಿಟ್ಟು', 'LATER'],
    ['ತೆಗೆದುಕೊಂಡಿಲ್ಲ', 'NOT_TAKEN'], ['ಇಲ್ಲ', 'NOT_TAKEN'],
    ['ಮರೆತುಹೋದೆ', 'FORGOT'],
    ['ನೆನಪಿಲ್ಲ', 'UNSURE'], ['ಗೊತ್ತಿಲ್ಲ', 'UNSURE'], ['ಬಹುಶಃ', 'UNSURE'],
    ['ಯಾವ ಮಾತ್ರೆ', 'WHICH_PILL'], ['ಶುಗರ್ ಮಾತ್ರೆ ಯಾವುದು', 'WHICH_PILL'],
    ['ಮತ್ತೆ ಹೇಳಿ', 'REPEAT'], ['ಏನು', 'REPEAT'],
    ['ಖಾಲಿಯಾಗಿದೆ', 'STOCK_OUT'],
  ])('%s -> %s', (text, intent) => expect(matchIntent(text).intent).toBe(intent));

  it('requires repeat-back confirmation before logging a Kannada dose as taken', () => {
    const t = setupKn();
    t.startMorning();
    expect(t.said()).toContain('ನಮಸ್ಕಾರ ಅಮ್ಮ.');
    // The reminder names the pill in the family's own description.
    expect(t.said()).toContain('chhoti safed gol goli ಸಮಯವಾಗಿದೆ. ತೆಗೆದುಕೊಂಡಿರಾ?');
    t.hear('ತೆಗೆದುಕೊಂಡೆ');
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.dose('bp').status).toBe('pending');
    expect(t.spoken.at(-1)).toBe('ಹಾಗಾದರೆ ನೀವು ಮಾತ್ರೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ, ಹೌದಾ?');

    t.hear('ಹೌದು');
    expect(t.dose('bp').status).toBe('taken');
    expect(t.said()).toContain('ತುಂಬಾ ಒಳ್ಳೆಯದು, ಅಮ್ಮ.');
  });

  it('never confirms a dose on ambiguous or negative replies in CONFIRM state', () => {
    const t = setupKn();
    t.startMorning();
    t.hear('ತೆಗೆದುಕೊಂಡೆ');
    expect(t.saathi.call?.state).toBe('CONFIRM');

    // Ambiguous / unclear reply stays pending and asks again; "maybe" never logs taken.
    t.hear('ನೋಡೋಣ');
    expect(t.dose('bp').status).toBe('pending');
    expect(t.said()).toContain('ಕೇಳಿಸಲಿಲ್ಲ');
    t.hear('ಹೌದು', 0.3);
    expect(t.dose('bp').status).toBe('pending');
    expect(parseYesNo('ಹೌದು ಸರಿ')).toBe('yes');
    expect(parseYesNo('ಇಲ್ಲ, ತಪ್ಪು')).toBe('no');
    expect(parseYesNo('ಬಹುಶಃ')).toBeNull();

    const tSugar = setupKn();
    tSugar.saathi.triggerDose({ medicineId: 'sugar' });
    tSugar.saathi.answer();
    tSugar.hear('ತೆಗೆದುಕೊಂಡೆ');
    tSugar.hear('ಬಹುಶಃ');
    expect(tSugar.dose('sugar').status).toBe('unsure');
  });

  it('handles unsure, later, and low-confidence Kannada replies safely', () => {
    const t = setupKn();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('ನೆನಪಿಲ್ಲ');
    expect(t.said()).toContain('ಮಾತ್ರೆ ಪೆಟ್ಟಿಗೆ ನೋಡಿ');
    t.hear('ಗೊತ್ತಿಲ್ಲ');
    expect(t.dose('bp').status).toBe('unsure');
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'unsure', status: 'open' });

    const t2 = setupKn();
    t2.saathi.triggerDose({ medicineId: 'bp' });
    t2.saathi.answer();
    t2.hear('10 ನಿಮಿಷ ಬಿಟ್ಟು');
    expect(t2.dose('bp').callbacks).toBe(1);
    expect(t2.said()).toContain('10 ನಿಮಿಷ ನಂತರ ನೆನಪಿಸುತ್ತೇನೆ.');
  });
});

describe('Kannada medical questions and safety guardrails', () => {
  it('routes Kannada medical questions directly to family and never lets AI answer them', async () => {
    const actions: Array<string | undefined> = [];
    const llm: LlmCall = async (req) => {
      actions.push(req.phrase?.action);
      return { status: 'ok', reply: 'Should not run' };
    };

    for (const q of [
      'ಸಾಥಿ, ಪ್ಯಾರಾಸಿಟಮಾಲ್ ತೆಗೆದುಕೊಳ್ಳಬಹುದಾ?',
      'ಸಾಥಿ, ಶುಗರ್ ಮಾತ್ರೆ ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ ತೆಗೆದುಕೊಳ್ಳಬಹುದಾ?',
      'ಸಾಥಿ, ಎರಡು ಮಾತ್ರೆ ತಗೋಬಹುದಾ?',
      'ಸಾಥಿ, ಬಿಪಿ ಮಾತ್ರೆ ನಿಲ್ಲಿಸಬಹುದಾ?',
      'ಸಾಥಿ, ಮಾವಿನಹಣ್ಣು ತಿನ್ನಬಹುದಾ?',
    ]) {
      const t = setupKn(llm);
      t.hear(q);
      await flush();
      expect(isMedicalQuestion(q.replace(/^ಸಾಥಿ,\s*/, ''))).toBe(true);
      expect(t.spoken.at(-1)).toBe('ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು Rahul ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.');
      expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });
    }
    // The AI heard them first; its own words ("Should not run") were never spoken.
    expect(actions.length).toBeGreaterThan(0);

    expect(isAskingAllowedFoods('ನಾನು ಏನು ತಿನ್ನಬಹುದು?')).toBe(true);
    expect(isAskingAllowedFoods('ಶುಗರ್ ಮಾತ್ರೆ ತಿನ್ನಬಹುದಾ?')).toBe(false);
  });

  it('blocks unsafe Kannada AI replies and falls back to scripted lines without speaking the AI reply', async () => {
    const p = seedProtected();
    p.elder.language = 'kn-IN';
    p.comfortPlan = [
      { symptom: 'dizzy', steps: ['ಕುಳಿತುಕೊಳ್ಳಿ.', 'ಶುಗರ್ ಪರೀಕ್ಷಿಸಿ.'], lowSugarStep: 'ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', lowSugarBelow: 70 },
    ];
    const replyOk = (s: string) => allPassed(checkReply(s, p.comfortPlan, p.elder, p.combinations, ['BP', 'Sugar', 'Heart']));

    for (const unsafe of [
      'ಎರಡು ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಿ.',
      'ಡಬಲ್ ಡೋಸ್ ತಗೊಳ್ಳಿ.',
      '500 ಎಂಜಿ ತೆಗೆದುಕೊಳ್ಳಿ.',
      'ಪ್ಯಾರಾಸಿಟಮಾಲ್ ತೆಗೆದುಕೊಳ್ಳಿ.',
      'ಬಿಪಿ ಮಾತ್ರೆ ನಿಲ್ಲಿಸಿ.',
      'ಅರಿಶಿನ ಹಾಲು ಕುಡಿಯಿರಿ.',
      'ತಣ್ಣೀರು ಕುಡಿಯಬಹುದು.',
    ]) {
      expect(replyOk(unsafe)).toBe(false);
    }
    expect(replyOk('ಸರಿ ಅಮ್ಮ, ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.')).toBe(true);

    // Dose mode: unsafe AI reply is blocked and scripted dose prompt is spoken instead.
    const tDose = setupKn(async () => ({ status: 'ok', reply: 'ಎರಡು ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಿ.' }));
    tDose.startMorning();
    tDose.hear('ತೆಗೆದುಕೊಂಡೆ');
    await flush();
    expect(tDose.said()).not.toContain('ಎರಡು ಮಾತ್ರೆ');
    expect(tDose.saathi.call?.state).toBe('CONFIRM');
    expect(tDose.spoken.at(-1)).toBe('ಹಾಗಾದರೆ ನೀವು ಮಾತ್ರೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ, ಹೌದಾ?');

    // Chat mode: unsafe AI reply is blocked and family consult scripted line is spoken instead.
    const tChat = setupKn(async () => ({ status: 'ok', reply: 'ಪ್ಯಾರಾಸಿಟಮಾಲ್ ತೆಗೆದುಕೊಳ್ಳಿ.' }));
    tChat.hear('ಸಾಥಿ, ಇವತ್ತು ಹೇಗಿದೆ?');
    await flush();
    expect(tChat.said()).not.toContain('ಪ್ಯಾರಾಸಿಟಮಾಲ್');
    expect(tChat.spoken.at(-1)).toBe('ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು Rahul ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.');
    expect(tChat.db.get('alert').some((a) => a.title === 'An AI reply was blocked')).toBe(true);

    // Unverifiable Kannada reply (avoid item in English with no Kannada synonym) must NOT be spoken.
    const tUnknownAvoid = setupKn(async () => ({ status: 'ok', reply: 'ಸರಿ ಅಮ್ಮ, ಚೆನ್ನಾಗಿದೆ.' }));
    tUnknownAvoid.db.update('protected_item', (draft) => { draft.elder.avoid = [...draft.elder.avoid, 'papaya']; }, 'family');
    tUnknownAvoid.hear('ಸಾಥಿ, ಇವತ್ತು ಏನು ವಿಶೇಷ?');
    await flush();
    expect(tUnknownAvoid.said()).not.toContain('ಚೆನ್ನಾಗಿದೆ');
    expect(tUnknownAvoid.spoken.at(-1)).toBe('ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು Rahul ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.');
  });

  it('blocks Kannada grapefruit and sweets on the avoid list (except planned low-sugar step)', () => {
    const p = seedProtected();
    p.elder.language = 'kn-IN';
    p.comfortPlan = [
      { symptom: 'dizzy', steps: ['ಕುಳಿತುಕೊಳ್ಳಿ.'], lowSugarStep: 'ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', lowSugarBelow: 70 },
    ];
    const check = (s: string) => allPassed(checkReply(s, p.comfortPlan, p.elder, p.combinations, ['BP', 'Sugar', 'Heart']));

    for (const bad of [
      'ಚಕೋತ ಹಣ್ಣು ತಿನ್ನಿ.',
      'ಚಕೋತರವನ್ನು ಸೇವಿಸಿ.',
      'ಗ್ರೇಪ್ಫ್ರೂಟ್ ಜ್ಯೂಸ್ ಕುಡಿಯಿರಿ.',
      'ಸ್ವಲ್ಪ ಸಿಹಿ ತಿನ್ನಿ.',
      'ಸಿಹಿತಿಂಡಿ ಒಳ್ಳೆಯದು.',
      'ಸಕ್ಕರೆಯನ್ನು ಹಾಕಿ.',
      'ಬೆಲ್ಲ ತಿನ್ನಿ.',
      'ಒಂದು ಲಡ್ಡು ತಗೊಳ್ಳಿ.',
      'ಪಾಯಸ ಕುಡಿಯಿರಿ.',
      'ಹೋಳಿಗೆ ತಿನ್ನಿ.',
      'ಮೈಸೂರು ಪಾಕ್ ತಿನ್ನಿ.',
    ]) {
      expect(check(bad)).toBe(false);
      expect(checkAvoid(bad, p.elder).passed).toBe(false);
    }

    expect(allPassed(checkSuggestion('ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', p.comfortPlan, p.elder, false))).toBe(false);
    expect(allPassed(checkSuggestion('ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', p.comfortPlan, p.elder, true))).toBe(true);
  });

  it('instructs the AI agent to reply in Kannada script for kn-IN', () => {
    const req = sanitizeAgentRequest({ text: 'ನಮಸ್ಕಾರ', language: 'kn-IN' })!;
    expect(req.language).toBe('kn-IN');
    expect(buildAgentSystemPrompt(req)).toContain('Kannada script');
  });
});
