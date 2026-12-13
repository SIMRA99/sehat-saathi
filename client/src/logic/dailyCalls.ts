/**
 * The app side of the daily medicine-time phone call (server/dailyCalls.ts). Each helper gives back the
 * server's status word, or 'offline' when the server cannot be reached. The demo passcode, when there
 * is one, is added to every /api call by demoPass.ts, so nothing extra is needed here.
 */
import type { Saathi } from './engine';
import type { Dose, ProtectedItem } from '../store/types';

export type DailyCallStatus = 'ok' | 'bad_number' | 'bad_times' | 'bad_medicines' | 'too_many_times' | 'full' | 'fixed' | 'not_available' | 'daily_limit' | 'rate_limited' | 'already_calling' | 'gone' | 'error' | 'offline';

export type DailyCallState = { status: DailyCallStatus; times?: string[] | null; fixed?: boolean; talk?: boolean; feed?: string };

export type CallLang = 'hi' | 'en';
/** Exactly what the browser sends to the server for the medicine call. Nothing else leaves the phone. */
export interface TalkPayload { lang: CallLang; elder: string; family: string; medicines: Array<{ name: string; purpose: string; times: string[] }> }
export type CallAnswer = 'taken' | 'later' | 'postponed' | 'unsure' | 'question' | 'unwell' | 'distress' | 'no_answer';
/** One medicine's outcome on a phone call, as the server hands it over (server/doseTalk.ts DoseResult). */
export interface CallResult { id: string; at: number; day: string; time: string; medicine: string; answer: CallAnswer; said: string; reRingMin?: number; familyRung?: boolean; symptom?: string; note?: string }
export type CallTarget = Pick<Saathi, 'db' | 'rec' | 'p' | 'consultDose'>;

async function post(path: string, body: Record<string, unknown>): Promise<DailyCallState> {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as DailyCallState;
    return { ...data, status: data.status ?? 'error' };
  } catch {
    return { status: 'offline' };
  }
}

/** Is a call set up for this number, and at what times. */
export const dailyCallStatus = (phone: string) => post('/api/daily-calls/status', { phone });

/** Save the times (HH:MM) for this number. */
export const saveDailyCall = (phone: string, times: string[]) => post('/api/daily-calls', { phone, times });

export function talkPayload(p: ProtectedItem, lang: CallLang): TalkPayload {
  return {
    lang,
    elder: p.elder.addressAs || p.elder.name,
    family: p.contacts.family.name,
    // The server keeps these as daily times, so a medicine taken every other day is left out of the phone
    // calls and is reminded in the app only.
    medicines: p.medicines
      .filter((m) => m.schedule.length > 0 && (m.everyDays ?? 1) < 2)
      .map((m) => ({ name: m.name, purpose: m.purpose, times: m.schedule.map((s) => s.time) })),
  };
}

/** Save the medicine details for the conversation call; `feed` is the id the server gave last time. */
export const saveDailyTalk = (phone: string, talk: TalkPayload, feed?: string) => post('/api/daily-calls', { phone, talk, ...(feed ? { feed } : {}) });

export async function fetchCallResults(feed: string): Promise<{ status: 'ok' | 'gone' | 'offline' | 'error'; results: CallResult[] }> {
  try {
    const r = await fetch(`/api/daily-calls/results/${encodeURIComponent(feed)}`);
    if (r.status === 404) return { status: 'gone', results: [] };
    const data = (await r.json().catch(() => ({}))) as { status?: string; results?: unknown };
    if (data.status === 'ok' && Array.isArray(data.results)) return { status: 'ok', results: data.results as CallResult[] };
    return { status: 'error', results: [] };
  } catch {
    return { status: 'offline', results: [] };
  }
}

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Writes one phone-call result into the app's records and returns a plain line for the family page. */
export function applyCallResult(saathi: CallTarget, r: CallResult): string {
  const { db, rec, p } = saathi;
  const who = p.elder.addressAs || p.elder.name || 'The elder';
  const what = `${r.medicine} (${r.time})`;
  const heard = r.said ? ` Words heard: "${r.said}".` : '';
  const med = p.medicines.find((m) => letters(m.name) === letters(r.medicine));
  const dose = med ? db.get('dose').find((d) => d.medicineId === med.id && d.date === r.day && d.slot === r.time) : undefined;
  const open = !!dose && (dose.status === 'pending' || dose.status === 'missed' || dose.status === 'unclear');
  const change = (id: string, fields: Partial<Dose>) => db.update('dose', (all) => all.map((d) => (d.id === id ? { ...d, ...fields } : d)));

  switch (r.answer) {
    case 'taken': {
      if (dose && med && open) {
        const seq = rec.nextSeq();
        change(dose.id, { status: 'taken', confirmedAt: r.at, takenSeq: seq, transcript: r.said, note: 'Confirmed on the medicine-time phone call' });
        rec.finishTasks((t) => !t.done && t.doseId === dose.id && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
        rec.episode('dose_taken', `${med.name} (${dose.slot}) taken, confirmed on the phone call`);
        return `${what}: marked taken. Confirmed on the phone call.`;
      }
      if (dose?.status === 'taken') return `${what}: already marked taken.`;
      rec.alert('info', `Phone call: ${who} said ${what} was taken`, `This could not be matched to a waiting dose in the app, so no dose was changed.${heard}`);
      return `${what}: said to be taken on the call, but no waiting dose matched; a note was added.`;
    }
    case 'unsure': {
      if (dose && med && open) {
        change(dose.id, { status: 'unsure', transcript: r.said, note: 'Not sure, said on the medicine-time phone call' });
        rec.episode('dose_unsure', `${med.name} (${dose.slot}) unsure, said on the phone call`);
        saathi.consultDose(dose.id, 'unsure', r.said);
        return `${what}: not remembered on the call. A decision is waiting for you above.`;
      }
      rec.alert('urgent', `${who} is not sure about a dose`, `On the ${r.time} phone call ${who} did not remember whether ${r.medicine} was taken. Saathi said not to take another one now. Please check the pill box.${heard}`);
      return `${what}: not remembered on the call; an alert was raised.`;
    }
    case 'question':
      rec.alert('urgent', 'A health question on the phone call', `On the ${r.time} call about ${r.medicine}, ${who} asked something Saathi must not answer.${heard} Saathi gave no advice and said not to take another one now. The dose was not confirmed on this call.`);
      return `${what}: a health question was asked; an alert was raised.`;
    case 'unwell':
      rec.alert('urgent', `${who} feels unwell (said on the phone call)`, `On the ${r.time} call about ${r.medicine}${r.symptom ? ` (${r.symptom})` : ''}.${heard} Saathi gave no advice and said to call 108 or 112 if it gets worse. The dose was not confirmed on this call. Please call ${who}.`);
      return `${what}: unwell, said on the call; an alert was raised.`;
    case 'distress':
      rec.alert('emergency', 'Emergency words on the phone call', `On the ${r.time} medicine call ${who} said something that sounds like an emergency${r.symptom ? ` (${r.symptom})` : ''}.${heard} Saathi said to call 108 or 112 and ended the call to free the line. ${r.familyRung ? 'Saathi rang the family number set on the server; the phone service accepted the call.' : 'No family phone call was placed.'} Please call ${who} now.`);
      return `${what}: emergency words were heard; an emergency alert was raised.`;
    case 'no_answer':
      rec.alert('urgent', `No clear answer on the phone call: ${what}`, `${r.note ?? 'No clear answer'}.${heard} Nothing was recorded as taken. Please check with ${who}.`);
      return `${what}: no clear answer; an alert was raised.`;
    case 'later':
      rec.episode('note', `Phone call: ${who} asked to be rung again in ${r.reRingMin ?? '?'} min for ${what}`);
      return `${what}: not yet taken; Saathi will ring again in ${r.reRingMin ?? '?'} minutes.`;
    case 'postponed':
      if (dose && med && dose.status === 'pending') {
        change(dose.id, { status: 'missed', note: 'Not confirmed on the phone call' });
        rec.episode('dose_missed', `${med.name} (${dose.slot}) missed, not confirmed on the phone call`);
      }
      rec.alert('urgent', `Missed dose: ${what}`, `${who} has not confirmed the ${what} dose on the phone. ${r.note ?? ''}`.trim());
      return `${what}: not confirmed after ringing again; an alert was raised.`;
  }
}

/** Turn the call off for this number. */
export const removeDailyCall = (phone: string) => post('/api/daily-calls/remove', { phone });

/** Ring this number now, to hear what the call sounds like. */
export const testDailyCall = (phone: string) => post('/api/daily-calls/test', { phone });
