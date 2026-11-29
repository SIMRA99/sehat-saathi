import { checkAvoid } from './guardrails';
import { findPhrase, normalize } from './normalize';
import { dateKey } from './time';
import type { ApprovalPayload, Belief, HealthFieldKey, MemorySource, ProtectedItem } from '../store/types';

export const NEVER_CHECK_AGAIN = 9_000_000_000_000_000;

export interface HealthMemoryItem {
  key: string;
  label: string;
  value: string;
  displayValue: string;
  photoIds: string[];
}

export interface HealthDiff {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

const cleanList = (xs?: string[]) => (xs ?? []).map((x) => x.trim()).filter(Boolean);
const sameList = (a?: string[], b?: string[]) => {
  const ca = cleanList(a);
  const cb = cleanList(b);
  return ca.length === cb.length && ca.every((v, i) => v === cb[i]);
};

export function healthMemoryItems(p: ProtectedItem): HealthMemoryItem[] {
  const allowed = cleanList(p.elder.allowed);
  const proofs = p.elder.proofPhotoIds ?? [];
  return [
    {
      key: 'health.allowed',
      label: 'Allowed foods',
      value: allowed.join(', '),
      displayValue: allowed.length ? allowed.join(', ') : 'None listed',
      photoIds: [],
    },
    {
      key: 'health.bpMachine',
      label: 'Has a BP machine',
      value: p.elder.hasBpMachine ? 'yes' : 'no',
      displayValue: p.elder.hasBpMachine ? 'Yes' : 'No',
      photoIds: [],
    },
    {
      key: 'health.proofPhotos',
      label: 'Medical proof photos',
      value: proofs.join(','),
      displayValue: proofs.length ? `${proofs.length} photo${proofs.length > 1 ? 's' : ''}` : 'None',
      photoIds: proofs,
    },
    {
      key: 'health.prescriptionPhoto',
      label: 'Prescription photo',
      value: p.prescriptionPhotoId ?? '',
      displayValue: p.prescriptionPhotoId ? 'Uploaded' : 'None',
      photoIds: p.prescriptionPhotoId ? [p.prescriptionPhotoId] : [],
    },
    ...p.medicines.map((m) => ({
      key: `health.tabletPhoto.${m.id}`,
      label: `${m.name || 'Medicine'} tablet photo`,
      value: m.photoId ?? '',
      displayValue: m.photoId ? 'Uploaded' : 'None',
      photoIds: m.photoId ? [m.photoId] : [],
    })),
  ];
}

/** Keep `health.*` beliefs aligned with approved `protected_item` values, preserving source and date when unchanged. */
export function syncHealthBeliefs(
  p: ProtectedItem,
  beliefs: Belief[],
  source: MemorySource,
  now: number,
  episodeIds: string[] = [],
): Belief[] {
  const other = beliefs.filter((b) => !b.key.startsWith('health.'));
  const existing = new Map(beliefs.filter((b) => b.key.startsWith('health.')).map((b) => [b.key, b]));
  const date = dateKey(now);
  const synced = healthMemoryItems(p).map((item): Belief => {
    const prev = existing.get(item.key);
    if (prev && prev.value === item.value && prev.source && prev.date) return prev;
    return {
      key: item.key,
      value: item.value,
      confidence: 1,
      evidence_episode_ids: episodeIds.length ? episodeIds : (prev?.evidence_episode_ids ?? []),
      next_check: NEVER_CHECK_AGAIN,
      source,
      date,
      ts: now,
    };
  });
  return [...other, ...synced];
}

/** Diff health fields between saved `protected_item` and an edited draft for inline family confirmation. */
export function diffHealthChanges(oldP: ProtectedItem, newP: ProtectedItem): HealthDiff[] {
  const diffs: HealthDiff[] = [];
  if (!sameList(oldP.elder.allowed, newP.elder.allowed)) {
    diffs.push({
      field: 'allowed',
      label: 'Foods allowed',
      oldValue: cleanList(oldP.elder.allowed).join(', ') || 'None',
      newValue: cleanList(newP.elder.allowed).join(', ') || 'None',
    });
  }
  if (Boolean(oldP.elder.hasBpMachine) !== Boolean(newP.elder.hasBpMachine)) {
    diffs.push({
      field: 'hasBpMachine',
      label: 'Has a BP machine',
      oldValue: oldP.elder.hasBpMachine ? 'Yes' : 'No',
      newValue: newP.elder.hasBpMachine ? 'Yes' : 'No',
    });
  }
  const oldProofs = oldP.elder.proofPhotoIds ?? [];
  const newProofs = newP.elder.proofPhotoIds ?? [];
  if (oldProofs.join(',') !== newProofs.join(',')) {
    diffs.push({
      field: 'proofPhotoIds',
      label: 'Medical proof photos',
      oldValue: `${oldProofs.length} photo${oldProofs.length === 1 ? '' : 's'}`,
      newValue: `${newProofs.length} photo${newProofs.length === 1 ? '' : 's'}`,
    });
  }
  if ((oldP.prescriptionPhotoId ?? '') !== (newP.prescriptionPhotoId ?? '')) {
    diffs.push({
      field: 'prescriptionPhotoId',
      label: 'Prescription photo',
      oldValue: oldP.prescriptionPhotoId ? 'Uploaded' : 'None',
      newValue: newP.prescriptionPhotoId ? 'Updated photo' : 'Removed',
    });
  }
  for (const m of newP.medicines) {
    const oldMed = oldP.medicines.find((x) => x.id === m.id);
    if ((oldMed?.photoId ?? '') !== (m.photoId ?? '')) {
      diffs.push({
        field: `tabletPhoto.${m.id}`,
        label: `${m.name || 'Medicine'} tablet photo`,
        oldValue: oldMed?.photoId ? 'Uploaded' : 'None',
        newValue: m.photoId ? 'Updated photo' : 'Removed',
      });
    }
  }
  if (!sameList(oldP.elder.conditions, newP.elder.conditions)) {
    diffs.push({
      field: 'conditions',
      label: 'Diagnosis / conditions',
      oldValue: cleanList(oldP.elder.conditions).join(', ') || 'None',
      newValue: cleanList(newP.elder.conditions).join(', ') || 'None',
    });
  }
  if (!sameList(oldP.elder.allergies, newP.elder.allergies)) {
    diffs.push({
      field: 'allergies',
      label: 'Allergies',
      oldValue: cleanList(oldP.elder.allergies).join(', ') || 'None',
      newValue: cleanList(newP.elder.allergies).join(', ') || 'None',
    });
  }
  if (!sameList(oldP.elder.avoid, newP.elder.avoid)) {
    diffs.push({
      field: 'avoid',
      label: 'Foods to avoid',
      oldValue: cleanList(oldP.elder.avoid).join(', ') || 'None',
      newValue: cleanList(newP.elder.avoid).join(', ') || 'None',
    });
  }
  return diffs;
}

const FOOD_QUESTION_BLOCKERS = [
  'goli', 'dawai', 'dawa', 'capsule', 'tablet', 'pill', 'medicine',
  'khaali pet', 'khali pet', 'empty stomach', 'before food', 'after food', 'with food',
  'ಮಾತ್ರೆ', 'ಗೋಲಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'ಔಷಧಿ', 'ಖಾಲಿ ಹೊಟ್ಟೆ', 'ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ', 'ಊಟಕ್ಕೆ ಮುಂಚೆ', 'ಊಟದ ನಂತರ',
];

/** True when asking generally "what foods can I eat?" (not about a specific food or medicine). */
export function isAskingAllowedFoods(text: string): boolean {
  const norm = normalize(text);
  if (!norm || findPhrase(norm, FOOD_QUESTION_BLOCKERS)) return false;
  const cleaned = norm
    .replace(/\b(please|batao|bataiye|batayiye|batana|ji)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(?:what (?:foods?|things?)? can i eat|which foods? can i eat|what am i allowed to eat|what foods? are allowed|allowed foods?)$/.test(cleaned)) {
    return true;
  }
  if (/^(?:main |mein |hum )?(?:khaane mein |khane mein |aaj )?(?:kya kya|kya|kaun ?sa khaana|kaunsa khaana|kaun sa khana|kaunsa khana) (?:kha|khaa) (?:sakti|sakta|sakte)(?: hoon| hain| hai)?$/.test(cleaned)) {
    return true;
  }
  if (/^(?:khaane mein |khane mein )?(?:kya|kya kya) allowed hai$/.test(cleaned)) return true;
  if (/^(?:ನಾನು |ನಾವು )?(?:ಊಟದಲ್ಲಿ |ತಿಂಡಿಯಲ್ಲಿ |ಇವತ್ತು )?(?:ಏನು|ಏನೇನು|ಏನೆಲ್ಲಾ|ಯಾವ ಆಹಾರ) (?:ತಿನ್ನಬಹುದು|ತಿನ್ನಲು ಅನುಮತಿ ಇದೆ|ಅನುಮತಿ ಇದೆ|ತಿನ್ನೋಣ)$/.test(cleaned)) return true;
  if (/^(?:ತಿನ್ನಲು )?(?:ಏನು|ಏನೇನು) ಅನುಮತಿ ಇದೆ$/.test(cleaned)) return true;
  return false;
}

export interface ProposedHealthChange {
  field: HealthFieldKey;
  fromValue: string;
  toValue: string;
  reason: string;
  payload: ApprovalPayload;
}

const MEDICINE_WORDS = ['goli', 'dawai', 'dawa', 'tablet', 'capsule', 'pill', 'medicine', 'paracetamol', 'crocin', 'aspirin', 'ibuprofen', 'insulin', 'ಮಾತ್ರೆ', 'ಗೋಲಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'ಔಷಧಿ', 'ಪ್ಯಾರಾಸಿಟಮಾಲ್', 'ಕ್ರೋಸಿನ್', 'ಆಸ್ಪಿರಿನ್', 'ಇಬುಪ್ರೋಫೆನ್', 'ಇನ್ಸುಲಿನ್'];

/** Detect when the elder states a change to BP machine ownership or allowed foods (never questions). */
export function detectElderHealthChange(text: string, p: ProtectedItem): ProposedHealthChange | null {
  const norm = normalize(text);
  if (!norm) return null;
  // Questions must never be treated as a proposed change.
  if (/\?$/.test(text.trim()) || /^(kya|can i|should i|may i|do i|ಏನು)\b/.test(norm) || /(?:ಬಹುದಾ|ಇದೆಯಾ|ಹೌದಾ)(?:\s|$)/.test(norm)) return null;

  const hasBpPositive =
    /(?:mere paas|humne|ghar par|ghar mein|ab) bp (?:ki )?machine (?:hai|aa gayi|le li|kharid li)/.test(norm) ||
    /\b(?:i have|we have|we got|bought) a? ?bp machine\b/.test(norm) ||
    /\bbp machine (?:aa gayi|hai mere paas|mil gayi)\b/.test(norm) ||
    /(?:ನನ್ನ ಹತ್ತಿರ|ನಮ್ಮ ಮನೆಯಲ್ಲಿ|ಮನೆಯಲ್ಲಿ|ಈಗ) (?:ಬಿಪಿ|bp) ಮೆಷಿನ್ (?:ಇದೆ|ಬಂದಿದೆ|ತಗೊಂಡಿದ್ದೇವೆ|ಖರೀದಿಸಿದ್ದೇವೆ)/.test(norm);
  const hasBpNegative =
    /(?:mere paas|ab) bp (?:ki )?machine (?:nahi hai|kharab ho gayi|chali gayi)/.test(norm) ||
    /\b(?:i dont have|no longer have|dont have a|no) bp machine\b/.test(norm) ||
    /(?:ನನ್ನ ಹತ್ತಿರ|ಈಗ) (?:ಬಿಪಿ|bp) ಮೆಷಿನ್ (?:ಇಲ್ಲ|ಹಾಳಾಗಿದೆ|ಕೆಟ್ಟುಹೋಗಿದೆ)/.test(norm);

  if (hasBpPositive || hasBpNegative) {
    const nextVal = hasBpPositive && !hasBpNegative;
    const prevVal = Boolean(p.elder.hasBpMachine);
    if (nextVal === prevVal) return null;
    return {
      field: 'hasBpMachine',
      fromValue: prevVal ? 'Yes' : 'No',
      toValue: nextVal ? 'Yes' : 'No',
      reason: `${p.elder.addressAs} said: "${text.trim()}"`,
      payload: { hasBpMachine: nextVal },
    };
  }

  // Allowed foods statement: "doctor ne kaha khichdi kha sakti hoon", "I am allowed to eat khichdi", etc.
  if (findPhrase(norm, MEDICINE_WORDS)) return null;
  const addMatch =
    /(?:doctor ne (?:kaha|bola|bataya)(?: hai)?(?: ki)? (?:main |mein )?|ab (?:main |mein )|mujhe )(.+?) (?:bhi )?(?:kha|khaa) (?:sakti|sakta|sakte)(?: hoon| hain| hai)?$/.exec(norm) ||
    /(?:i am allowed to eat|doctor allowed|i can eat) (.+?)(?: now)?$/.exec(norm) ||
    /^add (.+?) to allowed foods?$/.exec(norm) ||
    /(?:ಡಾಕ್ಟರ್|ವೈದ್ಯರು) (?:ಹೇಳಿದ್ದಾರೆ|ತಿಳಿಸಿದ್ದಾರೆ) (.+?) (?:ಕೂಡ )?ತಿನ್ನಬಹುದು$/.exec(norm);
  if (addMatch) {
    const rawItem = addMatch[1]
      .replace(/^(?:ab|bhi|ki|only|sirf|some|thoda|thodi|ಸ್ವಲ್ಪ)\s+/g, '')
      .replace(/\s+(?:bhi|now|also|ab|ಕೂಡ)$/g, '')
      .trim();
    if (!rawItem || rawItem.length > 40 || /\b(kya|nahi|mat|not|no)\b/.test(rawItem) || /(?:^|\s)(?:ಇಲ್ಲ|ಬೇಡ|ಏನು)(?:\s|$)/.test(rawItem)) return null;
    const current = cleanList(p.elder.allowed);
    if (current.some((x) => normalize(x) === normalize(rawItem))) return null;
    // Never propose adding something that is on allergies or avoid list (including synonyms).
    if ([...p.elder.allergies, ...p.elder.avoid].some((x) => normalize(x) === normalize(rawItem)) || !checkAvoid(rawItem, p.elder).passed) return null;
    const next = [...current, rawItem];
    return {
      field: 'allowed',
      fromValue: current.join(', ') || 'None',
      toValue: next.join(', '),
      reason: `${p.elder.addressAs} said: "${text.trim()}"`,
      payload: { allowed: next },
    };
  }

  return null;
}

const BP_QUESTION_WORDS = ['kya', 'normal', 'theek', 'high', 'low', 'zyada', 'kam', 'behtar', 'sahi', 'should', 'ok', 'okay', 'good', 'bad', 'ಏನು', 'ನಾರ್ಮಲ್', 'ಸರಿ', 'ಹೈ', 'ಲೋ', 'ಜಾಸ್ತಿ', 'ಹೆಚ್ಚು', 'ಕಡಿಮೆ', 'ಇದೆಯಾ'];

/** Detect a plain BP reading report (e.g. "mera BP 120/80 hai") without any medical question. */
export function detectBpReading(text: string): string | null {
  const norm = normalize(text);
  if (!norm || /\?$/.test(text.trim())) return null;
  if (!/\bbp\b|\bblood pressure\b|ಬಿಪಿ|ರಕ್ತದೊತ್ತಡ/.test(norm)) return null;
  if (findPhrase(norm, BP_QUESTION_WORDS)) return null;
  const slash = /\b(\d{2,3})\s*\/\s*(\d{2,3})\b/.exec(text);
  if (slash) return `${slash[1]}/${slash[2]}`;
  const spaced = /\b(\d{2,3})\s+(?:by|aur|over)?\s*(\d{2,3})\b/.exec(norm);
  if (spaced) return `${spaced[1]}/${spaced[2]}`;
  return null;
}
