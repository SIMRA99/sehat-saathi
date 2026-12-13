/**
 * Fast-track registration: Saathi phones the number typed on the welcome page and asks the questions
 * registration cannot do without, one at a time (Plivo GetInput, speech). When the call ends, the AI
 * turns the answers into a draft profile; without the AI, the answers are passed on as they were heard.
 *
 * The browser only gets the draft back, by a private id it was given. Nothing is registered here:
 * the app shows the draft for checking and will not start Saathi until the terms are signed.
 *
 * Calling a number typed into a public page costs money and can ring strangers, so: Indian mobile
 * numbers only, one call per number per 10 minutes, a few calls per minute per visitor, and a small
 * daily cap (DAILY_LIMIT_REGISTER_CALLS, default 5). FASTTRACK_CALLS=off turns it off.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express } from 'express';
import { escapeXml } from './callTalk';
import { fetchProviderText, providerRequest, readConfig, type LlmConfig } from './llm';
import { createDailyCap, createRateLimiter, readLimit, sameOriginOnly } from './security';
import { publicUrl } from './calls';
import { PLAIN_VOICE, type CallVoice } from './callVoice';

export type FtLang = 'hi' | 'en';
type QKey = 'caller' | 'elder' | 'callAs' | 'age' | 'address' | 'medicine' | 'more' | 'health';
export type FtStatus = 'calling' | 'in_call' | 'extracting' | 'ready' | 'failed';

export interface FtAnswer { q: QKey; text: string }
export interface FtSession {
  pollId: string; phone: string; lang: FtLang; status: FtStatus;
  step: number; answers: FtAnswer[]; silences: number; medicines: number;
  profile: FtProfile | null; aiUsed: boolean; expires: number;
  /** The caller asked for the built-in demo values: the app is opened as it is, nothing is extracted. */
  useDefaults: boolean;
  /** Times this call was rung again after being cut; `resume` is set until the ring-again is picked up; `ended` once the goodbye was said. */
  redials?: number; resume?: boolean; ended?: boolean;
}

/** What the call produced. Every field is checked and trimmed here; the app fills in the rest. */
export interface FtProfile {
  caller: { name: string; relation: string };
  elder: {
    name: string; addressAs: string; age: number | null; language: 'hi-IN' | 'en-IN' | 'kn-IN';
    gender: 'female' | 'male' | null; address: string; conditions: string[]; allergies: string[];
  };
  medicines: Array<{ name: string; description: string; purpose: string; times: Array<{ time: string; anchor: string }> }>;
}

export const FT_PATH = '/voice/fasttrack';
const SESSION_TTL_MS = 40 * 60 * 1000;
/** No wait between two calls to one number: a person trying it twice in a row is rung both times. */
export const NUMBER_COOLDOWN_MS = 0;
/** A call cut half way is rung again at once, this many times at most. */
export const MAX_REDIALS = 2;
const RESUME = { en: 'Sorry, the call got cut. Let us carry on.', hi: 'माफ़ कीजिए, फ़ोन कट गया था। आगे बढ़ते हैं।' } as const;
const MAX_MEDICINES = 6;
const LLM_TIMEOUT_MS = 20000;

const QUESTIONS: Record<FtLang, Record<QKey | 'intro' | 'end' | 'skip' | 'giveUp' | 'defaults', string>> = {
  hi: {
    intro: 'नमस्ते, मैं सेहत साथी बोल रही हूँ। आपने ऐप पर जल्दी रजिस्ट्रेशन के लिए यह कॉल माँगी थी। मैं कुछ छोटे सवाल पूछूँगी। हर सवाल के बाद आराम से बोलिए।',
    caller: 'पहला सवाल: आपका नाम क्या है, और जिनका ध्यान रखना है, उनसे आपका क्या रिश्ता है?',
    elder: 'मरीज़ का पूरा नाम क्या है, जिनका साथी ध्यान रखेगी?',
    callAs: 'साथी उन्हें किस नाम से बुलाए? उनके नाम से, या जैसे अम्मा, पापा, दादी?',
    age: 'उनकी उम्र कितनी है, और वो कौन सी भाषा बोलते हैं: हिंदी, अंग्रेज़ी या कन्नड़?',
    address: 'उनके घर का पूरा पता बताइए। यह सिर्फ़ इमरजेंसी में बताया जाता है।',
    medicine: 'अब दवाइयाँ। पहली दवाई का नाम बताइए, वो दिखती कैसी है, और कब लेनी होती है, जैसे सुबह नौ बजे नाश्ते के बाद।',
    more: 'और कोई दवाई है? हो तो उसका नाम, वो कैसी दिखती है और समय बताइए। नहीं तो बोलिए, बस।',
    health: 'आख़िरी सवाल: उन्हें कोई बीमारी है, या किसी चीज़ से एलर्जी है?',
    end: 'धन्यवाद। जानकारी ऐप पर भेज दी है। कृपया ऐप में सब जाँचिए और नियम पढ़कर साइन कीजिए। उसके बाद साथी शुरू हो जाएगी। नमस्ते।',
    skip: 'कोई बात नहीं, यह आप बाद में ऐप में भर सकते हैं।',
    giveUp: 'लगता है अभी बात करना ठीक नहीं है। कोई बात नहीं, बाकी जानकारी आप ऐप में भर सकते हैं। नमस्ते।',
    defaults: 'ठीक है, मैं डिफ़ॉल्ट वैल्यू इस्तेमाल करूँगी। कृपया अब ऐप खोलिए। नमस्ते।',
  },
  en: {
    intro: 'Hello, this is Sehat Saathi. You asked for this call to register quickly in the app. I will ask a few short questions. Please answer after each one.',
    caller: 'First: what is your name, and how are you related to the person Saathi will look after?',
    elder: 'What is the full name of the patient Saathi will look after?',
    callAs: 'What should Saathi call them? Their name, or something like Amma, Papa or Dadi?',
    age: 'How old are they, and which language do they speak: Hindi, English or Kannada?',
    address: 'What is their full home address? It is only read out in an emergency.',
    medicine: 'Now the medicines. Tell me the first medicine: its name, what it looks like, and when it is taken, like 9 am after breakfast.',
    more: 'Is there another medicine? If yes, tell me its name, what it looks like and when it is taken. If not, say no.',
    health: 'Last question: do they have any health conditions, or any allergies?',
    end: 'Thank you. The details are now in the app. Please check them there, then read and sign the terms. After that Saathi will start. Goodbye.',
    skip: 'No problem, you can fill that in the app later.',
    giveUp: 'It seems this is not a good time. No problem, you can fill in the rest in the app. Goodbye.',
    defaults: 'All right, I will use the default values. Please open the app now. Goodbye.',
  },
};

const ORDER: QKey[] = ['caller', 'elder', 'callAs', 'age', 'address', 'medicine', 'more', 'health'];
export const QUESTION_COUNT = ORDER.length;

/** "No more medicines." */
const NO_MORE = /^(no|nope|nothing|none|that'?s all|that is all|bas|nahi|nahin|nahi hai|koi nahi|बस|नहीं|नही|नहीं है|कोई नहीं|और नहीं|बस इतनी ही|इतना ही)[.!। ]*$/i;

/** "Skip this question" as the whole answer. Hindi is matched after NFC, so nukta forms are optional. */
const SKIP = new RegExp(
  '^(skip( it| this| that)?|स्किप|next( question)?|pass|leave it|later|not now|i don\'?t know|dont know|no idea|'
  + 'chho?d(o| do)|chodo|aage( badho)?|baad mein|pata nahi|'
  + 'छोड\u093C?ो|छोड\u093C? दो|आगे( बढ\u093C?ो)?|बाद में|पता नहीं)[\\s.!?,।]*$', 'i',
);

/** "Use the default values", said anywhere in the answer. */
const DEFAULTS = new RegExp(
  'use (the )?defaults?( values?)?|default values?|demo values?|use demo values|default rakho|default use karo|डिफ\u093C?ॉल्ट', 'i',
);

/** An Indian mobile number, as +91XXXXXXXXXX, or nothing. */
export function indianMobile(raw: unknown): string | undefined {
  const digits = typeof raw === 'string' ? raw.replace(/[\s()-]/g, '') : '';
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? `+91${m[1]}` : undefined;
}

const clean = (raw: unknown, max: number): string =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

export class FtStore {
  private items = new Map<string, FtSession>();
  private byPoll = new Map<string, string>();
  constructor(private now: () => number) {}
  add(phone: string, lang: FtLang): { token: string; session: FtSession } {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expires <= t) { this.items.delete(k); this.byPoll.delete(v.pollId); }
    const token = randomUUID();
    const session: FtSession = {
      pollId: randomUUID(), phone, lang, status: 'calling', step: -1, answers: [], silences: 0, medicines: 0, profile: null, aiUsed: false, expires: t + SESSION_TTL_MS, useDefaults: false,
    };
    this.items.set(token, session);
    this.byPoll.set(session.pollId, token);
    return { token, session };
  }
  get(token: string): FtSession | undefined {
    const s = this.items.get(token);
    return s && s.expires > this.now() ? s : undefined;
  }
  byPollId(id: string): FtSession | undefined {
    const token = this.byPoll.get(id);
    return token ? this.get(token) : undefined;
  }
  delete(token: string): void { const s = this.items.get(token); if (s) this.byPoll.delete(s.pollId); this.items.delete(token); }
}

const voice = (lang: FtLang) => (lang === 'hi' ? { voice: 'Polly.Aditi', lang: 'hi-IN' } : { voice: 'Polly.Raveena', lang: 'en-IN' });
const speak = (lang: FtLang, text: string) => `<Speak voice="${voice(lang).voice}" language="${voice(lang).lang}">${escapeXml(text)}</Speak>`;
/** The phone service rejects the whole call ("Invalid Answer XML", cut after 3 seconds) for a listening language it does not have, and it has no Hindi: every call listens with en-IN. */
const LISTEN = 'en-IN';
const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;

/** Ask one question and listen. Long answers (address, medicines) get more time. */
function askXml(s: FtSession, token: string, base: string, lines: string[], first: string[] = []): string {
  const q = ORDER[s.step];
  const long = q === 'address' || q === 'medicine' || q === 'more';
  return xml(
    first.map((l) => speak(s.lang, l)).join('')
    + `<GetInput action="${escapeXml(`${base}${FT_PATH}/turn/${token}`)}" method="POST" inputType="speech" language="${LISTEN}" `
    + `executionTimeout="${long ? 40 : 20}" speechEndTimeout="auto" retries="1" redirect="true" log="false">`
    + lines.map((l) => speak(s.lang, l)).join('')
    + '</GetInput>'
    // Nothing heard at all: Plivo falls through to here, which comes back as an empty answer.
    + `<Redirect method="POST">${escapeXml(`${base}${FT_PATH}/turn/${token}`)}</Redirect>`,
  );
}

/** When they pick up: the introduction and the first question. */
export function ftOpeningXml(s: FtSession, token: string, base: string): string {
  s.status = 'in_call';
  s.step = 0;
  const t = QUESTIONS[s.lang];
  // The introduction is spoken before listening starts, so it is heard whatever happens.
  return askXml(s, token, base, [t[ORDER[0]]], [t.intro]);
}

/** One answer in; the next question out, or the goodbye. `done` is true when the call is over. */
export function ftTurn(s: FtSession, token: string, base: string, heard: string): { xml: string; done: boolean } {
  const t = QUESTIONS[s.lang];
  const text = clean(heard, 600).normalize('NFC');
  const q = ORDER[s.step];
  if (!q) return { xml: xml(`${speak(s.lang, t.end)}<Hangup/>`), done: true };
  if (DEFAULTS.test(text)) {
    s.useDefaults = true;
    s.profile = null;
    s.status = 'ready';
    return { xml: xml(`${speak(s.lang, t.defaults)}<Hangup/>`), done: true };
  }
  let pre: string[] = [];
  const skipped = SKIP.test(text);
  if (!text || skipped) {
    // Nothing heard, or they chose to skip: no answer is recorded and the question is not repeated.
    s.silences = skipped ? 0 : s.silences + 1;
    if (s.silences >= 3) {
      s.status = 'extracting';
      return { xml: xml(`${speak(s.lang, t.giveUp)}<Hangup/>`), done: true };
    }
    pre = [t.skip];
    if (q === 'medicine' || q === 'more') s.step = ORDER.indexOf('health') - 1; // no medicine heard: go to health
  } else if (q === 'more' && NO_MORE.test(text)) {
    s.silences = 0;
    // no more medicines
  } else {
    s.silences = 0;
    s.answers.push({ q, text });
    if (q === 'medicine' || q === 'more') s.medicines++;
  }
  // After a medicine, keep asking for more until they say no (or there are enough).
  const again = (q === 'medicine' || q === 'more') && text && !skipped && !(q === 'more' && NO_MORE.test(text)) && s.medicines < MAX_MEDICINES;
  s.step = again ? ORDER.indexOf('more') : s.step + 1;
  if (s.step >= ORDER.length) {
    s.status = 'extracting';
    return { xml: xml(`${pre.map((l) => speak(s.lang, l)).join('')}${speak(s.lang, t.end)}<Hangup/>`), done: true };
  }
  return { xml: askXml(s, token, base, [...pre, t[ORDER[s.step]]]), done: false };
}

const ANCHORS = ['wake', 'bath', 'breakfast', 'prayer', 'lunch', 'dinner', 'sleep'];
const LANGS = ['hi-IN', 'en-IN', 'kn-IN'] as const;

/** A time of day to the nearest daily moment, when the AI did not give one. */
export function anchorFor(time: string): string {
  const h = Number(time.slice(0, 2));
  return h < 7 ? 'wake' : h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 22 ? 'dinner' : 'sleep';
}

const strings = (raw: unknown, n: number, max: number): string[] =>
  (Array.isArray(raw) ? raw : []).map((x) => clean(x, max)).filter(Boolean).slice(0, n);

/** The AI's JSON, made safe: wrong types become blanks for the family to fill in. */
export function sanitizeProfile(raw: unknown): FtProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  const e = (r.elder && typeof r.elder === 'object' ? r.elder : {}) as Record<string, unknown>;
  const c = (r.caller && typeof r.caller === 'object' ? r.caller : {}) as Record<string, unknown>;
  const age = Number(e.age);
  const meds = (Array.isArray(r.medicines) ? r.medicines : []).slice(0, MAX_MEDICINES).map((m: any) => {
    const times = (Array.isArray(m?.times) ? m.times : []).slice(0, 4).map((x: any) => {
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x?.time)) ? String(x.time) : '';
      if (!time) return null;
      return { time, anchor: ANCHORS.includes(String(x?.anchor)) ? String(x.anchor) : anchorFor(time) };
    }).filter(Boolean) as Array<{ time: string; anchor: string }>;
    return { name: clean(m?.name, 60), description: clean(m?.description, 120), purpose: clean(m?.purpose, 60), times };
  }).filter((m: { name: string }) => m.name);
  return {
    caller: { name: clean(c.name, 60), relation: clean(c.relation, 30) },
    elder: {
      name: clean(e.name, 60), addressAs: clean(e.addressAs, 30),
      age: Number.isFinite(age) && age >= 30 && age <= 120 ? Math.round(age) : null,
      language: LANGS.includes(e.language as (typeof LANGS)[number]) ? e.language as FtProfile['elder']['language'] : 'hi-IN',
      gender: e.gender === 'male' || e.gender === 'female' ? e.gender : null,
      address: clean(e.address, 300), conditions: strings(e.conditions, 8, 60), allergies: strings(e.allergies, 8, 60),
    },
    medicines: meds,
  };
}

/** Without the AI: what was heard goes into the fields as it is, for the family to tidy up. */
export function rawProfile(s: FtSession): FtProfile {
  const said = (q: QKey) => s.answers.filter((a) => a.q === q).map((a) => a.text);
  return {
    caller: { name: said('caller')[0] ?? '', relation: '' },
    elder: { name: said('elder')[0] ?? '', addressAs: (said('callAs')[0] ?? '').slice(0, 40), age: null, language: s.lang === 'en' ? 'en-IN' : 'hi-IN', gender: null, address: said('address')[0] ?? '', conditions: said('health'), allergies: [] },
    medicines: [...said('medicine'), ...said('more')].map((text) => ({ name: text.slice(0, 60), description: text.slice(0, 120), purpose: '', times: [] })),
  };
}

export function extractionPrompt(s: FtSession): string {
  const lines = s.answers.map((a) => `${a.q}: ${a.text}`).join('\n');
  return [
    'A family member answered registration questions on a phone call for Sehat Saathi, a medicine-reminder companion for an elderly person.',
    'Speech recognition may have errors; correct obvious ones (medicine names especially), but never invent facts that were not said.',
    'Answers (question key: what was heard):',
    lines || '(nothing was heard)',
    '',
    'Return only JSON in this shape, leaving a field empty ("" or [] or null) if it was not said:',
    '{"caller":{"name":"","relation":"son|daughter|spouse|neighbour|..."},',
    ' "elder":{"name":"","addressAs":"Amma|Papa|...","age":null,"language":"hi-IN|en-IN|kn-IN","gender":"female|male|null","address":"","conditions":[],"allergies":[]},',
    ' "medicines":[{"name":"","description":"what it looks like, e.g. small white round tablet","purpose":"what it is for, if said","times":[{"time":"HH:MM 24-hour","anchor":"wake|bath|breakfast|prayer|lunch|dinner|sleep"}]}]}',
    'elder.name is the patient\'s full name (from "elder"). elder.addressAs is what Saathi should call them (from "callAs"): a word like Amma, Papa, Dadi, or their own name if that is what was said.',
    'If the caller says they are the person being looked after, put their own details in elder and leave caller.relation as "self".',
    'Use English (Latin script) for names, descriptions and address. Times like "after breakfast" with no clock time: use 09:00 breakfast, 13:30 lunch, 20:30 dinner, 22:00 sleep, 06:30 wake.',
  ].join('\n');
}

export async function extractProfile(s: FtSession, config: LlmConfig | null, fetchImpl: typeof fetch): Promise<void> {
  if (s.useDefaults) return;
  let profile: FtProfile | null = null;
  if (config && s.answers.length) {
    const prompt = extractionPrompt(s);
    const req = providerRequest(config, {
      openaiBody: { model: config.model, response_format: { type: 'json_object' }, max_completion_tokens: 2000, messages: [{ role: 'user', content: prompt }] },
      anthropicBody: { model: config.model, max_tokens: 1500, messages: [{ role: 'user', content: prompt }] },
    });
    const raw = await fetchProviderText(config, req, LLM_TIMEOUT_MS, fetchImpl);
    try {
      const m = raw ? /\{[\s\S]*\}/.exec(raw) : null;
      profile = m ? sanitizeProfile(JSON.parse(m[0])) : null;
    } catch { profile = null; }
  }
  s.aiUsed = !!profile;
  s.profile = profile ?? rawProfile(s);
  if (!s.useDefaults) s.status = 'ready';
}

export function readPlivo(env: Record<string, string | undefined>): { authId: string; authToken: string; from: string; base: string } | null {
  if (/^(off|false|0|no)$/i.test(env.FASTTRACK_CALLS?.trim() ?? '')) return null;
  const authId = env.PLIVO_AUTH_ID?.trim() ?? '';
  const authToken = env.PLIVO_AUTH_TOKEN?.trim() ?? '';
  const from = (env.PLIVO_FROM_NUMBER ?? '').replace(/[\s()-]/g, '');
  const base = publicUrl(env);
  return authId && authToken && /^\+\d{8,15}$/.test(from) && base ? { authId, authToken, from, base } : null;
}

export function registerFastTrack(app: Express, opts: { env: Record<string, string | undefined>; fetchImpl: typeof fetch; now: () => number; voice?: CallVoice }): { available: boolean } {
  const voice = opts.voice ?? PLAIN_VOICE;
  const plivo = readPlivo(opts.env);
  const llm = readConfig(opts.env);
  const store = new FtStore(opts.now);
  const limit = createRateLimiter({ max: 3, now: opts.now });
  const pollLimit = createRateLimiter({ max: 60, now: opts.now });
  const voiceLimit = createRateLimiter({ max: 120, now: opts.now });
  const cap = createDailyCap({ max: readLimit(opts.env.DAILY_LIMIT_REGISTER_CALLS, 40), now: opts.now });
  const lastCall = new Map<string, number>();
  const base = plivo?.base ?? '';
  const finish = (s: FtSession) => {
    if (s.useDefaults) return;
    if (s.status !== 'ready' && s.status !== 'extracting') s.status = 'extracting';
    void extractProfile(s, llm, opts.fetchImpl);
  };

  /** Asks the phone service to ring the number for this session. */
  const place = async (token: string, phone: string): Promise<boolean> => {
    try {
      const r = await opts.fetchImpl(`https://api.plivo.com/v1/Account/${plivo!.authId}/Call/`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${plivo!.authId}:${plivo!.authToken}`).toString('base64')}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: plivo!.from, to: phone, answer_method: 'POST', hangup_method: 'POST',
          answer_url: `${base}${FT_PATH}/answer/${token}`, hangup_url: `${base}${FT_PATH}/hangup/${token}`,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) console.warn(`Registration call was refused by the phone service (HTTP ${r.status})`);
      return r.ok;
    } catch {
      console.warn('Could not reach the phone service');
      return false;
    }
  };

  app.all(`${FT_PATH}/answer/:token`, voiceLimit, async (req, res) => {
    const s = store.get(String(req.params.token));
    console.log(`Registration call answered (${s ? 'session found' : 'unknown or expired'}, ${s?.lang ?? '?'})`);
    const token = String(req.params.token);
    if (s && s.step < 0) return void res.type('application/xml').send(await voice.voiced(ftOpeningXml(s, token, base)));
    // Rung again after the call was cut: carry on from the question she was on.
    if (s && s.resume && s.status === 'in_call' && ORDER[s.step]) {
      s.resume = false;
      return void res.type('application/xml').send(await voice.voiced(askXml(s, token, base, [QUESTIONS[s.lang][ORDER[s.step]]], [RESUME[s.lang]])));
    }
    res.type('application/xml').send(xml('<Hangup/>'));
  });

  app.all(`${FT_PATH}/turn/:token`, voiceLimit, express.urlencoded({ extended: false, limit: '16kb' }), express.json({ limit: '16kb' }), async (req, res) => {
    const token = String(req.params.token);
    const s = store.get(token);
    if (!s || s.status !== 'in_call') return void res.type('application/xml').send(xml('<Hangup/>'));
    const heard = typeof req.body?.Speech === 'string' ? req.body.Speech : '';
    console.log(`Registration call: answer ${s.step + 1} ${heard ? 'heard' : 'empty'}`);
    const out = ftTurn(s, token, base, heard);
    if (out.done) { s.ended = true; finish(s); }
    res.type('application/xml').send(await voice.voiced(out.xml));
  });

  // When the call ends for any reason. Hung up half way: use what was said so far.
  app.all(`${FT_PATH}/hangup/:token`, voiceLimit, express.urlencoded({ extended: false, limit: '16kb' }), (req, res) => {
    const s = store.get(String(req.params.token));
    const b = req.body ?? {};
    const why = [b.HangupCauseName, b.HangupCause, b.HangupSource].filter((x) => typeof x === 'string' && x).join(' / ').replace(/[^\w /.-]/g, '').slice(0, 120);
    console.log(`Registration call ended (${why || 'no cause given'}, ${String(b.Duration ?? '?').replace(/\D/g, '')}s, ${s ? `after question ${s.step + 1}` : 'session gone'}, ${s?.lang ?? '?'})`);
    if (s && (s.status === 'in_call' || s.status === 'calling')) {
      if (s.status === 'calling') s.status = 'failed'; // never picked up
      else if (!s.ended && ORDER[s.step] && (s.redials ?? 0) < MAX_REDIALS) {
        // Cut half way: ring again at once and carry on.
        s.redials = (s.redials ?? 0) + 1;
        s.resume = true;
        console.log(`Registration call was cut: ringing again (${s.redials} of ${MAX_REDIALS})`);
        void place(String(req.params.token), s.phone).then((ok) => { if (!ok) finish(s); });
      } else finish(s);
    }
    res.type('application/xml').send(xml(''));
  });

  app.post('/api/fasttrack', sameOriginOnly, limit, express.json({ limit: '2kb' }), (req, res, next) => {
    if (!plivo) return void res.json({ status: 'not_available' });
    const phone = indianMobile(req.body?.phone);
    if (!phone) return void res.status(400).json({ status: 'bad_number' });
    const at = lastCall.get(phone);
    if (at !== undefined && opts.now() - at < NUMBER_COOLDOWN_MS) return void res.json({ status: 'already_called' });
    next();
  }, cap, async (req, res) => {
    const phone = indianMobile(req.body.phone)!;
    const lang: FtLang = req.body?.lang === 'en' ? 'en' : 'hi';
    lastCall.set(phone, opts.now());
    const { token, session } = store.add(phone, lang);
    if (!(await place(token, phone))) {
      store.delete(token); lastCall.delete(phone);
      return void res.json({ status: 'error' });
    }
    res.json({ status: 'ok', id: session.pollId, questions: QUESTION_COUNT });
  });

  // The browser that asked for the call checks on it here, by the private id it was given.
  app.get('/api/fasttrack/:id', sameOriginOnly, pollLimit, (req, res) => {
    const s = store.byPollId(String(req.params.id));
    if (!s) return void res.status(404).json({ status: 'gone' });
    res.json({
      status: s.status, step: Math.max(0, Math.min(s.step, QUESTION_COUNT)), questions: QUESTION_COUNT,
      phone: s.phone, profile: s.status === 'ready' ? s.profile : null, aiUsed: s.aiUsed, defaults: s.useDefaults,
    });
  });

  return { available: Boolean(plivo) };
}
