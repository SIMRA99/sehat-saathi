import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import type { PoliceRequest } from '../logic/police';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';
import { setup } from './harness';

const NEXT_NIGHT = 'आपकी अगली दवाई रात 9 बजे है।';
const ALL_DONE = 'आज की सभी दवाइयाँ आपने ले ली हैं।';
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('after the last dose of a call is taken, Saathi says what comes next', () => {
  const takeMorning = (t: ReturnType<typeof setup>) => {
    t.startMorning();
    t.hear('haan le li');
    t.hear('haan');
    expect(t.said()).not.toContain('अगली दवाई');
    t.hear('le li');
    t.hear('haan');
  };

  it('Hindi: says the next medicine', () => {
    const t = setup();
    takeMorning(t);
    expect(t.saathi.call).toBeNull();
    expect(t.spoken.at(-1)).toBe(NEXT_NIGHT);
    expect(t.spoken.filter((s) => s.includes('अगली दवाई'))).toHaveLength(1);
  });

  it('English: says the next medicine, nothing in Devanagari', () => {
    const t = setup();
    t.saathi.setLanguage('en-IN');
    takeMorning(t);
    expect(t.spoken.at(-1)).toBe("Your next medicine is at 9 o'clock at night.");
    expect(t.said()).not.toMatch(/[ऀ-ॿ]/);
  });

  const takeEvening = (t: ReturnType<typeof setup>) => {
    takeMorning(t);
    t.saathi.advance(12 * 60);
    t.saathi.answer();
    t.hear('le li');
    t.hear('haan');
    t.hear('le liya');
    t.hear('haan');
    expect(t.saathi.call?.state).toBe('STOCK_ASK');
    expect(t.said()).not.toContain('आज की सभी दवाइयाँ');
    t.hear('teen');
  };

  it('Hindi: says all of today is taken', () => {
    const t = setup();
    takeEvening(t);
    expect(t.spoken.at(-1)).toBe(ALL_DONE);
    expect(t.saathi.call).toBeNull();
  });

  it('English: says all of today is taken', () => {
    const t = setup();
    t.saathi.setLanguage('en-IN');
    takeEvening(t);
    expect(t.spoken.at(-1)).toBe("You have taken all of today's medicines.");
    expect(t.said()).not.toMatch(/[ऀ-ॿ]/);
  });

  it('says nothing after "later"', () => {
    const t = setup();
    t.startMorning();
    t.hear('haan le li');
    t.hear('haan');
    t.hear('baad mein');
    expect(t.said()).not.toContain('अगली दवाई');
    expect(t.said()).not.toContain('आज की सभी');
  });

  it('says nothing while an earlier dose is still open', () => {
    const t = setup();
    t.startMorning();
    t.hear('baad mein');
    t.hear('le li');
    t.hear('haan');
    expect(t.dose('sugar').status).toBe('taken');
    expect(t.saathi.call).toBeNull();
    expect(t.said()).not.toContain('अगली दवाई');
    expect(t.said()).not.toContain('आज की सभी');
  });

  it('says nothing after "unsure"', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'sugar' });
    t.saathi.answer();
    t.hear('yaad nahi');
    expect(t.dose('sugar').status).toBe('unsure');
    expect(t.said()).not.toContain('अगली दवाई');
  });

  it('never says the same line twice in a row', () => {
    const t = setup();
    t.saathi.greetOnVoiceEnable();
    expect(t.said()).toContain('आपकी अगली दवाई सुबह 9 बजे है।');
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('haan le li');
    t.hear('haan');
    expect(t.dose('bp').status).toBe('taken');
    expect(t.spoken.filter((s) => s.includes('अगली दवाई'))).toHaveLength(1);
    t.saathi.advance(15);
    t.saathi.answer();
    t.hear('le li');
    t.hear('haan');
    expect(t.spoken.at(-1)).toBe(NEXT_NIGHT);
  });

  it('still says its own line after the AI-worded reply', async () => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const llm: LlmCall = async (req) => (req.phrase
      ? { status: 'ok', reply: 'शाबाश अम्मा, बहुत बढ़िया।' }
      : { status: 'ok', reply: 'जी अम्मा।' });
    const db = new Db(memoryStorage(), () => seedTables(real));
    const saathi = new Saathi(db, { say: (s) => spoken.push(s), stop() {} }, () => real, llm, {
      police: async (_request: PoliceRequest) => ({ status: 'ok', verdict: 'approve', reason: '' }),
    });
    const hear = async (text: string) => {
      real += 1000;
      saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' });
      await flush(); await flush();
    };
    saathi.advance(15);
    saathi.answer();
    await flush(); await flush();
    for (let i = 0; i < 2; i++) {
      await hear('haan le li');
      await hear('haan');
    }
    const morning = db.get('dose').filter((d) => d.date === dateKey(real) && d.slot === '09:00');
    expect(morning.map((d) => d.status)).toEqual(['taken', 'taken']);
    expect(spoken.filter((s) => s === NEXT_NIGHT)).toHaveLength(1);
    expect(spoken.lastIndexOf(NEXT_NIGHT)).toBe(spoken.length - 1);
    // The line before it is the AI's wording, so this went through the AI path and code still spoke last.
    expect(spoken.at(-2)).toBe('शाबाश अम्मा, बहुत बढ़िया।');
  });
});
