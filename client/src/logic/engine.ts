import type { Db } from '../store/db';
import type { Dose, ProtectedItem, TranscriptLine } from '../store/types';
import { FOLLOW_UP_MS, stripWakeWord } from '../voice/listeningLoop';
import type { Utterance } from '../voice/recognizer';
import type { SayOptions } from '../voice/speaker';
import { anchorPhrase, describePill, FINAL_STATES, LOW_STOCK, startCall, transition, type Call, type CallDose, type CallEffect, type CallEvent } from './doseCall';
import { matchIntent, parseYesNo } from './intents';
import { normalize, parseNumber } from './normalize';
import { Records } from './records';
import { dueDoses, dueTasks, expiredDoses, RING_AGAIN_MIN, stockLeft, syncDoses } from './scheduler';
import { clockText, dateKey, MINUTE, partOfDay } from './time';

export const REPLY_TIMEOUT_MS = 8_000;
const TAKING_TIMEOUT_MS = 20_000;
const RING_TIMEOUT_MS = 30_000;
export const FALLBACK_LINE = 'Main samajh nahi paayi. Kya aap dawai ke baare mein pooch rahi hain?';

export interface Voice { say(text: string, opts?: SayOptions): void; stop(): void }

/** Saathi's brain: takes what was heard and what time it is, decides what to say and record. */
export class Saathi {
  readonly rec: Records;
  call: Call | null = null;
  lastLine = '';
  note = '';
  private ringStarted = { sim: 0, real: 0 };
  private followUpUntil = 0;
  private turn = 0;
  private context: TranscriptLine['context'] = 'chat';
  private listeners = new Set<() => void>();

  constructor(readonly db: Db, private voice: Voice, private realNow: () => number = Date.now) {
    this.rec = new Records(db, realNow);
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
  shouldListen(): boolean { return this.p.settings.homeListening || !!this.call || this.inConversation; }
  awaiting(): { turn: number; timeoutMs: number } | null {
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
    this.sync();
    const now = this.now();
    if (this.call && this.ringing && (now - this.ringStarted.sim >= RING_AGAIN_MIN * MINUTE || this.realNow() - this.ringStarted.real >= RING_TIMEOUT_MS)) {
      this.unanswered(this.call.doses.map((d) => d.doseId));
      this.call = null;
      this.emit();
    }
    for (const d of expiredDoses(this.db.get('dose'), this.db.get('task'), now)) this.markMissed(d.id, 'The time passed without a reminder being answered');
    if (this.call) return;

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
    if (this.call) return;
    const ids = new Set(doses.map((d) => d.id));
    this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, rung: true, status: 'pending' } : d)));
    const callDoses = doses.map((d) => this.callDose(this.db.get('dose').find((x) => x.id === d.id)!));
    this.call = startCall(callDoses);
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

  /** Demo panel: ring one medicine, or every medicine of one time slot. */
  triggerDose(selector: { medicineId?: string; slot?: string }): void {
    if (this.call) return;
    if (!this.p.activated) { this.note = 'Setup is not activated yet.'; return this.emit(); }
    this.sync();
    const today = this.db.get('dose').filter((d) => d.date === dateKey(this.now()))
      .filter((d) => (selector.slot ? d.slot === selector.slot : d.medicineId === selector.medicineId))
      .sort((a, b) => a.scheduled - b.scheduled);
    const open = today.filter((d) => d.status !== 'taken' && d.status !== 'unsure');
    const chosen = selector.slot ? open : open.slice(0, 1);
    if (!chosen.length) {
      this.note = 'No reminder: this dose is already taken or unsure.';
      this.rec.decision({ heard: 'Demo: trigger dose', route: 'habit', intent: 'REMINDER', chosen: 'Do not prompt a taken or unsure dose' });
      return this.emit();
    }
    this.ring(chosen, 'Demo: trigger dose now');
  }

  answer(): void {
    this.newTurn();
    if (this.ringing) {
      const ids = new Set(this.call!.doses.map((d) => d.doseId));
      this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, attempts: d.attempts + 1 } : d)));
      this.dispatch({ type: 'answer' }, '');
    } else if (!this.call) {
      this.openConversation();
      this.say(`Haan ${this.p.elder.addressAs}, boliye.`);
    }
    this.emit();
  }

  end(): void {
    this.voice.stop();
    this.newTurn();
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
      case 'end':
        if (this.call && FINAL_STATES.includes(this.call.state)) this.call = null;
        this.context = 'chat';
        return;
    }
  }

  medName(id: string): string { return this.p.medicines.find((m) => m.id === id)?.name ?? id; }

  private logDose(doseId: string, status: Dose['status'], note?: string): void {
    const seq = this.rec.nextSeq();
    const now = this.now();
    const heard = this.call ? this.lastHeard : '';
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
    if (this.inCall) this.dispatch({ type: 'silence' }, '');
    this.emit();
  }

  /** Decide whether something heard is for Saathi at all; ignored speech is never stored. */
  hear(u: Utterance): void {
    const wakeWord = this.p.settings.wakeWord;
    const afterWake = [u.text, ...u.alternatives].map((t) => stripWakeWord(t, wakeWord)).find((t) => t !== null) ?? null;

    if (this.call) {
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

  private ignore(): void {
    this.note = 'Not for Saathi (no wake word), so it was ignored.';
    this.emit();
  }

  private reply(u: Utterance, text: string): void {
    this.newTurn();
    this.rec.transcript('amma', u.text, 'dose');
    this.lastHeard = u.text;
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
    const intent = matchIntent(text);
    if (intent.intent === 'WHICH_PILL' && intent.extracted.purpose) {
      const med = this.p.medicines.find((m) => m.purpose === intent.extracted.purpose);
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

  protected deliberate(text: string): void {
    this.rec.decision({ heard: text, route: 'deliberate', intent: 'UNKNOWN', chosen: 'Use the safe scripted reply' });
    this.say(FALLBACK_LINE);
  }
}
