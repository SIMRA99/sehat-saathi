/**
 * Relay for Sarvam realtime speech-to-text, so Saathi can be interrupted. The server holds the
 * Sarvam WebSocket (and the key); the browser POSTs small PCM chunks and reads events from one
 * streaming response (Server-Sent Events over fetch, so the demo passcode header still applies).
 *
 *   POST /api/stt-stream             { lang, keyterms }  -> event stream, first event { type: 'session', id }
 *   POST /api/stt-stream/audio?id=   16 kHz mono PCM16   -> 204
 *   POST /api/stt-stream/end?id=                         -> 204
 *
 * Audio, transcripts, keyterms and the key are never logged.
 */
import { randomUUID } from 'node:crypto';
import express, { type Express, type Response } from 'express';
import { MIN_LANGUAGE_CONFIDENCE, normalizeSttLang, noteSarvamAnswer, SARVAM_STT_MODEL, toSarvamLang, wantsDetection } from './sarvam';
import { createRateLimiter, readLimit, sameOriginOnly } from './security';

export const SARVAM_REALTIME_URL = 'wss://api.sarvam.ai/speech-to-text-realtime/ws';
/** 500 ms of 16 kHz mono PCM16: Sarvam's largest frame. */
export const MAX_CHUNK_BYTES = 16_000;
const BYTES_PER_SECOND = 32_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface StreamLimits { maxSessionMs: number; idleMs: number; connectMs: number }
const DEFAULT_LIMITS: StreamLimits = { maxSessionMs: 180_000, idleMs: 10_000, connectMs: 5_000 };

export interface UpstreamSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: { data?: unknown }) => void): void;
}
/** Node 22+ accepts `{ headers }` as the second argument of the global WebSocket. */
export type UpstreamCtor = new (url: string, init: { headers: Record<string, string> }) => UpstreamSocket;

export interface RealtimeOptions {
  env: Record<string, string | undefined>;
  sarvamKey: string | null;
  now: () => number;
  webSocketImpl?: UpstreamCtor;
  limits?: Partial<StreamLimits>;
}

export function sanitizeKeyterms(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const terms = raw.filter((t): t is string => typeof t === 'string')
    .map((t) => t.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 64))
    .filter(Boolean);
  return [...new Set(terms)].slice(0, 50);
}

export function realtimeUrl(lang: unknown, keyterms: string[]): string {
  const params = new URLSearchParams({
    language_code: wantsDetection(lang) ? 'auto' : toSarvamLang(normalizeSttLang(lang)),
    stream_type: 'fast',
    model: SARVAM_STT_MODEL,
    silence_duration_ms: '700',
  });
  if (keyterms.length) params.set('keyterms', JSON.stringify(keyterms));
  return `${SARVAM_REALTIME_URL}?${params}`;
}

interface Session {
  audio(chunk: Buffer): void;
  close(reason: string): void;
}

export function registerRealtimeStt(app: Express, opts: RealtimeOptions): { available: boolean } {
  const { env, sarvamKey, now } = opts;
  const Socket = opts.webSocketImpl ?? (globalThis as { WebSocket?: unknown }).WebSocket as UpstreamCtor | undefined;
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  /** Seconds of audio per 24 hours: streaming is billed by audio time. 0 turns streaming off. */
  const dailySeconds = readLimit(env.DAILY_LIMIT_STT_STREAM, 4 * 3600);
  const maxSessions = readLimit(env.STT_STREAM_MAX_SESSIONS, 12);
  const available = Boolean(sarvamKey && Socket && dailySeconds > 0 && maxSessions > 0);

  const sessions = new Map<string, Session>();
  let usedBytes = 0;
  let resetAt = now() + DAY_MS;
  const overDailyCap = () => {
    if (now() >= resetAt) {
      usedBytes = 0;
      resetAt = now() + DAY_MS;
    }
    return usedBytes >= dailySeconds * BYTES_PER_SECOND;
  };

  const openLimit = createRateLimiter({ max: 120, now });
  // Five chunks a second from one talker; a hall's Wi-Fi puts several talkers behind the same address.
  const audioLimit = createRateLimiter({ max: 3000, now });

  function open(res: Response, url: string, key: string, Ctor: UpstreamCtor): void {
    const id = randomUUID();
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' });
    const emit = (event: Record<string, unknown>) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    let socket: UpstreamSocket | null = null;
    let closed = false;
    let bytes = 0;
    const queued: string[] = [];
    let idle: ReturnType<typeof setTimeout> | undefined;
    let connect: ReturnType<typeof setTimeout> | undefined;
    let longest: ReturnType<typeof setTimeout> | undefined;

    const close = (reason: string) => {
      if (closed) return;
      closed = true;
      clearTimeout(idle);
      clearTimeout(connect);
      clearTimeout(longest);
      sessions.delete(id);
      try {
        if (socket?.readyState === 1) socket.send(JSON.stringify({ event: 'end' }));
        socket?.close();
      } catch {
        /* already gone */
      }
      emit({ type: 'end', reason });
      res.end();
    };
    const touch = () => {
      clearTimeout(idle);
      idle = setTimeout(() => close('idle'), limits.idleMs);
    };

    sessions.set(id, {
      close,
      audio: (chunk) => {
        touch();
        bytes += chunk.length;
        usedBytes += chunk.length;
        // Faster than real time can only be a misbehaving client.
        if (bytes > ((limits.maxSessionMs / 1000) + 10) * BYTES_PER_SECOND) return close('too_much_audio');
        const message = JSON.stringify({ event: 'audio_input', audio: chunk.toString('base64') });
        if (socket?.readyState === 1) socket.send(message);
        else if (queued.length < 50) queued.push(message);
      },
    });
    res.on('close', () => close('client'));
    emit({ type: 'session', id });
    touch();
    longest = setTimeout(() => close('max_length'), limits.maxSessionMs);
    connect = setTimeout(() => close('upstream'), limits.connectMs);

    try {
      socket = new Ctor(url, { headers: { 'api-subscription-key': key } });
    } catch (error) {
      console.warn(`Sarvam realtime STT failed: ${(error as Error).name}`);
      return close('upstream');
    }
    socket.addEventListener('open', () => {
      clearTimeout(connect);
      if (closed) return;
      for (const message of queued.splice(0)) socket!.send(message);
    });
    socket.addEventListener('error', () => close('upstream'));
    socket.addEventListener('close', () => close('upstream'));
    socket.addEventListener('message', (event) => {
      let m: { event?: unknown; text?: unknown; code?: unknown; is_fatal?: unknown; language_confidence?: unknown };
      try {
        m = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const text = typeof m.text === 'string' ? m.text.slice(0, 2000) : '';
      if (m.event === 'vad.speech_start') emit({ type: 'speech_start' });
      else if (m.event === 'vad.speech_end') emit({ type: 'speech_end' });
      else if (m.event === 'transcript.partial') emit({ type: 'partial', text });
      // With detection on, a transcript Sarvam is unsure of is more likely noise than speech.
      else if (m.event === 'transcript.final') emit({ type: 'final', text: typeof m.language_confidence === 'number' && m.language_confidence < MIN_LANGUAGE_CONFIDENCE ? '' : text });
      else if (m.event === 'session.end') close('upstream_end');
      else if (m.event === 'error' && m.is_fatal) {
        const code = typeof m.code === 'string' && /^[a-z_]{1,40}$/.test(m.code) ? m.code : 'unknown';
        if (code === 'quota_exceeded') noteSarvamAnswer('quota');
        console.warn(`Sarvam realtime STT error: ${code}`);
        close('upstream');
      }
    });
  }

  app.post('/api/stt-stream', sameOriginOnly, openLimit, express.json({ limit: '8kb' }), (req, res) => {
    if (!available) return void res.status(503).json({ status: 'stream_off' });
    if (overDailyCap()) { console.warn('Live listening refused: daily limit reached'); return void res.status(429).json({ status: 'daily_limit' }); }
    if (sessions.size >= maxSessions) { console.warn('Live listening refused: too many sessions at once'); return void res.status(429).json({ status: 'busy' }); }
    const body = (req.body ?? {}) as { lang?: unknown; keyterms?: unknown };
    open(res, realtimeUrl(body.lang, sanitizeKeyterms(body.keyterms)), sarvamKey!, Socket!);
  });

  app.post('/api/stt-stream/audio', sameOriginOnly, audioLimit, express.raw({ type: 'application/octet-stream', limit: MAX_CHUNK_BYTES }), (req, res) => {
    const session = sessions.get(String(req.query.id));
    if (!session) return void res.status(404).json({ status: 'no_session' });
    if (!Buffer.isBuffer(req.body) || !req.body.length || req.body.length % 2) return void res.status(400).json({ status: 'error' });
    if (overDailyCap()) {
      session.close('daily_limit');
      return void res.status(429).json({ status: 'daily_limit' });
    }
    session.audio(req.body);
    res.status(204).end();
  });

  app.post('/api/stt-stream/end', sameOriginOnly, openLimit, (req, res) => {
    sessions.get(String(req.query.id))?.close('client');
    res.status(204).end();
  });

  return { available };
}
