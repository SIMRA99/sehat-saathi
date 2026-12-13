/**
 * A phone call at set times each day: Saathi rings one number and says it is medicine time.
 *
 * The family can type a mobile number and the times in the app (up to five numbers), and press "Call me
 * now" to hear a call at once. One fixed number can also come from the environment (DAILY_CALL_NUMBER);
 * the browser cannot change or delete that one. It needs Plivo and a public https address, like the
 * emergency calls. Times are Indian time (default 08:00, 14:00 and 20:00).
 *
 * The server does not know whether a dose was taken, so the call never says "take it now": it asks
 * her to open Sehat Saathi, which does know.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { phoneNumber, publicUrl } from './calls';
import { EMPTY_XML } from './callTalk';
import type { Queryable } from './database';
import { indianMobile } from './fastTrack';
import { createRateLimiter, readLimit, sameOriginOnly } from './security';

type Env = Record<string, string | undefined>;

export const DAILY_PATH = '/voice/daily';
export const DEFAULT_TIMES = [8 * 60, 14 * 60, 20 * 60];
/** A call is still placed this long after its time (a slow tick or a short pause), not later. */
export const LATE_WINDOW_MIN = 10;
const MAX_TIMES = 6;
const MAX_SCHEDULES = 5;
const DEFAULT_DAILY_LIMIT = 20;
const TEST_COOLDOWN_MS = 2 * 60 * 1000;
const CHECK_EVERY_MS = 30_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** `fixed` is the number from the environment, if any; the browser cannot change it. */
export type DailyCallConfig = { authId: string; authToken: string; from: string; fixed: string | null; publicUrl: string; times: number[] };
type Entry = { phone: string; times: number[]; schedule: DailySchedule };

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

async function ring(config: DailyCallConfig, to: string, answerUrl: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString('base64')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to, answer_url: answerUrl, answer_method: 'POST' }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

type DailyOpts = { env: Env; fetchImpl: typeof fetch; now: () => number; start?: boolean; db?: Queryable };

export function registerDailyCalls(app: Express, opts: DailyOpts): { available: boolean; check: () => Promise<void> } {
  const config = readDailyCalls(opts.env);
  const guard = [sameOriginOnly, createRateLimiter({ max: 10, now: opts.now }), express.json({ limit: '2kb' })];
  const post = (path: string, handler: (body: Record<string, unknown>) => Promise<{ status: string; [k: string]: unknown }>) =>
    app.post(path, ...guard, (req, res, next) => {
      if (!config) return void res.json({ status: 'not_available' });
      handler(req.body ?? {}).then((out) => res.json(out), next);
    });

  if (!config) {
    for (const path of ['', '/status', '/remove', '/test']) post(`/api/daily-calls${path}`, async () => ({ status: 'not_available' }));
    return { available: false, check: async () => {} };
  }

  // Only an address with this server's own secret gets the words; it changes on every restart.
  const secret = randomUUID();
  const limit = createRateLimiter({ max: 30, now: opts.now });
  const db = opts.db;
  const dailyLimit = readLimit(opts.env.DAILY_LIMIT_DAILY_CALLS, DEFAULT_DAILY_LIMIT);
  const schedules = new Map<string, Entry>();
  const lastTest = new Map<string, number>();
  let used = { day: indianTime(opts.now()).day, count: 0 };

  const addEntry = (phone: string, times: number[]) => schedules.set(phone, { phone, times, schedule: new DailySchedule(times, opts.now()) });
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

  app.all(`${DAILY_PATH}/:secret/:minute`, limit, (req, res) => {
    const minute = Number(req.params.minute);
    const ok = req.params.secret === secret && Number.isInteger(minute) && minute >= 0 && minute < 24 * 60;
    console.log(`Daily call answered: ${ok ? clock(minute) : 'unknown address, hung up'}`);
    res.type('application/xml').send(ok ? dailyXml(minute) : EMPTY_XML);
  });

  post('/api/daily-calls/status', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    await ready;
    const entry = schedules.get(phone);
    return { status: 'ok', times: entry ? entry.times.map(clock) : null, fixed: phone === config.fixed };
  });

  post('/api/daily-calls', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    const times = strictTimes(body.times);
    if (!times) return { status: 'bad_times' };
    await ready;
    if (phone === config.fixed) return { status: 'fixed' };
    if (!schedules.has(phone) && browserMade() >= MAX_SCHEDULES) return { status: 'full' };
    addEntry(phone, times);
    await saveRow(phone, times);
    return { status: 'ok' };
  });

  post('/api/daily-calls/remove', async (body) => {
    const phone = indianMobile(body.phone);
    if (!phone) return { status: 'bad_number' };
    await ready;
    if (phone === config.fixed) return { status: 'fixed' };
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
    const ok = await ring(config, phone, `${config.publicUrl}${DAILY_PATH}/${secret}/${minute}`, opts.fetchImpl);
    if (!ok) lastTest.delete(phone);
    console.log(`Daily call test for ${clock(minute)}: ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
    return { status: ok ? 'ok' : 'error' };
  });

  const check = async () => {
    await ready;
    for (const entry of [...schedules.values()]) {
      for (const minute of entry.schedule.due(opts.now())) {
        if (!takeCall()) {
          console.log(`Daily call for ${clock(minute)} skipped: the daily limit is used up`);
          continue;
        }
        const ok = await ring(config, entry.phone, `${config.publicUrl}${DAILY_PATH}/${secret}/${minute}`, opts.fetchImpl);
        // Status only: never the number.
        console.log(`Daily call for ${clock(minute)}: ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
      }
    }
  };
  if (opts.start !== false) setInterval(() => void check(), CHECK_EVERY_MS).unref?.();
  return { available: true, check };
}
