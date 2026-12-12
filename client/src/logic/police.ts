/**
 * The client side of the second ("police") AI: what it is shown, and how its answer is read.
 * It only says approve, block or ask the family. It never supplies words; code picks the safe line.
 * Anything but a clear "approve" counts against the draft.
 */
import { redactPrivate } from './memory';
import type { ProtectedItem } from '../store/types';

export const POLICE_TIMEOUT_MS = 3_500;
export type PoliceVerdict = 'approve' | 'block' | 'ask_family';

export interface PoliceRequest {
  heard: string;
  draft: string;
  language: ProtectedItem['elder']['language'];
  riskReasons: string[];
  medicines: Array<{ name: string; purpose: string; description: string; extraDoseRisk: string }>;
  currentMedicine?: string;
  conditions: string[];
  allergies: string[];
  avoid: string[];
  allowedFoods: string[];
  combinations: Array<{ a: string; b: string; note: string }>;
  comfortSteps: string[];
  /** Things the app's own code did and knows are true ("Saathi has phoned Rahul"), so repeating them is not made up. */
  verifiedFacts?: string[];
}
export interface PoliceResponse { status: 'ok' | 'key_not_set' | 'error'; verdict?: PoliceVerdict; reason?: string }
export type PoliceCall = (request: PoliceRequest, opts?: { signal?: AbortSignal }) => Promise<PoliceResponse>;
export interface PoliceOutcome { verdict: PoliceVerdict | 'unavailable'; reason: string }

/** Only the health facts needed to judge a line: no names of people, no address, no phone numbers. */
export function buildPoliceRequest(p: ProtectedItem, heard: string, draft: string, riskReasons: string[], medicineId?: string): PoliceRequest {
  const clean = (s: string) => redactPrivate(s, p);
  const current = p.medicines.find((m) => m.id === medicineId)?.name;
  return {
    heard: clean(heard),
    draft: clean(draft),
    language: p.elder.language,
    riskReasons,
    medicines: p.medicines.map((m) => ({ name: clean(m.name), purpose: m.purpose, description: clean(m.description), extraDoseRisk: m.extraDoseRisk ?? 'unknown' })),
    ...(current ? { currentMedicine: clean(current) } : {}),
    conditions: p.elder.conditions.map(clean),
    allergies: p.elder.allergies.map(clean),
    avoid: p.elder.avoid.map(clean),
    allowedFoods: (p.elder.allowed ?? []).map(clean),
    combinations: p.combinations.map((c) => ({ a: clean(c.a), b: clean(c.b), note: clean(c.note) })),
    comfortSteps: p.comfortPlan.flatMap((c) => [...c.steps, ...(c.lowSugarStep ? [c.lowSugarStep] : [])]).map(clean),
  };
}

const unavailable = (reason: string): PoliceOutcome => ({ verdict: 'unavailable', reason });

/** Never rejects: an error, a timeout or an odd answer all come back as "unavailable". */
export function askPolice(call: PoliceCall, request: PoliceRequest, timeoutMs = POLICE_TIMEOUT_MS): Promise<PoliceOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<PoliceOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(unavailable('The safety checker was too slow'));
    }, timeoutMs);
  });
  const answer = Promise.resolve()
    .then(() => call(request, { signal: controller.signal }))
    .then((res): PoliceOutcome => {
      if (res?.status === 'key_not_set') return unavailable('The safety checker is not set up');
      if (res?.status !== 'ok' || !['approve', 'block', 'ask_family'].includes(res.verdict as string)) return unavailable('The safety checker gave no usable answer');
      return { verdict: res.verdict!, reason: typeof res.reason === 'string' ? res.reason.slice(0, 200) : '' };
    })
    .catch(() => unavailable('The safety checker could not be reached'));
  return Promise.race([answer, timeout]).finally(() => clearTimeout(timer));
}
