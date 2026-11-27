import { checkCombination } from './guardrails';
import { findPhrase, numberValue, tokens } from './normalize';
import { reminderTime } from './scheduler';
import { hhmm, minutesOf } from './time';
import type { Anchor, Approval, GuardrailCheck, ProtectedItem, Reminder } from '../store/types';

export const ANCHOR_LABEL: Record<Anchor, string> = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', bath: 'bath' };

export interface ShiftPlan {
  moves: Array<{ reminder: Reminder; medicine: string; from: string; checks: GuardrailCheck[] }>;
  approvals: Array<Omit<Approval, 'id' | 'ts' | 'status'> & { checks: GuardrailCheck[] }>;
  blocked: Array<{ medicine: string; checks: GuardrailCheck[] }>;
}

const flexCheck = (diff: number, flex: number): GuardrailCheck =>
  ({ rule: `Inside the ±${flex} min flex window`, passed: diff <= flex, detail: `${diff} min from the prescribed time` });

/**
 * A routine time moved. Inside a medicine's flex window the reminder follows it;
 * outside, the old time stays and the family is asked.
 */
export function planRoutineShift(p: ProtectedItem, anchor: Anchor, time: string, reminders: Reminder[], date?: string): ShiftPlan {
  const plan: ShiftPlan = { moves: [], approvals: [], blocked: [] };
  const timed = p.medicines.flatMap((m) => m.schedule.map((s) => ({
    name: m.name, id: m.id, slot: s.time, time: s.anchor === anchor ? time : reminderTime(m.id, s.time, date ?? '', reminders),
  })));
  for (const m of p.medicines) {
    for (const s of m.schedule.filter((x) => x.anchor === anchor)) {
      const from = reminderTime(m.id, s.time, date ?? '', reminders);
      if (from === time) continue;
      const flex = flexCheck(Math.abs(minutesOf(time) - minutesOf(s.time)), m.flexMin);
      if (!flex.passed) {
        plan.approvals.push({
          medicineId: m.id, slot: s.time, to: time, date, checks: [flex],
          reason: `${ANCHOR_LABEL[anchor]} is now at ${time}, outside the ±${m.flexMin} min window around ${s.time}`,
        });
        continue;
      }
      const combo = checkCombination({ name: m.name, time }, timed.filter((o) => o.id !== m.id), p.combinations);
      if (!combo.passed) plan.blocked.push({ medicine: m.name, checks: [flex, combo] });
      else plan.moves.push({ reminder: { medicineId: m.id, slot: s.time, time, date }, medicine: m.name, from, checks: [flex, combo] });
    }
  }
  return plan;
}

/** Replace any earlier shift of the same dose and scope. */
export const withReminder = (all: Reminder[], r: Reminder): Reminder[] =>
  [...all.filter((x) => !(x.medicineId === r.medicineId && x.slot === r.slot && x.date === r.date)), r];

/** "maine nashta 10 baje kiya", "nashta kar liya" -> a routine time. */
export function parseRoutine(text: string, now: number): { anchor: Anchor; time: string } | null {
  const words = tokens(text);
  const norm = words.join(' ');
  if (findPhrase(norm, ['goli', 'dawai', 'dawa', 'capsule', 'tablet'])) return null;
  const anchor: Anchor | null = findPhrase(norm, ['nashta', 'nashte', 'breakfast']) ? 'breakfast'
    : findPhrase(norm, ['naha', 'nahaya', 'nahayi', 'nahaane', 'bath']) ? 'bath'
      : findPhrase(norm, ['khaana', 'khana', 'khaane', 'dinner', 'lunch']) ? (findPhrase(norm, ['dopahar', 'lunch']) ? 'lunch' : 'dinner') : null;
  if (!anchor || !findPhrase(norm, ['baje', 'kiya', 'kar liya', 'karti', 'karta', 'karungi', 'karunga', 'khaya', 'kha liya', 'ho gaya', 'li', 'liya', 'at'])) return null;
  const at = words.findIndex((w) => w === 'baje');
  const spoken = at > 0 ? numberValue(words[at - 1]) : words.map(numberValue).find((n) => n !== null) ?? null;
  if (spoken === null || spoken === undefined) return { anchor, time: hhmm(now) };
  if (spoken < 1 || spoken > 23) return null;
  const half = findPhrase(norm, ['saadhe', 'sadhe']) ? 30 : 0;
  const pm = spoken < 12 && (anchor === 'dinner' || (anchor === 'lunch' && spoken < 6));
  return { anchor, time: `${String(pm ? spoken + 12 : spoken).padStart(2, '0')}:${String(half).padStart(2, '0')}` };
}
