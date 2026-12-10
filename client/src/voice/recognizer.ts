import { tokens } from '../logic/normalize';
import { WhisperRecognizer, whisperSupported, type StreamHooks } from './whisperRecognizer';

export interface Utterance {
  text: string;
  /** 0 means "unknown" (Chrome often reports 0). */
  confidence: number;
  alternatives: string[];
  source: 'voice' | 'typed';
  /** it began while Saathi was still talking, so it may not answer her whole question */
  overheard?: boolean;
  /** Saathi's own words were mixed in and have been cut out */
  mixed?: boolean;
}
export type MicStatus = 'off' | 'listening' | 'blocked' | 'unsupported' | 'network';

export interface RecognizerHandlers {
  onFinal(u: Utterance): void;
  onInterim(text: string): void;
  onSpeechStart(): void;
  onStatus(status: MicStatus): void;
}

/** Share of the heard tokens that also occur in what Saathi is saying. */
export function echoOverlap(heard: string, spoken: string): number {
  const h = tokens(heard);
  if (!h.length) return 0;
  const s = new Set(tokens(spoken));
  return h.filter((t) => s.has(t)).length / h.length;
}

/**
 * Echo guard. While Saathi is speaking, a close match is her own voice. Just after she
 * stops, only longer matches count, so a quick "le li" answer is never thrown away.
 */
export function isEcho(heard: string, spoken: string, stillSpeaking: boolean, threshold = 0.7): boolean {
  if (!spoken) return false;
  if (!stillSpeaking && tokens(heard).length < 4) return false;
  return echoOverlap(heard, spoken) >= threshold;
}

// Minimal typings: the Web Speech API is not in TypeScript's DOM library.
interface RecognitionResult { isFinal: boolean; length: number; [i: number]: { transcript: string; confidence: number } }
interface RecognitionEvent { resultIndex: number; results: { length: number; [i: number]: RecognitionResult } }
interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onstart: (() => void) | null; onend: (() => void) | null; onspeechstart: (() => void) | null;
  onresult: ((e: RecognitionEvent) => void) | null; onerror: ((e: { error: string }) => void) | null;
}
type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const speechSupported = (): boolean => !!ctor();

/** Speech-to-text wrapper that keeps listening: Chrome stops on its own, so we restart. */
export class Recognizer {
  lang = 'hi-IN';
  status: MicStatus = speechSupported() ? 'off' : 'unsupported';
  private wanted = false;
  private rec: Recognition | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private delay = 300;

  constructor(private handlers: RecognizerHandlers) {}

  start(): void {
    if (this.wanted || this.status === 'blocked' || this.status === 'unsupported') return;
    this.wanted = true;
    this.open();
  }

  stop(): void {
    this.wanted = false;
    clearTimeout(this.retry);
    this.rec?.abort();
    this.rec = null;
    if (this.status === 'listening' || this.status === 'network') this.setStatus('off');
  }

  /** The user pressed the mic button again after fixing permissions. */
  unblock(): void {
    if (this.status === 'blocked') this.setStatus('off');
  }

  private open(): void {
    const Ctor = ctor();
    if (!Ctor || !this.wanted) return;
    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;
    rec.onstart = () => this.setStatus('listening');
    rec.onspeechstart = () => this.handlers.onSpeechStart();
    rec.onresult = (e) => {
      this.delay = 300;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r.isFinal) { interim += r[0].transcript; continue; }
        const alternatives = Array.from({ length: r.length }, (_, k) => r[k].transcript.trim());
        if (alternatives[0]) this.handlers.onFinal({ text: alternatives[0], confidence: r[0].confidence || 0, alternatives, source: 'voice' });
      }
      if (interim.trim()) this.handlers.onInterim(interim.trim());
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') {
        this.wanted = false;
        this.setStatus('blocked');
      } else if (e.error === 'network') {
        this.delay = Math.min(this.delay * 2, 8000);
        this.setStatus('network');
      }
      // 'no-speech' and 'aborted' are normal; onend restarts us.
    };
    rec.onend = () => {
      if (this.rec !== rec || !this.wanted) return;
      this.retry = setTimeout(() => this.open(), this.delay);
    };
    this.rec = rec;
    try { rec.start(); } catch { this.retry = setTimeout(() => this.open(), 1000); }
  }

  private setStatus(status: MicStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }
}

export type SpeechEngine = 'sarvam' | 'whisper' | 'browser';

/**
 * The microphone, through whichever engine is available: Sarvam STT or local Whisper
 * when available on the server (any browser), otherwise the browser's own recognizer.
 */
export class SpeechInput {
  engine: SpeechEngine = 'browser';
  /** the STT model in use, e.g. "saaras:v4" or "small" */
  model = '';
  private browser: Recognizer;
  private whisper: WhisperRecognizer;
  private running = false;

  constructor(handlers: RecognizerHandlers, busy: () => boolean = () => false, hooks?: StreamHooks) {
    this.browser = new Recognizer(handlers);
    this.whisper = new WhisperRecognizer(handlers, busy, hooks);
  }

  /** The server can relay realtime speech-to-text, so she can interrupt. Only used with Sarvam. */
  set streaming(available: boolean) { this.whisper.streaming = available; }
  /** Detect the spoken language. Server engines only: the browser's recognizer needs one language. */
  set detect(on: boolean) { this.whisper.detect = on; }

  private get usesServer(): boolean { return this.engine === 'sarvam' || this.engine === 'whisper'; }
  private get current() { return this.usesServer ? this.whisper : this.browser; }
  get status(): MicStatus { return this.current.status; }
  get lang(): string { return this.browser.lang; }
  set lang(value: string) { this.browser.lang = value; this.whisper.lang = value; }
  get supported(): boolean { return this.usesServer ? whisperSupported() : speechSupported(); }
  /** Live microphone loudness, 0 to 1. The browser's own recogniser does not expose it, so it stays 0 there. */
  get level(): number { return this.usesServer ? this.whisper.level : 0; }

  start(): void { this.running = true; void this.current.start(); }
  stop(): void { this.running = false; this.current.stop(); }
  unblock(): void { this.current.unblock(); }

  setEngine(engine: SpeechEngine): void {
    if (engine === this.engine) return;
    const wasRunning = this.running;
    this.current.stop();
    this.engine = engine;
    if (wasRunning) this.start();
  }
}
