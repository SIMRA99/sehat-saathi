import type { Db } from '../store/db';
import type { Alert, Episode, EpisodeType, Severity, Task, TranscriptLine } from '../store/types';
import { appendDecision, createDecision, type DecisionInput } from './decisionLog';

const SALIENCE: Partial<Record<EpisodeType, number>> = {
  distress: 1, dose_missed: 0.8, dose_unsure: 0.8, dose_unclear: 0.8, forgot: 0.8, correction: 0.7, consult: 0.7, alert: 0.6, dose_taken: 0.1,
};
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Every write Saathi makes goes through here. It never writes protected_item. */
export class Records {
  constructor(readonly db: Db, private realNow: () => number = Date.now) {}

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
    this.episode('alert', title);
    return a;
  }
  decision(input: DecisionInput): void {
    const versions = this.db.versions(['protected_item', 'belief', 'dose', 'stock']);
    this.db.update('decision', (log) => appendDecision(log, createDecision(newId(), this.now(), input, versions)));
  }
  transcript(who: TranscriptLine['who'], text: string, context: TranscriptLine['context']): void {
    this.db.update('transcript', (all) => [...all, { id: newId(), ts: this.now(), who, text, context }].slice(-200));
  }
  task(task: Omit<Task, 'id' | 'done'>): void {
    // Every open task is kept, plus a short history of finished ones.
    this.db.update('task', (all) => [...all.filter((t) => t.done).slice(-40), ...all.filter((t) => !t.done), { ...task, id: newId(), done: false }]);
  }
  finishTasks(match: (t: Task) => boolean): void {
    this.db.update('task', (all) => all.map((t) => (match(t) ? { ...t, done: true } : t)));
  }
}
