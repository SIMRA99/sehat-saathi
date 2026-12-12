/**
 * Keeps an encrypted copy of the family's records on the server, so they survive a cleared browser
 * or a new phone, and so the family's phone and Amma's phone see the same records.
 *
 * Everything hangs on the family code (20 characters, about 100 bits). The copy is looked up by a hash
 * of the code and sealed with AES-GCM under a key made from it, so the server can neither read the
 * records nor find them without the code. Lose the code and the copy cannot be opened: that is the
 * point, and why the family is asked to write it down.
 */
import type { Db, KeyValue } from '../store/db';
import type { TableName, Tables } from '../store/types';

export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 20;
const STATE_KEY = 'sehat.cloud';
const PHOTO_OWNER_KEY = 'sehat.photoOwner';
const SAVE_DELAY_MS = 3000;
const CHECK_EVERY_MS = 30_000;

export type Snapshot = Partial<Record<TableName, { ts: number; data: unknown }>>;
export interface SealedContent { format: 1; savedAt: number; tables: Snapshot; photoOwner?: string }

/** "K7QF2-MZP9X-…": four groups of five, from letters and digits that are hard to confuse. */
export function newFamilyCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const chars = Array.from(random(CODE_LENGTH), (b) => CODE_ALPHABET[b % 32]).join('');
  return chars.match(/.{5}/g)!.join('-');
}

/** Accepts the code however it was typed (spaces, dashes, lower case). null if it cannot be a code. */
export function normalizeCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length !== CODE_LENGTH || [...raw].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return raw.match(/.{5}/g)!.join('-');
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
/** btoa takes a string of bytes; spread in chunks so big copies don't overflow the call stack. */
function bytesToB64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface VaultKeys { id: string; key: CryptoKey }

/** The lookup id (a hash) and the encryption key, both from the code. The code itself never leaves the phone. */
export async function vaultKeys(code: string): Promise<VaultKeys> {
  const norm = normalizeCode(code);
  if (!norm) throw new Error('bad code');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`sehat-saathi:vault-id:${norm}`)));
  const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  const material = await crypto.subtle.importKey('raw', enc.encode(norm), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('sehat-saathi:vault-key:v1'), iterations: 150_000 },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  return { id, key };
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
const canZip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** "v1z.<iv>.<sealed>": gzip (when the browser can) then AES-GCM. */
export async function sealContent(key: CryptoKey, content: SealedContent): Promise<string> {
  const plain = enc.encode(JSON.stringify(content));
  const zip = canZip();
  const body = zip ? await pipe(plain, new CompressionStream('gzip')) : plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body as BufferSource));
  return `v1${zip ? 'z' : 'n'}.${b64url(iv)}.${bytesToB64url(sealed)}`;
}

/** null when the code is wrong or the copy was damaged: AES-GCM refuses anything altered. */
export async function openContent(key: CryptoKey, blob: string): Promise<SealedContent | null> {
  const m = /^v1([nz])\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(blob);
  if (!m) return null;
  try {
    const body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(m[2]) as BufferSource }, key, fromB64url(m[3]) as BufferSource));
    const plain = m[1] === 'z' ? await pipe(body, new DecompressionStream('gzip')) : body;
    const content = JSON.parse(new TextDecoder().decode(plain)) as SealedContent;
    return content?.format === 1 && content.tables && typeof content.tables === 'object' ? content : null;
  } catch {
    return null;
  }
}

/**
 * Two phones changed things at the same time: for each kind of record, the newer write wins.
 * Amma's phone writes doses and conversations, the family writes medicines and settings, so in
 * practice they rarely touch the same table within the same few seconds.
 */
export function mergeSnapshots(local: Snapshot, remote: Snapshot): { merged: Snapshot; fromRemote: TableName[]; localNewer: boolean } {
  const merged: Snapshot = {};
  const fromRemote: TableName[] = [];
  let localNewer = false;
  for (const t of new Set([...Object.keys(local), ...Object.keys(remote)]) as Set<TableName>) {
    const l = local[t];
    const r = remote[t];
    if (r && (!l || r.ts > l.ts)) { merged[t] = r; fromRemote.push(t); } else if (l) { merged[t] = l; if (!r || l.ts > r.ts) localNewer = true; }
  }
  return { merged, fromRemote, localNewer };
}

export type CloudStatus = 'off' | 'saving' | 'saved' | 'offline' | 'error';
export type JoinResult = 'ok' | 'bad_code' | 'not_found' | 'offline';

interface Saved { code: string; version: number; savedAt?: number }

export interface CloudDeps {
  db: Db;
  storage: KeyValue;
  fetch?: typeof fetch;
  now?: () => number;
  /** every status change, for re-rendering */
  onChange?: () => void;
  /** all local records were replaced (joining a family): the app must forget what it was doing */
  onReplaced?: () => void;
}

export class CloudSync {
  status: CloudStatus = 'off';
  /** the server has a database (from /api/health) */
  available = false;
  lastSaved: number | null = null;
  private saved: Saved | null;
  private keys: Promise<VaultKeys> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private checker: ReturnType<typeof setInterval> | null = null;
  private busy: Promise<void> | null = null;
  private again = false;
  private applying = false;
  private unsubscribe: (() => void) | null = null;

  constructor(private deps: CloudDeps) {
    this.saved = this.readSaved();
    this.lastSaved = this.saved?.savedAt ?? null;
  }

  get code(): string | null { return this.saved?.code ?? null; }
  get on(): boolean { return !!this.saved; }

  /** Watch for changes and look for news from other phones. Call once the server says storage is on. */
  start(): void {
    if (this.unsubscribe || !this.available) return;
    this.unsubscribe = this.deps.db.subscribe(() => { if (!this.applying && this.saved) this.schedule(); });
    if (this.saved) { this.setStatus('saved'); void this.check(); }
    this.checker = setInterval(() => { if (this.saved && (typeof document === 'undefined' || document.visibilityState === 'visible')) void this.check(); }, CHECK_EVERY_MS);
  }

  dispose(): void {
    this.unsubscribe?.(); this.unsubscribe = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.checker) clearInterval(this.checker);
  }

  /** Start saving this phone's records under a new family code. */
  async turnOn(): Promise<string> {
    const code = newFamilyCode();
    this.saved = { code, version: 0 };
    this.keys = null;
    this.writeSaved();
    await this.flush();
    return code;
  }

  /** Open the family's records on this phone. Everything on this phone is replaced by them. */
  async join(input: string): Promise<JoinResult> {
    const code = normalizeCode(input);
    if (!code) return 'bad_code';
    let keys: VaultKeys;
    try { keys = await vaultKeys(code); } catch { return 'bad_code'; }
    let res: Response;
    try { res = await this.http(`/api/vault/${keys.id}`); } catch { return 'offline'; }
    if (res.status === 404) return 'not_found';
    if (!res.ok) return 'offline';
    const body = (await res.json()) as { version: number; blob: string };
    const content = await openContent(keys.key, body.blob);
    if (!content) return 'not_found';
    this.applying = true;
    try {
      const fresh = Object.keys(content.tables) as TableName[];
      for (const t of fresh) this.deps.db.importTable(t, content.tables[t]!.data as Tables[typeof t], content.tables[t]!.ts);
      if (content.photoOwner && /^[a-f0-9]{64}$/.test(content.photoOwner)) this.deps.storage.setItem(PHOTO_OWNER_KEY, content.photoOwner);
    } finally { this.applying = false; }
    this.saved = { code, version: body.version, savedAt: content.savedAt };
    this.keys = Promise.resolve(keys);
    this.lastSaved = content.savedAt;
    this.writeSaved();
    this.setStatus('saved');
    this.deps.onReplaced?.();
    return 'ok';
  }

  /** Stop saving on this phone. With `erase`, the copy on the server is deleted too. */
  async turnOff(erase = false): Promise<void> {
    // Stop at once: nothing written after this moment may be sent.
    const was = this.saved;
    const keys = was ? (this.keys ?? vaultKeys(was.code)) : null;
    this.saved = null;
    this.keys = null;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.deps.storage.removeItem(STATE_KEY);
    this.setStatus('off');
    if (erase && keys) { try { await this.http(`/api/vault/${(await keys).id}`, { method: 'DELETE' }); } catch { /* offline: it stays */ } }
  }

  /** Save now (also used by tests). Resolves when this phone's records are on the server or saving failed. */
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.busy) { this.again = true; return this.busy; }
    this.busy = this.push().finally(() => { this.busy = null; });
    await this.busy;
    if (this.again) { this.again = false; await this.flush(); }
  }

  /** Look for changes made on another phone and bring the newer ones here. */
  async check(): Promise<void> {
    if (!this.saved || this.busy) return;
    try {
      const keys = await this.keyset();
      const res = await this.http(`/api/vault/${keys.id}/version`);
      const body = (await res.json()) as { status: string; version?: number };
      if (body.status === 'not_found') return void (await this.flush());
      if (body.status === 'ok' && (body.version ?? 0) > this.saved.version) await this.flush();
      else if (body.status === 'ok' && this.status !== 'saving') this.setStatus('saved');
    } catch {
      this.setStatus('offline');
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  private content(tables: Snapshot): SealedContent {
    return { format: 1, savedAt: this.now(), tables, photoOwner: this.deps.storage.getItem(PHOTO_OWNER_KEY) ?? undefined };
  }

  /** Send this phone's records; if another phone saved first, merge with its copy and send again. */
  private async push(): Promise<void> {
    if (!this.saved) return;
    this.setStatus('saving');
    try {
      const keys = await this.keyset();
      for (let attempt = 0; attempt < 3; attempt++) {
        const local = this.deps.db.snapshot() as Snapshot;
        const res = await this.http(`/api/vault/${keys.id}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ base: this.saved.version, blob: await sealContent(keys.key, this.content(local)) }),
        });
        if (res.ok) {
          this.saved.version = ((await res.json()) as { version: number }).version;
          this.saved.savedAt = this.now();
          this.lastSaved = this.saved.savedAt;
          this.writeSaved();
          return this.setStatus('saved');
        }
        if (res.status !== 409) return this.setStatus(res.status >= 500 ? 'offline' : 'error');
        // Someone else saved since we last looked: take their newer tables, keep ours where we are newer.
        const remote = await this.http(`/api/vault/${keys.id}`);
        if (remote.status === 404) { this.saved.version = 0; continue; }
        const body = (await remote.json()) as { version: number; blob: string };
        const content = await openContent(keys.key, body.blob);
        if (!content) return this.setStatus('error');
        const { fromRemote } = mergeSnapshots(local, content.tables);
        this.applying = true;
        try { for (const t of fromRemote) this.deps.db.importTable(t, content.tables[t]!.data as Tables[typeof t], content.tables[t]!.ts); } finally { this.applying = false; }
        this.saved.version = body.version;
      }
      this.setStatus('error');
    } catch {
      this.setStatus('offline');
    }
  }

  private keyset(): Promise<VaultKeys> { return (this.keys ??= vaultKeys(this.saved!.code)); }
  private http(url: string, init?: RequestInit): Promise<Response> { return (this.deps.fetch ?? fetch)(url, init); }
  private now(): number { return (this.deps.now ?? Date.now)(); }
  private setStatus(s: CloudStatus): void { this.status = s; this.deps.onChange?.(); }

  private readSaved(): Saved | null {
    try {
      const s = JSON.parse(this.deps.storage.getItem(STATE_KEY) ?? 'null') as Saved | null;
      return s && normalizeCode(s.code) && Number.isInteger(s.version) ? s : null;
    } catch { return null; }
  }
  private writeSaved(): void { if (this.saved) this.deps.storage.setItem(STATE_KEY, JSON.stringify(this.saved)); }
}

/** A plain backup file of everything on this phone, for the family to keep. */
export function backupFile(db: Db, now = Date.now()): { name: string; text: string } {
  const p = db.get('protected_item');
  const who = (p.elder.name || 'saathi').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'saathi';
  const d = new Date(now);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { name: `sehat-saathi-${who}-${day}.json`, text: JSON.stringify({ app: 'sehat-saathi', format: 1, savedAt: now, tables: db.snapshot() }) };
}

/** Read a backup file; null if it is not one. */
export function readBackup(text: string): Snapshot | null {
  try {
    const parsed = JSON.parse(text) as { app?: string; format?: number; tables?: Snapshot };
    if (parsed.app !== 'sehat-saathi' || parsed.format !== 1 || !parsed.tables?.protected_item) return null;
    return parsed.tables;
  } catch { return null; }
}
