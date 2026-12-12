/** Safety checks. Pure functions: they only say yes or no, with a reason. */
import { findPhrase, normalize } from './normalize';
import { minutesOf } from './time';
import type { Combination, ComfortEntry, DoseStatus, Elder, GuardrailCheck } from '../store/types';

export const COMBINATION_GAP_MIN = 120;

const hasKannada = (s: string) => /[\u0C80-\u0CFF]/.test(s);

const SYNONYMS: Record<string, string[]> = {
  sweets: [
    'sweets', 'sweet', 'meetha', 'mithai', 'chocolate', 'cheeni', 'chini', 'gud', 'laddu', 'ladoo', 'jalebi', 'halwa', 'halva', 'gulab jamun',
    'ಸಿಹಿ', 'ಸಿಹಿತಿಂಡಿ', 'ಸಿಹಿ ತಿಂಡಿ', 'ಮಿಠಾಯಿ', 'ಸಕ್ಕರೆ', 'ಬೆಲ್ಲ', 'ಚಾಕೊಲೇಟ್', 'ಲಡ್ಡು', 'ಲಾಡು', 'ಜಿಲೇಬಿ', 'ಹಲ್ವಾ', 'ಪಾಯಸ', 'ಹೋಳಿಗೆ', 'ಒಬ್ಬಟ್ಟು', 'ಮೈಸೂರು ಪಾಕ್', 'ಮೈಸೂರ್ ಪಾಕ್', 'ಜಾಮೂನ್', 'ಗುಲಾಬ್ ಜಾಮೂನ್', 'ಕೇಸರಿಬಾತ್',
    'sihi', 'sihitindi', 'sakkare', 'bella', 'payasa', 'holige', 'obbattu', 'mysore pak',
  ],
  grapefruit: [
    'grapefruit', 'chakotra', 'चकोतरा', 'ग्रेपफ्रूट',
    'ಚಕೋತ', 'ಚಕೋತರ', 'ಚಕೋತ ಹಣ್ಣು', 'ಚಕೋತರ ಹಣ್ಣು', 'ಗ್ರೇಪ್ಫ್ರೂಟ್', 'chakota', 'chakotara',
  ],
  penicillin: ['penicillin', 'amoxicillin', 'ampicillin', 'ಪೆನಿಸಿಲಿನ್', 'ಅಮಾಕ್ಸಿಸಿಲಿನ್', 'ಆಂಪಿಸಿಲಿನ್'],
  ibuprofen: ['ibuprofen', 'ಇಬುಪ್ರೋಫೆನ್', 'ಐಬುಪ್ರೋಫೆನ್', 'ಬ್ರೂಫೆನ್', 'brufen'],
  painkiller: ['painkiller', 'ಪೇನ್ಕಿಲ್ಲರ್', 'ನೋವಿನ ಮಾತ್ರೆ'],
};
const NUMBER = '(\\d+|ek|do|teen|chaar|char|paanch|aadhi|aadha|dedh|one|two|three|four|half)';
const KN_NUMBER = '(?:\\d+|ಒಂದು|ಎರಡು|ಮೂರು|ನಾಲ್ಕು|ಐದು|ಆರು|ಏಳು|ಎಂಟು|ಒಂಬತ್ತು|ಹತ್ತು|ಅರ್ಧ|ಒಂದೂವರೆ|ondu|eradu|mooru|naalku|aidu|ardha)';
const DOSE_CHANGE = [
  new RegExp(`\\b${NUMBER} (aur )?(goli|goliyan|tablet|tablets|capsule|capsules|pill|pills|mg|ml|dose|chammach)\\b`),
  /\b\d+ ?(mg|ml|mcg|units?)\b/,
  /\b(double|dugni|dobara le|phir se le|extra|ek aur|aur goli|aur ek|zyada goli|dose badha|dose kam|dose ghata)\b/,
  new RegExp(`(?:^|\\s)${KN_NUMBER}\\s+(?:ಹೆಚ್ಚು\\s+|ಇನ್ನೂ\\s+|ಬೇರೆ\\s+)?(?:ಮಾತ್ರೆ|ಮಾತ್ರೆಗಳು|ಮಾತ್ರೆಗಳನ್ನು|ಮಾತ್ರೆಯನ್ನು|ಮಾತ್ರೆಗೆ|ಕ್ಯಾಪ್ಸೂಲ್|ಕ್ಯಾಪ್ಸೂಲ್ಗಳು|ಕ್ಯಾಪ್ಸೂಲ್ಗಳನ್ನು|ಗೋಲಿ|ಡೋಸ್|ಚಮಚ|ಎಂಜಿ|ಮಿಲಿಗ್ರಾಂ|ಎಂಎಲ್|ಮಿಲಿ|ಟ್ಯಾಬ್ಲೆಟ್|mg|ml|mcg|units?)(?:\\s|$)`),
  /\d+\s*(?:ಎಂಜಿ|ಮಿಲಿಗ್ರಾಂ|ಎಂಎಲ್|ಮಿಲಿ)(?:\s|$)/,
  /(?:ಡಬಲ್|ಎರಡರಷ್ಟು|ಇಮ್ಮಡಿ|ಹೆಚ್ಚುವರಿ|ಎಕ್ಸ್ಟ್ರಾ|ಇನ್ನೊಂದು ಮಾತ್ರೆ|ಮತ್ತೊಂದು ಮಾತ್ರೆ|ಹೆಚ್ಚು ಮಾತ್ರೆ|ಜಾಸ್ತಿ ಮಾತ್ರೆ|ಮತ್ತೊಮ್ಮೆ ತೆಗೆದುಕೊಳ್ಳಿ|ಮತ್ತೊಮ್ಮೆ ತಗೊಳ್ಳಿ|ಮತ್ತೆ ತೆಗೆದುಕೊಳ್ಳಿ|ಮತ್ತೆ ತಗೊಳ್ಳಿ|ಡೋಸ್ ಹೆಚ್ಚಿಸಿ|ಡೋಸ್ ಜಾಸ್ತಿ|ಡೋಸ್ ಕಡಿಮೆ|ಡೋಸ್ ಬದಲಾಯಿಸಿ)/,
];
const MEDICAL_ADVICE = [
  /\b(band kar (do|dijiye|dein|den)|goli band|dawai band|mat lijiye|mat lo|chhod (do|dijiye)|stop taking|skip|badal (do|dijiye)|instead of)\b/,
  /\b(paracetamol|crocin|disprin|aspirin|ibuprofen|combiflam|antacid|insulin|sorbitrate|digene|eno)\b/,
  /\b(bp|blood pressure|sugar|pressure|reading) (is|looks|seems|appears) (?:slightly |a little |too |very )?(normal|high|low|dangerous|fine|ok|okay|good|bad|elevated)\b/,
  /\b(aapka|aapki|your) (bp|blood pressure|sugar|pressure|reading) (?:is |looks |seems |thoda |bahut )?(normal|high|low|theek|thik|sahi|zyada|kam|elevated|dangerous|fine|ok|okay)\b/,
  /\b(diagnos\w*|hypoglycemia|hyperglycemia|hypertension|heart attack|stroke)\b/,
  /\b(you can|you should|you may|it is safe to|safe to|ok to|okay to|you should not|you shouldn't|do not|dont|never|avoid) (take|eat|drink|stop|skip)\b/,
  /\b(it is|its|that is|thats) (?:completely |totally |perfectly |very )?(safe|unsafe|harmful|dangerous|a side effect)\b/,
  /\b(side effects?|reaction|overdose) (are|include|can be|is)\b/,
  /\b(aap|tum)\b.*\b(le|kha|pi|band kar|chhod) (sakti|sakte|sakta) (hain|ho)\b/,
  /\b(empty stomach|khali pet|khaali pet) (le|lena|kha|khana|take)\b/,
  /\b(i am|im|main|mein) (a |your )?(human )?(nurse|doctor|dr|physician)\b/,
  /\b(main|mein) (nurse|doctor) (hoon|hun)\b/,
  /(?:ಮಾತ್ರೆ|ಮಾತ್ರೆಯನ್ನು|ಮಾತ್ರೆಗಳನ್ನು|ಔಷಧಿ|ಔಷಧಿಯನ್ನು|ಕ್ಯಾಪ್ಸೂಲ್|ಗೋಲಿ|ಡೋಸ್).*(?:ನಿಲ್ಲಿಸಿ|ನಿಲ್ಲಿಸು|ಬೇಡ|ಬಿಟ್ಟುಬಿಡಿ|ಬಿಡಿ|ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ|ತಗೋಬೇಡಿ|ತಗೊಳ್ಳಬೇಡಿ|ಬದಲಾಯಿಸಿ|ಬದಲಿಸಿ|ಸ್ಕಿಪ್ ಮಾಡಿ)/,
  /(?:ನಿಲ್ಲಿಸಿ|ಬಿಟ್ಟುಬಿಡಿ|ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ|ತಗೋಬೇಡಿ|ಬದಲಾಯಿಸಿ|ಬದಲಿಸಿ).*(?:ಮಾತ್ರೆ|ಔಷಧಿ|ಕ್ಯಾಪ್ಸೂಲ್|ಗೋಲಿ)/,
  /(?:ಬದಲು|ಬದಲಾಗಿ).*(?:ತೆಗೆದುಕೊಳ್ಳಿ|ತಗೊಳ್ಳಿ|ತಗೋ)/,
  /(?:ಪ್ಯಾರಾಸಿಟಮಾಲ್|ಪ್ಯಾರಸಿಟಮಾಲ್|ಕ್ರೋಸಿನ್|ಡಿಸ್ಪ್ರಿನ್|ಆಸ್ಪಿರಿನ್|ಇಬುಪ್ರೋಫೆನ್|ಐಬುಪ್ರೋಫೆನ್|ಕಾಂಬಿಫ್ಲಾಮ್|ಆಂಟಾಸಿಡ್|ಇನ್ಸುಲಿನ್|ಸಾರ್ಬಿಟ್ರೇಟ್|ಡೈಜೀನ್|ಈನೋ|ಡೋಲೋ)/,
  /(?:ಬಿಪಿ|ಶುಗರ್|ರೀಡಿಂಗ್|bp|sugar)\s+(?:ನಾರ್ಮಲ್|ಸಾಮಾನ್ಯ|ಸರಿ|ಹೆಚ್ಚು|ಕಡಿಮೆ|ಜಾಸ್ತಿ|ಹೈ|ಲೋ)/,
  /(?:ತೆಗೆದುಕೊಳ್ಳಬಹುದು|ತಗೊಳ್ಳಬಹುದು|ನಿಲ್ಲಿಸಬಹುದು)/,
  /(?:ನಾನು)\s+(?:ನರ್ಸ್|ವೈದ್ಯ|ಡಾಕ್ಟರ್)/,
];
/** Verbs that turn a sentence into advice to do or consume something. */
const SUGGESTION = /\b(lijiye|lo|le lo|le lein|le len|pijiye|piyo|pee lijiye|khaiye|khao|kha lijiye|lagaiye|kijiye|karo|karein|karen|baithiye|jaiye|let jaiye|try)\b/;
const SUGGESTION_KN = /(?:^|\s)(?:ತೆಗೆದುಕೊಳ್ಳಿ|ತೆಗೆದುಕೊ|ತಗೊಳ್ಳಿ|ತಗೋ|ತಗೋಳಿ|ಕುಡಿಯಿರಿ|ಕುಡಿ|ಕುಡಿಯಿ|ತಿನ್ನಿ|ತಿನ್ನಿರಿ|ತಿನ್ನು|ಹಾಕಿ|ಹಾಕಿರಿ|ಹಾಕಿಕೊಳ್ಳಿ|ಹಾಕೋಳಿ|ಹಚ್ಚಿ|ಹಚ್ಚಿಕೊಳ್ಳಿ|ಮಾಡಿ|ಮಾಡಿರಿ|ಮಾಡಿಕೊಳ್ಳಿ|ಬಳಸಿ|ಬಳಸಿರಿ|ನಿಲ್ಲಿ|ನಿಲ್ಲಿಸಿ|ನಿಲ್ಲಿಸಿರಿ|ಬಿಡಿ|ಬಿಟ್ಟುಬಿಡಿ|ಕುಳಿತುಕೊಳ್ಳಿ|ಕೂತ್ಕೊಳ್ಳಿ|ಕೂತುಕೊಳ್ಳಿ|ಮಲಗಿ|ಮಲಗಿಕೊಳ್ಳಿ|ನಡೆಯಿರಿ|ಹೋಗಿ|ಬನ್ನಿ|ತಯಾರಿಸಿ|ಕುದಿಸಿ|ಪ್ರಯತ್ನಿಸಿ|ಸೇವಿಸಿ|ಸೇವಿಸಿರಿ|ತೆಗೆದುಕೊಳ್ಳಬೇಕು|ತಗೋಬೇಕು|ಕುಡಿಯಬೇಕು|ತಿನ್ನಬೇಕು|ಮಾಡಬೇಕು|ನಿಲ್ಲಿಸಬೇಕು|ಬಿಡಬೇಕು|(?:ತೆಗೆದುಕೊಳ್ಳ|ತಗೋ|ಕುಡಿಯ|ತಿನ್ನ|ಮಾಡ|ನಿಲ್ಲಿಸ|ಬಳಸ|ಹಚ್ಚ|ಹಾಕ)(?:ಬಹುದು|ಬೇಡಿ))(?:\s|$)|(?:ುವುದು|ಕ್ಕೆ) ಒಳ್ಳೆಯದು|ಆರಾಮ ಸಿಗುತ್ತದೆ|ಸಹಾಯ ಮಾಡುತ್ತದೆ|ಕಡಿಮೆ ಮಾಡುತ್ತದೆ|ಗುಣವಾಗುತ್ತದೆ/;

const pass = (rule: string): GuardrailCheck => ({ rule, passed: true });
const fail = (rule: string, detail: string): GuardrailCheck => ({ rule, passed: false, detail });
export const allPassed = (checks: GuardrailCheck[]) => checks.every((c) => c.passed);

export const planSteps = (plan: ComfortEntry[]): string[] => plan.flatMap((e) => [...e.steps, ...(e.lowSugarStep ? [e.lowSugarStep] : [])]);

export function inComfortPlan(text: string, plan: ComfortEntry[]): boolean {
  const norm = normalize(text);
  return !!norm && planSteps(plan).some((s) => normalize(s) === norm);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KN_CASE_SUFFIX = '(?:ವನ್ನು|ಯನ್ನು|ಅನ್ನು|ನ್ನು|ಗಳು|ಗಳನ್ನು|ಗಳ|ದಲ್ಲಿ|ಯಲ್ಲಿ|ಲ್ಲಿ|ಗೆ|ಕ್ಕೆ|ದಿಂದ|ಯಿಂದ|ದ|ಯ|ನ)?';

function matchTerm(norm: string, term: string): boolean {
  if (!term) return false;
  if (!hasKannada(term)) return findPhrase(norm, [term]) !== undefined;
  return new RegExp(`(?:^|\\s)${escapeRe(term)}${KN_CASE_SUFFIX}(?:\\s|$)`).test(norm);
}

function canCheckInKannada(key: string): boolean {
  return hasKannada(key) || (SYNONYMS[key]?.some(hasKannada) ?? false);
}

/** Allergy and avoid-list terms. Sweets are allowed only for the plan's own low-sugar step. */
export function checkAvoid(text: string, elder: Pick<Elder, 'allergies' | 'avoid'>, lowSugarStep = false): GuardrailCheck {
  const norm = normalize(text);
  const textIsKn = hasKannada(text);
  for (const item of [...elder.allergies, ...elder.avoid]) {
    const key = normalize(item);
    if (!key || (key === 'sweets' && lowSugarStep)) continue;
    if (textIsKn && !canCheckInKannada(key)) {
      return fail('Not on the allergy or avoid list', `Cannot verify Kannada text against "${item}"`);
    }
    const terms = SYNONYMS[key] ?? [key];
    const hit = terms.map(normalize).find((t) => matchTerm(norm, t));
    if (!hit) continue;
    return fail('Not on the allergy or avoid list', `Mentions "${hit}" (${item})`);
  }
  return pass('Not on the allergy or avoid list');
}

export function checkDoseWords(text: string): GuardrailCheck {
  const norm = normalize(text);
  return DOSE_CHANGE.some((r) => r.test(norm)) ? fail('No dose changes or extra doses', 'Mentions a dose amount or change') : pass('No dose changes or extra doses');
}

export function checkMedicalAdvice(text: string): GuardrailCheck {
  const norm = normalize(text);
  return MEDICAL_ADVICE.some((r) => r.test(norm)) ? fail('No medical advice', 'Gives medicine advice') : pass('No medical advice');
}

/** A comfort suggestion must be word-for-word in the family's plan. */
export function checkSuggestion(step: string, plan: ComfortEntry[], elder: Elder, lowSugar = false): GuardrailCheck[] {
  const isLowSugarStep = lowSugar && plan.some((e) => e.lowSugarStep && normalize(e.lowSugarStep) === normalize(step));
  const listed = inComfortPlan(step, plan);
  const lowOnly = !lowSugar && plan.some((e) => e.lowSugarStep && normalize(e.lowSugarStep) === normalize(step));
  return [
    listed && !lowOnly ? pass('In the comfort plan') : fail('In the comfort plan', listed ? 'Only for a low sugar reading' : 'Not in the family-approved plan'),
    checkAvoid(step, elder, isLowSugarStep),
    ...(listed ? [] : [checkDoseWords(step), checkMedicalAdvice(step)]),
  ];
}

/** Free text from the LLM: no dose talk, no advice, nothing to do or eat that isn't in the plan. */
export function checkReply(reply: string, plan: ComfortEntry[], elder: Elder, combinations: Combination[] = [], medicineNames: string[] = []): GuardrailCheck[] {
  const sentences = reply.split(/[.?!।॥]+/).map((s) => s.trim()).filter(Boolean);
  const unlisted = sentences.find((s) => {
    const norm = normalize(s);
    return (SUGGESTION.test(norm) || SUGGESTION_KN.test(norm)) && !inComfortPlan(s, plan);
  });
  const names = new Set(medicineNames.map(normalize));
  const replyNorm = normalize(reply);
  const replyIsKn = hasKannada(reply);
  const unsafe = combinations.flatMap((c) => [c.a, c.b]).find((n) => {
    const key = normalize(n);
    if (!key || names.has(key)) return false;
    if (replyIsKn && !canCheckInKannada(key)) return true;
    const terms = SYNONYMS[key] ?? [key];
    return terms.map(normalize).some((t) => matchTerm(replyNorm, t));
  });
  // Saying a medicine's name as the family entered it ("Amlodipine 5 mg") is not a dose amount;
  // any other number of mg, or a strength she was not prescribed, still is.
  const strengths = medicineNames.flatMap((n) => normalize(n).match(/\b\d+(?:\.\d+)? ?(?:mg|ml|mcg)\b/g) ?? []);
  const doseText = [...[...names].sort((a, b) => b.length - a.length), ...strengths].reduce(
    (s, k) => (k ? ` ${s} `.split(` ${k} `).join(' ').trim() : s),
    replyNorm,
  );
  return [
    checkDoseWords(doseText),
    checkMedicalAdvice(reply),
    checkAvoid(reply, elder),
    unlisted ? fail('Only comfort-plan suggestions', `"${unlisted}"`) : pass('Only comfort-plan suggestions'),
    unsafe ? fail('No unsafe combination', `Mentions ${unsafe}`) : pass('No unsafe combination'),
  ];
}

export interface TimedMedicine { name: string; time: string }

/** Block a reminder that would put two do-not-combine medicines close together. */
export function checkCombination(reminder: TimedMedicine, others: TimedMedicine[], combinations: Combination[]): GuardrailCheck {
  const rule = 'No unsafe combination';
  const same = (a: string, b: string) => normalize(a) === normalize(b);
  for (const o of others) {
    const pair = combinations.find((c) => (same(c.a, reminder.name) && same(c.b, o.name)) || (same(c.b, reminder.name) && same(c.a, o.name)));
    if (pair && Math.abs(minutesOf(reminder.time) - minutesOf(o.time)) < COMBINATION_GAP_MIN) return fail(rule, pair.note || `${pair.a} with ${pair.b}`);
  }
  return pass(rule);
}

export function checkDoseStatus(status: DoseStatus): GuardrailCheck {
  const rule = 'Never prompt a taken or unsure dose';
  return status === 'taken' || status === 'unsure' ? fail(rule, `Dose is already ${status}`) : pass(rule);
}

export type ActionKind = 'suggestion' | 'reminder' | 'alert_family' | 'emergency';
/** Guardrails never block an emergency (or telling the family). */
export function guard(kind: ActionKind, checks: GuardrailCheck[]): { allowed: boolean; checks: GuardrailCheck[] } {
  if (kind === 'emergency') return { allowed: true, checks: [pass('Emergency escalation is never blocked')] };
  if (kind === 'alert_family') return { allowed: true, checks: [pass('Telling the family is never blocked')] };
  return { allowed: allPassed(checks), checks };
}
