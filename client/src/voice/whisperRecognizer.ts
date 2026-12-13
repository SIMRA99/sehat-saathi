/**
 * Speech-to-text via `/api/stt` (Sarvam AI when configured, or the local Whisper service)
 * instead of the browser's own recognizer. Works in any browser with a microphone
 * (Edge, Chrome, Firefox).
 *
 * The browser listens with a simple energy-based voice detector, cuts out each thing she says,
 * and sends it as a 16 kHz WAV clip to `/api/stt`. While Saathi itself is speaking the clip path
 * ignores the microphone, so it never transcribes its own voice.
 *
 * During a conversation, when the server offers it, the audio is streamed instead (including while
 * Saathi speaks, so she can interrupt). The clip detector keeps running underneath: if streaming
 * fails, what she was saying is still sent as a clip.
 *
 * Echo: the microphone asks for `echoCancellation`. Server voices play through an <audio> element,
 * which desktop Chrome and Edge can usually cancel; the `speechSynthesis` fallback is rendered by
 * the operating system and is often not cancelled at all. So some of Saathi's voice is expected to
 * get through, and the text filter in `logic/interrupt.ts` is what keeps it from being acted on.
 */
import { NearVoiceGate } from './nearVoiceGate';
import { meter } from '../logic/meter';
import { RealtimeStream, type StreamEvent, type StreamOptions } from './realtimeStream';
import type { MicStatus, RecognizerHandlers } from './recognizer';

export interface StreamHooks {
  /** true only during a conversation: streaming is billed by audio time */
  wanted(): boolean;
  keyterms(): string[];
  /** for tests */
  open?: (opts: StreamOptions, onEvent: (event: StreamEvent) => void) => Pick<RealtimeStream, 'push' | 'close'>;
}

const TARGET_RATE = 16000;
const START_MS = 150;      // this much loud audio starts an utterance
const END_SILENCE_MS = 750; // this much quiet ends it
const MIN_MS = 250;         // a quick "हाँ" is about 0.2 s of sound and must get through; clicks never pass START_MS
const MAX_MS = 12_000;
const PRE_ROLL_MS = 300;    // keep the start of the first word
const ROTATE_MS = 150_000;  // start a fresh stream before the server's session limit
const FINAL_TIMEOUT_MS = 6_000; // speech ended but no transcript: the stream is stuck
const OPEN_UTTERANCE_MS = 15_000;
const HELD_CLIP_MS = 8_000;
const RETRY_MS = 30_000;
const MAX_RETRY_MS = 300_000;

export const whisperSupported = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined';

export class WhisperRecognizer {
  lang = 'hi-IN';
  /** ask the server to detect the language of each thing she says, instead of assuming `lang` */
  detect = false;
  status: MicStatus = whisperSupported() ? 'off' : 'unsupported';
  /** How loud the microphone is right now, 0 to 1. The screen uses it to show that Saathi is hearing her. */
  level = 0;
  private wanted = false;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private noise = 0.01;
  private gate = new NearVoiceGate();
  private loudMs = 0;
  private quietMs = 0;
  private speaking = false;
  private chunks: Float32Array[] = [];
  private preRoll: Float32Array[] = [];
  private queue: Promise<void> = Promise.resolve();
  /** set once the server says it can relay realtime speech-to-text */
  streaming = false;
  private live: Pick<RealtimeStream, 'push' | 'close'> | null = null;
  private liveSince = 0;
  /** when the stream last reported speech that has no final transcript yet, else 0 */
  private openSince = 0;
  private endedSince = 0;
  private retryAt = 0;
  private failures = 0;
  /** the last clip heard while streaming, in case the stream fails before transcribing it */
  private heldClip: { wav: Blob; lang: string; at: number } | null = null;

  /** `busy` is true while Saathi is speaking: recorded clips ignore the microphone then. */
  constructor(private handlers: RecognizerHandlers, private busy: () => boolean = () => false, private hooks?: StreamHooks) {}

  async start(): Promise<void> {
    if (this.wanted || this.status === 'blocked' || this.status === 'unsupported') return;
    this.wanted = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (!this.wanted) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.ctx = new AudioContext();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      const source = this.ctx.createMediaStreamSource(stream);
      // ScriptProcessor is old but works in every browser without a separate worklet file.
      this.node = this.ctx.createScriptProcessor(2048, 1, 1);
      this.node.onaudioprocess = (e) => this.frame(e.inputBuffer.getChannelData(0));
      source.connect(this.node);
      this.node.connect(this.ctx.destination);
      this.setStatus('listening');
    } catch (error) {
      this.wanted = false;
      this.teardown();
      this.setStatus((error as DOMException)?.name === 'NotAllowedError' || (error as DOMException)?.name === 'NotFoundError' ? 'blocked' : 'network');
    }
  }

  stop(): void {
    this.wanted = false;
    this.teardown();
    if (this.status === 'listening' || this.status === 'network') this.setStatus('off');
  }

  unblock(): void {
    if (this.status === 'blocked') this.setStatus('off');
  }

  private teardown(): void {
    this.node?.disconnect();
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.level = 0;
    this.closeStream();
    this.reset();
  }

  private reset(): void {
    this.speaking = false;
    this.loudMs = 0;
    this.quietMs = 0;
    this.chunks = [];
  }

  private frame(input: Float32Array): void {
    if (!this.ctx) return;
    const data = new Float32Array(input);
    const ms = (data.length / this.ctx.sampleRate) * 1000;
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    const streaming = this.useStream();
    if (streaming && this.live) {
      // Only the near voice goes to the live speech-to-text; the room goes out as silence.
      const near = this.gate.pass(data, rms, ms);
      if (near) this.live.push(downsample(near, this.ctx.sampleRate, TARGET_RATE));
      meter.record({ listenSeconds: ms / 1000 });
    }
    if (this.busy()) { this.reset(); this.preRoll = []; this.level = 0; return; }
    this.level = Math.min(1, rms * 9);
    const threshold = Math.max(0.012, this.noise * 3.5);

    if (!this.speaking) {
      this.preRoll.push(data);
      while (this.preRoll.length * ms > PRE_ROLL_MS) this.preRoll.shift();
      if (rms > threshold) {
        this.loudMs += ms;
        if (this.loudMs >= START_MS) {
          this.speaking = true;
          this.chunks = [...this.preRoll];
          this.preRoll = [];
          this.quietMs = 0;
          // While streaming, the server's own detector reports speech.
          if (!this.live) {
            this.handlers.onSpeechStart();
            this.handlers.onInterim('…');
          }
        }
      } else {
        this.loudMs = 0;
        // Follow the room's background noise while nobody is talking.
        this.noise = this.noise * 0.97 + rms * 0.03;
      }
      return;
    }
    this.chunks.push(data);
    this.quietMs = rms > threshold * 0.6 ? 0 : this.quietMs + ms;
    const total = this.chunks.length * ms;
    if (this.quietMs >= END_SILENCE_MS || total >= MAX_MS) this.finish(total - this.quietMs);
  }

  private finish(speechMs: number): void {
    const chunks = this.chunks;
    const rate = this.ctx!.sampleRate;
    this.reset();
    if (speechMs < MIN_MS) { if (!this.live) this.handlers.onInterim(''); return; }
    const wav = encodeWav(downsample(concat(chunks), rate, TARGET_RATE), TARGET_RATE);
    const lang = this.shortLang();
    if (this.live) { this.heldClip = { wav, lang, at: Date.now() }; return; }
    // One clip at a time, in order.
    this.queue = this.queue.then(() => this.send(wav, lang));
  }

  private shortLang(): string {
    if (this.detect) return 'auto';
    return this.lang.startsWith('en') ? 'en' : this.lang.startsWith('kn') ? 'kn' : 'hi';
  }

  /** Open, keep or close the stream for this moment. True while audio should be streamed. */
  private useStream(): boolean {
    if (!this.hooks || !this.streaming) { this.closeStream(); return false; }
    const now = Date.now();
    if (this.openSince && now - this.openSince > OPEN_UTTERANCE_MS) this.openSince = 0;
    if (this.live) {
      if (this.endedSince && now - this.endedSince > FINAL_TIMEOUT_MS) { this.streamFailed(); return false; }
      // Finish the sentence she is in before closing or replacing the stream.
      if (!this.openSince && (!this.hooks.wanted() || now - this.liveSince > ROTATE_MS)) { this.closeStream(); return false; }
      return true;
    }
    // A clip already being recorded is finished as a clip, unless Saathi has started talking.
    if (now < this.retryAt || !this.hooks.wanted() || (this.speaking && !this.busy())) return false;
    const open = this.hooks.open ?? ((opts, onEvent) => new RealtimeStream(opts, onEvent));
    let opened: Pick<RealtimeStream, 'push' | 'close'> | null = null;
    opened = open({ lang: this.shortLang(), keyterms: this.hooks.keyterms() }, (event) => {
      if (opened && this.live === opened) this.streamEvent(event);
    });
    this.live = opened;
    this.liveSince = now;
    for (const chunk of this.preRoll) opened.push(downsample(chunk, this.ctx!.sampleRate, TARGET_RATE));
    return true;
  }

  private closeStream(): void {
    this.live?.close();
    this.live = null;
    this.openSince = 0;
    this.endedSince = 0;
    this.heldClip = null;
  }

  private streamEvent(event: StreamEvent): void {
    if (event.type === 'speech_start') {
      this.openSince = Date.now();
      this.endedSince = 0;
      this.handlers.onSpeechStart();
      this.handlers.onInterim('…');
    } else if (event.type === 'speech_end') {
      this.endedSince = Date.now();
    } else if (event.type === 'partial') {
      this.openSince = Date.now();
      if (event.text) this.handlers.onInterim(event.text);
    } else if (event.type === 'final') {
      this.failures = 0;
      this.openSince = 0;
      this.endedSince = 0;
      // This utterance is dealt with: it must never be sent again as a clip.
      this.heldClip = null;
      this.reset();
      this.preRoll = [];
      if (event.text) this.handlers.onFinal({ text: event.text, confidence: 0, alternatives: [event.text], source: 'voice' });
      else this.handlers.onInterim('');
    } else if (event.failed) this.streamFailed();
    else this.closeStream();
  }

  /** Back to recorded clips for a while. */
  private streamFailed(): void {
    const held = this.heldClip;
    this.closeStream();
    this.retryAt = Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** this.failures++);
    this.handlers.onInterim('');
    if (held && Date.now() - held.at < HELD_CLIP_MS) this.queue = this.queue.then(() => this.send(held.wav, held.lang));
  }

  private async send(wav: Blob, lang: string): Promise<void> {
    try {
      const res = await fetch(`/api/stt?lang=${lang}`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(String(res.status));
      // 16-bit mono after a 44-byte header.
      meter.record({ listenSeconds: Math.max(0, wav.size - 44) / (TARGET_RATE * 2) });
      const r = (await res.json()) as { text?: string; confidence?: number };
      if (this.status === 'network' && this.wanted) this.setStatus('listening');
      const text = r.text?.trim();
      if (!text) { this.handlers.onInterim(''); return; }
      // Whisper's scores run lower than the browser's: only a clearly poor one counts as low confidence.
      const confidence = (r.confidence ?? 0) < 0.35 ? r.confidence ?? 0 : 0;
      this.handlers.onFinal({ text, confidence, alternatives: [text], source: 'voice' });
    } catch {
      this.handlers.onInterim('');
      if (this.wanted) this.setStatus('network');
    }
  }

  private setStatus(status: MicStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Average neighbouring samples down to the target rate. */
export function downsample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

/** 16-bit mono PCM WAV. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
