import type { Db } from '../store/db';
import type { Anchor, Dose, ProtectedItem, TranscriptLine } from '../store/types';
import { FOLLOW_UP_MS, stripWakeWord } from '../voice/listeningLoop';
import type { Utterance } from '../voice/recognizer';
import type { SayOptions } from '../voice/speaker';
import { Care } from './care';
import { buildRequest, vetReply, type LlmCall, type LlmResponse } from './deliberate';
import { cleanName, consolidate, findUsedName, learningDay, LEARNING_DAYS, parseNameStatement, type BeliefChange } from './consolidation';
import { parseTimeAnswer, questionBank, type Question } from './learning';
import { worstDistress } from './distress';
import { CHECKBACK_MIN } from './escalation';
import { allPassed, checkCombination, checkDoseStatus, checkSuggestion, guard } from './guardrails';
import { anchorPhrase, describePill, FINAL_STATES, LOW_STOCK, startCall, transition, type Call, type CallDose, type CallEffect, type CallEvent } from './doseCall';
import { matchIntent, parseYesNo } from './intents';
import { normalize, parseNumber } from './normalize';
import { newId, Records } from './records';
import { parseRoutine, planRoutineShift, withReminder } from './routine';
import { dailySummary } from './summary';
import { dueDoses, dueTasks, expiredDoses, RING_AGAIN_MIN, stockLeft, syncDoses } from './scheduler';
import { clockText, dateKey, hhmm, MINUTE, partOfDay } from './time';

export const REPLY_TIMEOUT_MS = 8_000;
const TAKING_TIMEOUT_MS = 20_000;
const RING_TIMEOUT_MS = 30_000;
export const FALLBACK_LINE = 'Main samajh nahi paayi. Kya aap dawai ke baare mein pooch rahi hain?';

export interface Voice { say(text: string, opts?: SayOptions): void; stop(): void }

/** Saathi's brain: takes what was heard and what time it is, decides what to say and record. */
export class Saathi {
  readonly rec: Records;
  readonly care: Care;
  call: Call | null = null;
  /** a learning-phase question waiting for an answer */
  question: (Question & { retried?: boolean }) | null = null;
  lastLine = '';
  note = '';
  aiStatus: 'unknown' | 'key_set' | 'key_not_set' = 'unknown';
  /** waiting for the AI route to answer */
  thinking = false;
  private ringStarted = { sim: 0, real: 0 };
  private followUpUntil = 0;
  private turn = 0;
  private context: TranscriptLine['context'] = 'chat';
  private listeners = new Set<() => void>();

  constructor(readonly db: Db, private voice: Voice, private realNow: () => number = Date.now, private llm?: LlmCall) {
    this.rec = new Records(db, realNow);
    const engine = this;
    this.care = new Care({
      get p() { return engine.p; }, rec: this.rec, say: (t, o) => this.say(t, o), setDistressContext: () => { this.context = 'distress'; },
    }, realNow);
    this.sync();
    this.recoverInterruptedCall();
  }

  /** If the page was reloaded during a call, ring those doses again. */
  private recoverInterruptedCall(): void {
    const waiting = new Set(this.db.get('task').filter((t) => !t.done).map((t) => t.doseId));
    for (const d of this.db.get('dose')) {
      if (d.status === 'pending' && d.rung && !waiting.has(d.id)) this.rec.task({ kind: 'ring_again', due: this.now(), doseId: d.id });
    }
  }

  get p(): ProtectedItem { return this.db.get('protected_item'); }
  now(): number { return this.rec.now(); }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  protected emit(): void { this.listeners.forEach((fn) => fn()); }

  // ---------- state the listening loop needs ----------
  get ringing(): boolean { return this.call?.state === 'RINGING'; }
  get inCall(): boolean { return !!this.call && !this.ringing; }
  get inConversation(): boolean { return this.realNow() < this.followUpUntil; }
  get alertLevel() { return this.care.level; }
  shouldListen(): boolean {
    return this.p.settings.homeListening || !!this.call || !!this.question || !!this.care.phase || this.alertLevel === 'emergency' || this.inConversation;
  }
  awaiting(): { turn: number; timeoutMs: number } | null {
    if (this.thinking) return null;
    if (this.care.timeoutMs) return { turn: this.turn, timeoutMs: this.care.timeoutMs };
    if (this.question) return { turn: this.turn, timeoutMs: REPLY_TIMEOUT_MS };
    const s = this.call?.state;
    if (s === 'TAKING') return { turn: this.turn, timeoutMs: TAKING_TIMEOUT_MS };
    if (s === 'WAIT_REPLY' || s === 'CONFIRM' || s === 'BOX_CHECK' || s === 'STOCK_ASK') return { turn: this.turn, timeoutMs: REPLY_TIMEOUT_MS };
    return null;
  }
  /** Saathi finished talking: the 15-second follow-up window starts now. */
  spoke(): void { if (this.followUpUntil) this.followUpUntil = this.realNow() + FOLLOW_UP_MS; }

  say(text: string, opts: SayOptions = {}): void {
    this.lastLine = this.turnOpen ? `${this.lastLine} ${text}` : text;
    this.turnOpen = true;
    this.rec.transcript('saathi', text, this.context);
    this.voice.say(text, opts);
  }
  private lastHeard = '';
  private heardFor = '';
  /** true while one reply is being built up from several sentences */
  private turnOpen = false;
  private newTurn(): void { this.turn++; this.turnOpen = false; this.note = ''; }

  // ---------- clock ----------
  sync(): void {
    const date = dateKey(this.now());
    const before = this.db.get('dose');
    const after = syncDoses(before, this.p.medicines, this.db.get('reminder'), date);
    if (JSON.stringify(before) !== JSON.stringify(after)) this.db.set('dose', after);
  }

  setClock(sim: number): void { this.rec.setClock(sim); this.tick(); }
  advance(minutes: number): void { this.setClock(this.now() + minutes * MINUTE); }

  /** Called every second and after every clock jump. */
  tick(): void {
    if (!this.p.activated) return;
    this.maybeDailySummary();
    this.maybeConsolidate();
    if (this.alertLevel === 'emergency') { this.care.reassure(); return; }
    this.sync();
    const now = this.now();
    if (this.call && this.ringing && (now - this.ringStarted.sim >= RING_AGAIN_MIN * MINUTE || this.realNow() - this.ringStarted.real >= RING_TIMEOUT_MS)) {
      this.unanswered(this.call.doses.map((d) => d.doseId));
      this.call = null;
      this.emit();
    }
    for (const d of expiredDoses(this.db.get('dose'), this.db.get('task'), now)) this.markMissed(d.id, 'The time passed without a reminder being answered');
    if (this.careTasks(now) || this.call || this.question || this.care.phase) return;

    const tasks = dueTasks(this.db.get('task'), now).filter((t) => t.kind === 'callback' || t.kind === 'ring_again');
    if (tasks.length) {
      const ids = new Set(tasks.map((t) => t.id));
      this.rec.finishTasks((t) => ids.has(t.id));
      const doses = this.db.get('dose').filter((d) => d.status === 'pending' && tasks.some((t) => t.doseId === d.id));
      if (doses.length) return this.ring(doses, `Callback due at ${clockText(now)}`);
    }
    const due = dueDoses(this.db.get('dose'), now);
    if (due.length) this.ring(due, `Clock reached ${clockText(due[0].scheduled)}`);
  }

  /** Check-backs and watch timeouts, driven by the simulated clock. */
  private careTasks(now: number): boolean {
    for (const t of dueTasks(this.db.get('task'), now)) {
      // The guardian call can't wait; a check-back waits until Saathi isn't mid-question.
      const checkBackReady = t.kind === 'checkback' && !this.call && (!this.care.phase || this.care.phase === 'sugar');
      if (!checkBackReady && t.kind !== 'watch_ack') continue;
      this.rec.finishTasks((x) => x.id === t.id);
      this.newTurn();
      if (t.kind === 'checkback') this.care.checkBack(t.symptom ?? '');
      else this.care.watchTimeout(t.alertId ?? '', t.symptom ?? '');
      this.emit();
      return true;
    }
    return false;
  }

  acknowledgeAlert(id: string): void { this.care.acknowledge(id); this.emit(); }
  resolveEmergency(): void { this.voice.stop(); this.care.resolve(); this.emit(); }

  /** Any comfort suggestion that doesn't come from the plan itself must pass here. */
  suggest(text: string, heard = text, route: 'habit' | 'deliberate' = 'habit'): boolean {
    const p = this.p;
    const result = guard('suggestion', checkSuggestion(text, p.comfortPlan, p.elder));
    this.newTurn();
    this.rec.decision({
      heard, route, intent: 'SUGGESTION', guardrails: result.checks, options: ['Say the suggestion', 'Suggest nothing and tell the family'],
      chosen: result.allowed ? `Suggest: ${text}` : 'Suggest nothing, alert the family', contacted: result.allowed ? [] : [p.contacts.family.name],
    });
    if (result.allowed) this.say(text);
    else {
      this.note = 'A suggestion was blocked by the safety rules.';
      this.rec.alert('urgent', 'A suggestion was blocked', `Saathi did not say: "${text}". ${result.checks.filter((c) => !c.passed).map((c) => c.detail).join('; ')}`);
    }
    this.emit();
    return result.allowed;
  }

  // ---------- dose call ----------
  private callDose(d: Dose): CallDose {
    const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
    const slot = med.schedule.find((s) => s.time === d.slot);
    const learned = this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value;
    return {
      doseId: d.id, medicineId: med.id, name: learned ?? med.description, anchorPhrase: anchorPhrase(slot?.anchor ?? ''),
      unit: med.unit, partOfDay: partOfDay(d.slot), callbacks: d.callbacks,
      stock: stockLeft(med, this.db.get('stock').find((s) => s.medicineId === med.id), this.db.get('dose')),
    };
  }

  ring(doses: Dose[], reason: string): void {
    if (this.call || this.alertLevel === 'emergency') return;
    doses = doses.filter((d) => this.p.medicines.some((m) => m.id === d.medicineId));
    const safe = doses.filter((d) => this.safeToRemind(d, doses));
    if (!safe.length) return this.emit();
    doses = safe;
    const ids = new Set(doses.map((d) => d.id));
    this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, rung: true, status: 'pending' } : d)));
    const callDoses = doses.map((d) => this.callDose(this.db.get('dose').find((x) => x.id === d.id)!));
    this.call = startCall(callDoses);
    this.question = null;
    this.ringStarted = { sim: this.now(), real: this.realNow() };
    this.context = 'dose';
    this.note = '';
    this.lastLine = '';
    this.lastHeard = '';
    this.turnOpen = false;
    this.rec.decision({
      heard: reason, route: 'habit', intent: 'REMINDER',
      chosen: `Ring a dose call for ${callDoses.map((d) => this.medName(d.medicineId)).join(', ')}`,
      options: ['Ring now', 'Wait'],
    });
    this.emit();
  }

  // ---------- routine shifts and approvals ----------
  /** A routine time was logged. `standing` changes every day; otherwise only today. */
  logRoutine(anchor: Anchor, time: string, heard = `${anchor} at ${time}`, standing = false): void {
    if (!standing) this.rec.episode('routine', `${anchor} at ${time}`, { data: { key: `routine.${anchor}`, value: time } });
    this.applyRoutine(anchor, time, heard, standing);
    this.emit();
  }

  protected applyRoutine(anchor: Anchor, time: string, heard: string, standing: boolean): void {
    const date = standing ? undefined : dateKey(this.now());
    const plan = planRoutineShift(this.p, anchor, time, this.db.get('reminder'), date);
    const family = this.p.contacts.family.name;
    const base = { heard, route: 'habit' as const, intent: 'ROUTINE_SHIFT', options: ['Move the reminder', 'Ask the family', 'Keep the old time'] };
    for (const m of plan.moves) {
      this.db.update('reminder', (all) => withReminder(all, m.reminder));
      this.rec.decision({ ...base, guardrails: m.checks, chosen: `Move the ${m.medicine} reminder from ${m.from} to ${time}` });
    }
    for (const { checks, ...a } of plan.approvals) {
      this.db.update('approval', (all) => [
        ...all.filter((x) => !(x.status === 'pending' && x.medicineId === a.medicineId && x.slot === a.slot)),
        { ...a, id: newId(), ts: this.now(), status: 'pending' },
      ]);
      this.rec.decision({ ...base, guardrails: checks, chosen: `Keep the old time for ${this.medName(a.medicineId)} and ask ${family}`, contacted: [family] });
    }
    for (const b of plan.blocked) {
      this.rec.decision({ ...base, guardrails: b.checks, chosen: `Do not move the ${b.medicine} reminder`, contacted: [family] });
      this.rec.alert('urgent', `Reminder change blocked: ${b.medicine}`, b.checks.filter((c) => !c.passed).map((c) => c.detail).join('; '));
    }
    this.sync();
  }

  decideApproval(id: string, approve: boolean): void {
    const a = this.db.get('approval').find((x) => x.id === id);
    if (!a || a.status !== 'pending') return;
    this.db.update('approval', (all) => all.map((x) => (x.id === id ? { ...x, status: approve ? 'approved' : 'rejected' } : x)), 'family');
    if (approve) this.db.update('reminder', (all) => withReminder(all, { medicineId: a.medicineId, slot: a.slot, time: a.to, date: a.date }));
    this.rec.decision({
      heard: '(family)', route: 'habit', intent: 'APPROVAL',
      chosen: approve ? `Family approved: move ${this.medName(a.medicineId)} to ${a.to}` : `Family rejected: keep ${this.medName(a.medicineId)} at the old time`,
    });
    this.sync();
    this.emit();
  }

  // ---------- memory and learning ----------
  get learningDay(): number { return learningDay(this.db.get('state').learningStart, dateKey(this.now())); }

  private noteName(medicineId: string, name: string, explicit: boolean, heard: string): void {
    this.rec.episode('med_name', `Called the ${this.medName(medicineId)} medicine "${name}": "${heard}"`, { data: { key: `name.${medicineId}`, value: name, explicit } });
  }

  private askLearningQuestion(): void {
    if (this.learningDay > LEARNING_DAYS) return;
    const bank = questionBank(this.p.medicines);
    if (!bank.length) return;
    const { learnIndex } = this.db.get('state');
    this.db.update('state', (s) => { s.learnIndex++; });
    this.question = { ...bank[learnIndex % bank.length] };
    this.context = 'dose';
    this.say(this.question.text);
  }

  private answerQuestion(text: string, lowConfidence: boolean): void {
    const q = this.question!;
    this.question = null;
    const [kind, id] = q.key.split('.');
    const time = kind === 'routine' && !lowConfidence ? parseTimeAnswer(text, id as Anchor) : null;
    const name = kind === 'name' && !lowConfidence ? parseNameStatement(text)?.name ?? cleanName(text) : null;
    if (!time && !name) return this.say(`Koi baat nahi, ${this.p.elder.addressAs}.`);
    this.say('Theek hai, dhanyavaad.');
    if (time) this.logRoutine(id as Anchor, time, text);
    if (name) this.noteName(id, name, true, text);
  }

  runConsolidation(): BeliefChange[] {
    const now = this.now();
    const result = consolidate({
      episodes: this.db.get('episode'), beliefs: this.db.get('belief'), transcripts: this.db.get('transcript'),
      learningStart: this.db.get('state').learningStart, now,
    });
    this.db.set('belief', result.beliefs);
    this.db.set('transcript', result.transcripts);
    this.db.update('state', (s) => { s.lastConsolidated = dateKey(now); });
    // Old episodes are trimmed, but distress is never deleted.
    this.db.update('episode', (all) => {
      const cutoff = now - 90 * 24 * 60 * MINUTE;
      return all.filter((e) => e.salience >= 0.5 || e.ts >= cutoff);
    });
    this.makeDailySummary();
    this.rec.decision({
      heard: 'Nightly consolidation', route: 'habit', intent: 'CONSOLIDATION',
      chosen: result.changes.length ? result.changes.map((c) => `${c.key}: ${c.from ?? 'new'} → ${c.to} (${c.why})`).join('; ') : 'No beliefs changed',
    });
    for (const c of result.changes) {
      if (c.key.startsWith('routine.')) this.applyRoutine(c.key.split('.')[1] as Anchor, c.to, `Learned: ${c.key} is ${c.to}`, true);
    }
    this.emit();
    return result.changes;
  }

  private maybeConsolidate(): void {
    const now = this.now();
    if (hhmm(now) >= '23:00' && this.db.get('state').lastConsolidated !== dateKey(now)) this.runConsolidation();
  }

  /** A family edit in "What Saathi has learned" counts as a correction. */
  correctBelief(key: string, value: string): void {
    const e = this.rec.episode('correction', `Family corrected ${key} to ${value}`, { data: { key, value } });
    this.db.update('belief', (all) => [
      ...all.filter((b) => b.key !== key), { key, value, confidence: 1, evidence_episode_ids: [e.id], next_check: this.now() + 24 * 60 * MINUTE },
    ], 'family');
    this.rec.decision({ heard: '(family)', route: 'habit', intent: 'CORRECTION', chosen: `Set ${key} to ${value}` });
    if (key.startsWith('routine.')) this.applyRoutine(key.split('.')[1] as Anchor, value, `Family: ${key} is ${value}`, true);
    this.emit();
  }

  // ---------- summaries ----------
  makeDailySummary(): string {
    const date = dateKey(this.now());
    const text = dailySummary(this.p, this.db.get('dose'), this.db.get('episode'), date);
    this.db.update('summary', (all) => [...all.filter((s) => s.date !== date), { date, text, generatedAt: this.now() }].slice(-60));
    return text;
  }

  /** Written automatically at 9 pm on the simulated clock. */
  private maybeDailySummary(): void {
    const now = this.now();
    if (hhmm(now) < '21:00') return;
    const done = this.db.get('summary').find((s) => s.date === dateKey(now));
    if (!done || hhmm(done.generatedAt) < '21:00') this.makeDailySummary();
  }

  private safeToRemind(dose: Dose, group: Dose[]): boolean {
    const p = this.p;
    const timed = (d: Dose) => ({ name: this.medName(d.medicineId), time: hhmm(d.scheduled) });
    const neighbours = this.db.get('dose').filter((d) => d.id !== dose.id && d.date === dose.date && (d.status === 'taken' || group.some((g) => g.id === d.id)));
    const checks = [checkDoseStatus(dose.status), checkCombination(timed(dose), neighbours.map(timed), p.combinations)];
    if (allPassed(checks)) return true;
    this.db.update('dose', (all) => all.map((d) => (d.id === dose.id ? { ...d, rung: true } : d)));
    if (dose.status === 'pending') this.logDose(dose.id, 'missed', 'Reminder blocked by a safety rule');
    this.rec.alert('urgent', `Reminder blocked: ${this.medName(dose.medicineId)}`, checks.filter((c) => !c.passed).map((c) => c.detail).join('; '));
    this.rec.decision({
      heard: 'Reminder due', route: 'habit', intent: 'REMINDER', guardrails: checks, options: ['Ring now', 'Block and tell the family'],
      chosen: 'Block the reminder and alert the family', contacted: [p.contacts.family.name],
    });
    this.note = 'A reminder was blocked by the safety rules.';
    return false;
  }

  /** Demo panel: ring one medicine, or every medicine of one time slot. */
  triggerDose(selector: { medicineId?: string; slot?: string }): void {
    if (this.call) return;
    if (!this.p.activated) { this.note = 'Setup is not activated yet.'; return this.emit(); }
    this.sync();
    const today = this.db.get('dose').filter((d) => d.date === dateKey(this.now()))
      .filter((d) => (selector.slot ? d.slot === selector.slot : d.medicineId === selector.medicineId))
      .sort((a, b) => a.scheduled - b.scheduled);
    const open = today.filter((d) => d.status !== 'taken' && d.status !== 'unsure');
    // If nothing is left to ask about, pass the dose through anyway so the guardrail records why.
    const chosen = open.length ? (selector.slot ? open : open.slice(0, 1)) : today.slice(0, 1);
    this.ring(chosen, 'Demo: trigger dose now');
  }

  answer(): void {
    this.newTurn();
    if (this.ringing) {
      const ids = new Set(this.call!.doses.map((d) => d.doseId));
      this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, attempts: d.attempts + 1 } : d)));
      this.dispatch({ type: 'answer' }, '');
    } else if (!this.call && !this.care.phase) {
      this.openConversation();
      this.say(`Haan ${this.p.elder.addressAs}, boliye.`);
    }
    this.emit();
  }

  end(): void {
    if (this.alertLevel === 'emergency') return; // only the family can end an emergency
    this.voice.stop();
    this.newTurn();
    this.care.phase = null;
    this.question = null;
    this.followUpUntil = 0;
    if (this.call) {
      const remaining = this.call.doses.slice(this.call.index).filter((d) => this.db.get('dose').find((x) => x.id === d.doseId)?.status === 'pending');
      // Ending after "le li" but before confirming must not lead to a second prompt.
      if (this.call.state === 'CONFIRM') this.logDose(remaining.shift()!.doseId, 'unclear', 'Call ended before confirmation');
      this.unanswered(remaining.map((d) => d.doseId), this.ringing);
      this.call = null;
    }
    this.emit();
  }

  private dispatch(event: CallEvent, heard: string): void {
    if (!this.call) return;
    const p = this.p;
    const before = this.call.state;
    const { call, effects } = transition(this.call, event, {
      elder: p.elder.addressAs, familyName: p.contacts.family.name, canTakePhotos: p.elder.canTakePhotos, medicines: p.medicines,
    });
    this.call = call;
    if (event.type === 'reply') {
      const done = effects.filter((e) => e.type !== 'say' && e.type !== 'end').map((e) => e.type);
      this.rec.decision({
        heard, route: effects.some((e) => e.type === 'deliberate') ? 'deliberate' : 'habit', intent: event.lowConfidence ? 'LOW_CONFIDENCE' : event.intent.intent,
        chosen: `${before} → ${call.state}${done.length ? ` (${done.join(', ')})` : ''}`,
        options: ['Confirm taken', 'Wait', 'Call back later', 'Ask again', 'Alert family'],
        contacted: effects.some((e) => e.type === 'alert') ? [p.contacts.family.name] : [],
      });
    }
    effects.forEach((e) => this.apply(e));
  }

  private apply(e: CallEffect): void {
    switch (e.type) {
      case 'say': return this.say(e.text, { slow: e.slow });
      case 'log': return this.logDose(e.doseId, e.status, e.note);
      case 'callback':
        this.db.update('dose', (all) => all.map((d) => (d.id === e.doseId ? { ...d, callbacks: d.callbacks + 1 } : d)));
        return this.rec.task({ kind: 'callback', due: this.now() + e.minutes * MINUTE, doseId: e.doseId });
      case 'alert': return this.doseAlert(e.doseId, e.reason);
      case 'stock_out': return this.setStock(e.medicineId, 0);
      case 'stock_count': return this.setStock(e.medicineId, e.count);
      case 'unanswered': return this.unanswered(e.doseIds);
      case 'deliberate': return this.deliberate(e.text);
      case 'end': {
        const outcome = this.call?.state;
        if (this.call && FINAL_STATES.includes(this.call.state)) this.call = null;
        if (outcome === 'DONE' || outcome === 'CALLBACK_SCHEDULED') this.askLearningQuestion();
        else this.context = 'chat';
        return;
      }
    }
  }

  medName(id: string): string { return this.p.medicines.find((m) => m.id === id)?.name ?? id; }

  private logDose(doseId: string, status: Dose['status'], note?: string): void {
    const seq = this.rec.nextSeq();
    const now = this.now();
    const heard = this.call?.doses.some((d) => d.doseId === doseId) ? this.lastHeard : '';
    this.db.update('dose', (all) => all.map((d) => (d.id === doseId
      ? { ...d, status, note, transcript: heard, confirmedAt: status === 'taken' ? now : undefined, takenSeq: status === 'taken' ? seq : undefined }
      : d)));
    const d = this.db.get('dose').find((x) => x.id === doseId)!;
    this.rec.episode(`dose_${status}` as 'dose_taken', `${this.medName(d.medicineId)} (${d.slot}) ${status}`);
    if (status === 'taken') this.checkStock(d.medicineId);
  }

  private markMissed(doseId: string, note: string): void {
    this.logDose(doseId, 'missed', note);
    this.doseAlert(doseId, 'missed');
  }

  /** Not answered: ring once more after 10 simulated minutes, then log it as missed. */
  private unanswered(doseIds: string[], wasRinging = true): void {
    if (!wasRinging) this.note = 'Call ended.';
    for (const id of doseIds) {
      if (this.ringing) this.db.update('dose', (all) => all.map((d) => (d.id === id ? { ...d, attempts: d.attempts + 1 } : d)));
      const d = this.db.get('dose').find((x) => x.id === id);
      if (!d || d.status !== 'pending') continue;
      if (d.attempts < 2) this.rec.task({ kind: 'ring_again', due: this.now() + RING_AGAIN_MIN * MINUTE, doseId: id });
      else this.markMissed(id, 'Not answered twice');
    }
  }

  private doseAlert(doseId: string, reason: 'unsure' | 'unclear' | 'missed' | 'stock_out'): void {
    const d = this.db.get('dose').find((x) => x.id === doseId)!;
    const what = `${this.medName(d.medicineId)} (${d.slot})`;
    const who = this.p.elder.addressAs;
    const text = {
      unsure: [`${who} is not sure about a dose`, `${who} does not remember whether the ${what} dose was taken. Please check the pill box. Saathi will not prompt it again.`],
      unclear: [`Unclear reply for ${what}`, `Saathi could not understand ${who} about the ${what} dose. Please call and check before any dose is taken.`],
      missed: [`Missed dose: ${what}`, `${who} has not confirmed the ${what} dose.${d.note ? ` ${d.note}.` : ''}`],
      stock_out: [`${this.medName(d.medicineId)} has run out`, `${who} says the ${this.medName(d.medicineId)} medicine is finished. Please refill it.`],
    }[reason];
    this.rec.alert('urgent', text[0], text[1]);
  }

  setStock(medicineId: string, count: number): void {
    const seq = this.rec.nextSeq();
    this.db.update('stock', (all) => [...all.filter((s) => s.medicineId !== medicineId), { medicineId, count, seq }]);
    this.rec.episode('stock', `${this.medName(medicineId)} stock counted: ${count}`);
    this.checkStock(medicineId);
  }

  private checkStock(medicineId: string): void {
    const med = this.p.medicines.find((m) => m.id === medicineId);
    const record = this.db.get('stock').find((s) => s.medicineId === medicineId);
    if (!med || !record || record.lowAlerted) return;
    const left = stockLeft(med, record, this.db.get('dose'));
    if (left > LOW_STOCK) return;
    this.db.update('stock', (all) => all.map((s) => (s.medicineId === medicineId ? { ...s, lowAlerted: true } : s)));
    this.rec.alert('info', `${med.name} medicine is running low`, `Only ${left} ${med.unit === 'goli' ? 'tablets' : 'capsules'} of ${med.name} left. Please arrange a refill.`);
  }

  /** A photo of the medicine strip, for elders who can take one. */
  stripPhoto(dataUrl: string): void {
    const medicineId = this.call?.doses[this.call.index]?.medicineId;
    this.db.update('photo', (all) => [...all.filter((x) => x.kind !== 'strip').concat({ id: `strip-${this.now()}`, ts: this.now(), kind: 'strip', medicineId, dataUrl })]);
    this.rec.alert('info', 'New strip photo', `${this.p.elder.addressAs} sent a photo of a medicine strip. Please update the stock count.`);
    this.newTurn();
    this.dispatch({ type: 'photo' }, '');
    this.emit();
  }

  // ---------- listening ----------
  private openConversation(): void {
    this.followUpUntil = this.realNow() + FOLLOW_UP_MS;
    this.context = 'chat';
  }

  silence(): void {
    this.newTurn();
    if (this.care.phase) this.care.silence();
    else if (this.question) {
      if (this.question.retried) this.question = null;
      else { this.question.retried = true; this.say(this.question.text, { slow: true }); }
    }
    else if (this.inCall) this.dispatch({ type: 'silence' }, '');
    this.emit();
  }

  /** Decide whether something heard is for Saathi at all; ignored speech is never stored. */
  hear(u: Utterance): void {
    const wakeWord = this.p.settings.wakeWord;
    const afterWake = [u.text, ...u.alternatives].map((t) => stripWakeWord(t, wakeWord)).find((t) => t !== null) ?? null;

    const threshold = this.p.settings.confidenceThreshold;
    const lowConfidence = u.confidence > 0 && u.confidence < threshold;
    const distress = worstDistress([u.text, ...u.alternatives]);

    // Reflex route: distress is acted on at any time, without the wake word.
    if (this.alertLevel === 'emergency') {
      if (distress) { this.newTurn(); this.rec.transcript('amma', u.text, 'distress'); }
      this.care.reassure(!!distress);
    } else if (distress && (!this.care.phase || (distress.severity === 'severe' && !lowConfidence))) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'distress');
      this.pauseCall();
      this.question = null;
      this.care.start(distress, u.text, lowConfidence);
    } else if (this.care.phase) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'distress');
      this.care.reply(u.text, lowConfidence);
    } else if (this.question) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'dose');
      this.answerQuestion(afterWake ?? u.text, lowConfidence);
    } else if (this.call) {
      if (this.ringing) {
        // A voice-only user can answer by saying "haan" or the wake word.
        if (afterWake !== null || parseYesNo(u.text) === 'yes') return this.answer();
        return this.ignore();
      }
      this.reply(u, afterWake ?? u.text);
    } else if (afterWake !== null || this.inConversation) {
      this.openConversation();
      this.newTurn();
      this.rec.transcript('amma', u.text, 'chat');
      this.converse(afterWake ?? u.text);
    } else return this.ignore();
    this.emit();
  }

  /** Something more important came up: put the unfinished doses aside and ring again later. */
  private pauseCall(): void {
    if (!this.call) return;
    const ids = this.call.doses.slice(this.ringing ? 0 : this.call.index).map((d) => d.doseId);
    for (const id of ids) {
      if (this.db.get('dose').find((d) => d.id === id)?.status === 'pending') {
        this.rec.task({ kind: 'ring_again', due: this.now() + CHECKBACK_MIN * MINUTE, doseId: id });
      }
    }
    this.call = null;
  }

  private ignore(): void {
    this.note = 'Not for Saathi (no wake word), so it was ignored.';
    this.emit();
  }

  private reply(u: Utterance, text: string): void {
    this.newTurn();
    this.rec.transcript('amma', u.text, 'dose');
    const dose = this.call!.doses[this.call!.index];
    // The dose table shows everything she said about this medicine, e.g. "haan le li · haan".
    this.lastHeard = this.heardFor === dose.doseId && this.lastHeard ? `${this.lastHeard} · ${u.text}` : u.text;
    this.heardFor = dose.doseId;
    const used = findUsedName(text);
    const med = this.p.medicines.find((m) => m.id === dose.medicineId)!;
    if (used && used !== normalize(med.description)) this.noteName(med.id, used, false, u.text);
    const intent = matchIntent(text);
    const yesNo = parseYesNo(text);
    const threshold = this.p.settings.confidenceThreshold;
    // Chrome reports 0 for "unknown": then trust the strength of the intent match instead.
    const lowConfidence = u.confidence > 0 ? u.confidence < threshold : intent.intent !== 'UNKNOWN' && intent.score < 0.6;
    this.dispatch({ type: 'reply', intent, yesNo, lowConfidence, number: parseNumber(text), text }, u.text);
  }

  /** Open conversation after the wake word. */
  protected converse(text: string): void {
    const norm = normalize(text);
    if (!norm) return this.say(`Haan ${this.p.elder.addressAs}, boliye.`);
    const named = parseNameStatement(text);
    const namedMed = named && this.p.medicines.find((m) => m.purpose === named.purpose);
    if (named && namedMed) {
      this.noteName(namedMed.id, named.name, true, text);
      this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_NAME', chosen: `Remember she calls the ${namedMed.name} medicine "${named.name}"` });
      return this.say(`Theek hai, ${this.p.elder.addressAs}. Yaad rakhungi.`);
    }
    const routine = parseRoutine(text, this.now());
    if (routine) {
      this.say(`Theek hai, ${this.p.elder.addressAs}.`);
      return this.logRoutine(routine.anchor, routine.time, text);
    }
    const intent = matchIntent(text);
    if (intent.intent === 'WHICH_PILL') {
      // With no purpose named, describe the next medicine due.
      const next = this.db.get('dose').filter((d) => d.status === 'pending').sort((a, b) => a.scheduled - b.scheduled)[0];
      const purpose = intent.extracted.purpose;
      const med = this.p.medicines.find((m) => (purpose ? m.purpose === purpose : m.id === next?.medicineId));
      if (med) {
        this.rec.decision({ heard: text, route: 'habit', intent: 'WHICH_PILL', chosen: `Describe the ${med.name} medicine` });
        return this.say(describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value));
      }
    }
    if (intent.intent === 'STOCK_OUT') {
      this.rec.alert('urgent', 'A medicine has run out', `${this.p.elder.addressAs} said: "${text}"`);
      this.rec.decision({ heard: text, route: 'habit', intent: 'STOCK_OUT', chosen: 'Alert the family', contacted: [this.p.contacts.family.name] });
      return this.say(`Theek hai. Main ${this.p.contacts.family.name} ko batati hoon.`);
    }
    this.deliberate(text);
  }

  /** Deliberate route: ask the LLM if there is one, otherwise use the safe scripted line. */
  private deliberate(text: string): void {
    if (!this.llm || this.aiStatus === 'key_not_set') return this.fallback(text, this.llm ? 'AI key not set' : 'No AI route');
    const turn = this.turn;
    this.thinking = true;
    const request = buildRequest(this.p, this.db.get('belief'), this.db.get('transcript').slice(0, -1), text);
    void this.llm(request).catch((): LlmResponse => ({ status: 'error' })).then((response) => {
      this.thinking = false;
      // Something else happened while we waited (a new reply, an emergency): drop the answer.
      if (this.turn !== turn || this.alertLevel === 'emergency') return this.emit();
      this.turnOpen = false;
      if (response.status === 'key_not_set') this.aiStatus = 'key_not_set';
      if (response.status === 'ok' && response.reply) this.act(text, response);
      else this.fallback(text, response.status === 'key_not_set' ? 'AI key not set' : 'The AI route failed');
      this.turn++;
      this.emit();
    });
  }

  private fallback(text: string, why: string): void {
    this.rec.decision({ heard: text, route: 'deliberate', intent: 'UNKNOWN', chosen: `${why}: use the safe scripted reply` });
    this.say(FALLBACK_LINE);
  }

  /** Nothing the LLM returns is spoken or done before the guardrails have passed it. */
  private act(heard: string, r: LlmResponse): void {
    const p = this.p;
    const family = p.contacts.family.name;
    const params = r.params ?? {};
    const { allowed, checks } = vetReply(r, p);
    this.rec.decision({
      heard, route: 'deliberate', intent: `LLM_${(r.action ?? 'none').toUpperCase()}`, guardrails: checks,
      options: ['Speak and act', 'Suggest nothing and tell the family'],
      chosen: allowed ? `${r.action}: ${r.reply}` : 'Suggest nothing, alert the family', contacted: allowed && r.action !== 'alert_family' ? [] : [family],
    });
    if (!allowed) {
      this.rec.alert('urgent', 'An AI reply was blocked', `Saathi did not say: "${r.reply}". ${checks.filter((c) => !c.passed).map((c) => c.detail).join('; ')}`);
      return this.say(`Main ${family} ko bata deti hoon.`);
    }
    const med = p.medicines.find((m) => m.purpose === params.purpose);
    switch (r.action) {
      case 'emergency':
        this.pauseCall();
        this.question = null;
        return this.care.emergency([params.symptom || 'a serious problem'], heard, 'deliberate');
      case 'comfort':
        this.pauseCall();
        return this.care.comfort(params.symptom ?? '', heard, 'deliberate');
      case 'answer_pill':
        // The description always comes from our records, never from the model.
        return this.say(med ? describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value) : FALLBACK_LINE);
      case 'log_routine': {
        this.say(r.reply!);
        const valid = ['breakfast', 'lunch', 'dinner', 'bath'].includes(params.anchor) && /^([01]\d|2[0-3]):[0-5]\d$/.test(params.time ?? '');
        if (valid) this.logRoutine(params.anchor as Anchor, params.time, heard);
        return;
      }
      case 'alert_family':
        this.rec.alert('urgent', `${p.elder.name} may need you`, `${p.elder.addressAs} said: "${heard}"`);
        return this.say(r.reply!);
      default:
        return this.say(r.reply!);
    }
  }
}
