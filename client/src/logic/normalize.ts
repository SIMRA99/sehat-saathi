import { PHRASES, WORDS } from './lexicon';

/** NFC, and treat chandrabindu like anusvara so हाँ and हां are the same word. Strip ZWJ/ZWNJ inside Kannada words. */
const canon = (s: string) => s.normalize('NFC').replace(/ँ/g, 'ं').replace(/[\u200C\u200D]/g, '');

const phraseMap = PHRASES.map(([d, r]) => [canon(d), r] as const);
const wordMap = new Map<string, string>();
const speechMap = new Map<string, string>();
for (const [d, r] of WORDS) {
  if (!wordMap.has(canon(d))) wordMap.set(canon(d), r);
  if (!speechMap.has(r)) speechMap.set(r, d);
}
speechMap.set('bp', 'बी पी');
speechMap.set('saathi', 'साथी');
speechMap.set('mein', 'में');

/** Common Roman spelling variants heard or typed by users. */
const VARIANTS: Record<string, string> = {
  han: 'haan', ha: 'haan', haa: 'haan', hann: 'haan', hmm: 'hmm',
  haanji: 'haan ji', hanji: 'haan ji', haji: 'haan ji', hanjee: 'haan ji',
  nahin: 'nahi', nai: 'nahi', nahee: 'nahi', nhi: 'nahi', nahii: 'nahi',
  lee: 'li', hu: 'hoon', hun: 'hoon', hoo: 'hoon', huu: 'hoon', me: 'mein',
  bad: 'baad', yad: 'yaad', konsi: 'kaunsi', kaunsee: 'kaunsi', konse: 'kaunse',
  golee: 'goli', gooli: 'goli', golia: 'goliyan', goliyaan: 'goliyan', davai: 'dawai', dawaai: 'dawai', davaai: 'dawai', dava: 'dawa',
  chakar: 'chakkar', chakker: 'chakkar', sine: 'seene', seena: 'seene', sans: 'saans', saansh: 'saans', bachaao: 'bachao', bachaoo: 'bachao',
  sathi: 'saathi', saathee: 'saathi', khatm: 'khatam', thori: 'thodi', thora: 'thoda', gai: 'gayi', gyi: 'gayi', gya: 'gaya',
  acha: 'accha', achha: 'accha', achi: 'acchi', achhi: 'acchi', thik: 'theek', thek: 'theek', teek: 'theek',
  ghabrahaat: 'ghabrahat', shuger: 'sugar', shugar: 'sugar', minit: 'minute', minat: 'minute', minutes: 'minute', mins: 'minute', min: 'minute', hr: 'hour', hrs: 'hour',
  choti: 'chhoti', baje: 'baje', nashtaa: 'nashta', naashta: 'nashta', naashte: 'nashte', khane: 'khaane', nahane: 'nahaane',
};

/**
 * English words that speech-to-text writes in Devanagari ("बाय", "चेस्ट पेन", "मेडिसिन"), back to English,
 * so the same word lists catch them. Keyed by the exact spelling, so Hindi words that merely look alike
 * keep their meaning: गुड़ (jaggery) is not गुड (good), and बाई / आई / लो are left alone.
 */
const DEV_ENGLISH: Record<string, string> = Object.fromEntries(([
  ['bye', 'बाय'], ['bye bye', 'बायबाय'], ['hi', 'हाय'], ['hello', 'हेलो हैलो हलो हेल्लो'], ['ok', 'ओके ओकै ओक ओक़े'], ['okay', 'ओकेय'],
  ['thank', 'थैंक थेंक'], ['thanks', 'थैंक्स थेंक्स थैंकस'], ['thank you', 'थैंक्यू थैंकयू थैंकू थेंक्यू'], ['you', 'यू'], ['sorry', 'सॉरी सारी सोरी'],
  ['please', 'प्लीज़ प्लीज'], ['welcome', 'वेलकम'], ['yes', 'यस'], ['good', 'गुड'], ['night', 'नाइट नाईट'], ['morning', 'मॉर्निंग मार्निंग मोर्निंग'],
  ['evening', 'इवनिंग ईवनिंग'], ['how', 'हाउ'], ['are', 'आर'], ['fine', 'फ़ाइन फाइन'], ['take', 'टेक'], ['care', 'केयर'], ['much', 'मच'], ['very', 'वेरी'],
  ['doctor', 'डॉक्टर डाक्टर डोक्टर डॉक्टर'], ['medicine', 'मेडिसिन मेडिसीन मेडिसन मेडीसिन'], ['tablet', 'टैबलेट टेबलेट टेबलट टैबलट'],
  ['capsule', 'कैप्सूल केप्सूल'], ['problem', 'प्रॉब्लम प्रोब्लम प्राब्लम प्रॉबलम'], ['emergency', 'इमरजेंसी इमर्जेंसी एमरजेंसी'],
  ['ambulance', 'एम्बुलेंस एंबुलेंस एम्बुलैंस'], ['chest', 'चेस्ट'], ['pain', 'पेन पैन'], ['heart', 'हार्ट'], ['attack', 'अटैक अटेक'],
  ['hospital', 'हॉस्पिटल हास्पिटल'], ['phone', 'फ़ोन फोन'], ['call', 'कॉल काल'], ['miss', 'मिस'], ['tension', 'टेंशन टेन्शन'],
  ['stress', 'स्ट्रेस'], ['fever', 'फीवर फ़ीवर'], ['headache', 'हेडेक हेडएक हैडेक'], ['weakness', 'वीकनेस'], ['dizzy', 'डिज़ी डिजी'],
  ['breathing', 'ब्रीदिंग'], ['blood', 'ब्लड'], ['pressure', 'प्रेशर प्रैशर'], ['lonely', 'लोनली'], ['sad', 'सैड'], ['help', 'हेल्प'],
  ['report', 'रिपोर्ट'], ['test', 'टेस्ट'], ['dose', 'डोज़ डोज'], ['double', 'डबल'], ['mistake', 'मिस्टेक'], ['time', 'टाइम टाईम'],
] as Array<[string, string]>).flatMap(([en, devs]) => devs.split(' ').map((d) => [canon(d), en] as [string, string])));
/** Short English phrases whose words are also Hindi words on their own ("आई" = came, "सी" as in थोड़ी सी). */
const DEV_ENGLISH_PHRASES: Array<[string, string]> = [['आई एम', 'i am'], ['आई ऍम', 'i am'], ['सी यू', 'see you'], ['गुड बाय', 'good bye'], ['ओके बाय', 'ok bye']].map(([d, r]) => [canon(d), r]);

const VOWELS: Record<string, string> = { अ: 'a', आ: 'aa', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o' };
const MATRAS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ृ': 'ri', 'ं': 'n', 'ः': 'h' };
const CONSONANTS = 'क:k ख:kh ग:g घ:gh ङ:n च:ch छ:chh ज:j झ:jh ञ:n ट:t ठ:th ड:d ढ:dh ण:n त:t थ:th द:d ध:dh न:n प:p फ:ph ब:b भ:bh म:m य:y र:r ल:l व:v श:sh ष:sh स:s ह:h';
const CONSONANT_MAP = new Map(CONSONANTS.split(' ').map((p) => p.split(':') as [string, string]));

/** Rough character-level fallback for Devanagari words missing from the lexicon (names etc). */
export function transliterate(word: string): string {
  const chars = [...word.replace(/़/g, '')];
  let out = '';
  chars.forEach((c, i) => {
    const consonant = CONSONANT_MAP.get(c);
    if (consonant) {
      const next = chars[i + 1];
      const needsVowel = next !== undefined && next !== '्' && !(next in MATRAS && next !== 'ं');
      out += consonant + (needsVowel ? 'a' : '');
    } else out += VOWELS[c] ?? MATRAS[c] ?? (c === '्' ? '' : c);
  });
  return out;
}

const toAsciiDigits = (s: string) =>
  s
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[೦-೯]/g, (d) => String(d.charCodeAt(0) - 0x0CE6));

/** Lowercase, strip punctuation, keep Kannada characters, map Devanagari and spelling variants to one Roman form. */
export function normalize(text: string): string {
  let s = toAsciiDigits(canon(text.toLowerCase()))
    .replace(/['’]/g, '')
    .replace(/[।॥]/g, ' ')
    .replace(/[^a-z0-9\u0900-\u097F\u0C80-\u0CFF]+/g, ' ')
    .trim();
  s = ` ${s} `;
  for (const [dev, roman] of DEV_ENGLISH_PHRASES) s = s.split(` ${dev} `).join(` ${roman} `);
  for (const [dev, roman] of phraseMap) s = s.split(` ${dev} `).join(` ${roman} `);
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/[ऀ-ॿ]/.test(w) ? DEV_ENGLISH[w] ?? wordMap.get(w) ?? transliterate(w) : w))
    .map((w) => VARIANTS[w] ?? w)
    .join(' ');
}

export const tokens = (text: string): string[] => normalize(text).split(' ').filter(Boolean);

/** Whole-word phrase match on already-normalised text. */
export const hasPhrase = (norm: string, phrase: string): boolean => ` ${norm} `.includes(` ${phrase} `);
export const findPhrase = (norm: string, phrases: string[]): string | undefined => phrases.find((p) => hasPhrase(norm, p));

/** Rewrite known Roman Hindi words in Devanagari for a Hindi TTS voice. */
export function toDevanagari(text: string): string {
  return text.replace(/[A-Za-z]+/g, (w) => speechMap.get(w.toLowerCase()) ?? w);
}

const NUMBER_WORDS = ['zero', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhe', 'saat', 'aath', 'nau', 'das', 'gyarah', 'barah', 'terah', 'chaudah', 'pandrah', 'solah', 'satrah', 'atharah', 'unnis', 'bees'];
const ENGLISH = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const EXTRA_NUMBERS: Record<string, number> = {
  char: 4, panch: 5, che: 6, chah: 6, sat: 7, ath: 8, no: -1, pachees: 25, pachis: 25, tees: 30, thirty: 30, chalis: 40, forty: 40,
  pachas: 50, fifty: 50, saath: 60, sixty: 60, sattar: 70, seventy: 70, assi: 80, eighty: 80, nabbe: 90, ninety: 90, sau: 100, hundred: 100,
};
export const KANNADA_HALF_HOURS = new Set([
  'ಒಂದೂವರೆ', 'ಎರಡೂವರೆ', 'ಮೂರೂವರೆ', 'ನಾಲ್ಕೂವರೆ', 'ಐದೂವರೆ', 'ಆರೂವರೆ',
  'ಏಳೂವರೆ', 'ಎಂಟೂವರೆ', 'ಒಂಬತ್ತೂವರೆ', 'ಹತ್ತೂವರೆ', 'ಹನ್ನೊಂದೂವರೆ', 'ಹನ್ನೆರಡೂವರೆ',
  'onduvare', 'eraduvare', 'mooruvare', 'naalkuvare', 'aiduvare', 'aaruvare',
  'eluvare', 'entuvare', 'ombattuvare', 'hattuvare', 'hannonduvare', 'hanneraduvare',
]);
const KANNADA_NUMBERS: Record<string, number> = {
  sonne: 0, ondu: 1, eradu: 2, mooru: 3, muru: 3, naalku: 4, nalku: 4, aidu: 5,
  aaru: 6, elu: 7, yelu: 7, entu: 8, yentu: 8, ombattu: 9, hattu: 10,
  hannondu: 11, hanneradu: 12, hadimooru: 13, hadimuru: 13, hadinaalku: 14, hadinalku: 14,
  hadinaidu: 15, hadinaaru: 16, hadinelu: 17, hadinentu: 18, hattombattu: 19,
  ippattu: 20, ippattaidu: 25, muvattu: 30, moovattu: 30, nalavattu: 40,
  aivattu: 50, aravattu: 60, eppattu: 70, embattu: 80, tombattu: 90, nooru: 100, nuru: 100,
  onduvare: 1, eraduvare: 2, mooruvare: 3, naalkuvare: 4, aiduvare: 5, aaruvare: 6,
  eluvare: 7, entuvare: 8, ombattuvare: 9, hattuvare: 10, hannonduvare: 11, hanneraduvare: 12,
  'ಸೊನ್ನೆ': 0, 'ಒಂದು': 1, 'ಒಂದಕ್ಕೆ': 1, 'ಎರಡು': 2, 'ಎರಡಕ್ಕೆ': 2, 'ಮೂರು': 3, 'ಮೂರಕ್ಕೆ': 3,
  'ನಾಲ್ಕು': 4, 'ನಾಲ್ಕಕ್ಕೆ': 4, 'ಐದು': 5, 'ಐದಕ್ಕೆ': 5, 'ಆರು': 6, 'ಆರಕ್ಕೆ': 6,
  'ಏಳು': 7, 'ಏಳಕ್ಕೆ': 7, 'ಎಂಟು': 8, 'ಎಂಟಕ್ಕೆ': 8, 'ಒಂಬತ್ತು': 9, 'ಒಂಬತ್ತಕ್ಕೆ': 9,
  'ಹತ್ತು': 10, 'ಹತ್ತಕ್ಕೆ': 10, 'ಹನ್ನೊಂದು': 11, 'ಹನ್ನೊಂದಕ್ಕೆ': 11, 'ಹನ್ನೆರಡು': 12, 'ಹನ್ನೆರಡಕ್ಕೆ': 12,
  'ಹದಿಮೂರು': 13, 'ಹದಿನಾಲ್ಕು': 14, 'ಹದಿನೈದು': 15, 'ಹದಿನಾರು': 16, 'ಹದಿನೇಳು': 17, 'ಹದಿನೆಂಟು': 18,
  'ಹತ್ತೊಂಬತ್ತು': 19, 'ಇಪ್ಪತ್ತು': 20, 'ಇಪ್ಪತ್ತೈದು': 25, 'ಮೂವತ್ತು': 30, 'ನಲವತ್ತು': 40,
  'ಐವತ್ತು': 50, 'ಅರವತ್ತು': 60, 'ಎಪ್ಪತ್ತು': 70, 'ಎಂಬತ್ತು': 80, 'ತೊಂಬತ್ತು': 90, 'ನೂರು': 100,
  'ಒಂದೂವರೆ': 1, 'ಎರಡೂವರೆ': 2, 'ಮೂರೂವರೆ': 3, 'ನಾಲ್ಕೂವರೆ': 4, 'ಐದೂವರೆ': 5, 'ಆರೂವರೆ': 6,
  'ಏಳೂವರೆ': 7, 'ಎಂಟೂವರೆ': 8, 'ಒಂಬತ್ತೂವರೆ': 9, 'ಹತ್ತೂವರೆ': 10, 'ಹನ್ನೊಂದೂವರೆ': 11, 'ಹನ್ನೆರಡೂವರೆ': 12,
};

export const isKannadaHalfHour = (token: string): boolean => KANNADA_HALF_HOURS.has(token) || /^\d+ವರೆ$/.test(token);

/** Value of one token: digits, or Hindi/English/Kannada number words. */
export function numberValue(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  const knNumSuffix = /^(\d+)(?:ಕ್ಕೆ|ಗೆ|ನೇ|ರಲ್ಲಿ|ರಿಂದ|ವರೆ)$/.exec(token);
  if (knNumSuffix) return Number(knNumSuffix[1]);
  const i = NUMBER_WORDS.indexOf(token);
  if (i >= 0) return i;
  const j = ENGLISH.indexOf(token);
  if (j >= 0) return j;
  const extra = EXTRA_NUMBERS[token];
  if (extra !== undefined) return extra >= 0 ? extra : null;
  return KANNADA_NUMBERS[token] ?? null;
}

/** First number mentioned in the text. */
export function parseNumber(text: string): number | null {
  for (const t of tokens(text)) {
    const v = numberValue(t);
    if (v !== null) return v;
  }
  return null;
}
