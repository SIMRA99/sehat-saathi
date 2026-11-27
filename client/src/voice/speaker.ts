import { toDevanagari } from '../logic/normalize';

export interface SayOptions {
  slow?: boolean;
  lang?: 'hi-IN' | 'en-IN';
  /** Priority speech (the emergency call script) cannot be interrupted by barge-in. */
  priority?: boolean;
}
interface Item extends SayOptions { text: string }

export const splitSentences = (text: string): string[] => (text.match(/[^.?!।]+[.?!।]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);

/** How long after the last word we still treat the mic input as a possible echo. */
const ECHO_TAIL_MS = 900;

/** Text-to-speech wrapper: Hindi voice, slow rate, one sentence at a time from a queue. */
export class Speaker {
  speaking = false;
  /** Everything in the current spoken turn, used by the echo guard. */
  private turnText = '';
  private endedAt = 0;
  private queue: Item[] = [];
  private current: Item | null = null;
  private generation = 0;
  private voices: SpeechSynthesisVoice[] = [];
  private listeners = new Set<() => void>();
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private synth: SpeechSynthesis | undefined = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

  constructor() {
    const load = () => { this.voices = this.synth?.getVoices() ?? []; };
    load();
    this.synth?.addEventListener?.('voiceschanged', load);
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
    if (!this.speaking) this.turnText = '';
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
    this.synth?.cancel();
    this.next();
  }

  private pickVoice(lang: string): SpeechSynthesisVoice | undefined {
    const prefix = lang.slice(0, 2);
    const score = (v: SpeechSynthesisVoice) =>
      (v.lang.toLowerCase().startsWith(prefix) ? 10 : 0) + (v.lang === lang ? 2 : 0) + (/google/i.test(v.name) ? 3 : 0) + (/female|lekha|swara|veena/i.test(v.name) ? 2 : 0);
    return [...this.voices].sort((a, b) => score(b) - score(a))[0];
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
      this.next();
    };
    const estimate = 1500 + item.text.length * (item.slow ? 130 : 100);
    if (!this.synth) {
      this.watchdog = setTimeout(done, Math.min(estimate, 2500));
      return;
    }
    const lang = item.lang ?? 'hi-IN';
    const voice = this.pickVoice(lang);
    const hindi = voice?.lang.toLowerCase().startsWith('hi') && lang === 'hi-IN';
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
