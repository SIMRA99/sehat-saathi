import { classifyInterruption, isBareYes, stopReason, stripEcho } from '../logic/interrupt';
import { matchIntent } from '../logic/intents';
import { hasPhrase, normalize } from '../logic/normalize';
import { isEcho, SpeechInput, type MicStatus, type Utterance } from './recognizer';
import type { Speaker } from './speaker';

export const FOLLOW_UP_MS = 15_000;
/** After "ruko" or "ek minute", wait at least this long before repeating anything. */
export const STOP_WAIT_MS = 30_000;
/** Speech-to-text reports a start about half a second after she began. */
const START_LAG_MS = 450;
/** Start or partial events further apart than this belong to different utterances. */
const SAME_UTTERANCE_MS = 4_000;
/** A final transcript can take this long after the last of those events. */
const FINAL_WAIT_MS = 20_000;
/**
 * After she stops, wait this long before answering: a pause mid-sentence is not the end of what she
 * is saying. If she goes on, both parts are answered together, as one thing.
 */
export const END_GRACE_MS = 1_100;
/** Words without a final transcript for this long: treat her as finished. */
const TALKING_TIMEOUT_MS = 6_000;

const WAKE_ALIASES: Record<string, string[]> = {
  saathi: ['ಸಾಥಿ', 'ಸಾತಿ', 'sathi'],
  beta: ['ಬೇಟಾ', 'ಮಗು'],
};

/**
 * What speech-to-text tends to hear when the wake word is the first thing said
 * ("साथी" comes back as "साथ ही" or "साखी"). These are ordinary words too, so they
 * only count at the very start of what was said.
 */
const LEADING_MISHEARINGS: Record<string, string[]> = {
  saathi: ['sath hi', 'saath hi', 'sakhi', 'sati', 'saati'],
};

/**
 * Returns the utterance without the wake word, or null if no wake word was said.
 * `wakeWords` is a comma-separated list, e.g. "saathi, beta".
 */
export function stripWakeWord(text: string, wakeWords = 'saathi'): string | null {
  const norm = normalize(text);
  const words = wakeWords.split(',').map(normalize).filter(Boolean);
  const wake = words.flatMap((w) => [w, ...(WAKE_ALIASES[w] ?? [])]).find((w) => hasPhrase(norm, w));
  if (wake) return ` ${norm} `.replace(` ${wake} `, ' ').trim();
  const misheard = words.flatMap((w) => LEADING_MISHEARINGS[w] ?? []).find((w) => norm === w || norm.startsWith(`${w} `));
  return misheard ? norm.slice(misheard.length).trim() : null;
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
  /** A "haan" came before the question was finished: ask again. False if nothing was being asked. */
  earlyYes?(): boolean;
  /** Would these words be taken as meant for Saathi: something is going on, or she used the wake word? */
  forMe?(text: string): boolean;
  /** A conversation is under way (including while Saathi thinks): worth streaming audio. */
  conversing?(): boolean;
  /** Other voices are around, so ordinary words must not cut Saathi off. */
  noisyRoom?(): boolean;
  /** The wake word is in these words. */
  called?(text: string): boolean;
  /** Words to bias speech recognition towards. */
  keyterms?(): string[];
  /**
   * She is talking (true) or has finished (false). While she talks, an answer to what she said
   * before is held back, and dropped if what she is saying now replaces it.
   */
  userSpeaking?(talking: boolean): void;
}

/** One thing being said, and whether Saathi was talking at the time. */
interface Heard { startedAt: number; seenAt: number; spoken: string }

/** Wires mic, voice and brain: always-listening, auto-listen, barge-in, echo guard, silence timer. */
export class ListeningLoop {
  readonly recognizer: SpeechInput;
  interim = '';
  private enabled = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private timerTurn: number | null = null;
  private held = false;
  private wasSpeaking = false;
  private heard: Heard | null = null;
  /** she asked Saathi to stop and wait */
  private patient = false;
  /** Saathi was stopped before finishing what it was saying */
  private cut = false;
  private cancelling = false;
  /** What she has said so far, held until she has finished */
  private pending: Utterance | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | undefined;
  private talkingTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private speaker: Speaker, private brain: Brain, private onChange: () => void) {
    this.recognizer = new SpeechInput({
      onFinal: (u) => this.final(u),
      onInterim: (t) => this.partial(t),
      onSpeechStart: () => { this.track(); },
      onStatus: () => this.onChange(),
    }, () => !!speaker.echoText(), { // recorded clips ignore the mic while Saathi talks, and just after
      wanted: () => !!speaker.echoText() || !!brain.awaiting() || !!brain.conversing?.(),
      keyterms: () => brain.keyterms?.() ?? [],
    });
    speaker.subscribe(() => {
      if (this.wasSpeaking && !speaker.speaking) {
        if (!this.cancelling) this.cut = false;
        brain.spoke();
      }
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
      this.patient = false;
      this.brain.silence();
    }, this.patient ? Math.max(wait.timeoutMs, STOP_WAIT_MS) : wait.timeoutMs);
  }

  dispose(): void {
    this.enabled = false;
    clearTimeout(this.pendingTimer);
    clearTimeout(this.talkingTimer);
    this.pending = null;
    this.clearTimer();
    this.recognizer.stop();
    this.speaker.cancel(true);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timerTurn = null;
  }

  /** Follow one utterance from its first sign to its final transcript. */
  private track(maxGapMs = SAME_UTTERANCE_MS): Heard {
    const now = Date.now();
    if (!this.heard || now - this.heard.seenAt > maxGapMs) this.heard = { startedAt: now - START_LAG_MS, seenAt: now, spoken: '' };
    const h = this.heard;
    h.seenAt = now;
    const spoken = this.speaker.textSince(h.startedAt);
    if (spoken && !h.spoken.includes(spoken)) h.spoken = spoken.startsWith(h.spoken) ? spoken : `${h.spoken} ${spoken}`;
    return h;
  }

  /** Barge-in. Priority speech (the emergency lines) carries on. */
  private stopTalking(): void {
    if (!this.speaker.interruptible) return;
    this.cut = true;
    this.cancelling = true;
    this.speaker.cancel();
    this.cancelling = false;
  }

  /**
   * May ordinary words (not "stop", not distress) cut Saathi off? Not when they are for someone else. In a
   * room with other voices they must also carry her name, and her name must not be Saathi's own sentence.
   */
  private mayCut(text: string, spoken: string): boolean {
    if (this.brain.forMe?.(text) === false) return false;
    if (!this.brain.noisyRoom?.()) return true;
    return this.brain.called?.(text) === true && this.brain.called?.(spoken) !== true;
  }

  private final(u: Utterance): void {
    this.interim = '';
    const { spoken } = this.track(FINAL_WAIT_MS);
    this.heard = null;
    if (spoken) this.interrupted(u, spoken);
    // Just after Saathi stops, a long match is still its own voice; a short answer is hers.
    else if (!isEcho(u.text, this.speaker.echoText(), false)) {
      // Saathi was stopped part-way, so a "yes" may not answer the whole question.
      const yes = this.cut && (isBareYes(u.text) || ['TAKEN', 'OK'].includes(matchIntent(u.text).intent));
      this.deliver(yes ? { ...u, overheard: true } : u);
    }
    this.onChange();
  }

  /** Held until she has finished: what she says after a short pause joins what she said before. */
  private deliver(u: Utterance): void {
    const p = this.pending;
    if (p) {
      const text = `${p.text} ${u.text}`.trim();
      const conf = [p.confidence, u.confidence].filter((c) => c > 0);
      this.pending = {
        ...u, text, alternatives: [text], confidence: conf.length ? Math.min(...conf) : 0,
        ...(p.overheard || u.overheard ? { overheard: true } : {}), ...(p.mixed || u.mixed ? { mixed: true } : {}),
      };
    } else this.pending = u;
    this.armDelivery();
  }

  private armDelivery(ms = END_GRACE_MS): void {
    clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => this.flush(), ms);
  }

  /** She has finished: Saathi answers everything she said, and only that. */
  private flush(): void {
    clearTimeout(this.pendingTimer);
    const u = this.pending;
    this.pending = null;
    if (!u) return;
    this.patient = false;
    this.brain.hear(u);
    this.talking(false);
    this.onChange();
  }

  private talking(on: boolean): void {
    clearTimeout(this.talkingTimer);
    if (on) this.talkingTimer = setTimeout(() => { if (this.pending) this.flush(); else this.brain.userSpeaking?.(false); }, TALKING_TIMEOUT_MS);
    this.brain.userSpeaking?.(on);
  }

  /** Heard while Saathi was talking. Only words that are not its own voice count. */
  private interrupted(u: Utterance, spoken: string): void {
    const { kind, text, mixed } = classifyInterruption(u.text, spoken);
    if (kind === 'echo' || kind === 'backchannel') return;
    // Among other voices a stray "yes" is as likely theirs as hers: Saathi finishes the question.
    if (kind === 'affirm') { if (!this.brain.noisyRoom?.()) this.brain.earlyYes?.(); return; }
    if (kind === 'stop') {
      this.patient = true;
      this.stopTalking();
      this.clearTimer();
      this.refresh();
      return;
    }
    // Speech that is not for Saathi (a TV, someone else in the room) does not cut it off.
    if (kind === 'content' && !this.mayCut(text, spoken)) return;
    this.stopTalking();
    const alternatives = mixed ? [text] : [...new Set([text, ...u.alternatives])];
    this.deliver({ ...u, text, alternatives, overheard: true, mixed });
  }

  private partial(text: string): void {
    if (!text) {
      // Nothing came of it: whatever she says next is judged afresh.
      this.heard = null;
      this.interim = '';
      if (this.pending) this.armDelivery();
      else this.talking(false);
      this.onChange();
      return;
    }
    const { spoken } = this.track();
    this.interim = spoken ? stripEcho(text, spoken).text : text;
    // Real words of hers (not Saathi's own voice): she is still talking, so nothing is answered yet.
    if (this.interim.trim() && !(spoken && isEcho(text, spoken, false))) {
      if (this.pending) clearTimeout(this.pendingTimer);
      this.talking(true);
    }
    if (this.speaker.speaking) {
      const why = stopReason(text, spoken);
      if (why && (why !== 'content' || this.mayCut(text, spoken))) this.stopTalking();
    } else {
      // She has started answering: give her time to finish.
      this.clearTimer();
      this.refresh();
    }
    this.onChange();
  }
}
