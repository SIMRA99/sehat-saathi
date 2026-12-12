import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { addPhoto, matchMedicine, proofFor } from '../logic/photoMemory';
import { parseRoutine } from '../logic/routine';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables, seedTables } from '../store/seed';

const flush = () => new Promise((r) => setTimeout(r, 0));
const real = atTime('2026-11-27', '12:00');

function setup(llm?: LlmCall) {
  let now = real;
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => now, llm, { fastClearAnswers: false });
  const hear = (text: string) => { now += 1000; saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' }); };
  const belief = (key: string) => db.get('belief').find((b) => b.key === key);
  return { saathi, db, hear, belief, spoken };
}

describe('reading a routine time she states', () => {
  it('understands English clock times', () => {
    expect(parseRoutine('my prayer time is 7am', real)).toEqual({ anchor: 'prayer', time: '07:00', spoken: true });
    expect(parseRoutine('I pray at 6:30 pm', real)).toEqual({ anchor: 'prayer', time: '18:30', spoken: true });
    expect(parseRoutine('I sleep at 10 pm', real)).toEqual({ anchor: 'sleep', time: '22:00', spoken: true });
    expect(parseRoutine('meri pooja ka time 7 baje hai', real)).toMatchObject({ anchor: 'prayer', time: '07:00', spoken: true });
  });

  it('does not take a question about a time as her routine', () => {
    expect(parseRoutine('what time is prayer', real)).toBeNull();
  });
});

describe('what she says goes into "What Saathi has learned"', () => {
  it('records "my prayer time is 7am" at once, with her words (no AI)', () => {
    const t = setup();
    t.hear('saathi, my prayer time is 7am');
    expect(t.belief('routine.prayer')).toMatchObject({ value: '07:00', source: 'elder' });
    expect(t.belief('routine.prayer')?.said).toContain('my prayer time is 7am');
    expect(t.db.get('decision').some((d) => d.intent === 'LEARNED')).toBe(true);
  });

  it('records it before the AI answers, and keeps one piece of evidence when the AI records it too', async () => {
    const llm: LlmCall = async (req) => (req.steps?.length
      ? { status: 'ok', reply: 'Theek hai Amma, subah 7 baje pooja.' }
      : { status: 'ok', toolCalls: [{ id: 'r1', name: 'record_routine_time', args: { anchor: 'prayer', time: '07:00' } }] });
    const t = setup(llm);
    t.hear('saathi, meri pooja ka time 7 baje hai');
    expect(t.belief('routine.prayer')?.value).toBe('07:00');
    await flush(); await flush();
    expect(t.belief('routine.prayer')?.confidence).toBe(0.7);
  });

  it('remembers a lasting fact the AI notes with remember_fact', async () => {
    const llm: LlmCall = async (req) => (req.steps?.length
      ? { status: 'ok', reply: 'Achha Amma, mangalvaar ko mandir.' }
      : { status: 'ok', toolCalls: [{ id: 'f1', name: 'remember_fact', args: { topic: 'Temple visit', fact: 'Goes to the temple every Tuesday.' } }] });
    const t = setup(llm);
    t.hear('saathi, main har mangalvaar mandir jaati hoon');
    await flush(); await flush();
    expect(t.belief('fact.temple-visit')).toMatchObject({ value: 'Goes to the temple every Tuesday.', label: 'Temple visit', source: 'elder' });
  });

  it('the family can edit and forget what was learned', () => {
    const t = setup();
    t.saathi.rememberFact('Evening walk', 'Walks in the park at 6 pm.', 'shaam ko park jaati hoon');
    t.saathi.correctBelief('fact.evening-walk', 'Walks in the park at 5 pm.');
    expect(t.belief('fact.evening-walk')).toMatchObject({ value: 'Walks in the park at 5 pm.', source: 'family' });
    t.saathi.forgetBelief('fact.evening-walk');
    expect(t.belief('fact.evening-walk')).toBeUndefined();
  });

  it('a family-set value is not lowered when she repeats it', () => {
    const t = setup();
    t.saathi.correctBelief('routine.prayer', '07:00');
    t.hear('saathi, my prayer time is 7am');
    expect(t.belief('routine.prayer')).toMatchObject({ value: '07:00', source: 'family', confidence: 1 });
  });
});

describe('photos as proof for medicines', () => {
  const analysis = (name: string) => ({ kind: 'medicine_strip' as const, subjectKey: `${name.toLowerCase()}-strip`, description: `A strip of ${name} tablets.`, fields: { name }, readable: true, confidence: 0.9, match: null });

  it('links a photo to the medicine whose name it shows', () => {
    const p = demoTables(real).protected_item;
    expect(matchMedicine(p, { ...analysis('Amlodipine'), readable: true })).toBe('bp');
    expect(matchMedicine(p, { ...analysis('Paracetamol'), readable: true })).toBeUndefined();
  });

  it('the demo photos are already proof for their medicines', () => {
    const t = demoTables(real);
    expect(proofFor(t.image, 'heart')?.id).toBe('demo-img-clop-2');
    expect(proofFor(t.image, 'bp')?.id).toBe('demo-img-amlo');
  });

  it('"Update photo" on a medicine makes the new photo its next version and keeps the old one', () => {
    const db = new Db(memoryStorage(), () => demoTables(real));
    const t = new Saathi(db, { say() {}, stop() {} }, () => real);
    const { record, outcome } = addPhoto(t.rec, { blobId: 'blob-new', analysis: null, medicineId: 'bp' });
    expect(outcome).toBe('updated');
    expect(record).toMatchObject({ medicineId: 'bp', version: 2, previousVersionIds: ['demo-img-amlo'] });
    expect(proofFor(db.get('image'), 'bp')?.id).toBe(record.id);
    expect(db.get('image').some((r) => r.id === 'demo-img-amlo')).toBe(true);
  });
});
