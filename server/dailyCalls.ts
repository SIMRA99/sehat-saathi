/**
 * A phone call at set times each day: Saathi rings one number and says it is medicine time.
 *
 * The family can type a mobile number and the times in the app (up to five numbers), and press "Call me
 * now" to hear a call at once. One fixed number can also come from the environment (DAILY_CALL_NUMBER);
 * the browser cannot delete that one or type other times for it. It can send medicine details for it:
 * the number then rings at the medicine times, and goes back to its own times when they are removed.
 * It needs Plivo and a public https address, like the emergency calls. Times are Indian time (default
 * 08:00, 14:00 and 20:00).
 *
 * Two kinds of call:
 * - The fixed line: with no medicine details for a number, a short fixed message. The server does not
 *   know whether a dose was taken, so this call never says "take it now": it asks her to open Sehat Saathi.
 * - A conversation: when the family has sent medicine details from the family page for a number, the call
 *   at each medicine time asks her to confirm each dose by voice or keypad (see doseTalk.ts). It is
 *   rule-based, never says "take it now" and never gives advice. It has not yet been tried on a real call.
 *
 * Kept in memory only: the medicine details, the two names and the call results (until the family's app
 * fetches them, at most 48 hours). The database gets the phone number and the times only, as before.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { CALL_COOLDOWN_MS, otherContacts, phoneNumber, plivoXml, publicUrl, readCallConfig, spokenName } from './calls';
import { EMPTY_XML } from './callTalk';
import { PLAIN_VOICE, type CallVoice } from './callVoice';
import type { Queryable } from './database';
import {
  doseHangup, doseOpening, doseTurn, DOSE_PATH, FeedStore, itemsAt, listenLanguage, readHindiListen, sanitizeTalk, SessionStore, talkTimes,
  type DoseItem, type DoseResult, type DoseSession, type TalkSettings,
} from './doseTalk';
import { indianMobile } from './fastTrack';
import { anthropicQuick, fetchProviderText, providerRequest, type LlmConfig } from './llm';
import { checkSpokenToHer } from '../client/src/logic/guardrails';
import { createDailyCap, createRateLimiter, readLimit, sameOriginOnly } from './security';

type Env = Record<string, string | undefined>;

export const DAILY_PATH = '/voice/daily';
export const DEFAULT_TIMES = [8 * 60, 14 * 60, 20 * 60];
/** A call is still placed this long after its time (a slow tick or a short pause), not later. */
export const LATE_WINDOW_MIN = 10;
const MAX_TIMES = 6;
const MAX_SCHEDULES = 5;
const DEFAULT_DAILY_LIMIT = 20;
const TEST_COOLDOWN_MS = 15 * 1000;
const CHECK_EVERY_MS = 30_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** `fixed` is the number from the environment, if any; the browser cannot change it. */
export type DailyCallConfig = { authId: string; authToken: string; from: string; fixed: string | null; publicUrl: string; times: number[] };
type Entry = { phone: string; times: number[]; schedule: DailySchedule; talk: TalkSettings | null; feed: string | null };
type ReRing = { due: number; phone: string; feed: string; day: string; minute: number; items: DoseItem[] };

/** "08:00, 14:00,20:00" -> minutes after midnight, sorted, no repeats. Anything unreadable gives the defaults. */
export function parseTimes(raw: string | undefined): number[] {
  const out = new Set<number>();
  for (const part of (raw ?? '').split(',')) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(part.trim());
    if (m) out.add(Number(m[1]) * 60 + Number(m[2]));
  }
  return out.size ? [...out].sort((a, b) => a - b).slice(0, MAX_TIMES) : DEFAULT_TIMES;
}

export const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** Exactly "HH:MM" (two digits each) -> minutes after midnight, or nothing. */
function strictTime(raw: unknown): number | undefined {
  const m = typeof raw === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

/** 1 to 6 "HH:MM" strings -> minutes, sorted, no repeats. Anything else is refused (no defaults). */
export function strictTimes(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_TIMES) return undefined;
  const minutes = raw.map(strictTime);
  if (minutes.some((t) => t === undefined)) return undefined;
  return [...new Set(minutes as number[])].sort((a, b) => a - b);
}

export function readDailyCalls(env: Env): DailyCallConfig | null {
  if (env.DAILY_CALLS?.trim().toLowerCase() === 'off') return null;
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const authToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const from = phoneNumber(env.PLIVO_FROM_NUMBER);
  const url = publicUrl(env);
  if (!authId || !authToken || !from || !url) return null;
  return { authId, authToken, from, fixed: phoneNumber(env.DAILY_CALL_NUMBER) ?? null, publicUrl: url, times: parseTimes(env.DAILY_CALL_TIMES) };
}

/** The date and the minute of the day in India. */
export function indianTime(now: number): { day: string; minute: number } {
  const d = new Date(now + IST_OFFSET_MS);
  return { day: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Which calls are due. Each time rings once a day; a time already past when the server starts is skipped, so a restart never rings twice. */
export class DailySchedule {
  private done = new Set<string>();
  constructor(private times: number[], startedAt: number) {
    const { day, minute } = indianTime(startedAt);
    for (const t of times) if (t < minute) this.done.add(`${day} ${t}`);
  }
  due(now: number): number[] {
    const { day, minute } = indianTime(now);
    for (const key of this.done) if (!key.startsWith(day)) this.done.delete(key);
    const out: number[] = [];
    for (const t of this.times) {
      const key = `${day} ${t}`;
      if (this.done.has(key) || minute < t || minute - t >= LATE_WINDOW_MIN) continue;
      this.done.add(key);
      out.push(t);
    }
    return out;
  }
}

/** What she hears: Hindi twice, then Indian English. */
export function dailyXml(minute: number): string {
  const [hi, en] = minute < 12 * 60 ? ['सुबह', 'morning'] : minute < 17 * 60 ? ['दोपहर', 'afternoon'] : ['रात', 'night'];
  return '<?xml version="1.0" encoding="UTF-8"?><Response>'
    + `<Speak voice="Polly.Aditi" language="hi-IN" loop="2">नमस्ते, मैं सेहत साथी बोल रही हूँ। यह ${hi} की दवा का समय है। कृपया सेहत साथी खोलिए, मैं आपके साथ दवा देख लूँगी।</Speak>`
    + `<Speak voice="Polly.Raveena" language="en-IN">This is Sehat Saathi. It is time for your ${en} medicine. Please open Sehat Saathi and I will go through it with you.</Speak>`
    + '<Hangup/></Response>';
}

async function ring(config: DailyCallConfig, to: string, answerUrl: string, fetchImpl: typeof fetch, hangupUrl?: string, timeoutMs = 8000): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString('base64')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to, answer_url: answerUrl, answer_method: 'POST', ...(hangupUrl ? { hangup_url: hangupUrl, hangup_method: 'POST' } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const MEDICINE_WORD = /\b(?:tablets?|pills?|medicines?|medication|capsules?|doses?|syrup|insulin)\b|दवाई|दवा|गोली|खुराक/i;
const ADVICE_WORD = /\b(?:take|skip|stop|double)\b[^.!?।]{0,40}/i;
const MAX_REPLY = 300;

/** One short AI line for the medicine call. Returns null on any failure or if the line gives medicine advice. */
export function doseChat(config: LlmConfig, fetchImpl: typeof fetch, max: number, now: () => number) {
  let used = 0;
  let resetAt = now() + 24 * 60 * 60 * 1000;
  return async (heard: string, s: DoseSession): Promise<string | null> => {
    try {
      if (now() >= resetAt) { used = 0; resetAt = now() + 24 * 60 * 60 * 1000; }
      if (used >= max) return null;
      used++;
      const hindi = s.lang === 'hi';
      const names = s.items.map((i) => i.name).join(', ');
      const facts = s.items.map((i) => i.name).join('; ');
      const family = s.family || 'your family';
      const system = [
        `You are Saathi, a warm voice companion on a phone call with an elderly person${s.elder ? ` called ${s.elder}` : ''}.`,
        `Reply in ${hindi ? 'Hindi in Devanagari script' : 'English'}, in one or two short spoken sentences.`,
        `She was just asked about her ${names}.`,
        'Answer small talk and general questions (the day, cooking, cricket, festivals) yourself, briefly.',
        `Her medicines on this call are: ${facts}. You may state these facts.`,
        `Never give medical advice, never say whether to take, skip, stop or double a medicine, never suggest a remedy. For any such question, say you will ask ${family}.`,
        'Do not ask about the dose yourself; the call does that next.',
        'Plain words only, no lists, no emojis.',
      ].join('\n');
      const req = providerRequest(config, {
        openaiBody: { model: config.model, max_completion_tokens: 300, messages: [{ role: 'system', content: system }, { role: 'user', content: heard }] },
        // Room for a model that thinks a little before it answers.
        anthropicBody: { model: config.model, max_tokens: 700, ...anthropicQuick(config.model), system, messages: [{ role: 'user', content: heard }] },
      });
      const raw = await fetchProviderText(config, req, 3500, fetchImpl);
      const reply = raw?.replace(/\s+/g, ' ').trim().slice(0, MAX_REPLY) ?? '';
      if (!reply || !checkSpokenToHer(reply, s.elder).passed) return null;
      const advice = ADVICE_WORD.exec(reply);
      if (advice && MEDICINE_WORD.test(advice[0])) return null;
      // The same in Hindi: a line that tells her to take, leave or stop a medicine is not spoken.
      if (MEDICINE_WORD.test(reply) && /लीजिए|ले लो|खा ल|छोड़|बंद कर|दोगुन|दुगुन/.test(reply)) return null;
      return reply;
    } catch {
      return null;
    }
  };
}

type DailyOpts = { env: Env; fetchImpl: typeof fetch; now: () => number; start?: boolean; db?: Queryable; voice?: CallVoice; llm?: LlmConfig | null };

export function registerDailyCalls(app: Express, opts: DailyOpts): { available: boolean; check: () => Promise<void>; talkFor: (phone: string) => TalkSettings | null } {
  const voice = opts.voice ?? PLAIN_VOICE;
  const config = readDailyCalls(opts.env);
  const guard = [sameOriginOnly, createRateLimiter({ max: 10, now: opts.now }), express.json({ limit: '8kb' })];
  const post = (path: string, handler: (body: Record<string, unknown>) => Promise<{ status: string; [k: string]: unknown }>) =>
    app.post(path, ...guard, (req, res, next) => {
      if (!config) return void res.json({ status: 'not_available' });
      handler(req.body ?? {}).then((out) => res.json(out), next);
    });

  if (!config) {
    for (const path of ['', '/status', '/remove', '/test']) post(`/api/daily-calls${path}`, async () => ({ status: 'not_available' }));
    app.get('/api/daily-calls/results/:feed', sameOriginOnly, (_req, res) => void res.json({ status: 'not_available' }));
    return { available: false, check: async () => {}, talkFor: () => null };
  }

  // Only an address with this server's own secret gets the words; it changes on every restart.
  const secret = randomUUID();
  const limit = createRateLimiter({ max: 30, now: opts.now });
  const db = opts.db;
  const dailyLimit = readLimit(opts.env.DAILY_LIMIT_DAILY_CALLS, DEFAULT_DAILY_LIMIT);
  const saveCap = createDailyCap({ max: readLimit(opts.env.DAILY_LIMIT_DAILY_CALL_SAVES, 50), now: opts.now });
  const schedules = new Map<string, Entry>();
  const lastTest = new Map<string, number>();
  const sessions = new SessionStore(opts.now);
  const feeds = new FeedStore(opts.now);
  const reRings: ReRing[] = [];
  const hindiListen = readHindiListen(opts.env.DAILY_CALL_LISTEN_HI);
  const contacts = readCallConfig(opts.env);
  let lastFamilyRing: number | null = null;
  let used = { day: indianTime(opts.now()).day, count: 0 };

  const addEntry = (phone: string, times: number[], talk: TalkSettings | null = null, feed: string | null = null) =>
    schedules.set(phone, { phone, times, schedule: new DailySchedule(times, opts.now()), talk, feed });
  if (config.fixed) addEntry(config.fixed, config.times);
  const browserMade = () => schedules.size - (config.fixed ? 1 : 0);

  // One daily cap shared by scheduled and test calls, counted per Indian calendar day.
  const takeCall = (): boolean => {
    const { day } = indianTime(opts.now());
    if (used.day !== day) used = { day, count: 0 };
    if (used.count >= dailyLimit) return false;
    used.count++;
    return true;
  };

  // Saving is best effort: a database problem is logged (never with the number) and memory still works.
  const saveRow = async (phone: string, times: number[]) => {
    try {
      await db?.query('INSERT INTO daily_calls (phone, times, updated_at) VALUES ($1, $2, now()) ON CONFLICT (phone) DO UPDATE SET times = EXCLUDED.times, updated_at = now()', [phone, times.map(clock).join(',')]);
    } catch {
      console.warn('Daily calls: could not save a schedule to the database');
    }
  };
  const deleteRow = async (phone: string) => {
    try {
      await db?.query('DELETE FROM daily_calls WHERE phone = $1', [phone]);
    } catch {
      console.warn('Daily calls: could not delete a schedule from the database');
    }
  };
  const load = async () => {
    if (!db) return;
    try {
      await db.query('CREATE TABLE IF NOT EXISTS daily_calls (phone text primary key, times text not null, updated_at timestamptz not null default now())');
      const { rows } = await db.query('SELECT phone, times FROM daily_calls');
      for (const row of rows as Array<{ phone?: unknown; times?: unknown }>) {
        const phone = indianMobile(row.phone);
        const times = strictTimes(typeof row.times === 'string' ? row.times.split(',') : undefined);
        if (!phone || !times || schedules.has(phone) || browserMade() >= MAX_SCHEDULES) continue;
        addEntry(phone, times);
      }
    } catch {
      console.warn('Daily calls: could not read saved schedules from the database');
    }
  };
  const ready = load();

  const resultsLimit = createRateLimiter({ max: 30, now: opts.now });
  const pushResult = (feed: string, item: DoseItem, day: string, minute: number, answer: 'postponed' | 'no_answer', note: string) => {
    const r: DoseResult = { id: randomUUID(), at: opts.now(), day, time: clock(minute), medicine: item.name, answer, said: '', note };
    feeds.push(feed, r);
  };

  // A conversation call: its words are fetched at the session's own address.
  const startTalk = async (entry: Entry, minute: number, kind: DoseSession['kind'], items: DoseItem[], day = indianTime(opts.now()).day): Promise<boolean> => {
    const talk = entry.talk!;
    const { token } = sessions.add({
      feed: entry.feed!, phone: entry.phone, lang: talk.lang, listen: listenLanguage(talk.lang, hindiListen),
      elder: talk.elder, family: talk.family, day, minute, kind, items,
    });
    const base = `${config.publicUrl}${DOSE_PATH}/${token}`;
    return ring(config, entry.phone, `${base}/answer`, opts.fetchImpl, `${base}/hangup`);
  };

  // Results go to the family's feed; a promised ring-again is scheduled here.
  const handOver = (s: DoseSession) => {
    for (const r of s.results) feeds.push(s.feed, r);
    s.results = [];
    if (s.reRing) {
      reRings.push({ due: opts.now() + s.reRing.minutes * 60_000, phone: s.phone, feed: s.feed, day: s.day, minute: s.minute, items: s.reRing.items });
      s.reRing = null;
    }
  };

  // An emergency is never refused for the medicine-call cap; it can happen once per answered call and once per two minutes.
  const ringFamilyFor = (s: DoseSession, token: string): (() => Promise<boolean>) | null => {
    // Never the phone this call is on: the other saved contact is rung.
    const others = otherContacts(contacts?.numbers, s.phone, contacts?.backup);
    if (!others.length) return null;
    return async () => {
      const now = opts.now();
      if (lastFamilyRing !== null && now - lastFamilyRing < CALL_COOLDOWN_MS) return false;
      s.familyRung = true;
      const ok = (await Promise.all(others.map((o) => ring(config, o.to, `${config.publicUrl}${DOSE_PATH}/${token}/family`, opts.fetchImpl, undefined, 4000)))).some(Boolean);
      if (ok) lastFamilyRing = now;
      else s.familyRung = false;
      console.log(`Medicine call: emergency words heard, family ring ${ok ? 'placed' : 'not placed'}`);
      return ok;
    };
  };

  app.all(`${DAILY_PATH}/:secret/:minute`, limit, async (req, res) => {
    const minute = Number(req.params.minute);
    const ok = req.params.secret === secret && Number.isInteger(minute) && minute >= 0 && minute < 24 * 60;
    console.log(`Daily call answered: ${ok ? clock(minute) : 'unknown address, hung up'}`);
    res.type('application/xml').send(ok ? await voice.voiced(dailyXml(minute)) : EMPTY_XML);
  });

  post('/api/daily-calls/status', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    await ready;
    const entry = schedules.get(phone);
    return { status: 'ok', times: entry ? entry.times.map(clock) : null, fixed: phone === config.fixed, ...(entry?.talk ? { talk: true } : {}) };
  });

  // Checks the body and answers the errors itself, so a refused save never uses up the daily cap.
  type Saved = { phone: string; times: number[]; talk: TalkSettings | null };
  app.post('/api/daily-calls', ...guard, (req: Request, res: Response, next: NextFunction) => {
    const validate = async (): Promise<{ status: string } | null> => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const phone = indianMobile(body.phone);
      if (!phone) return { status: 'bad_number' };
      let times: number[] | undefined;
      let talk: TalkSettings | null = null;
      if (body.talk === undefined || body.talk === null) {
        times = strictTimes(body.times);
        if (!times) return { status: 'bad_times' };
      } else {
        const t = sanitizeTalk(body.talk);
        if (typeof t === 'string') return { status: t };
        talk = t;
        times = talkTimes(t);
      }
      await ready;
      if (!talk && phone === config.fixed) return { status: 'fixed' };
      if (phone !== config.fixed && !schedules.has(phone) && browserMade() >= MAX_SCHEDULES) return { status: 'full' };
      res.locals.saved = { phone, times, talk } as Saved;
      return null;
    };
    validate().then((refusal) => (refusal ? void res.json(refusal) : next()), next);
  }, saveCap, (req: Request, res: Response, next: NextFunction) => {
    const { phone, times, talk } = res.locals.saved as Saved;
    const existing = schedules.get(phone);
    const save = async () => {
      if (!talk) {
        if (existing?.feed) feeds.close(existing.feed);
        addEntry(phone, times);
        await saveRow(phone, times);
        return res.json({ status: 'ok' });
      }
      const wanted = (req.body as Record<string, unknown>).feed;
      const feed = typeof wanted === 'string' && wanted === existing?.feed ? wanted : feeds.open(phone);
      addEntry(phone, times, talk, feed);
      // Only the phone and the times are saved: never the medicine details.
      if (phone !== config.fixed) await saveRow(phone, times);
      return res.json({ status: 'ok', feed });
    };
    save().catch(next);
  });

  post('/api/daily-calls/remove', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    await ready;
    const entry = schedules.get(phone);
    if (phone === config.fixed) {
      if (!entry?.talk) return { status: 'fixed' };
      if (entry.feed) feeds.close(entry.feed);
      addEntry(config.fixed, config.times);
      return { status: 'ok', fixed: true };
    }
    if (entry?.feed) feeds.close(entry.feed);
    schedules.delete(phone);
    await deleteRow(phone);
    return { status: 'ok' };
  });

  post('/api/daily-calls/test', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    const now = opts.now();
    for (const [p, at] of lastTest) if (now - at >= TEST_COOLDOWN_MS) lastTest.delete(p);
    if (lastTest.has(phone)) return { status: 'already_calling' };
    if (!takeCall()) {
      console.log('Daily call test skipped: the daily limit is used up');
      return { status: 'daily_limit' };
    }
    lastTest.set(phone, now);
    const minute = indianTime(now).minute;
    const entry = schedules.get(phone);
    let ok: boolean;
    if (entry?.talk) {
      // The medicine time nearest to now; on a tie the earlier one.
      let nearest = talkTimes(entry.talk)[0];
      for (const t of talkTimes(entry.talk)) if (Math.abs(t - minute) < Math.abs(nearest - minute)) nearest = t;
      ok = await startTalk(entry, nearest, 'manual', itemsAt(entry.talk, nearest));
      console.log(`Daily call test (conversation): ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
    } else {
      ok = await ring(config, phone, `${config.publicUrl}${DAILY_PATH}/${secret}/${minute}`, opts.fetchImpl);
      console.log(`Daily call test for ${clock(minute)}: ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
    }
    if (!ok) lastTest.delete(phone);
    return { status: ok ? 'ok' : 'error' };
  });

  app.get('/api/daily-calls/results/:feed', sameOriginOnly, resultsLimit, (req, res) => {
    const results = feeds.take(String(req.params.feed));
    if (!results) return void res.status(404).json({ status: 'gone' });
    res.json({ status: 'ok', results });
  });

  const talk = opts.llm ? doseChat(opts.llm, opts.fetchImpl, readLimit(opts.env.DAILY_LIMIT_DOSE_CALL_CHATS, 100), opts.now) : undefined;

  const xml = (res: Response, body: string) => void res.type('application/xml').send(body);

  app.all(`${DOSE_PATH}/:token/answer`, limit, async (req, res) => {
    const token = String(req.params.token);
    const s = sessions.get(token);
    console.log(`Medicine call answered: ${s?.state === 'ringing' ? 'conversation' : 'unknown or expired, hung up'}`);
    xml(res, s?.state === 'ringing' ? await voice.voiced(doseOpening(s, token, config.publicUrl)) : EMPTY_XML);
  });

  app.all(`${DOSE_PATH}/:token/turn`, limit, express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), (req, res, next) => {
    const token = String(req.params.token);
    const s = sessions.get(token);
    if (!s || (s.state !== 'ask' && s.state !== 'confirm')) return xml(res, EMPTY_XML);
    const speech = typeof req.body?.Speech === 'string' ? req.body.Speech : '';
    const digits = typeof req.body?.Digits === 'string' ? req.body.Digits : '';
    console.log(digits ? 'Medicine call: a key was pressed' : speech ? 'Medicine call: she said something' : 'Medicine call: nothing was heard');
    doseTurn(s, token, config.publicUrl, { speech, digits }, opts.now(), ringFamilyFor(s, token), talk)
      .then(async (out) => {
        handOver(s);
        xml(res, await voice.voiced(out.xml));
      }).catch(next);
  });

  app.all(`${DOSE_PATH}/:token/hangup`, limit, express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    const s = sessions.get(String(req.params.token));
    const b = req.body ?? {};
    const why = [b.HangupCauseName, b.HangupCause, b.HangupSource].filter((x) => typeof x === 'string' && x).join(' / ').replace(/[^\w /.-]/g, '').slice(0, 120);
    console.log(`Medicine call ended (${why || 'no cause given'}, ${String(b.Duration ?? '?').replace(/\D/g, '')}s, ${s ? 'session found' : 'session gone'})`);
    if (s) {
      doseHangup(s, opts.now());
      handOver(s); // a cut call is queued to ring again; the 30-second check places it
    }
    xml(res, '<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  // The short fixed alert the emergency calls already use. Only if the family ring really went out.
  app.all(`${DOSE_PATH}/:token/family`, limit, async (req, res) => {
    const s = sessions.get(String(req.params.token));
    xml(res, s?.familyRung ? await voice.voiced(plivoXml(spokenName(s.elder))) : EMPTY_XML);
  });

  const check = async () => {
    await ready;
    for (const entry of [...schedules.values()]) {
      for (const minute of entry.schedule.due(opts.now())) {
        const items = entry.talk ? itemsAt(entry.talk, minute) : [];
        if (!takeCall()) {
          console.log(`Daily call for ${clock(minute)} skipped: the daily limit is used up`);
          // The family is told that this medicine time was not rung.
          for (const item of items) pushResult(entry.feed!, item, indianTime(opts.now()).day, minute, 'no_answer', 'The call was not placed: the daily limit of calls is used up');
          continue;
        }
        if (items.length) {
          const ok = await startTalk(entry, minute, 'scheduled', items);
          console.log(`Daily call for ${clock(minute)} (conversation): ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
          if (!ok) {
            const { day } = indianTime(opts.now());
            for (const item of items) pushResult(entry.feed!, item, day, minute, 'no_answer', 'The call could not be placed');
          }
          continue;
        }
        const ok = await ring(config, entry.phone, `${config.publicUrl}${DAILY_PATH}/${secret}/${minute}`, opts.fetchImpl);
        // Status only: never the number.
        console.log(`Daily call for ${clock(minute)}: ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
      }
    }

    const now = opts.now();
    const waiting = reRings.filter((r) => r.due <= now);
    for (const r of waiting) reRings.splice(reRings.indexOf(r), 1);
    for (const r of waiting) {
      const entry = schedules.get(r.phone);
      if (!entry?.talk || entry.feed !== r.feed) continue;
      const fail = (note: string) => {
        for (const item of r.items) pushResult(r.feed, item, r.day, r.minute, 'postponed', note);
      };
      if ((now - r.due) / 60_000 >= LATE_WINDOW_MIN) {
        fail('The ring-again was not placed in time');
        continue;
      }
      // The ring-again is about the same day's dose, even just after midnight.
      const ok = takeCall() && await startTalk(entry, r.minute, 'rering', r.items, r.day);
      console.log(`Medicine ring-again: ${ok ? 'placed' : 'not placed'}`);
      if (!ok) fail('The ring-again could not be placed');
    }
  };
  if (opts.start !== false) setInterval(() => void check(), CHECK_EVERY_MS).unref?.();
  return { available: true, check, talkFor: (phone: string) => schedules.get(phone)?.talk ?? null };
}
