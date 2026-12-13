/**
 * Today's dose record in plain words, for a family member who phones Saathi.
 *
 * The app sends this short text to the server whenever it changes; the server keeps only the latest
 * one, in memory, and reads from it only to a caller whose number is the saved family or guardian
 * number. "Taken" here means she told Saathi so and repeated it back; nobody saw her take it.
 */
import type { Dose, ProtectedItem } from '../store/types';
import { clockText, dateKey } from './time';

export interface FamilyBrief { elder: string; family: string; today: string }

export function familyBrief(p: ProtectedItem, doses: Dose[], now: number): FamilyBrief {
  const today = doses.filter((d) => d.date === dateKey(now)).sort((a, b) => a.scheduled - b.scheduled);
  const name = (d: Dose) => p.medicines.find((m) => m.id === d.medicineId)?.name ?? 'a medicine';
  const state = (d: Dose): string => {
    if (d.status === 'taken') return `confirmed taken${d.confirmedAt ? ` at ${clockText(d.confirmedAt)}` : ''}`;
    if (d.status === 'missed') return 'missed';
    if (d.status === 'unsure') return 'she was not sure whether she took it';
    if (d.status === 'unclear') return 'her answer was unclear, so it is not confirmed';
    return d.scheduled > now ? 'not due yet' : 'not confirmed yet';
  };
  const taken = today.filter((d) => d.status === 'taken').length;
  const text = today.length
    ? `${today.length} doses are scheduled today and ${taken} ${taken === 1 ? 'is' : 'are'} confirmed taken. ${today.map((d) => `${name(d)}, due ${clockText(d.scheduled)}: ${state(d)}`).join('. ')}.`
    : 'No doses are scheduled today.';
  return { elder: p.elder.addressAs || p.elder.name, family: p.contacts.family.name, today: text };
}

/** What the app sends: the record, and the voice she chose, which phone calls also use. */
export interface FamilyBriefPost extends FamilyBrief { voice?: 'female' | 'male' }

/** Sends the record when it has changed, or every five minutes so the server knows it is fresh. A change of voice alone counts as a change. */
export class FamilyBriefSender {
  private last = '';
  private at = 0;
  constructor(private post: (b: FamilyBriefPost) => void, private everyMs = 5 * 60_000) {}
  offer(b: FamilyBriefPost, now: number): boolean {
    const key = JSON.stringify(b);
    if (key === this.last && now - this.at < this.everyMs) return false;
    this.last = key;
    this.at = now;
    this.post(b);
    return true;
  }
}
