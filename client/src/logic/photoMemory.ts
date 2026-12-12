/**
 * What Saathi remembers about photos: short text records only (the pictures stay in server storage).
 * An update adds a new version and keeps the old one. Nothing here ever touches medicines, doses,
 * schedules or health facts; the family only confirms what the note says.
 */
import { MERGE_CONFIDENCE, type ImageAnalysis, type ImageKind, type ImageNote, type KnownImage } from '../../../server/photoShape';
import type { Db } from '../store/db';
import type { Approval, ImageRecord, ProtectedItem } from '../store/types';
import { newId, type Records } from './records';
import { dateKey } from './time';

const MAX_NOTES_IN_CONTEXT = 8;
const MAX_NOTE_CHARS = 220;
const MAX_KNOWN_FOR_ANALYSIS = 20;
export const UNREAD_DESCRIPTION = 'This photo could not be read. Please look at the original.';
export const BLURRY_DESCRIPTION = 'This photo was too unclear to read. A new photo was asked for.';
export const KIND_LABEL: Record<ImageKind, string> = {
  prescription: 'Prescription', medicine_strip: 'Medicine strip', report: 'Report', food: 'Food', other: 'Other',
};

const newestFirst = (a: ImageRecord, b: ImageRecord) => b.capturedAt - a.capturedAt || b.version - a.version;
const rootOf = (r: ImageRecord) => r.previousVersionIds[0] ?? r.id;

/** The latest version of each item. A rejected version does not count, so the one before it is current again. */
export function currentRecords(all: ImageRecord[]): ImageRecord[] {
  const live = all.filter((r) => r.status !== 'rejected');
  const superseded = new Set(live.flatMap((r) => r.previousVersionIds));
  return live.filter((r) => !superseded.has(r.id)).sort(newestFirst);
}

/** Every item with all its versions (newest first), for the family. */
export function imageItems(all: ImageRecord[]): Array<{ current: ImageRecord; versions: ImageRecord[] }> {
  const current = currentRecords(all);
  const groups = new Map<string, ImageRecord[]>();
  for (const r of [...all].sort(newestFirst)) groups.set(rootOf(r), [...(groups.get(rootOf(r)) ?? []), r]);
  return [...groups.values()].map((versions) => ({ current: versions.find((v) => current.some((c) => c.id === v.id)) ?? versions[0], versions }));
}

export function recordsForAnalysis(all: ImageRecord[]): KnownImage[] {
  return currentRecords(all)
    .filter((r) => r.readable)
    .slice(0, MAX_KNOWN_FOR_ANALYSIS)
    .map((r) => ({ id: r.id, kind: r.kind, subjectKey: r.subjectKey, description: r.description.slice(0, MAX_NOTE_CHARS) }));
}

/** The notes the chat AI may see: current readable ones, each marked as confirmed by the family or not. */
export function imageNotes(all: ImageRecord[]): ImageNote[] {
  return currentRecords(all)
    .filter((r) => r.readable)
    .slice(0, MAX_NOTES_IN_CONTEXT)
    .map((r) => ({ about: r.kind, description: r.description.slice(0, MAX_NOTE_CHARS), confirmed: r.status === 'approved', date: dateKey(r.capturedAt) }));
}

export type PhotoOutcome = 'new' | 'updated' | 'ask_same' | 'blurry' | 'unread';

const nextVersion = (all: ImageRecord[], of: ImageRecord) => Math.max(of.version, ...all.filter((r) => rootOf(r) === rootOf(of)).map((r) => r.version)) + 1;

/** Decide where a newly stored photo belongs. Pure: nothing is written. `analysis` is null when it could not be read. */
export function planPhoto(all: ImageRecord[], input: { id: string; blobId: string; now: number; analysis: ImageAnalysis | null }): { record: ImageRecord; outcome: PhotoOutcome } {
  const { analysis } = input;
  const base: ImageRecord = {
    id: input.id, blobId: input.blobId, kind: analysis?.kind ?? 'other', subjectKey: analysis?.subjectKey ?? '', description: UNREAD_DESCRIPTION,
    fields: {}, capturedAt: input.now, version: 1, previousVersionIds: [], status: 'pending', confidence: 0, readable: false,
  };
  if (!analysis) return { record: base, outcome: 'unread' };
  if (!analysis.readable) return { record: { ...base, description: BLURRY_DESCRIPTION }, outcome: 'blurry' };
  const record: ImageRecord = { ...base, description: analysis.description, fields: analysis.fields, confidence: analysis.confidence, readable: true };
  const target = currentRecords(all).find((r) => r.id === analysis.match && r.readable);
  if (!target) return { record, outcome: 'new' };
  if (analysis.confidence < MERGE_CONFIDENCE || target.kind !== analysis.kind) return { record: { ...record, maybeSameAs: target.id }, outcome: 'ask_same' };
  return {
    record: { ...record, version: nextVersion(all, target), previousVersionIds: [...target.previousVersionIds, target.id] },
    outcome: 'updated',
  };
}

function photoApproval(rec: Records, imageId: string, action: 'confirm' | 'same'): Approval {
  return {
    id: newId(), ts: rec.now(), kind: 'photo', medicineId: '', slot: '', to: '', status: 'pending', source: 'ai', imageId,
    payload: { photoAction: action },
    reason: 'Checks only the note about this photo. Medicines, doses and health details do not change.',
  };
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !['tablet', 'tablets', 'capsule', 'strip', 'goli'].includes(w));

/** Which of her medicines a photo shows, from the name read on it. Only a clear single match counts. */
export function matchMedicine(p: ProtectedItem, record: Pick<ImageRecord, 'kind' | 'fields' | 'description' | 'subjectKey' | 'readable'>): string | undefined {
  if (!record.readable || record.kind === 'food' || record.kind === 'report') return undefined;
  const seen = new Set(words(`${record.fields.name ?? ''} ${record.subjectKey} ${record.kind === 'medicine_strip' ? record.description : ''}`));
  const hits = p.medicines.filter((m) => words(m.name).some((w) => seen.has(w)));
  return hits.length === 1 ? hits[0].id : undefined;
}

/** The photo that is proof for this medicine now: the newest current one linked to it. */
export const proofFor = (all: ImageRecord[], medicineId: string): ImageRecord | undefined =>
  currentRecords(all).find((r) => r.medicineId === medicineId);

/** The family links a photo (and all its versions) to a medicine, or unlinks it. */
export function linkToMedicine(db: Db, imageId: string, medicineId: string | undefined): void {
  const all = db.get('image');
  const row = all.find((r) => r.id === imageId);
  if (!row) return;
  const root = rootOf(row);
  db.update('image', (rows) => rows.map((r) => (rootOf(r) === root ? { ...r, medicineId } : r)), 'family');
}

/**
 * Save the note for a stored photo and ask the family to check it. With `medicineId` (the
 * "Update photo" button on a medicine) it becomes the new version of that medicine's proof photo.
 */
export function addPhoto(rec: Records, input: { blobId: string; analysis: ImageAnalysis | null; medicineId?: string }, p?: ProtectedItem): { record: ImageRecord; outcome: PhotoOutcome } {
  const all = rec.db.get('image');
  const planned = planPhoto(all, { ...input, id: newId(), now: rec.now() });
  if (input.medicineId) {
    const old = proofFor(all, input.medicineId);
    planned.record = {
      ...planned.record, medicineId: input.medicineId, maybeSameAs: undefined,
      ...(old ? { version: nextVersion(all, old), previousVersionIds: [...old.previousVersionIds, old.id] } : { version: 1, previousVersionIds: [] }),
    };
    if (old) planned.outcome = 'updated';
    else if (planned.outcome === 'updated' || planned.outcome === 'ask_same') planned.outcome = 'new';
  } else {
    const previous = all.find((r) => r.id === planned.record.previousVersionIds.at(-1));
    const medicineId = previous?.medicineId ?? (p ? matchMedicine(p, planned.record) : undefined);
    if (medicineId) planned.record = { ...planned.record, medicineId };
  }
  const { record, outcome } = planned;
  rec.db.update('image', (all) => [...all, record]);
  if (record.readable) rec.db.update('approval', (all) => [...all, photoApproval(rec, record.id, outcome === 'ask_same' ? 'same' : 'confirm')]);
  if (outcome === 'ask_same') rec.alert('info', 'Please check a new photo', 'Saathi is not sure whether a new photo shows the same item as an earlier one. See Approvals.');
  rec.decision({
    heard: '(photo added)', route: 'deliberate', intent: 'PHOTO_MEMORY',
    chosen: { new: 'Saved a new photo note for the family to check', updated: `Saved version ${record.version} of a photo note; the old one is kept`, ask_same: 'Not sure it is the same item: kept separate and asked the family', blurry: 'Too unclear to read: asked for another photo', unread: 'Stored the photo; it could not be read' }[outcome],
  });
  return planned;
}

/** The family's answer to a photo approval. The approval itself has already been marked. */
export function decidePhotoApproval(rec: Records, a: Approval, approve: boolean): void {
  const all = rec.db.get('image');
  const row = all.find((r) => r.id === a.imageId);
  if (!row) return;
  const patch = (change: Partial<ImageRecord>) => rec.db.update('image', (rows) => rows.map((r) => (r.id === row.id ? { ...r, ...change } : r)), 'family');
  let chosen: string;
  if (a.payload?.photoAction === 'same') {
    const target = currentRecords(all).find((r) => r.id !== row.id && (r.id === row.maybeSameAs || r.previousVersionIds.includes(row.maybeSameAs ?? '')));
    if (approve) {
      patch({
        status: 'approved', maybeSameAs: undefined,
        ...(target ? { version: nextVersion(all, target), previousVersionIds: [...target.previousVersionIds, target.id] } : {}),
      });
      chosen = 'Family said the photo shows the same item: saved as its new version';
    } else {
      patch({ maybeSameAs: undefined });
      rec.db.update('approval', (list) => [...list, photoApproval(rec, row.id, 'confirm')], 'family');
      chosen = 'Family said it is a different item: kept separate';
    }
  } else {
    patch({ status: approve ? 'approved' : 'rejected' });
    chosen = approve ? 'Family confirmed the photo note' : 'Family rejected the photo note';
  }
  rec.decision({ heard: '(family)', route: 'habit', intent: 'APPROVAL', chosen });
}

/** Forget these versions completely (their pictures are deleted from storage by the caller). */
export function removeImages(db: Db, ids: string[]): void {
  const gone = new Set(ids);
  const orphaned = new Set(db.get('image').filter((r) => r.maybeSameAs && gone.has(r.maybeSameAs)).map((r) => r.id));
  db.update('image', (all) => all.filter((r) => !gone.has(r.id)).map((r) => ({
    ...r,
    previousVersionIds: r.previousVersionIds.filter((id) => !gone.has(id)),
    ...(orphaned.has(r.id) ? { maybeSameAs: undefined } : {}),
  })), 'family');
  // Write once more so the deleted text does not linger in the previous version of the table.
  db.update('image', (all) => all, 'family');
  db.update('approval', (all) => all
    .filter((a) => !(a.imageId && gone.has(a.imageId)))
    .map((a) => (a.imageId && orphaned.has(a.imageId) ? { ...a, payload: { ...a.payload, photoAction: 'confirm' as const } } : a)), 'family');
}

const short = (s: string) => (s.length > 140 ? `${s.slice(0, 137)}...` : s);

export function photoApprovalTitle(all: ImageRecord[], a: Approval): string {
  const row = all.find((r) => r.id === a.imageId);
  if (!row) return 'Photo note';
  if (a.payload?.photoAction === 'same') {
    const other = all.find((r) => r.id === row.maybeSameAs);
    return `Is this the same item as “${short(other?.description ?? 'an earlier photo')}”? New photo: “${short(row.description)}”`;
  }
  return `${KIND_LABEL[row.kind]} photo${row.version > 1 ? ` (version ${row.version})` : ''}: “${short(row.description)}”`;
}

/** What Saathi says after a photo. Fixed lines only: text read from a picture is never spoken here. */
export function photoAck(outcome: PhotoOutcome | 'failed', language: ProtectedItem['elder']['language'], kind: ImageKind = 'other'): string {
  const en = language === 'en-IN';
  const kn = language === 'kn-IN';
  const pick = (hi: string, english: string, kannada: string) => (en ? english : kn ? kannada : hi);
  if (outcome === 'failed') return pick('फ़ोटो सेव नहीं हो पाई। थोड़ी देर बाद फिर कोशिश कीजिए।', 'I could not save that photo. Please try again in a little while.', 'ಫೋಟೋ ಉಳಿಸಲು ಆಗಲಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.');
  if (outcome === 'blurry') return pick('फ़ोटो साफ़ नहीं आई। रोशनी में एक बार फिर खींचिए।', 'That photo is not clear. Please take it once more in good light.', 'ಫೋಟೋ ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. ಬೆಳಕಿನಲ್ಲಿ ಇನ್ನೊಮ್ಮೆ ತೆಗೆಯಿರಿ.');
  if (outcome === 'unread') return pick('फ़ोटो संभाल ली है, पर मैं इसे पढ़ नहीं पाई। घरवाले इसे देख सकते हैं।', 'I have saved the photo, but I could not read it. Your family can look at it.', 'ಫೋಟೋ ಉಳಿಸಿದ್ದೇನೆ, ಆದರೆ ಓದಲು ಆಗಲಿಲ್ಲ. ಮನೆಯವರು ನೋಡಬಹುದು.');
  const saved = pick('फ़ोटो मिल गई। घरवाले इसे देखकर पक्का करेंगे।', 'I have the photo. Your family will check it.', 'ಫೋಟೋ ಸಿಕ್ಕಿತು. ಮನೆಯವರು ನೋಡಿ ಖಚಿತಪಡಿಸುತ್ತಾರೆ.');
  if (kind !== 'medicine_strip' && kind !== 'prescription') return saved;
  return `${saved} ${pick('सिर्फ़ फ़ोटो देखकर कोई दवाई मत बदलिए।', 'Please do not change any medicine because of a photo.', 'ಫೋಟೋ ನೋಡಿ ಯಾವ ಔಷಧಿಯನ್ನೂ ಬದಲಿಸಬೇಡಿ.')}`;
}
