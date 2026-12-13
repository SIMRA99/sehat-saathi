import { atTime, dateKey, daysBetween, MINUTE } from './time';
import type { Dose, Medicine, Reminder, Task } from '../store/types';

/** A dose that was never rung this long after its time is logged as missed, not stacked up. */
export const GRACE_MIN = 180;
export const RING_AGAIN_MIN = 10;

/** One-day shifts win over standing shifts, which win over the prescribed time. */
export function reminderTime(medicineId: string, slot: string, date: string, reminders: Reminder[]): string {
  const mine = reminders.filter((r) => r.medicineId === medicineId && r.slot === slot);
  return (mine.find((r) => r.date === date) ?? mine.find((r) => !r.date))?.time ?? slot;
}

export const DEFAULT_START_DATE = '2026-01-01';

/** Whether a medicine is due on this day: every day, or every `everyDays` days counted from `startDate`. */
export function dueOn(m: Pick<Medicine, 'everyDays' | 'startDate'>, date: string): boolean {
  const n = m.everyDays ?? 1;
  if (n < 2) return true;
  const gap = daysBetween(m.startDate ?? DEFAULT_START_DATE, date);
  return ((gap % n) + n) % n === 0;
}

/** Create today's dose records and keep untouched pending ones in step with the latest times. */
export function syncDoses(doses: Dose[], medicines: Medicine[], reminders: Reminder[], date: string): Dose[] {
  const wanted = new Map<string, Dose>();
  for (const m of medicines) {
    if (!dueOn(m, date)) continue;
    for (const s of m.schedule) {
      const id = `${date}:${m.id}:${s.time}`;
      const scheduled = atTime(date, reminderTime(m.id, s.time, date, reminders));
      wanted.set(id, { id, medicineId: m.id, date, slot: s.time, scheduled, status: 'pending', attempts: 0, callbacks: 0, rung: false, transcript: '' });
    }
  }
  const kept: Dose[] = [];
  for (const d of doses) {
    const fresh = wanted.get(d.id);
    const untouched = d.status === 'pending' && !d.rung;
    if (d.date === date && untouched && !fresh) continue; // medicine or slot removed by the family
    kept.push(fresh && untouched ? { ...d, scheduled: fresh.scheduled } : d);
    wanted.delete(d.id);
  }
  return [...kept, ...wanted.values()];
}

/** The earliest group of doses that should ring now. Same-time medicines share one call. */
export function dueDoses(doses: Dose[], now: number): Dose[] {
  const due = doses.filter((d) => d.status === 'pending' && !d.rung && d.scheduled <= now && now - d.scheduled < GRACE_MIN * MINUTE);
  const first = Math.min(...due.map((d) => d.scheduled));
  return due.filter((d) => d.scheduled === first);
}

/** Pending doses that can no longer be rung: too late, or from an earlier day. */
export function expiredDoses(doses: Dose[], tasks: Task[], now: number): Dose[] {
  const waiting = new Set(tasks.filter((t) => !t.done && t.doseId).map((t) => t.doseId));
  return doses.filter((d) => d.status === 'pending' && !waiting.has(d.id) &&
    ((!d.rung && now - d.scheduled >= GRACE_MIN * MINUTE) || d.date < dateKey(now)));
}

export const dueTasks = (tasks: Task[], now: number): Task[] => tasks.filter((t) => !t.done && t.due <= now).sort((a, b) => a.due - b.due);

/** Tablets left: last confirmed count minus doses taken since that count. */
export function stockLeft(medicine: Medicine, stock: { count: number; seq: number } | undefined, doses: Dose[]): number {
  if (!stock) return 0;
  const used = doses.filter((d) => d.medicineId === medicine.id && d.status === 'taken' && (d.takenSeq ?? 0) > stock.seq).length;
  return Math.max(0, stock.count - used * medicine.quantity);
}
