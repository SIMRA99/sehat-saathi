import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import type { PoliceRequest } from '../logic/police';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';
import { setup } from './harness';

const HI_OPEN = 'नमस्ते अम्मा। आपकी सुबह 9 बजे की दवाइयाँ अभी मेरे रिकॉर्ड में नहीं हैं।';
const HI_ASK_BP = 'क्या आपने नाश्ते के बाद वाली छोटी सफेद गोल गोली ले ली?';
const DEVANAGARI = /[ऀ-ॿ]/;
const flush = () => new Promise((r) => setTimeout(r, 0));

const missedRing = (t: ReturnType<typeof setup>) => { t.saathi.advance(15); t.saathi.advance(10); };

describe('the greeting asks about a medicine that is not recorded yet', () => {
  it('Hindi: says so from the record, then the ordinary dose call with repeat-back', () => {
    const t = setup();
    missedRing(t);
    expect(t.saathi.call).toBeNull();
    expect(t.dose('bp').status).toBe('pending');
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toEqual([HI_OPEN, HI_ASK_BP]);
    expect(t.saathi.call?.state).toBe('WAIT_REPLY');
    expect(t.saathi.ringing).toBe(false);
    expect(t.db.get('task').filter((x) => x.kind === 'ring_again' && !x.done)).toHaveLength(0);
    t.hear('haan le li');
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.dose('bp').status).toBe('pending');
    t.hear('haan');
    expect(t.dose('bp').status).toBe('taken');
    t.hear('le li');
    t.hear('haan');
    expect(t.dose('sugar').status).toBe('taken');
    expect(t.saathi.call).toBeNull();
    expect(t.spoken.at(-1)).toBe('आपकी अगली दवाई रात 9 बजे है।');
    t.saathi.advance(10);
    expect(t.saathi.ringing).toBe(false);
  });

  it('English: nothing in Devanagari', () => {
    const t = setup();
    t.saathi.setLanguage('en-IN');
    missedRing(t);
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toEqual([
      "Hello Amma. Your medicines for 9 o'clock in the morning are not in my record yet.",
      'Have you taken your chhoti safed gol goli after breakfast?',
    ]);
    expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it('one medicine: singular wording', () => {
    const t = setup();
    t.startMorning();
    t.hear('haan le li');
    t.hear('haan');
    t.saathi.silence();
    t.saathi.silence();
    expect(t.saathi.call).toBeNull();
    expect(t.dose('sugar').status).toBe('pending');
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toEqual([
      'नमस्ते अम्मा। आपकी सुबह 9 बजे की दवाई अभी मेरे रिकॉर्ड में नहीं है।',
      'क्या आपने नाश्ते के बाद वाली लंबी सफेद गोली ले ली?',
    ]);
  });

  it('not when she said "later"', () => {
    const t = setup();
    t.startMorning();
    t.hear('baad mein');
    t.hear('baad mein');
    expect(t.saathi.call).toBeNull();
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.saathi.call).toBeNull();
    expect(t.spoken).toEqual(['नमस्ते अम्मा।']);
  });

  it('each dose is asked about at most once', () => {
    const t = setup();
    missedRing(t);
    t.saathi.greetOnVoiceEnable();
    expect(t.saathi.call).not.toBeNull();
    t.saathi.end();
    expect(t.saathi.call).toBeNull();
    expect(t.dose('bp').status).toBe('pending');
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.saathi.call).toBeNull();
    expect(t.spoken).toEqual(['नमस्ते अम्मा।']);
    t.saathi.advance(10);
    expect(t.saathi.ringing).toBe(true);
  });

  it('past the doctor\'s window there is no "take it now"', () => {
    const t = setup();
    t.saathi.rec.setClock(atTime(t.today, '10:30'));
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken[0]).toBe(HI_OPEN);
    expect(t.saathi.call?.state).toBe('WAIT_REPLY');
    t.hear('nahi');
    t.hear('haan');
    expect(t.said()).toContain('इसका समय निकल गया है');
    expect(t.said()).not.toContain('ले लीजिए');
    expect(t.db.get('consult').some((c) => c.kind === 'late')).toBe(true);
    expect(t.dose('bp').status).not.toBe('taken');
  });

  it('a dose the reminder has given up on is not asked about', () => {
    const t = setup();
    t.saathi.rec.setClock(atTime(t.today, '12:30'));
    t.saathi.greetOnVoiceEnable();
    expect(t.saathi.call).toBeNull();
    expect(t.spoken).toEqual(['नमस्ते अम्मा।']);
    t.saathi.tick();
    expect(t.dose('bp').status).toBe('missed');
  });

  it('the lines are code\'s own even with the AI on', async () => {
    const real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    let calls = 0;
    const llm: LlmCall = async () => { calls += 1; return { status: 'ok', reply: 'जी अम्मा।' }; };
    const db = new Db(memoryStorage(), () => seedTables(real));
    const saathi = new Saathi(db, { say: (s) => spoken.push(s), stop() {} }, () => real, llm, {
      police: async (_request: PoliceRequest) => ({ status: 'ok', verdict: 'approve', reason: '' }),
    });
    saathi.advance(15);
    saathi.advance(10);
    saathi.greetOnVoiceEnable();
    await flush(); await flush();
    expect(calls).toBe(0);
    expect(spoken).toEqual([HI_OPEN, HI_ASK_BP]);
  });

  it('Kannada uses the existing call lines', () => {
    const t = setup();
    t.db.update('protected_item', (p) => { p.elder.language = 'kn-IN'; p.elder.addressAs = 'ಅಮ್ಮ'; }, 'family');
    missedRing(t);
    t.saathi.greetOnVoiceEnable();
    expect(t.saathi.call?.state).toBe('WAIT_REPLY');
    expect(t.spoken[0]).toBe('ನಮಸ್ಕಾರ ಅಮ್ಮ.');
    expect(t.said()).not.toMatch(DEVANAGARI);
    expect(t.said()).not.toContain('Hello');
  });
});
