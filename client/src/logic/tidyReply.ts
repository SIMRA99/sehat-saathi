/**
 * What a model writes is not yet fit to be spoken. This removes markup, notes to itself and "let me
 * check" filler, refuses a reply in the wrong script, and keeps small talk short.
 * It only ever removes: the safety guardrails still judge what is left.
 */
import type { Elder } from '../store/types';
import { detectLanguage } from './language';

export const MAX_WORDS = 25;

/** Said before an answer; on the phone it is only a delay. */
const STALLING = /^(?:(?:ok(?:ay)?|sure|alright|achha|accha|अच्छा|ठीक है|ಸರಿ)[,.!]?\s+)?(?:(?:let me|i will|i'll|just) (?:check|see|look|think)[^.?!।]*|(?:one|just a|give me a) (?:sec(?:ond)?|moment|minute)[^.?!।]*|(?:एक (?:मिनट|सेकंड)|ज़रा) (?:रुकिए|ठहरिए|देखती हूँ|देखने दीजिए)[^.?!।]*|ಒಂದು (?:ನಿಮಿಷ|ಕ್ಷಣ)[^.?!।]*)[.?!।…]+\s*/i;
const SPEAKER_LABEL = /^\s*(?:saathi|assistant|reply|response|ai|साथी|ಸಾಥಿ)\s*:\s*/i;
/** Danda and double danda (U+0964, U+0965) are punctuation shared across Indian scripts. */
const DEVANAGARI = /[ऀ-ॣ०-ॿ]/;
const OTHER_INDIC = /[ঀ-೿ഀ-ൿ]/;
const BENGALI_TO_TAMIL_TELUGU_MALAYALAM = /[ঀ-౿ഀ-ൿ]/;

export function wrongScript(text: string, language: Elder['language']): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const share = (script: RegExp) => letters.filter((c) => script.test(c)).length / (letters.length || 1);
  // Hindi in English letters is still Hindi; a plainly English sentence is not.
  if (language === 'hi-IN') return OTHER_INDIC.test(text) || (!DEVANAGARI.test(text) && detectLanguage(text) === 'en-IN');
  if (language === 'kn-IN') {
    if (DEVANAGARI.test(text) || BENGALI_TO_TAMIL_TELUGU_MALAYALAM.test(text)) return true;
    return share(/[ಀ-೿]/) === 0 && detectLanguage(text) === 'en-IN';
  }
  // English on screen and aloud: one word in Hindi or Kannada script is already too many, and Hindi
  // typed in English letters ("theek hai Amma, koi baat nahi") is still Hindi.
  return DEVANAGARI.test(text) || OTHER_INDIC.test(text) || share(/[a-z]/i) < 0.5 || detectLanguage(text) === 'hi-IN';
}

/** The spoken form of a model reply; '' when nothing in it should be said. */
export function tidyReply(raw: string, language: Elder['language']): string {
  const text = stripJunk(raw);
  return wrongScript(text, language) ? '' : text;
}

/**
 * The words of a reply without markup, notes or filler, in whatever script. The safety rules judge this,
 * so that unsafe advice in the wrong language is still reported to the family and not silently dropped.
 */
export function stripJunk(raw: string): string {
  let text = raw
    .replace(/```[\s\S]*?```/g, ' ')
    // Notes and tags: [risk:high], {…}, <think>…</think>, (internal note: …)
    .replace(/<(think|thinking|note)>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/\[[^\]]*\]|\{[^{}]*\}|<[^<>]*>/g, ' ')
    .replace(/\((?:note|internal|system|thinking|translation)\b[^)]*\)/gi, ' ')
    // Markdown and lists.
    .replace(/^\s*(?:[-•*]|\d+[.)])\s+/gm, '')
    .replace(/[*_`#~|]+/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SPEAKER_LABEL, '');
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(STALLING, '').trim();
  }
  // Anything still looking like data was never meant to be heard.
  if (/[{}[\]<>]/.test(text) || !/\p{L}/u.test(text)) return '';
  return text;
}

const sentences = (text: string): string[] =>
  text.replace(/\b(Dr|Mr|Mrs|Ms)\./g, '$1․').split(/(?<=[.?!।？])\s+/).map((s) => s.replace(/․/g, '.')).filter(Boolean);
const words = (parts: string[]): number => parts.join(' ').split(/\s+/).filter(Boolean).length;

/**
 * Small talk is two sentences and about 25 words at most. A question is kept, because dropping it
 * would end the turn with nothing for her to answer. Never cuts inside a sentence.
 */
export function shortReply(text: string): string {
  const all = sentences(text);
  if (all.length <= 2 && words(all) <= MAX_WORDS) return text;
  const question = all.findIndex((s) => /[?？]\s*$/.test(s));
  const kept = question > 0 ? [all[0], all[question]] : all.slice(0, 2);
  if (kept.length === 2 && words(kept) > MAX_WORDS) return question > 0 ? kept[1] : kept[0];
  return kept.join(' ');
}
