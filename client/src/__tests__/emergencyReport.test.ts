import { describe, expect, it } from 'vitest';
import { buildEmergencyReport } from '../logic/emergencyReport';
import { symptomLabel } from '../logic/escalation';
import { addDays, atTime, dateKey } from '../logic/time';
import { demoTables } from '../store/seed';
import type { Dose } from '../store/types';

const now = atTime('2026-03-10', '10:30');
const dose = (id: string, medicineId: string, date: string, slot: string, status: Dose['status'], takenAt?: string): Dose => ({
  id, medicineId, date, slot, scheduled: atTime(date, slot), status, attempts: 0, callbacks: 0, rung: false, transcript: '',
  ...(takenAt ? { confirmedAt: atTime(date, takenAt) } : {}),
});

describe('emergency report', () => {
  it('is on in the demo: the emergency services are contacted', () => {
    expect(demoTables(now).protected_item.settings.callEmergencyServices).toBe(true);
  });

  it('sends her medicines, today’s doses, and what she missed lately', () => {
    const p = demoTables(now).protected_item;
    const today = dateKey(now);
    const y = addDays(today, -1);
    const doses = [
      dose('a', 'heart', addDays(today, -2), '21:00', 'taken', '21:10'),
      dose('b', 'bp', y, '09:00', 'taken', '09:15'),
      dose('c', 'heart', y, '21:00', 'missed'),
      dose('d', 'bp', today, '09:00', 'taken', '09:20'),
      dose('e', 'heart', today, '21:00', 'pending'),
    ];
    const r = buildEmergencyReport(p, ['chest pain'], 'seene mein dard ho raha hai', doses, now, symptomLabel, true);
    expect(r.sentTo).toEqual(['Rahul (son)', 'Mrs. Sharma (neighbour)', 'Emergency services']);
    expect(r.medicines.map((m) => m.name)).toEqual(['Amlodipine 5 mg', 'Clopidogrel 75 mg']);
    expect(r.today.map((d) => d.status)).toEqual(['taken', 'due later']);
    expect(r.recent).toMatchObject({ taken: 2, total: 3 });
    expect(r.recent.missed[0]).toMatchObject({ medicine: 'Clopidogrel 75 mg', day: 'yesterday', status: 'missed' });
    expect(r.lastTaken).toBe('Amlodipine 5 mg, today at 9:20 am');
    for (const fact of ['chest pain', 'seene mein dard', 'Amlodipine 5 mg (for bp) at 09:00', 'Amlodipine 5 mg 9:00 am: taken at 9:20 am',
      'Clopidogrel 75 mg yesterday 9:00 pm', '2 of 3 doses taken', 'penicillin', 'Rahul (son), +91 90000 00001']) {
      expect(r.description).toContain(fact);
    }
  });

  it('leaves the emergency services out when the family turned that off', () => {
    const p = demoTables(now).protected_item;
    expect(buildEmergencyReport(p, ['a fall'], '', [], now, symptomLabel, false).sentTo).not.toContain('Emergency services');
  });
});
