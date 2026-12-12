import { checkCombination } from './guardrails';
import { findPhrase, isKannadaHalfHour, numberValue, tokens } from './normalize';
import { reminderTime } from './scheduler';
import { hhmm, minutesOf } from './time';
import type { Anchor, Approval, GuardrailCheck, ProtectedItem, Reminder } from '../store/types';

export const ANCHOR_LABEL: Record<Anchor, string> = {
  breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', bath: 'bath', wake: 'waking up', prayer: 'prayer', sleep: 'bedtime',
};
export const ANCHORS = Object.keys(ANCHOR_LABEL) as Anchor[];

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

/**
 * "maine nashta 10 baje kiya", "my prayer time is 7am", "nashta kar liya" -> a routine time.
 * `spoken` is true when she said the time herself (otherwise it is the time now).
 */
export function parseRoutine(text: string, now: number): { anchor: Anchor; time: string; spoken: boolean } | null {
  const words = tokens(text);
  const norm = words.join(' ');
  // "7am", "7:30 pm", "7 a.m." in English
  const clock = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])/i.exec(text);
  if (findPhrase(norm, ['goli', 'dawai', 'dawa', 'capsule', 'tablet', 'ಮಾತ್ರೆ', 'ಗೋಲಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'ಔಷಧಿ'])) return null;
  const anchor: Anchor | null = findPhrase(norm, ['nashta', 'nashte', 'breakfast', 'ತಿಂಡಿ', 'ನಾಷ್ಟಾ', 'ಉಪಹಾರ', 'tindi']) ? 'breakfast'
    : findPhrase(norm, ['naha', 'nahaya', 'nahayi', 'nahaane', 'bath', 'ಸ್ನಾನ', 'snaana', 'snana']) ? 'bath'
      : findPhrase(norm, ['khaana', 'khana', 'khaane', 'dinner', 'lunch', 'ಊಟ', 'oota', 'ಅಡುಗೆ']) ? (findPhrase(norm, ['dopahar', 'lunch', 'ಮಧ್ಯಾಹ್ನ', 'madhyahna']) ? 'lunch' : 'dinner')
        : findPhrase(norm, ['uthi', 'uthti', 'utha', 'uthta', 'uth gayi', 'uth gaya', 'jaagi', 'woke up', 'ಎದ್ದೆ', 'ಏಳುತ್ತೇನೆ', 'ಎಚ್ಚರ', 'edde', 'eluttene']) ? 'wake'
          : findPhrase(norm, ['pooja', 'puja', 'namaz', 'prarthana', 'prayer', 'pray', 'prayers', 'ಪೂಜೆ', 'ಪ್ರಾರ್ಥನೆ', 'ನಮಾಜ್', 'pooje', 'puje']) ? 'prayer'
            : findPhrase(norm, ['soti', 'sota', 'so gayi', 'so gaya', 'sone', 'sleep', 'ಮಲಗಿದೆ', 'ಮಲಗುತ್ತೇನೆ', 'ಮಲಗೋದು', 'ನಿದ್ದೆ', 'malaguttene', 'malagide']) ? 'sleep' : null;
  const hasAction = findPhrase(norm, [
    'baje', 'kiya', 'kar liya', 'kar li', 'karti', 'karta', 'karungi', 'karunga', 'khaya', 'kha liya', 'ho gaya', 'li', 'liya', 'at', 'uthi', 'uth gayi', 'uth gaya', 'jaagi', 'woke up',
    'ಗಂಟೆ', 'ಗಂಟೆಗೆ', 'ಮಾಡಿದೆ', 'ಮಾಡುತ್ತೇನೆ', 'ತಿಂದೆ', 'ತಿನ್ನುತ್ತೇನೆ', 'ಆಯ್ತು', 'ಆಗಿದೆ', 'ಎದ್ದೆ', 'ಏಳುತ್ತೇನೆ', 'ಮಲಗುತ್ತೇನೆ', 'ಮಲಗಿದೆ', 'gante', 'gantege', 'madide', 'tinde',
  ]) || words.some(isKannadaHalfHour) || !!clock || findPhrase(norm, ['time', 'samay', 'waqt']);
  if (!anchor || !hasAction) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (clock) {
    const h = Number(clock[1]);
    const m = Number(clock[2] ?? 0);
    if (h < 1 || h > 12 || m > 59) return null;
    const isPm = /^p/i.test(clock[3]);
    return { anchor, time: `${pad((h % 12) + (isPm ? 12 : 0))}:${pad(m)}`, spoken: true };
  }
  const at = words.findIndex((w) => ['baje', 'ಗಂಟೆ', 'ಗಂಟೆಗೆ', 'gante', 'gantege'].includes(w));
  const spoken = at > 0 ? numberValue(words[at - 1]) : words.map(numberValue).find((n) => n !== null) ?? null;
  if (spoken === null || spoken === undefined) {
    // "What time is prayer?" names no time and reports nothing: not a routine.
    const onlyTimeWord = findPhrase(norm, ['time', 'samay', 'waqt']) && !findPhrase(norm, [
      'kiya', 'kar liya', 'kar li', 'khaya', 'kha liya', 'ho gaya', 'uthi', 'uth gayi', 'uth gaya', 'jaagi', 'woke up', 'ಮಾಡಿದೆ', 'ತಿಂದೆ', 'ಆಯ್ತು', 'ಎದ್ದೆ', 'ಮಲಗಿದೆ',
    ]);
    return onlyTimeWord ? null : { anchor, time: hhmm(now), spoken: false };
  }
  if (spoken < 1 || spoken > 23) return null;
  const half = findPhrase(norm, ['saadhe', 'sadhe', 'ವರೆ', 'ಅರ್ಧ']) || words.some(isKannadaHalfHour) ? 30 : 0;
  const pm = spoken < 12 && (anchor === 'dinner' || (anchor === 'lunch' && spoken < 6) || (anchor === 'sleep' && spoken >= 6));
  return { anchor, time: `${pad(pm ? spoken + 12 : spoken)}:${pad(half)}`, spoken: true };
}
