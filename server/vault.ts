/**
 * /api/vault: one encrypted copy of a family's records, so it survives a new phone or a cleared browser.
 *
 * The browser encrypts everything with a key made from the family code before sending it, and looks
 * the copy up by a hash of that code. The server stores only the id, a version number and the sealed
 * text: it cannot read the records, and it never sees the family code.
 */
import express, { type Express } from 'express';
import type { Queryable } from './database';
import { createDailyCap, createRateLimiter, readLimit, sameOriginOnly } from './security';

export const VAULT_ID_RE = /^[a-f0-9]{64}$/;
/** "v1." then base64url pieces. localStorage holds about 5 MB, so a sealed copy stays well under this. */
export const MAX_VAULT_CHARS = 6 * 1024 * 1024;
const BLOB_RE = /^v1[nz]?\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export interface VaultRecord { version: number; blob: string; updatedAt: number }
export type PutResult = { ok: true; version: number } | { ok: false; current: VaultRecord | null };

export interface VaultStore {
  get(id: string): Promise<VaultRecord | null>;
  /** Writes only if the stored version is still `base` (0 = it must not exist yet). */
  put(id: string, base: number, blob: string): Promise<PutResult>;
  delete(id: string): Promise<void>;
}

export class MemoryVaultStore implements VaultStore {
  private rows = new Map<string, VaultRecord>();
  constructor(private now: () => number = Date.now) {}
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : null; }
  async put(id: string, base: number, blob: string): Promise<PutResult> {
    const cur = this.rows.get(id) ?? null;
    if ((cur?.version ?? 0) !== base) return { ok: false, current: cur ? { ...cur } : null };
    const next = { version: base + 1, blob, updatedAt: this.now() };
    this.rows.set(id, next);
    return { ok: true, version: next.version };
  }
  async delete(id: string) { this.rows.delete(id); }
}

export const VAULT_SCHEMA = `CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  blob TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;

export class PgVaultStore implements VaultStore {
  private ready: Promise<unknown> | null = null;
  constructor(private db: Queryable) {}
  private init() { return (this.ready ??= this.db.query(VAULT_SCHEMA).catch((e) => { this.ready = null; throw e; })); }

  async get(id: string): Promise<VaultRecord | null> {
    await this.init();
    const { rows } = await this.db.query('SELECT version, blob, updated_at FROM vaults WHERE id = $1', [id]);
    const r = rows[0] as { version: number; blob: string; updated_at: Date } | undefined;
    return r ? { version: Number(r.version), blob: r.blob, updatedAt: new Date(r.updated_at).getTime() } : null;
  }

  async put(id: string, base: number, blob: string): Promise<PutResult> {
    await this.init();
    const { rows } = base === 0
      ? await this.db.query('INSERT INTO vaults (id, version, blob) VALUES ($1, 1, $2) ON CONFLICT (id) DO NOTHING RETURNING version', [id, blob])
      : await this.db.query('UPDATE vaults SET version = version + 1, blob = $3, updated_at = now() WHERE id = $1 AND version = $2 RETURNING version', [id, base, blob]);
    if (rows[0]) return { ok: true, version: Number((rows[0] as { version: number }).version) };
    return { ok: false, current: await this.get(id) };
  }

  async delete(id: string): Promise<void> {
    await this.init();
    await this.db.query('DELETE FROM vaults WHERE id = $1', [id]);
  }
}

export function registerVault(app: Express, opts: { store: VaultStore | null; env: Record<string, string | undefined>; now: () => number }): { available: boolean } {
  const { store } = opts;
  const limit = createRateLimiter({ max: 60, now: opts.now });
  const writeCap = createDailyCap({ max: readLimit(opts.env.DAILY_LIMIT_VAULT_WRITES, 20_000), now: opts.now });
  const route = '/api/vault/:id';
  const checkId: express.RequestHandler = (req, res, next) => {
    if (!store) return void res.status(503).json({ status: 'storage_off' });
    if (!VAULT_ID_RE.test(req.params.id ?? '')) return void res.status(400).json({ status: 'error' });
    next();
  };
  const failed = (res: express.Response, e: unknown) => {
    console.warn('Vault storage error:', e instanceof Error ? e.message.slice(0, 120) : 'unknown');
    res.status(503).json({ status: 'storage_error' });
  };

  /** The version alone, so a phone can check for news cheaply. */
  app.get(`${route}/version`, sameOriginOnly, limit, checkId, async (req, res) => {
    try {
      const r = await store!.get(req.params.id);
      res.set('cache-control', 'no-store').json(r ? { status: 'ok', version: r.version, updatedAt: r.updatedAt } : { status: 'not_found' });
    } catch (e) { failed(res, e); }
  });

  app.get(route, sameOriginOnly, limit, checkId, async (req, res) => {
    try {
      const r = await store!.get(req.params.id);
      if (!r) return void res.status(404).json({ status: 'not_found' });
      res.set('cache-control', 'no-store').json({ status: 'ok', ...r });
    } catch (e) { failed(res, e); }
  });

  app.put(route, sameOriginOnly, limit, writeCap, checkId, express.json({ limit: '7mb' }), async (req, res) => {
    const { base, blob } = (req.body ?? {}) as { base?: unknown; blob?: unknown };
    if (!Number.isInteger(base) || (base as number) < 0 || typeof blob !== 'string' || blob.length > MAX_VAULT_CHARS || !BLOB_RE.test(blob)) {
      return void res.status(400).json({ status: 'error' });
    }
    try {
      const r = await store!.put(req.params.id, base as number, blob);
      if (r.ok) return void res.json({ status: 'ok', version: r.version });
      res.status(409).json({ status: 'conflict', version: r.current?.version ?? 0 });
    } catch (e) { failed(res, e); }
  });

  app.delete(route, sameOriginOnly, limit, checkId, async (req, res) => {
    try { await store!.delete(req.params.id); res.json({ status: 'ok' }); } catch (e) { failed(res, e); }
  });

  return { available: !!store };
}
