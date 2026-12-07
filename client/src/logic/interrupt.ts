/**
 * What to do when something is heard while Saathi is talking. Pure functions: no mic, no timers.
 *
 * The microphone hears Saathi too, so her words are cut out first and only what is left counts.
 * Partial transcripts are messy: they may only decide whether to stop talking (`stopReason`).
 * Everything that is said or recorded comes from a final transcript (`classifyInterruption`).
 */
import type { Belief, ProtectedItem } from '../store/types';
import { detectDistress } from './distress';
import { matchIntent, parseYesNo } from './intents';
import { normalize, parseNumber, toDevanagari, tokens } from './normalize';

/**
 * echo: only Saathi's own voice. backchannel: "hmm", "accha": keep talking. affirm: a bare "haan".
 * stop: "ruko", "ek minute". distress: stop at once. content: a correction or a new topic.
 */
export type InterruptKind = 'echo' | 'backchannel' | 'affirm' | 'stop' | 'distress' | 'content';
export interface Interruption {
  kind: InterruptKind;
  /** her words, with Saathi's cut out */
  text: string;
  /** Saathi's words were mixed in with hers */
  mixed: boolean;
}

const norm = (words: string[]) => words.map(normalize).filter(Boolean);
const BACKCHANNEL = new Set(norm(['hmm', 'hm', 'hmmm', 'हम्म', 'mm', 'mmm', 'um', 'umm', 'uh', 'huh', 'oh', 'ooh', 'accha', 'ok', 'okay', 'ओके', 'theek', 'hai', 'ji', 'हूँ', 'ಸರಿ', 'ಆಯ್ತು']));
const AFFIRM = new Set(norm(['haan', 'yes', 'yeah', 'yup', 'bilkul', 'sahi', 'correct', 'ಹೌದು', 'ಹೌದ್ರಿ', 'ಹೂಂ', 'ಹೂ', 'haudu', 'houdu']));
/** Words that may sit around any of these without changing the meaning. */
const FILLER = new Set(norm(['beta', 'saathi', 'amma', 'are', 'arre', 'zara', 'ज़रा', 'please', 'na', 'to', 'toh', 'abhi', 'thoda', 'karo', 'kijiye']));
const STOP = norm([
  'ruko', 'ruk jao', 'ruk jaiye', 'ruk ja', 'rukiye', 'रुकिए', 'ruk', 'thehro', 'ठहरो', 'ठहरिए', 'ek minute', 'ek second', 'एक सेकंड', 'do minute', 'ek min', 'ek sec',
  'one minute', 'one second', 'wait a minute', 'wait', 'वेट', 'just a moment', 'hold on', 'stop', 'chup ho jao', 'chup', 'bas', 'mat bolo', 'suno', 'suniye', 'सुनिए',
  'ನಿಲ್ಲಿ', 'ನಿಲ್ಲಿಸಿ', 'ತಡಿ', 'ತಾಳಿ', 'ಒಂದು ನಿಮಿಷ', 'nilli', 'ondu nimisha',
]).sort((a, b) => b.split(' ').length - a.split(' ').length);

const quiet = (t: string) => BACKCHANNEL.has(t) || FILLER.has(t);

/** "ruko", "haan ek minute": a request to stop, and nothing else besides. */
export function isStopRequest(text: string): boolean {
  let s = ` ${normalize(text)} `;
  let found = false;
  for (const phrase of STOP) {
    while (s.includes(` ${phrase} `)) {
      found = true;
      s = s.replace(` ${phrase} `, ' ');
    }
  }
  return found && s.split(' ').filter(Boolean).every((t) => quiet(t) || AFFIRM.has(t));
}

/** A yes with nothing else in it: "haan", "haan ji", "yes". */
export function isBareYes(text: string): boolean {
  const words = tokens(text);
  return words.some((t) => AFFIRM.has(t)) && words.every((t) => AFFIRM.has(t) || quiet(t));
}

/** Echoed words in a row needed before they are cut out: shorter overlaps are often her own words. */
const MIN_RUN = 3;

/** Which of the heard tokens are Saathi's own sentence coming back through the microphone. */
function echoed(heard: string[], spoken: string[]): boolean[] {
  const covered = heard.map(() => false);
  if (!heard.length || !spoken.length) return covered;
  // All of it is one stretch of what Saathi is saying, however short.
  if (` ${spoken.join(' ')} `.includes(` ${heard.join(' ')} `)) return heard.map(() => true);
  const same = (i: number, j: number) => i < heard.length && j < spoken.length && heard[i] === spoken[j];
  for (let i = 0; i < heard.length; i++) {
    for (let j = 0; j < spoken.length; j++) {
      if (!same(i, j)) continue;
      let a = i;
      let b = j;
      let matches = 1;
      for (;;) {
        // Speech-to-text may mishear, drop or add one word in the middle of a long echo.
        const step = same(a + 1, b + 1) ? [1, 1]
          : matches >= 2 ? [[2, 2], [1, 2], [2, 1]].find(([x, y]) => same(a + x, b + y)) : undefined;
        if (!step) break;
        a += step[0];
        b += step[1];
        matches++;
      }
      if (matches >= MIN_RUN) covered.fill(true, i, a + 1);
    }
  }
  return covered;
}

/** Cut Saathi's words out of what was heard, keeping her words as they were written. */
export function stripEcho(heard: string, spoken: string): { text: string; mixed: boolean; heard: string[]; covered: boolean[] } {
  const words = heard.split(/\s+/).filter(Boolean).map((raw) => ({ raw, parts: tokens(raw) }));
  const flat = words.flatMap((w) => w.parts);
  const covered = echoed(flat, tokens(spoken));
  let at = 0;
  const kept = words.filter((w) => {
    const from = at;
    at += w.parts.length;
    return covered.slice(from, at).some((c) => !c);
  });
  return { text: kept.map((w) => w.raw).join(' '), mixed: covered.some(Boolean) && kept.length > 0, heard: flat, covered };
}

/** Sort out a final transcript heard while Saathi was talking. `spoken` is what Saathi was saying. */
export function classifyInterruption(heard: string, spoken: string): Interruption {
  const strip = stripEcho(heard, spoken);
  const { text, mixed } = strip;
  const result = (kind: InterruptKind, words = text): Interruption => ({ kind, text: words, mixed });
  if (detectDistress(text)) return result('distress');
  const whole = detectDistress(heard);
  // Distress words that are not clearly part of Saathi's own sentence are taken as hers.
  if (whole && whole.phrase.split(' ').some((p) => strip.heard.some((t, i) => t === p && !strip.covered[i]))) return result('distress', heard);

  const words = tokens(text);
  if (!words.length) return result('echo', '');
  if (isStopRequest(text)) return result('stop');
  // A messy echo: nearly every word is one Saathi is saying, only not in order.
  const said = new Set(tokens(spoken));
  if (words.length >= 4 && words.filter((t) => said.has(t)).length / words.length >= 0.7) return result('echo', '');
  if (isBareYes(text)) return result('affirm');
  if (words.every(quiet)) return result('backchannel');
  // One stray word with no meaning of its own is noise, or a misheard bit of the echo.
  if (words.length === 1 && matchIntent(text).intent === 'UNKNOWN' && parseNumber(text) === null && parseYesNo(text) === null) return result('backchannel');
  return result('content');
}

/**
 * Should Saathi stop talking, judging by a partial transcript? Words Saathi is saying never count,
 * and neither does a bare "haan" or "hmm". Returns why, or null to carry on.
 */
export function stopReason(partial: string, spoken: string): 'distress' | 'stop' | 'content' | null {
  const said = new Set(tokens(spoken));
  const words = [...new Set(tokens(partial))];
  const novel = words.filter((t) => !said.has(t));
  if (!novel.length) return null;
  const distress = detectDistress(partial);
  if (distress && distress.phrase.split(' ').some((t) => !said.has(t))) return 'distress';
  const own = novel.join(' ');
  if (isStopRequest(partial) || isStopRequest(own)) return 'stop';
  const real = novel.filter((t) => !quiet(t) && !AFFIRM.has(t));
  return real.length >= 2 && real.length / words.length >= 0.4 ? 'content' : null;
}

/** Words to bias speech recognition towards: her medicines, her names for them, and who she talks about. */
export function speechKeyterms(p: ProtectedItem, beliefs: Belief[]): string[] {
  const learned = beliefs.filter((b) => b.key.startsWith('name.')).map((b) => b.value);
  const terms = [
    ...p.medicines.flatMap((m) => [m.name, m.description]),
    ...learned,
    ...p.settings.wakeWord.split(','),
    p.contacts.family.name,
  ].map((t) => t.trim()).filter(Boolean);
  const both = p.elder.language === 'hi-IN' ? terms.flatMap((t) => [t, toDevanagari(t)]) : terms;
  return [...new Set(both.map((t) => t.slice(0, 64)))].slice(0, 50);
}
