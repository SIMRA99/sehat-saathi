import { isKannadaHalfHour, numberValue, toDevanagari, tokens } from './normalize';
import type { Anchor, Belief, Elder, Medicine } from '../store/types';

export interface Question { key: string; text: string }

const ROUTINE_QUESTION: Record<Anchor, string> = {
  breakfast: 'आप सुबह कितने बजे नाश्ता करती हैं?', dinner: 'रात का खाना कितने बजे खाती हैं?',
  lunch: 'दोपहर का खाना कितने बजे खाती हैं?', bath: 'आप कितने बजे नहाती हैं?',
  wake: 'आप सुबह कितने बजे उठती हैं?', prayer: 'आप पूजा कितने बजे करती हैं?', sleep: 'रात को कितने बजे सोती हैं?',
};
const ROUTINE_QUESTION_EN: Record<Anchor, string> = {
  breakfast: 'What time do you have breakfast in the morning?', dinner: 'What time do you have dinner at night?',
  lunch: 'What time do you have lunch in the afternoon?', bath: 'What time do you usually take your bath?',
  wake: 'What time do you wake up in the morning?', prayer: 'What time do you pray?', sleep: 'What time do you go to sleep at night?',
};
const ROUTINE_QUESTION_KN: Record<Anchor, string> = {
  breakfast: 'ನೀವು ಬೆಳಿಗ್ಗೆ ಎಷ್ಟು ಗಂಟೆಗೆ ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ?', dinner: 'ರಾತ್ರಿ ಊಟ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಾಡುತ್ತೀರಿ?',
  lunch: 'ಮಧ್ಯಾಹ್ನ ಊಟ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಾಡುತ್ತೀರಿ?', bath: 'ನೀವು ಎಷ್ಟು ಗಂಟೆಗೆ ಸ್ನಾನ ಮಾಡುತ್ತೀರಿ?',
  wake: 'ನೀವು ಬೆಳಿಗ್ಗೆ ಎಷ್ಟು ಗಂಟೆಗೆ ಏಳುತ್ತೀರಿ?', prayer: 'ನೀವು ಎಷ್ಟು ಗಂಟೆಗೆ ಪೂಜೆ ಮಾಡುತ್ತೀರಿ?', sleep: 'ರಾತ್ರಿ ಎಷ್ಟು ಗಂಟೆಗೆ ಮಲಗುತ್ತೀರಿ?',
};
/** Asked of everyone, whether or not a medicine is linked to them. */
const DAILY_ROUTINE: Anchor[] = ['wake', 'prayer', 'sleep'];
const purposeLabelHi = (m: Medicine) => (m.purpose === 'heart' ? 'दिल' : m.purpose === 'sugar' ? 'शुगर' : m.purpose === 'bp' ? 'बीपी' : toDevanagari(m.name));
const purposeLabelEn = (m: Medicine) => (m.purpose === 'heart' ? 'Heart' : m.name);
const purposeLabelKn = (m: Medicine) => (m.purpose === 'heart' ? 'ಹೃದಯದ' : m.purpose === 'sugar' ? 'ಶುಗರ್' : m.purpose === 'bp' ? 'ಬಿಪಿ' : m.name);

/** During the first week Saathi asks one short question after a dose call. */
export function questionBank(medicines: Medicine[], lang: Elder['language'] = 'hi-IN'): Question[] {
  const kn = lang === 'kn-IN';
  const en = lang === 'en-IN';
  // Routines a medicine depends on come first, then the rest of her day.
  const anchors = new Set<Anchor>([...medicines.flatMap((m) => m.schedule.map((s) => s.anchor)), ...DAILY_ROUTINE]);
  const names = medicines.filter((m) => m.purpose !== 'other').map((m) => ({
    key: `name.${m.id}`,
    text: kn
      ? `${purposeLabelKn(m)} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'}ಯನ್ನು ನೀವು ಏನೆಂದು ಕರೆಯುತ್ತೀರಿ?`
      : en
        ? `What do you call your ${purposeLabelEn(m)} ${m.unit === 'capsule' ? 'capsule' : 'tablet'}?`
        : `${purposeLabelHi(m)} वाली ${m.unit === 'capsule' ? 'कैप्सूल' : 'गोली'} को आप क्या कहती हैं?`,
  }));
  const times = [...anchors].map((a) => ({ key: `routine.${a}`, text: (kn ? ROUTINE_QUESTION_KN : en ? ROUTINE_QUESTION_EN : ROUTINE_QUESTION)[a] }));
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

/** "21:00" -> "9 बजे", "08:30" -> "साढ़े 8 बजे" */
export function spokenTime(time: string, lang: Elder['language'] = 'hi-IN'): string {
  const [h, m] = time.split(':').map(Number);
  const hour = h % 12 || 12;
  if (lang === 'kn-IN') {
    return m ? `${hour} ಗಂಟೆ ${m} ನಿಮಿಷಕ್ಕೆ` : `${hour} ಗಂಟೆಗೆ`;
  }
  if (lang === 'en-IN') {
    return m ? `${hour}:${String(m).padStart(2, '0')}` : `${hour} o'clock`;
  }
  return m === 30 ? `साढ़े ${hour} बजे` : m ? `${hour} बज कर ${m} मिनट पर` : `${hour} बजे`;
}

const ROUTINE_CHECK: Record<Anchor, (t: string) => string> = {
  breakfast: (t) => `आप नाश्ता ${t} करती हैं, सही?`, lunch: (t) => `आप दोपहर का खाना ${t} खाती हैं, सही?`,
  dinner: (t) => `आप रात का खाना ${t} खाती हैं, सही?`, bath: (t) => `आप ${t} नहाती हैं, सही?`,
  wake: (t) => `आप सुबह ${t} उठती हैं, सही?`, prayer: (t) => `आप पूजा ${t} करती हैं, सही?`, sleep: (t) => `आप रात को ${t} सोती हैं, सही?`,
};
const ROUTINE_CHECK_EN: Record<Anchor, (t: string) => string> = {
  breakfast: (t) => `You have breakfast at ${t}, right?`, lunch: (t) => `You have lunch at ${t}, right?`,
  dinner: (t) => `You have dinner at ${t}, right?`, bath: (t) => `You take your bath at ${t}, right?`,
  wake: (t) => `You wake up at ${t}, right?`, prayer: (t) => `You pray at ${t}, right?`, sleep: (t) => `You go to sleep at ${t}, right?`,
};
const ROUTINE_CHECK_KN: Record<Anchor, (t: string) => string> = {
  breakfast: (t) => `ನೀವು ಬೆಳಿಗ್ಗೆ ${t} ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ, ಸರಿನಾ?`, lunch: (t) => `ನೀವು ಮಧ್ಯಾಹ್ನ ${t} ಊಟ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`,
  dinner: (t) => `ನೀವು ರಾತ್ರಿ ${t} ಊಟ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`, bath: (t) => `ನೀವು ${t} ಸ್ನಾನ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`,
  wake: (t) => `ನೀವು ಬೆಳಿಗ್ಗೆ ${t} ಏಳುತ್ತೀರಿ, ಸರಿನಾ?`, prayer: (t) => `ನೀವು ${t} ಪೂಜೆ ಮಾಡುತ್ತೀರಿ, ಸರಿನಾ?`, sleep: (t) => `ನೀವು ರಾತ್ರಿ ${t} ಮಲಗುತ್ತೀರಿ, ಸರಿನಾ?`,
};

/** A yes/no question that re-checks something Saathi believes. */
export function checkQuestion(b: Belief, medicines: Medicine[], lang: Elder['language'] = 'hi-IN'): string | null {
  const kn = lang === 'kn-IN';
  const en = lang === 'en-IN';
  const [kind, id] = b.key.split('.');
  if (kind === 'routine') return (kn ? ROUTINE_CHECK_KN : en ? ROUTINE_CHECK_EN : ROUTINE_CHECK)[id as Anchor]?.(spokenTime(b.value, lang)) ?? null;
  const m = medicines.find((x) => x.id === id);
  if (kind !== 'name' || !m) return null;
  return kn
    ? `${purposeLabelKn(m)} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'}ಯನ್ನು ನೀವು ${b.value} ಎಂದು ಕರೆಯುತ್ತೀರಿ, ಸರಿನಾ?`
    : en
      ? `You call your ${purposeLabelEn(m)} ${m.unit === 'capsule' ? 'capsule' : 'tablet'} "${b.value}", right?`
      : `${purposeLabelHi(m)} वाली ${m.unit === 'capsule' ? 'कैप्सूल' : 'गोली'} को आप ${toDevanagari(b.value)} कहती हैं, सही?`;
}
