import { toDevanagari } from '../logic/normalize';

export type VoiceLang = 'hi-IN' | 'en-IN' | 'kn-IN';

export interface SayOptions {
  slow?: boolean;
  lang?: VoiceLang;
  /** Priority speech (the emergency call script) cannot be interrupted by barge-in. */
  priority?: boolean;
}
interface Item extends SayOptions { text: string; voice?: 'female' | 'male' }

export interface SpeakerDeps {
  fetch?: typeof fetch;
  playAudio?: (blob: Blob, opts: { slow?: boolean; signal: AbortSignal }) => Promise<void>;
  synth?: SpeechSynthesis;
  ttsTimeoutMs?: number;
  serverTts?: boolean;
  /** told the length of each line the server turned into audio (the cost meter) */
  onSpoken?: (chars: number) => void;
}

/** A decimal point ("2.5 mg") is not the end of a sentence. */
export const splitSentences = (text: string): string[] => {
  const kept = text.replace(/(\d)\.(\d)/g, '$1\u0001$2');
  return (kept.match(/[^.?!।॥]+[.?!।॥]*/g) ?? [kept]).map((s) => s.replace(/\u0001/g, '.').trim()).filter(Boolean);
};

/** How long after the last word we still treat the mic input as a possible echo. */
const ECHO_TAIL_MS = 600;
export const TTS_TIMEOUT_MS = 8_000;
/** Emergency lines fall back to the browser voice sooner: they must not wait. */
export const PRIORITY_TTS_TIMEOUT_MS = 5_000;
/** A request that failed this quickly was refused, not slow: it is asked once more before the voice changes. */
const QUICK_FAIL_MS = 2_500;
/** How long the first line waits to learn whether the server's voice is there. */
export const SERVER_VOICE_WAIT_MS = 3_000;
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
  private onSpoken?: (chars: number) => void;
  /** Once a turn has fallen back to the browser voice it stays there, so one reply has one voice. */
  private browserTurn = false;
  private voice: 'female' | 'male' = 'female';

  constructor(deps: SpeakerDeps = {}) {
    this.synth = deps.synth ?? (typeof window !== 'undefined' ? window.speechSynthesis : undefined);
    this.fetchImpl = deps.fetch ?? (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
    this.customPlayAudio = deps.playAudio;
    this.onSpoken = deps.onSpoken;
    this.ttsTimeoutMs = deps.ttsTimeoutMs ?? TTS_TIMEOUT_MS;
    this.serverTts = Boolean(deps.serverTts);
    const load = () => { this.voices = this.synth?.getVoices() ?? []; };
    load();
    this.synth?.addEventListener?.('voiceschanged', load);
  }

  /** Set while the app is still asking the server which voice it has, so the first line is not spoken in another voice. */
  private serverAnswer: Promise<void> | null = null;
  private gotServerAnswer: (() => void) | null = null;

  /** Call before asking the server: lines said meanwhile wait, at most `ms`, for setServerTts. */
  awaitServer(ms = SERVER_VOICE_WAIT_MS): void {
    if (this.serverTts || this.serverAnswer) return;
    this.serverAnswer = new Promise<void>((resolve) => {
      this.gotServerAnswer = resolve;
      setTimeout(resolve, ms);
    }).then(() => { this.serverAnswer = null; this.gotServerAnswer = null; });
  }

  setServerTts(available: boolean): void {
    this.serverTts = available;
    this.gotServerAnswer?.();
  }

  /** The voice for lines spoken from now on; absent means female. */
  setVoice(voice: 'female' | 'male' | undefined): void {
    this.voice = voice === 'male' ? 'male' : 'female';
  }

  /** The man's voice speaks English only; every other language is requested, and cached, with the woman's voice. */
  private voiceFor(lang: VoiceLang | undefined): 'female' | 'male' {
    return this.voice === 'male' && lang === 'en-IN' ? 'male' : 'female';
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Text the mic might currently be picking up, or '' once the tail has passed. */
  echoText(): string {
    return this.speaking || Date.now() - this.endedAt < ECHO_TAIL_MS ? this.turnText : '';
  }

  /** What Saathi was saying if it was still talking after `since`, else ''. */
  textSince(since: number): string {
    return this.speaking || this.endedAt > since ? this.turnText : '';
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
    const items = splitSentences(text).map((sentence) => ({ ...opts, text: sentence, voice: this.voiceFor(opts.lang) }));
    this.queue.push(...items);
    const start = () => {
      // Fetch every sentence's audio now, in parallel, so there is no gap between sentences.
      if (this.serverTts && this.fetchImpl && !this.browserTurn) for (const it of items) if (this.queue.includes(it)) void this.fetchTts(it);
      if (!this.speaking) this.next();
    };
    if (this.serverAnswer) void this.serverAnswer.then(start);
    else start();
  }

  /** Server TTS audio per (language, pace, text): shared by prefetch and playback, and kept so repeated lines play instantly. */
  private ttsCache = new Map<string, Promise<Blob | null>>();
  /** In-flight downloads, so a barge-in can cancel the ones for sentences it drops. */
  private ttsInFlight = new Map<string, AbortController>();
  /** Lines fetched ahead of need: never evicted or dropped. */
  private pinned = new Set<string>();

  /** Fetch audio for lines that must not wait when they are needed (the emergency lines). */
  prime(lines: Array<SayOptions & { text: string }>): void {
    if (!this.serverTts || !this.fetchImpl) return;
    for (const { text, ...opts } of lines) {
      for (const sentence of splitSentences(text)) {
        const item = { ...opts, text: sentence, voice: this.voiceFor(opts.lang) };
        this.pinned.add(this.ttsKeyOf(item));
        void this.fetchTts(item);
      }
    }
  }

  private ttsKeyOf(item: Item): string {
    const lang = item.lang ?? 'hi-IN';
    const ttsText = (lang === 'hi-IN' ? toDevanagari(item.text) : item.text).trim().slice(0, MAX_TTS_TEXT);
    return `${lang}|${item.voice === 'male' ? 'm' : 'f'}|${item.slow ? 1 : 0}|${ttsText}`;
  }

  private fetchTts(item: Item): Promise<Blob | null> | null {
    const lang = item.lang ?? 'hi-IN';
    const ttsText = (lang === 'hi-IN' ? toDevanagari(item.text) : item.text).trim().slice(0, MAX_TTS_TEXT);
    const fetchImpl = this.fetchImpl;
    if (!ttsText || !fetchImpl) return null;
    const key = this.ttsKeyOf(item);
    const cached = this.ttsCache.get(key);
    if (cached) return cached;
    const ctrl = new AbortController();
    this.ttsInFlight.set(key, ctrl);
    const timer = setTimeout(() => ctrl.abort(), this.ttsTimeoutMs);
    const pending = (async () => {
      try {
        const res = await fetchImpl('/api/tts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: ttsText, lang, slow: !!item.slow, voice: item.voice === 'male' ? 'male' : 'female' }),
          signal: ctrl.signal,
        });
        if (!res.ok) return null;
        const b = await res.blob();
        if (b.size > 0) this.onSpoken?.(ttsText.length);
        return b && b.size > 0 ? b : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        this.ttsInFlight.delete(key);
      }
    })();
    this.ttsCache.set(key, pending);
    void pending.then((b) => { if (!b) this.ttsCache.delete(key); });
    if (this.ttsCache.size > 80) {
      const oldest = [...this.ttsCache.keys()].find((k) => !this.pinned.has(k));
      if (oldest !== undefined) this.ttsCache.delete(oldest);
    }
    return pending;
  }

  /** Barge-in: drop everything except priority speech. */
  cancel(force = false): void {
    if (!force && this.current?.priority) return;
    const dropping = this.current && (force || !this.current.priority) ? [this.current] : [];
    this.queue = force ? [] : this.queue.filter((i) => i.priority || (dropping.push(i), false));
    const keep = new Set([...this.queue, ...(this.current?.priority && !force ? [this.current] : [])].map((i) => this.ttsKeyOf(i)));
    for (const it of dropping) {
      const k = this.ttsKeyOf(it);
      if (keep.has(k) || this.pinned.has(k)) continue;
      this.ttsInFlight.get(k)?.abort();
      this.ttsCache.delete(k);
    }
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
    const pending = this.fetchTts(item);
    if (!pending) {
      this.speakBrowser(item, done);
      return;
    }

    const abort = new AbortController();
    this.activeAbort = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const giveUp = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), item.priority ? Math.min(this.ttsTimeoutMs, PRIORITY_TTS_TIMEOUT_MS) : this.ttsTimeoutMs);
      abort.signal.addEventListener('abort', () => resolve(null));
    });
    const asked = Date.now();
    let blob = await Promise.race([pending, giveUp]);
    // Refused or dropped at once (a busy moment on the server): ask once more, so the voice does not change mid-way.
    if (!blob && generation === this.generation && !abort.signal.aborted && Date.now() - asked < QUICK_FAIL_MS) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const again = generation === this.generation ? this.fetchTts(item) : null;
      if (again) blob = await Promise.race([again, giveUp]);
    }
    clearTimeout(timer);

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
    u.rate = item.slow ? 0.85 : 1.0;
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
