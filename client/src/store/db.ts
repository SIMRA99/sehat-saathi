import type { TableName, Tables } from './types';

export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export type Actor = 'family' | 'saathi';
export interface Version<T> { version: number; ts: number; by: Actor; data: T }

/** Current version plus this many older ones are kept (localStorage is small). */
const KEEP_OLD = 2;
const PREFIX = 'sehat.';
/** Bulky or high-churn tables keep only the previous version. */
const KEEP_ONE: TableName[] = ['photo', 'state', 'transcript', 'decision', 'image'];

export function memoryStorage(): KeyValue {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/**
 * One localStorage key per table. Every write appends a new version and keeps the previous one.
 * `protected_item` rejects writes from anyone but the family.
 */
export class Db {
  private cache = new Map<TableName, Version<unknown>[]>();
  private listeners = new Set<() => void>();

  constructor(private storage: KeyValue, private seed: () => Tables) {
    const initial = seed();
    for (const table of Object.keys(initial) as TableName[]) {
      const saved = this.load(table);
      if (saved) this.cache.set(table, saved);
      else this.persist(table, [{ version: 1, ts: Date.now(), by: 'family', data: initial[table] }]);
    }
  }

  /** A private copy: mutating it changes nothing until it is written back. */
  get<K extends TableName>(table: K): Tables[K] {
    return structuredClone(this.history(table).at(-1)!.data);
  }

  history<K extends TableName>(table: K): Version<Tables[K]>[] {
    return this.cache.get(table) as Version<Tables[K]>[];
  }

  versions(tables: TableName[]): Record<string, number> {
    return Object.fromEntries(tables.map((t) => [t, this.history(t).at(-1)!.version]));
  }

  set<K extends TableName>(table: K, data: Tables[K], actor: Actor = 'saathi'): void {
    if (table === 'protected_item' && actor !== 'family') throw new Error('protected_item can only be written by the family');
    const old = this.history(table);
    const next = { version: old.at(-1)!.version + 1, ts: Date.now(), by: actor, data: structuredClone(data) };
    this.persist(table, [...old.slice(-(KEEP_ONE.includes(table) ? 1 : KEEP_OLD)), next]);
    this.listeners.forEach((fn) => fn());
  }

  update<K extends TableName>(table: K, change: (draft: Tables[K]) => Tables[K] | void, actor: Actor = 'saathi'): void {
    const draft = this.get(table);
    this.set(table, change(draft) ?? draft, actor);
  }

  reset(): void {
    this.replaceAll(this.seed());
  }

  /** Replace every table, e.g. to start a fresh setup. */
  replaceAll(tables: Tables): void {
    for (const table of Object.keys(tables) as TableName[]) {
      this.persist(table, [{ version: 1, ts: Date.now(), by: 'family', data: tables[table] }]);
    }
    this.listeners.forEach((fn) => fn());
  }

  /** Every table's current data and when it was last written: what is saved to the cloud. */
  snapshot(): { [K in TableName]: { ts: number; data: Tables[K] } } {
    const out = {} as Record<string, { ts: number; data: unknown }>;
    for (const [table, versions] of this.cache) { const v = versions.at(-1)!; out[table] = { ts: v.ts, data: structuredClone(v.data) }; }
    return out as { [K in TableName]: { ts: number; data: Tables[K] } };
  }

  /** A table from the cloud copy, keeping the time it was written there. The previous version is kept as usual. */
  importTable<K extends TableName>(table: K, data: Tables[K], ts: number): void {
    const old = this.history(table) ?? [];
    const next = { version: (old.at(-1)?.version ?? 0) + 1, ts, by: 'family' as Actor, data: structuredClone(data) };
    this.persist(table, [...old.slice(-(KEEP_ONE.includes(table) ? 1 : KEEP_OLD)), next]);
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private load(table: TableName): Version<unknown>[] | null {
    try {
      const raw = this.storage.getItem(PREFIX + table);
      const parsed = raw ? (JSON.parse(raw) as Version<unknown>[]) : null;
      return Array.isArray(parsed) && parsed.length ? parsed : null;
    } catch {
      return null;
    }
  }

  private persist(table: TableName, versions: Version<unknown>[]): void {
    this.cache.set(table, versions);
    try {
      this.storage.setItem(PREFIX + table, JSON.stringify(versions));
    } catch {
      // Storage full: keep at least the current version.
      try { this.storage.setItem(PREFIX + table, JSON.stringify(versions.slice(-1))); } catch { console.warn(`Could not save ${table}`); }
    }
  }
}
