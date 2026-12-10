/**
 * Which language did she just speak? Saathi answers in that one, for the whole reply.
 * A greeting or a filler on its own ("hello", "haan", "ok") is never a switch, and when the words do
 * not clearly show a language the answer is null: keep the current one.
 */
import type { Elder } from '../store/types';

export type SpokenLanguage = Elder['language'];

const set = (words: string) => new Set(words.split(' '));
/** Said in every language, or only calling Saathi. */
const FILLERS = set('hello hi hey ok okay yes no haan ha ji hmm accha acha theek thik saathi sathi beta amma appa madam sir please thanks thank bp sugar tablet doctor हां हा जी ठीक साथी बेटा अम्मा हेलो ओके ಸರಿ ಹೌದು ಸಾಥಿ ಅಮ್ಮ ಹಲೋ');
/** Hindi and Kannada are often written in English letters by speech-to-text. */
const ROMAN_HINDI = set('hai hain hoon nahi kya kyun kaise kab mera meri mere mujhe maine main aap tum kar karo raha rahi rahe gaya gayi liya li loon lena goli dawai dard ho tha thi aaj kal abhi baad pehle ka ki ke se mein bahut thoda batao bataiye kuch bhi aur chahiye lagta lag');
const ROMAN_KANNADA = set('nanage nanna naanu neevu ide illa agide aagide enu yenu hege yaavaga beku beda maatre matre oota aayitu aytu iddene guttu helu heli swalpa tumba');
/** Everyday English words that are not also Roman Hindi or Kannada ("to", "me", "do", "the" and "is" are shared, so they are left out). */
const ENGLISH = set('i am are you your my what when where why how can could should would will did does have has had not it this that feeling tell talk want need today tomorrow morning night took taken take medicine good fine very little with about there here know baby child someone properly breathe unconscious and he she his her father mother wife husband son daughter pain anymore live dont cant cannot which who real robot chest breathing please everyone now from again call stop');

export function detectLanguage(text: string): SpokenLanguage | null {
  const words = text.toLowerCase().replace(/['’]/g, '').split(/[^a-zऀ-ॿಀ-೿]+/).filter((w) => w && !FILLERS.has(w));
  if (words.length < 2) return null;
  const kannada = words.filter((w) => /[ಀ-೿]/.test(w)).length;
  const hindi = words.filter((w) => /[ऀ-ॿ]/.test(w)).length;
  if (kannada * 2 > words.length) return 'kn-IN';
  if (hindi * 2 > words.length) return 'hi-IN';
  if (kannada || hindi) return null;
  const count = (list: Set<string>) => words.filter((w) => list.has(w)).length;
  const hi = count(ROMAN_HINDI);
  const kn = count(ROMAN_KANNADA);
  const en = count(ENGLISH);
  if (kn >= 2 && kn > hi && kn > en) return 'kn-IN';
  if (hi >= 2 && hi > en) return 'hi-IN';
  // English needs two clear markers and nothing Hindi or Kannada: one borrowed word must not switch.
  if (en >= 2 && !hi && !kn) return 'en-IN';
  return null;
}
