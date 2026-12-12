/**
 * Real phone calls in an emergency, through Plivo or Twilio.
 *
 * The numbers live only in the server's environment. The browser can ask for "family", "guardian" or
 * "helpline", never for a number, so a public link cannot be used to ring strangers. Emergency
 * services are never dialled from here.
 *
 * Plivo reads the call's words from a web address on this server, so it works only where the app has
 * a public https address (the deployed app). Twilio takes the words in the request; a trial account
 * refuses them and plays its own sample message instead.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { createDailyCap, createRateLimiter, readLimit, sameOriginOnly } from './security';

export const CALL_ROLES = ['family', 'guardian', 'helpline'] as const;
export type CallRole = (typeof CALL_ROLES)[number];

export type CallConfig = {
  numbers: Partial<Record<CallRole, string>>;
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
const EMERGENCY_NUMBERS = new Set(['100', '101', '102', '108', '112', '14416']);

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

  // Plivo first: it speaks Saathi's own words.
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const plivoToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const plivoFrom = phoneNumber(env.PLIVO_FROM_NUMBER);
  const url = publicUrl(env);
  if (authId && plivoToken && plivoFrom && url) return { provider: 'plivo', authId, authToken: plivoToken, from: plivoFrom, publicUrl: url, numbers };

  const accountSid = env.TWILIO_ACCOUNT_SID?.trim() ?? '';
  const authToken = env.TWILIO_AUTH_TOKEN?.trim() ?? '';
  const from = phoneNumber(env.TWILIO_FROM_NUMBER);
  if (/^AC[0-9a-f]{32}$/i.test(accountSid) && authToken && from) return { provider: 'twilio', accountSid, authToken, from, numbers };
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

async function placePlivoCall(config: Extract<CallConfig, { provider: 'plivo' }>, to: string, name: string, answers: AnswerStore, fetchImpl: typeof fetch): Promise<boolean> {
  const token = answers.add(name);
  try {
    const res = await fetchImpl(`https://api.plivo.com/v1/Account/${config.authId}/Call/`, {
      method: 'POST',
      headers: { authorization: basic(config.authId, config.authToken), 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to, answer_url: `${config.publicUrl}${ANSWER_PATH}/${token}`, answer_method: 'POST' }),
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

export function placeCall(config: CallConfig, to: string, name: string, answers: AnswerStore, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  return config.provider === 'plivo' ? placePlivoCall(config, to, name, answers, fetchImpl) : placeTwilioCall(config, to, name, fetchImpl);
}

export function registerCalls(app: Express, opts: { env: Record<string, string | undefined>; fetchImpl: typeof fetch; now: () => number }): { available: boolean; provider: CallConfig['provider'] | null } {
  const config = readCallConfig(opts.env);
  const answers = new AnswerStore(opts.now);
  const limit = createRateLimiter({ max: 6, now: opts.now });
  const answerLimit = createRateLimiter({ max: 30, now: opts.now });
  const cap = createDailyCap({ max: readLimit(opts.env.DAILY_LIMIT_CALLS, 10), now: opts.now });
  const lastCall = new Map<CallRole, number>();

  // Plivo fetches the words here. Outside /api, so the demo passcode does not lock Plivo out.
  // An unknown address gets no words at all: it cannot be used to make the line say anything.
  app.all(`${ANSWER_PATH}/:token`, answerLimit, (req, res) => {
    const name = answers.get(String(req.params.token));
    res.type('application/xml').send(name ? plivoXml(name) : '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  });

  app.all(INCOMING_PATH, answerLimit, (_req, res) => { res.type('application/xml').send(INCOMING_XML); });

  app.post('/api/call', sameOriginOnly, limit, express.json({ limit: '1kb' }), (req, res, next) => {
    // Checked before the daily cap, so a request that would ring nobody does not use it up.
    const role = req.body?.role as CallRole;
    if (!CALL_ROLES.includes(role)) return void res.status(400).json({ status: 'error' });
    if (!config?.numbers[role]) return void res.json({ status: 'not_set' });
    const at = lastCall.get(role);
    if (at !== undefined && opts.now() - at < CALL_COOLDOWN_MS) return void res.json({ status: 'already_calling' });
    next();
  }, cap, async (req, res) => {
    const role = req.body.role as CallRole;
    lastCall.set(role, opts.now());
    const ok = await placeCall(config!, config!.numbers[role]!, spokenName(req.body.name), answers, opts.fetchImpl);
    if (!ok) lastCall.delete(role);
    res.json({ status: ok ? 'ok' : 'error' });
  });
  return { available: Boolean(config), provider: config?.provider ?? null };
}
