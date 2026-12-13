import { describe, expect, it } from 'vitest';
import { talkPayload } from '../logic/dailyCalls';
import { anchorPhrase } from '../logic/doseCall';
import { dueOn, syncDoses } from '../logic/scheduler';
import { seedProtected } from '../store/seed';
import type { Medicine } from '../store/types';

describe('dueOn', () => {
  it('is always true for a daily medicine', () => {
    expect(dueOn({}, '2026-03-10')).toBe(true);
    expect(dueOn({ everyDays: 1, startDate: '2026-03-10' }, '2026-03-11')).toBe(true);
  });

  it('alternates from the start date, before it as well', () => {
    const m = { everyDays: 2, startDate: '2026-03-10' };
    expect(dueOn(m, '2026-03-10')).toBe(true);
    expect(dueOn(m, '2026-03-11')).toBe(false);
    expect(dueOn(m, '2026-03-12')).toBe(true);
    expect(dueOn(m, '2026-03-09')).toBe(false);
    expect(dueOn(m, '2026-03-08')).toBe(true);
  });

  it('counts from 2026-01-01 when there is no start date', () => {
    expect(dueOn({ everyDays: 2 }, '2026-01-03')).toBe(true);
    expect(dueOn({ everyDays: 2 }, '2026-01-02')).toBe(false);
  });

  it('handles every three days', () => {
    const m = { everyDays: 3, startDate: '2026-03-10' };
    expect(dueOn(m, '2026-03-13')).toBe(true);
    expect(dueOn(m, '2026-03-12')).toBe(false);
    expect(dueOn(m, '2026-03-07')).toBe(true);
  });
});

describe('every-other-day medicines', () => {
  const vitamin: Medicine = {
    id: 'vitamin', name: 'Multivitamin', purpose: 'vitamin', description: 'orange oval tablet', unit: 'goli', quantity: 1, flexMin: 60,
    schedule: [{ time: '15:00', anchor: 'lunch' }], everyDays: 2, startDate: '2026-03-10',
  };

  it('leaves no dose on its off day and makes one on its due day', () => {
    expect(syncDoses([], [vitamin], [], '2026-03-11')).toEqual([]);
    expect(syncDoses([], [vitamin], [], '2026-03-12').map((d) => d.id)).toEqual(['2026-03-12:vitamin:15:00']);
  });

  it('is left out of the daily phone calls', () => {
    const p = seedProtected('en-IN');
    p.medicines = [...p.medicines, vitamin];
    const names = talkPayload(p, 'en').medicines.map((m) => m.name);
    expect(names).not.toContain('Multivitamin');
    expect(names.length).toBe(p.medicines.length - 1);
  });
});

describe('anchorPhrase with food timing', () => {
  it('says before food and empty stomach in English and Hindi', () => {
    expect(anchorPhrase('lunch', 'en-IN', 'before')).toBe('before lunch');
    expect(anchorPhrase('wake', 'en-IN', 'empty')).toBe('on an empty stomach after waking up');
    expect(anchorPhrase('breakfast', 'en-IN', 'empty')).toBe('on an empty stomach');
    expect(anchorPhrase('lunch', 'hi-IN', 'before')).toBe('दोपहर के खाने से पहले वाली');
    expect(anchorPhrase('wake', 'hi-IN', 'empty')).toBe('सुबह खाली पेट वाली');
  });

  it('is unchanged without food, or when food is "after"', () => {
    expect(anchorPhrase('lunch', 'en-IN')).toBe('after lunch');
    expect(anchorPhrase('lunch', 'en-IN', 'after')).toBe('after lunch');
    expect(anchorPhrase('dinner', 'hi-IN')).toBe('रात के खाने के बाद वाली');
  });
});
