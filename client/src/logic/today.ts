/** Today's factual record: powers both nurse-like AI context and the family dashboard's live observations. */
import { symptomLabel } from './escalation';
import { ANCHOR_LABEL } from './routine';
import { atTime, clockText, dateKey, partOfDay } from './time';
import type { Anchor, Consult, Dose, Episode, ProtectedItem, Task } from '../store/types';

export interface TodayContext {
  date: string;
  time: string;
  doses: Array<{ doseId?: string; medicine: string; slot: string; status: string; confirmedAt?: string; note?: string }>;
  promises: Array<{
    medicine: string;
    kind: 'callback' | 'follow_up';
    promisedAt: string;
    dueAt: string;
    minutes?: number;
    said?: string;
    pending: boolean;
  }>;
  symptomsAndComfort: Array<{ time: string; summary: string }>;
  openQuestions: Array<{ time: string; kind: string; summary: string; heard: string }>;
}

export interface TodayObservation {
  id: string;
  ts: number;
  time: string;
  kind: 'dose' | 'promise' | 'symptom' | 'comfort' | 'question' | 'mood' | 'routine' | 'note';
  summary: string;
  said?: string;
}

export interface TodaySnapshot {
  doses: Dose[];
  tasks: Task[];
  episodes: Episode[];
  consults: Consult[];
}

const PART_EN: Record<string, string> = {
  subah: 'morning',
  dopahar: 'afternoon',
  shaam: 'evening',
  raat: 'night',
};

const medNameOf = (p: ProtectedItem, id?: string) =>
  (id ? p.medicines.find((m) => m.id === id)?.name : undefined) ?? id ?? 'medicine';

function formatSlot(today: string, slot: string): string {
  const part = PART_EN[partOfDay(slot)] ?? '';
  return `${part ? `${part} ` : ''}${clockText(atTime(today, slot))}`;
}

function quoteSuffix(who: string, said?: string): string {
  return said ? ` — ${who} said: "${said}"` : '';
}

/** Compact, privacy-safe summary of today for the AI agent (never includes address, phones, or medical history). */
export function buildTodayContext(p: ProtectedItem, snap: TodaySnapshot, now: number): TodayContext {
  const today = dateKey(now);
  const doses = snap.doses
    .filter((d) => d.date === today)
    .sort((a, b) => a.scheduled - b.scheduled)
    .map((d) => ({
      doseId: d.id,
      medicine: medNameOf(p, d.medicineId),
      slot: d.slot,
      status: d.status,
      ...(d.confirmedAt ? { confirmedAt: clockText(d.confirmedAt) } : {}),
      ...(d.note ? { note: d.note } : {}),
    }));

  const taskPromises = snap.tasks
    .filter((t) => (t.kind === 'callback' || t.kind === 'follow_up') && dateKey(t.promisedAt ?? t.due) === today)
    .map((t) => {
      const dose = snap.doses.find((d) => d.id === t.doseId);
      return {
        medicine: medNameOf(p, dose?.medicineId),
        kind: t.kind as 'callback' | 'follow_up',
        promisedAt: clockText(t.promisedAt ?? t.due),
        dueAt: clockText(t.due),
        ...(t.promisedMin !== undefined ? { minutes: t.promisedMin } : {}),
        ...(t.said ? { said: t.said } : {}),
        pending: !t.done,
      };
    });

  const symptomsAndComfort = snap.episodes
    .filter((e) => dateKey(e.ts) === today && ['distress', 'comfort_step', 'better', 'forgot', 'note'].includes(e.type))
    .filter((e) => e.type !== 'note' || !e.data?.key?.startsWith('promise.'))
    .slice(-10)
    .map((e) => ({
      time: clockText(e.ts),
      summary: e.data?.said && e.type === 'note' ? `${e.text} ("${e.data.said}")` : e.text,
    }));

  const openQuestions = snap.consults
    .filter((c) => c.status === 'open')
    .slice(-6)
    .map((c) => ({
      time: clockText(c.ts),
      kind: c.kind,
      summary: c.summary,
      heard: c.heard,
    }));

  return {
    date: today,
    time: clockText(now),
    doses,
    promises: taskPromises.slice(-8),
    symptomsAndComfort,
    openQuestions,
  };
}

/** Plain-English live observations for the family dashboard, quoting her words with zero health interpretation. */
export function todayObservations(p: ProtectedItem, snap: TodaySnapshot, now: number): TodayObservation[] {
  const today = dateKey(now);
  const who = p.elder.addressAs || p.elder.name || 'She';
  const out: TodayObservation[] = [];

  for (const d of snap.doses.filter((x) => x.date === today && x.status !== 'pending')) {
    const med = medNameOf(p, d.medicineId);
    const when = formatSlot(today, d.slot);
    const ts = d.confirmedAt ?? d.scheduled;
    const said = d.transcript || undefined;
    let summary = '';
    if (d.status === 'taken') summary = `Took ${med} (${when})${quoteSuffix(who, said)}`;
    else if (d.status === 'missed') summary = `Missed ${med} (${when})${d.note ? ` — ${d.note}` : ''}${quoteSuffix(who, said)}`;
    else if (d.status === 'unsure') summary = `Not sure whether she took ${med} (${when})${quoteSuffix(who, said)}`;
    else summary = `Could not confirm ${med} (${when})${quoteSuffix(who, said)}`;
    out.push({ id: `dose:${d.id}`, ts, time: clockText(ts), kind: 'dose', summary, said });
  }

  const seenPromiseKeys = new Set<string>();
  for (const e of snap.episodes.filter((x) => dateKey(x.ts) === today)) {
    if (e.type === 'dose_taken' || e.type === 'dose_missed' || e.type === 'dose_unsure' || e.type === 'dose_unclear' || e.type === 'consult' || e.type === 'alert') {
      continue;
    }
    const said = e.data?.said;
    if (e.type === 'forgot') {
      const med = e.data?.medicineId ? medNameOf(p, e.data.medicineId) : undefined;
      const summary = med
        ? `Said she forgot ${med}${quoteSuffix(who, said)}`
        : `${e.text}${quoteSuffix(who, said)}`;
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'dose', summary, said });
      continue;
    }
    if (e.type === 'distress') {
      const parsed = /^Reported (.+?): "(.*)"$/.exec(e.text);
      const symptom = e.data?.value ? symptomLabel(e.data.value) : parsed?.[1];
      const quoted = said ?? parsed?.[2];
      const summary = symptom
        ? `Reported ${symptom}${quoteSuffix(who, quoted)}`
        : `${e.text}${quoteSuffix(who, quoted)}`;
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'symptom', summary, said: quoted });
      continue;
    }
    if (e.type === 'comfort_step') {
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'comfort', summary: `Comfort steps shared: "${e.text}"` });
      continue;
    }
    if (e.type === 'better') {
      const symptom = e.data?.value ? ` after ${symptomLabel(e.data.value)}` : '';
      const summary = `${e.data?.value ? `Felt better${symptom}` : e.text}${quoteSuffix(who, said)}`;
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'mood', summary, said });
      continue;
    }
    if (e.type === 'routine') {
      const anchor = e.data?.key?.replace('routine.', '') as Anchor | undefined;
      const label = anchor ? (ANCHOR_LABEL[anchor] ?? anchor) : 'routine';
      const val = e.data?.value ?? '';
      const summary = `Mentioned ${label} at ${val}${quoteSuffix(who, said)}`;
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'routine', summary, said });
      continue;
    }
    if (e.type === 'med_name') {
      const med = e.data?.key ? medNameOf(p, e.data.key.slice(5)) : 'medicine';
      const summary = `Calls ${med} "${e.data?.value ?? ''}"${quoteSuffix(who, said)}`;
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'routine', summary, said });
      continue;
    }
    if (e.type === 'stock') {
      out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'note', summary: `${e.text}${quoteSuffix(who, said)}`, said });
      continue;
    }
    if (e.type === 'note') {
      const key = e.data?.key;
      if (key === 'promise.callback' || key === 'promise.follow_up') {
        const med = medNameOf(p, e.data?.medicineId);
        const mins = e.data?.minutes ?? (e.data?.value ? Number(e.data.value) : undefined);
        if (e.data?.doseId) seenPromiseKeys.add(`${key === 'promise.callback' ? 'callback' : 'follow_up'}:${e.data.doseId}`);
        const summary = key === 'promise.callback'
          ? `Promised to take ${med} in ${mins ?? 30} min${quoteSuffix(who, said)}`
          : `Will take ${med} now (check-in in ${mins ?? 10} min)${quoteSuffix(who, said)}`;
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'promise', summary, said });
      } else if (key === 'mood.fine') {
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'mood', summary: `${who} said she is fine${quoteSuffix(who, said)}`, said });
      } else if (key === 'mood.worse') {
        const symptom = e.data?.value ? symptomLabel(e.data.value) : 'unwell';
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'symptom', summary: `Still feeling ${symptom}${quoteSuffix(who, said)}`, said });
      } else if (key === 'reading.bp') {
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'note', summary: `Recorded BP reading ${e.data?.value ?? ''} (no interpretation)${quoteSuffix(who, said)}`, said });
      } else if (key === 'reading.sugar') {
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'note', summary: `Recorded sugar reading ${e.data?.value ?? ''}${quoteSuffix(who, said)}`, said });
      } else if (key === 'chat_observation') {
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'mood', summary: `${who} spoke with Saathi: "${said ?? e.text}"`, said: said ?? e.text });
      } else {
        out.push({ id: `ep:${e.id}`, ts: e.ts, time: clockText(e.ts), kind: 'note', summary: `${e.text}${quoteSuffix(who, said)}`, said });
      }
    }
  }

  // Fallback for any promise tasks from today that did not have a promise episode recorded.
  for (const t of snap.tasks) {
    if (t.kind !== 'callback' && t.kind !== 'follow_up') continue;
    const ts = t.promisedAt ?? t.due;
    if (dateKey(ts) !== today) continue;
    if (t.doseId && seenPromiseKeys.has(`${t.kind}:${t.doseId}`)) continue;
    const dose = snap.doses.find((d) => d.id === t.doseId);
    const med = medNameOf(p, dose?.medicineId);
    const summary = t.kind === 'callback'
      ? `Promised to take ${med} in ${t.promisedMin ?? 30} min${quoteSuffix(who, t.said)}`
      : `Will take ${med} now (check-in in ${t.promisedMin ?? 10} min)${quoteSuffix(who, t.said)}`;
    out.push({ id: `task:${t.id}`, ts, time: clockText(ts), kind: 'promise', summary, said: t.said });
  }

  for (const c of snap.consults.filter((x) => dateKey(x.ts) === today)) {
    const label = c.status === 'open' ? 'Open family question' : 'Answered family question';
    const summary = `${label}: ${c.summary}${quoteSuffix(who, c.heard || undefined)}`;
    out.push({ id: `consult:${c.id}`, ts: c.ts, time: clockText(c.ts), kind: 'question', summary, said: c.heard || undefined });
  }

  return out.sort((a, b) => b.ts - a.ts);
}
