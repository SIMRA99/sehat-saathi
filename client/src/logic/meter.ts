/**
 * What each conversation used: seconds listened to, characters spoken and AI tokens. Numbers only,
 * never words. Money is shown only when the owner has given their own rates (see .env.example).
 */
export interface Usage {
  /** seconds of audio sent to speech-to-text */
  listenSeconds: number;
  /** characters sent to text-to-speech (cached lines are free and not counted) */
  spokenChars: number;
  /** AI input tokens not served from the provider's cache */
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}
export interface UsageEntry extends Usage { ts: number }
/** Rupees per unit, as the owner's own plan charges. */
export interface Rates { sttPerHour: number; ttsPer10kChars: number; inputPerMillion: number; cachedPerMillion: number; outputPerMillion: number }

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const KEY = 'saathi.usage';
const BUCKET_MS = 5_000;
const MAX_ENTRIES = 4_000;
const FIELDS = ['listenSeconds', 'spokenChars', 'inputTokens', 'cachedTokens', 'cacheWriteTokens', 'outputTokens'] as const;
export const emptyUsage = (): Usage => ({ listenSeconds: 0, spokenChars: 0, inputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 });

export class Meter {
  private entries: UsageEntry[] = [];
  private saved = 0;

  constructor(private storage?: Store, private now: () => number = Date.now) {
    try {
      const read = JSON.parse(storage?.getItem(KEY) ?? '[]') as UsageEntry[];
      if (Array.isArray(read)) this.entries = read;
    } catch {
      /* a damaged record starts again */
    }
  }

  record(used: Partial<Usage>): void {
    const ts = this.now();
    let last = this.entries.at(-1);
    if (!last || ts - last.ts >= BUCKET_MS) {
      last = { ts, ...emptyUsage() };
      this.entries.push(last);
      if (this.entries.length > MAX_ENTRIES) this.entries.shift();
    }
    for (const field of FIELDS) {
      const n = used[field];
      if (typeof n === 'number' && Number.isFinite(n) && n > 0) last[field] += n;
    }
    // Audio arrives many times a second: writing storage once a second is enough.
    if (ts - this.saved >= 1_000) this.flush();
  }

  flush(): void {
    this.saved = this.now();
    try { this.storage?.setItem(KEY, JSON.stringify(this.entries)); } catch { /* storage full: the numbers stay in memory */ }
  }

  between(from: number, to: number): Usage {
    const total = emptyUsage();
    for (const e of this.entries) {
      if (e.ts < from || e.ts > to) continue;
      for (const field of FIELDS) total[field] += e[field];
    }
    return total;
  }

  clear(): void {
    this.entries = [];
    this.storage?.removeItem(KEY);
  }
}

export function costInr(u: Usage, r: Rates): number {
  return (u.listenSeconds / 3600) * r.sttPerHour
    + (u.spokenChars / 10_000) * r.ttsPer10kChars
    // Writing to the cache is billed as ordinary input here.
    + ((u.inputTokens + u.cacheWriteTokens) / 1e6) * r.inputPerMillion
    + (u.cachedTokens / 1e6) * r.cachedPerMillion
    + (u.outputTokens / 1e6) * r.outputPerMillion;
}

export const meter = new Meter(typeof localStorage !== 'undefined' ? localStorage : undefined);
