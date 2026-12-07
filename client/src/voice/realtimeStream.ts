/**
 * One realtime speech-to-text session through our server (see server/realtime.ts): audio goes up
 * as small POSTs, in order, and events come back on the response of the request that opened it.
 * It is `fetch` rather than `EventSource` so that the demo passcode header can be sent.
 */
export type StreamEvent =
  | { type: 'speech_start' }
  | { type: 'speech_end' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  /** the session is over; `failed` means streaming is not working and recorded clips should be used */
  | { type: 'closed'; failed: boolean };

export interface StreamOptions {
  lang: string;
  keyterms: string[];
  fetch?: typeof fetch;
}

/** 200 ms of 16 kHz PCM16 per request; Sarvam accepts at most 500 ms in one frame. */
const SEND_BYTES = 6_400;
const MAX_BYTES = 16_000;
/** More than this still unsent means the network cannot keep up. */
const MAX_BACKLOG_BYTES = 160_000;
const OPEN_TIMEOUT_MS = 8_000;

export function toPcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

export class RealtimeStream {
  private id = '';
  private done = false;
  private sending = false;
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private abort = new AbortController();
  private fetchImpl: typeof fetch;
  private openTimer: ReturnType<typeof setTimeout>;

  constructor(opts: StreamOptions, private onEvent: (event: StreamEvent) => void) {
    this.fetchImpl = opts.fetch ?? fetch.bind(globalThis);
    this.openTimer = setTimeout(() => this.finish(true), OPEN_TIMEOUT_MS);
    void this.run(opts);
  }

  /** 16 kHz mono samples. Held until the session is ready. */
  push(samples: Float32Array): void {
    if (this.done) return;
    const chunk = toPcm16(samples);
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    if (this.pendingBytes > MAX_BACKLOG_BYTES) return this.finish(true);
    void this.pump();
  }

  close(): void {
    if (this.done) return;
    this.done = true;
    this.shutdown();
  }

  private finish(failed: boolean): void {
    if (this.done) return;
    this.done = true;
    this.shutdown();
    this.onEvent({ type: 'closed', failed });
  }

  private shutdown(): void {
    clearTimeout(this.openTimer);
    this.pending = [];
    this.pendingBytes = 0;
    if (this.id) void this.fetchImpl(`/api/stt-stream/end?id=${this.id}`, { method: 'POST' }).catch(() => {});
    this.abort.abort();
  }

  private async run(opts: StreamOptions): Promise<void> {
    try {
      const res = await this.fetchImpl('/api/stt-stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lang: opts.lang, keyterms: opts.keyterms }),
        signal: this.abort.signal,
      });
      if (!res.ok || !res.body) return this.finish(true);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done || this.done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';
        for (const part of parts) if (part.startsWith('data: ')) this.receive(JSON.parse(part.slice(6)));
      }
      this.finish(true);
    } catch {
      this.finish(true);
    }
  }

  private receive(m: { type?: string; id?: string; text?: string; reason?: string }): void {
    if (this.done) return;
    if (m.type === 'session' && m.id) {
      clearTimeout(this.openTimer);
      this.id = encodeURIComponent(m.id);
      void this.pump();
    } else if (m.type === 'speech_start' || m.type === 'speech_end') this.onEvent({ type: m.type });
    else if (m.type === 'partial' || m.type === 'final') this.onEvent({ type: m.type, text: (m.text ?? '').trim() });
    // Reaching the length or silence limit is normal; anything else is a fault.
    else if (m.type === 'end') this.finish(m.reason !== 'max_length' && m.reason !== 'idle');
  }

  private async pump(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    while (!this.done && this.id && this.pendingBytes >= SEND_BYTES) {
      const body = new Uint8Array(Math.min(this.pendingBytes, MAX_BYTES));
      let at = 0;
      while (at < body.length) {
        const chunk = this.pending[0];
        const take = Math.min(chunk.length, body.length - at);
        body.set(chunk.subarray(0, take), at);
        at += take;
        if (take === chunk.length) this.pending.shift();
        else this.pending[0] = chunk.subarray(take);
      }
      this.pendingBytes -= body.length;
      try {
        const res = await this.fetchImpl(`/api/stt-stream/audio?id=${this.id}`, {
          method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body, signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) this.finish(true);
      } catch {
        this.finish(true);
      }
    }
    this.sending = false;
  }
}
