import { addDays, clockText, dateKey } from './time';
import type { Contact, Dose, ProtectedItem } from '../store/types';

/**
 * Everything Saathi sends in an emergency: who she is, what she said, her health facts and her
 * medicines, with what she has taken and missed lately. The same facts become the spoken/written
 * description given to the emergency service and the family, and are shown on screen.
 */

export type DoseLine = { medicine: string; time: string; status: 'taken' | 'missed' | 'not confirmed' | 'due later'; takenAt?: string; day: string };

export interface EmergencyReport {
  ts: number;
  symptoms: string[];
  herWords: string;
  patient: { name: string; age: number; address: string; language: string };
  conditions: string[];
  allergies: string[];
  avoid: string[];
  medicines: { name: string; purpose: string; looks: string; times: string[] }[];
  today: DoseLine[];
  /** the last few full days before today */
  recent: { days: number; taken: number; total: number; missed: DoseLine[] };
  lastTaken?: string;
  family: Contact;
  guardian: Contact;
  sentTo: string[];
  description: string;
}

const RECENT_DAYS = 3;
const LANGUAGE = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'kn-IN': 'Kannada' } as const;
const dayLabel = (date: string, today: string) => {
  if (date === today) return 'today';
  if (date === addDays(today, -1)) return 'yesterday';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
};
const list = (xs: string[]) => xs.join(', ') || 'none listed';

export function buildEmergencyReport(
  p: ProtectedItem, symptoms: string[], herWords: string, doses: Dose[], now: number, labels: (s: string) => string, helpline: boolean,
): EmergencyReport {
  const e = p.elder;
  const she = e.gender === 'male' ? 'He' : 'She';
  const today = dateKey(now);
  const nameOf = (id: string) => p.medicines.find((m) => m.id === id)?.name ?? id;
  const line = (d: Dose): DoseLine => ({
    medicine: nameOf(d.medicineId), time: clockText(d.scheduled), day: dayLabel(d.date, today),
    status: d.status === 'taken' ? 'taken' : d.scheduled > now ? 'due later' : d.status === 'missed' ? 'missed' : 'not confirmed',
    ...(d.status === 'taken' && d.confirmedAt ? { takenAt: clockText(d.confirmedAt) } : {}),
  });
  const known = new Set(p.medicines.map((m) => m.id));
  const mine = doses.filter((d) => known.has(d.medicineId)).sort((a, b) => a.scheduled - b.scheduled);
  const todayLines = mine.filter((d) => d.date === today).map(line);
  const from = addDays(today, -RECENT_DAYS);
  const recentDoses = mine.filter((d) => d.date >= from && d.date < today);
  const recentMissed = recentDoses.filter((d) => d.status !== 'taken').map(line);
  const last = mine.filter((d) => d.status === 'taken' && d.scheduled <= now).at(-1);
  const lastTaken = last ? `${nameOf(last.medicineId)}, ${dayLabel(last.date, today)} at ${clockText(last.confirmedAt ?? last.scheduled)}` : undefined;
  const often = (m: { everyDays?: number }) => ((m.everyDays ?? 1) >= 3 ? ` (every ${m.everyDays} days)` : m.everyDays === 2 ? ' (every other day)' : '');
  const medicines = p.medicines.map((m) => ({ name: m.name, purpose: m.purpose, looks: m.description, times: m.schedule.map((s) => `${s.time}${often(m)}`) }));
  const { family, guardian } = p.contacts;
  const sentTo = [`${family.name} (${family.relation})`, ...(guardian.name ? [`${guardian.name} (${guardian.relation})`] : []), ...(helpline ? ['Emergency services'] : [])];

  const said = symptoms.map(labels).join(' and ');
  const todayText = todayLines.length
    ? todayLines.map((d) => `${d.medicine} ${d.time}: ${d.status}${d.takenAt ? ` at ${d.takenAt}` : ''}`).join('; ')
    : 'no doses scheduled';
  const recentText = recentDoses.length
    ? `${recentDoses.length - recentMissed.length} of ${recentDoses.length} doses taken` +
      (recentMissed.length ? `; missed or not confirmed: ${recentMissed.map((d) => `${d.medicine} ${d.day} ${d.time}`).join(', ')}` : '; none missed')
    : 'no record';
  const description = [
    `This is an automated emergency message from Saathi for ${e.name}, ${e.age}, at ${e.address || 'address not given'}.`,
    `${she} reports ${said}${herWords ? ` and said: "${herWords}"` : ''}. Reported at ${clockText(now)}.`,
    `Conditions: ${list(e.conditions)}. Allergies: ${list(e.allergies)}.`,
    `Regular medicines: ${medicines.map((m) => `${m.name} (for ${m.purpose}) at ${m.times.join(' and ')}`).join('; ') || 'none listed'}.`,
    `Medicines today: ${todayText}.`,
    `Last ${RECENT_DAYS} days: ${recentText}.`,
    lastTaken ? `Last dose taken: ${lastTaken}.` : 'No dose confirmed recently.',
    `${she} speaks ${LANGUAGE[e.language]}. Family contact: ${family.name} (${family.relation}), ${family.phone}.` +
      (guardian.name ? ` Nearby: ${guardian.name} (${guardian.relation}), ${guardian.phone}.` : ''),
  ].join(' ');

  return {
    ts: now, symptoms: symptoms.map(labels), herWords,
    patient: { name: e.name, age: e.age, address: e.address, language: LANGUAGE[e.language] },
    conditions: e.conditions, allergies: e.allergies, avoid: e.avoid, medicines,
    today: todayLines, recent: { days: RECENT_DAYS, taken: recentDoses.length - recentMissed.length, total: recentDoses.length, missed: recentMissed },
    ...(lastTaken ? { lastTaken } : {}), family, guardian, sentTo, description,
  };
}
