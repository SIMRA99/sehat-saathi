/** Nightly learning rules. Pure: records in, new beliefs out. */
import { tokens } from './normalize';
import { addDays, atTime, DAY, dateKey, daysBetween, minutesOf } from './time';
import type { Belief, Episode, TranscriptLine } from '../store/types';

export const LEARNING_DAYS = 7;
export const TRANSCRIPT_DAYS = 30;
const WINDOW_DAYS = 5;
const DAYS_TO_AGREE = 3;
const AGREE_WITHIN_MIN = 15;

export const learningDay = (learningStart: string, today: string) => daysBetween(learningStart, today) + 1;

export interface ConsolidationInput { episodes: Episode[]; beliefs: Belief[]; transcripts: TranscriptLine[]; learningStart: string; now: number }
export interface BeliefChange { key: string; from?: string; to: string; why: string }
export interface ConsolidationResult { beliefs: Belief[]; transcripts: TranscriptLine[]; changes: BeliefChange[] }
interface Verdict { value: string; confidence: number; evidence: string[]; why: string }

/** Only the last thing logged each day counts; a belief moves when enough days agree. */
function routineVerdict(evidence: Episode[], today: string, learning: boolean): Verdict | null {
  const from = addDays(today, -(WINDOW_DAYS - 1));
  const perDay = new Map<string, Episode>();
  for (const e of evidence) {
    const date = dateKey(e.ts);
    if (date >= from && date <= today) perDay.set(date, e);
  }
  const latestFirst = [...perDay.values()].sort((a, b) => b.ts - a.ts);
  const needed = learning ? 1 : DAYS_TO_AGREE;
  for (const candidate of latestFirst) {
    const time = minutesOf(candidate.data!.value!);
    const agree = latestFirst.filter((e) => Math.abs(minutesOf(e.data!.value!) - time) <= AGREE_WITHIN_MIN);
    if (agree.length < needed) continue;
    return {
      value: candidate.data!.value!, evidence: agree.map((e) => e.id), confidence: Math.min(0.95, learning ? 0.5 + 0.1 * agree.length : agree.length / WINDOW_DAYS),
      why: `${agree.length} of the last ${WINDOW_DAYS} days agree${learning ? ' (learning phase)' : ''}`,
    };
  }
  return null;
}

/** A name is adopted after one explicit statement, or after two uses. */
function nameVerdict(evidence: Episode[]): Verdict | null {
  for (const e of [...evidence].reverse()) {
    const same = evidence.filter((x) => x.data!.value === e.data!.value);
    if (e.data!.explicit) return { value: e.data!.value!, confidence: 0.9, evidence: same.map((x) => x.id), why: 'she said so' };
    if (same.length >= 2) return { value: e.data!.value!, confidence: 0.7, evidence: same.map((x) => x.id), why: `used ${same.length} times` };
  }
  return null;
}

export function consolidate(input: ConsolidationInput): ConsolidationResult {
  const today = dateKey(input.now);
  const learning = learningDay(input.learningStart, today) <= LEARNING_DAYS;
  const episodes = [...input.episodes].sort((a, b) => a.ts - b.ts);
  const beliefs = new Map(input.beliefs.map((b) => [b.key, b]));
  const changes: BeliefChange[] = [];
  const keys = new Set(episodes.filter((e) => e.data?.key).map((e) => e.data!.key!));

  for (const key of keys) {
    const mine = episodes.filter((e) => e.data?.key === key);
    // A correction replaces the belief, and only newer evidence can move it again.
    const correction = mine.filter((e) => e.type === 'correction').at(-1);
    const fresh = mine.filter((e) => e.type !== 'correction' && (!correction || e.ts > correction.ts));
    let verdict: Verdict | null = key.startsWith('routine.') ? routineVerdict(fresh, today, learning && !correction) : nameVerdict(fresh);
    if (!verdict && correction) verdict = { value: correction.data!.value!, confidence: 1, evidence: [correction.id], why: 'corrected' };
    if (!verdict) continue;
    const old = beliefs.get(key);
    if (old?.value !== verdict.value) changes.push({ key, from: old?.value, to: verdict.value, why: verdict.why });
    else if (old.confidence >= verdict.confidence) continue;
    beliefs.set(key, { key, value: verdict.value, confidence: verdict.confidence, evidence_episode_ids: verdict.evidence, next_check: input.now + DAY });
  }

  const keepFrom = atTime(addDays(today, -TRANSCRIPT_DAYS), '00:00');
  return { beliefs: [...beliefs.values()], changes, transcripts: input.transcripts.filter((t) => t.ts >= keepFrom) };
}

const PURPOSE: Record<string, string> = { bp: 'bp', sugar: 'sugar', dil: 'heart', heart: 'heart' };
const NAME_STATEMENT = /\b(bp|sugar|dil|heart) (?:wali|ki|ka) (?:goli|dawai|dawa|capsule) ko (?:main )?(.+?) (?:kehti|kehta|bolti|bolta)\b/;

/** "BP wali goli ko main chhoti goli kehti hoon" */
export function parseNameStatement(text: string): { purpose: string; name: string } | null {
  const m = NAME_STATEMENT.exec(tokens(text).join(' '));
  return m ? { purpose: PURPOSE[m[1]], name: m[2] } : null;
}

/** The answer to "what do you call it?", without the words around the name. */
export function cleanName(text: string): string | null {
  const drop = new Set(['main', 'use', 'usko', 'isko', 'ise', 'ko', 'kehti', 'kehta', 'bolti', 'bolta', 'hoon', 'hai', 'hain', 'ji', 'haan', 'bas', 'toh', 'woh', 'wo', 'amma']);
  const words = tokens(text).filter((w) => !drop.has(w));
  const unsure = words.some((w) => ['nahi', 'pata', 'yaad', 'kya', 'no'].includes(w));
  return words.length && words.length <= 5 && !unsure ? words.join(' ') : null;
}

/** A descriptive name used in passing: "chhoti goli", "gulabi wali dawai". */
export function findUsedName(text: string): string | null {
  const m = /\b((?:(?:chhoti|badi|lambi|gol|safed|gulabi|peeli|laal|neeli|hari) )+(?:wali )?(?:goli|dawai|capsule))\b/.exec(tokens(text).join(' '));
  return m ? m[1] : null;
}
