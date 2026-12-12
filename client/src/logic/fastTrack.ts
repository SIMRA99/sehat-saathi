/**
 * Fast-track registration, the app side: turns what Saathi heard on the phone into a registration
 * draft. Nothing here activates Saathi; the family checks the draft and signs the terms first.
 */
import type { Anchor, Medicine, ProtectedItem } from '../store/types';

/** As the server sends it (server/fastTrack.ts FtProfile). */
export interface FastTrackProfile {
  caller: { name: string; relation: string };
  elder: {
    name: string; addressAs: string; age: number | null; language: 'hi-IN' | 'en-IN' | 'kn-IN';
    gender: 'female' | 'male' | null; address: string; conditions: string[]; allergies: string[];
  };
  medicines: Array<{ name: string; description: string; purpose: string; times: Array<{ time: string; anchor: string }> }>;
}

export type FastTrackStatus = 'calling' | 'in_call' | 'extracting' | 'ready' | 'failed';

const ANCHORS: Anchor[] = ['wake', 'bath', 'breakfast', 'prayer', 'lunch', 'dinner', 'sleep'];

/** An Indian mobile number as +91XXXXXXXXXX, or nothing. Same rule as the server. */
export function indianMobile(raw: string): string | undefined {
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(raw.replace(/[\s()-]/g, ''));
  return m ? `+91${m[1]}` : undefined;
}

/** "for BP" / "blood pressure" -> the app's medicine groups. */
export function purposeOf(raw: string): string {
  const s = raw.toLowerCase();
  if (/\b(bp|blood pressure|pressure|hypertension)\b|बीपी|ब्लड प्रेशर/.test(s)) return 'bp';
  if (/\b(sugar|diabet\w*|glucose)\b|शुगर|डायबिटीज़?/.test(s)) return 'sugar';
  if (/\b(heart|cardiac|blood thinner)\b|दिल/.test(s)) return 'heart';
  return 'other';
}

/** "Amma", "Papa"... when they did not say: from the relation or gender. */
function addressAsFor(p: FastTrackProfile): string {
  if (p.elder.addressAs) return p.elder.addressAs;
  const rel = p.caller.relation.toLowerCase();
  if (p.elder.gender === 'male' || /father|papa|grandfather|husband/.test(rel)) return 'Papa';
  return 'Amma';
}

/** The relation as the family person sees it: the caller's relation to the elder. */
const relationOf = (raw: string) => {
  const r = raw.trim().toLowerCase();
  return !r || r === 'self' ? 'family' : r;
};

/** The draft to check: fields that were not heard stay empty and are marked in the form. */
export function profileToDraft(base: ProtectedItem, p: FastTrackProfile, phone: string, now = Date.now()): ProtectedItem {
  const d = structuredClone(base);
  d.elder = {
    ...d.elder,
    name: p.elder.name || d.elder.name,
    addressAs: addressAsFor(p),
    age: p.elder.age ?? d.elder.age,
    language: p.elder.language,
    gender: p.elder.gender ?? d.elder.gender,
    address: p.elder.address || d.elder.address,
    conditions: p.elder.conditions.length ? p.elder.conditions : d.elder.conditions,
    allergies: p.elder.allergies.length ? p.elder.allergies : d.elder.allergies,
  };
  const medicines: Medicine[] = p.medicines.map((m, i) => ({
    id: `med-ft${now.toString(36)}-${i}`,
    name: m.name, purpose: purposeOf(`${m.purpose} ${m.name}`), description: m.description, unit: /capsule|कैप्सूल/i.test(m.description) ? 'capsule' : 'goli',
    quantity: 1, flexMin: 30, storage: '', extraDoseRisk: 'unknown',
    schedule: m.times.map((t) => ({ time: t.time, anchor: (ANCHORS.includes(t.anchor as Anchor) ? t.anchor : 'breakfast') as Anchor })),
  }));
  if (medicines.length) d.medicines = medicines;
  // The person who took the call is the trusted person; their number is the one Saathi rang.
  d.contacts = { ...d.contacts, family: { name: p.caller.name || d.contacts.family.name, relation: relationOf(p.caller.relation), phone } };
  // Terms are never carried over: they must be signed on this screen.
  d.declaration = { accurate: false, doctorReviewed: false, terms: false };
  d.declarationAccepted = false;
  d.activated = false;
  delete d.signature;
  return d;
}

/** A typed signature counts when it is a real name: two letters at least, not just spaces. */
export const signatureOk = (name: string) => name.replace(/[^\p{L}]/gu, '').length >= 2;
