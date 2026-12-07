/**
 * Permanent storage for original photos. `PhotoStorage` is the seam for Azure Blob or S3 later;
 * only the local-disk version exists today.
 *
 * `owner` is always `ownerKey(token)`: a hash, so the browser's secret is never written anywhere.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const MAX_ORIGINAL_BYTES = 8 * 1024 * 1024;
export const MAX_PHOTOS_PER_OWNER = 200;

export interface PhotoStorage {
  readonly encrypted: boolean;
  /** Saves a new photo under a random id. 'full' when this owner has reached the limit. Never overwrites. */
  put(owner: string, bytes: Buffer): Promise<{ id: string } | 'full'>;
  /** null when this owner has no photo with that id */
  get(owner: string, id: string): Promise<Buffer | null>;
  has(owner: string, id: string): Promise<boolean>;
  delete(owner: string, id: string): Promise<boolean>;
  deleteAll(owner: string): Promise<void>;
}

export const ownerKey = (token: string): string => createHash('sha256').update(token).digest('hex');
const ID_RE = /^[a-f0-9]{32}$/;
const OWNER_RE = /^[a-f0-9]{64}$/;

/** The image type according to the file's own first bytes, never according to what the client claims. */
export function sniffImageType(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Encrypted file: "SSE1" | 12-byte IV | 16-byte tag | ciphertext (AES-256-GCM).
const SEALED = Buffer.from('SSE1');

/** 32 bytes written as 64 hex characters or as base64. */
export function parseEncryptionKey(raw: string): Buffer | null {
  const s = raw.trim();
  if (/^[a-fA-F0-9]{64}$/.test(s)) return Buffer.from(s, 'hex');
  const key = /^[A-Za-z0-9+/_-]{43}=?$/.test(s) ? Buffer.from(s, 'base64') : null;
  return key?.length === 32 ? key : null;
}

export class DiskPhotoStorage implements PhotoStorage {
  readonly encrypted: boolean;
  constructor(private root: string, private key: Buffer | null = null, private maxPerOwner = MAX_PHOTOS_PER_OWNER) {
    this.encrypted = key !== null;
  }

  private dir(owner: string): string {
    if (!OWNER_RE.test(owner)) throw new Error('bad owner');
    return path.join(this.root, owner);
  }
  private file(owner: string, id: string): string | null {
    return ID_RE.test(id) ? path.join(this.dir(owner), id) : null;
  }

  async put(owner: string, bytes: Buffer): Promise<{ id: string } | 'full'> {
    const dir = this.dir(owner);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    if ((await fs.readdir(dir)).length >= this.maxPerOwner) return 'full';
    const id = randomBytes(16).toString('hex');
    await fs.writeFile(path.join(dir, id), this.seal(bytes, `${owner}/${id}`), { mode: 0o600, flag: 'wx' });
    return { id };
  }

  async get(owner: string, id: string): Promise<Buffer | null> {
    const file = this.file(owner, id);
    if (!file) return null;
    let data: Buffer;
    try { data = await fs.readFile(file); } catch { return null; }
    return this.open(data, `${owner}/${id}`);
  }

  async has(owner: string, id: string): Promise<boolean> {
    const file = this.file(owner, id);
    if (!file) return false;
    return fs.access(file).then(() => true, () => false);
  }

  async delete(owner: string, id: string): Promise<boolean> {
    const file = this.file(owner, id);
    if (!file) return false;
    return fs.unlink(file).then(() => true, (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return false;
      throw e;
    });
  }

  async deleteAll(owner: string): Promise<void> {
    await fs.rm(this.dir(owner), { recursive: true, force: true });
  }

  private seal(bytes: Buffer, aad: string): Buffer {
    if (!this.key) return bytes;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(aad));
    const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([SEALED, iv, cipher.getAuthTag(), body]);
  }

  /** Files saved before a key was set stay readable. A sealed file without the right key throws. */
  private open(data: Buffer, aad: string): Buffer {
    if (!data.subarray(0, 4).equals(SEALED)) return data;
    if (!this.key) throw new Error('photo is encrypted and no key is set');
    const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(4, 16));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(data.subarray(16, 32));
    return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
  }
}

/** Storage is off unless PHOTO_STORE_DIR is set. A key that is set but unusable also turns it off: never store in the clear by mistake. */
export function createPhotoStorage(env: Record<string, string | undefined>): { storage: PhotoStorage | null; reason: 'not_configured' | 'bad_key' | null } {
  const dir = env.PHOTO_STORE_DIR?.trim();
  if (!dir) return { storage: null, reason: 'not_configured' };
  const raw = env.PHOTO_ENCRYPTION_KEY?.trim();
  const key = raw ? parseEncryptionKey(raw) : null;
  if (raw && !key) {
    console.warn('PHOTO_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64). Photo storage is off.');
    return { storage: null, reason: 'bad_key' };
  }
  return { storage: new DiskPhotoStorage(path.resolve(dir), key), reason: null };
}
