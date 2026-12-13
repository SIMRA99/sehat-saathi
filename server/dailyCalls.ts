/**
 * A phone call at set times each day: Saathi rings one number and says it is medicine time.
 *
 * The number lives only in the server's environment (DAILY_CALL_NUMBER); nothing in the browser can
 * start one of these calls or change who is rung. It needs Plivo and a public https address, like the
 * emergency calls. Times are Indian time (DAILY_CALL_TIMES, default 08:00, 14:00 and 20:00).
 *
 * The server does not know whether a dose was taken, so the call never says "take it now": it asks
 * her to open Sehat Saathi, which does know.
 */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { phoneNumber, publicUrl } from './calls';
import { EMPTY_XML } from './callTalk';
import { createRateLimiter } from './security';

type Env = Record<string, string | undefined>;

export const DAILY_PATH = '/voice/daily';
export const DEFAULT_TIMES = [8 * 60, 14 * 60, 20 * 60];
/** A call is still placed this long after its time (a slow tick or a short pause), not later. */
export const LATE_WINDOW_MIN = 10;
const MAX_TIMES = 6;
const CHECK_EVERY_MS = 30_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type DailyCallConfig = { authId: string; authToken: string; from: string; to: string; publicUrl: string; times: number[] };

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

export function readDailyCalls(env: Env): DailyCallConfig | null {
  const to = phoneNumber(env.DAILY_CALL_NUMBER);
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const authToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const from = phoneNumber(env.PLIVO_FROM_NUMBER);
  const url = publicUrl(env);
  if (!to || !authId || !authToken || !from || !url) return null;
  return { authId, authToken, from, to, publicUrl: url, times: parseTimes(env.DAILY_CALL_TIMES) };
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

async function ring(config: DailyCallConfig, answerUrl: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString('base64')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to: config.to, answer_url: answerUrl, answer_method: 'POST' }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function registerDailyCalls(app: Express, opts: { env: Env; fetchImpl: typeof fetch; now: () => number; start?: boolean }): { times: string[] | null; check: () => Promise<void> } {
  const config = readDailyCalls(opts.env);
  if (!config) return { times: null, check: async () => {} };
  // Only an address with this server's own secret gets the words; it changes on every restart.
  const secret = randomUUID();
  const schedule = new DailySchedule(config.times, opts.now());
  const limit = createRateLimiter({ max: 30, now: opts.now });

  app.all(`${DAILY_PATH}/:secret/:minute`, limit, (req, res) => {
    const minute = Number(req.params.minute);
    const ok = req.params.secret === secret && config.times.includes(minute);
    console.log(`Daily call answered: ${ok ? clock(minute) : 'unknown address, hung up'}`);
    res.type('application/xml').send(ok ? dailyXml(minute) : EMPTY_XML);
  });

  const check = async () => {
    for (const minute of schedule.due(opts.now())) {
      const ok = await ring(config, `${config.publicUrl}${DAILY_PATH}/${secret}/${minute}`, opts.fetchImpl);
      // Status only: never the number.
      console.log(`Daily call for ${clock(minute)}: ${ok ? 'placed' : 'the phone service refused it or could not be reached'}`);
    }
  };
  if (opts.start !== false) setInterval(() => void check(), CHECK_EVERY_MS).unref?.();
  return { times: config.times.map(clock), check };
}
