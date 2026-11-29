import { isKannadaHalfHour, numberValue, tokens } from './normalize';
import type { Anchor, Belief, Elder, Medicine } from '../store/types';

export interface Question { key: string; text: string }

const ROUTINE_QUESTION: Record<Anchor, string> = {
  breakfast: 'Aap subah kitne baje nashta karti hain?', dinner: 'Raat ka khaana kitne baje khati hain?',
  lunch: 'Dopahar ka khaana kitne baje khati hain?', bath: 'Aap kitne baje nahati hain?',
  wake: 'Aap subah kitne baje uthti hain?', prayer: 'Aap pooja kitne baje karti hain?', sleep: 'Raat ko kitne baje soti hain?',
};
const ROUTINE_QUESTION_KN: Record<Anchor, string> = {
  breakfast: 'ನೀವು ಬೆಳಿಗ್ಗೆ ಎಷ್ಟು ಗಂಟೆಗೆ ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ?', dinner: 'ರಾತ್ರಿ ಊಟ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಾಡುತ್ತೀರಿ?',
  lunch: 'ಮಧ್ಯಾಹ್ನ ಊಟ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಾಡುತ್ತೀರಿ?', bath: 'ನೀವು ಎಷ್ಟು ಗಂಟೆಗೆ ಸ್ನಾನ ಮಾಡುತ್ತೀರಿ?',
  wake: 'ನೀವು ಬೆಳಿಗ್ಗೆ ಎಷ್ಟು ಗಂಟೆಗೆ ಏಳುತ್ತೀರಿ?', prayer: 'ನೀವು ಎಷ್ಟು ಗಂಟೆಗೆ ಪೂಜೆ ಮಾಡುತ್ತೀರಿ?', sleep: 'ರಾತ್ರಿ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಲಗುತ್ತೀರಿ?',
};
/** Asked of everyone, whether or not a medicine is linked to them. */
const DAILY_ROUTINE: Anchor[] = ['wake', 'prayer', 'sleep'];
const purposeLabel = (m: Medicine) => (m.purpose === 'heart' ? 'Dil' : m.name);
const purposeLabelKn = (m: Medicine) => (m.purpose === 'heart' ? 'ಹೃದಯದ' : m.purpose === 'sugar' ? 'ಶುಗರ್' : m.purpose === 'bp' ? 'ಬಿಪಿ' : m.name);

/** During the first week Saathi asks one short question after a dose call. */
export function questionBank(medicines: Medicine[], lang: Elder['language'] = 'hi-IN'): Question[] {
  const kn = lang === 'kn-IN';
  // Routines a medicine depends on come first, then the rest of her day.
  const anchors = new Set<Anchor>([...medicines.flatMap((m) => m.schedule.map((s) => s.anchor)), ...DAILY_ROUTINE]);
  const names = medicines.filter((m) => m.purpose !== 'other').map((m) => ({
    key: `name.${m.id}`,
    text: kn
      ? `${purposeLabelKn(m)} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'}ಯನ್ನು ನೀವು ಏನೆಂದು ಕರೆಯುತ್ತೀರಿ?`
      : `${purposeLabel(m)} wali ${m.unit} ko aap kya kehti hain?`,
  }));
  const times = [...anchors].map((a) => ({ key: `routine.${a}`, text: (kn ? ROUTINE_QUESTION_KN : ROUTINE_QUESTION)[a] }));
  // Alternate: a routine question, then a name question.
  return Array.from({ length: Math.max(times.length, names.length) }, (_, i) => [times[i], names[i]]).flat().filter(Boolean) as Question[];
}

/** "dus baje", "saadhe aath", "9", "ಒಂಬತ್ತೂವರೆ" -> "10:00", "08:30", "09:00", "09:30" */
export function parseTimeAnswer(text: string, anchor: Anchor): string | null {
  const words = tokens(text);
  let hour = words.map(numberValue).find((n) => n !== null && n >= 1 && n <= 23) ?? null;
  if (hour === null) return null;
  if (hour < 12 && (anchor === 'dinner' || (anchor === 'lunch' && hour < 6) || (anchor === 'sleep' && hour >= 6))) hour += 12;
  const hasHalf = words.some((w) => ['saadhe', 'sadhe', '30', 'ವರೆ', 'ಅರ್ಧ', 'ardha', 'ಮೂವತ್ತು', 'muvattu'].includes(w) || isKannadaHalfHour(w));
  const minutes = hasHalf ? '30' : '00';
  return `${String(hour).padStart(2, '0')}:${minutes}`;
}

/** Days until a belief is checked again, by how often she has already confirmed it. */
export const RECHECK_DAYS = [1, 3, 7, 14, 30];
export const recheckDays = (checks: number) => RECHECK_DAYS[Math.min(checks, RECHECK_DAYS.length - 1)];

/** "21:00" -> "9 baje", "08:30" -> "saadhe 8 baje" */
export function spokenTime(time: string, lang: Elder['language'] = 'hi-IN'): string {
  const [h, m] = time.split(':').map(Number);
  const hour = h % 12 || 12;
  if (lang === 'kn-IN') {
    return m ? `${hour} ಗಂಟೆ ${m} ನಿಮಿಷಕ್ಕೆ` : `${hour} ಗಂಟೆಗೆ`;
  }
  return m === 30 ? `saadhe ${hour} baje` : m ? `${hour} baj kar ${m} minute par` : `${hour} baje`;
}

const ROUTINE_CHECK: Record<Anchor, (t: string) => string> = {
  breakfast: (t) => `Aap nashta ${t} karti hain, sahi?`, lunch: (t) => `Aap dopahar ka khaana ${t} khati hain, sahi?`,
  dinner: (t) => `Aap raat ka khaana ${t} khati hain, sahi?`, bath: (t) => `Aap ${t} nahati hain, sahi?`,
  wake: (t) => `Aap subah ${t} uthti hain, sahi?`, prayer: (t) => `Aap pooja ${t} karti hain, sahi?`, sleep: (t) => `Aap raat ko ${t} soti hain, sahi?`,
};
const ROUTINE_CHECK_KN: Record<Anchor, (t: string) => string> = {
  breakfast: (t) => `ನೀವು ಬೆಳಿಗ್ಗೆ ${t} ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ, ಸರಿನಾ?`, lunch: (t) => `ನೀವು ಮಧ್ಯಾಹ್ನ ${t} ಊಟ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`,
  dinner: (t) => `ನೀವು ರಾತ್ರಿ ${t} ಊಟ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`, bath: (t) => `ನೀವು ${t} ಸ್ನಾನ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`,
  wake: (t) => `ನೀವು ಬೆಳಿಗ್ಗೆ ${t} ಏಳುತ್ತೀರಿ, ಸರಿನಾ?`, prayer: (t) => `ನೀವು ${t} ಪೂಜೆ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`, sleep: (t) => `ನೀವು ರಾತ್ರಿ ${t} ಮಲಗುತ್ತೀರಿ, ಸರಿನಾ?`,
};

/** A yes/no question that re-checks something Saathi believes. */
export function checkQuestion(b: Belief, medicines: Medicine[], lang: Elder['language'] = 'hi-IN'): string | null {
  const kn = lang === 'kn-IN';
  const [kind, id] = b.key.split('.');
  if (kind === 'routine') return (kn ? ROUTINE_CHECK_KN : ROUTINE_CHECK)[id as Anchor]?.(spokenTime(b.value, lang)) ?? null;
  const m = medicines.find((x) => x.id === id);
  if (kind !== 'name' || !m) return null;
  return kn
    ? `${purposeLabelKn(m)} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'}ಯನ್ನು ನೀವು ${b.value} ಎಂದು ಕರೆಯುತ್ತೀರಿ, ಸರಿನಾ?`
    : `${purposeLabel(m)} wali ${m.unit} ko aap ${b.value} kehti hain, sahi?`;
}
