/**
 * What Saathi may decide about a dose on its own, and what it must hand to the family.
 * Pure functions over the family's records. No model is involved: dose decisions must be
 * predictable and auditable, so the only inputs are the prescription data the family entered.
 */
import { MINUTE } from './time';
import { isAskingAllowedFoods } from './healthMemory';
import { normalize } from './normalize';
import type { Dose, GuardrailCheck, Medicine } from '../store/types';

export const FOLLOW_UP_MIN = 10;

/**
 * When she cannot remember whether she took a dose: never take a second one on a guess.
 * The one medicine instruction Saathi gives itself (see `isHoldDose` in guardrails).
 */
export function holdDoseLine(language: string): string {
  if (language === 'kn-IN') return 'ಈಗ ಇನ್ನೊಂದು ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ, ಎರಡು ಬಾರಿ ತೆಗೆದುಕೊಂಡರೆ ಅಪಾಯ ಆಗಬಹುದು.';
  if (language === 'en-IN') return 'Please do not take another one now, because taking it twice can be dangerous.';
  return 'अभी दूसरी गोली मत लीजिए, दो बार लेना खतरनाक हो सकता है।';
}
/** "I'll take it" check-ins after the first reminder; then the dose is logged as missed. */
export const MAX_FOLLOW_UPS = 2;

/** Anything not marked low-risk by the family counts as high-risk. */
export const isHighRisk = (m: Pick<Medicine, 'extraDoseRisk'>) => m.extraDoseRisk !== 'low';

/** The latest time the dose may still be taken without asking: the prescribed time plus the doctor's window. */
export const deadline = (m: Pick<Medicine, 'flexMin'>, d: Pick<Dose, 'scheduled'>) => d.scheduled + m.flexMin * MINUTE;

/** May Saathi tell her to take this dose now, or must the family decide? */
export function canRemindNow(m: Medicine, d: Pick<Dose, 'scheduled' | 'status'>, now: number): { ok: boolean; checks: GuardrailCheck[] } {
  const late = Math.round((now - d.scheduled) / MINUTE);
  const checks: GuardrailCheck[] = [
    { rule: 'Not already taken or unsure', passed: d.status !== 'taken' && d.status !== 'unsure', detail: `Dose is ${d.status}` },
    { rule: `Inside the doctor's ±${m.flexMin} min window`, passed: now <= deadline(m, d), detail: late > 0 ? `${late} min after the prescribed time` : 'On time' },
  ];
  return { ok: checks.every((c) => c.passed), checks };
}

/**
 * She doesn't remember whether she took it. Checking the pill box is only allowed for
 * low-risk medicines: for anything else a wrong guess could mean a double dose.
 */
export function unsurePlan(m: Medicine): { boxCheck: boolean; check: GuardrailCheck } {
  const high = isHighRisk(m);
  return {
    boxCheck: !high,
    check: {
      rule: 'Extra-dose risk', passed: !high,
      detail: high ? `${m.name}: an extra dose is ${m.extraDoseRisk === 'high' ? 'high-risk' : 'of unknown risk'}, so only the family decides` : `${m.name}: low risk, the pill box may be checked`,
    },
  };
}

/**
 * Questions Saathi must never answer itself: doses, other medicines, side effects,
 * food with medicines, stopping or changing anything. They go to the family.
 */
const MEDICAL_QUESTION = [
  /\bkya (main|mein|hum)\b.*\b(le|kha|pi|pee|chhod|band kar) (sakti|sakta|sakte|lun|loon|khaun|piyun)\b/,
  /\b(can i|should i|may i|is it safe|is it ok|is it okay|is it fine)\b/,
  /\b(side effect|side effects|reaction|overdose|dosage|dose)\b/,
  /\bkitni (goli|goliyan|dawai|tablet|tablets|capsule)\b/,
  /\b(do|2|teen|3|ek aur|extra|double|zyada|aur ek) (goli|goliyan|tablet|tablets|dawai|capsule)\b/,
  /\b(paracetamol|crocin|dolo|disprin|aspirin|ibuprofen|combiflam|antacid|digene|eno|painkiller|insulin|antibiotic)\b/,
  /\b(dard|neend|bukhar|khansi|zukam) (ki|ke liye) (goli|dawai|dawa)\b/,
  /\b(band kar|chhod|skip|badal)\w*\b.*\b(goli|dawai|dawa|tablet|capsule|medicine)\b/,
  /\b(goli|dawai|dawa|tablet|capsule|medicine)\b.*\b(band kar|chhod|skip|badal)\w*\b/,
  /\b(khali pet|khaali pet|khaane se pehle|empty stomach|with food|before food|after food)\b/,
  // Asking what a reading means: only the family answers.
  /\bkya\b.*\b(bp|sugar|pressure|reading)\b.*\b(normal|theek|thik|sahi|high|low|zyada|kam)\b/,
  /\b(bp|sugar|pressure|reading)\b.*\b(normal|theek|thik|sahi|high|low|zyada|kam) (hai|he) (kya|na)\b/,
  /\bis (my|this|the) (bp|sugar|blood pressure|pressure|reading)\b.*\b(normal|ok|okay|fine|high|low)\b/,
  // Kannada medical questions (script + mixed English)
  /(?:ತೆಗೆದುಕೊಳ್ಳಬಹುದಾ|ತೆಗೆದುಕೊಳ್ಳಬಹುದೇ|ತಗೋಬಹುದಾ|ತಗೊಳ್ಳಬಹುದಾ|ತಿನ್ನಬಹುದಾ|ತಿನ್ನಬಹುದೇ|ಕುಡಿಯಬಹುದಾ|ಕುಡಿಯಬಹುದೇ|ನಿಲ್ಲಿಸಬಹುದಾ|ಬಿಡಬಹುದಾ|ಬದಲಾಯಿಸಬಹುದಾ)/,
  /(?:ಅಡ್ಡಪರಿಣಾಮ|ಸೈಡ್ ಎಫೆಕ್ಟ್|ರಿಯಾಕ್ಷನ್|ಓವರ್ಡೋಸ್|ಪ್ರಮಾಣ)/,
  /(?:ಎಷ್ಟು)\s+(?:ಮಾತ್ರೆ|ಮಾತ್ರೆಗಳು|ಗೋಲಿ|ಕ್ಯಾಪ್ಸೂಲ್|ಔಷಧಿ)/,
  /(?:ಎರಡು|ಮೂರು|2|3|ಇನ್ನೊಂದು|ಮತ್ತೊಂದು|ಹೆಚ್ಚು|ಜಾಸ್ತಿ|ಡಬಲ್)\s+(?:ಮಾತ್ರೆ|ಮಾತ್ರೆಗಳು|ಗೋಲಿ|ಕ್ಯಾಪ್ಸೂಲ್|ಔಷಧಿ)/,
  /(?:ಪ್ಯಾರಾಸಿಟಮಾಲ್|ಪ್ಯಾರಸಿಟಮಾಲ್|ಕ್ರೋಸಿನ್|ಡೋಲೋ|ಡಿಸ್ಪ್ರಿನ್|ಆಸ್ಪಿರಿನ್|ಇಬುಪ್ರೋಫೆನ್|ಐಬುಪ್ರೋಫೆನ್|ಕಾಂಬಿಫ್ಲಾಮ್|ಆಂಟಾಸಿಡ್|ಡೈಜೀನ್|ಈನೋ|ಇನ್ಸುಲಿನ್|ಆಂಟಿಬಯೋಟಿಕ್|ನೋವಿನ ಮಾತ್ರೆ)/,
  /(?:ನೋವು|ನೋವಿಗೆ|ಜ್ವರ|ಜ್ವರಕ್ಕೆ|ಕೆಮ್ಮು|ನೆಗಡಿ|ತಲೆನೋವು|ನಿದ್ದೆ)\s+(?:ಮಾತ್ರೆ|ಔಷಧಿ|ಗೋಲಿ)/,
  /(?:ಮಾತ್ರೆ|ಮಾತ್ರೆಯನ್ನು|ಔಷಧಿ|ಕ್ಯಾಪ್ಸೂಲ್|ಗೋಲಿ).*(?:ನಿಲ್ಲಿಸ|ಬಿಡ|ಬದಲಾಯಿಸ|ಸ್ಕಿಪ್)/,
  /(?:ಖಾಲಿ ಹೊಟ್ಟೆ|ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ|ಊಟಕ್ಕೆ ಮುಂಚೆ|ಊಟದ ಮುಂಚೆ|ಊಟದ ನಂತರ|ತಿಂಡಿ ಮುಂಚೆ|ತಿಂಡಿ ನಂತರ)/,
  /(?:ಬಿಪಿ|ಶುಗರ್|ಪ್ರೆಶರ್|ರೀಡಿಂಗ್|bp|sugar|pressure).*(?:ನಾರ್ಮಲ್|ಸರಿ|ಹೆಚ್ಚು|ಜಾಸ್ತಿ|ಕಡಿಮೆ|ಹೈ|ಲೋ).*(?:ಇದೆಯಾ|ಇದೆಯೇ|ಆಗಿದೆಯಾ|ಏನು)/,
];
/**
 * Talk of taking a dose twice or taking one more. "Bhool gayi, dobara le loon?" must never be
 * answered by the "forgot" rule with "take it now", so it counts as a question for the family.
 */
const EXTRA_DOSE = [
  // "phir se le aana" (bring again) is not about a dose.
  /\b(dobara|dobaara|dubara|phir se|fir se|do baar|do bar|2 baar|dusri baar|doosri baar|teen baar|3 baar) (?:\S+ )?(le|li|liya|lu|lun|loon|lelu|lena|kha|khali|khau|khaun)\b(?! (aa|aao|aana|aaiye|aaye|jao|jana|jaana)\b)/,
  /\bdono (goli|goliyan|tablet|tablets|capsule|dawai) (?:\S+ )?(le|li|liya|kha|khali)\b/,
  /\b(ek aur|aur ek) (?:\S+ )?(le|li|liya|kha|khali)\b/,
  /\b(take|took|taken|taking) (another|one more|a second) one\b/,
  /\b(double|dugni|dugna) (dose|goli|goliyan|dawai|tablet|tablets|capsule)\b/,
  /\b(ek aur|aur ek|extra) (goli|tablet|capsule|dose)\b/,
  /\b(take|took|taken|taking) (?:(?:it|that|this|them|one|my \S+|the \S+) )?(again|twice|two times|a second time)\b/,
  /\b(another|second|extra) (tablet|pill|capsule|dose)\b/,
  /(?:ಎರಡು ಬಾರಿ|ಎರಡು ಸಲ|ಮತ್ತೊಮ್ಮೆ|ಮತ್ತೆ) (?:ತೆಗೆದುಕೊ|ತಗೊ|ತಗೋ)/,
  /(?:ಇನ್ನೊಂದು|ಮತ್ತೊಂದು|ಡಬಲ್) (?:ಮಾತ್ರೆ|ಗೋಲಿ|ಕ್ಯಾಪ್ಸೂಲ್|ಡೋಸ್)/,
];
export function mentionsExtraDose(text: string): boolean {
  const norm = normalize(text);
  return EXTRA_DOSE.some((r) => r.test(norm));
}

export function isMedicalQuestion(text: string): boolean {
  if (isAskingAllowedFoods(text)) return false;
  if (mentionsExtraDose(text)) return true;
  const norm = normalize(text);
  const isQuestion = /[?？]$/.test(text.trim()) || /\b(kya|kab|kaise|kitni|kitna|kaun|can|should|may|is)\b/.test(norm)
    || /(?:ಏನು|ಯಾವ|ಯಾವಾಗ|ಹೇಗೆ|ಎಷ್ಟು|ಹೌದಾ|ಬಹುದಾ|ಬಹುದೇ|ಇದೆಯಾ|ಇದೆಯೇ|ಆಗಿದೆಯಾ)(?:\s|$)/.test(norm);
  // Speech often arrives without "?", so only a reported "doctor ne kaha ..." counts as a statement.
  const reported = /\bne (kaha|bola|bataya)\b/.test(norm) || /(?:ಡಾಕ್ಟರ್|ವೈದ್ಯರು)\s+(?:ಹೇಳಿದ್ದಾರೆ|ಹೇಳಿದರು|ತಿಳಿಸಿದ್ದಾರೆ)/.test(norm);
  if ((isQuestion || !reported) && /\b(le|kha|pi|pee) (sakti|sakta|sakte) (hoon|hain|hai)\b/.test(norm)) return true;
  if ((isQuestion || !reported) && /(?:ತೆಗೆದುಕೊಳ್ಳ|ತಗೋ|ತಿನ್ನ|ಕುಡಿ|ನಿಲ್ಲಿಸ)ಬಹುದ[ಾೇ]?/.test(norm)) return true;
  return MEDICAL_QUESTION.some((r) => r.test(norm));
}
