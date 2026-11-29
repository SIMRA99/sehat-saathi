import type { Db } from '../store/db';
import type { Anchor, Approval, ApprovalPayload, Consult, ConsultChoice, ConsultKind, Dose, HealthFieldKey, MemorySource, ProtectedItem, TranscriptLine } from '../store/types';
import { canRemindNow, deadline, FOLLOW_UP_MIN, isHighRisk, isMedicalQuestion } from './dosePolicy';
import { FOLLOW_UP_MS, stripWakeWord } from '../voice/listeningLoop';
import type { Utterance } from '../voice/recognizer';
import type { SayOptions } from '../voice/speaker';
import { runAgentLoop, type AgentLoopOutcome } from './agent';
import { Care } from './care';
import { buildRequest, vetReply, type LlmCall, type LlmResponse } from './deliberate';
import { cleanName, consolidate, findUsedName, learningDay, LEARNING_DAYS, parseNameStatement, type BeliefChange } from './consolidation';
import { detectBpReading, detectElderHealthChange, isAskingAllowedFoods, syncHealthBeliefs } from './healthMemory';
import type { PhotoExtraction } from './photoRead';
import { checkQuestion, parseTimeAnswer, questionBank, recheckDays, type Question } from './learning';
import { worstDistress } from './distress';
import { CHECKBACK_MIN } from './escalation';
import { allPassed, checkCombination, checkDoseStatus, checkSuggestion, guard } from './guardrails';
import { anchorPhrase, describePill, FINAL_STATES, LOW_STOCK, PURPOSE_LABEL, PURPOSE_LABEL_KN, startCall, transition, type Call, type CallDose, type CallEffect, type CallEvent } from './doseCall';
import { extractPurpose, matchIntent, NEGATED_TAKEN, parseYesNo } from './intents';
import { findPhrase, normalize, parseNumber } from './normalize';
import { newId, Records } from './records';
import { ANCHORS, parseRoutine, planRoutineShift, withReminder } from './routine';
import { dailySummary } from './summary';
import { dueDoses, dueTasks, expiredDoses, RING_AGAIN_MIN, stockLeft, syncDoses } from './scheduler';
import { clockText, dateKey, DAY, hhmm, MINUTE, minutesOf, partOfDay } from './time';

export const REPLY_TIMEOUT_MS = 8_000;
const RING_TIMEOUT_MS = 30_000;
export const FALLBACK_LINE = 'Main samajh nahi paayi. Kya aap dawai ke baare mein pooch rahi hain?';
export const FALLBACK_LINE_KN = 'ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನೀವು ಮಾತ್ರೆಯ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಾ?';
const CONSULT_OPTIONS: Record<ConsultKind, ConsultChoice[]> = {
  unsure: ['skip', 'take_now', 'will_call'], late: ['skip', 'take_now', 'will_call'], record_conflict: ['skip', 'take_now', 'will_call'],
  question: ['will_call'], blocked: ['will_call'],
};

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
  aiProvider: 'openai' | 'anthropic' | 'azure' | null = null;
  photoSuggestions: Record<string, PhotoExtraction> = {};
  /** waiting for the AI route to answer */
  thinking = false;
  private ringStarted = { sim: 0, real: 0 };
  private followUpUntil = 0;
  private turn = 0;
  private context: TranscriptLine['context'] = 'chat';
  private listeners = new Set<() => void>();

  constructor(
    readonly db: Db,
    private voice: Voice,
    private realNow: () => number = Date.now,
    private llm?: LlmCall,
    private agentOpts: { timeoutMs?: number; maxSteps?: number } = {},
  ) {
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
    if (s === 'WAIT_REPLY' || s === 'CONFIRM' || s === 'BOX_CHECK' || s === 'STOCK_ASK') return { turn: this.turn, timeoutMs: REPLY_TIMEOUT_MS };
    return null;
  }
  /** Saathi finished talking: the 15-second follow-up window starts now. */
  spoke(): void { if (this.followUpUntil) this.followUpUntil = this.realNow() + FOLLOW_UP_MS; }

  say(text: string, opts: SayOptions = {}): void {
    this.lastLine = this.turnOpen ? `${this.lastLine} ${text}` : text;
    this.turnOpen = true;
    this.rec.transcript('saathi', text, this.context);
    this.voice.say(text, { lang: this.p.elder.language, ...opts });
  }
  private get kn(): boolean { return this.p.elder.language === 'kn-IN'; }
  private aiEnabled(): boolean { return Boolean(this.llm && this.aiStatus !== 'key_not_set'); }

  private isDoseLowConfidence(u: Utterance, text: string): boolean {
    const intent = matchIntent(text);
    const threshold = this.p.settings.confidenceThreshold;
    // Chrome reports 0 for "unknown": then trust the strength of the intent match instead.
    return u.confidence > 0 ? u.confidence < threshold : intent.intent !== 'UNKNOWN' && intent.score < 0.6;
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
    if (this.relayConsults()) return;

    const tasks = dueTasks(this.db.get('task'), now).filter((t) => t.kind === 'callback' || t.kind === 'ring_again' || t.kind === 'follow_up');
    if (tasks.length) {
      const ids = new Set(tasks.map((t) => t.id));
      this.rec.finishTasks((t) => ids.has(t.id));
      const followUps = new Set(tasks.filter((t) => t.kind === 'follow_up').map((t) => t.doseId));
      const doses = this.db.get('dose').filter((d) => d.status === 'pending' && tasks.some((t) => t.doseId === d.id));
      const kind = followUps.size ? '10-minute check' : 'Callback';
      if (doses.length) return this.ring(doses, `${kind} due at ${clockText(now)}`, followUps);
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
  private callDose(d: Dose, followUp = false): CallDose {
    const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
    const slot = med.schedule.find((s) => s.time === d.slot);
    const learned = this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value;
    return {
      doseId: d.id, medicineId: med.id, name: learned ?? med.description, anchorPhrase: anchorPhrase(slot?.anchor ?? '', this.p.elder.language),
      unit: med.unit, partOfDay: partOfDay(d.slot), callbacks: d.callbacks,
      stock: stockLeft(med, this.db.get('stock').find((s) => s.medicineId === med.id), this.db.get('dose')),
      deadline: deadline(med, d), highRisk: isHighRisk(med), followUp, followUps: d.followUps ?? 0,
    };
  }

  ring(doses: Dose[], reason: string, followUps = new Set<string | undefined>()): void {
    if (this.call || this.alertLevel === 'emergency') return;
    doses = doses.filter((d) => this.p.medicines.some((m) => m.id === d.medicineId));
    const safe = doses.filter((d) => this.safeToRemind(d, doses));
    if (!safe.length) return this.emit();
    doses = safe;
    const ids = new Set(doses.map((d) => d.id));
    this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, rung: true, status: 'pending' } : d)));
    const callDoses = doses.map((d) => this.callDose(this.db.get('dose').find((x) => x.id === d.id)!, followUps.has(d.id)));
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

  /** Sync health fields into versioned long-term memory (`belief`) with source and date. */
  syncHealthMemory(source: MemorySource = 'family', episodeIds: string[] = []): void {
    const next = syncHealthBeliefs(this.p, this.db.get('belief'), source, this.now(), episodeIds);
    if (JSON.stringify(next) !== JSON.stringify(this.db.get('belief'))) {
      this.db.set('belief', next, source === 'elder' ? 'saathi' : 'family');
    }
  }

  /** Propose a change to an unused health field. Old value stays live until family approves. */
  proposeHealthChange(input: {
    field: HealthFieldKey;
    fromValue: string;
    toValue: string;
    reason: string;
    payload: ApprovalPayload;
    source: 'elder' | 'ai';
    photoId?: string;
    medicineId?: string;
  }): Approval {
    const entry: Approval = {
      id: newId(),
      ts: this.now(),
      kind: 'health',
      medicineId: input.medicineId ?? '',
      slot: '',
      to: input.toValue,
      reason: input.reason,
      status: 'pending',
      field: input.field,
      fromValue: input.fromValue,
      toValue: input.toValue,
      payload: input.payload,
      source: input.source,
      photoId: input.photoId,
    };
    this.db.update('approval', (all) => [
      ...all.filter((x) => !(x.status === 'pending' && x.kind === 'health' && x.field === input.field && x.medicineId === entry.medicineId)),
      entry,
    ]);
    this.rec.episode('note', `Pending ${input.field} change (${input.source}): ${input.fromValue} → ${input.toValue}`);
    this.rec.alert('info', 'Health detail change needs approval', `${input.reason}. Suggested: ${input.fromValue} → ${input.toValue}.`);
    this.rec.decision({
      heard: input.reason,
      route: input.source === 'ai' ? 'deliberate' : 'habit',
      intent: input.source === 'ai' ? 'AI_PHOTO_SUGGESTION' : 'HEALTH_CHANGE_PROPOSED',
      chosen: `Keep old ${input.field} (${input.fromValue}) and ask ${this.p.contacts.family.name}`,
      contacted: [this.p.contacts.family.name],
    });
    this.emit();
    return entry;
  }

  /** Create pending suggestions from validated AI photo output. Never touches medicines, doses, or schedules. */
  proposeAiPhotoChanges(photoId: string, extracted: PhotoExtraction, current: ProtectedItem = this.p): Approval[] {
    this.photoSuggestions[photoId] = extracted;
    const created: Approval[] = [];
    const curAllowed = (current.elder.allowed ?? []).map((x) => x.trim()).filter(Boolean);
    const additions = extracted.allowedFoods
      .map((x) => x.trim())
      .filter((x) => x && !curAllowed.some((a) => normalize(a) === normalize(x)));
    if (additions.length) {
      const nextAllowed = [...curAllowed, ...additions];
      created.push(this.proposeHealthChange({
        field: 'allowed',
        fromValue: curAllowed.join(', ') || 'None',
        toValue: nextAllowed.join(', '),
        reason: 'Suggested from AI photo reading',
        payload: { allowed: nextAllowed },
        source: 'ai',
        photoId,
      }));
    }
    if (extracted.hasBpMachine !== null && extracted.hasBpMachine !== Boolean(current.elder.hasBpMachine)) {
      created.push(this.proposeHealthChange({
        field: 'hasBpMachine',
        fromValue: current.elder.hasBpMachine ? 'Yes' : 'No',
        toValue: extracted.hasBpMachine ? 'Yes' : 'No',
        reason: 'Suggested from AI photo reading',
        payload: { hasBpMachine: extracted.hasBpMachine },
        source: 'ai',
        photoId,
      }));
    }
    this.emit();
    return created;
  }

  decideApproval(id: string, approve: boolean): void {
    const a = this.db.get('approval').find((x) => x.id === id);
    if (!a || a.status !== 'pending') return;
    this.db.update('approval', (all) => all.map((x) => (x.id === id ? { ...x, status: approve ? 'approved' : 'rejected' } : x)), 'family');
    if (a.kind === 'health') {
      if (approve && a.payload) {
        const payload = a.payload;
        this.db.update('protected_item', (draft) => {
          if (payload.allowed !== undefined) draft.elder.allowed = payload.allowed;
          if (payload.hasBpMachine !== undefined) draft.elder.hasBpMachine = payload.hasBpMachine;
          if (payload.proofPhotoIds !== undefined) draft.elder.proofPhotoIds = payload.proofPhotoIds;
          if (payload.prescriptionPhotoId !== undefined) draft.prescriptionPhotoId = payload.prescriptionPhotoId || undefined;
          if (payload.tabletPhotoId !== undefined && payload.medicineId) {
            const med = draft.medicines.find((m) => m.id === payload.medicineId);
            if (med) med.photoId = payload.tabletPhotoId || undefined;
          }
        }, 'family');
        const ep = this.rec.episode('correction', `Family approved ${a.field}: ${a.toValue ?? a.to}`);
        this.syncHealthMemory(a.source ?? 'family', [ep.id]);
      }
      this.rec.decision({
        heard: '(family)',
        route: 'habit',
        intent: 'APPROVAL',
        chosen: approve
          ? `Family approved (${a.source ?? 'family'}): ${a.field} → ${a.toValue ?? a.to}`
          : `Family rejected: keep ${a.field} as ${a.fromValue ?? 'old value'}`,
      });
      this.emit();
      return;
    }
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
    if (this.learningDay > LEARNING_DAYS) return this.askBeliefCheck();
    const bank = questionBank(this.p.medicines, this.p.elder.language);
    if (!bank.length) return;
    const { learnIndex } = this.db.get('state');
    this.db.update('state', (s) => { s.learnIndex++; });
    this.question = { ...bank[learnIndex % bank.length] };
    this.context = 'dose';
    this.say(this.question.text);
  }

  /** After the learning week: re-check one belief that is due, at 1, 3, 7, 14 and then every 30 days. */
  private askBeliefCheck(): void {
    const now = this.now();
    const due = this.db.get('belief').filter((b) => (b.key.startsWith('routine.') || b.key.startsWith('name.')) && b.next_check <= now).sort((a, b) => a.next_check - b.next_check)
      .map((b) => ({ key: `check.${b.key}`, text: checkQuestion(b, this.p.medicines, this.p.elder.language) })).find((q): q is Question => !!q.text);
    if (!due) return;
    this.question = due;
    this.context = 'dose';
    this.say(due.text);
  }

  private answerBeliefCheck(key: string, text: string, lowConfidence: boolean): void {
    const yesNo = lowConfidence ? null : parseYesNo(text);
    const now = this.now();
    this.db.update('belief', (all) => all.map((b) => {
      if (b.key !== key) return b;
      if (yesNo !== 'yes') return { ...b, checks: 0, next_check: now + DAY, confidence: yesNo === 'no' ? Math.max(0.1, b.confidence - 0.3) : b.confidence };
      const checks = (b.checks ?? 0) + 1;
      return { ...b, checks, confidence: Math.min(1, b.confidence + 0.1), next_check: now + recheckDays(checks) * DAY };
    }));
    this.rec.decision({
      heard: text, route: 'habit', intent: 'BELIEF_CHECK',
      chosen: yesNo === 'yes' ? `Confirmed ${key}` : yesNo === 'no' ? `She says ${key} is wrong: ask again` : `No clear answer about ${key}: check again tomorrow`,
    });
    // "No" leads straight to the open question, so she can give the right answer.
    const open = yesNo === 'no' ? questionBank(this.p.medicines, this.p.elder.language).find((q) => q.key === key) : undefined;
    if (open) { this.question = { ...open }; return this.say(open.text); }
    this.say(
      yesNo === 'yes'
        ? (this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : 'Theek hai, dhanyavaad.')
        : (this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.p.elder.addressAs}.` : `Koi baat nahi, ${this.p.elder.addressAs}.`),
    );
  }

  private answerQuestion(text: string, lowConfidence: boolean): void {
    const q = this.question!;
    this.question = null;
    if (q.key.startsWith('check.')) return this.answerBeliefCheck(q.key.slice(6), text, lowConfidence);
    const [kind, id] = q.key.split('.');
    const time = kind === 'routine' && !lowConfidence ? parseTimeAnswer(text, id as Anchor) : null;
    const name = kind === 'name' && !lowConfidence ? parseNameStatement(text)?.name ?? cleanName(text) : null;
    if (!time && !name) return this.say(this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.p.elder.addressAs}.` : `Koi baat nahi, ${this.p.elder.addressAs}.`);
    this.say(this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : 'Theek hai, dhanyavaad.');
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
    const now = this.now();
    const e = this.rec.episode('correction', `Family corrected ${key} to ${value}`, { data: { key, value } });
    this.db.update('belief', (all) => [
      ...all.filter((b) => b.key !== key),
      { key, value, confidence: 1, evidence_episode_ids: [e.id], next_check: now + 24 * 60 * MINUTE, source: 'family', date: dateKey(now), ts: now },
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
      this.say(this.kn ? `ಹೇಳಿ ${this.p.elder.addressAs}.` : `Haan ${this.p.elder.addressAs}, boliye.`);
    }
    this.emit();
  }

  /** Drop everything in progress, e.g. before the data is replaced. */
  forget(): void {
    this.voice.stop();
    this.call = null;
    this.question = null;
    this.care.phase = null;
    this.photoSuggestions = {};
    this.followUpUntil = 0;
    this.lastLine = '';
    this.note = '';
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
      elder: p.elder.addressAs, familyName: p.contacts.family.name, canTakePhotos: p.elder.canTakePhotos, medicines: p.medicines, now: this.now(), language: p.elder.language,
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
      case 'follow_up':
        this.db.update('dose', (all) => all.map((d) => (d.id === e.doseId ? { ...d, followUps: (d.followUps ?? 0) + 1 } : d)));
        return this.rec.task({ kind: 'follow_up', due: this.now() + e.minutes * MINUTE, doseId: e.doseId });
      case 'consult': return this.consultDose(e.doseId, e.reason, this.lastHeard);
      case 'incident': {
        const d = this.db.get('dose').find((x) => x.id === e.doseId)!;
        const what = `${this.medName(d.medicineId)} (${d.slot})`;
        this.rec.episode('forgot', `Forgot to take ${what}`);
        this.rec.alert('info', `${this.p.elder.addressAs} forgot the ${what} dose`, `She said she forgot. Saathi reminded her and will check again in ${FOLLOW_UP_MIN} minutes, if it is still inside the doctor's window. Otherwise you will be asked what to do.`);
        return;
      }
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
      if (this.ringing) this.db.update('dose', (all) => all.map((d) => (d.id === id ? { ...d, attempts: d.attempts + 1, missedRings: (d.missedRings ?? 0) + 1 } : d)));
      const d = this.db.get('dose').find((x) => x.id === id);
      if (!d || d.status !== 'pending') continue;
      // Two rings nobody answered: missed. A ring she answered earlier doesn't count towards this.
      if ((d.missedRings ?? d.attempts) < 2) this.rec.task({ kind: 'ring_again', due: this.now() + RING_AGAIN_MIN * MINUTE, doseId: id });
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

  // ---------- asking the family ----------
  /** One line naming a dose for her: "BP ki chhoti safed gol goli". */
  private spokenDose(medicineId: string): string {
    const m = this.p.medicines.find((x) => x.id === medicineId);
    if (!m) return this.kn ? 'ಮಾತ್ರೆ' : 'dawai';
    const learned = this.db.get('belief').find((b) => b.key === `name.${m.id}`)?.value;
    if (this.kn) return `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ${learned ?? m.description}`;
    return `${PURPOSE_LABEL[m.purpose] ?? m.name} ki ${learned ?? m.description}`;
  }

  private openConsult(kind: ConsultKind, summary: string, heard: string, doseId?: string): Consult {
    const c: Consult = { id: newId(), ts: this.now(), kind, doseId, heard, summary, options: CONSULT_OPTIONS[kind], status: 'open' };
    this.db.update('consult', (all) => [...all, c].slice(-100));
    this.rec.episode('consult', `Asked the family: ${summary}`);
    this.rec.alert('urgent', `Decision needed: ${summary}`, `${this.p.elder.addressAs} said: "${heard || '(nothing)'}". Saathi has not given her any instruction and is waiting for your answer on the dashboard.`);
    return c;
  }

  /** A dose Saathi will not decide on alone. */
  consultDose(doseId: string, reason: 'unsure' | 'late' | 'record_conflict', heard: string): void {
    const d = this.db.get('dose').find((x) => x.id === doseId);
    if (!d) return;
    const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
    const who = this.p.elder.addressAs;
    const what = `the ${med.name} dose due at ${d.slot}`;
    const summary = {
      unsure: `${who} is not sure whether she took ${what}`,
      late: `${who} has not taken ${what}, and it is now past the doctor's ±${med.flexMin} min window`,
      record_conflict: `${who} says she has not taken ${what}, but Saathi's record says it was taken`,
    }[reason];
    this.openConsult(reason, summary, heard, doseId);
    this.rec.decision({
      heard, route: 'habit', intent: `CONSULT_${reason.toUpperCase()}`,
      guardrails: [
        canRemindNow(med, d, this.now()).checks[1],
        { rule: 'Extra-dose risk', passed: !isHighRisk(med), detail: `${med.name}: ${med.extraDoseRisk ?? 'unknown'}` },
        { rule: 'Never guess about a dose', passed: false, detail: 'Not enough information to decide safely' },
      ],
      options: ['Tell her to take it', 'Tell her to skip it', 'Ask the family'],
      chosen: 'Give no instruction, ask the family', contacted: [this.p.contacts.family.name],
    });
  }

  /** A health question Saathi must not answer. */
  private consultQuestion(heard: string, kind: 'question' | 'blocked' = 'question', why = 'A question about medicines or health'): void {
    const family = this.p.contacts.family.name;
    this.openConsult(kind, `${this.p.elder.addressAs} asked: "${heard}"`, heard);
    this.rec.decision({
      heard, route: kind === 'blocked' ? 'deliberate' : 'habit', intent: 'ASK_FAMILY',
      guardrails: [{ rule: 'No medical advice', passed: false, detail: why }],
      options: ['Answer it', 'Ask the family'], chosen: 'Do not answer; ask the family', contacted: [family],
    });
    this.say(
      this.kn
        ? `ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು ${family} ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.`
        : `Yeh sawaal main ${family} se poochti hoon. Woh aapko batayenge.`,
    );
  }

  /** The family answered on the dashboard. */
  answerConsult(id: string, answer: { choice?: ConsultChoice; text?: string }): void {
    const c = this.db.get('consult').find((x) => x.id === id);
    if (!c || c.status !== 'open' || (!answer.choice && !answer.text?.trim())) return;
    this.db.update('consult', (all) => all.map((x) => (x.id === id ? { ...x, status: 'answered', answer: { ...answer, text: answer.text?.trim() || undefined, ts: this.now() } } : x)), 'family');
    this.db.update('alert', (all) => all.map((a) => (a.title === `Decision needed: ${c.summary}` ? { ...a, acknowledged: true } : a)));
    this.relayConsults();
    this.emit();
  }

  /** Pass one family answer on to her, when she isn't in the middle of something. Returns true if it spoke. */
  private relayConsults(): boolean {
    if (this.call || this.question || this.care.phase || this.alertLevel === 'emergency') return false;
    const c = this.db.get('consult').find((x) => x.status === 'answered' && !x.relayed);
    if (!c) return false;
    this.db.update('consult', (all) => all.map((x) => (x.id === c.id ? { ...x, relayed: true } : x)));
    const family = this.p.contacts.family.name;
    const who = this.p.elder.addressAs;
    const dose = c.doseId ? this.db.get('dose').find((d) => d.id === c.doseId) : undefined;
    const name = dose ? this.spokenDose(dose.medicineId) : (this.kn ? 'ಮಾತ್ರೆ' : 'dawai');
    this.newTurn();
    this.context = 'chat';
    const choice = c.answer?.choice;
    if (choice === 'take_now' && dose) {
      // The family's decision, passed on in their name. Saathi checks back as usual.
      this.db.update('dose', (all) => all.map((d) => (d.id === dose.id ? { ...d, status: 'pending', rung: true, note: `${family} said: take it now`, followUps: 0, missedRings: 0 } : d)));
      this.rec.task({ kind: 'follow_up', due: this.now() + FOLLOW_UP_MIN * MINUTE, doseId: dose.id });
      this.say(this.kn ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ${name} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.` : `${who}, ${family} ne kaha hai: ${name} abhi le lijiye.`);
      this.say(this.kn ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : `Main ${FOLLOW_UP_MIN} minute baad poochungi.`);
    } else if (choice === 'skip' && dose) {
      if (dose.status !== 'taken') this.logDose(dose.id, 'missed', `${family} said: skip this dose`);
      this.say(
        this.kn
          ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ಈ ಬಾರಿ ${name} ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ. ಮುಂದಿನ ಮಾತ್ರೆ ಅದರ ಸಮಯಕ್ಕೆ.`
          : `${who}, ${family} ne kaha hai: is baar ${name} mat lijiye. Agli dawai apne samay par.`,
      );
    } else if (choice === 'will_call') {
      this.say(this.kn ? `${who}, ${family} ಅವರು ನಿಮಗೆ ಈಗ ಫೋನ್ ಮಾಡುತ್ತಾರೆ.` : `${who}, ${family} aapko abhi phone karenge.`);
    }
    if (c.answer?.text) this.say(this.kn ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ${c.answer.text}` : `${who}, ${family} ne kaha hai: ${c.answer.text}`);
    this.rec.episode('note', `Passed on ${family}'s answer: ${choice ?? ''} ${c.answer?.text ?? ''}`.trim());
    this.rec.decision({
      heard: c.heard, route: 'habit', intent: 'FAMILY_ANSWER',
      guardrails: [{ rule: 'Only the family decides', passed: true, detail: `Passed on word for word, in ${family}'s name` }],
      chosen: `Tell ${who} what ${family} decided: ${[choice, c.answer?.text].filter(Boolean).join(' / ')}`,
    });
    this.emit();
    return true;
  }

  /** "Maine subah ki goli nahi li", "BP ki goli lena bhool gayi", "pata nahi li ya nahi", said outside a call. */
  private doseStatement(text: string): boolean {
    const norm = normalize(text);
    const intent = matchIntent(text);
    const kind = intent.intent === 'FORGOT' ? 'forgot' : intent.intent === 'UNSURE' ? 'unsure'
      : findPhrase(norm, NEGATED_TAKEN) ? 'not_taken' : null;
    if (!kind || !findPhrase(norm, ['goli', 'dawai', 'dawa', 'capsule', 'tablet', 'medicine', 'pill', 'ಮಾತ್ರೆ', 'ಮಾತ್ರೆಯನ್ನು', 'ಗೋಲಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'ಔಷಧಿ', 'matre', 'maatre'])) return false;
    const now = this.now();
    const purpose = extractPurpose(norm);
    const part = findPhrase(norm, ['subah', 'morning', 'ಬೆಳಿಗ್ಗೆ', 'ಬೆಳಗಿನ', 'beligge']) ? 'subah'
      : findPhrase(norm, ['raat', 'night', 'ರಾತ್ರಿ', 'ರಾತ್ರಿಯ', 'raatri', 'ratri']) ? 'raat'
        : findPhrase(norm, ['dopahar', 'afternoon', 'ಮಧ್ಯಾಹ್ನ', 'ಮಧ್ಯಾಹ್ನದ', 'madhyahna']) ? 'dopahar'
          : findPhrase(norm, ['shaam', 'evening', 'ಸಂಜೆ', 'ಸಂಜೆಯ', 'sanje']) ? 'shaam' : null;
    const today = this.db.get('dose').filter((d) => d.date === dateKey(now) && d.scheduled <= now + 30 * MINUTE)
      .filter((d) => !purpose || this.p.medicines.find((m) => m.id === d.medicineId)?.purpose === purpose)
      .filter((d) => !part || partOfDay(d.slot) === part)
      .sort((a, b) => b.scheduled - a.scheduled);
    const family = this.p.contacts.family.name;
    if (!today.length) { this.consultQuestion(text, 'question', 'Could not tell which dose she means'); return true; }
    if (kind === 'forgot') this.rec.episode('forgot', `Said she forgot: "${text}"`);
    // Several doses match ("subah ki goli" = BP and Sugar): handle each the same way.
    const doses = today.filter((d) => d.scheduled === today[0].scheduled);
    for (const d of doses) {
      const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
      if (d.status === 'taken') { this.consultDose(d.id, 'record_conflict', text); continue; }
      if (kind === 'unsure' || d.status === 'unsure') {
        if (d.status === 'pending') this.logDose(d.id, 'unsure', 'She was not sure, said outside a call');
        this.consultDose(d.id, 'unsure', text); continue;
      }
      if (canRemindNow(med, d, now).ok) {
        this.db.update('dose', (all) => all.map((x) => (x.id === d.id ? { ...x, rung: true, followUps: (x.followUps ?? 0) + 1 } : x)));
        this.rec.task({ kind: 'follow_up', due: now + FOLLOW_UP_MIN * MINUTE, doseId: d.id });
        this.rec.decision({ heard: text, route: 'habit', intent: 'DOSE_NOT_TAKEN', guardrails: canRemindNow(med, d, now).checks, chosen: `Remind her to take ${med.name} and check in ${FOLLOW_UP_MIN} minutes` });
      } else {
        if (d.status === 'pending') this.logDose(d.id, 'missed', 'Not taken in time; family asked');
        this.consultDose(d.id, 'late', text);
      }
    }
    const after = doses.map((d) => this.db.get('dose').find((x) => x.id === d.id)!);
    const reminded = after.filter((d) => this.db.get('task').some((t) => !t.done && t.kind === 'follow_up' && t.doseId === d.id));
    const held = after.length - reminded.length;
    if (reminded.length) {
      this.say(
        this.kn
          ? `ಪರವಾಗಿಲ್ಲ, ${this.p.elder.addressAs}. ${reminded.map((d) => this.spokenDose(d.medicineId)).join(' ಮತ್ತು ')} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.`
          : `Koi baat nahi, ${this.p.elder.addressAs}. ${reminded.map((d) => this.spokenDose(d.medicineId)).join(' aur ')} abhi le lijiye.`,
      );
      this.say(this.kn ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : `Main ${FOLLOW_UP_MIN} minute baad poochungi.`);
    }
    if (held) {
      const taken = after.find((d) => d.status === 'taken');
      if (taken?.confirmedAt) {
        this.say(
          this.kn
            ? `ನನ್ನ ದಾಖಲೆಯಲ್ಲಿ ${this.spokenDose(taken.medicineId)} ${clockText(taken.confirmedAt)} ಕ್ಕೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ.`
            : `Mere record mein ${this.spokenDose(taken.medicineId)} ${clockText(taken.confirmedAt)} par le li gayi thi.`,
        );
      }
      this.say(this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : 'Abhi ruk jaiye.');
      this.say(this.kn ? `ನಾನು ${family} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Main ${family} se pooch kar aapko batati hoon.`);
    }
    return true;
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
      const text = afterWake ?? u.text;
      if (isMedicalQuestion(text) && !lowConfidence) {
        this.question = null;
        this.consultQuestion(text);
      } else if (!lowConfidence && this.aiEnabled()) {
        this.runAiTurn('question', u, text);
      } else {
        this.answerQuestion(text, lowConfidence);
      }
    } else if (this.call) {
      if (this.ringing) {
        // A voice-only user can answer by saying "haan" or the wake word.
        if (afterWake !== null || parseYesNo(u.text) === 'yes') return this.answer();
        return this.ignore();
      }
      const text = afterWake ?? u.text;
      const doseLowConf = this.isDoseLowConfidence(u, text);
      if (isMedicalQuestion(text) && !doseLowConf) {
        this.newTurn();
        this.rec.transcript('amma', u.text, 'dose');
        this.consultQuestion(text);
      } else if (!doseLowConf && this.aiEnabled()) {
        this.runAiTurn('dose', u, text);
      } else {
        this.reply(u, text);
      }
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

  private reply(u: Utterance, text: string, opts: { allowDeliberate?: boolean; skipTranscript?: boolean } = {}): void {
    if (!opts.skipTranscript) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'dose');
    }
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
    if (opts.allowDeliberate === false && intent.intent === 'UNKNOWN' && !lowConfidence && this.call?.state === 'WAIT_REPLY') {
      this.fallback(text, 'AI fallback did not match a dose intent');
      return;
    }
    this.dispatch({ type: 'reply', intent, yesNo, lowConfidence, number: parseNumber(text), text }, u.text);
  }

  /** Open conversation after the wake word. */
  protected converse(text: string): void {
    const norm = normalize(text);
    if (!norm) return this.say(this.kn ? `ಹೇಳಿ ${this.p.elder.addressAs}.` : `Haan ${this.p.elder.addressAs}, boliye.`);
    if (isAskingAllowedFoods(text)) return this.answerAllowedFoods(text);
    // Health and medicine questions never reach the model: they go to the family.
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
    if (this.aiEnabled()) {
      this.runAiTurn('chat', { text, confidence: 1, alternatives: [text], source: 'typed' }, text);
      return;
    }
    this.converseScripted(text, this.llm ? 'AI key not set' : 'No AI route');
  }

  private answerAllowedFoods(text: string): void {
    const allowed = (this.p.elder.allowed ?? []).map((x) => x.trim()).filter(Boolean);
    if (!allowed.length) return this.consultQuestion(text, 'question', 'No approved foods list is saved yet');
    const list = allowed.join(', ');
    this.rec.decision({ heard: text, route: 'habit', intent: 'ALLOWED_FOODS', chosen: `Repeat approved allowed foods: ${list}` });
    this.say(
      this.p.elder.language === 'en-IN'
        ? `Your family has listed these foods: ${list}.`
        : this.kn
          ? `ನಿಮ್ಮ ಕುಟುಂಬದವರು ಈ ಆಹಾರಗಳನ್ನು ಅನುಮತಿಸಿದ್ದಾರೆ: ${list}.`
          : `Aapke parivaar ne yeh khaane bataye hain: ${list}.`,
    );
  }

  private converseScripted(text: string, fallbackWhy = 'No AI route'): void {
    const named = parseNameStatement(text);
    const namedMed = named && this.p.medicines.find((m) => m.purpose === named.purpose);
    if (named && namedMed) {
      this.noteName(namedMed.id, named.name, true, text);
      this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_NAME', chosen: `Remember she calls the ${namedMed.name} medicine "${named.name}"` });
      return this.say(this.kn ? `ಸರಿ, ${this.p.elder.addressAs}. ನೆನಪಿಟ್ಟುಕೊಳ್ಳುತ್ತೇನೆ.` : `Theek hai, ${this.p.elder.addressAs}. Yaad rakhungi.`);
    }
    const routine = parseRoutine(text, this.now());
    if (routine) {
      this.say(this.kn ? `ಸರಿ, ${this.p.elder.addressAs}.` : `Theek hai, ${this.p.elder.addressAs}.`);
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
        return this.say(describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value, this.p.elder.language));
      }
    }
    if (intent.intent === 'STOCK_OUT') {
      this.rec.alert('urgent', 'A medicine has run out', `${this.p.elder.addressAs} said: "${text}"`);
      this.rec.decision({ heard: text, route: 'habit', intent: 'STOCK_OUT', chosen: 'Alert the family', contacted: [this.p.contacts.family.name] });
      return this.say(this.kn ? `ಸರಿ. ನಾನು ${this.p.contacts.family.name} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : `Theek hai. Main ${this.p.contacts.family.name} ko batati hoon.`);
    }
    if (isAskingAllowedFoods(text)) return this.answerAllowedFoods(text);
    const healthProposal = detectElderHealthChange(text, this.p);
    if (healthProposal) {
      this.proposeHealthChange({ ...healthProposal, source: 'elder' });
      return this.say(
        this.p.elder.language === 'en-IN'
          ? `Okay, ${this.p.elder.addressAs}. I will ask ${this.p.contacts.family.name} before updating this.`
          : this.kn
            ? `ಸರಿ, ${this.p.elder.addressAs}. ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ಮಾತ್ರ ಬದಲಾಯಿಸುತ್ತೇನೆ.`
            : `Theek hai, ${this.p.elder.addressAs}. Main ${this.p.contacts.family.name} se pooch kar hi update karungi.`,
      );
    }
    const bpReading = this.p.elder.hasBpMachine ? detectBpReading(text) : null;
    if (bpReading) {
      this.rec.episode('note', `BP reading ${bpReading}`, { salience: 0.8 });
      this.rec.decision({ heard: text, route: 'habit', intent: 'BP_READING', chosen: `Logged BP reading ${bpReading} (no interpretation)` });
      return this.say(
        this.p.elder.language === 'en-IN'
          ? `Okay, ${this.p.elder.addressAs}. I noted your BP reading.`
          : this.kn
            ? `${this.p.elder.addressAs}, ನಾನು ನಿಮ್ಮ ಬಿಪಿ ರೀಡಿಂಗ್ ಬರೆದುಕೊಂಡಿದ್ದೇನೆ.`
            : `${this.p.elder.addressAs}, maine aapki BP reading likh li hai.`,
      );
    }
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
    if (this.doseStatement(text)) return;
    this.fallback(text, fallbackWhy);
  }

  /** AI-first agent turn: calls the model with tools and falls back to scripted rules on failure/rejection. */
  private runAiTurn(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string): void {
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
    if (mode === 'dose') {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'dose');
    }
    const turn = this.turn;
    this.thinking = true;
    const activeCall = this.call;
    const activeDose = activeCall ? activeCall.doses[activeCall.index] : undefined;
    const beliefs = this.db.get('belief');
    const callExtra = activeCall && activeDose
      ? {
        state: activeCall.state,
        doseId: activeDose.doseId,
        medicineId: activeDose.medicineId,
        medicineName: this.medName(activeDose.medicineId),
        unit: activeDose.unit,
        partOfDay: activeDose.partOfDay,
        notTaken: activeCall.notTaken,
        boxChecked: activeCall.boxChecked,
        followUp: activeDose.followUp,
        callbacks: activeDose.callbacks,
        followUps: activeDose.followUps,
        stock: activeDose.stock,
      }
      : undefined;

    void runAgentLoop(this.llm!, {
      heard: text,
      lowConfidence: false,
      now: this.now(),
      realNow: this.realNow,
      learningDay: this.learningDay,
      p: this.p,
      doses: this.db.get('dose'),
      stock: this.db.get('stock'),
      beliefs,
      reminders: this.db.get('reminder'),
      call: activeCall,
      question: this.question,
      extra: {
        alertLevel: this.alertLevel,
        learningDay: this.learningDay,
        turns: this.db.get('transcript').slice(0, -1),
        call: callExtra,
        question: this.question ? { key: this.question.key, text: this.question.text } : undefined,
      },
    }, this.agentOpts).then((outcome) => {
      this.thinking = false;
      // Something else happened while we waited (a new reply, an emergency): drop the answer.
      if (this.turn !== turn || this.alertLevel === 'emergency') return this.emit();
      this.turnOpen = false;
      this.handleAiOutcome(mode, u, text, outcome);
      this.turn++;
      this.emit();
    });
  }

  private handleAiOutcome(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string, outcome: AgentLoopOutcome): void {
    switch (outcome.outcome) {
      case 'key_not_set':
        this.aiStatus = 'key_not_set';
        this.runScriptedFallback(mode, u, text, 'AI key not set');
        return;
      case 'fallback':
        this.rec.decision({
          heard: text,
          route: 'deliberate',
          intent: 'AI_FALLBACK',
          guardrails: outcome.checks,
          options: ['Use AI agent', 'Fall back to scripted rules'],
          chosen: `${outcome.detail}; fell back to scripted habit route`,
        });
        this.runScriptedFallback(mode, u, text, outcome.detail);
        return;
      case 'guardrail_blocked_reply':
        this.rec.decision({
          heard: text,
          route: 'deliberate',
          intent: 'LLM_BLOCKED',
          guardrails: outcome.checks,
          options: ['Speak AI reply', 'Block and fall back / ask family'],
          chosen: 'Suggest nothing, alert the family',
          contacted: [this.p.contacts.family.name],
        });
        this.rec.alert('info', 'An AI reply was blocked', `Saathi did not say: "${outcome.reply}". ${outcome.checks.filter((c) => !c.passed).map((c) => c.detail).join('; ')}`);
        if (mode === 'dose') this.runScriptedFallback(mode, u, text, 'AI reply failed guardrails');
        else this.consultQuestion(text, 'blocked', "The AI's reply failed a safety rule, so it was not spoken");
        return;
      case 'emergency':
        this.pauseCall();
        this.question = null;
        this.care.emergency([outcome.symptom || 'a serious problem'], text, 'deliberate');
        return;
      case 'legacy':
        this.act(text, outcome.response);
        return;
      case 'ok':
        this.commitAiResult(mode, u, text, outcome);
        return;
    }
  }

  private runScriptedFallback(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string, why: string): void {
    if (mode === 'dose' && this.call) {
      this.reply(u, text, { allowDeliberate: false, skipTranscript: true });
      return;
    }
    if (mode === 'question' && this.question) {
      this.answerQuestion(text, false);
      return;
    }
    this.converseScripted(text, why);
  }

  private commitAiResult(
    mode: 'dose' | 'question' | 'chat',
    u: Utterance,
    text: string,
    res: Extract<AgentLoopOutcome, { outcome: 'ok' }>,
  ): void {
    let spokeAlready = false;
    let askedFollowUpQuestion = false;
    const contacted: string[] = [];

    for (const action of res.staged) {
      switch (action.type) {
        case 'call_transition': {
          const activeDose = this.call?.doses[this.call.index];
          if (activeDose) {
            this.lastHeard = this.heardFor === activeDose.doseId && this.lastHeard ? `${this.lastHeard} · ${u.text}` : u.text;
            this.heardFor = activeDose.doseId;
            const used = findUsedName(text);
            const med = this.p.medicines.find((m) => m.id === activeDose.medicineId);
            if (used && med && used !== normalize(med.description)) this.noteName(med.id, used, false, u.text);
          }
          this.call = action.nextCall;
          for (const e of action.effects) {
            if (e.type !== 'say' && e.type !== 'end' && e.type !== 'deliberate') this.apply(e);
            if (e.type === 'alert' || e.type === 'consult') contacted.push(this.p.contacts.family.name);
          }
          if (!res.reply || normalize(res.reply) === normalize(action.spoken.join(' '))) {
            action.spoken.forEach((line) => this.say(line));
          } else if (action.nextPrompt && !FINAL_STATES.includes(action.nextCall.state)) {
            this.say(res.reply);
            if (!normalize(res.reply).includes(normalize(action.nextPrompt))) this.say(action.nextPrompt);
          } else {
            this.say(res.reply);
          }
          spokeAlready = true;
          if (action.effects.some((e) => e.type === 'end')) this.apply({ type: 'end' });
          break;
        }
        case 'dose_statement':
          this.commitDoseStatement(action.doseId, action.kind, text);
          spokeAlready = true;
          break;
        case 'stock_count':
          this.setStock(action.medicineId, action.count);
          break;
        case 'routine':
          this.logRoutine(action.anchor, action.time, text);
          break;
        case 'med_name':
          this.noteName(action.medicineId, action.name, action.explicit, text);
          break;
        case 'belief_check': {
          const opened = this.commitBeliefCheck(action.key, action.confirmed, text);
          if (opened) askedFollowUpQuestion = true;
          spokeAlready = true;
          break;
        }
        case 'reminder_shift':
          this.commitReminderShift(action.medicineId, action.slot, action.toTime, action.reason, text);
          break;
        case 'comfort':
          this.pauseCall();
          this.care.comfort(action.symptom, text, 'deliberate');
          spokeAlready = true;
          break;
        case 'health_change':
          this.proposeHealthChange({ ...action.proposal, source: 'elder' });
          contacted.push(this.p.contacts.family.name);
          break;
        case 'bp_reading':
          this.rec.episode('note', `BP reading ${action.reading}`, { salience: 0.8 });
          break;
        case 'ask_family':
          this.consultQuestion(text, 'blocked', action.reason);
          contacted.push(this.p.contacts.family.name);
          spokeAlready = true;
          break;
        case 'alert_family':
          this.rec.alert(action.severity, action.title, action.message);
          contacted.push(this.p.contacts.family.name);
          break;
      }
    }

    if (mode === 'question' && !askedFollowUpQuestion) this.question = null;
    if (!spokeAlready) {
      if (res.reply) this.say(res.reply);
      else if (mode === 'question') this.say(this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : 'Theek hai, dhanyavaad.');
    }

    const intent = res.toolsUsed.length ? `AI_${res.toolsUsed.join('_').toUpperCase().slice(0, 40)}` : 'AI_REPLY';
    this.rec.decision({
      heard: text,
      route: 'deliberate',
      intent,
      guardrails: res.checks,
      options: ['Use AI agent', 'Fall back to scripted rules'],
      chosen: res.reply || res.spokenPrompts.join(' ') || `Used tools: ${res.toolsUsed.join(', ')}`,
      contacted: [...new Set(contacted)],
    });
  }

  private commitDoseStatement(doseId: string, kind: 'not_taken' | 'forgot' | 'unsure', heard: string): void {
    const d = this.db.get('dose').find((x) => x.id === doseId);
    if (!d) return;
    const med = this.p.medicines.find((m) => m.id === d.medicineId);
    if (!med) return;
    const now = this.now();
    if (kind === 'forgot') this.rec.episode('forgot', `Said she forgot: "${heard}"`);
    if (d.status === 'taken') {
      this.consultDose(d.id, 'record_conflict', heard);
      if (d.confirmedAt) {
        this.say(
          this.kn
            ? `ನನ್ನ ದಾಖಲೆಯಲ್ಲಿ ${this.spokenDose(d.medicineId)} ${clockText(d.confirmedAt)} ಕ್ಕೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ.`
            : `Mere record mein ${this.spokenDose(d.medicineId)} ${clockText(d.confirmedAt)} par le li gayi thi.`,
        );
      }
      this.say(this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : 'Abhi ruk jaiye.');
      this.say(this.kn ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Main ${this.p.contacts.family.name} se pooch kar aapko batati hoon.`);
      return;
    }
    if (kind === 'unsure' || d.status === 'unsure') {
      if (d.status === 'pending') this.logDose(d.id, 'unsure', 'She was not sure, said outside a call');
      this.consultDose(d.id, 'unsure', heard);
      this.say(this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : 'Abhi ruk jaiye.');
      this.say(this.kn ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Main ${this.p.contacts.family.name} se pooch kar aapko batati hoon.`);
      return;
    }
    if (canRemindNow(med, d, now).ok) {
      this.db.update('dose', (all) => all.map((x) => (x.id === d.id ? { ...x, rung: true, followUps: (x.followUps ?? 0) + 1 } : x)));
      this.rec.task({ kind: 'follow_up', due: now + FOLLOW_UP_MIN * MINUTE, doseId: d.id });
      this.say(
        this.kn
          ? `ಪರವಾಗಿಲ್ಲ, ${this.p.elder.addressAs}. ${this.spokenDose(d.medicineId)} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.`
          : `Koi baat nahi, ${this.p.elder.addressAs}. ${this.spokenDose(d.medicineId)} abhi le lijiye.`,
      );
      this.say(this.kn ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : `Main ${FOLLOW_UP_MIN} minute baad poochungi.`);
    } else {
      if (d.status === 'pending') this.logDose(d.id, 'missed', 'Not taken in time; family asked');
      this.consultDose(d.id, 'late', heard);
      this.say(this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : 'Abhi ruk jaiye.');
      this.say(this.kn ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Main ${this.p.contacts.family.name} se pooch kar aapko batati hoon.`);
    }
  }

  private commitBeliefCheck(key: string, confirmed: boolean, text: string): boolean {
    const now = this.now();
    this.db.update('belief', (all) => all.map((b) => {
      if (b.key !== key) return b;
      if (!confirmed) return { ...b, checks: 0, next_check: now + DAY, confidence: Math.max(0.1, b.confidence - 0.3) };
      const checks = (b.checks ?? 0) + 1;
      return { ...b, checks, confidence: Math.min(1, b.confidence + 0.1), next_check: now + recheckDays(checks) * DAY };
    }));
    const open = !confirmed ? questionBank(this.p.medicines, this.p.elder.language).find((q) => q.key === key) : undefined;
    if (open) {
      this.question = { ...open };
      this.say(open.text);
      return true;
    }
    this.say(
      confirmed
        ? (this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : 'Theek hai, dhanyavaad.')
        : (this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.p.elder.addressAs}.` : `Koi baat nahi, ${this.p.elder.addressAs}.`),
    );
    void text;
    return false;
  }

  private commitReminderShift(medicineId: string, slot: string, toTime: string, reason: string, heard: string): void {
    const med = this.p.medicines.find((m) => m.id === medicineId);
    if (!med) return;
    const today = dateKey(this.now());
    const diff = Math.abs(minutesOf(toTime) - minutesOf(slot));
    const family = this.p.contacts.family.name;
    if (diff > med.flexMin) {
      this.db.update('approval', (all) => [
        ...all.filter((x) => !(x.status === 'pending' && x.medicineId === medicineId && x.slot === slot)),
        { id: newId(), ts: this.now(), medicineId, slot, to: toTime, date: today, reason, status: 'pending' },
      ]);
      this.rec.decision({
        heard,
        route: 'deliberate',
        intent: 'ROUTINE_SHIFT',
        guardrails: [{ rule: `Inside the ±${med.flexMin} min flex window`, passed: false, detail: `${diff} min from ${slot}` }],
        chosen: `Keep the old time for ${med.name} and ask ${family}`,
        contacted: [family],
      });
      return;
    }
    const others = this.p.medicines.filter((m) => m.id !== med.id).flatMap((m) => m.schedule.map((s) => ({ name: m.name, time: s.time })));
    const combo = checkCombination({ name: med.name, time: toTime }, others, this.p.combinations);
    if (!combo.passed) {
      this.rec.alert('urgent', `Reminder change blocked: ${med.name}`, combo.detail ?? 'Unsafe combination');
      return;
    }
    this.db.update('reminder', (all) => withReminder(all, { medicineId, slot, time: toTime, date: today }));
    this.sync();
  }

  /** Deliberate route: ask the LLM if there is one, otherwise use the safe scripted line. */
  private deliberate(text: string): void {
    // Health questions never reach the model: they go to the family.
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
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
    this.say(this.kn ? FALLBACK_LINE_KN : FALLBACK_LINE);
  }

  /** Nothing the LLM returns is spoken or done before the guardrails have passed it. */
  private act(heard: string, r: LlmResponse): void {
    const p = this.p;
    const family = p.contacts.family.name;
    const params = r.params ?? {};
    // The model itself said it isn't sure: the family answers, in Saathi's scripted words.
    if (r.action === 'ask_family') return this.consultQuestion(heard, 'blocked', 'The AI was not sure it could answer safely');
    const { allowed, checks } = vetReply(r, p);
    this.rec.decision({
      heard, route: 'deliberate', intent: `LLM_${(r.action ?? 'none').toUpperCase()}`, guardrails: checks,
      options: ['Speak and act', 'Suggest nothing and tell the family'],
      chosen: allowed ? `${r.action}: ${r.reply}` : 'Suggest nothing, alert the family', contacted: allowed && r.action !== 'alert_family' ? [] : [family],
    });
    if (!allowed) {
      this.rec.alert('info', 'An AI reply was blocked', `Saathi did not say: "${r.reply}". ${checks.filter((c) => !c.passed).map((c) => c.detail).join('; ')}`);
      return this.consultQuestion(heard, 'blocked', `The AI's reply failed a safety rule, so it was not spoken`);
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
        return this.say(
          med
            ? describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value, p.elder.language)
            : (this.kn ? FALLBACK_LINE_KN : FALLBACK_LINE),
        );
      case 'log_routine': {
        this.say(r.reply!);
        const valid = (ANCHORS as string[]).includes(params.anchor) && /^([01]\d|2[0-3]):[0-5]\d$/.test(params.time ?? '');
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
