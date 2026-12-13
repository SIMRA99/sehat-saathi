import { findPhrase, hasPhrase, normalize, numberValue } from './normalize';

/** FORGOT: she forgot to take it. UNSURE: she doesn't remember whether she took it. OK: "theek hai", i.e. she will take it. */
export type Intent = 'TAKEN' | 'TAKING_NOW' | 'OK' | 'LATER' | 'NOT_TAKEN' | 'FORGOT' | 'UNSURE' | 'WHICH_PILL' | 'REPEAT' | 'STOCK_OUT' | 'UNKNOWN';
export interface IntentResult {
  intent: Intent;
  /** 0..1: how strongly the words match */
  score: number;
  extracted: { minutes?: number; purpose?: 'sugar' | 'bp' | 'heart' };
  /** true when she used a past-tense phrase like "le li", not just "haan" */
  explicit?: boolean;
}

const STOCK_OUT = [
  'khatam ho gayi', 'khatam ho gaya', 'khatam ho gayin', 'khatam', 'nahi bachi', 'nahi bacha', 'ek bhi nahi bachi', 'run out', 'ran out', 'finished',
  'ಖಾಲಿಯಾಗಿದೆ', 'ಖಾಲಿ ಆಗಿದೆ', 'ಖಾಲಿ', 'ಮುಗಿದಿದೆ', 'ಮುಗಿದುಹೋಗಿದೆ', 'ಮುಗಿದು ಹೋಗಿದೆ', 'ಒಂದೂ ಇಲ್ಲ', 'ಬಾಕಿ ಇಲ್ಲ', 'ಉಳಿದಿಲ್ಲ',
  'khali agide', 'khali', 'mugidide', 'mugidu hogide', 'ondu illa', 'ulidilla',
];
const UNSURE = [
  'yaad nahi', 'yaad hi nahi', 'pata nahi', 'shayad', 'dhyan nahi', 'confuse', 'not sure', 'dont remember', 'do not remember', 'cant remember', 'cannot remember', 'dont know', 'do not know', 'maybe',
  'ನೆನಪಿಲ್ಲ', 'ನೆನಪು ಇಲ್ಲ', 'ನೆನಪಾಗುತ್ತಿಲ್ಲ', 'ಗೊತ್ತಿಲ್ಲ', 'ತಿಳಿಯದು', 'ಬಹುಶಃ', 'ಸಂಶಯ', 'ಅನುಮಾನ', 'ಗೊಂದಲ', 'ಗೊತ್ತಾಗುತ್ತಿಲ್ಲ',
  'nenapilla', 'nenapu illa', 'gottilla', 'gothilla', 'bahusha',
];
const WHICH = [
  'kaunsi', 'kaun si', 'kaunsa', 'kaun sa', 'kaunse', 'kaun se', 'konsa', 'which one', 'which pill', 'which tablet', 'which medicine', 'which is', 'which',
  'ಯಾವುದು', 'ಯಾವ ಮಾತ್ರೆ', 'ಯಾವ ಗೋಲಿ', 'ಯಾವ ಕ್ಯಾಪ್ಸೂಲ್', 'ಯಾವ ಔಷಧಿ', 'ಯಾವ್ದು', 'yaavudu', 'yavudu', 'yaava matre', 'yava matre',
];
const REPEAT = [
  'phir se bolo', 'phir se boliye', 'phir se', 'dobara', 'samajh nahi', 'kya kaha', 'kya bola', 'sunai nahi', 'repeat', 'say again', 'pardon',
  'ಮತ್ತೆ ಹೇಳಿ', 'ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ', 'ಇನ್ನೊಮ್ಮೆ ಹೇಳಿ', 'ಪುನಃ ಹೇಳಿ', 'ಅರ್ಥವಾಗಲಿಲ್ಲ', 'ಅರ್ಥ ಆಗಲಿಲ್ಲ', 'ಕೇಳಿಸಲಿಲ್ಲ', 'ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ', 'ಏನು ಹೇಳಿದಿರಿ', 'ಏನು ಅಂದಿರಿ',
  'matte heli', 'innomme heli', 'kelisalilla', 'arthavagalilla',
];
const TAKEN_PAST = [
  'le li', 'le liya', 'le liye', 'kha li', 'kha liya', 'kha liye', 'kha chuki', 'kha chuka', 'le chuki', 'le chuka', 'li hai', 'liya hai', 'khayi hai', 'ho gaya', 'ho gayi', 'taken', 'took it', 'i took', 'have taken', 'done', 'finished taking',
  'ತೆಗೆದುಕೊಂಡೆ', 'ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ', 'ತಗೊಂಡೆ', 'ತಗೊಂಡಿದ್ದೇನೆ', 'ತಗೋಂಡೆ', 'ತೊಗೊಂಡೆ', 'ತಿಂದೆ', 'ತಿಂದಿದ್ದೇನೆ', 'ನುಂಗಿದೆ', 'ನುಂಗಿದ್ದೇನೆ', 'ಮುಗಿಯಿತು', 'ಆಗಿದೆ', 'ಹಾಕಿಕೊಂಡೆ', 'ಹಾಕೊಂಡೆ',
  'tegedukonde', 'thagonde', 'tagonnde', 'tagonde', 'tinde',
];
const TAKEN_PAST_WEAK = ['li thi', 'maine li'];
const TAKEN_YES = ['haan', 'yes', 'ji haan', 'yeah', 'yup', 'ಹೌದು', 'ಹೌದ್ರಿ', 'ಹೂಂ', 'ಹೂ', 'haudu', 'houdu', 'howdu'];
const TAKING = [
  'abhi leti', 'abhi leta', 'abhi le rahi', 'abhi le raha', 'le rahi', 'le raha', 'abhi kha rahi', 'kha rahi', 'leti hoon', 'leta hoon', 'abhi khati', 'taking now', 'taking it', 'am taking',
  'abhi lungi', 'abhi lunga', 'abhi le lungi', 'abhi le lunga', 'abhi khaungi', 'abhi khaunga', 'take it now', 'take it right now', 'taking right now',
  'ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ', 'ಈಗ ತಗೋತಿದ್ದೇನೆ', 'ಈಗ ತಗೊಳ್ಳುತ್ತಿದ್ದೇನೆ', 'ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ', 'ತಗೋತಿದ್ದೇನೆ', 'ತಗೊಳ್ಳುತ್ತಿದ್ದೇನೆ', 'ಈಗ ತಿನ್ನುತ್ತಿದ್ದೇನೆ', 'ಈಗಲೇ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ', 'ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ', 'ಈಗ ತಗೋತೀನಿ', 'ಈಗಲೇ ತಗೋತೀನಿ',
  'iga tagotiddene', 'eega tagotini', 'iga tegedukolluttiddene',
];
const WILL_TAKE = [
  'lungi', 'lunga', 'le lungi', 'le lunga', 'khaungi', 'khaunga', 'lengi baad', 'will take',
  'ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ', 'ತಗೋತೀನಿ', 'ತಗೊಳ್ಳುತ್ತೇನೆ', 'ತಿನ್ನುತ್ತೇನೆ', 'ತೊಗೋತೀನಿ', 'tagotini', 'tegedukolluttene',
];
const LATER = [
  'baad mein', 'thodi der', 'thoda der', 'thodi der baad', 'ruk ke', 'ruko', 'later', 'after some time', 'in a while', 'nahaane ke baad', 'ghante baad', 'minute baad', 'minute mein',
  'ಆಮೇಲೆ', 'ನಂತರ', 'ಸ್ವಲ್ಪ ಹೊತ್ತು ಬಿಟ್ಟು', 'ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ', 'ಸ್ವಲ್ಪ ಹೊತ್ತಿನ ನಂತರ', 'ಸ್ನಾನದ ನಂತರ', 'ಸ್ನಾನ ಆದ ಮೇಲೆ', 'ಊಟ ಆದ ಮೇಲೆ', 'ತಿಂಡಿ ಆದ ಮೇಲೆ', 'ನಿಮಿಷ ಬಿಟ್ಟು', 'ನಿಮಿಷದ ನಂತರ', 'ನಿಮಿಷದಲ್ಲಿ', 'ಗಂಟೆ ಬಿಟ್ಟು', 'ಗಂಟೆ ನಂತರ', 'ತಡವಾಗಿ',
  'aamele', 'amele', 'nantara', 'swalpa hottu bittu', 'nimisha bittu', 'gante bittu',
];
export const NEGATED_TAKEN = [
  'nahi li', 'nahi liya', 'nahi liye', 'nahi le', 'nahi kha', 'nahi khayi', 'nahi khaya', 'li nahi', 'liya nahi', 'didnt take', 'havent taken', 'not taken', 'not done', 'not yet', 'bhool gayi', 'bhool gaya',
  'ತೆಗೆದುಕೊಂಡಿಲ್ಲ', 'ತಗೊಂಡಿಲ್ಲ', 'ತಗೊಳ್ಳಲಿಲ್ಲ', 'ತಿಂದಿಲ್ಲ', 'ನುಂಗಿಲ್ಲ', 'ಹಾಕಿಕೊಂಡಿಲ್ಲ', 'ಇನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ', 'ಇನ್ನೂ ತಗೊಂಡಿಲ್ಲ', 'ಮರೆತುಹೋದೆ', 'ಮರೆತು ಹೋದೆ', 'ಮರೆತೆ', 'ಮರೆತಿದ್ದೇನೆ',
  'tegedukondilla', 'tagondilla', 'tindilla', 'innu tagondilla', 'maretu hode', 'marete',
];
const NOT_TAKEN = [...NEGATED_TAKEN, 'abhi nahi', 'abhi tak nahi', 'nahi', 'no', 'na', 'ಇನ್ನೂ ಇಲ್ಲ', 'ಈಗ ಇಲ್ಲ', 'ಇಲ್ಲ', 'ಬೇಡ', 'innu illa', 'illa', 'beda'];
const FORGOT = [
  'bhool gayi', 'bhool gaya', 'bhul gayi', 'bhul gaya', 'lena bhool', 'yaad nahi raha', 'i forgot', 'forgot to take', 'forgot',
  'ಮರೆತುಹೋದೆ', 'ಮರೆತು ಹೋದೆ', 'ಮರೆತುಹೋಯಿತು', 'ಮರೆತು ಹೋಯಿತು', 'ಮರೆತೆ', 'ಮರೆತಿದ್ದೇನೆ', 'ನೆನಪೇ ಇರಲಿಲ್ಲ',
  'maretu hode', 'maretuhode', 'marete', 'maretiddene',
];
/** "Forgot whether" is not "forgot to": that is UNSURE. */
const WHETHER = [
  'li ya nahi', 'liya ya nahi', 'ki nahi', 'or not', 'whether', 'if i took',
  // Any doubt about having taken it must never lead to "take it now".
  'ya nahi', 'ya na', 'thi ya', 'ki li', 'ki maine', 'li thi kya', 'li kya', 'kya li', 'if i have', 'if i had',
  'ತೆಗೆದುಕೊಂಡೆನೋ ಇಲ್ಲವೋ', 'ತಗೊಂಡೆನೋ ಇಲ್ಲವೋ', 'ತಗೊಂಡಿದ್ದೇನೋ ಇಲ್ಲವೋ', 'ಇಲ್ಲವೋ', 'ಹೌದೋ ಇಲ್ಲವೋ', 'ಅಥವಾ ಇಲ್ಲ', 'ತಿಂದೆನೋ ಇಲ್ಲವೋ',
];
const OK = [
  'ok', 'okay', 'theek hai', 'accha', 'accha ji', 'alright', 'sure', 'ji theek hai',
  'ಸರಿ', 'ಸರಿ ಇದೆ', 'ಆಯ್ತು', 'ಒಳ್ಳೆಯದು', 'ಹಾಗೇ ಆಗಲಿ', 'ಖಂಡಿತ', 'sari', 'aytu', 'olledu',
];

const MINUTE_TOKENS = new Set([
  'minute', 'ನಿಮಿಷ', 'ನಿಮಿಷದಲ್ಲಿ', 'ನಿಮಿಷದ', 'ನಿಮಿಷಕ್ಕೆ', 'ನಿಮಿಷಗಳು', 'ನಿಮಿಷಗಳ', 'ನಿಮಿಷಗಳಲ್ಲಿ',
  'nimisha', 'nimishadalli', 'nimishada', 'nimishagala',
]);
const HOUR_TOKENS = new Set([
  'ghante', 'ghanta', 'hour', 'hours', 'ಗಂಟೆ', 'ಗಂಟೆಯಲ್ಲಿ', 'ಗಂಟೆಯ', 'ಗಂಟೆಗೆ', 'ಗಂಟೆಗಳು', 'ಗಂಟೆಗಳ', 'ಗಂಟೆಗಳಲ್ಲಿ',
  'gante', 'gantegala', 'ganteyalli',
]);
const TENS_WORDS = new Set([20, 30, 40, 50]);

/** Minutes she asked for: "10 minute baad", "das minute mein", "aadhe ghante baad", "ek ghante baad". */
export function extractMinutes(norm: string): number | undefined {
  const t = norm.split(' ');
  for (let i = 0; i < t.length; i++) {
    const before = t[i - 1] ?? '';
    const before2 = t[i - 2] ?? '';
    if (MINUTE_TOKENS.has(t[i])) {
      // "In a minute", "give me a minute": one minute, not the half-hour default.
      const ones = before === 'a' || before === 'an' ? 1 : numberValue(before);
      if (ones !== null && ones > 0) {
        const tens = numberValue(before2);
        if (ones < 10 && tens !== null && TENS_WORDS.has(tens)) return tens + ones;
        return ones;
      }
    }
    if (HOUR_TOKENS.has(t[i])) {
      if (['aadhe', 'aadha', 'half', 'ಅರ್ಧ', 'ardha'].includes(before) || hasPhrase(norm, 'half an hour') || hasPhrase(norm, 'half hour')) return 30;
      const n = numberValue(before);
      return n ? n * 60 : 60;
    }
  }
  return undefined;
}

export function extractPurpose(norm: string): 'sugar' | 'bp' | 'heart' | undefined {
  if (findPhrase(norm, ['sugar', 'diabetes', 'madhumeh', 'ಶುಗರ್', 'ಸಕ್ಕರೆ', 'ಮಧುಮೇಹ', 'sakkare'])) return 'sugar';
  if (findPhrase(norm, ['bp', 'b p', 'blood pressure', 'pressure', 'ಬಿಪಿ', 'ಬಿ ಪಿ', 'ರಕ್ತದೊತ್ತಡ', 'ಪ್ರೆಶರ್'])) return 'bp';
  if (findPhrase(norm, ['dil', 'heart', 'ಹೃದಯ', 'ಹೃದಯದ', 'ಹಾರ್ಟ್', 'hrudaya'])) return 'heart';
  return undefined;
}

/**
 * "na"/"ना" is often a tag word, not a "no": "haan na", "le li na", "ले ली ना".
 * Drop it when the same reply also says yes or uses a past-tense "taken" phrase.
 * A real negative ("nahi", "nahi li") is untouched, so it still wins.
 */
export function dropTagNa(norm: string): string {
  const toks = norm.split(' ');
  if (!toks.includes('na')) return norm;
  const affirm = findPhrase(norm, TAKEN_PAST) || findPhrase(norm, ['haan', 'ji haan', 'yes', 'ji']);
  if (!affirm || findPhrase(norm, NEGATED_TAKEN)) return norm;
  const kept = toks.filter((t) => t !== 'na');
  return kept.length ? kept.join(' ') : norm;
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
  const norm = dropTagNa(normalize(text));
  const result = (intent: Intent, phrase: string, extra: Partial<IntentResult> = {}): IntentResult =>
    ({ intent, score: scoreOf(norm, phrase), extracted: {}, ...extra });
  let hit: string | undefined;

  // "khali pet li" (taken on an empty stomach) and "finished taking" are not an empty box.
  const notStock = findPhrase(norm, ['khali pet', 'khaali pet', 'empty stomach', 'finished taking']);
  if (!notStock && (hit = findPhrase(norm, STOCK_OUT))) return result('STOCK_OUT', hit);
  const forgot = findPhrase(norm, FORGOT);
  if (forgot && findPhrase(norm, WHETHER)) return result('UNSURE', forgot);
  if (forgot) return result('FORGOT', forgot);
  if ((hit = findPhrase(norm, UNSURE))) return result('UNSURE', hit);
  if ((hit = findPhrase(norm, WHICH))) return result('WHICH_PILL', hit, { extracted: { purpose: extractPurpose(norm) } });
  if ((hit = findPhrase(norm, REPEAT)) || ['kya', 'haan kya', 'kya kya', 'what', 'ಏನು', 'ಹೌದಾ ಏನು', 'enu', 'yenu'].includes(norm)) return result('REPEAT', hit ?? norm);

  const negated = findPhrase(norm, NEGATED_TAKEN);
  const past = findPhrase(norm, TAKEN_PAST) ?? (findPhrase(norm, WHETHER) ? undefined : findPhrase(norm, TAKEN_PAST_WEAK));
  const minutes = extractMinutes(norm);
  // "Right now I'll take it" contains the plain "I'll take it": the "now" wins, in every language.
  const kannadaNow = findPhrase(norm, TAKING);
  const later = findPhrase(norm, LATER) ?? (kannadaNow ? null : findPhrase(norm, WILL_TAKE));
  // "khaane ke baad le li" means taken; "baad mein lungi" means later.
  if ((later || minutes !== undefined) && (!past || negated)) return result('LATER', later ?? 'minute baad', { extracted: { minutes } });

  if (negated) return result('NOT_TAKEN', negated);
  if ((hit = findPhrase(norm, TAKING))) return result('TAKING_NOW', hit);
  if ((hit = findPhrase(norm, NOT_TAKEN))) return result('NOT_TAKEN', hit);
  if (past) return result('TAKEN', past, { explicit: true });
  if ((hit = findPhrase(norm, TAKEN_YES))) return result('TAKEN', hit, { explicit: false });
  // "Theek hai" on its own is agreement; inside a longer sentence ("aaj accha lag raha") it isn't.
  if (norm.split(' ').length <= 3 && (hit = findPhrase(norm, OK))) return result('OK', hit);
  return { intent: 'UNKNOWN', score: 0, extracted: {} };
}

/** Yes/no for confirmation questions. "No" wins whenever both appear. */
export function parseYesNo(text: string): 'yes' | 'no' | null {
  const norm = dropTagNa(normalize(text));
  if (findPhrase(norm, ['nahi', 'no', 'na', 'galat', 'not', 'ಇಲ್ಲ', 'ಅಲ್ಲ', 'ಬೇಡ', 'ತಪ್ಪು', 'illa', 'alla', 'beda', 'tappu'])) return 'no';
  if (findPhrase(norm, UNSURE)) return null;
  if (findPhrase(norm, [
    'haan', 'yes', 'ji', 'sahi', 'theek', 'bilkul', 'correct', 'hai', 'yeah', 'ok', 'okay', 'le li', 'le liya', 'kha li', 'kha liya',
    'ಹೌದು', 'ಹೌದ್ರಿ', 'ಹೂಂ', 'ಹೂ', 'ಸರಿ', 'ಖಂಡಿತ', 'ತೆಗೆದುಕೊಂಡೆ', 'ತಗೊಂಡೆ', 'ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ', 'ತಗೊಂಡಿದ್ದೇನೆ',
    'haudu', 'houdu', 'howdu', 'sari', 'tegedukonde', 'thagonde', 'tagonde',
  ])) return 'yes';
  return null;
}
