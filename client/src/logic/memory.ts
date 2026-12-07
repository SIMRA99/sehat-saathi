/**
 * Unified, privacy-safe memory context assembly for every AI call (turns and proactive lines).
 *
 * Budget policy (`MEMORY_CONTEXT_BUDGET_CHARS = 12_000`):
 * - Pinned items are ALWAYS included and NEVER trimmed:
 *   medicines (her names, descriptions, times), conditions, allergies, avoid list,
 *   combinations, allowed foods, comfort plan, routine & name beliefs, family member name & relation.
 * - Today's record (doses, open promises, symptoms/comfort, open questions) is kept intact;
 *   only completed promises or older today notes are trimmed if strictly necessary.
 * - Trimmable history is dropped lowest-salience / oldest first:
 *   1) oldest conversation turns (down to 2)
 *   2) oldest daily summaries
 *   3) oldest photo notes
 *   4) lowest-salience (then oldest) episodes
 *   5) remaining turns if still over budget
 * - NEVER includes the elder's address, any phone number, or guardian details.
 */
import type { ImageNote } from '../../../server/photoShape';
import { symptomLabel } from './escalation';
import { imageNotes } from './photoMemory';
import { addDays, clockText, dateKey, MINUTE } from './time';
import { buildTodayContext, type TodayContext } from './today';
import type {
  AlertLevel,
  Belief,
  Consult,
  Dose,
  Episode,
  ImageRecord,
  ProtectedItem,
  Summary,
  Task,
  TranscriptLine,
} from '../store/types';

export const MEMORY_CONTEXT_BUDGET_CHARS = 12_000;
const MAX_EPISODES_IN_CONTEXT = 15;
const MAX_SUMMARIES_IN_CONTEXT = 5;
const MAX_TURNS_IN_CONTEXT = 10;

export interface MemoryMedicine {
  id: string;
  name: string;
  herName?: string;
  purpose: string;
  description: string;
  times: Array<{ time: string; anchor: string }>;
  unit?: string;
  flexMin?: number;
  storage?: string;
}

export interface MemoryEpisodeItem {
  date: string;
  time: string;
  type: string;
  text: string;
  salience: number;
}

export interface MemoryContext {
  elderName: string;
  language: 'hi-IN' | 'en-IN' | 'kn-IN';
  familyName: string;
  familyRelation: string;
  alertLevel: AlertLevel;
  learningDay: number;
  conditions: string[];
  allergies: string[];
  avoid: string[];
  allowedFoods: string[];
  hasGlucometer: boolean;
  hasBpMachine: boolean;
  canTakePhotos: boolean;
  medicines: MemoryMedicine[];
  combinations: Array<{ a: string; b: string; note: string }>;
  comfortPlan: Array<{ symptom: string; steps: string[]; lowSugarStep?: string; lowSugarBelow?: number }>;
  routine: Record<string, string>;
  medicineNames: Record<string, string>;
  today?: TodayContext;
  importantEpisodes: MemoryEpisodeItem[];
  dailySummaries: Array<{ date: string; text: string }>;
  turns: Array<{ who: 'amma' | 'saathi'; text: string }>;
  /** descriptions of photographed items, newest first; omitted when there are none */
  imageNotes?: ImageNote[];
}

export interface MemoryContextInput {
  p: ProtectedItem;
  beliefs: Belief[];
  doses: Dose[];
  tasks: Task[];
  episodes: Episode[];
  consults: Consult[];
  summaries: Summary[];
  transcripts: TranscriptLine[];
  images?: ImageRecord[];
  now: number;
  alertLevel?: AlertLevel;
  learningDay?: number;
  todayOverride?: TodayContext;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Strip address, guardian name, and phone numbers from any free-text field sent to the AI. */
export function redactPrivate(text: string, p: ProtectedItem): string {
  let out = text;
  const secrets = [
    p.elder.address,
    p.contacts.family.phone,
    p.contacts.guardian.phone,
    p.contacts.emergency.phone,
    p.contacts.guardian.name,
  ]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s && s.length >= 3));
  for (const secret of secrets) {
    out = out.replace(new RegExp(escapeRegExp(secret), 'gi'), '[redacted]');
  }
  // Redact phone-like digit sequences (>= 7 digits) while leaving BP/sugar/time numbers untouched.
  out = out.replace(/(?:\+?\d[\d\s-]{5,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 7 ? '[redacted]' : m));
  return out;
}

/** Build the complete, privacy-safe, budget-bounded memory context sent on every AI call. */
export function assembleMemoryContext(input: MemoryContextInput, budgetChars = MEMORY_CONTEXT_BUDGET_CHARS): MemoryContext {
  const { p, beliefs, doses, tasks, episodes, consults, summaries, transcripts, now } = input;
  const learned = (key: string) => beliefs.find((b) => b.key === key)?.value;

  const todayRaw = input.todayOverride ?? buildTodayContext(p, { doses, tasks, episodes, consults }, now);
  const today: TodayContext = {
    date: todayRaw.date,
    time: todayRaw.time,
    doses: todayRaw.doses.map((d) => ({ ...d, ...(d.note ? { note: redactPrivate(d.note, p) } : {}) })),
    promises: todayRaw.promises.map((pr) => ({ ...pr, ...(pr.said ? { said: redactPrivate(pr.said, p) } : {}) })),
    symptomsAndComfort: todayRaw.symptomsAndComfort.map((s) => ({ time: s.time, summary: redactPrivate(s.summary, p) })),
    openQuestions: todayRaw.openQuestions.map((q) => ({
      time: q.time,
      kind: q.kind,
      summary: redactPrivate(q.summary, p),
      heard: redactPrivate(q.heard, p),
    })),
  };

  // Rank episodes by salience descending, then recency descending.
  const importantEpisodes: MemoryEpisodeItem[] = [...episodes]
    .filter((e) => e.text.trim().length > 0 || e.salience >= 0.5)
    .sort((a, b) => (b.salience - a.salience) || (b.ts - a.ts))
    .slice(0, MAX_EPISODES_IN_CONTEXT)
    .map((e) => ({
      date: dateKey(e.ts),
      time: clockText(e.ts),
      type: e.type,
      text: redactPrivate(e.text || `${e.type} ${e.data?.value ?? ''}`.trim(), p),
      salience: Number(e.salience.toFixed(2)),
    }));

  const dailySummaries = summaries
    .slice(-MAX_SUMMARIES_IN_CONTEXT)
    .map((s) => ({ date: s.date, text: redactPrivate(s.text, p) }));

  const turns = transcripts
    .slice(-MAX_TURNS_IN_CONTEXT)
    .map((t) => ({ who: t.who, text: redactPrivate(t.text, p) }));

  const ctx: MemoryContext = {
    elderName: p.elder.addressAs || p.elder.name || 'Amma',
    language: p.elder.language,
    familyName: p.contacts.family.name || 'family',
    familyRelation: p.contacts.family.relation || 'family',
    alertLevel: input.alertLevel ?? 'calm',
    learningDay: input.learningDay ?? 1,
    conditions: [...p.elder.conditions],
    allergies: [...p.elder.allergies],
    avoid: [...p.elder.avoid],
    allowedFoods: [...(p.elder.allowed ?? [])],
    hasGlucometer: p.elder.hasGlucometer,
    hasBpMachine: Boolean(p.elder.hasBpMachine),
    canTakePhotos: p.elder.canTakePhotos,
    medicines: p.medicines.map((m) => {
      const herName = learned(`name.${m.id}`);
      return {
        id: m.id,
        name: m.name,
        ...(herName ? { herName } : {}),
        purpose: m.purpose,
        description: herName ?? m.description,
        times: m.schedule.map((s) => ({ time: s.time, anchor: s.anchor })),
        unit: m.unit,
        flexMin: m.flexMin,
        ...(m.storage ? { storage: redactPrivate(m.storage, p) } : {}),
      };
    }),
    combinations: p.combinations.map((c) => ({ a: c.a, b: c.b, note: redactPrivate(c.note, p) })),
    comfortPlan: p.comfortPlan.map((c) => ({
      symptom: c.symptom,
      steps: [...c.steps],
      ...(c.lowSugarStep ? { lowSugarStep: c.lowSugarStep, lowSugarBelow: c.lowSugarBelow } : {}),
    })),
    routine: Object.fromEntries(beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => [b.key.slice(8), b.value])),
    medicineNames: Object.fromEntries(beliefs.filter((b) => b.key.startsWith('name.')).map((b) => [b.key.slice(5), b.value])),
    today,
    importantEpisodes,
    dailySummaries,
    turns,
  };

  const notes = imageNotes(input.images ?? []).map((n) => ({ ...n, description: redactPrivate(n.description, p) }));
  if (notes.length) ctx.imageNotes = notes;

  // Enforce documented budget by trimming only lowest-salience / oldest history; pinned items are never touched.
  const size = () => JSON.stringify(ctx).length;
  while (ctx.turns.length > 2 && size() > budgetChars) ctx.turns.shift();
  while (ctx.dailySummaries.length > 0 && size() > budgetChars) ctx.dailySummaries.shift();
  while (ctx.imageNotes && ctx.imageNotes.length > 0 && size() > budgetChars) ctx.imageNotes.pop();
  while (ctx.importantEpisodes.length > 0 && size() > budgetChars) ctx.importantEpisodes.pop();
  while (ctx.turns.length > 0 && size() > budgetChars) ctx.turns.shift();
  while (ctx.today && ctx.today.symptomsAndComfort.length > 0 && size() > budgetChars) {
    ctx.today.symptomsAndComfort.shift();
  }
  while (ctx.today && ctx.today.promises.some((pr) => !pr.pending) && size() > budgetChars) {
    const idx = ctx.today.promises.findIndex((pr) => !pr.pending);
    if (idx >= 0) ctx.today.promises.splice(idx, 1);
  }

  return ctx;
}

export interface HistoryPatternSummary {
  days: number;
  dosePatterns: Array<{
    medicineId: string;
    medicine: string;
    slot: string;
    taken: number;
    missed: number;
    unsure: number;
    avgDelayMinutes: number | null;
  }>;
  symptomPatterns: Array<{ symptom: string; count: number; recentDates: string[] }>;
  importantEpisodes: MemoryEpisodeItem[];
  recentSummaries: Array<{ date: string; text: string }>;
}

/** Summarize multi-day adherence and symptom patterns for the agent's read_history_patterns tool. */
export function summarizeHistoryPatterns(
  p: ProtectedItem,
  doses: Dose[],
  episodes: Episode[],
  summaries: Summary[],
  now: number,
  days = 14,
): HistoryPatternSummary {
  const clampedDays = Math.max(1, Math.min(60, Math.trunc(days)));
  const fromDate = addDays(dateKey(now), -(clampedDays - 1));
  const fromTs = now - clampedDays * 24 * 60 * MINUTE;

  const doseMap = new Map<string, {
    medicineId: string;
    medicine: string;
    slot: string;
    taken: number;
    missed: number;
    unsure: number;
    delaySum: number;
    delayCount: number;
  }>();
  for (const d of doses) {
    if (d.date < fromDate) continue;
    const med = p.medicines.find((m) => m.id === d.medicineId);
    const key = `${d.medicineId}:${d.slot}`;
    const entry = doseMap.get(key) ?? {
      medicineId: d.medicineId,
      medicine: med?.name ?? d.medicineId,
      slot: d.slot,
      taken: 0,
      missed: 0,
      unsure: 0,
      delaySum: 0,
      delayCount: 0,
    };
    if (d.status === 'taken') {
      entry.taken++;
      if (d.confirmedAt) {
        entry.delaySum += Math.round((d.confirmedAt - d.scheduled) / MINUTE);
        entry.delayCount++;
      }
    } else if (d.status === 'missed') {
      entry.missed++;
    } else if (d.status === 'unsure') {
      entry.unsure++;
    }
    doseMap.set(key, entry);
  }

  const symptomMap = new Map<string, { symptom: string; count: number; recentDates: string[] }>();
  for (const e of episodes) {
    if (e.ts < fromTs || e.type !== 'distress') continue;
    const raw = e.data?.value ?? /^Reported (.+?):/.exec(e.text)?.[1] ?? 'unwell';
    const label = symptomLabel(raw);
    const cur = symptomMap.get(label) ?? { symptom: label, count: 0, recentDates: [] };
    cur.count++;
    cur.recentDates.push(`${dateKey(e.ts)} ${clockText(e.ts)}`);
    symptomMap.set(label, cur);
  }

  const importantEpisodes = [...episodes]
    .filter((e) => e.ts >= fromTs && (e.text.trim().length > 0 || e.salience >= 0.5))
    .sort((a, b) => (b.salience - a.salience) || (b.ts - a.ts))
    .slice(0, 10)
    .map((e) => ({
      date: dateKey(e.ts),
      time: clockText(e.ts),
      type: e.type,
      text: redactPrivate(e.text, p),
      salience: Number(e.salience.toFixed(2)),
    }));

  return {
    days: clampedDays,
    dosePatterns: [...doseMap.values()].map((x) => ({
      medicineId: x.medicineId,
      medicine: x.medicine,
      slot: x.slot,
      taken: x.taken,
      missed: x.missed,
      unsure: x.unsure,
      avgDelayMinutes: x.delayCount ? Math.round(x.delaySum / x.delayCount) : null,
    })),
    symptomPatterns: [...symptomMap.values()].map((s) => ({ ...s, recentDates: s.recentDates.slice(-5) })),
    importantEpisodes,
    recentSummaries: summaries.slice(-5).map((s) => ({ date: s.date, text: redactPrivate(s.text, p) })),
  };
}
