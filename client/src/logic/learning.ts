import { numberValue, tokens } from './normalize';
import type { Anchor, Medicine } from '../store/types';

export interface Question { key: string; text: string }

/** During the first week Saathi asks one short question after a dose call. */
export function questionBank(medicines: Medicine[]): Question[] {
  const anchors = new Set(medicines.flatMap((m) => m.schedule.map((s) => s.anchor)));
  const routine: Partial<Record<Anchor, string>> = {
    breakfast: 'Aap subah kitne baje nashta karti hain?', dinner: 'Raat ka khaana kitne baje khati hain?',
    lunch: 'Dopahar ka khaana kitne baje khati hain?', bath: 'Aap kitne baje nahati hain?',
  };
  const names = medicines.filter((m) => m.purpose !== 'other').map((m) => ({
    key: `name.${m.id}`, text: `${m.purpose === 'heart' ? 'Dil' : m.name} wali ${m.unit} ko aap kya kehti hain?`,
  }));
  const times = [...anchors].filter((a) => routine[a]).map((a) => ({ key: `routine.${a}`, text: routine[a]! }));
  // Alternate: a routine question, then a name question.
  return Array.from({ length: Math.max(times.length, names.length) }, (_, i) => [times[i], names[i]]).flat().filter(Boolean) as Question[];
}

/** "dus baje", "saadhe aath", "9" -> "10:00", "08:30", "09:00" */
export function parseTimeAnswer(text: string, anchor: Anchor): string | null {
  const words = tokens(text);
  let hour = words.map(numberValue).find((n) => n !== null && n >= 1 && n <= 23) ?? null;
  if (hour === null) return null;
  if (hour < 12 && (anchor === 'dinner' || (anchor === 'lunch' && hour < 6))) hour += 12;
  const minutes = words.includes('saadhe') || words.includes('sadhe') || words.includes('30') ? '30' : '00';
  return `${String(hour).padStart(2, '0')}:${minutes}`;
}
