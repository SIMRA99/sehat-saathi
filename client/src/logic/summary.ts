/** Plain-English summaries for the family, built only from records. */
import { addDays, atTime, clockText, dateKey, partOfDay } from './time';
import type { Alert, Dose, Episode, ProtectedItem } from '../store/types';

const WHEN: Record<string, string> = { subah: 'morning', dopahar: 'afternoon', shaam: 'evening', raat: 'night' };
const sentenceList = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

export function dailySummary(p: ProtectedItem, doses: Dose[], episodes: Episode[], date: string): string {
  const name = p.elder.name;
  const today = doses.filter((d) => d.date === date);
  const label = (d: Dose) => `the ${WHEN[partOfDay(d.slot)]} ${p.medicines.find((m) => m.id === d.medicineId)?.name ?? d.medicineId} dose`;
  const withStatus = (s: Dose['status']) => today.filter((d) => d.status === s).map(label);
  const parts = [`${name} took ${today.filter((d) => d.status === 'taken').length} of ${today.length} doses today.`];
  if (withStatus('missed').length) parts.push(`Missed ${sentenceList(withStatus('missed'))}.`);
  if (withStatus('unsure').length) parts.push(`Not sure about ${sentenceList(withStatus('unsure'))}.`);
  if (withStatus('unclear').length) parts.push(`Could not confirm ${sentenceList(withStatus('unclear'))}.`);
  if (withStatus('pending').length) parts.push(`Still pending: ${sentenceList(withStatus('pending'))}.`);

  const mine = episodes.filter((e) => dateKey(e.ts) === date).sort((a, b) => a.ts - b.ts);
  for (const e of mine.filter((x) => x.type === 'distress')) {
    const symptom = /^Reported (.+?):/.exec(e.text)?.[1] ?? e.text.replace(/^Felt /, '');
    const better = mine.find((x) => x.type === 'better' && x.ts >= e.ts);
    parts.push(`Reported ${symptom} at ${clockText(e.ts)}${better ? `, felt better by ${clockText(better.ts)}` : ''}.`);
  }
  const stock = mine.filter((e) => e.type === 'stock');
  if (stock.length) parts.push(`${stock.map((e) => e.text).join('. ')}.`);
  return parts.join(' ');
}

export interface Weekly { symptoms: string[]; comfort: string[]; alerts: string[] }

export function weeklySummary(episodes: Episode[], alerts: Alert[], now: number): Weekly {
  const from = atTime(addDays(dateKey(now), -6), '00:00');
  const stamp = (ts: number, text: string) => `${new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${clockText(ts)}: ${text}`;
  const recent = episodes.filter((e) => e.ts >= from).sort((a, b) => b.ts - a.ts);
  return {
    symptoms: recent.filter((e) => e.type === 'distress' || e.type === 'better').map((e) => stamp(e.ts, e.text)),
    comfort: recent.filter((e) => e.type === 'comfort_step').map((e) => stamp(e.ts, e.text)),
    alerts: alerts.filter((a) => a.ts >= from).sort((a, b) => b.ts - a.ts).map((a) => stamp(a.ts, a.title)),
  };
}
