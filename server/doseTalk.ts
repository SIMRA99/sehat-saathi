/**
 * The medicine-time phone call as a short spoken conversation: rule-based, no AI, no Express, no timers.
 * She confirms each dose by voice or keypad; a "yes" is repeated back before it counts as taken.
 * Nothing here gives advice or says "take it now". Every result is kept (in memory only) for the
 * family's app to fetch. This conversation has not yet been tried on a real phone call.
 */
import { randomUUID } from 'node:crypto';
import { escapeXml } from './callTalk';
import { detectDistress } from '../client/src/logic/distress';
import { DEFAULT_CALLBACK_MIN, MAX_CALLBACKS, PURPOSE_LABEL_EN, PURPOSE_LABEL_HI } from '../client/src/logic/doseCall';
import { FOLLOW_UP_MIN, holdDoseLine, isMedicalQuestion, mentionsExtraDose } from '../client/src/logic/dosePolicy';
import { callNow, phonePlaced, safeNow } from '../client/src/logic/escalation';
import { matchIntent, parseYesNo } from '../client/src/logic/intents';
import { toDevanagari } from '../client/src/logic/normalize';

export const DOSE_PATH = '/voice/dose';
export const MAX_TALK_MEDICINES = 6;
export const MAX_TIMES_PER_MEDICINE = 4;
export const MAX_CALL_TIMES = 6;
export const MAX_TURNS = 18;
export const MAX_CHATS = 4;
export const RE_RING_MIN = 5;
export const RE_RING_MAX = 180;
export const SESSION_TTL_MS = 30 * 60 * 1000;
export const RESULT_TTL_MS = 48 * 60 * 60 * 1000;
export const MAX_RESULTS = 50;
const MAX_HEARD = 300;
const MAX_SAID = 200;

export type DoseLang = 'hi' | 'en';
export interface TalkMedicine { name: string; purpose: string; times: number[] }
export interface TalkSettings { lang: DoseLang; elder: string; family: string; medicines: TalkMedicine[] }
export type DoseAnswer = 'taken' | 'later' | 'postponed' | 'unsure' | 'question' | 'unwell' | 'distress' | 'no_answer';
export interface DoseResult {
  id: string;
  at: number;
  day: string;
  time: string;
  medicine: string;
  answer: DoseAnswer;
  said: string;
  reRingMin?: number;
  familyRung?: boolean;
  symptom?: string;
  note?: string;
}
export interface DoseItem { name: string; purpose: string; reRings: number }
export type DoseState = 'ringing' | 'ask' | 'confirm' | 'done';
export interface DoseSession {
  feed: string; phone: string; lang: DoseLang; listen: string; elder: string; family: string;
  day: string; minute: number;
  kind: 'scheduled' | 'manual' | 'rering';
  items: DoseItem[]; index: number; state: DoseState;
  retries: number;
  /** how many times the AI has answered her this call; capped by MAX_CHATS */
  chats: number;
  turns: number;
  results: DoseResult[];
  reRing: { minutes: number; items: DoseItem[] } | null;
  familyRung: boolean;
  expires: number;
}

const hhmm = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

const cleanName = (raw: string, keep: RegExp): string => raw.replace(keep, '').replace(/\s+/g, ' ').trim();

/** Strict: anything malformed or oversized is refused, never trimmed into shape. */
export function sanitizeTalk(raw: unknown): TalkSettings | 'bad_medicines' | 'too_many_times' {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'bad_medicines';
  const r = raw as Record<string, unknown>;
  if (r.lang !== 'hi' && r.lang !== 'en') return 'bad_medicines';
  const person = (v: unknown): string | undefined => {
    if (v === undefined) return '';
    return typeof v === 'string' && v.length <= 40 ? cleanName(v, /[^\p{L}\p{M} ]/gu) : undefined;
  };
  const elder = person(r.elder);
  const family = person(r.family);
  if (elder === undefined || family === undefined) return 'bad_medicines';
  if (!Array.isArray(r.medicines) || r.medicines.length < 1 || r.medicines.length > MAX_TALK_MEDICINES) return 'bad_medicines';
  const medicines: TalkMedicine[] = [];
  for (const m of r.medicines as unknown[]) {
    if (typeof m !== 'object' || m === null || Array.isArray(m)) return 'bad_medicines';
    const { name: rawName, purpose: rawPurpose, times: rawTimes } = m as Record<string, unknown>;
    if (typeof rawName !== 'string' || rawName.length < 1 || rawName.length > 60) return 'bad_medicines';
    const name = cleanName(rawName, /[^\p{L}\p{M}\p{N} .\-+/()]/gu);
    if (!name) return 'bad_medicines';
    if (rawPurpose !== undefined && (typeof rawPurpose !== 'string' || rawPurpose.length > 40)) return 'bad_medicines';
    const purpose = typeof rawPurpose === 'string' ? cleanName(rawPurpose, /[^\p{L}\p{M}\p{N} ]/gu) : '';
    if (!Array.isArray(rawTimes) || rawTimes.length < 1 || rawTimes.length > MAX_TIMES_PER_MEDICINE) return 'bad_medicines';
    const minutes: number[] = [];
    for (const t of rawTimes as unknown[]) {
      const match = typeof t === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t) : null;
      if (!match) return 'bad_medicines';
      minutes.push(Number(match[1]) * 60 + Number(match[2]));
    }
    medicines.push({ name, purpose, times: [...new Set(minutes)].sort((a, b) => a - b) });
  }
  const settings: TalkSettings = { lang: r.lang, elder, family, medicines };
  return talkTimes(settings).length > MAX_CALL_TIMES ? 'too_many_times' : settings;
}

export const talkTimes = (t: TalkSettings): number[] => [...new Set(t.medicines.flatMap((m) => m.times))].sort((a, b) => a - b);

export const itemsAt = (t: TalkSettings, minute: number): DoseItem[] =>
  t.medicines.filter((m) => m.times.includes(minute)).map((m) => ({ name: m.name, purpose: m.purpose, reRings: 0 }));

/** The speech language given to Plivo's GetInput. One place, so it can be changed when Plivo's list is confirmed.
 *  Hindi calls listen with en-IN unless told otherwise: a language Plivo does not accept makes the whole answer
 *  invalid and the call silent, and the keypad works in any language. */
export function listenLanguage(lang: DoseLang, hindiListen = 'en-IN'): string {
  return lang === 'hi' ? hindiListen : 'en-IN';
}

/** DAILY_CALL_LISTEN_HI from the environment: accepted only if it looks like "hi-IN"; otherwise en-IN. */
export function readHindiListen(raw: string | undefined): string {
  const s = raw?.trim() ?? '';
  return /^[a-z]{2}-[A-Z]{2}$/.test(s) ? s : 'en-IN';
}

export class SessionStore {
  private items = new Map<string, DoseSession>();
  constructor(private now: () => number) {}
  add(init: Pick<DoseSession, 'feed' | 'phone' | 'lang' | 'listen' | 'elder' | 'family' | 'day' | 'minute' | 'kind' | 'items'>): { token: string; session: DoseSession } {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expires <= t) this.items.delete(k);
    const token = randomUUID();
    const session: DoseSession = {
      ...init, state: 'ringing', index: 0, retries: 0, chats: 0, turns: 0, results: [], reRing: null, familyRung: false, expires: t + SESSION_TTL_MS,
    };
    this.items.set(token, session);
    return { token, session };
  }
  get(token: string): DoseSession | undefined {
    const s = this.items.get(token);
    return s && s.expires > this.now() ? s : undefined;
  }
}

/** Results waiting for the family's app. Memory only. */
export class FeedStore {
  private feeds = new Map<string, { phone: string; results: DoseResult[] }>();
  constructor(private now: () => number = Date.now) {}
  open(phone: string): string {
    for (const [id, f] of this.feeds) if (f.phone === phone) this.feeds.delete(id);
    const id = randomUUID();
    this.feeds.set(id, { phone, results: [] });
    return id;
  }
  has(feed: string): boolean { return this.feeds.has(feed); }
  push(feed: string, r: DoseResult): void {
    const f = this.feeds.get(feed);
    if (!f) return;
    f.results.push(r);
    const cutoff = this.now() - RESULT_TTL_MS;
    f.results = f.results.filter((x) => x.at >= cutoff).slice(-MAX_RESULTS);
  }
  take(feed: string): DoseResult[] | undefined {
    const f = this.feeds.get(feed);
    if (!f) return undefined;
    const out = f.results;
    f.results = [];
    return out;
  }
  close(feed: string): void { this.feeds.delete(feed); }
}

type Lang = 'en-IN' | 'hi-IN';
const HEAD = '<?xml version="1.0" encoding="UTF-8"?><Response>';
const HANGUP_XML = `${HEAD}<Hangup/></Response>`;

const speak = (lang: DoseLang, text: string): string =>
  `<Speak voice="${lang === 'hi' ? 'Polly.Aditi' : 'Polly.Raveena'}" language="${lang === 'hi' ? 'hi-IN' : 'en-IN'}">${escapeXml(text)}</Speak>`;

/** Every prompt line comes before GetInput so she hears it even if listening fails. */
function listening(s: DoseSession, token: string, base: string, lines: string[]): string {
  const url = escapeXml(`${base}${DOSE_PATH}/${token}/turn`);
  const now = s.lang === 'hi' ? 'अब बताइए।' : 'Please answer now.';
  return `${HEAD}${lines.map((l) => speak(s.lang, l)).join('')}`
    + `<GetInput action="${url}" method="POST" inputType="dtmf speech" numDigits="1" language="${s.listen}" executionTimeout="15" speechEndTimeout="auto" redirect="true" log="false">`
    + `${speak(s.lang, now)}</GetInput><Redirect method="POST">${url}</Redirect></Response>`;
}

const finalXml = (s: DoseSession, lines: string[]): string => `${HEAD}${lines.map((l) => speak(s.lang, l)).join('')}<Hangup/></Response>`;

const has = (o: Record<string, string>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function words(s: DoseSession) {
  const en = s.lang === 'en';
  const L: Lang = en ? 'en-IN' : 'hi-IN';
  const pick = (e: string, h: string) => (en ? e : h);
  const elder = en ? s.elder : toDevanagari(s.elder);
  const family = en ? s.family : toDevanagari(s.family);
  const med = (i: DoseItem): string => {
    const p = i.purpose.toLowerCase();
    const label = !p || p === 'other' ? '' : has(en ? PURPOSE_LABEL_EN : PURPOSE_LABEL_HI, p) ? (en ? PURPOSE_LABEL_EN : PURPOSE_LABEL_HI)[p] : i.purpose;
    // A medicine the family simply named "BP" is not called "BP, for BP".
    const same = [p, label.toLowerCase()].includes(i.name.toLowerCase());
    if (same) return en ? `${i.name} medicine` : `${label} की दवाई`;
    return en ? (label ? `${i.name}, for ${label}` : i.name) : (label ? `${label} की दवाई ${i.name}` : `दवाई ${i.name}`);
  };
  const when = (n: number) => (en ? (n === 30 ? 'half an hour' : n === 60 ? 'one hour' : `${n} minutes`) : (n === 30 ? 'आधे घंटे' : n === 60 ? 'एक घंटे' : `${n} मिनट`));
  return {
    L, elder, family,
    greet: elder ? pick(`Namaste ${elder}. This is Sehat Saathi.`, `नमस्ते ${elder}। मैं सेहत साथी बोल रही हूँ।`) : pick('Namaste. This is Sehat Saathi.', 'नमस्ते। मैं सेहत साथी बोल रही हूँ।'),
    time: (i: DoseItem) => s.kind === 'scheduled' ? pick(`It is time for your ${med(i)}.`, `आपकी ${med(i)} का समय हो गया है।`)
      : s.kind === 'manual' ? pick(`I am calling about your ${med(i)}.`, `मैं आपकी ${med(i)} के बारे में फ़ोन कर रही हूँ।`)
        : pick(`I am ringing again about your ${med(i)}.`, `मैं आपकी ${med(i)} के बारे में फिर से फ़ोन कर रही हूँ।`),
    next: (i: DoseItem) => pick(`Next, your ${med(i)}.`, `अब आपकी ${med(i)}।`),
    ask: pick('Have you taken it? Say yes, or press 1. For later, press 2. If you do not remember, press 3.', 'क्या आपने यह ले ली है? हाँ बोलिए, या 1 दबाइए। बाद में लेनी हो तो 2 दबाइए। याद न हो तो 3 दबाइए।'),
    askAgain: (n: string) => pick(`Sorry, I did not catch that. If you have taken your ${n}, press 1. If not yet, press 2. If you do not remember, press 3.`, `माफ़ कीजिए, मैं समझ नहीं पाई। अगर ${n} ले ली है तो 1 दबाइए। अभी नहीं ली तो 2 दबाइए। याद नहीं है तो 3 दबाइए।`),
    confirm: (n: string) => pick(`So you have taken your ${n}, is that right? Say yes, or press 1. For no, press 2.`, `तो आपने ${n} ले ली है, ठीक है ना? हाँ बोलिए, या 1 दबाइए। नहीं के लिए 2 दबाइए।`),
    confirmAgain: (n: string) => pick(`Sorry, I did not catch that. If you have taken your ${n}, press 1. If you have not, press 2.`, `माफ़ कीजिए, मैं समझ नहीं पाई। अगर ${n} ले ली है तो 1 दबाइए। नहीं ली तो 2 दबाइए।`),
    taken: (n: string) => pick(`Very good. I have noted that you have taken your ${n}.`, `बहुत अच्छा। मैंने नोट कर लिया है कि आपने ${n} ले ली है।`),
    notNoted: pick('All right. I have not noted it as taken.', 'ठीक है। मैंने इसे ली हुई नहीं लिखा है।'),
    ringAgain: (n: number) => pick(`All right. I will ring you again in ${when(n)}.`, `ठीक है। मैं ${when(n)} बाद फिर फ़ोन करूँगी।`),
    postponed: (n: string) => pick(`I have already rung you twice more about your ${n} today, so I will not ring again for it.`, `आज ${n} के लिए मैं दो बार और फ़ोन कर चुकी हूँ, इसलिए इसके लिए अब फ़ोन नहीं करूँगी।`),
    unsure: [pick('That is okay.', 'कोई बात नहीं।'), holdDoseLine(L)],
    question: [pick('I cannot answer health or medicine questions on this call.', 'सेहत या दवाई के सवाल का जवाब मैं इस कॉल पर नहीं दे सकती।'), holdDoseLine(L)],
    unwell: pick('I am sorry you are not feeling well. I cannot give health advice. If it gets worse, please call 108 or 112.', 'मुझे अफ़सोस है कि आपकी तबीयत ठीक नहीं है। मैं सेहत की सलाह नहीं दे सकती। अगर तबीयत और बिगड़े तो 108 या 112 पर फ़ोन कीजिए।'),
    noted: family
      ? pick(`I have noted it. ${family} will see it in the app.`, `मैंने नोट कर लिया है। ${family} इसे ऐप में देख लेंगे।`)
      : pick('I have noted it. Your family will see it in the app.', 'मैंने नोट कर लिया है। आपके घरवाले इसे ऐप में देख लेंगे।'),
    noAnswer: pick('I could not hear you, so I have not noted anything as taken.', 'मैं आपकी बात सुन नहीं पाई, इसलिए मैंने कुछ भी ली हुई नहीं लिखा है।'),
    ending: pick('I am ending this call now so that you can phone 108 or 112.', 'मैं यह कॉल अभी रख रही हूँ, ताकि आप 108 या 112 पर फ़ोन कर सकें।'),
    goodbye: pick('That is all. Thank you. Namaste.', 'बस इतना ही। धन्यवाद। नमस्ते।'),
    yourFamily: pick('your family', 'आपके घरवालों'),
  };
}

export function doseOpening(s: DoseSession, token: string, base: string): string {
  const w = words(s);
  s.state = 'ask';
  return listening(s, token, base, [w.greet, w.time(s.items[0]), w.ask]);
}

const cleanSpeech = (raw: unknown, max: number): string =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

type Act = { kind: 'taken' | 'yes' | 'unsure' | 'unclear' } | { kind: 'later' | 'no'; minutes: number };

export async function doseTurn(
  s: DoseSession, token: string, base: string, input: { speech: string; digits: string }, now: number,
  ringFamily: (() => Promise<boolean>) | null,
  talk?: (heard: string, s: DoseSession) => Promise<string | null>,
): Promise<{ xml: string; done: boolean }> {
  if (s.state !== 'ask' && s.state !== 'confirm') return { xml: HANGUP_XML, done: true };
  const w = words(s);
  const text = cleanSpeech(input.speech, MAX_HEARD);
  const digit = /^[0-9]/.test(input.digits) ? input.digits[0] : '';
  const said = text.slice(0, MAX_SAID);
  const current = () => s.items[s.index];

  const push = (item: DoseItem, answer: DoseAnswer, extra: Partial<DoseResult> = {}) => {
    s.results.push({ id: randomUUID(), at: now, day: s.day, time: hhmm(s.minute), medicine: item.name, answer, said, ...extra });
  };
  const end = (lines: string[]) => {
    s.state = 'done';
    return { xml: finalXml(s, lines), done: true };
  };
  const noAnswer = (note: string) => {
    for (const item of s.items.slice(s.index)) push(item, 'no_answer', { note });
    return end([w.noAnswer, w.noted, w.goodbye]);
  };
  const next = (lines: string[]) => {
    s.index++;
    s.retries = 0;
    if (s.index < s.items.length) {
      s.state = 'ask';
      return { xml: listening(s, token, base, [...lines, w.next(current()), w.ask]), done: false };
    }
    return end([...lines, w.goodbye]);
  };

  s.turns++;
  if (s.turns > MAX_TURNS) return noAnswer('The call reached its turn limit');

  const intent = text ? matchIntent(text) : null;

  if (text) {
    const d = detectDistress(text);
    if (d?.severity === 'severe') {
      let rung = false;
      if (ringFamily) {
        try { rung = await ringFamily(); } catch { rung = false; }
      }
      s.familyRung = rung;
      push(current(), 'distress', { symptom: d.symptom, familyRung: rung });
      return end([
        ...callNow(d.symptom, w.elder, w.L), safeNow(d.symptom, w.L),
        ...(rung ? [phonePlaced(w.family || w.yourFamily, w.L)] : [w.noted]),
        ...callNow(d.symptom, w.elder, w.L), w.ending,
      ]);
    }
    if (d?.severity === 'mild') {
      push(current(), 'unwell', { symptom: d.symptom });
      return end([w.unwell, w.noted, w.goodbye]);
    }
  }

  if (text && digit === '' && intent) {
    const isQuestion = mentionsExtraDose(text)
      || (isMedicalQuestion(text) && !(intent.intent === 'TAKEN' && intent.explicit) && intent.intent !== 'UNSURE');
    if (isQuestion) {
      push(current(), 'question');
      return end([...w.question, w.noted, w.goodbye]);
    }
  }

  let act: Act;
  if (s.state === 'ask') {
    if (digit) act = digit === '1' ? { kind: 'taken' } : digit === '2' ? { kind: 'later', minutes: DEFAULT_CALLBACK_MIN } : digit === '3' ? { kind: 'unsure' } : { kind: 'unclear' };
    else if (!intent) act = { kind: 'unclear' };
    else if (intent.intent === 'TAKEN') act = { kind: 'taken' };
    else if (intent.intent === 'UNSURE') act = { kind: 'unsure' };
    else if (['NOT_TAKEN', 'FORGOT', 'LATER'].includes(intent.intent)) act = { kind: 'later', minutes: intent.extracted.minutes ?? DEFAULT_CALLBACK_MIN };
    else if (intent.intent === 'TAKING_NOW' || intent.intent === 'OK') act = { kind: 'later', minutes: FOLLOW_UP_MIN };
    else act = { kind: 'unclear' };
  } else if (digit) {
    act = digit === '1' ? { kind: 'yes' } : digit === '2' ? { kind: 'no', minutes: DEFAULT_CALLBACK_MIN } : digit === '3' ? { kind: 'unsure' } : { kind: 'unclear' };
  } else if (!intent) {
    act = { kind: 'unclear' };
  } else if (intent.intent === 'UNSURE') {
    act = { kind: 'unsure' };
  } else if (intent.intent === 'TAKING_NOW') {
    // "Yes, I am taking it now" is not yet taken, whatever else the sentence says.
    act = { kind: 'no', minutes: FOLLOW_UP_MIN };
  } else if (['NOT_TAKEN', 'LATER', 'FORGOT'].includes(intent.intent) || parseYesNo(text) === 'no') {
    act = { kind: 'no', minutes: intent.extracted.minutes ?? DEFAULT_CALLBACK_MIN };
  } else if (parseYesNo(text) === 'yes' || intent.intent === 'TAKEN') {
    act = { kind: 'yes' };
  } else {
    act = { kind: 'unclear' };
  }

  const name = current().name;
  switch (act.kind) {
    case 'taken':
      s.state = 'confirm';
      s.retries = 0;
      return { xml: listening(s, token, base, [w.confirm(name)]), done: false };
    case 'yes':
      push(current(), 'taken');
      return next([w.taken(name)]);
    case 'later':
    case 'no': {
      const minutes = Math.min(RE_RING_MAX, Math.max(RE_RING_MIN, Math.round(act.minutes)));
      const again: DoseItem[] = [];
      let currentPostponed = false;
      s.items.slice(s.index).forEach((item, i) => {
        if (item.reRings >= MAX_CALLBACKS) {
          push(item, 'postponed', { note: 'She asked for later again after two ring-agains' });
          if (i === 0) currentPostponed = true;
        } else {
          push(item, 'later', { reRingMin: minutes });
          again.push({ ...item, reRings: item.reRings + 1 });
        }
      });
      if (again.length) s.reRing = { minutes, items: again };
      return end([
        ...(act.kind === 'no' ? [w.notNoted] : []),
        ...(again.length ? [w.ringAgain(minutes)] : []),
        ...(currentPostponed ? [w.postponed(name), w.noted] : []),
        w.goodbye,
      ]);
    }
    case 'unsure':
      push(current(), 'unsure');
      return next([...w.unsure, w.noted]);
    default:
      // Small talk gets an answer, then the waiting dose is asked again. It is not a failed try.
      // Health and extra-dose words never reach the AI, even when the rules found no intent in them.
      if (talk && text && !digit && s.chats < MAX_CHATS && !mentionsExtraDose(text) && !isMedicalQuestion(text)) {
        s.chats++;
        let line: string | null = null;
        try { line = await talk(text, s); } catch { line = null; }
        line = typeof line === 'string' ? line.trim() : null;
        if (line) return { xml: listening(s, token, base, [line, s.state === 'confirm' ? w.confirmAgain(name) : w.askAgain(name)]), done: false };
      }
      if (s.retries < 1) {
        s.retries++;
        return { xml: listening(s, token, base, [s.state === 'confirm' ? w.confirmAgain(name) : w.askAgain(name)]), done: false };
      }
      return noAnswer(s.state === 'confirm' ? 'No clear reply to the repeat-back' : 'No clear answer');
  }
}

/** For a call that ended without reaching 'done': never picked up, or she put the phone down half way. */
export function doseHangup(s: DoseSession, now: number): void {
  if (s.state === 'done') return;
  const note = s.state === 'ringing' ? 'The call was not picked up' : 'The call ended before she answered';
  // Cut half way through: ring again at once about what was not answered, within the usual ring-again limit.
  const again = s.state === 'ringing' ? [] : s.items.slice(s.index).filter((item) => item.reRings < MAX_CALLBACKS);
  if (again.length) s.reRing = { minutes: 0, items: again.map((item) => ({ ...item, reRings: item.reRings + 1 })) };
  for (const item of s.items.slice(s.index)) {
    if (again.includes(item)) continue;
    s.results.push({ id: randomUUID(), at: now, day: s.day, time: hhmm(s.minute), medicine: item.name, answer: 'no_answer', said: '', note });
  }
  s.state = 'done';
}
