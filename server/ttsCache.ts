/** Sarvam audio kept in memory, so a line spoken again is not made (and paid for) again. */
interface Entry { audio: Buffer; usedAt: number }

export class TtsCache {
  private readonly now: () => number;
  private readonly maxItems: number;
  private readonly maxBytes: number;
  private readonly keepMs: number;
  // Map order is use order: the first entry is the least recently used.
  private readonly items = new Map<string, Entry>();
  private readonly making = new Map<string, Promise<Buffer | null>>();
  private bytes = 0;

  constructor(opts: { now: () => number; maxItems?: number; maxBytes?: number; keepMs?: number }) {
    this.now = opts.now;
    this.maxItems = opts.maxItems ?? 600;
    this.maxBytes = opts.maxBytes ?? 60 * 1024 * 1024;
    this.keepMs = opts.keepMs ?? 12 * 60 * 60 * 1000;
  }

  static key(speaker: string, lang: string, slow: boolean, text: string): string {
    return JSON.stringify([speaker, lang, slow, text]);
  }

  /** The audio if it is cached; otherwise `make()` is run once, shared by everyone asking for the same key meanwhile. */
  fetch(key: string, make: () => Promise<Buffer | null>): Promise<Buffer | null> {
    const hit = this.get(key);
    if (hit) return Promise.resolve(hit);
    const running = this.making.get(key);
    if (running) return running;
    const task = (async () => {
      try {
        const audio = await make();
        if (audio) this.put(key, audio);
        return audio ?? null;
      } catch {
        return null;
      } finally {
        this.making.delete(key);
      }
    })();
    this.making.set(key, task);
    return task;
  }

  /** Cached or being made. */
  has(key: string): boolean {
    return this.making.has(key) || this.peek(key) !== null;
  }

  private peek(key: string): Buffer | null {
    const entry = this.items.get(key);
    if (!entry) return null;
    if (this.now() - entry.usedAt > this.keepMs) {
      this.drop(key, entry);
      return null;
    }
    return entry.audio;
  }

  private get(key: string): Buffer | null {
    const audio = this.peek(key);
    if (!audio) return null;
    // Re-insert so the entry moves to the most recently used end.
    this.items.delete(key);
    this.items.set(key, { audio, usedAt: this.now() });
    return audio;
  }

  private put(key: string, audio: Buffer): void {
    const old = this.items.get(key);
    if (old) this.drop(key, old);
    this.items.set(key, { audio, usedAt: this.now() });
    this.bytes += audio.length;
    while (this.items.size > 1 && (this.items.size > this.maxItems || this.bytes > this.maxBytes)) {
      const [oldestKey, oldest] = this.items.entries().next().value as [string, Entry];
      this.drop(oldestKey, oldest);
    }
  }

  private drop(key: string, entry: Entry): void {
    this.items.delete(key);
    this.bytes -= entry.audio.length;
  }
}

/** The same split the browser uses before it asks for audio; keep the regex identical to `splitSentences` in speaker.ts. */
export function sentencesOf(text: string): string[] {
  return (text.match(/[^.?!।॥]+[.?!।॥]*/g) ?? [text]).map((s) => s.trim()).filter(Boolean);
}
