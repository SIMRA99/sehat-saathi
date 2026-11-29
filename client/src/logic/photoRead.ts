import type { MedicineSuggestion, PhotoExtraction, PhotoKind } from '../../../server/llm';

export type { PhotoExtraction, PhotoKind };

export interface PhotoReadResponse {
  status: 'ok' | 'key_not_set' | 'error';
  extracted?: PhotoExtraction;
}

const PHOTO_KEYS = new Set(['allowedFoods', 'avoidFoods', 'conditions', 'allergies', 'hasBpMachine', 'medicineSuggestions', 'notes', 'kind']);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Validate the JSON returned by /api/read-photo before using any field. */
export function parseClientPhotoResponse(raw: unknown, kind: PhotoKind): PhotoReadResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { status: 'error' };
  const r = raw as Record<string, unknown>;
  if (r.status === 'key_not_set') return { status: 'key_not_set' };
  if (r.status !== 'ok' || !r.extracted || typeof r.extracted !== 'object' || Array.isArray(r.extracted)) {
    return { status: 'error' };
  }
  const ex = r.extracted as Record<string, unknown>;
  if (Object.keys(ex).some((k) => !PHOTO_KEYS.has(k))) return { status: 'error' };
  if (!isStrArr(ex.allowedFoods) || !isStrArr(ex.avoidFoods) || !isStrArr(ex.conditions) || !isStrArr(ex.allergies)) {
    return { status: 'error' };
  }
  if (ex.hasBpMachine !== null && typeof ex.hasBpMachine !== 'boolean') return { status: 'error' };
  if (typeof ex.notes !== 'string') return { status: 'error' };
  if (!Array.isArray(ex.medicineSuggestions)) return { status: 'error' };
  const medicineSuggestions: MedicineSuggestion[] = [];
  for (const m of ex.medicineSuggestions) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return { status: 'error' };
    const mr = m as Record<string, unknown>;
    if (typeof mr.name !== 'string' || typeof mr.description !== 'string' || typeof mr.scheduleNote !== 'string') {
      return { status: 'error' };
    }
    medicineSuggestions.push({ name: mr.name, description: mr.description, scheduleNote: mr.scheduleNote });
  }
  return {
    status: 'ok',
    extracted: {
      kind,
      allowedFoods: ex.allowedFoods,
      avoidFoods: ex.avoidFoods,
      conditions: ex.conditions,
      allergies: ex.allergies,
      hasBpMachine: ex.hasBpMachine,
      medicineSuggestions,
      notes: ex.notes,
    },
  };
}

export async function readPhotoWithAi(kind: PhotoKind, dataUrl: string): Promise<PhotoReadResponse> {
  try {
    const res = await fetch('/api/read-photo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, dataUrl }),
      signal: AbortSignal.timeout(16_000),
    });
    if (!res.ok) return { status: 'error' };
    return parseClientPhotoResponse(await res.json(), kind);
  } catch {
    return { status: 'error' };
  }
}
