import { findPhrase, hasPhrase, normalize, numberValue } from './normalize';

export type Intent = 'TAKEN' | 'TAKING_NOW' | 'LATER' | 'NOT_TAKEN' | 'UNSURE' | 'WHICH_PILL' | 'REPEAT' | 'STOCK_OUT' | 'UNKNOWN';
export interface IntentResult {
  intent: Intent;
  /** 0..1: how strongly the words match */
  score: number;
  extracted: { minutes?: number; purpose?: 'sugar' | 'bp' | 'heart' };
  /** true when she used a past-tense phrase like "le li", not just "haan" */
  explicit?: boolean;
}

const STOCK_OUT = ['khatam ho gayi', 'khatam ho gaya', 'khatam ho gayin', 'khatam', 'nahi bachi', 'nahi bacha', 'ek bhi nahi bachi', 'run out', 'ran out', 'finished'];
const UNSURE = ['yaad nahi', 'yaad hi nahi', 'pata nahi', 'shayad', 'dhyan nahi', 'confuse', 'not sure', 'dont remember', 'dont know', 'maybe'];
const WHICH = ['kaunsi', 'kaun si', 'kaunsa', 'kaun sa', 'kaunse', 'kaun se', 'konsa', 'which one', 'which pill', 'which tablet', 'which medicine', 'which is', 'which'];
const REPEAT = ['phir se bolo', 'phir se boliye', 'phir se', 'dobara', 'samajh nahi', 'kya kaha', 'kya bola', 'sunai nahi', 'repeat', 'say again', 'pardon'];
const TAKEN_PAST = ['le li', 'le liya', 'le liye', 'kha li', 'kha liya', 'kha liye', 'kha chuki', 'kha chuka', 'le chuki', 'le chuka', 'li hai', 'liya hai', 'khayi hai', 'ho gaya', 'ho gayi', 'taken', 'took it', 'i took', 'have taken', 'done'];
const TAKEN_YES = ['haan', 'yes', 'ji haan', 'yeah', 'yup'];
const TAKING = ['abhi leti', 'abhi leta', 'abhi le rahi', 'abhi le raha', 'le rahi', 'le raha', 'abhi kha rahi', 'kha rahi', 'leti hoon', 'leta hoon', 'abhi khati', 'taking now', 'taking it', 'am taking'];
const WILL_TAKE = ['lungi', 'lunga', 'le lungi', 'le lunga', 'khaungi', 'khaunga', 'lengi baad', 'will take'];
const LATER = ['baad mein', 'thodi der', 'thoda der', 'thodi der baad', 'ruk ke', 'ruko', 'later', 'after some time', 'in a while', 'nahaane ke baad', 'ghante baad', 'minute baad', 'minute mein'];
const NEGATED_TAKEN = ['nahi li', 'nahi liya', 'nahi liye', 'nahi le', 'nahi kha', 'nahi khayi', 'nahi khaya', 'li nahi', 'liya nahi', 'didnt take', 'havent taken', 'not taken', 'not yet', 'bhool gayi', 'bhool gaya'];
const NOT_TAKEN = [...NEGATED_TAKEN, 'abhi nahi', 'abhi tak nahi', 'nahi', 'no', 'na'];

/** Minutes she asked for: "10 minute baad", "das minute mein", "aadhe ghante baad", "ek ghante baad". */
export function extractMinutes(norm: string): number | undefined {
  const t = norm.split(' ');
  for (let i = 0; i < t.length; i++) {
    const before = t[i - 1] ?? '';
    if (t[i] === 'minute') {
      const n = numberValue(before);
      if (n) return n;
    }
    if (['ghante', 'ghanta', 'hour', 'hours'].includes(t[i])) {
      if (['aadhe', 'aadha', 'half'].includes(before) || hasPhrase(norm, 'half an hour')) return 30;
      const n = numberValue(before);
      return n ? n * 60 : 60;
    }
  }
  return undefined;
}

export function extractPurpose(norm: string): 'sugar' | 'bp' | 'heart' | undefined {
  if (findPhrase(norm, ['sugar', 'diabetes', 'madhumeh'])) return 'sugar';
  if (findPhrase(norm, ['bp', 'b p', 'blood pressure', 'pressure'])) return 'bp';
  if (findPhrase(norm, ['dil', 'heart'])) return 'heart';
  return undefined;
}

/** Longer phrases covering more of the utterance score higher. */
function scoreOf(norm: string, phrase: string): number {
  const total = norm.split(' ').length;
  const matched = phrase.split(' ').length;
  const base = matched > 1 ? 0.7 : 0.55;
  return Math.min(1, base + (1 - base) * (matched / total));
}

/** Reflex/Habit matcher for replies to a dose reminder. Order matters: negations come before "taken". */
export function matchIntent(text: string): IntentResult {
  const norm = normalize(text);
  const result = (intent: Intent, phrase: string, extra: Partial<IntentResult> = {}): IntentResult =>
    ({ intent, score: scoreOf(norm, phrase), extracted: {}, ...extra });
  let hit: string | undefined;

  if ((hit = findPhrase(norm, STOCK_OUT))) return result('STOCK_OUT', hit);
  if ((hit = findPhrase(norm, UNSURE))) return result('UNSURE', hit);
  if ((hit = findPhrase(norm, WHICH))) return result('WHICH_PILL', hit, { extracted: { purpose: extractPurpose(norm) } });
  if ((hit = findPhrase(norm, REPEAT)) || ['kya', 'haan kya', 'kya kya', 'what'].includes(norm)) return result('REPEAT', hit ?? norm);

  const negated = findPhrase(norm, NEGATED_TAKEN);
  const past = findPhrase(norm, TAKEN_PAST);
  const minutes = extractMinutes(norm);
  const later = findPhrase(norm, LATER) ?? findPhrase(norm, WILL_TAKE);
  // "khaane ke baad le li" means taken; "baad mein lungi" means later.
  if ((later || minutes !== undefined) && (!past || negated)) return result('LATER', later ?? 'minute baad', { extracted: { minutes } });

  if (negated) return result('NOT_TAKEN', negated);
  if ((hit = findPhrase(norm, TAKING))) return result('TAKING_NOW', hit);
  if ((hit = findPhrase(norm, NOT_TAKEN))) return result('NOT_TAKEN', hit);
  if (past) return result('TAKEN', past, { explicit: true });
  if ((hit = findPhrase(norm, TAKEN_YES))) return result('TAKEN', hit, { explicit: false });
  return { intent: 'UNKNOWN', score: 0, extracted: {} };
}

/** Yes/no for confirmation questions. "No" wins whenever both appear. */
export function parseYesNo(text: string): 'yes' | 'no' | null {
  const norm = normalize(text);
  if (findPhrase(norm, ['nahi', 'no', 'na', 'galat', 'not'])) return 'no';
  if (findPhrase(norm, UNSURE)) return null;
  if (findPhrase(norm, ['haan', 'yes', 'ji', 'sahi', 'theek', 'bilkul', 'correct', 'hai', 'yeah', 'ok', 'okay', 'le li', 'le liya', 'kha li', 'kha liya'])) return 'yes';
  return null;
}
