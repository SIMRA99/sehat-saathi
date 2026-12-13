/**
 * Phone calls spoken with Sarvam's Bulbul voice instead of Plivo's own.
 *
 * The XML builders still write <Speak>. Just before the XML goes to Plivo, each <Speak> is swapped for
 * <Play> of Bulbul audio served from here, but only if all of it is ready within a short time. If not,
 * the XML goes out unchanged and Plivo speaks it, so the line is never left silent. Nobody has heard
 * this voice on a real phone yet.
 */
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { escapeXml } from './callTalk';
import { callSarvamTts, MAX_TTS_CHARS, sarvamRefusing, ttsSpeakerFor, type TtsLang, type TtsVoice } from './sarvam';
import { createRateLimiter, readLimit } from './security';

export const AUDIO_PATH = '/voice/audio';

export interface CallVoice {
  /** Plivo XML in, Plivo XML out: each <Speak> becomes <Play> of Bulbul audio when the audio is ready in time. */
  voiced(xml: string): Promise<string>;
  /** The woman/man choice the app last sent; anything but 'male' or 'female' is ignored. */
  setChoice(raw: unknown): void;
  choice(): 'female' | 'male';
  available: boolean;
}

export const PLAIN_VOICE: CallVoice = {
  voiced: async (xml) => xml,
  setChoice: () => {},
  choice: () => 'female',
  available: false,
};

// Measured live: a two-sentence reply made as one piece took 1.7 to 2.5 s, a short sentence 0.55 s.
// So sentences are made side by side, and only very short neighbours share a piece.
const PIECE_CHARS = 90;
const KEEP_MS = 6 * 60 * 60_000;
const MAX_PIECES = 400;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_REPEAT = 3;
const SPEAK = /<Speak\b([^>]*)>([\s\S]*?)<\/Speak>/g;
const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.wav$/;

interface Piece { id: string; audio: Buffer; usedAt: number }

const unescapeXml = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Sentences joined back up so each piece is at most PIECE_CHARS; null when one sentence is too long for Sarvam. */
function pieces(text: string): string[] | null {
  const sentences = text.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    if (s.length > MAX_TTS_CHARS) return null;
    const last = out.length - 1;
    if (last >= 0 && out[last].length + 1 + s.length <= PIECE_CHARS) out[last] += ` ${s}`;
    else out.push(s);
  }
  return out;
}

export function createCallVoice(app: Express, opts: {
  env: Record<string, string | undefined>; sarvamKey: string | null; fetchImpl: typeof fetch; now: () => number;
  publicUrl: string | undefined; budgetMs?: number;
}): CallVoice {
  const { env, sarvamKey, fetchImpl, now, publicUrl } = opts;
  const dailyMax = readLimit(env.DAILY_LIMIT_CALL_TTS, 1500);
  const budgetMs = opts.budgetMs ?? readLimit(env.CALL_TTS_BUDGET_MS, 4000);
  const polly = env.CALL_VOICE_ENGINE?.trim().toLowerCase() === 'polly';
  let chosen: 'female' | 'male' = env.CALL_VOICE?.trim() === 'male' ? 'male' : 'female';

  // Map order is least recently used first: a use moves the piece to the end.
  const cache = new Map<string, Piece>();
  const keyOf = new Map<string, string>();
  const inflight = new Map<string, Promise<Piece | null>>();
  let bytes = 0;
  const spent = { day: '', used: 0 };
  const today = () => new Date(now()).toISOString().slice(0, 10);

  const drop = (key: string) => {
    const p = cache.get(key);
    if (!p) return;
    cache.delete(key);
    keyOf.delete(p.id);
    bytes -= p.audio.length;
  };
  const trim = () => {
    for (const [key, p] of cache) if (now() - p.usedAt > KEEP_MS) drop(key);
    for (const key of cache.keys()) {
      if (cache.size <= MAX_PIECES && bytes <= MAX_BYTES) break;
      drop(key);
    }
  };
  const touch = (key: string, p: Piece) => {
    p.usedAt = now();
    cache.delete(key);
    cache.set(key, p);
  };
  const cached = (key: string): Piece | undefined => {
    const p = cache.get(key);
    if (p && now() - p.usedAt > KEEP_MS) {
      drop(key);
      return undefined;
    }
    return p;
  };

  const synthesize = (key: string, text: string, lang: TtsLang, voice: TtsVoice): Promise<Piece | null> => {
    const running = callSarvamTts(sarvamKey!, { text, lang, slow: false, voice }, fetchImpl, env, { sampleRate: 8000, timeoutMs: 5000 })
      .then((audio) => {
        if (!audio) return null;
        const piece: Piece = { id: randomUUID(), audio, usedAt: now() };
        cache.set(key, piece);
        keyOf.set(piece.id, key);
        bytes += audio.length;
        trim();
        return piece;
      })
      .catch(() => null)
      .finally(() => void inflight.delete(key));
    inflight.set(key, running);
    return running;
  };

  // Plivo fetches the audio here. Outside /api, so the demo passcode does not lock Plivo out.
  app.get(`${AUDIO_PATH}/:file`, createRateLimiter({ max: 600, now }), (req, res) => {
    const id = FILE.exec(String(req.params.file))?.[1];
    const key = id ? keyOf.get(id) : undefined;
    const piece = key ? cached(key) : undefined;
    if (!key || !piece) return void res.status(404).end();
    touch(key, piece);
    res.status(200).set({ 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }).send(piece.audio);
  });

  const voiced = async (xml: string): Promise<string> => {
    if (!sarvamKey || !publicUrl || polly || !xml.includes('<Speak') || sarvamRefusing()) return xml;
    const started = Date.now();
    const voice = chosen;

    const found = [...xml.matchAll(SPEAK)];
    if (!found.length) return xml;
    const plan: Array<{ match: RegExpMatchArray; repeat: number; keys: string[] }> = [];
    const wanted = new Map<string, { text: string; lang: TtsLang; voice: TtsVoice }>();
    for (const match of found) {
      const lang = /\blanguage="(hi-IN|en-IN)"/.exec(match[1])?.[1] as TtsLang | undefined;
      if (!lang) return xml;
      const parts = pieces(unescapeXml(match[2]));
      if (!parts) return xml;
      // Saathi's Hindi lines are written in the feminine, so only English may use the man's voice.
      const speakerVoice: TtsVoice = lang === 'en-IN' ? voice : 'female';
      const speaker = ttsSpeakerFor(speakerVoice, env, lang);
      const keys = parts.map((text) => {
        const key = `${speaker}|${lang}|${text}`;
        wanted.set(key, { text, lang, voice: speakerVoice });
        return key;
      });
      const loop = Number(/\bloop="(\d+)"/.exec(match[1])?.[1] ?? 1);
      plan.push({ match, repeat: Math.min(Math.max(loop || 1, 1), MAX_REPEAT), keys });
    }

    const day = today();
    if (spent.day !== day) { spent.day = day; spent.used = 0; }
    const fresh = [...wanted.keys()].filter((key) => !cached(key) && !inflight.has(key)).length;
    if (spent.used + fresh > dailyMax) return xml;
    spent.used += fresh;

    const cachedCount = [...wanted.keys()].filter((key) => cached(key)).length;
    const pending = [...wanted].map(([key, w]) => {
      const hit = cached(key);
      if (hit) return Promise.resolve<Piece | null>(hit);
      return inflight.get(key) ?? synthesize(key, w.text, w.lang, w.voice);
    });

    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), budgetMs); });
    const done = Promise.all(pending).then((all) => (all.every(Boolean) ? 'ready' as const : 'failed' as const));
    const outcome = await Promise.race([done, late]);
    clearTimeout(timer);

    const note = (what: string) => console.log(`Call voice: ${wanted.size} pieces (${cachedCount} cached) in ${Date.now() - started} ms, ${what}`);
    if (outcome !== 'ready') {
      note(`fallback (${outcome})`);
      return xml;
    }
    note('bulbul');

    let out = '';
    let at = 0;
    for (const { match, repeat, keys } of plan) {
      const plays: string[] = [];
      for (const key of keys) {
        const piece = cache.get(key);
        // Only possible if a burst of other lines pushed it out of the cache just now.
        if (!piece) return xml;
        touch(key, piece);
        plays.push(`<Play>${escapeXml(`${publicUrl}${AUDIO_PATH}/${piece.id}.wav`)}</Play>`);
      }
      out += xml.slice(at, match.index) + plays.join('').repeat(repeat);
      at = match.index! + match[0].length;
    }
    return out + xml.slice(at);
  };

  return {
    voiced,
    setChoice: (raw) => { if (raw === 'male' || raw === 'female') chosen = raw; },
    choice: () => chosen,
    available: Boolean(sarvamKey && publicUrl && !polly),
  };
}
