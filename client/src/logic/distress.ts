import { findPhrase, hasPhrase, tokens } from './normalize';

export type DistressSeverity = 'severe' | 'mild';
export interface Distress { severity: DistressSeverity; symptom: string; phrase: string }

const SEVERE: Record<string, string[]> = {
  'chest pain': ['seene mein dard', 'chhati mein dard', 'seene dard', 'chest mein dard', 'chest pain', 'pain in my chest', 'seene mein bhari'],
  'trouble breathing': ['saans nahi aa', 'saans nahi', 'saans lene mein dikkat', 'dam ghut', 'cant breathe', 'cannot breathe'],
  'a fall': ['gir gayi', 'gir gaya', 'gir padi', 'gir pada', 'i fell', 'fallen down'],
  'a call for help': ['bachao', 'madad karo', 'help me', 'help'],
};
const MILD: Record<string, string[]> = {
  dizzy: ['chakkar', 'sir ghoom', 'dizzy', 'giddy'],
  anxiety: ['ghabrahat', 'ghabra'],
  acidity: ['acidity', 'jalan', 'pet mein gas', 'gas ho'],
  sleep: ['neend nahi', 'nind nahi', 'cant sleep', 'cannot sleep'],
  weakness: ['kamzori', 'weakness', 'tabiyat kharab', 'tabiyat theek nahi', 'tabiyat thik nahi'],
};
/** Words that may sit inside a phrase: "seene mein bahut tez dard". */
const FILLERS = new Set(['bahut', 'bohot', 'thoda', 'thodi', 'tez', 'zyada', 'sa', 'si', 'mere', 'mujhe', 'bhi', 'phir', 'se', 'very']);
const THINGS = ['goli', 'dawai', 'dawa', 'capsule', 'tablet', 'chashma', 'glass'];

function negated(norm: string, phrase: string): boolean {
  if (phrase.includes('nahi')) return false;
  return hasPhrase(norm, `${phrase} nahi`) || hasPhrase(norm, `${phrase} aa nahi`) || hasPhrase(norm, `no ${phrase}`) || hasPhrase(norm, `koi ${phrase} nahi`);
}

/** Reflex route: needs no wake word and no network. Severe wins over mild. */
export function detectDistress(text: string): Distress | null {
  const words = tokens(text);
  // "se" is a filler, except that removing it must never hide a phrase, so check both forms.
  const forms = [words.join(' '), words.filter((w) => !FILLERS.has(w)).join(' ')];
  for (const [severity, table] of [['severe', SEVERE], ['mild', MILD]] as const) {
    for (const norm of forms) {
      for (const [symptom, phrases] of Object.entries(table)) {
        const phrase = phrases.find((p) => hasPhrase(norm, p) && !negated(norm, p));
        if (!phrase) continue;
        // "goli gir gayi" is a dropped tablet, not a fall.
        if (symptom === 'a fall' && THINGS.some((t) => hasPhrase(norm, `${t} ${phrase}`))) continue;
        return { severity, symptom, phrase };
      }
    }
  }
  return null;
}

/** Check every recognition alternative and keep the most serious reading. */
export function worstDistress(texts: string[]): Distress | null {
  const found = texts.map(detectDistress).filter((d): d is Distress => !!d);
  return found.find((d) => d.severity === 'severe') ?? found[0] ?? null;
}

const UNWELL = ['theek nahi', 'accha nahi', 'acchi nahi', 'not fine', 'not ok', 'not good', 'not better', 'waisa hi', 'vaisa hi', 'abhi bhi', 'kharab', 'zyada ho', 'worse', 'same'];

/** Answer to "aap theek hain?" */
export function assessOk(text: string): 'fine' | 'unwell' | 'unclear' {
  const norm = tokens(text).join(' ');
  if (detectDistress(text) || findPhrase(norm, UNWELL)) return 'unwell';
  if (findPhrase(norm, ['theek hoon', 'theek hai', 'theek', 'kuch nahi', 'fine', 'ok', 'okay', 'accha hoon', 'acchi hoon']) || ['haan', 'haan ji', 'yes', 'ji haan'].includes(norm)) return 'fine';
  if (findPhrase(norm, ['nahi', 'no'])) return 'unwell';
  return 'unclear';
}

/** Answer to "ab kaisa lag raha hai?" */
export function assessRecovery(text: string): 'better' | 'worse' | 'unclear' {
  const norm = tokens(text).join(' ');
  if (detectDistress(text) || findPhrase(norm, UNWELL)) return 'worse';
  if (findPhrase(norm, ['behtar', 'theek', 'accha', 'acchi', 'aaram', 'better', 'fine', 'good', 'kam hai', 'kam ho gaya', 'chala gaya'])) return 'better';
  if (findPhrase(norm, ['nahi', 'no'])) return 'worse';
  return 'unclear';
}
