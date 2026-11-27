import { hasPhrase, normalize } from '../logic/normalize';
import { isEcho, Recognizer, type MicStatus, type Utterance, echoOverlap } from './recognizer';
import type { Speaker } from './speaker';

export const FOLLOW_UP_MS = 15_000;

/** Returns the utterance without the wake word, or null if the wake word wasn't said. */
export function stripWakeWord(text: string, wakeWord = 'saathi'): string | null {
  const norm = normalize(text);
  const wake = normalize(wakeWord);
  if (!hasPhrase(norm, wake)) return null;
  return ` ${norm} `.replace(` ${wake} `, ' ').trim();
}

/** What the loop needs from the app's brain. */
export interface Brain {
  hear(u: Utterance): void;
  /** No reply arrived in time. */
  silence(): void;
  /** Reply Saathi is waiting for, if any. `turn` changes with every new question. */
  awaiting(): { turn: number; timeoutMs: number } | null;
  /** Whether the mic should be open right now. */
  shouldListen(): boolean;
  /** Saathi finished speaking. */
  spoke(): void;
}

/** Wires mic, voice and brain: always-listening, auto-listen, barge-in, echo guard, silence timer. */
export class ListeningLoop {
  readonly recognizer: Recognizer;
  interim = '';
  private enabled = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private timerTurn: number | null = null;
  private bargeTimer: ReturnType<typeof setTimeout> | undefined;
  private held = false;
  private wasSpeaking = false;

  constructor(private speaker: Speaker, private brain: Brain, private onChange: () => void) {
    this.recognizer = new Recognizer({
      onFinal: (u) => this.final(u),
      onInterim: (t) => this.partial(t),
      onSpeechStart: () => this.speechStart(),
      onStatus: () => this.onChange(),
    });
    speaker.subscribe(() => {
      if (this.wasSpeaking && !speaker.speaking) brain.spoke();
      this.wasSpeaking = speaker.speaking;
      this.refresh();
      this.onChange();
    });
  }

  get micStatus(): MicStatus { return this.recognizer.status; }

  /** Needs one user gesture, which also unlocks speech synthesis in Chrome. */
  enable(): void {
    this.enabled = true;
    this.recognizer.unblock();
    this.refresh();
  }

  /** Pause the silence timer while someone is typing. */
  hold(held: boolean): void {
    this.held = held;
    this.refresh();
  }

  /** Re-evaluate the mic and silence timer; call after any state change. */
  refresh(): void {
    if (this.enabled && this.brain.shouldListen()) this.recognizer.start();
    else this.recognizer.stop();
    const wait = this.brain.awaiting();
    if (!wait || this.speaker.speaking || this.held) {
      this.clearTimer();
      return;
    }
    if (this.timerTurn === wait.turn) return;
    this.clearTimer();
    this.timerTurn = wait.turn;
    this.timer = setTimeout(() => {
      this.timerTurn = null;
      this.brain.silence();
    }, wait.timeoutMs);
  }

  dispose(): void {
    this.enabled = false;
    this.clearTimer();
    clearTimeout(this.bargeTimer);
    this.recognizer.stop();
    this.speaker.cancel(true);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timerTurn = null;
  }

  private final(u: Utterance): void {
    clearTimeout(this.bargeTimer);
    this.interim = '';
    const spoken = this.speaker.echoText();
    if (!isEcho(u.text, spoken, this.speaker.speaking)) {
      if (this.speaker.interruptible) this.speaker.cancel();
      this.brain.hear(u);
    }
    this.onChange();
  }

  private partial(text: string): void {
    this.interim = text;
    if (this.speaker.speaking) {
      if (echoOverlap(text, this.speaker.echoText()) >= 0.5) clearTimeout(this.bargeTimer);
      // One stray word is too often our own voice, misheard; wait for two.
      else if (this.speaker.interruptible && text.trim().split(/\s+/).length >= 2) {
        clearTimeout(this.bargeTimer);
        this.speaker.cancel();
      }
    } else {
      // She has started answering: give her time to finish.
      this.clearTimer();
      this.refresh();
    }
    this.onChange();
  }

  private speechStart(): void {
    if (!this.speaker.interruptible) return;
    // Wait briefly: if the first words turn out to be our own echo, partial() cancels this.
    clearTimeout(this.bargeTimer);
    this.bargeTimer = setTimeout(() => this.speaker.cancel(), 1200);
  }
}
