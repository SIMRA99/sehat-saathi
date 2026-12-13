import { describe, expect, it } from 'vitest';
import { Saathi } from '../logic/engine';
import { dueOn, syncDoses } from '../logic/scheduler';
import { addDays, atTime, dateKey, hhmm } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

const real = atTime('2026-11-27', '12:00');
const today = dateKey(real);

describe('the demo household', () => {
  const t = demoTables(real, 'en-IN');
  const med = (id: string) => t.protected_item.medicines.find((m) => m.id === id)!;

  it('has the four medicines with their slots', () => {
    expect(t.protected_item.medicines.map((m) => m.id)).toEqual(['thyroid', 'sugar', 'bp', 'vitamin']);
    expect(med('thyroid').schedule).toEqual([{ time: '07:00', anchor: 'wake', food: 'empty' }]);
    expect(med('sugar').schedule).toEqual([{ time: '12:30', anchor: 'lunch', food: 'before' }]);
    expect(med('bp').schedule).toEqual([{ time: '21:00', anchor: 'dinner', food: 'after' }]);
    expect(med('vitamin')).toMatchObject({ schedule: [{ time: '15:00', anchor: 'lunch', food: 'after' }], everyDays: 2, startDate: today });
    expect(t.protected_item.elder.conditions).toEqual(['thyroid', 'diabetes', 'high blood pressure']);
    expect(t.stock.map((s) => s.count)).toEqual([20, 20, 20, 20]);
  });

  it('starts at 12:15 with the morning tablet already taken', () => {
    expect(hhmm(t.state.clock.sim)).toBe('12:15');
    expect(dateKey(t.state.clock.sim)).toBe(today);
    const dose = t.dose.find((d) => d.id === `${today}:thyroid:07:00`);
    expect(dose).toMatchObject({ status: 'taken', transcript: 'yes, I took it' });
    expect(hhmm(dose!.confirmedAt!)).toBe('07:10');
  });

  it('has pending doses at 12:30, 15:00 and 21:00 once the engine syncs today', () => {
    const db = new Db(memoryStorage(), () => demoTables(real, 'en-IN'));
    const saathi = new Saathi(db, { say() {}, stop() {} }, () => real, undefined);
    const pending = db.get('dose').filter((d) => d.date === dateKey(saathi.now()) && d.status === 'pending');
    expect(pending.map((d) => d.slot).sort()).toEqual(['12:30', '15:00', '21:00']);
  });

  it('has no multivitamin dose tomorrow', () => {
    const tomorrow = addDays(today, 1);
    expect(dueOn(med('vitamin'), today)).toBe(true);
    expect(syncDoses(t.dose, t.protected_item.medicines, [], tomorrow).some((d) => d.date === tomorrow && d.medicineId === 'vitamin')).toBe(false);
  });

  it('has nothing in Devanagari in English mode', () => {
    expect(JSON.stringify(t)).not.toMatch(/[\u0900-\u097F]/);
  });
});
