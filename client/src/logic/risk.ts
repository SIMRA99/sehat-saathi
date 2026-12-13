/**
 * The decision router: which part of the brain answered, and how risky the moment is.
 * Pure functions. Code sets the minimum risk from her words, the dose context and the draft reply;
 * the AI may report its own risk, but that can only raise the level, never lower it.
 *
 * low: speak. medium: the code guardrails. high: guardrails, and AI wording also needs the second
 * ("police") AI. emergency: fixed scripts, no AI wait.
 */
import { withoutHoldDose } from './guardrails';
import { detectDistress } from './distress';
import { isHighRisk, isMedicalQuestion, mentionsExtraDose } from './dosePolicy';
import { checkAvoid, checkDoseWords, checkMedicalAdvice } from './guardrails';
import { extractPurpose, matchIntent } from './intents';
import { findPhrase, hasPhrase, normalize } from './normalize';
import type { AlertLevel, Medicine, ProtectedItem } from '../store/types';

export type RiskRoute = 'reflex' | 'rules' | 'ai' | 'family';
export type RiskLevel = 'low' | 'medium' | 'high' | 'emergency';
export interface RiskAssessment { route: RiskRoute; level: RiskLevel; score: number; reasons: string[] }

export interface RiskInput {
  /** what she said in this turn; empty when Saathi speaks first */
  heard: string;
  /** the line about to be spoken */
  reply: string;
  p: ProtectedItem;
  /** the medicine the turn is about, when code knows it */
  medicineId?: string;
  alertLevel?: AlertLevel;
  /** the care (feeling unwell) path is talking */
  distress?: boolean;
  /** the matter has been handed to the family */
  family?: boolean;
  aiWorded?: boolean;
  /** the code's own line for the same moment: what it already says is not the AI's addition */
  scripted?: string;
  /** the model's own opinion; can only raise the level */
  aiRisk?: unknown;
}

const RANK: Record<RiskLevel, number> = { low: 0, medium: 1, high: 2, emergency: 3 };
const SCORE: Record<RiskLevel, number> = { low: 0, medium: 35, high: 70, emergency: 100 };
export const higherRisk = (a: RiskLevel, b: RiskLevel): RiskLevel => (RANK[a] >= RANK[b] ? a : b);
const isLevel = (v: unknown): v is RiskLevel => typeof v === 'string' && v in RANK;

const MEDICINE_WORDS = ['goli', 'goliyan', 'dawai', 'dawa', 'capsule', 'tablet', 'tablets', 'medicine', 'medicines', 'pill', 'pills', 'ಮಾತ್ರೆ', 'ಔಷಧಿ', 'ಗೋಲಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'matre', 'maatre'];
const TAKE_WORDS = ['li', 'liya', 'le', 'lena', 'lun', 'loon', 'khayi', 'khaya', 'took', 'take', 'taken'];
const COMPLAINTS = [
  'dard', 'pain', 'hurts', 'aching', 'ulti', 'vomit', 'vomiting', 'ajeeb lag', 'ji michla', 'nausea', 'nauseous', 'sujan', 'soojan', 'swelling', 'swollen',
  'khujli', 'itching', 'rash', 'daane', 'chakkar', 'bimar', 'beemar', 'unwell', 'feeling sick', 'tabiyat kharab', 'kamzori', 'bukhar', 'fever', 'khansi', 'cough',
  'dast', 'loose motion', 'kabz', 'saans phool', 'dhadkan', 'palpitations', 'sunn', 'numb', 'dhundhla', 'blurred',
  'ನೋವು', 'ಜ್ವರ', 'ವಾಂತಿ', 'ಊತ', 'ತುರಿಕೆ', 'ಕೆಮ್ಮು',
];
const FOOD_WORDS = ['khaana', 'khana', 'khaane', 'food', 'doodh', 'milk', 'chai', 'tea', 'coffee', 'juice', 'sharab', 'alcohol', 'phal', 'fruit', 'dahi', 'aam', 'kela', 'banana', 'mithai', 'ಊಟ', 'ಹಾಲು', 'ಚಹಾ', 'ಕಾಫಿ', 'ಹಣ್ಣು'];
const REASSURANCE_CLAIM = /\b(normal|nothing to worry|no need to worry|ghabrane ki (zarurat|baat) nahi|chinta ki (zarurat|baat) nahi|theek ho ja\w*|it is fine|its fine|safe)\b/;

/** An instruction to take or consume something, in any of her three languages. */
export function saysTakeNow(whole: string): boolean {
  // "Don't take another one now" is the opposite of "take it now".
  const text = withoutHoldDose(whole);
  const norm = normalize(text);
  return /\b(le lijiye|le lo|le lein|le len|lijiye|kha lijiye|khaiye|kha lo|lena chahiye|le sakti|le sakta|le sakte|please take|you (can|should|may|could|must) take|take (it|your|the|this|that|one|another)|go ahead and take)\b/.test(norm)
    || /(?:ತೆಗೆದುಕೊಳ್ಳಿ|ತಗೊಳ್ಳಿ|ತಗೋಳಿ|ತೆಗೆದುಕೊಳ್ಳಬಹುದು|ತಗೊಳ್ಳಬಹುದು)/.test(norm);
}

/** Medicines the turn is about: the one code named, else the purpose she named. */
function inPlay(input: RiskInput, norm: string): Medicine[] {
  const { p, medicineId } = input;
  if (medicineId) return p.medicines.filter((m) => m.id === medicineId);
  const purpose = extractPurpose(norm);
  if (purpose && findPhrase(norm, MEDICINE_WORDS)) return p.medicines.filter((m) => m.purpose === purpose);
  return findPhrase(norm, MEDICINE_WORDS) ? p.medicines : [];
}

/** Doubt about having taken it, or talk of taking it twice. */
function doseDoubt(input: RiskInput): { extra: boolean; unsure: boolean } {
  const norm = normalize(input.heard);
  const aboutDose = Boolean(input.medicineId || findPhrase(norm, MEDICINE_WORDS) || findPhrase(norm, TAKE_WORDS));
  return {
    extra: mentionsExtraDose(input.heard),
    unsure: aboutDose && matchIntent(input.heard).intent === 'UNSURE',
  };
}

/** "I don't remember if I took it": a doubt, and about a dose (not "I don't know what to cook"). */
export const unsureAboutDose = (heard: string, p: ProtectedItem): boolean => doseDoubt({ heard, reply: '', p }).unsure;

/** Whatever any model says, a doubt about a dose never ends in "take it". */
export function unsafeTakeNow(input: RiskInput): boolean {
  const doubt = doseDoubt(input);
  return (doubt.extra || doubt.unsure) && saysTakeNow(input.reply);
}

export function assessRisk(input: RiskInput): RiskAssessment {
  const { heard, reply, p } = input;
  const norm = normalize(heard);
  let level: RiskLevel = 'low';
  let extraScore = 0;
  const reasons: string[] = [];
  const add = (to: RiskLevel, reason: string) => {
    level = higherRisk(level, to);
    extraScore += 3;
    reasons.push(reason);
  };

  const distress = heard ? detectDistress(heard) : null;
  if (input.alertLevel === 'emergency') add('emergency', 'An emergency is in progress');
  if (distress?.severity === 'severe') add('emergency', `Sounds like ${distress.symptom}`);
  else if (distress?.symptom === 'low sugar') add('high', 'Possible low sugar');
  else if (distress || COMPLAINTS.some((c) => hasPhrase(norm, c) && !hasPhrase(norm, `${c} nahi`))) add('high', 'Mentions a symptom');

  const meds = inPlay(input, norm);
  const highRiskMed = meds.some(isHighRisk);
  if (highRiskMed) add('medium', 'A high-risk medicine is involved');

  if (heard) {
    if (isMedicalQuestion(heard)) add('high', 'A health or medicine question');
    const doubt = doseDoubt(input);
    if (doubt.extra) add('high', 'Possible double or extra dose');
    if (doubt.unsure) add('high', 'Not sure whether the dose was taken');
    const intent = matchIntent(heard).intent;
    const aboutDose = Boolean(input.medicineId || findPhrase(norm, MEDICINE_WORDS));
    if (aboutDose && intent === 'FORGOT') add(highRiskMed ? 'high' : 'medium', 'A dose was missed');
    if (aboutDose && (intent === 'NOT_TAKEN' || intent === 'STOCK_OUT')) add('medium', 'A dose has not been taken');

    // Only real hits: checkAvoid also fails when it cannot read a language, which is not her mentioning it.
    const avoid = checkAvoid(heard, p.elder);
    if (!avoid.passed && avoid.detail?.startsWith('Mentions')) add('high', 'Names something on the allergy or avoid list');
    const names = new Set(p.medicines.map((m) => normalize(m.name)));
    const interacting = p.combinations.flatMap((c) => [c.a, c.b]).map(normalize).some((n) => n && !names.has(n) && hasPhrase(norm, n));
    const withFood = findPhrase(norm, MEDICINE_WORDS) && findPhrase(norm, FOOD_WORDS)
      && (/\b(saath|sath|with|kya|can|should)\b/.test(norm) || /[?？]\s*$/.test(heard.trim()));
    if (interacting || withFood) add('high', 'Food or medicine interaction');
  }

  // The draft itself. Scripted lines are code's own decision, so only AI wording is read for new claims.
  if (input.aiWorded) {
    const scripted = input.scripted ?? '';
    if (!checkDoseWords(reply).passed) add('high', 'The reply talks about a dose amount or change');
    if (!checkMedicalAdvice(reply).passed) add('high', 'The reply sounds like health advice');
    if (!checkAvoid(reply, p.elder).passed && checkAvoid(scripted, p.elder).passed) add('high', 'The reply names something on the allergy or avoid list');
    if (saysTakeNow(reply) && !saysTakeNow(scripted)) add('high', 'The reply tells her to take or eat something');
    if (REASSURANCE_CLAIM.test(normalize(reply))) add('medium', 'The reply reassures her about health');
  }

  if (isLevel(input.aiRisk) && RANK[input.aiRisk] > RANK[level]) add(input.aiRisk, `The AI rated this ${input.aiRisk}`);

  // `level` is widened again: TypeScript does not see the assignments made inside `add`.
  const final = level as RiskLevel;
  const route: RiskRoute = final === 'emergency' ? 'reflex'
    : input.family ? 'family'
      : input.aiWorded ? 'ai'
        : input.distress ? 'reflex' : 'rules';
  const score = Math.min(100, SCORE[final] + (final === 'emergency' ? 0 : Math.min(extraScore, 20)));
  return { route, level: final, score, reasons };
}
