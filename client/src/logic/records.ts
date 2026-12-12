import type { Db } from '../store/db';
import type { Alert, Decision, Episode, EpisodeType, Severity, Task, TranscriptLine } from '../store/types';
import { appendDecision, createDecision, type DecisionInput } from './decisionLog';
import type { PoliceOutcome } from './police';
import { higherRisk, type RiskAssessment } from './risk';

const SALIENCE: Partial<Record<EpisodeType, number>> = {
  distress: 1, dose_missed: 0.8, dose_unsure: 0.8, dose_unclear: 0.8, forgot: 0.8, correction: 0.7, consult: 0.7, alert: 0.6, dose_taken: 0.1,
};
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Housekeeping entries: nothing said in the same turn belongs to them. */
const SILENT = new Set(['CONSOLIDATION', 'APPROVAL', 'CORRECTION']);

/** What is known about the exchange in progress, so every decision carries its risk and final words. */
export interface TurnNotes {
  heard: string;
  medicineId?: string;
  family: boolean;
  alerted: boolean;
  said: string[];
  risk?: RiskAssessment;
  police?: PoliceOutcome;
  decisions: string[];
  /** what the AI agent did this turn, for the brain view */
  draft?: string;
  tools?: string[];
  aiError?: string;
  startedAt?: number;
  ms?: number;
}
const newTurnNotes = (): TurnNotes => ({ heard: '', family: false, alerted: false, said: [], decisions: [] });

/** Every write Saathi makes goes through here. It never writes protected_item. */
export class Records {
  turn = newTurnNotes();

  constructor(readonly db: Db, private realNow: () => number = Date.now) {}

  beginTurn(): void { this.turn = { ...newTurnNotes(), startedAt: this.realNow() }; }

  private notes(): Partial<Decision> {
    const { risk, police, said, draft, tools, aiError, ms } = this.turn;
    return {
      ...(risk ? { risk, said: said.join(' ') } : {}), ...(police ? { police } : {}),
      ...(draft ? { draft } : {}), ...(tools?.length ? { tools } : {}), ...(aiError ? { aiError } : {}), ...(ms !== undefined ? { ms } : {}),
    };
  }
  /** What the AI agent produced this turn: its wording (spoken or not), the tools it used, or why it failed. */
  aiTrace(t: { draft?: string; tools?: string[]; error?: string }): void {
    if (t.draft?.trim()) this.turn.draft = t.draft.trim();
    if (t.tools?.length) this.turn.tools = [...new Set([...(this.turn.tools ?? []), ...t.tools])];
    if (t.error) this.turn.aiError = t.error;
    this.annotate();
  }
  private annotate(): void {
    const ids = new Set(this.turn.decisions);
    if (ids.size) this.db.update('decision', (log) => log.map((d) => (ids.has(d.id) ? { ...d, ...this.notes() } : d)));
  }
  /** Saathi said a line: the turn's risk is the highest of its lines. */
  spoke(text: string, risk: RiskAssessment): void {
    const before = this.turn.risk;
    const level = higherRisk(before?.level ?? 'low', risk.level);
    this.turn.risk = {
      route: before && risk.level !== level ? before.route : risk.route,
      level,
      score: Math.max(before?.score ?? 0, risk.score),
      reasons: [...new Set([...(before?.reasons ?? []), ...risk.reasons])],
    };
    this.turn.said.push(text);
    if (this.turn.ms === undefined && this.turn.startedAt !== undefined) this.turn.ms = this.realNow() - this.turn.startedAt;
    this.annotate();
  }
  policed(outcome: PoliceOutcome): void {
    this.turn.police = outcome;
    this.annotate();
  }

  /** The simulated clock: it runs at normal speed and the demo panel can jump it. */
  now(): number {
    const { clock } = this.db.get('state');
    return clock.sim + (this.realNow() - clock.real);
  }
  setClock(sim: number): void {
    this.db.update('state', (s) => { s.clock = { sim, real: this.realNow() }; });
  }
  nextSeq(): number {
    let seq = 0;
    this.db.update('state', (s) => { seq = s.seq++; });
    return seq;
  }

  episode(type: EpisodeType, text: string, extra: Partial<Episode> = {}): Episode {
    const e: Episode = { id: newId(), ts: this.now(), type, text, confidence: 1, salience: SALIENCE[type] ?? 0.4, ...extra };
    this.db.update('episode', (all) => [...all, e]);
    return e;
  }
  alert(severity: Severity, title: string, message: string): Alert {
    const a: Alert = { id: newId(), ts: this.now(), severity, title, message, acknowledged: false };
    this.db.update('alert', (all) => [...all, a].slice(-60));
    this.turn.alerted = true;
    this.episode('alert', title);
    return a;
  }
  decision(input: DecisionInput): void {
    const versions = this.db.versions(['protected_item', 'belief', 'dose', 'stock']);
    const id = newId();
    const silent = SILENT.has(input.intent);
    if (!silent) this.turn.decisions.push(id);
    this.db.update('decision', (log) => appendDecision(log, { ...createDecision(id, this.now(), input, versions), ...(silent ? {} : this.notes()) }));
  }
  transcript(who: TranscriptLine['who'], text: string, context: TranscriptLine['context'], risk?: RiskAssessment): void {
    if (who === 'amma') this.turn.heard = text;
    this.db.update('transcript', (all) => [...all, { id: newId(), ts: this.now(), who, text, context, ...(risk ? { risk } : {}) }].slice(-200));
  }
  task(task: Omit<Task, 'id' | 'done'>): void {
    // Every open task is kept, plus a short history of finished ones.
    this.db.update('task', (all) => [...all.filter((t) => t.done).slice(-40), ...all.filter((t) => !t.done), { ...task, id: newId(), done: false }]);
  }
  finishTasks(match: (t: Task) => boolean): void {
    this.db.update('task', (all) => all.map((t) => (match(t) ? { ...t, done: true } : t)));
  }
}
