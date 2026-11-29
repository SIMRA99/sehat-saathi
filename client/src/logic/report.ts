/** The monthly report: built only from records, in plain words. Observations, never advice. */
import { symptomLabel } from './escalation';
import { ANCHOR_LABEL } from './routine';
import { addDays, dateKey, hhmm, minutesOf, MINUTE, partOfDay } from './time';
import type { Alert, Anchor, Belief, Consult, Dose, Episode, ProtectedItem } from '../store/types';

export const REPORT_DAYS = 30;
type Part = ReturnType<typeof partOfDay>;
export const PART_LABEL: Record<Part, string> = { subah: 'Morning', dopahar: 'Afternoon', shaam: 'Evening', raat: 'Night' };
const PARTS: Part[] = ['subah', 'dopahar', 'shaam', 'raat'];

export interface Rate { taken: number; total: number; pct: number | null }
export interface MonthlyReport {
  from: string; to: string;
  adherence: Rate; previous: Rate;
  days: Array<{ date: string } & Rate>;
  byMedicine: Array<{ id: string; name: string; missed: number; avgDelayMin: number | null } & Rate>;
  byPart: Array<{ part: Part; label: string } & Rate>;
  counts: { missed: number; unsure: number; unclear: number; forgot: number; callbacks: number; followUps: number; consults: number; alerts: number; emergencies: number };
  symptoms: Array<{ label: string; count: number; previous: number; byPart: Record<Part, number> }>;
  routines: Array<{ label: string; value: string; confidence: number; from?: string }>;
  names: Array<{ medicine: string; name: string }>;
  observations: string[];
}

/** Doses still waiting don't count either way. */
const rate = (doses: Dose[]): Rate => {
  const done = doses.filter((d) => d.status !== 'pending');
  const taken = done.filter((d) => d.status === 'taken').length;
  return { taken, total: done.length, pct: done.length ? Math.round((100 * taken) / done.length) : null };
};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const symptomOf = (e: Episode) => /^Reported (.+?):/.exec(e.text)?.[1] ?? e.text.replace(/^Felt /, '');
const time12 = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function monthlyReport(
  p: ProtectedItem, doses: Dose[], episodes: Episode[], beliefs: Belief[], alerts: Alert[], consults: Consult[], now: number,
): MonthlyReport {
  const to = dateKey(now);
  const from = addDays(to, -(REPORT_DAYS - 1));
  const prevFrom = addDays(from, -REPORT_DAYS);
  const inMonth = (date: string) => date >= from && date <= to;
  const inMonthTs = (ts: number) => inMonth(dateKey(ts));
  const month = doses.filter((d) => inMonth(d.date));
  const before = doses.filter((d) => d.date >= prevFrom && d.date < from);
  const name = (id: string) => p.medicines.find((m) => m.id === id)?.name ?? id;

  const days = Array.from({ length: REPORT_DAYS }, (_, i) => addDays(from, i)).map((date) => ({ date, ...rate(month.filter((d) => d.date === date)) }));
  const byMedicine = p.medicines.map((m) => {
    const mine = month.filter((d) => d.medicineId === m.id);
    const delays = mine.filter((d) => d.status === 'taken' && d.confirmedAt).map((d) => (d.confirmedAt! - d.scheduled) / MINUTE);
    const avg = mean(delays);
    return { id: m.id, name: m.name, ...rate(mine), missed: mine.filter((d) => d.status === 'missed').length, avgDelayMin: avg === null ? null : Math.round(avg) };
  });
  const byPart = PARTS.map((part) => ({ part, label: PART_LABEL[part], ...rate(month.filter((d) => partOfDay(d.slot) === part)) })).filter((r) => r.total > 0);

  const distress = episodes.filter((e) => e.type === 'distress');
  const labels = [...new Set(distress.map(symptomOf))];
  const symptoms = labels.map((label) => {
    const mine = distress.filter((e) => symptomOf(e) === label);
    const thisMonth = mine.filter((e) => inMonthTs(e.ts));
    const byPart = Object.fromEntries(PARTS.map((part) => [part, thisMonth.filter((e) => partOfDay(hhmm(e.ts)) === part).length])) as Record<Part, number>;
    return { label, count: thisMonth.length, previous: mine.filter((e) => dateKey(e.ts) >= prevFrom && dateKey(e.ts) < from).length, byPart };
  }).filter((s) => s.count > 0).sort((a, b) => b.count - a.count);

  // A routine "moved" when the first and last things she said this month are 15+ minutes apart.
  const routines = beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => {
    const anchor = b.key.slice(8) as Anchor;
    const said = episodes.filter((e) => e.type === 'routine' && e.data?.key === b.key && inMonthTs(e.ts)).sort((a, c) => a.ts - c.ts);
    const first = said[0]?.data?.value;
    const moved = first && Math.abs(minutesOf(first) - minutesOf(b.value)) >= 15;
    return { label: capital(ANCHOR_LABEL[anchor] ?? anchor), value: b.value, confidence: b.confidence, from: moved ? first : undefined };
  });
  const names = beliefs.filter((b) => b.key.startsWith('name.')).map((b) => ({ medicine: name(b.key.slice(5)), name: b.value }));

  const counts = {
    missed: month.filter((d) => d.status === 'missed').length,
    unsure: month.filter((d) => d.status === 'unsure').length,
    unclear: month.filter((d) => d.status === 'unclear').length,
    forgot: episodes.filter((e) => e.type === 'forgot' && inMonthTs(e.ts)).length,
    callbacks: month.reduce((n, d) => n + d.callbacks, 0),
    followUps: month.reduce((n, d) => n + (d.followUps ?? 0), 0),
    consults: consults.filter((c) => inMonthTs(c.ts)).length,
    alerts: alerts.filter((a) => inMonthTs(a.ts) && a.severity !== 'info').length,
    emergencies: alerts.filter((a) => inMonthTs(a.ts) && a.severity === 'emergency').length,
  };
  const adherence = rate(month);
  const previous = rate(before);

  const report: MonthlyReport = { from, to, adherence, previous, days, byMedicine, byPart, counts, symptoms, routines, names, observations: [] };
  report.observations = observe(p, report);
  return report;
}

/** Plain sentences a family member can act on. Patterns only: nothing here is medical advice. */
export function observe(p: ProtectedItem, r: MonthlyReport): string[] {
  const who = p.elder.addressAs || p.elder.name;
  const out: string[] = [];
  if (r.adherence.pct === null) return ['Not enough records yet for a monthly report.'];

  const change = r.previous.pct === null ? '' : r.adherence.pct - r.previous.pct >= 3 ? `, up from ${r.previous.pct}% the month before`
    : r.previous.pct - r.adherence.pct >= 3 ? `, down from ${r.previous.pct}% the month before` : ', about the same as the month before';
  out.push(`${who} took ${r.adherence.taken} of ${r.adherence.total} doses (${r.adherence.pct}%)${change}.`);

  const parts = r.byPart.filter((x) => x.pct !== null && x.total >= 5).sort((a, b) => a.pct! - b.pct!);
  if (parts.length >= 2 && parts.at(-1)!.pct! - parts[0].pct! >= 5) {
    out.push(`${parts[0].label} doses are missed more often than ${parts.at(-1)!.label.toLowerCase()} doses (${parts[0].pct}% taken, against ${parts.at(-1)!.pct}%).`);
  }
  const worst = r.byMedicine.filter((m) => m.missed > 0).sort((a, b) => b.missed - a.missed)[0];
  if (worst && worst.missed >= 2) out.push(`The ${worst.name} medicine was missed most often: ${worst.missed} times.`);
  for (const m of r.byMedicine.filter((x) => x.avgDelayMin !== null && x.avgDelayMin >= 15)) {
    out.push(`The ${m.name} dose is usually confirmed about ${m.avgDelayMin} minutes after its time.`);
  }
  if (r.counts.callbacks) out.push(`${who} asked to be reminded later ${r.counts.callbacks} time${r.counts.callbacks > 1 ? 's' : ''}.`);
  if (r.counts.forgot || r.counts.unsure) {
    const times = (n: number) => (n === 1 ? 'once' : `${n} times`);
    out.push(`${who} said she forgot a dose ${times(r.counts.forgot)}, and was not sure whether she had taken one ${times(r.counts.unsure)}. The family was told each time.`);
  }
  for (const s of r.symptoms.slice(0, 3)) {
    const [part, n] = (Object.entries(s.byPart) as Array<[Part, number]>).sort((a, b) => b[1] - a[1])[0];
    const when = n >= 2 && n / s.count >= 0.6 ? `, ${n} of them in the ${PART_LABEL[part].toLowerCase()}` : '';
    const trend = s.count > s.previous && s.previous >= 0 ? ` (${s.previous} the month before)` : '';
    out.push(`${capital(symptomLabel(s.label))} was reported ${s.count} time${s.count > 1 ? 's' : ''}${when}${trend}.`);
  }
  for (const rt of r.routines.filter((x) => x.from)) out.push(`${rt.label} moved from about ${time12(rt.from!)} to about ${time12(rt.value)} during the month.`);
  if (r.counts.emergencies) out.push(`There ${r.counts.emergencies === 1 ? 'was 1 emergency' : `were ${r.counts.emergencies} emergencies`} this month.`);
  return out;
}

/** The report as one message for WhatsApp. */
export function reportText(p: ProtectedItem, r: MonthlyReport): string {
  return [`Sehat Saathi monthly report for ${p.elder.name} (${r.from} to ${r.to})`, ...r.observations.map((o) => `• ${o}`),
    'These are observations from Saathi\'s records, not medical advice. Please discuss any concerns with the doctor.'].join('\n');
}
