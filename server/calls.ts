/**
 * Real phone calls in an emergency, through Plivo or Twilio.
 *
 * The numbers live only in the server's environment. The browser can ask for "family", "guardian" or
 * "helpline", never for a number, so a public link cannot be used to ring strangers. Emergency
 * services are never dialled from here.
 *
 * Plivo reads the call's words from a web address on this server, so it works only where the app has
 * a public https address (the deployed app). With the emergency details from the app, a Plivo call is a
 * conversation: Saathi tells the person what happened and answers their questions (callTalk.ts).
 * Twilio takes the words in the request (the short alert only); a trial account refuses them and
 * plays its own sample message instead.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { createDailyCap, createRateLimiter, readLimit, sameOriginOnly } from './security';
import { answerFor, EMPTY_XML, incomingOpeningXml, INTERIM_PATH, listenXml, openingXml, sanitizeBrief, speakOnlyXml, TalkStore, talkTurn, TURN_PATH, wordsKey, type CallBrief, type TalkSession } from './callTalk';
import { detectDistress } from '../client/src/logic/distress';
import { readConfig } from './llm';
import { indianMobile } from './fastTrack';
import { PLAIN_VOICE, type CallVoice } from './callVoice';

export const CALL_ROLES = ['family', 'guardian', 'helpline'] as const;
export type CallRole = (typeof CALL_ROLES)[number];

export type CallConfig = {
  numbers: Partial<Record<CallRole, string>>;
  /** Rung in an emergency heard on a phone call when the saved contacts are the ones on the line. The app never rings it. */
  backup?: string;
} & (
  | { provider: 'twilio'; accountSid: string; authToken: string; from: string }
  | { provider: 'plivo'; authId: string; authToken: string; from: string; publicUrl: string }
);

/** A trial account refuses our own words; this Twilio sample still makes the phone ring. */
export const TRIAL_TEMPLATE_URL = 'https://webhooks.twilio.com/v1/Voice/Template/voice_text_to_speech';
/** The same person is not rung twice within this time. */
export const CALL_COOLDOWN_MS = 2 * 60 * 1000;
/** How long Plivo may come back for a call's words (it retries a failed fetch). */
const ANSWER_TTL_MS = 15 * 60 * 1000;
export const ANSWER_PATH = '/voice/answer';
/** Where the calling number sends anyone who rings it back. */
export const INCOMING_PATH = '/voice/incoming';
export const HANGUP_PATH = '/voice/hangup';
const EMERGENCY_NUMBERS = new Set(['100', '101', '102', '108', '112', '14416']);

/**
 * Who is rung when emergency words are heard on a phone call: every saved contact except the person
 * already on the line. When the family phone is the one on the line, the backup number stands in for it,
 * so two people who look after each other each get the other's call. No number is rung twice.
 */
export function otherContacts(numbers: CallConfig['numbers'] | undefined, onCall: string | undefined, backup?: string): Array<{ role: 'family' | 'guardian' | 'backup'; to: string }> {
  const out: Array<{ role: 'family' | 'guardian' | 'backup'; to: string }> = [];
  const add = (role: 'family' | 'guardian' | 'backup', to: string | undefined) => {
    if (to && to !== onCall && !out.some((o) => o.to === to)) out.push({ role, to });
  };
  add('family', numbers?.family);
  add('guardian', numbers?.guardian);
  if (!out.some((o) => o.role === 'family')) add('backup', backup);
  return out;
}

/**
 * A saved contact who phones in is usually asking about her ("did she have chest pain today?"), and
 * that is answered from the record. Only words about the caller themselves are taken as an emergency.
 */
const SOMEONE_ELSE = /\b(she|he|her|him|his|hers|they|them|their|amma|ammi|maa|mummy|mom|mum|mother|papa|dad|father|appa|nani|dadi|nana|dada|grandmother|grandfather|unhe|unhen|unko|unka|unki|unke|woh|vo|inhe|inko)\b|उन्हें|उनको|उनका|उनकी|उनके|अम्मा|माँ|मां|मम्मी|पापा|वह|वो/i;
export function aboutSomeoneElse(text: string, elder?: string): boolean {
  if (SOMEONE_ELSE.test(text)) return true;
  const name = elder?.trim().toLowerCase();
  return !!name && text.toLowerCase().includes(name);
}

/** "+91 98765-43210" -> "+919876543210"; anything that is not a full international number is refused. */
export function phoneNumber(raw: string | undefined): string | undefined {
  const s = raw?.replace(/[\s()-]/g, '') ?? '';
  if (!/^\+\d{8,15}$/.test(s) || EMERGENCY_NUMBERS.has(s.slice(1))) return undefined;
  return s;
}

/** The app's own public address: PUBLIC_URL, or the one Render sets. Only https counts. */
export function publicUrl(env: Record<string, string | undefined>): string | undefined {
  const raw = (env.PUBLIC_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || '').replace(/\/+$/, '');
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !/^(localhost|127\.|0\.0\.0\.0)/.test(u.hostname) ? `${u.origin}${u.pathname.replace(/\/+$/, '')}` : undefined;
  } catch {
    return undefined;
  }
}

export function readCallConfig(env: Record<string, string | undefined>): CallConfig | null {
  const numbers: CallConfig['numbers'] = {};
  for (const role of CALL_ROLES) {
    const n = phoneNumber(env[`CALL_${role.toUpperCase()}_NUMBER`]);
    if (n) numbers[role] = n;
  }
  if (!Object.keys(numbers).length) return null;
  const backup = phoneNumber(env.CALL_BACKUP_NUMBER);

  // Plivo first: it speaks Saathi's own words.
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const plivoToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const plivoFrom = phoneNumber(env.PLIVO_FROM_NUMBER);
  const url = publicUrl(env);
  if (authId && plivoToken && plivoFrom && url) return { provider: 'plivo', authId, authToken: plivoToken, from: plivoFrom, publicUrl: url, numbers, backup };

  const accountSid = env.TWILIO_ACCOUNT_SID?.trim() ?? '';
  const authToken = env.TWILIO_AUTH_TOKEN?.trim() ?? '';
  const from = phoneNumber(env.TWILIO_FROM_NUMBER);
  if (/^AC[0-9a-f]{32}$/i.test(accountSid) && authToken && from) return { provider: 'twilio', accountSid, authToken, from, numbers, backup };
  return null;
}

/** Only letters and spaces are taken from the browser, so nothing else can be read out on a call. */
export const spokenName = (raw: unknown): string =>
  (typeof raw === 'string' ? raw.replace(/[^\p{L}\p{M} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '') || 'your family member';

/** What the family hears: Hindi, then Indian English. */
export function alertLines(name: string): { hi: string; en: string } {
  return {
    hi: `नमस्ते, मैं सेहत साथी बोल रही हूँ। ${name} के लिए इमरजेंसी अलर्ट है। कृपया अभी ${name} को फ़ोन कीजिए।`,
    en: `This is Sehat Saathi. An emergency alert has been raised for ${name}. Please call ${name} now.`,
  };
}

/** Plivo XML. Polly voices, because Plivo's plain voices have no Indian languages. */
export function plivoXml(name: string): string {
  const { hi, en } = alertLines(name);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Speak voice="Polly.Aditi" language="hi-IN" loop="2">${hi}</Speak><Speak voice="Polly.Raveena" language="en-IN">${en}</Speak></Response>`;
}

/** For someone who rings the alert number back: it is not staffed, so send them to the right place. */
export const INCOMING_XML = '<?xml version="1.0" encoding="UTF-8"?><Response>'
  + '<Speak voice="Polly.Aditi" language="hi-IN">नमस्ते, यह सेहत साथी की अलर्ट लाइन है। इस नंबर पर कोई बात नहीं करता। कृपया अपने परिवार के सदस्य को सीधे फ़ोन कीजिए। इमरजेंसी में 112 पर फ़ोन कीजिए।</Speak>'
  + '<Speak voice="Polly.Raveena" language="en-IN">This is the Sehat Saathi alert line. Nobody answers on this number. Please call your family member directly. In an emergency, call 112.</Speak>'
  + '<Hangup/></Response>';

export function alertTwiml(name: string): string {
  const { hi, en } = alertLines(name);
  return `<Response><Say voice="Polly.Aditi" language="hi-IN" loop="2">${hi}</Say><Say voice="Polly.Raveena" language="en-IN">${en}</Say></Response>`;
}

/** The words for each Plivo call, kept until Plivo fetches them. */
export class AnswerStore {
  private items = new Map<string, { name: string; expires: number }>();
  constructor(private now: () => number) {}
  add(name: string): string {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expires <= t) this.items.delete(k);
    const token = randomUUID();
    this.items.set(token, { name, expires: t + ANSWER_TTL_MS });
    return token;
  }
  get(token: string): string | undefined {
    const item = this.items.get(token);
    return item && item.expires > this.now() ? item.name : undefined;
  }
}

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

async function placePlivoCall(config: Extract<CallConfig, { provider: 'plivo' }>, to: string, name: string, answers: AnswerStore, fetchImpl: typeof fetch, talkToken?: string): Promise<boolean> {
  const token = talkToken ?? answers.add(name);
  try {
    const res = await fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
      method: 'POST',
      headers: { authorization: basic(config.authId, config.authToken), 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to, answer_url: `${config.publicUrl}${ANSWER_PATH}/${token}`, answer_method: 'POST', hangup_url: `${config.publicUrl}${HANGUP_PATH}`, hangup_method: 'POST' }),
      signal: AbortSignal.timeout(8000),
    });
    // Status only: the body can repeat the phone number.
    if (!res.ok) console.warn(`Call was refused by the phone service (HTTP ${res.status})`);
    return res.ok;
  } catch {
    console.warn('Could not reach the phone service');
    return false;
  }
}

async function placeTwilioCall(config: Extract<CallConfig, { provider: 'twilio' }>, to: string, name: string, fetchImpl: typeof fetch): Promise<boolean> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Calls.json`;
  const ways: Array<Record<string, string>> = [{ Twiml: alertTwiml(name) }, { Url: TRIAL_TEMPLATE_URL }];
  for (const words of ways) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { authorization: basic(config.accountSid, config.authToken), 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: config.from, ...words }).toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return true;
      console.warn(`Call was refused by the phone service (HTTP ${res.status})`);
      // Only a rejected request is worth trying another way; a bad key or a server fault is not.
      if (res.status !== 400) return false;
    } catch {
      console.warn('Could not reach the phone service');
      return false; // It may have gone through, so do not risk ringing twice.
    }
  }
  return false;
}

export function placeCall(config: CallConfig, to: string, name: string, answers: AnswerStore, fetchImpl: typeof fetch = fetch, talkToken?: string): Promise<boolean> {
  return config.provider === 'plivo' ? placePlivoCall(config, to, name, answers, fetchImpl, talkToken) : placeTwilioCall(config, to, name, fetchImpl);
}

/** Today's dose record as the app last sent it. */
export interface TodayRecord { elder: string; family: string; today: string; at: number }
const plain = (raw: unknown, max: number): string =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
/** What a family caller may be told: the record and how old it is, or plainly that there is none. */
export function guardianBrief(record: TodayRecord | null, now: number): CallBrief {
  const age = record ? Math.max(0, Math.round((now - record.at) / 60_000)) : 0;
  const fresh = record && age <= 12 * 60;
  return {
    recipient: record?.family ?? '', relation: 'family', elder: record?.elder ?? '', lang: 'en',
    summary: fresh ? record.today : '',
    details: fresh
      ? `${record.today} The app last sent this record ${age < 1 ? 'less than a minute' : `${age} ${age === 1 ? 'minute' : 'minutes'}`} ago; it is only as fresh as that.`
      : "The Saathi app has not sent today's record to the server, so nothing is known about today's doses. The family page in the app has the record.",
  };
}

/** What a saved medicine-call entry tells Saathi about a caller, as plain facts for the conversation. */
export interface KnownCaller { lang: 'hi' | 'en'; elder: string; family: string; medicines: Array<{ name: string; purpose: string; times: number[] }> }
const clockWords = (minute: number): string => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${minute < 720 ? 'am' : 'pm'}`;
export function incomingBrief(known: KnownCaller | null, lang: 'hi' | 'en'): CallBrief {
  const meds = known?.medicines.map((m) => `${m.name}${m.purpose ? ` (${m.purpose})` : ''} at ${m.times.map(clockWords).join(' and ')}`) ?? [];
  return {
    recipient: known?.family ?? '', relation: 'family', elder: known?.elder ?? '', summary: '', lang,
    details: known
      ? `Name: ${known.elder}. Family contact: ${known.family}. Medicines on their daily list: ${meds.join('; ') || 'none saved'}. This list says when each is scheduled, not whether today's dose was taken.`
      : 'Nothing is saved for this phone number: no name and no medicine list. They can set up Saathi in the app, or a family member can do it for them.',
  };
}

export function registerCalls(app: Express, opts: {
  env: Record<string, string | undefined>; fetchImpl: typeof fetch; now: () => number;
  /** Looks up the saved medicine-call entry for a phone number, so a caller is greeted by name. */
  knownCaller?: (phone: string) => KnownCaller | null;
  voice?: CallVoice;
}): { available: boolean; provider: CallConfig['provider'] | null } {
  const voice = opts.voice ?? PLAIN_VOICE;
  const config = readCallConfig(opts.env);
  const llm = readConfig(opts.env);
  const answers = new AnswerStore(opts.now);
  const talks = new TalkStore(opts.now);
  const limit = createRateLimiter({ max: 6, now: opts.now });
  const answerLimit = createRateLimiter({ max: 60, now: opts.now });
  const cap = createDailyCap({ max: readLimit(opts.env.DAILY_LIMIT_CALLS, 10), now: opts.now });
  // Each thing said on a call is one AI request; this caps a day's worth across all calls.
  const turnCap = { used: 0, day: '', max: readLimit(opts.env.DAILY_LIMIT_CALL_TURNS, 150) };
  const allowTurn = () => {
    const day = new Date(opts.now()).toISOString().slice(0, 10);
    if (turnCap.day !== day) { turnCap.day = day; turnCap.used = 0; }
    return turnCap.used++ < turnCap.max;
  };
  // Asking the AI early, from the running transcript, has its own daily cap.
  const guessCap = { used: 0, day: '', max: readLimit(opts.env.DAILY_LIMIT_CALL_GUESSES, 300) };
  const allowGuess = () => {
    const day = new Date(opts.now()).toISOString().slice(0, 10);
    if (guessCap.day !== day) { guessCap.day = day; guessCap.used = 0; }
    return guessCap.used++ < guessCap.max;
  };
  // The running transcript changes several times a second while they speak. Asking the AI for every
  // fragment would use up the turn's guesses before the sentence is whole, so a guess starts only once
  // the words have stood still for a moment: usually the pause before the final transcript arrives.
  const guessWaitMs = readLimit(opts.env.CALL_GUESS_WAIT_MS, 300);
  const offerGuess = (talk: TalkSession, words: string) => {
    clearTimeout(talk.guessTimer);
    if (guessWaitMs === 0) return startGuess(talk, words);
    talk.guessTimer = setTimeout(() => startGuess(talk, words), guessWaitMs);
    talk.guessTimer.unref?.();
  };
  const startGuess = (talk: TalkSession, words: string) => {
    const key = wordsKey(words);
    if (!llm || key.split(' ').length < 3 || key === talk.guess?.key || (talk.guesses ?? 0) >= 3 || !allowGuess()) return;
    talk.guesses = (talk.guesses ?? 0) + 1;
    const answer = answerFor(talk, words, llm, opts.fetchImpl).catch(() => null);
    talk.guess = { key, answer };
    // The voice cache is keyed by the text, so the turn finds the audio ready.
    void answer.then((a) => { if (a) void voice.voiced(speakOnlyXml(talk, a.reply)).catch(() => undefined); });
  };
  const lastCall = new Map<CallRole | 'backup', number>();
  /** Family calls set off by emergency words on an incoming call: a small number a day. */
  const incomingRings = { used: 0, max: 3 };
  const plivoUrl = config?.provider === 'plivo' ? config.publicUrl : '';

  // Plivo fetches the words here. Outside /api, so the demo passcode does not lock Plivo out.
  // An unknown address gets no words at all: it cannot be used to make the line say anything.
  app.all(`${ANSWER_PATH}/:token`, answerLimit, async (req, res) => {
    const token = String(req.params.token);
    const talk = talks.get(token);
    const name = talk ? undefined : answers.get(token);
    // Shows in the server log whether the phone service reached us, and what it was given.
    console.log(`Emergency call answered: ${talk ? `conversation (${talk.role})` : name ? 'short alert' : 'unknown or expired, hung up'}`);
    if (talk) return void res.type('application/xml').send(await voice.voiced(openingXml(talk, token, plivoUrl)));
    res.type('application/xml').send(name ? await voice.voiced(plivoXml(name)) : EMPTY_XML);
  });

  // Each thing the person says on the call comes back here as text; Saathi answers and listens again.
  app.all(`${TURN_PATH}/:token`, answerLimit, express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), async (req, res) => {
    const token = String(req.params.token);
    const talk = talks.get(token);
    if (!talk) return void res.type('application/xml').send(EMPTY_XML);
    const final = typeof req.body?.Speech === 'string' ? req.body.Speech.trim() : '';
    // No final transcript: use what was made out while they spoke, if anything.
    const heard = final || talk.interim || '';
    if (!final && talk.interim) console.log('Incoming call: no final transcript, using the running one');
    talk.interim = undefined;
    const updates = talk.interimSeen ?? 0;
    talk.interimSeen = 0;
    // A prepared answer is only used for the very words it was prepared for.
    const ready = talk.guess && heard && wordsKey(heard) === talk.guess.key ? talk.guess.answer : undefined;
    const guesses = talk.guesses ?? 0;
    clearTimeout(talk.guessTimer);
    talk.guess = undefined;
    talk.guesses = 0;
    // Only the names of what the phone service sent, never the words: enough to see why nothing was heard.
    console.log(`${talk.role === 'incoming' ? 'Incoming call' : 'Emergency call'}: they ${heard ? 'said something' : `said nothing that was heard (sent: ${Object.keys(req.body ?? {}).filter((k) => /^[A-Za-z]{1,30}$/.test(k)).slice(0, 20).join(',') || 'nothing'})`}`);
    // Someone who phoned and describes an emergency is told to call 112 at once, and the family number is rung.
    // The person on the line is never the one rung: a saved contact who phones in and speaks of their own
    // emergency gets the other contact rung. Their questions about her are answered from the record below.
    if (talk.role === 'incoming' && heard && detectDistress(heard) && !(talk.guardian && aboutSomeoneElse(heard, talk.brief.elder))) {
      const others = otherContacts(config?.numbers, talk.caller, config?.backup)
        .filter((o) => { const at = lastCall.get(o.role); return at === undefined || opts.now() - at >= CALL_COOLDOWN_MS; })
        .slice(0, 1); // one call with a live conversation, not several at once
      const placed: string[] = [];
      if (others.length && incomingRings.used < incomingRings.max) {
        incomingRings.used++;
        await Promise.all(others.map(async (o) => {
          lastCall.set(o.role, opts.now());
          if (await placeCall(config!, o.to, spokenName(talk.brief.elder), answers, opts.fetchImpl)) placed.push(o.role);
          else lastCall.delete(o.role);
        }));
      }
      const rung = placed.length > 0;
      console.log(`Incoming call: emergency words heard, ${rung ? `call placed to ${placed.join(' and ')}` : 'nobody rung'}`);
      const hi = talk.brief.lang === 'hi';
      const lines = hi
        ? ['यह गंभीर लग रहा है। कृपया अभी 112 पर फ़ोन कीजिए।', rung ? 'मैंने आपके परिवार को फ़ोन लगाया है।' : 'कृपया अपने परिवार को भी बताइए।', 'क्या आपके पास कोई है?']
        : ['This sounds serious. Please call 112 now.', rung ? 'I have placed a phone call to your family.' : 'Please tell your family as well.', 'Is someone with you?'];
      talk.history.push({ who: 'caller', text: heard.slice(0, 500) }, { who: 'saathi', text: lines.join(' ') });
      return void res.type('application/xml').send(await voice.voiced(listenXml(talk, token, plivoUrl, lines.slice(-1), lines.slice(0, -1))));
    }
    const answerStart = Date.now();
    const xml = await talkTurn(talk, token, heard, plivoUrl, llm, opts.fetchImpl, heard ? (ready ? true : allowTurn()) : false, ready);
    const voiceStart = Date.now();
    const voiced = await voice.voiced(xml);
    console.log(`Call turn: answer ${voiceStart - answerStart} ms (${ready ? 'prepared' : `asked now, ${guesses} guesses`}), voice ${Date.now() - voiceStart} ms, ${updates} running updates`);
    res.type('application/xml').send(voiced);
  });

  // The running transcript of the current turn. Kept in memory on the call's own session, never logged.
  app.all(`${INTERIM_PATH}/:token`, createRateLimiter({ max: 600, now: opts.now }), express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), (req, res) => {
    const talk = talks.get(String(req.params.token));
    const part = (k: string) => (typeof req.body?.[k] === 'string' ? req.body[k] : '');
    const words = `${part('StableSpeech')} ${part('UnstableSpeech')}`.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (talk) talk.interimSeen = (talk.interimSeen ?? 0) + 1;
    if (talk && words) {
      talk.interim = words;
      if (llm && talk.role === 'incoming' && !detectDistress(words)) offerGuess(talk, words);
    }
    res.status(200).end();
  });

  // When an emergency call ends: Plivo's reason, so a call cut without words can be explained from the log.
  app.all(HANGUP_PATH, answerLimit, express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    const b = req.body ?? {};
    const why = [b.HangupCauseName, b.HangupCause, b.HangupSource].filter((x) => typeof x === 'string' && x).join(' / ').replace(/[^\w /.-]/g, '').slice(0, 120);
    console.log(`Emergency call ended (${why || 'no cause given'}, ${String(b.Duration ?? '?').replace(/\D/g, '')}s)`);
    res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  // The app sends today's dose record here in plain words. Only the latest is kept, in memory, and it is
  // read only to a caller whose number is the saved family or guardian number. One household per server.
  let todayRecord: TodayRecord | null = null;
  app.post('/api/family-brief', sameOriginOnly, createRateLimiter({ max: 30, now: opts.now }), express.json({ limit: '8kb' }), (req, res) => {
    const today = plain(req.body?.today, 1500);
    if (!today) return void res.status(400).json({ status: 'error' });
    voice.setChoice(req.body?.voice);
    todayRecord = { elder: plain(req.body?.elder, 40), family: plain(req.body?.family, 40), today, at: opts.now() };
    res.json({ status: 'ok' });
  });

  // Someone phones Saathi's number: a conversation, when the AI and the public address are set; else the fixed message.
  const incomingLang: 'hi' | 'en' = opts.env.INCOMING_CALL_LANG?.trim() === 'hi' ? 'hi' : 'en';
  const incomingCap = { used: 0, day: '', max: readLimit(opts.env.DAILY_LIMIT_INCOMING_CALLS, 40) };
  app.all(INCOMING_PATH, answerLimit, express.urlencoded({ extended: false, limit: '16kb' }), async (req, res) => {
    const day = new Date(opts.now()).toISOString().slice(0, 10);
    if (incomingCap.day !== day) { incomingCap.day = day; incomingCap.used = 0; incomingRings.used = 0; }
    if (!plivoUrl || !llm || incomingCap.used >= incomingCap.max) {
      console.log('Incoming call answered: fixed message');
      return void res.type('application/xml').send(INCOMING_XML);
    }
    incomingCap.used++;
    const from = indianMobile(typeof req.body?.From === 'string' ? req.body.From : typeof req.query.From === 'string' ? req.query.From : '');
    // The saved family or guardian number is told today's record; anyone else is talked to as the elder.
    const asks = from && config ? (['family', 'guardian'] as const).find((r) => config.numbers[r] === from) : undefined;
    if (asks) {
      const token = talks.add('incoming', guardianBrief(todayRecord, opts.now()));
      talks.get(token)!.guardian = true;
      talks.get(token)!.caller = from;
      console.log(`Incoming call answered: ${asks} asking about today (${todayRecord ? 'record on hand' : 'no record yet'})`);
      return void res.type('application/xml').send(await voice.voiced(incomingOpeningXml(talks.get(token)!, token, plivoUrl)));
    }
    const known = from ? opts.knownCaller?.(from) ?? null : null;
    const token = talks.add('incoming', incomingBrief(known, incomingLang));
    talks.get(token)!.caller = from;
    console.log(`Incoming call answered: conversation (${known ? 'saved caller' : 'unknown caller'})`);
    res.type('application/xml').send(await voice.voiced(incomingOpeningXml(talks.get(token)!, token, plivoUrl)));
  });

  app.post('/api/call', sameOriginOnly, limit, express.json({ limit: '8kb' }), (req, res, next) => {
    // Checked before the daily cap, so a request that would ring nobody does not use it up.
    const role = req.body?.role as CallRole;
    if (!CALL_ROLES.includes(role)) return void res.status(400).json({ status: 'error' });
    voice.setChoice(req.body?.voice);
    if (!config?.numbers[role]) return void res.json({ status: 'not_set' });
    // One person saved under both rows gets one call, not two.
    if (role === 'guardian' && config.numbers.guardian === config.numbers.family) return void res.json({ status: 'not_set' });
    const at = lastCall.get(role);
    if (at !== undefined && opts.now() - at < CALL_COOLDOWN_MS) return void res.json({ status: 'already_calling' });
    next();
  }, cap, async (req, res) => {
    const role = req.body.role as CallRole;
    lastCall.set(role, opts.now());
    // With the emergency details, Plivo calls become a conversation; otherwise the short alert.
    const brief = config!.provider === 'plivo' ? sanitizeBrief(req.body.brief) : null;
    const talkToken = brief ? talks.add(role, brief) : undefined;
    const ok = await placeCall(config!, config!.numbers[role]!, spokenName(req.body.name), answers, opts.fetchImpl, talkToken);
    if (!ok) lastCall.delete(role);
    res.json({ status: ok ? 'ok' : 'error' });
  });
  return { available: Boolean(config), provider: config?.provider ?? null };
}
