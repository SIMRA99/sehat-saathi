/** Server-side Sarvam AI TTS (Bulbul) and STT (Saaras) helpers over plain fetch. */
export const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
/** The voice model when none is set. `SARVAM_TTS_MODEL=bulbul:v4-flash` selects Sarvam's newest, which names its voices differently. */
export const SARVAM_TTS_MODEL = 'bulbul:v3';
/** The net when a newer model refuses a request. */
export const SARVAM_TTS_MODEL_V3 = 'bulbul:v3';
export const SARVAM_TTS_SPEAKER = 'ritu';
export const SARVAM_STT_MODEL = 'saaras:v4';
export const TTS_TIMEOUT_MS = 6_000;
export const STT_TIMEOUT_MS = 15_000;
export const MAX_TTS_CHARS = 500;

export const TTS_LANGS = ['hi-IN', 'en-IN', 'kn-IN'] as const;
export type TtsLang = (typeof TTS_LANGS)[number];
export const STT_LANGS = ['hi', 'en', 'kn'] as const;
export type SttLang = (typeof STT_LANGS)[number];

export interface TtsRequest {
  text: string;
  lang: TtsLang;
  slow: boolean;
  /** absent means female */
  voice?: TtsVoice;
}
export type TtsVoice = 'female' | 'male';

const PLACEHOLDER_KEYS = new Set(['your-key-here', 'your-sarvam-key-here']);

/** Read SARVAM_API_KEY from env; null if unset or left at an example placeholder. */
export function readSarvamKey(env: Record<string, string | undefined>): string | null {
  const key = env.SARVAM_API_KEY?.trim();
  if (!key || PLACEHOLDER_KEYS.has(key)) return null;
  return key;
}

/** True when the browser asks for the language to be detected from her voice. */
export const wantsDetection = (raw: unknown): boolean => typeof raw === 'string' && raw.trim().toLowerCase() === 'auto';
/** Below this, a detected language is a sign the "words" were noise or silence. */
export const MIN_LANGUAGE_CONFIDENCE = 0.3;

export function normalizeSttLang(raw: unknown): SttLang {
  if (typeof raw !== 'string') return 'hi';
  const v = raw.trim().toLowerCase();
  if (v === 'en' || v === 'en-in') return 'en';
  if (v === 'kn' || v === 'kn-in') return 'kn';
  return 'hi';
}

export function toSarvamLang(lang: SttLang): TtsLang {
  if (lang === 'en') return 'en-IN';
  if (lang === 'kn') return 'kn-IN';
  return 'hi-IN';
}

export function sanitizeTtsRequest(body: unknown): TtsRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.text !== 'string') return null;
  const text = b.text.trim();
  if (!text || text.length > MAX_TTS_CHARS) return null;
  if (typeof b.lang !== 'string' || !TTS_LANGS.includes(b.lang as TtsLang)) return null;
  const req: TtsRequest = { text, lang: b.lang as TtsLang, slow: Boolean(b.slow) };
  // Absent means female, so only a man's voice is carried.
  if (b.voice === 'male') req.voice = 'male';
  return req;
}

const SPEAKER_NAME = /^[a-z_]{2,36}$/;
const DEFAULT_MALE_SPEAKER = 'shubh';
/**
 * The newest model names its voices by person, language and style. One woman and one man speak both
 * Hindi and English, so the voice stays the same when the language changes; Kannada has its own.
 */
const V4_SPEAKERS: Record<'female' | 'male', { mixed: string; kannada: string }> = {
  female: { mixed: 'shalini_enhi_companion', kannada: 'chaitra_kn_conversation' },
  male: { mixed: 'shubh_enhi_companion', kannada: 'chetan_kn_conversation' },
};

export function ttsModelFor(env: Record<string, string | undefined> = process.env): string {
  const raw = env.SARVAM_TTS_MODEL?.trim();
  return raw && /^bulbul:v[\w.-]{1,16}$/.test(raw) ? raw : SARVAM_TTS_MODEL;
}

/** The older model's speaker for a voice choice. */
const v3Speaker = (voice: TtsVoice | undefined): string => (voice === 'male' ? DEFAULT_MALE_SPEAKER : SARVAM_TTS_SPEAKER);

/** The Sarvam speaker for a voice choice; an env override is used only if it looks like a speaker name. */
export function ttsSpeakerFor(voice: TtsVoice | undefined, env: Record<string, string | undefined> = process.env, lang?: TtsLang): string {
  const male = voice === 'male';
  const v3 = ttsModelFor(env) === SARVAM_TTS_MODEL_V3;
  const v4 = V4_SPEAKERS[male ? 'male' : 'female'];
  const fallback = v3 ? v3Speaker(voice) : lang === 'kn-IN' ? v4.kannada : v4.mixed;
  const raw = (male ? env.SARVAM_TTS_SPEAKER_MALE : env.SARVAM_TTS_SPEAKER_FEMALE)?.trim();
  // A name set for the older model has no underscore, and the newest model would refuse it.
  return raw && SPEAKER_NAME.test(raw) && (v3 ? !raw.includes('_') : raw.includes('_') && lang !== 'kn-IN') ? raw : fallback;
}

let v4Refused = 0;

/** Synthesize speech with Sarvam TTS. Never logs text, audio, or API keys. */
export async function callSarvamTts(
  key: string,
  req: TtsRequest,
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
  opts?: { sampleRate?: number; timeoutMs?: number },
): Promise<Buffer | null> {
  try {
    const started = Date.now();
    const send = (speaker: string, model = ttsModelFor(env)) => fetchImpl(SARVAM_TTS_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'api-subscription-key': key,
      },
      body: JSON.stringify({
        text: req.text,
        target_language_code: req.lang,
        model,
        speaker,
        pace: req.slow ? 0.95 : 1.05,
        temperature: 0.8,
        output_audio_codec: 'wav',
        ...(opts?.sampleRate ? { speech_sample_rate: opts.sampleRate } : {}),
      }),
      signal: AbortSignal.timeout(opts?.timeoutMs ?? TTS_TIMEOUT_MS),
    });
    const speaker = ttsSpeakerFor(req.voice, env, req.lang);
    let made = ttsModelFor(env);
    let res = await send(speaker);
    noteSarvamAnswer(res.status);
    // A model or speaker Sarvam does not accept must not leave the person in silence: the older model answers.
    if ((res.status === 400 || res.status === 422) && made !== SARVAM_TTS_MODEL_V3) {
      if (v4Refused++ % 20 === 0) console.warn(`Sarvam TTS: ${made} refused a ${req.lang} line (${res.status}), ${SARVAM_TTS_MODEL_V3} used instead`);
      made = SARVAM_TTS_MODEL_V3;
      res = await send(v3Speaker(req.voice), made);
      noteSarvamAnswer(res.status);
    } else if (res.status === 400 && speaker !== SARVAM_TTS_SPEAKER) {
      res = await send(SARVAM_TTS_SPEAKER);
      noteSarvamAnswer(res.status);
    }
    if (!res.ok) {
      console.warn(`Sarvam TTS failed with status ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { audios?: unknown };
    if (!Array.isArray(data.audios) || typeof data.audios[0] !== 'string' || !data.audios[0]) {
      return null;
    }
    const buf = Buffer.from(data.audios[0], 'base64');
    // Time and size only, never the words.
    if (buf.length) console.log(`Voice made: ${made} ${req.lang} ${Date.now() - started} ms, ${req.text.length} characters`);
    return buf.length ? buf : null;
  } catch (error) {
    console.warn(`Sarvam TTS failed: ${(error as Error).name}`);
    return null;
  }
}

/**
 * Sarvam answers 402 when the account has no credits left. Until it accepts a request again, the
 * health report says "browser", so a page that loads meanwhile uses the browser's own speech and
 * voice. The pause ends by itself, or at once when Sarvam accepts a request.
 */
const REFUSED_PAUSE_MS = 3 * 60_000;
let refusedAt = 0;
export function noteSarvamAnswer(status: number | 'quota', now = Date.now()): void {
  if (status === 402 || status === 'quota') refusedAt = now;
  else if (typeof status === 'number' && status >= 200 && status < 300) refusedAt = 0;
}
export const sarvamRefusing = (now = Date.now()): boolean => refusedAt > 0 && now - refusedAt < REFUSED_PAUSE_MS;

/** Transcribe one WAV clip with Sarvam STT. Never logs transcript or API keys. */
export async function callSarvamStt(
  key: string,
  audio: Buffer,
  lang: SttLang,
  fetchImpl: typeof fetch = fetch,
  detect = false,
): Promise<{ text: string; confidence: number; language: SttLang } | null> {
  if (!audio.length) return null;
  try {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', SARVAM_STT_MODEL);
    form.append('mode', 'transcribe');
    form.append('language_code', detect ? 'unknown' : toSarvamLang(lang));

    const res = await fetchImpl(SARVAM_STT_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': key },
      body: form,
      signal: AbortSignal.timeout(STT_TIMEOUT_MS),
    });
    noteSarvamAnswer(res.status);
    if (!res.ok) {
      console.warn(`Sarvam STT failed with status ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { transcript?: unknown; language_code?: unknown; language_probability?: unknown };
    const sure = !detect || typeof data.language_probability !== 'number' || data.language_probability >= MIN_LANGUAGE_CONFIDENCE;
    const text = sure && typeof data.transcript === 'string' ? data.transcript.trim() : '';
    return { text, confidence: 0, language: detect && typeof data.language_code === 'string' ? normalizeSttLang(data.language_code) : lang };
  } catch (error) {
    console.warn(`Sarvam STT failed: ${(error as Error).name}`);
    return null;
  }
}
