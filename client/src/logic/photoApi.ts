/** The browser's calls to /api/photos, the per-browser owner token and the consent flag. */
import { parseImageAnalysis, type ImageAnalysis, type ImageKind, type KnownImage } from '../../../server/photoShape';
import { demoPhotoUrl } from '../store/seed';
import type { ImageRecord, ProtectedItem } from '../store/types';
import { addPhoto, recordsForAnalysis, type PhotoOutcome } from './photoMemory';
import type { Records } from './records';

export interface PhotoStatus {
  storage: 'on' | 'off';
  reason: 'not_configured' | 'bad_key' | null;
  encrypted: boolean;
  ai: 'on' | 'off';
  provider: 'openai' | 'anthropic' | 'azure' | null;
  maxBytes: number;
}

const OWNER_KEY = 'sehat.photoOwner';
const CONSENT_KEY = 'sehat.photoConsent';
let memoryToken = '';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null): void => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode */ }
};

/** An unguessable id for this browser. It is the only thing that lets it read its photos back. */
export function ownerToken(): string {
  const saved = read(OWNER_KEY) ?? memoryToken;
  if (/^[a-f0-9]{64}$/.test(saved)) return saved;
  memoryToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  write(OWNER_KEY, memoryToken);
  return memoryToken;
}

/** Consent is asked again if the AI provider (or whether one is used at all) changes. */
const consentFor = (s: PhotoStatus) => `${s.ai}:${s.provider ?? 'none'}`;
export const hasPhotoConsent = (s: PhotoStatus): boolean => read(CONSENT_KEY) === consentFor(s);
export const givePhotoConsent = (s: PhotoStatus): void => write(CONSENT_KEY, consentFor(s));

const headers = (extra: Record<string, string> = {}) => ({ 'x-photo-owner': ownerToken(), ...extra });

export async function getPhotoStatus(): Promise<PhotoStatus | null> {
  try {
    const res = await fetch('/api/photos/status');
    const body = res.ok ? ((await res.json()) as PhotoStatus) : null;
    return body && (body.storage === 'on' || body.storage === 'off') ? body : null;
  } catch {
    return null;
  }
}

export async function uploadPhoto(photo: Blob): Promise<string | null> {
  try {
    const res = await fetch('/api/photos', {
      method: 'POST', headers: headers({ 'content-type': photo.type || 'application/octet-stream' }), body: photo, signal: AbortSignal.timeout(45_000),
    });
    const body = res.ok ? ((await res.json()) as { blobId?: unknown }) : null;
    return typeof body?.blobId === 'string' ? body.blobId : null;
  } catch {
    return null;
  }
}

export async function analysePhoto(blobId: string, dataUrl: string, records: KnownImage[]): Promise<ImageAnalysis | null> {
  try {
    const res = await fetch('/api/photos/analyse', {
      method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify({ blobId, dataUrl, records }), signal: AbortSignal.timeout(20_000),
    });
    const body = res.ok ? ((await res.json()) as { status?: string; analysis?: unknown }) : null;
    return body?.status === 'ok' ? parseImageAnalysis(body.analysis, records.map((r) => r.id)) : null;
  } catch {
    return null;
  }
}

export async function fetchPhoto(blobId: string): Promise<Blob | null> {
  const sample = demoPhotoUrl(blobId);
  try {
    if (sample) { const res = await fetch(sample); return res.ok ? await res.blob() : null; }
    const res = await fetch(`/api/photos/${encodeURIComponent(blobId)}`, { headers: headers() });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

/** True once the picture is no longer in storage. */
export async function deleteStoredPhoto(blobId: string): Promise<boolean> {
  // The demo's sample photos are part of the app, not this browser's storage: only the note is removed.
  if (demoPhotoUrl(blobId)) return true;
  try {
    const res = await fetch(`/api/photos/${encodeURIComponent(blobId)}`, { method: 'DELETE', headers: headers() });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/** Before all data is cleared: delete this browser's pictures and ask for consent afresh next time. */
export async function forgetStoredPhotos(hasRecords: boolean): Promise<void> {
  write(CONSENT_KEY, null);
  if (!hasRecords) return;
  try { await fetch('/api/photos', { method: 'DELETE', headers: headers() }); } catch { /* offline: the files stay on the server */ }
}

export interface ImagePrep {
  /** the picture to keep: the chosen file itself whenever the server accepts it */
  original(file: File, maxBytes: number): Promise<Blob>;
  /** a smaller JPEG copy for the AI (this also drops camera metadata such as location) */
  preview(file: File): Promise<string>;
}

/** Store one chosen photo, have it read if there is an AI, and remember the note. */
export async function processPhoto(
  rec: Records, file: File, status: PhotoStatus, prep: ImagePrep, opts: { medicineId?: string; p?: ProtectedItem } = {},
): Promise<{ outcome: PhotoOutcome | 'failed'; kind: ImageKind; record?: ImageRecord }> {
  const failed = { outcome: 'failed' as const, kind: 'other' as const };
  let original: Blob;
  let preview: string;
  try {
    preview = await prep.preview(file);
    original = await prep.original(file, status.maxBytes);
  } catch {
    return failed;
  }
  const blobId = await uploadPhoto(original);
  if (!blobId) return failed;
  const analysis = status.ai === 'on' ? await analysePhoto(blobId, preview, recordsForAnalysis(rec.db.get('image'))) : null;
  const { record, outcome } = addPhoto(rec, { blobId, analysis, medicineId: opts.medicineId }, opts.p);
  return { outcome, kind: record.kind, record };
}
