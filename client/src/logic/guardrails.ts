/** Safety checks. Pure functions: they only say yes or no, with a reason. */
import { findPhrase, normalize } from './normalize';
import { minutesOf } from './time';
import type { Combination, ComfortEntry, DoseStatus, Elder, GuardrailCheck } from '../store/types';

export const COMBINATION_GAP_MIN = 120;

const SYNONYMS: Record<string, string[]> = {
  sweets: ['sweets', 'sweet', 'meetha', 'mithai', 'chocolate', 'cheeni', 'gud', 'laddu', 'ladoo', 'jalebi', 'halwa', 'gulab jamun'],
  grapefruit: ['grapefruit', 'chakotra'],
  penicillin: ['penicillin', 'amoxicillin', 'ampicillin'],
};
const NUMBER = '(\\d+|ek|do|teen|chaar|char|paanch|aadhi|aadha|dedh|one|two|three|four|half)';
const DOSE_CHANGE = [
  new RegExp(`\\b${NUMBER} (aur )?(goli|goliyan|tablet|tablets|capsule|capsules|pill|pills|mg|ml|dose|chammach)\\b`),
  /\b\d+ ?(mg|ml|mcg|units?)\b/,
  /\b(double|dugni|dobara le|phir se le|extra|ek aur|aur goli|aur ek|zyada goli|dose badha|dose kam|dose ghata)\b/,
];
const MEDICAL_ADVICE = [
  /\b(band kar (do|dijiye|dein)|goli band|dawai band|mat lijiye|mat lo|chhod (do|dijiye)|stop taking|skip|badal (do|dijiye)|instead of)\b/,
  /\b(paracetamol|crocin|disprin|aspirin|ibuprofen|combiflam|antacid|insulin|sorbitrate|digene|eno)\b/,
];
/** Verbs that turn a sentence into advice to do or consume something. */
const SUGGESTION = /\b(lijiye|lo|le lo|le lein|pijiye|piyo|pee lijiye|khaiye|khao|kha lijiye|lagaiye|kijiye|karo|karein|karen|baithiye|jaiye|let jaiye|try)\b/;

const pass = (rule: string): GuardrailCheck => ({ rule, passed: true });
const fail = (rule: string, detail: string): GuardrailCheck => ({ rule, passed: false, detail });
export const allPassed = (checks: GuardrailCheck[]) => checks.every((c) => c.passed);

export const planSteps = (plan: ComfortEntry[]): string[] => plan.flatMap((e) => [...e.steps, ...(e.lowSugarStep ? [e.lowSugarStep] : [])]);

export function inComfortPlan(text: string, plan: ComfortEntry[]): boolean {
  const norm = normalize(text);
  return !!norm && planSteps(plan).some((s) => normalize(s) === norm);
}

/** Allergy and avoid-list terms. Sweets are allowed only for the plan's own low-sugar step. */
export function checkAvoid(text: string, elder: Pick<Elder, 'allergies' | 'avoid'>, lowSugarStep = false): GuardrailCheck {
  const norm = normalize(text);
  for (const item of [...elder.allergies, ...elder.avoid]) {
    const key = normalize(item);
    const terms = SYNONYMS[key] ?? [key];
    const hit = terms.map(normalize).find((t) => t && findPhrase(norm, [t]));
    if (!hit || (key === 'sweets' && lowSugarStep)) continue;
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
  const sentences = reply.split(/[.?!।]+/).map((s) => s.trim()).filter(Boolean);
  const unlisted = sentences.find((s) => SUGGESTION.test(normalize(s)) && !inComfortPlan(s, plan));
  const names = new Set(medicineNames.map(normalize));
  const unsafe = combinations.flatMap((c) => [c.a, c.b]).find((n) => !names.has(normalize(n)) && findPhrase(normalize(reply), [normalize(n)]));
  return [
    checkDoseWords(reply),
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
