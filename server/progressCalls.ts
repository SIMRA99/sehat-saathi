/**
 * Progress calls for the team: while the developer is away from the laptop, the coding agent writes a
 * short note into a text file on a branch of the public repo. This server reads that file once a minute
 * and, when the note is new, phones the developer and reads it out. If the note asks for it, the call
 * then listens, and what the developer said is written to this server's log.
 *
 * It is a tool for the team, not part of the product, and it is off unless PROGRESS_CALLS_URL is set.
 * A restart never repeats a call: the first note seen after a start counts as already spoken.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { phoneNumber, publicUrl } from './calls';
import { EMPTY_XML, escapeXml } from './callTalk';
import { PLAIN_VOICE, type CallVoice } from './callVoice';
import { indianTime } from './dailyCalls';
import { createRateLimiter, readLimit } from './security';

type Env = Record<string, string | undefined>;

const DEFAULT_DAILY_LIMIT = 40;
const MIN_GAP_MS = 8 * 60 * 1000;
const RETRY_AFTER_FAIL_MS = 2 * 60 * 1000;
const CHECK_EVERY_MS = 60_000;
const READ_ERROR_LOG_EVERY_MS = 10 * 60 * 1000;
const MAX_FILE_CHARS = 8000;
const MAX_NOTE_CHARS = 1200;
const MAX_HEARD_CHARS = 500;
const MAX_KEPT = 20;
const VOICE = 'voice="Polly.Raveena" language="en-IN"';

export type ProgressConfig = { url: string; number: string; authId: string; authToken: string; from: string; publicUrl: string; dailyLimit: number };
export type ProgressNote = { id: string; listen: false | 'en-IN' | 'hi-IN'; text: string };

/** Settings from the environment, or null when the feature is off (no https file address, number, Plivo keys or public address). */
export function readProgressCalls(env: Env): ProgressConfig | null {
  const url = env.PROGRESS_CALLS_URL?.trim() ?? '';
  if (!/^https:\/\//i.test(url)) return null;
  const number = phoneNumber(env.PROGRESS_CALL_NUMBER?.trim() || env.DAILY_CALL_NUMBER);
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const authToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const from = phoneNumber(env.PLIVO_FROM_NUMBER);
  const base = publicUrl(env);
  if (!number || !authId || !authToken || !from || !base) return null;
  return { url, number, authId, authToken, from, publicUrl: base, dailyLimit: readLimit(env.DAILY_LIMIT_PROGRESS_CALLS, DEFAULT_DAILY_LIMIT) };
}

const clean = (raw: unknown, max: number): string =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Line 1 is "#id", "#id listen" or "#id listen hi" (listen in Hindi); the rest is the words to speak. Anything else gives null. */
export function parseNote(raw: string): ProgressNote | null {
  const head = raw.slice(0, MAX_FILE_CHARS);
  const nl = head.search(/\r?\n/);
  const first = (nl < 0 ? head : head.slice(0, nl)).replace(/\r$/, '');
  const m = /^#([A-Za-z0-9._:-]{1,40})( listen( hi)?)?$/.exec(first);
  if (!m || nl < 0) return null;
  const text = clean(head.slice(nl), MAX_NOTE_CHARS);
  const listen = m[2] === undefined ? false : m[3] === undefined ? 'en-IN' : 'hi-IN';
  return text ? { id: m[1], listen, text } : null;
}

/** Cuts text into pieces of at most `max` characters, at the end of a sentence where there is one, otherwise at a space. */
export function pieces(text: string, max = 300): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf('.'), window.lastIndexOf('?'), window.lastIndexOf('!')) + 1;
    if (cut <= 0) {
      const space = rest.slice(0, max + 1).lastIndexOf(' ');
      cut = space > 0 ? space : max;
    }
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

const speak = (text: string) => `<Speak ${VOICE}>${escapeXml(text)}</Speak>`;
const HEAD = '<?xml version="1.0" encoding="UTF-8"?><Response>';

/** What the developer hears: the note, then either goodbye or a short wait for an instruction. `base` is the public address with the secret. */
export function noteXml(note: ProgressNote, base: string): string {
  const words = ['This is Saathi, with a progress update from your laptop.', ...pieces(note.text)].map(speak).join('');
  if (!note.listen) return `${HEAD}${words}${speak('That is all. Goodbye.')}<Hangup/></Response>`;
  // Everything before GetInput is outside it, so it is heard even if listening fails.
  return `${HEAD}${words}${speak('If you have an instruction for me, say it after this message, and then wait.')}`
    + `<GetInput action="${escapeXml(`${base}/heard`)}" method="POST" inputType="speech" language="${note.listen}" executionTimeout="20" speechEndTimeout="auto" retries="1" redirect="true" log="false">`
    + speak('Please speak now.')
    + '</GetInput>'
    + `${speak('I did not hear anything. Goodbye.')}<Hangup/></Response>`;
}

/** The reply after the developer spoke: it reads the words back and hangs up. */
export function heardXml(text: string): string {
  return `${HEAD}${speak(text ? `Got it. I heard: ${text}. Goodbye.` : 'I did not catch that. Goodbye.')}<Hangup/></Response>`;
}

type ProgressOpts = { env: Env; fetchImpl: typeof fetch; now: () => number; start?: boolean; voice?: CallVoice };
type Heard = { id: string; at: number; text: string };

export function registerProgressCalls(app: Express, opts: ProgressOpts): { available: boolean; check: () => Promise<void>; heard: () => Heard[] } {
  const voice = opts.voice ?? PLAIN_VOICE;
  const config = readProgressCalls(opts.env);
  if (!config) return { available: false, check: async () => {}, heard: () => [] };

  // Only an address with this server's own secret gets the words; it changes on every restart.
  const secret = randomUUID();
  const base = `${config.publicUrl}/voice/progress/${secret}`;
  const limit = createRateLimiter({ max: 30, now: opts.now });
  const kept: Heard[] = [];
  let seenFirst = false;
  let lastId: string | null = null;
  let speaking: ProgressNote | null = null;
  let lastCallAt: number | null = null;
  let lastFailAt: number | null = null;
  let lastReadErrorAt: number | null = null;
  let limitLoggedFor: string | null = null;
  let used = { day: indianTime(opts.now()).day, count: 0 };
  let busy = false;

  const read = async (): Promise<string | null> => {
    try {
      const res = await opts.fetchImpl(config.url, { signal: AbortSignal.timeout(8000), headers: { accept: 'text/plain' } });
      return res.ok ? await res.text() : null;
    } catch {
      return null;
    }
  };

  const ring = async (): Promise<boolean> => {
    try {
      const res = await opts.fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString('base64')}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: config.from, to: config.number, answer_url: `${base}/answer`, answer_method: 'POST', hangup_url: `${base}/hangup`, hangup_method: 'POST' }),
        signal: AbortSignal.timeout(8000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const run = async () => {
    const now = opts.now();
    const raw = await read();
    if (raw === null) {
      if (lastReadErrorAt === null || now - lastReadErrorAt >= READ_ERROR_LOG_EVERY_MS) {
        lastReadErrorAt = now;
        console.log('Progress call: could not read the note');
      }
      return;
    }
    const note = parseNote(raw);
    if (!note) return;
    // A restart must never repeat a call: the first note seen is taken as already spoken.
    if (!seenFirst) {
      seenFirst = true;
      lastId = note.id;
      return;
    }
    if (note.id === lastId) return;
    if (lastCallAt !== null && now - lastCallAt < MIN_GAP_MS) return;
    if (lastFailAt !== null && now - lastFailAt < RETRY_AFTER_FAIL_MS) return;
    const { day } = indianTime(now);
    if (used.day !== day) used = { day, count: 0 };
    if (used.count >= config.dailyLimit) {
      if (limitLoggedFor !== note.id) {
        limitLoggedFor = note.id;
        console.log('Progress call skipped: the daily limit is used up');
      }
      return;
    }
    const ok = await ring();
    if (ok) {
      used.count++;
      speaking = note;
      lastId = note.id;
      lastCallAt = now;
      console.log(`Progress call ${note.id}: placed`);
    } else {
      lastFailAt = now;
      console.log(`Progress call ${note.id}: the phone service refused it or could not be reached`);
    }
  };

  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      await run();
    } finally {
      busy = false;
    }
  };

  const send = (res: express.Response, xml: string) => void res.type('application/xml').send(xml);

  app.all('/voice/progress/:secret/answer', limit, async (req, res) => {
    if (req.params.secret !== secret || !speaking) return send(res, EMPTY_XML);
    console.log(`Progress call answered: ${speaking.id} (${speaking.listen ? `listening ${speaking.listen}` : 'not listening'})`);
    send(res, await voice.voiced(noteXml(speaking, base)));
  });

  app.all('/voice/progress/:secret/heard', limit, express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), async (req, res) => {
    if (req.params.secret !== secret) return send(res, EMPTY_XML);
    const text = clean(req.body?.Speech, MAX_HEARD_CHARS);
    const id = speaking?.id ?? 'unknown';
    if (!text) {
      console.log(`Progress call heard nothing (${id})`);
      return send(res, await voice.voiced(heardXml('')));
    }
    kept.push({ id, at: opts.now(), text });
    if (kept.length > MAX_KEPT) kept.splice(0, kept.length - MAX_KEPT);
    console.log(`Progress call heard (${id}): "${text}"`);
    send(res, await voice.voiced(heardXml(text)));
  });

  app.all('/voice/progress/:secret/hangup', limit, express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    if (req.params.secret !== secret) return send(res, EMPTY_XML);
    const b = req.body ?? {};
    const why = [b.HangupCauseName, b.HangupCause, b.HangupSource].filter((x) => typeof x === 'string' && x).join(' / ').replace(/[^\w /.-]/g, '').slice(0, 120);
    console.log(`Progress call ended (${why || 'no cause given'}, ${String(b.Duration ?? '?').replace(/\D/g, '')}s)`);
    send(res, '<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  if (opts.start !== false) setInterval(() => void check(), CHECK_EVERY_MS).unref?.();
  return { available: true, check, heard: () => [...kept] };
}
