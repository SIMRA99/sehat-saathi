import { readRates } from './rates';
import type { Queryable } from './database';
import { PgVaultStore, registerVault, type VaultStore } from './vault';
import express from 'express';
import path from 'node:path';
import { callAgentLlm, callPhotoLlm, readConfig, sanitizeAgentRequest, sanitizePhotoRequest, TRIAL_MODELS } from './llm';
import {
  callSarvamStt,
  callSarvamTts,
  normalizeSttLang,
  readSarvamKey,
  SARVAM_STT_MODEL,
  ttsModelFor,
  sanitizeTtsRequest,
  sarvamRefusing,
  ttsSpeakerFor,
  MAX_TTS_CHARS,
  wantsDetection,
  type TtsLang,
  type TtsRequest,
} from './sarvam';
import { sentencesOf, TtsCache } from './ttsCache';
import { toDevanagari } from '../client/src/logic/normalize';
import { registerPhotoRoutes } from './photoRoutes';
import { registerRealtimeStt, type StreamLimits, type UpstreamCtor } from './realtime';
import { registerPolice } from './police';
import { registerCalls, publicUrl } from './calls';
import { createCallVoice } from './callVoice';
import { registerFastTrack } from './fastTrack';
import { registerDailyCalls } from './dailyCalls';
import { registerProgressCalls } from './progressCalls';
import { createDailyCap, createDemoPasscodeGate, createRateLimiter, provenSameOriginOnly, readLimit, sameOriginOnly } from './security';

export interface CreateAppOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  clientDir?: string;
  /** tests only: the socket and timings of the realtime STT relay */
  webSocketImpl?: UpstreamCtor;
  streamLimits?: Partial<StreamLimits>;
  /** Postgres (from DATABASE_URL, made in index.ts): family copies and photo originals are kept there */
  db?: Queryable | null;
  /** tests only: a stand-in for the database's family copies */
  vaultStore?: VaultStore | null;
}

export function createApp(opts: CreateAppOptions = {}) {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const llm = readConfig(env);
  const sarvamKey = readSarvamKey(env);
  /** Local Whisper service URL (disabled when STT_URL is explicitly empty). */
  const sttUrl = env.STT_URL === '' ? '' : (env.STT_URL || 'http://127.0.0.1:8765').replace(/\/$/, '');
  const clientDir = opts.clientDir ?? path.resolve(process.cwd(), 'client/dist');

  const app = express();
  app.disable('x-powered-by');
  // Behind a hosting proxy (e.g. Render), trust one hop so per-IP rate limits see real client IPs.
  if (env.TRUST_PROXY?.trim() === '1') app.set('trust proxy', 1);

  // Per address, per minute. A hall's Wi-Fi puts every phone behind one address, and a noisy room sends many
  // clips, so these are wide; the daily caps below are what bound the spend.
  const ttsLimit = createRateLimiter({ max: 300, now });
  const sttLimit = createRateLimiter({ max: 150, now });
  const chatLimit = createRateLimiter({ max: 120, now });
  const photoLimit = createRateLimiter({ max: 10, now });

  // Global daily caps so a public link cannot spend unlimited AI / Sarvam credit.
  const chatCap = createDailyCap({ max: readLimit(env.DAILY_LIMIT_CHAT, 2000), now });
  const ttsCap = createDailyCap({ max: readLimit(env.DAILY_LIMIT_TTS, 3000), now });
  const sttCap = createDailyCap({ max: readLimit(env.DAILY_LIMIT_STT, 2000), now });
  const photoCap = createDailyCap({ max: readLimit(env.DAILY_LIMIT_PHOTO, 100), now });

  const ttsCache = new TtsCache({ now });
  // Sentences made ahead of the browser's request have their own daily cap.
  const aheadCap = { used: 0, day: '', max: readLimit(env.DAILY_LIMIT_TTS_AHEAD, 1000) };
  const allowAhead = () => {
    const day = new Date(now()).toISOString().slice(0, 10);
    if (aheadCap.day !== day) { aheadCap.day = day; aheadCap.used = 0; }
    return aheadCap.used++ < aheadCap.max;
  };
  /** Starts the audio for the first sentences of a reply so it is ready when the browser asks. Never throws, never logs words. */
  const makeAhead = (reply: string, lang: TtsLang, body: unknown) => {
    if (!sarvamKey || sarvamRefusing()) return;
    const tts = (body as { tts?: { voice?: unknown; slow?: unknown } } | null | undefined)?.tts;
    // The man's voice is English-only.
    const voice = tts?.voice === 'male' && lang === 'en-IN' ? 'male' : undefined;
    const slow = tts?.slow === true;
    for (const sentence of sentencesOf(reply).slice(0, 3)) {
      const text = (lang === 'hi-IN' ? toDevanagari(sentence) : sentence).trim().slice(0, MAX_TTS_CHARS);
      if (!text) continue;
      const ttsReq: TtsRequest = { text, lang, slow, ...(voice ? { voice } : {}) };
      const key = TtsCache.key(ttsSpeakerFor(voice, env, lang), lang, slow, text);
      if (ttsCache.has(key) || !allowAhead()) continue;
      void ttsCache.fetch(key, () => callSarvamTts(sarvamKey, ttsReq, fetchImpl)).catch(() => undefined);
    }
  };

  // Optional passcode for public demos (no-op when DEMO_PASSCODE is unset).
  app.use('/api', createDemoPasscodeGate(env.DEMO_PASSCODE));
  const realtime = registerRealtimeStt(app, { env, sarvamKey, now, webSocketImpl: opts.webSocketImpl, limits: opts.streamLimits });

  /** Is local Whisper up? Checked at most every 10 seconds. */
  let stt = { status: 'off' as 'ok' | 'off', model: '', checked: 0 };
  async function sttStatus() {
    if (!sttUrl) return { status: 'off' as const, model: '' };
    if (now() - stt.checked < 10_000) return stt;
    try {
      const res = await fetchImpl(`${sttUrl}/health`, { signal: AbortSignal.timeout(1500) });
      const body = (await res.json()) as { model?: string };
      stt = { status: res.ok ? 'ok' : 'off', model: body.model ?? '', checked: now() };
    } catch {
      stt = { status: 'off', model: '', checked: now() };
    }
    return stt;
  }

  app.get('/api/health', sameOriginOnly, async (_req, res) => {
    const s = await sttStatus();
    // No credits left at Sarvam: say so, and the page uses the browser's own speech until it recovers.
    const hasSarvam = Boolean(sarvamKey) && !sarvamRefusing();
    const sttEngine = hasSarvam ? 'sarvam' : s.status === 'ok' ? 'whisper' : 'browser';
    const ttsEngine = hasSarvam ? 'sarvam' : 'browser';
    res.json({
      ok: true,
      llm: llm ? 'key_set' : 'key_not_set',
      llmProvider: llm?.provider ?? null,
      stt: hasSarvam || s.status === 'ok' ? 'ok' : 'off',
      sttModel: hasSarvam ? SARVAM_STT_MODEL : s.model,
      sttEngine,
      sttStream: realtime.available && hasSarvam,
      tts: ttsEngine,
      ttsEngine,
      ttsModel: hasSarvam ? ttsModelFor(env) : null,
      rates: readRates(env),
      calls: calls.available,
      callProvider: calls.provider,
      fastTrack: fastTrack.available,
      dailyCalls: dailyCalls.available,
      progressCalls: progress.available,
      cloud: vault.available,
    });
  });

  app.post('/api/tts', sameOriginOnly, ttsLimit, ttsCap, express.json({ limit: '16kb' }), async (req, res) => {
    if (!sarvamKey) return void res.status(503).json({ status: 'tts_off' });
    const ttsReq = sanitizeTtsRequest(req.body);
    if (!ttsReq) return void res.status(400).json({ status: 'error' });
    const key = TtsCache.key(ttsSpeakerFor(ttsReq.voice, env, ttsReq.lang), ttsReq.lang, ttsReq.slow, ttsReq.text);
    const audio = await ttsCache.fetch(key, () => callSarvamTts(sarvamKey, ttsReq, fetchImpl));
    if (!audio) return void res.status(502).json({ status: 'error' });
    res.status(200).type('audio/wav').send(audio);
  });

  // One spoken clip as WAV -> text, via Sarvam STT when configured, else local Whisper.
  app.post('/api/stt', sameOriginOnly, sttLimit, sttCap, express.raw({ type: ['audio/wav', 'audio/x-wav', 'application/octet-stream'], limit: '8mb' }), async (req, res) => {
    const lang = normalizeSttLang(req.query.lang);
    if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ status: 'error' });
    if (sarvamKey) {
      const result = await callSarvamStt(sarvamKey, req.body, lang, fetchImpl, wantsDetection(req.query.lang));
      if (!result) return void res.status(502).json({ status: 'error' });
      res.json({ status: 'ok', ...result, engine: 'sarvam' });
      return;
    }
    if (!sttUrl) return void res.status(503).json({ status: 'stt_off' });
    try {
      const r = await fetchImpl(`${sttUrl}/transcribe?lang=${lang}`, {
        method: 'POST', headers: { 'content-type': 'audio/wav' }, body: new Uint8Array(req.body), signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) return void res.status(502).json({ status: 'error' });
      res.json({ status: 'ok', ...((await r.json()) as Record<string, unknown>), engine: 'whisper' });
    } catch {
      stt = { status: 'off', model: '', checked: now() };
      res.status(503).json({ status: 'stt_off' });
    }
  });

  app.post('/api/read-photo', sameOriginOnly, photoLimit, photoCap, express.json({ limit: '4mb' }), async (req, res) => {
    if (!llm) return void res.json({ status: 'key_not_set' });
    const photo = sanitizePhotoRequest(req.body);
    if (!photo) return void res.status(400).json({ status: 'error' });
    const extracted = await callPhotoLlm(llm, photo, fetchImpl);
    res.json(extracted ? { status: 'ok', extracted } : { status: 'error' });
  });

  app.post('/api/chat', sameOriginOnly, chatLimit, chatCap, express.json({ limit: '48kb' }), async (req, res) => {
    if (!llm) return void res.json({ status: 'key_not_set' });
    const context = sanitizeAgentRequest(req.body);
    if (!context) return void res.status(400).json({ status: 'error' });
    // One request may name another Claude model, so speed and answers can be compared on the live link.
    const trial = llm.provider === 'anthropic' && typeof req.body?.trialModel === 'string' && TRIAL_MODELS.includes(req.body.trialModel) ? req.body.trialModel as string : null;
    const reply = await callAgentLlm(trial ? { ...llm, model: trial } : llm, context, fetchImpl);
    if (reply?.reply) makeAhead(reply.reply, context.language, req.body);
    res.json(reply ? { status: 'ok', ...reply } : { status: 'error' });
  });

  // Phone routes need positive same-origin proof, not just "no cross-origin header". This stops a bare
  // request (curl); a script can still forge Origin. Plivo's /voice webhooks and the poll are not matched.
  app.post(['/api/call', '/api/fasttrack', '/api/daily-calls', '/api/daily-calls/:action'], provenSameOriginOnly);

  registerPhotoRoutes(app, { env, llm, fetchImpl, now, aiCap: photoCap, db: opts.db ?? null });
  const vault = registerVault(app, { store: opts.vaultStore ?? (opts.db ? new PgVaultStore(opts.db) : null), env, now });
  registerPolice(app, { env, fetchImpl, now });
  // Filled in once the medicine calls are set up, so someone who phones Saathi is known by their saved list.
  const callers: { find: (phone: string) => ReturnType<ReturnType<typeof registerDailyCalls>['talkFor']> } = { find: () => null };
  const callVoice = createCallVoice(app, { env, sarvamKey, fetchImpl, now, publicUrl: publicUrl(env) });
  const calls = registerCalls(app, { env, fetchImpl, now, knownCaller: (phone) => callers.find(phone), voice: callVoice });
  const fastTrack = registerFastTrack(app, { env, fetchImpl, now, voice: callVoice });
  const dailyCalls = registerDailyCalls(app, { env, fetchImpl, now, db: opts.db ?? undefined, voice: callVoice, llm });
  callers.find = dailyCalls.talkFor;
  const progress = registerProgressCalls(app, { env, fetchImpl, now, voice: callVoice });

  app.use('/api', (_req, res) => res.status(404).json({ status: 'not_found' }));
  // The service worker and manifest must always be fetched fresh, or a phone keeps an old version.
  app.get(['/sw.js', '/manifest.webmanifest'], (req, res, next) => { res.setHeader('Cache-Control', 'no-cache'); next(); });
  app.use(express.static(clientDir));
  // A missing built file must be a real 404, never the page: a stale tab would run HTML as script.
  app.use('/assets', (_req, res) => res.status(404).end());
  app.get('*', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));

  return app;
}
