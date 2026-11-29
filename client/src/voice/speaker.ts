import { toDevanagari } from '../logic/normalize';

export type VoiceLang = 'hi-IN' | 'en-IN' | 'kn-IN';

export interface SayOptions {
  slow?: boolean;
  lang?: VoiceLang;
  /** Priority speech (the emergency call script) cannot be interrupted by barge-in. */
  priority?: boolean;
}
interface Item extends SayOptions { text: string }

export interface SpeakerDeps {
  fetch?: typeof fetch;
  playAudio?: (blob: Blob, opts: { slow?: boolean; signal: AbortSignal }) => Promise<void>;
  synth?: SpeechSynthesis;
  ttsTimeoutMs?: number;
  serverTts?: boolean;
}

export const splitSentences = (text: string): string[] => (text.match(/[^.?!।॥]+[.?!।॥]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);

/** How long after the last word we still treat the mic input as a possible echo. */
const ECHO_TAIL_MS = 900;
export const TTS_TIMEOUT_MS = 6_000;
/** Emergency lines fall back to the browser voice sooner: they must not wait. */
export const PRIORITY_TTS_TIMEOUT_MS = 3_000;
const MAX_TTS_TEXT = 500;

const PREFERRED_VOICE: Record<string, RegExp> = {
  'hi-IN': /swara/i,
  'en-IN': /neerja/i,
  'kn-IN': /sapna/i,
};
const FEMALE_VOICE = /female|woman|lekha|swara|neerja|sapna|veena|heera|kalpana|priya|aditi|raveena|ananya|kavya/i;
const MALE_VOICE = /\bmale\b|hemant|prabhat|ravi|madhur|gagan|aarav/i;

/** Pick the best browser fallback voice: Edge natural female (Swara/Neerja/Sapna), other female, then Google. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const target = lang.toLowerCase();
  const prefix = target.slice(0, 2);
  const preferred = PREFERRED_VOICE[lang];
  const score = (v: SpeechSynthesisVoice): number => {
    const vl = v.lang.toLowerCase();
    const langScore = vl === target ? 1000 : vl.startsWith(prefix) ? 500 : 0;
    if (!langScore) return 0;
    const isPref = preferred?.test(v.name) ? 200 : 0;
    const isFemale = FEMALE_VOICE.test(v.name) && !MALE_VOICE.test(v.name) ? 100 : 0;
    const isGoogle = /google/i.test(v.name) ? 50 : 0;
    return langScore + isPref + isFemale + isGoogle;
  };
  const inLanguage = voices.filter((v) => v.lang.toLowerCase().startsWith(prefix));
  const notMale = inLanguage.filter((v) => !MALE_VOICE.test(v.name) || /female/i.test(v.name));
  const ranked = [...(notMale.length ? notMale : inLanguage)]
    .map((v) => ({ v, s: score(v) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  return ranked[0]?.v;
}

/** Text-to-speech wrapper: Sarvam /api/tts when available, with browser SpeechSynthesis fallback. */
export class Speaker {
  speaking = false;
  serverTts = false;
  /** Everything in the current spoken turn, used by the echo guard. */
  private turnText = '';
  private endedAt = 0;
  private queue: Item[] = [];
  private current: Item | null = null;
  private generation = 0;
  private voices: SpeechSynthesisVoice[] = [];
  private listeners = new Set<() => void>();
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private activeAbort: AbortController | null = null;
  private stopActiveAudio: (() => void) | null = null;
  private synth: SpeechSynthesis | undefined;
  private fetchImpl: typeof fetch | undefined;
  private customPlayAudio?: (blob: Blob, opts: { slow?: boolean; signal: AbortSignal }) => Promise<void>;
  private ttsTimeoutMs: number;
  /** Once a turn has fallen back to the browser voice it stays there, so one reply has one voice. */
  private browserTurn = false;

  constructor(deps: SpeakerDeps = {}) {
    this.synth = deps.synth ?? (typeof window !== 'undefined' ? window.speechSynthesis : undefined);
    this.fetchImpl = deps.fetch ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
    this.customPlayAudio = deps.playAudio;
    this.ttsTimeoutMs = deps.ttsTimeoutMs ?? TTS_TIMEOUT_MS;
    this.serverTts = Boolean(deps.serverTts);
    const load = () => { this.voices = this.synth?.getVoices() ?? []; };
    load();
    this.synth?.addEventListener?.('voiceschanged', load);
  }

  setServerTts(available: boolean): void {
    this.serverTts = available;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Text the mic might currently be picking up, or '' once the tail has passed. */
  echoText(): string {
    return this.speaking || Date.now() - this.endedAt < ECHO_TAIL_MS ? this.turnText : '';
  }

  get interruptible(): boolean {
    return this.speaking && !this.current?.priority;
  }

  say(text: string, opts: SayOptions = {}): void {
    if (!this.speaking) {
      this.turnText = '';
      this.browserTurn = false;
    }
    this.turnText += ` ${text}`;
    for (const sentence of splitSentences(text)) this.queue.push({ ...opts, text: sentence });
    if (!this.speaking) this.next();
  }

  /** Barge-in: drop everything except priority speech. */
  cancel(force = false): void {
    if (!force && this.current?.priority) return;
    this.queue = force ? [] : this.queue.filter((i) => i.priority);
    this.generation++;
    clearTimeout(this.watchdog);
    this.abortActive();
    this.synth?.cancel();
    this.next();
  }

  private abortActive(): void {
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.stopActiveAudio?.();
    this.stopActiveAudio = null;
  }

  private next(): void {
    const item = this.queue.shift() ?? null;
    this.current = item;
    if (!item) {
      if (this.speaking) {
        this.speaking = false;
        this.endedAt = Date.now();
        this.emit();
      }
      return;
    }
    this.speaking = true;
    this.emit();
    const generation = ++this.generation;
    const done = () => {
      if (generation !== this.generation) return;
      clearTimeout(this.watchdog);
      this.activeAbort = null;
      this.stopActiveAudio = null;
      this.next();
    };

    if (this.serverTts && this.fetchImpl && !this.browserTurn) {
      void this.speakServer(item, generation, done);
      return;
    }
    this.speakBrowser(item, done);
  }

  private async speakServer(item: Item, generation: number, done: () => void): Promise<void> {
    const lang = item.lang ?? 'hi-IN';
    const ttsText = (lang === 'hi-IN' ? toDevanagari(item.text) : item.text).trim().slice(0, MAX_TTS_TEXT);
    if (!ttsText || !this.fetchImpl) {
      this.speakBrowser(item, done);
      return;
    }

    const abort = new AbortController();
    this.activeAbort = abort;
    const timer = setTimeout(() => abort.abort(), item.priority ? Math.min(this.ttsTimeoutMs, PRIORITY_TTS_TIMEOUT_MS) : this.ttsTimeoutMs);
    let blob: Blob | null = null;
    try {
      const res = await this.fetchImpl('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: ttsText, lang, slow: !!item.slow }),
        signal: abort.signal,
      });
      if (res.ok) {
        const b = await res.blob();
        if (b && b.size > 0) blob = b;
      }
    } catch {
      blob = null;
    } finally {
      clearTimeout(timer);
    }

    if (generation !== this.generation) return;
    if (!blob) {
      this.activeAbort = null;
      this.browserTurn = true;
      this.speakBrowser(item, done);
      return;
    }

    try {
      if (this.customPlayAudio) {
        await this.customPlayAudio(blob, { slow: item.slow, signal: abort.signal });
      } else {
        await this.playAudioBlob(blob, item, abort.signal);
      }
      done();
    } catch {
      if (generation !== this.generation) return;
      this.activeAbort = null;
      this.stopActiveAudio = null;
      this.browserTurn = true;
      this.speakBrowser(item, done);
    }
  }

  private playAudioBlob(blob: Blob, item: Item, signal: AbortSignal): Promise<void> {
    if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.reject(new Error('Audio playback unavailable'));
    }
    return new Promise<void>((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      let settled = false;
      const estimate = 1500 + item.text.length * (item.slow ? 130 : 100);
      const cleanup = () => {
        clearTimeout(this.watchdog);
        audio.onended = null;
        audio.onerror = null;
        audio.onloadedmetadata = null;
        signal.removeEventListener('abort', onAbort);
        URL.revokeObjectURL(url);
        this.stopActiveAudio = null;
      };
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onAbort = () => {
        audio.pause();
        audio.src = '';
        finish();
      };
      this.stopActiveAudio = () => {
        audio.pause();
        audio.src = '';
        finish();
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error('Audio element error'));
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          clearTimeout(this.watchdog);
          this.watchdog = setTimeout(() => finish(new Error('Audio playback timeout')), audio.duration * 1000 + 3000);
        }
      };
      this.watchdog = setTimeout(() => finish(new Error('Audio playback timeout')), estimate + 4000);
      audio.play().catch((err: unknown) => finish(err instanceof Error ? err : new Error('Audio play failed')));
    });
  }

  private speakBrowser(item: Item, done: () => void): void {
    const estimate = 1500 + item.text.length * (item.slow ? 130 : 100);
    if (!this.synth || typeof SpeechSynthesisUtterance === 'undefined') {
      this.watchdog = setTimeout(done, Math.min(estimate, 2500));
      return;
    }
    const lang = item.lang ?? 'hi-IN';
    const voice = pickVoice(this.voices, lang);
    const hindi = (voice?.lang.toLowerCase().startsWith('hi') || !voice) && lang === 'hi-IN';
    const u = new SpeechSynthesisUtterance(hindi ? toDevanagari(item.text) : item.text);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? lang;
    u.rate = item.slow ? 0.7 : 0.85;
    u.pitch = 1;
    u.onend = done;
    u.onerror = done;
    // Chrome sometimes never fires onend; the watchdog keeps the queue moving.
    this.watchdog = setTimeout(done, estimate + 3000);
    this.synth.speak(u);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }
}
