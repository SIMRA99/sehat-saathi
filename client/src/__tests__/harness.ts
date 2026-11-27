import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';

/** The whole brain with a fake voice and a controllable real clock. */
export function setup(llm?: LlmCall) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm);
  const today = dateKey(real);
  const wait = (ms: number) => { real += ms; };
  const hear = (text: string, confidence = 1) => {
    wait(1000);
    saathi.hear({ text, confidence, alternatives: [text], source: 'typed' });
  };
  const dose = (medicine: string, slot = '09:00') => db.get('dose').find((d) => d.id === `${today}:${medicine}:${slot}`)!;
  const stock = (id: string) => db.get('stock').find((s) => s.medicineId === id)!;
  const said = () => spoken.join(' | ');
  /** Ring the 9:00 call and answer it. */
  const startMorning = () => { saathi.advance(15); saathi.answer(); };
  return { saathi, db, spoken, said, hear, wait, dose, stock, startMorning, today };
}
