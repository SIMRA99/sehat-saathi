import { stripJunk, wrongScript } from './tidyReply';
import type { AgentStep, AgentToolCall, AgentToolResult } from '../../../server/llm';
import { AGENT_TIMEOUT_MS, buildRequest, MAX_AGENT_STEPS, vetReply, type BuildRequestExtra, type LlmCall, type LlmResponse } from './deliberate';
import { DEFAULT_CALLBACK_MIN, transition, type Call, type CallEffect, type CallEvent } from './doseCall';
import { canRemindNow, deadline, FOLLOW_UP_MIN, holdDoseLine, isHighRisk, isMedicalQuestion, unsurePlan } from './dosePolicy';
import { checkAvoid, checkCombination, checkDoseStatus, checkDoseWords, checkMedicalAdvice, checkSuggestion, guard, saysHoldDose } from './guardrails';
import { isAskingAllowedFoods, type ProposedHealthChange } from './healthMemory';
import { matchIntent, parseYesNo } from './intents';
import { higherRisk, type RiskLevel } from './risk';
import type { Question } from './learning';
import { summarizeHistoryPatterns } from './memory';
import { normalize, toDevanagari } from './normalize';
import { ANCHORS, planRoutineShift } from './routine';
import { dueOn, stockLeft } from './scheduler';
import { clockText, dateKey, hhmm, minutesOf } from './time';
import type { Anchor, Belief, Dose, Episode, GuardrailCheck, ProtectedItem, Reminder, StockRecord, Summary } from '../store/types';

export type StagedAction =
  | { type: 'call_transition'; nextCall: Call; effects: CallEffect[]; spoken: string[]; nextPrompt?: string }
  | { type: 'dose_statement'; doseId: string; kind: 'not_taken' | 'forgot' | 'unsure' }
  | { type: 'stock_count'; medicineId: string; count: number }
  | { type: 'routine'; anchor: Anchor; time: string }
  | { type: 'fact'; topic: string; fact: string }
  | { type: 'med_name'; medicineId: string; name: string; explicit: boolean }
  | { type: 'belief_check'; key: string; confirmed: boolean }
  | { type: 'reminder_shift'; medicineId: string; slot: string; toTime: string; reason: string }
  | { type: 'comfort'; symptom: string }
  | { type: 'health_change'; proposal: ProposedHealthChange }
  | { type: 'bp_reading'; reading: string }
  | { type: 'observation'; kind: 'mood' | 'symptom' | 'routine' | 'adherence' | 'note'; summary: string; salience: number }
  | { type: 'checkin'; minutes: number; topic: string }
  | { type: 'ask_family'; reason: string }
  | { type: 'alert_family'; severity: 'info' | 'urgent'; title: string; message: string };

export interface AgentContext {
  heard: string;
  lowConfidence: boolean;
  now: number;
  realNow: () => number;
  learningDay: number;
  p: ProtectedItem;
  doses: Dose[];
  stock: StockRecord[];
  beliefs: Belief[];
  reminders: Reminder[];
  episodes?: Episode[];
  summaries?: Summary[];
  call: Call | null;
  question: (Question & { retried?: boolean }) | null;
  extra: BuildRequestExtra;
}

export type AgentLoopOutcome =
  | { outcome: 'key_not_set' }
  | { outcome: 'emergency'; symptom: string; toolsUsed: string[]; checks: GuardrailCheck[] }
  | { outcome: 'legacy'; response: LlmResponse }
  | { outcome: 'guardrail_blocked_reply'; reply: string; checks: GuardrailCheck[] }
  | { outcome: 'fallback'; reason: 'error' | 'timeout' | 'invalid_output' | 'guardrail_rejected' | 'max_steps'; detail: string; checks: GuardrailCheck[] }
  | {
    outcome: 'ok';
    reply: string;
    staged: StagedAction[];
    spokenPrompts: string[];
    nextPrompt?: string;
    toolsUsed: string[];
    checks: GuardrailCheck[];
    clearQuestion: boolean;
    /** the highest risk the model itself reported in any step */
    aiRisk?: RiskLevel;
  };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const BP_RE = /^\d{2,3}\/\d{2,3}$/;
const COMFORT_SYMPTOMS = new Set(['dizzy', 'acidity', 'sleep', 'anxiety', 'weakness']);
const OBSERVATION_KINDS = new Set(['mood', 'symptom', 'routine', 'adherence', 'note']);

export interface RequiredCheck {
  rule: string;
  check: (reply: string) => boolean;
}

export function hasMedicineInHerWords(reply: string, medWords: string): boolean {
  const normReply = normalize(reply);
  const words = normalize(medWords).split(' ').filter((w) => w.length >= 2);
  if (!words.length) return true;
  return words.every((w) => normReply.includes(w));
}

/**
 * A Hindi reminder must spell her words for the medicine the way Saathi itself would.
 * The looser check above accepts "चोटी" for "छोटी" (both read "choti"), and she would see and hear the wrong word.
 */
export function spellsMedicineInHindi(reply: string, medWords: string): boolean {
  const plain = (s: string) => s.normalize('NFC').replace(/़/g, '');
  const text = plain(reply);
  if (!/[ऀ-ॿ]/.test(text)) return true;
  return plain(toDevanagari(medWords))
    .split(/\s+/)
    .filter((w) => /^[ऀ-ॿ]+$/.test(w))
    .every((w) => new RegExp(`(^|[^\\u0900-\\u097F])${w}([^\\u0900-\\u097F]|$)`).test(text));
}

/** A reminder stops on its question, so she knows it is her turn to speak. */
export const endsWithQuestion = (reply: string): boolean => /[?？]["”']?\s*$/.test(reply.trim());

export function hasQuestionPrompt(reply: string): boolean {
  const norm = normalize(reply);
  return /[?？]/.test(reply) || /\b(sahi|le li|le liya|taken|right|ತೆಗೆದುಕೊಂಡಿರಾ|ಹೌದಾ|ಸರಿನಾ)\b/.test(norm);
}

export function hasMinutesMentioned(reply: string, minutes: number): boolean {
  const norm = normalize(reply);
  if (new RegExp(`\\b${minutes}\\b`).test(norm)) return true;
  if (minutes === 30 && /\b(aadhe|half)\b|ಅರ್ಧ/.test(norm)) return true;
  if (minutes === 60 && (/\b(ek|1|one) (ghante|hour)\b/.test(norm) || /ಒಂದು ಗಂಟೆ/.test(norm))) return true;
  return false;
}

export function hasFamilyMentioned(reply: string, familyName: string): boolean {
  const f = familyName.trim();
  if (!f) return true;
  return reply.toLowerCase().includes(f.toLowerCase()) || normalize(reply).includes(normalize(f));
}

interface Session {
  previewCall: Call | null;
  previewQuestion: (Question & { retried?: boolean }) | null;
  staged: StagedAction[];
  spokenPrompts: string[];
  requiredChecks: RequiredCheck[];
  nextPrompt?: string;
  toolsUsed: string[];
  checks: GuardrailCheck[];
  clearQuestion: boolean;
}

type ToolOutcome =
  | { ok: true; result: unknown }
  | { ok: true; emergency: true; symptom: string }
  | { ok: false; detail: string; checks: GuardrailCheck[] };

function strArg(args: Record<string, unknown>, key: string, max = 160): string | null {
  const v = args[key];
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

function callEffectsPrompt(effects: CallEffect[]): { spoken: string[]; nextPrompt?: string } {
  const spoken = effects.filter((e): e is Extract<CallEffect, { type: 'say' }> => e.type === 'say').map((e) => e.text);
  const nextPrompt = spoken.at(-1);
  return { spoken, nextPrompt };
}

/** Speech often arrives without "?", so question words count too. */
function soundsLikeAsking(heard: string): boolean {
  if (isMedicalQuestion(heard) || /[?？]/.test(heard)) return true;
  const norm = normalize(heard);
  return /\b(kya|kyaa|kab|kaise|kyun|kyon|kitni|kitna|kaun|kaunsi|kaunsa|sakti|sakta|sakte|poo?ch\w*|puch\w*|bulao|can|could|should|may|what|when|why|how|which|ask|call)\b/.test(norm)
    || /(?:ಏನು|ಯಾವ|ಯಾವಾಗ|ಹೇಗೆ|ಎಷ್ಟು|ಏಕೆ|ಯಾಕೆ|ಬಹುದಾ|ಬಹುದೇ|ಕೇಳಿ)/.test(norm);
}

function addCallRequiredChecks(session: Session, ctx: AgentContext, nextCall: Call, effects: CallEffect[]): void {
  const nextDose = nextCall.doses[nextCall.index];
  const learnedName = nextDose ? ctx.beliefs.find((b) => b.key === `name.${nextDose.medicineId}`)?.value : undefined;
  const med = nextDose ? ctx.p.medicines.find((m) => m.id === nextDose.medicineId) : undefined;
  const medWords = learnedName ?? med?.description ?? nextDose?.name ?? '';
  const familyName = ctx.p.contacts.family.name;

  if (nextCall.state === 'CONFIRM' && medWords) {
    session.requiredChecks.push({
      rule: 'Confirm prompt keeps medicine in her words and confirm question',
      check: (r) => hasMedicineInHerWords(r, medWords) && hasQuestionPrompt(r),
    });
  } else if (nextCall.state === 'WAIT_REPLY' && medWords) {
    session.requiredChecks.push({
      rule: 'Reminder keeps medicine in her words and question',
      check: (r) => hasMedicineInHerWords(r, medWords) && hasQuestionPrompt(r),
    });
  } else if (nextCall.state === 'BOX_CHECK') {
    session.requiredChecks.push({
      rule: 'Box check keeps box question',
      check: (r) => hasQuestionPrompt(r) && /\b(box|dibba|dabba|dabbe)\b|ಪೆಟ್ಟಿಗೆ/.test(normalize(r)),
    });
  } else if (nextCall.state === 'STOCK_ASK') {
    session.requiredChecks.push({
      rule: 'Stock ask keeps stock question',
      check: (r) => hasQuestionPrompt(r) || /\b(photo|strip)\b|ಫೋಟೋ|ಪಟ್ಟಿ/.test(normalize(r)),
    });
  }
  const cb = effects.find((e): e is Extract<CallEffect, { type: 'callback' }> => e.type === 'callback');
  if (cb) {
    session.requiredChecks.push({
      rule: 'Callback reply keeps promised minutes',
      check: (r) => hasMinutesMentioned(r, cb.minutes),
    });
  }
  const fu = effects.find((e): e is Extract<CallEffect, { type: 'follow_up' }> => e.type === 'follow_up');
  if (fu) {
    session.requiredChecks.push({
      rule: 'Follow-up reply keeps check-back minutes',
      check: (r) => hasMinutesMentioned(r, fu.minutes),
    });
  }
  if (effects.some((e) => e.type === 'consult' || e.type === 'alert')) {
    session.requiredChecks.push({
      rule: 'Family notification keeps family name',
      check: (r) => hasFamilyMentioned(r, familyName),
    });
  }
  // She cannot remember whether she took it: she must hear not to take another one.
  if (effects.some((e) => (e.type === 'consult' && e.reason === 'unsure') || (e.type === 'incident' && e.kind === 'unsure'))) {
    session.requiredChecks.push({ rule: 'Unsure: tells her not to take another dose', check: saysHoldDose });
  }
}

function runCallEvent(session: Session, ctx: AgentContext, event: CallEvent): { nextCall: Call; effects: CallEffect[]; spoken: string[]; nextPrompt?: string } {
  const callCtx = {
    elder: ctx.p.elder.addressAs,
    familyName: ctx.p.contacts.family.name,
    canTakePhotos: ctx.p.elder.canTakePhotos,
    medicines: ctx.p.medicines,
    now: ctx.now,
    language: ctx.p.elder.language,
  };
  const { call, effects } = transition(session.previewCall!, event, callCtx);
  session.previewCall = call;
  const { spoken, nextPrompt } = callEffectsPrompt(effects);
  session.staged.push({ type: 'call_transition', nextCall: call, effects, spoken, nextPrompt });
  session.spokenPrompts.push(...spoken);
  if (nextPrompt) session.nextPrompt = nextPrompt;
  addCallRequiredChecks(session, ctx, call, effects);
  return { nextCall: call, effects, spoken, nextPrompt };
}

/** Tools that only pass something on or note it down: their result holds no decision the reply depends on. */
const PASS_ON_TOOLS = new Set(['ask_family', 'alert_family', 'record_observation', 'remember_fact', 'schedule_checkin']);

/**
 * True when the words written beside a tool call are already final. A dose tool decides things in code
 * (take it now, or wait), so its reply waits for the result; the one exception is "not sure I took it"
 * outside a call, which always ends in "do not take another, the family is being told".
 */
function resultCannotChangeReply(tc: AgentToolCall, res: AgentToolResult | undefined, ctx: AgentContext): boolean {
  // A tool that refused did not do what the reply says: the model must see the refusal first.
  if ((res?.result as { ok?: boolean } | undefined)?.ok === false) return false;
  if (PASS_ON_TOOLS.has(tc.name)) return true;
  return tc.name === 'propose_dose_status' && !ctx.call && (res?.result as { status?: string } | undefined)?.status === 'unsure';
}

/**
 * The model sometimes makes up a dose id. Outside a call her own words pick the dose: a medicine she
 * named, else the one due most recently today. Nothing is recorded as taken on this path.
 */
function doseSheMeans(ctx: AgentContext): Dose | undefined {
  const norm = ` ${normalize(ctx.heard)} `;
  const today = ctx.doses.filter((d) => d.date === dateKey(ctx.now)).sort((x, y) => y.scheduled - x.scheduled);
  const named = today.filter((d) => {
    const name = normalize(ctx.p.medicines.find((m) => m.id === d.medicineId)?.name ?? '').split(' ')[0];
    return name.length > 3 && norm.includes(` ${name} `);
  });
  const pool = named.length ? named : today;
  // Never a dose that is not due yet: with nothing due, the made-up id stays and the rules ask the family.
  return pool.find((d) => d.scheduled <= ctx.now + 30 * 60_000);
}

function execDoseStatus(tc: AgentToolCall, session: Session, ctx: AgentContext): ToolOutcome {
  let status = strArg(tc.args, 'status', 30);
  let doseId = strArg(tc.args, 'doseId', 80);
  // An id that names no dose at all was made up: use the dose of this call, or the one she means.
  if (doseId && !ctx.doses.some((d) => d.id === doseId)) {
    doseId = (session.previewCall ? session.previewCall.doses[session.previewCall.index]?.doseId : doseSheMeans(ctx)?.id) ?? doseId;
  }
  // If she doubts whether she took it, no model may turn that into "take it now".
  if (status && matchIntent(ctx.heard).intent === 'UNSURE' && ['forgot', 'not_taken', 'taking_now', 'needs_confirm'].includes(status)) status = 'unsure';
  if (!status || !doseId) return { ok: false, detail: 'Missing doseId or status', checks: [] };

  if (session.previewCall) {
    const active = session.previewCall.doses[session.previewCall.index];
    if (!active || active.doseId !== doseId) {
      return { ok: false, detail: 'Dose ID does not match active call dose', checks: [{ rule: 'Active dose match', passed: false, detail: doseId }] };
    }
    const dbDose = ctx.doses.find((d) => d.id === doseId);
    const med = ctx.p.medicines.find((m) => m.id === active.medicineId);
    if (!dbDose || !med) return { ok: false, detail: 'Dose or medicine not found', checks: [] };

    const statusCheck = checkDoseStatus(dbDose.status);
    session.checks.push(statusCheck);
    if (!statusCheck.passed) {
      return { ok: false, detail: statusCheck.detail ?? 'Dose already finalized', checks: [statusCheck] };
    }

    if (status === 'taken') {
      // Must already be in CONFIRM when the elder spoke, so needs_confirm -> taken cannot happen in the same turn.
      const wasConfirm = ctx.call?.state === 'CONFIRM' && ctx.call.doses[ctx.call.index]?.doseId === doseId;
      const checks: GuardrailCheck[] = [
        { rule: 'Confirm before logging taken', passed: wasConfirm && session.previewCall.state === 'CONFIRM', detail: `Call state is ${ctx.call?.state ?? session.previewCall.state}` },
        { rule: 'High-confidence clear confirmation', passed: !ctx.lowConfidence && parseYesNo(ctx.heard) === 'yes', detail: `Heard "${ctx.heard}"` },
      ];
      session.checks.push(...checks);
      if (checks.some((c) => !c.passed)) {
        return { ok: false, detail: 'AI tried to mark dose taken without valid confirmation', checks };
      }
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: 'TAKEN', score: 1, extracted: {}, explicit: true },
        yesNo: 'yes',
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, logged: 'taken', nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
    }

    if (status === 'needs_confirm') {
      const wasWaitReply = ctx.call?.state === 'WAIT_REPLY' && ctx.call.doses[ctx.call.index]?.doseId === doseId;
      const intent = matchIntent(ctx.heard);
      const yesNo = parseYesNo(ctx.heard);
      const disallowed = ['NOT_TAKEN', 'FORGOT', 'UNSURE', 'LATER', 'STOCK_OUT'].includes(intent.intent) || yesNo === 'no';
      const checks: GuardrailCheck[] = [
        { rule: 'In WAIT_REPLY before confirm', passed: wasWaitReply && session.previewCall.state === 'WAIT_REPLY', detail: `Call state is ${ctx.call?.state ?? session.previewCall.state}` },
        { rule: 'Taken claim is unambiguous', passed: !ctx.lowConfidence && !disallowed, detail: `Heard "${ctx.heard}"` },
      ];
      session.checks.push(...checks);
      if (checks.some((c) => !c.passed)) return { ok: false, detail: 'Cannot ask taken confirmation for this reply', checks };
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: 'TAKEN', score: 1, extracted: {}, explicit: false },
        yesNo: 'yes',
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
    }

    if (status === 'taking_now' || status === 'not_taken' || status === 'forgot') {
      if (session.previewCall.state !== 'WAIT_REPLY' && session.previewCall.state !== 'CONFIRM') {
        return { ok: false, detail: `Cannot handle ${status} in state ${session.previewCall.state}`, checks: [] };
      }
      if (status !== 'forgot' && matchIntent(ctx.heard).intent === 'LATER') {
        return { ok: false, detail: 'Elder asked for a callback later; use schedule_callback', checks: [] };
      }
      const reminderCheck = canRemindNow(med, dbDose, ctx.now);
      session.checks.push(...reminderCheck.checks);
      const mapped = status === 'taking_now' ? 'TAKING_NOW' : status === 'forgot' ? 'FORGOT' : 'NOT_TAKEN';
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: mapped, score: 1, extracted: {} },
        yesNo: status === 'not_taken' ? 'no' : null,
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' '), withinWindow: reminderCheck.ok } };
    }

    if (status === 'unsure') {
      const plan = unsurePlan(med);
      session.checks.push(plan.check);
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: 'UNSURE', score: 1, extracted: {} },
        yesNo: null,
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, highRisk: isHighRisk(med), spokenPrompt: res.spoken.join(' ') } };
    }

    if (status === 'box_check_in_box' || status === 'box_check_unclear') {
      const wasBoxCheck = ctx.call?.state === 'BOX_CHECK' && ctx.call.doses[ctx.call.index]?.doseId === doseId;
      const checks: GuardrailCheck[] = [
        { rule: 'In BOX_CHECK state', passed: wasBoxCheck && session.previewCall.state === 'BOX_CHECK', detail: `State is ${ctx.call?.state ?? session.previewCall.state}` },
        { rule: 'Low-risk medicine for box check', passed: !active.highRisk, detail: med.name },
      ];
      if (status === 'box_check_in_box') {
        checks.push({ rule: 'Clear yes in box check', passed: !ctx.lowConfidence && parseYesNo(ctx.heard) === 'yes' && matchIntent(ctx.heard).intent !== 'UNSURE', detail: ctx.heard });
      }
      session.checks.push(...checks);
      if (checks.some((c) => !c.passed)) return { ok: false, detail: 'Box check transition rejected by policy', checks };
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: status === 'box_check_in_box' ? 'UNKNOWN' : 'UNSURE', score: 1, extracted: {} },
        yesNo: status === 'box_check_in_box' ? 'yes' : null,
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
    }

    if (status === 'unclear') {
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: 'UNKNOWN', score: 0, extracted: {} },
        yesNo: null,
        lowConfidence: true,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
    }

    return { ok: false, detail: `Unsupported dose status: ${status}`, checks: [] };
  }

  // Outside a dose call
  const dbDose = ctx.doses.find((d) => d.id === doseId);
  const med = dbDose ? ctx.p.medicines.find((m) => m.id === dbDose.medicineId) : undefined;
  if (!dbDose || !med) return { ok: false, detail: 'Dose not found', checks: [] };
  if (status !== 'not_taken' && status !== 'forgot' && status !== 'unsure') {
    const check: GuardrailCheck = { rule: 'Confirm before logging taken', passed: false, detail: 'Cannot confirm dose outside an active confirm step' };
    session.checks.push(check);
    return { ok: false, detail: check.detail!, checks: [check] };
  }
  const check = canRemindNow(med, dbDose, ctx.now);
  session.checks.push(...check.checks);
  session.staged.push({ type: 'dose_statement', doseId, kind: status });
  const family = ctx.p.contacts.family.name;
  const lang = ctx.p.elder.language;
  const kn = lang === 'kn-IN';
  const en = lang === 'en-IN';
  const elder = kn || en ? ctx.p.elder.addressAs : toDevanagari(ctx.p.elder.addressAs);
  const hold = dbDose.status === 'taken' || status === 'unsure' || dbDose.status === 'unsure';
  const prompt = hold
    ? `${holdDoseLine(lang)} ${kn ? `ನಾನು ${family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ, ಏನು ಮಾಡಬೇಕು ಎಂದು ಅವರು ಹೇಳುತ್ತಾರೆ.` : en ? `I am telling ${family} now, and they will tell you what to do.` : `मैं ${family} को बता रही हूँ, वे बताएंगे क्या करना है।`}`
    : !check.ok
    ? (kn ? `ಈಗ ನಿಲ್ಲಿ. ನಾನು ${family} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : en ? `Please wait for now. I will ask ${family} and let you know.` : `अभी रुक जाइए। मैं ${family} से पूछ कर आपको बताती हूँ।`)
    : (kn ? `ಪರವಾಗಿಲ್ಲ, ${elder}. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ. ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : en ? `No problem, ${elder}. Please take it now. I will check back in ${FOLLOW_UP_MIN} minutes.` : `कोई बात नहीं, ${elder}। अभी ले लीजिए। मैं ${FOLLOW_UP_MIN} मिनट बाद पूछूंगी।`);
  session.spokenPrompts.push(prompt);
  if (hold) session.requiredChecks.push({ rule: 'Unsure: tells her not to take another dose', check: saysHoldDose });
  if (hold || !check.ok) {
    session.requiredChecks.push({ rule: 'Consult reply keeps family name', check: (r) => hasFamilyMentioned(r, family) });
  } else {
    session.requiredChecks.push({ rule: 'Follow-up keeps check-back minutes', check: (r) => hasMinutesMentioned(r, FOLLOW_UP_MIN) });
  }
  return { ok: true, result: { ok: true, doseId, status, withinWindow: check.ok, spokenPrompt: prompt } };
}

function execTool(tc: AgentToolCall, session: Session, ctx: AgentContext): ToolOutcome {
  session.toolsUsed.push(tc.name);

  switch (tc.name) {
    case 'read_schedule': {
      const today = dateKey(ctx.now);
      const todayDoses = ctx.doses.filter((d) => d.date === today).map((d) => {
        const med = ctx.p.medicines.find((m) => m.id === d.medicineId);
        return {
          doseId: d.id,
          medicineId: d.medicineId,
          medicineName: med?.name ?? d.medicineId,
          description: med?.description ?? '',
          slot: d.slot,
          scheduledAt: clockText(d.scheduled),
          status: d.status,
          callbacks: d.callbacks,
          followUps: d.followUps ?? 0,
          highRisk: med ? isHighRisk(med) : true,
          deadlineAt: med ? clockText(deadline(med, d)) : '',
          pastDeadline: med ? ctx.now > deadline(med, d) : true,
          stockLeft: med ? stockLeft(med, ctx.stock.find((s) => s.medicineId === med.id), ctx.doses) : 0,
        };
      });
      return {
        ok: true,
        result: {
          time: hhmm(ctx.now),
          learningDay: ctx.learningDay,
          activeCall: session.previewCall
            ? {
              state: session.previewCall.state,
              currentDose: session.previewCall.doses[session.previewCall.index],
              notTaken: session.previewCall.notTaken,
              boxChecked: session.previewCall.boxChecked,
            }
            : null,
          activeQuestion: session.previewQuestion,
          doses: todayDoses,
        },
      };
    }

    case 'read_approved_memory': {
      return {
        ok: true,
        result: {
          addressAs: ctx.p.elder.addressAs,
          language: ctx.p.elder.language,
          familyName: ctx.p.contacts.family.name,
          familyRelation: ctx.p.contacts.family.relation,
          conditions: ctx.p.elder.conditions,
          allergies: ctx.p.elder.allergies,
          avoid: ctx.p.elder.avoid,
          allowedFoods: ctx.p.elder.allowed ?? [],
          hasGlucometer: ctx.p.elder.hasGlucometer,
          hasBpMachine: Boolean(ctx.p.elder.hasBpMachine),
          canTakePhotos: ctx.p.elder.canTakePhotos,
          combinations: ctx.p.combinations,
          comfortPlan: ctx.p.comfortPlan.map((c) => ({ symptom: c.symptom, steps: c.steps, hasLowSugarStep: Boolean(c.lowSugarStep) })),
          medicines: ctx.p.medicines.map((m) => ({
            id: m.id,
            name: m.name,
            herName: ctx.beliefs.find((b) => b.key === `name.${m.id}`)?.value,
            purpose: m.purpose,
            description: m.description,
            times: m.schedule,
            ...((m.everyDays ?? 1) >= 2 ? { everyDays: m.everyDays, dueToday: dueOn(m, dateKey(ctx.now)) } : {}),
            unit: m.unit,
            storage: m.storage ?? '',
            flexMin: m.flexMin,
          })),
          routine: Object.fromEntries(ctx.beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => [b.key.slice(8), b.value])),
          medicineNames: Object.fromEntries(ctx.beliefs.filter((b) => b.key.startsWith('name.')).map((b) => [b.key.slice(5), b.value])),
        },
      };
    }

    case 'read_history_patterns': {
      const rawDays = tc.args.days;
      if (rawDays !== undefined && (typeof rawDays !== 'number' || !Number.isFinite(rawDays))) {
        return { ok: false, detail: 'Invalid days parameter for history lookup', checks: [] };
      }
      const days = rawDays === undefined ? 14 : Math.max(1, Math.min(60, Math.trunc(rawDays)));
      return {
        ok: true,
        result: summarizeHistoryPatterns(ctx.p, ctx.doses, ctx.episodes ?? [], ctx.summaries ?? [], ctx.now, days),
      };
    }

    case 'record_observation': {
      const kind = strArg(tc.args, 'kind', 30) as 'mood' | 'symptom' | 'routine' | 'adherence' | 'note' | null;
      const summary = strArg(tc.args, 'summary', 200);
      if (!kind || !OBSERVATION_KINDS.has(kind) || !summary) {
        return { ok: false, detail: 'Invalid observation kind or summary', checks: [] };
      }
      const obsChecks = [checkDoseWords(summary), checkMedicalAdvice(summary)];
      session.checks.push(...obsChecks);
      const failed = obsChecks.find((c) => !c.passed);
      if (failed) return { ok: false, detail: failed.detail ?? 'Observation blocked by guardrails', checks: obsChecks };
      const rawSalience = tc.args.salience;
      const salience = typeof rawSalience === 'number' && Number.isFinite(rawSalience)
        ? Math.max(0.2, Math.min(0.8, rawSalience))
        : (kind === 'symptom' || kind === 'adherence' ? 0.6 : 0.4);
      session.staged.push({ type: 'observation', kind, summary, salience });
      return { ok: true, result: { ok: true, recorded: kind, summary } };
    }

    case 'remember_fact': {
      const topic = strArg(tc.args, 'topic', 40);
      const fact = strArg(tc.args, 'fact', 200);
      if (!topic || !fact) return { ok: false, detail: 'Invalid fact topic or text', checks: [] };
      const factChecks = [checkDoseWords(fact), checkMedicalAdvice(fact)];
      session.checks.push(...factChecks);
      const failed = factChecks.find((c) => !c.passed);
      if (failed) return { ok: false, detail: failed.detail ?? 'Fact blocked by guardrails', checks: factChecks };
      session.staged.push({ type: 'fact', topic, fact });
      return { ok: true, result: { ok: true, remembered: topic } };
    }

    case 'schedule_checkin': {
      const topic = strArg(tc.args, 'topic', 120);
      const rawMin = tc.args.minutes;
      const minutes = typeof rawMin === 'number' && Number.isFinite(rawMin) ? Math.trunc(rawMin) : null;
      if (!topic || minutes === null || minutes < 5 || minutes > 180) {
        return { ok: false, detail: 'Invalid check-in minutes (5-180) or topic', checks: [] };
      }
      if (ctx.extra.alertLevel === 'emergency') {
        return { ok: false, detail: 'Cannot schedule routine check-in during emergency', checks: [] };
      }
      const topicChecks = [checkDoseWords(topic), checkMedicalAdvice(topic)];
      session.checks.push(...topicChecks);
      const failed = topicChecks.find((c) => !c.passed);
      if (failed) return { ok: false, detail: failed.detail ?? 'Check-in topic blocked by guardrails', checks: topicChecks };
      session.staged.push({ type: 'checkin', minutes, topic });
      return { ok: true, result: { ok: true, scheduledInMinutes: minutes, topic } };
    }

    case 'propose_dose_status':
      return execDoseStatus(tc, session, ctx);

    case 'schedule_callback': {
      const doseId = strArg(tc.args, 'doseId', 80);
      const rawMin = tc.args.minutes;
      if (rawMin !== undefined && (typeof rawMin !== 'number' || !Number.isFinite(rawMin))) {
        return { ok: false, detail: 'Invalid doseId or callback minutes', checks: [] };
      }
      const parsedArg = rawMin === undefined ? undefined : Math.trunc(rawMin);
      if (parsedArg !== undefined && (parsedArg < 1 || parsedArg > 180)) {
        return { ok: false, detail: 'Invalid doseId or callback minutes', checks: [] };
      }
      const heardMinutes = matchIntent(ctx.heard).extracted.minutes;
      const minutes = heardMinutes !== undefined && heardMinutes >= 1 && heardMinutes <= 180
        ? heardMinutes
        : (parsedArg ?? DEFAULT_CALLBACK_MIN);
      if (!doseId || minutes < 1 || minutes > 180) {
        return { ok: false, detail: 'Invalid doseId or callback minutes', checks: [] };
      }
      if (!session.previewCall || session.previewCall.doses[session.previewCall.index]?.doseId !== doseId) {
        return { ok: false, detail: 'Callback requires an active call for that dose', checks: [] };
      }
      const dbDose = ctx.doses.find((d) => d.id === doseId);
      if (!dbDose) return { ok: false, detail: 'Dose not found', checks: [] };
      const statusCheck = checkDoseStatus(dbDose.status);
      session.checks.push(statusCheck);
      if (!statusCheck.passed) return { ok: false, detail: statusCheck.detail ?? 'Dose already finalized', checks: [statusCheck] };
      const res = runCallEvent(session, ctx, {
        type: 'reply',
        intent: { intent: 'LATER', score: 1, extracted: { minutes } },
        yesNo: null,
        lowConfidence: false,
        number: null,
        text: ctx.heard,
      });
      return { ok: true, result: { ok: true, minutes, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
    }

    case 'record_stock_count': {
      const medicineId = strArg(tc.args, 'medicineId', 40);
      const rawCount = tc.args.count;
      const count = typeof rawCount === 'number' && Number.isFinite(rawCount) ? Math.trunc(rawCount) : null;
      if (!medicineId || !ctx.p.medicines.some((m) => m.id === medicineId) || count === null || count < 0 || count > 1000) {
        return { ok: false, detail: 'Invalid medicineId or stock count', checks: [] };
      }
      if (session.previewCall && session.previewCall.doses[session.previewCall.index]?.medicineId === medicineId) {
        if (count === 0 && session.previewCall.state !== 'STOCK_ASK') {
          const res = runCallEvent(session, ctx, {
            type: 'reply',
            intent: { intent: 'STOCK_OUT', score: 1, extracted: {} },
            yesNo: null,
            lowConfidence: false,
            number: 0,
            text: ctx.heard,
          });
          return { ok: true, result: { ok: true, stock: 0, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
        }
        if (session.previewCall.state === 'STOCK_ASK') {
          const res = runCallEvent(session, ctx, {
            type: 'reply',
            intent: { intent: 'UNKNOWN', score: 0, extracted: {} },
            yesNo: null,
            lowConfidence: false,
            number: count,
            text: ctx.heard,
          });
          session.requiredChecks.push({
            rule: 'Stock reply keeps count and family name',
            check: (r) => new RegExp(`\\b${count}\\b`).test(normalize(r)) && hasFamilyMentioned(r, ctx.p.contacts.family.name),
          });
          return { ok: true, result: { ok: true, stock: count, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
        }
      }
      session.staged.push({ type: 'stock_count', medicineId, count });
      return { ok: true, result: { ok: true, medicineId, count } };
    }

    case 'record_routine_time': {
      const anchor = strArg(tc.args, 'anchor', 20) as Anchor | null;
      const time = strArg(tc.args, 'time', 10);
      if (!anchor || !ANCHORS.includes(anchor) || !time || !TIME_RE.test(time)) {
        return { ok: false, detail: 'Invalid routine anchor or HH:MM time', checks: [] };
      }
      const plan = planRoutineShift(ctx.p, anchor, time, ctx.reminders, dateKey(ctx.now));
      session.checks.push(...plan.moves.flatMap((m) => m.checks), ...plan.approvals.flatMap((a) => a.checks), ...plan.blocked.flatMap((b) => b.checks));
      session.staged.push({ type: 'routine', anchor, time });
      if (session.previewQuestion?.key.startsWith('routine.')) {
        session.previewQuestion = null;
        session.clearQuestion = true;
      }
      return {
        ok: true,
        result: {
          ok: true,
          anchor,
          time,
          movedReminders: plan.moves.map((m) => `${m.medicine}: ${m.from} -> ${time}`),
          pendingFamilyApprovals: plan.approvals.map((a) => a.reason),
          blockedReminders: plan.blocked.map((b) => b.medicine),
        },
      };
    }

    case 'record_medicine_name': {
      const medicineId = strArg(tc.args, 'medicineId', 40);
      const name = strArg(tc.args, 'name', 50);
      if (!medicineId || !ctx.p.medicines.some((m) => m.id === medicineId) || !name) {
        return { ok: false, detail: 'Invalid medicineId or name', checks: [] };
      }
      if (['nahi', 'pata nahi', 'yaad nahi', 'no', 'ಇಲ್ಲ', 'ಗೊತ್ತಿಲ್ಲ', 'ನೆನಪಿಲ್ಲ'].includes(normalize(name))) {
        return { ok: false, detail: 'Unclear phrase cannot be recorded as medicine name', checks: [] };
      }
      session.staged.push({ type: 'med_name', medicineId, name, explicit: Boolean(tc.args.explicit ?? true) });
      if (session.previewQuestion?.key === `name.${medicineId}`) {
        session.previewQuestion = null;
        session.clearQuestion = true;
      }
      return { ok: true, result: { ok: true, medicineId, name } };
    }

    case 'record_belief_check': {
      const beliefKey = strArg(tc.args, 'beliefKey', 60);
      const confirmed = tc.args.confirmed;
      if (!beliefKey || typeof confirmed !== 'boolean' || session.previewQuestion?.key !== `check.${beliefKey}`) {
        return { ok: false, detail: 'Belief check does not match active check question', checks: [] };
      }
      const yesNo = ctx.lowConfidence ? null : parseYesNo(ctx.heard);
      const expected = confirmed ? 'yes' : 'no';
      if (yesNo !== expected) {
        const check: GuardrailCheck = { rule: 'Ambiguous replies never confirm belief', passed: false, detail: `Heard "${ctx.heard}"` };
        session.checks.push(check);
        return { ok: false, detail: check.detail!, checks: [check] };
      }
      session.staged.push({ type: 'belief_check', key: beliefKey, confirmed });
      session.previewQuestion = null;
      session.clearQuestion = true;
      return { ok: true, result: { ok: true, beliefKey, confirmed } };
    }

    case 'propose_reminder_shift': {
      const medicineId = strArg(tc.args, 'medicineId', 40);
      const slot = strArg(tc.args, 'slot', 10);
      const toTime = strArg(tc.args, 'toTime', 10);
      const reason = strArg(tc.args, 'reason', 160) ?? `Shift ${slot} to ${toTime}`;
      const med = medicineId ? ctx.p.medicines.find((m) => m.id === medicineId) : undefined;
      if (!med || !slot || !toTime || !TIME_RE.test(toTime) || !med.schedule.some((s) => s.time === slot)) {
        return { ok: false, detail: 'Invalid medicine, slot, or time for reminder shift', checks: [] };
      }
      const diff = Math.abs(minutesOf(toTime) - minutesOf(slot));
      const flexCheck: GuardrailCheck = { rule: `Inside the ±${med.flexMin} min flex window`, passed: diff <= med.flexMin, detail: `${diff} min from ${slot}` };
      session.checks.push(flexCheck);
      const others = ctx.p.medicines.filter((m) => m.id !== med.id).flatMap((m) => m.schedule.map((s) => ({ name: m.name, time: s.time })));
      const combo = checkCombination({ name: med.name, time: toTime }, others, ctx.p.combinations);
      session.checks.push(combo);
      session.staged.push({ type: 'reminder_shift', medicineId: med.id, slot, toTime, reason });
      return {
        ok: true,
        result: {
          ok: true,
          withinFlexWindow: flexCheck.passed,
          safeCombination: combo.passed,
          outcome: !flexCheck.passed ? 'needs_family_approval' : !combo.passed ? 'blocked_combination' : 'moved_for_today',
        },
      };
    }

    case 'suggest_comfort_step': {
      const symptom = strArg(tc.args, 'symptom', 30);
      if (!symptom || !COMFORT_SYMPTOMS.has(symptom)) {
        return { ok: false, detail: 'Unsupported comfort symptom', checks: [] };
      }
      const entry = ctx.p.comfortPlan.find((e) => e.symptom === symptom);
      const checked = (entry?.steps ?? []).map((s) => guard('suggestion', checkSuggestion(s, ctx.p.comfortPlan, ctx.p.elder)));
      session.checks.push(...(entry ? checked.flatMap((c) => c.checks) : [{ rule: 'In the comfort plan', passed: false, detail: `No plan for ${symptom}` }]));
      const safeSteps = (entry?.steps ?? []).filter((_, i) => checked[i]?.allowed);
      session.staged.push({ type: 'comfort', symptom });
      const kn = ctx.p.elder.language === 'kn-IN';
      const en = ctx.p.elder.language === 'en-IN';
      const elder = kn || en ? ctx.p.elder.addressAs : toDevanagari(ctx.p.elder.addressAs);
      const prompt = safeSteps.length
        ? [
          kn ? `ಭಯಪಡಬೇಡಿ, ${elder}.` : en ? `Don't worry, ${elder}.` : `घबराइए मत, ${elder}।`,
          ...safeSteps,
          ...(entry?.lowSugarStep && ctx.p.elder.hasGlucometer ? [kn ? 'ಶುಗರ್ ಎಷ್ಟು ಬಂದಿದೆ?' : en ? 'What is your sugar reading?' : 'शुगर कितनी आई?'] : []),
        ].join(' ')
        : (kn ? `ನಾನು ${ctx.p.contacts.family.name} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : en ? `I am letting ${ctx.p.contacts.family.name} know.` : `मैं ${ctx.p.contacts.family.name} को खबर कर रही हूँ।`);
      session.spokenPrompts.push(prompt);
      if (safeSteps.length) {
        session.requiredChecks.push({
          rule: 'Comfort reply keeps approved comfort-plan steps',
          check: (r) => safeSteps.every((step) => normalize(r).includes(normalize(step)))
            && (!(entry?.lowSugarStep && ctx.p.elder.hasGlucometer) || hasQuestionPrompt(r)),
        });
      } else {
        session.requiredChecks.push({
          rule: 'Watch escalation keeps family name',
          check: (r) => hasFamilyMentioned(r, ctx.p.contacts.family.name),
        });
      }
      return { ok: true, result: { ok: true, symptom, approvedSteps: safeSteps, escalatedToWatch: !safeSteps.length, spokenPrompt: prompt } };
    }

    case 'propose_health_change': {
      const field = strArg(tc.args, 'field', 30);
      if (
        /\?$/.test(ctx.heard.trim()) ||
        isAskingAllowedFoods(ctx.heard) ||
        /^(kya|can i|should i|may i|do i|ಏನು)\b/.test(normalize(ctx.heard)) ||
        /(?:ಬಹುದಾ|ಇದೆಯಾ|ಹೌದಾ)(?:\s|$)/.test(normalize(ctx.heard))
      ) {
        return { ok: false, detail: 'Questions cannot propose health memory changes', checks: [] };
      }
      if (field === 'hasBpMachine') {
        if (typeof tc.args.hasBpMachine !== 'boolean') return { ok: false, detail: 'Missing boolean hasBpMachine', checks: [] };
        const prev = Boolean(ctx.p.elder.hasBpMachine);
        if (tc.args.hasBpMachine === prev) return { ok: true, result: { ok: true, unchanged: true } };
        session.staged.push({
          type: 'health_change',
          proposal: {
            field: 'hasBpMachine',
            fromValue: prev ? 'Yes' : 'No',
            toValue: tc.args.hasBpMachine ? 'Yes' : 'No',
            reason: `${ctx.p.elder.addressAs} said: "${ctx.heard.trim()}"`,
            payload: { hasBpMachine: tc.args.hasBpMachine },
          },
        });
        return { ok: true, result: { ok: true, pendingFamilyApproval: true, field: 'hasBpMachine' } };
      }
      if (field === 'allowed') {
        const food = strArg(tc.args, 'allowedFoodToAdd', 40);
        if (!food || /\b(kya|nahi|mat|not|no)\b/.test(normalize(food)) || /(?:^|\s)(?:ಇಲ್ಲ|ಬೇಡ|ಏನು)(?:\s|$)/.test(normalize(food))) {
          return { ok: false, detail: 'Invalid allowed food item', checks: [] };
        }
        const foodChecks = [checkAvoid(food, ctx.p.elder), checkDoseWords(food), checkMedicalAdvice(food)];
        session.checks.push(...foodChecks);
        const failed = foodChecks.find((c) => !c.passed);
        if (failed) return { ok: false, detail: failed.detail ?? 'Food is blocked by guardrails', checks: foodChecks };
        const cur = (ctx.p.elder.allowed ?? []).map((x) => x.trim()).filter(Boolean);
        if (cur.some((x) => normalize(x) === normalize(food))) return { ok: true, result: { ok: true, alreadyListed: true } };
        const next = [...cur, food];
        session.staged.push({
          type: 'health_change',
          proposal: {
            field: 'allowed',
            fromValue: cur.join(', ') || 'None',
            toValue: next.join(', '),
            reason: `${ctx.p.elder.addressAs} said: "${ctx.heard.trim()}"`,
            payload: { allowed: next },
          },
        });
        return { ok: true, result: { ok: true, pendingFamilyApproval: true, field: 'allowed', suggested: next } };
      }
      return { ok: false, detail: `AI cannot propose changes to ${field ?? 'unknown'}`, checks: [{ rule: 'Protected health records', passed: false, detail: 'Only allowed foods and BP machine can be proposed' }] };
    }

    case 'record_bp_reading': {
      const reading = strArg(tc.args, 'reading', 20);
      if (!ctx.p.elder.hasBpMachine) {
        const check: GuardrailCheck = { rule: 'Has approved BP machine', passed: false, detail: 'BP machine is not approved in records' };
        session.checks.push(check);
        return { ok: false, detail: check.detail!, checks: [check] };
      }
      if (!reading || !BP_RE.test(reading) || /\?$/.test(ctx.heard.trim())) {
        return { ok: false, detail: 'Invalid BP reading or question', checks: [] };
      }
      session.staged.push({ type: 'bp_reading', reading });
      return { ok: true, result: { ok: true, logged: reading } };
    }

    case 'ask_family': {
      // A statement is not a question for the family: let the model answer what she said instead.
      if (!soundsLikeAsking(ctx.heard)) {
        return { ok: true, result: { ok: false, detail: 'She did not ask anything. Do not involve the family; reply to what she said.' } };
      }
      const reason = strArg(tc.args, 'reason', 200) ?? 'AI asked the family';
      session.staged.push({ type: 'ask_family', reason });
      const prompt = ctx.p.elder.language === 'kn-IN'
        ? `ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು ${ctx.p.contacts.family.name} ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.`
        : ctx.p.elder.language === 'en-IN'
          ? `I will ask ${ctx.p.contacts.family.name} this question. They will let you know.`
          : `यह सवाल मैं ${ctx.p.contacts.family.name} से पूछती हूँ। वह आपको बताएंगे।`;
      session.spokenPrompts.push(prompt);
      session.requiredChecks.push({
        rule: 'Ask family reply keeps family name',
        check: (r) => hasFamilyMentioned(r, ctx.p.contacts.family.name),
      });
      return { ok: true, result: { ok: true, spokenPrompt: prompt } };
    }

    case 'alert_family': {
      const title = strArg(tc.args, 'title', 100);
      const message = strArg(tc.args, 'message', 240);
      if (!title || !message) return { ok: false, detail: 'Missing alert title or message', checks: [] };
      const res = guard('alert_family', []);
      session.checks.push(...res.checks);
      session.staged.push({ type: 'alert_family', severity: tc.args.severity === 'info' ? 'info' : 'urgent', title, message });
      return { ok: true, result: { ok: true, alerted: true } };
    }

    case 'raise_emergency': {
      const symptom = strArg(tc.args, 'symptom', 80) ?? 'a serious problem';
      const res = guard('emergency', []);
      session.checks.push(...res.checks);
      return { ok: true, emergency: true, symptom };
    }

    default:
      return { ok: false, detail: `Unknown tool: ${tc.name}`, checks: [] };
  }
}

async function callWithDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, remainingMs: number): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  if (remainingMs <= 0) return { timedOut: true };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      fn(controller.signal).then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve({ timedOut: true });
        }, remainingMs);
      }),
    ]);
    return res;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Run up to `maxSteps` native tool-calling steps within `timeoutMs` total, staging and validating every tool call. */
export async function runAgentLoop(
  llm: LlmCall,
  ctx: AgentContext,
  opts: { timeoutMs?: number; maxSteps?: number; onModelCall?: () => void } = {},
): Promise<AgentLoopOutcome> {
  const maxSteps = opts.maxSteps ?? MAX_AGENT_STEPS;
  const timeoutMs = opts.timeoutMs ?? AGENT_TIMEOUT_MS;
  const deadlineMs = ctx.realNow() + timeoutMs;

  const session: Session = {
    previewCall: ctx.call ? structuredClone(ctx.call) : null,
    previewQuestion: ctx.question ? { ...ctx.question } : null,
    staged: [],
    spokenPrompts: [],
    requiredChecks: [],
    toolsUsed: [],
    checks: [],
    clearQuestion: false,
  };
  const steps: AgentStep[] = [];
  let aiRisk: RiskLevel | undefined;

  const finalizeReply = (rawReply: string): { ok: true; reply: string } | { ok: false; blocked: string } => {
    const whole = stripJunk(rawReply);
    // One question at a time: a second question is cut off, not treated as an unsafe reply.
    const reply = (whole.match(/[?？]/g)?.length ?? 0) > 1 ? whole.slice(0, whole.search(/[?？]/) + 1) : whole;
    if (!reply) return { ok: true, reply: '' };
    const vetted = vetReply({ status: 'ok', reply }, ctx.p);
    session.checks.push(...vetted.checks);
    if (!vetted.allowed) return { ok: false, blocked: reply };
    if (wrongScript(reply, ctx.p.elder.language)) return { ok: true, reply: '' };
    // Never trimmed: a cut-off answer leaves her with half of what she needs. The prompt keeps it short.
    const spoken = reply;
    for (const req of session.requiredChecks) {
      const passed = req.check(reply);
      session.checks.push({ rule: req.rule, passed, ...(passed ? {} : { detail: 'Generated reply omitted required content; used scripted fallback' }) });
      if (!passed) return { ok: true, reply: '' };
    }
    return { ok: true, reply: spoken };
  };

  const done = (reply: string): AgentLoopOutcome => ({
    outcome: 'ok',
    reply,
    staged: session.staged,
    spokenPrompts: session.spokenPrompts,
    nextPrompt: session.nextPrompt,
    toolsUsed: session.toolsUsed,
    checks: session.checks,
    clearQuestion: session.clearQuestion,
    aiRisk,
  });

  for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
    const req = buildRequest(ctx.p, ctx.beliefs, ctx.extra.turns ?? [], ctx.heard, {
      ...ctx.extra,
      doses: ctx.doses,
      episodes: ctx.episodes,
      summaries: ctx.summaries,
      now: ctx.now,
      steps: steps.length ? steps : undefined,
    });
    const remaining = deadlineMs - ctx.realNow();
    let res: LlmResponse;
    try {
      const raced = await callWithDeadline((signal) => {
        opts.onModelCall?.();
        return llm(req, { signal });
      }, remaining);
      if (raced.timedOut) {
        return { outcome: 'fallback', reason: 'timeout', detail: `AI timed out after ${timeoutMs}ms`, checks: session.checks };
      }
      res = raced.value;
    } catch {
      return { outcome: 'fallback', reason: 'error', detail: 'AI call threw an error', checks: session.checks };
    }

    if (!res || typeof res !== 'object') {
      return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI returned invalid response', checks: session.checks };
    }
    if (res.status === 'key_not_set') return { outcome: 'key_not_set' };
    if (res.status !== 'ok') {
      return { outcome: 'fallback', reason: 'error', detail: 'AI route returned an error', checks: session.checks };
    }

    if (res.risk === 'low' || res.risk === 'medium' || res.risk === 'high' || res.risk === 'emergency') aiRisk = higherRisk(aiRisk ?? 'low', res.risk);

    // Legacy single-turn action compatibility (used by existing llm.test.ts mocks)
    if (!res.toolCalls?.length && res.action) {
      return { outcome: 'legacy', response: res };
    }

    if (res.toolCalls !== undefined && !Array.isArray(res.toolCalls)) {
      return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI returned malformed toolCalls', checks: session.checks };
    }
    const toolCalls = res.toolCalls ?? [];
    if (toolCalls.some((tc) => !tc || typeof tc !== 'object' || typeof tc.name !== 'string' || !tc.args || typeof tc.args !== 'object' || Array.isArray(tc.args))) {
      return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI returned malformed tool call entry', checks: session.checks };
    }
    const messageText = typeof res.reply === 'string' ? res.reply.trim() : '';
    let reply = messageText;
    if (!reply) {
      for (const tc of toolCalls) {
        const say = PASS_ON_TOOLS.has(tc.name) && typeof tc.args.say === 'string' ? tc.args.say.trim() : '';
        if (say) { reply = say; break; }
      }
    }

    if (!toolCalls.length) {
      if (!reply && !session.spokenPrompts.length) {
        return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI returned neither tool calls nor reply', checks: session.checks };
      }
      const fin = finalizeReply(reply);
      if (!fin.ok) return { outcome: 'guardrail_blocked_reply', reply: fin.blocked, checks: session.checks };
      // A reply that was nothing but notes or the wrong script must not become silence.
      if (!fin.reply && !session.spokenPrompts.length && !session.staged.length) {
        return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI reply held nothing that could be spoken', checks: session.checks };
      }
      return done(fin.reply);
    }

    const toolResults: AgentToolResult[] = [];
    for (const tc of toolCalls) {
      const out = execTool(tc, session, ctx);
      if (!out.ok) {
        return { outcome: 'fallback', reason: 'guardrail_rejected', detail: out.detail, checks: session.checks };
      }
      if ('emergency' in out) {
        return { outcome: 'emergency', symptom: out.symptom, toolsUsed: session.toolsUsed, checks: session.checks };
      }
      toolResults.push({ id: tc.id, name: tc.name, result: out.result });
    }

    steps.push({ assistantText: messageText || undefined, toolCalls, toolResults });

    // Her reply came in the same message as the tools, and no tool result could change what should be
    // said: speak it now and save a second round trip. A reply that fails a check gets its second step.
    if (reply && stepIdx < maxSteps - 1 && toolCalls.every((tc, i) => resultCannotChangeReply(tc, toolResults[i], ctx))) {
      const fin = finalizeReply(reply);
      if (!fin.ok) return { outcome: 'guardrail_blocked_reply', reply: fin.blocked, checks: session.checks };
      if (fin.reply) return done(fin.reply);
    }

    // If we hit the final allowed step and a staged tool already produced a scripted prompt (or reply is safe), finish cleanly.
    if (stepIdx === maxSteps - 1) {
      const fin = finalizeReply(reply);
      if (!fin.ok) return { outcome: 'guardrail_blocked_reply', reply: fin.blocked, checks: session.checks };
      if (session.spokenPrompts.length || fin.reply) return done(fin.reply);
    }
  }

  return { outcome: 'fallback', reason: 'max_steps', detail: `AI exceeded max steps (${maxSteps})`, checks: session.checks };
}
