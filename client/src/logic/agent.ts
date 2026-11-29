import type { AgentStep, AgentToolCall, AgentToolResult } from '../../../server/llm';
import { AGENT_TIMEOUT_MS, buildRequest, MAX_AGENT_STEPS, vetReply, type BuildRequestExtra, type LlmCall, type LlmResponse } from './deliberate';
import { transition, type Call, type CallEffect, type CallEvent } from './doseCall';
import { canRemindNow, deadline, isHighRisk, unsurePlan } from './dosePolicy';
import { checkAvoid, checkCombination, checkDoseStatus, checkDoseWords, checkMedicalAdvice, checkSuggestion, guard } from './guardrails';
import { isAskingAllowedFoods, type ProposedHealthChange } from './healthMemory';
import { matchIntent, parseYesNo } from './intents';
import type { Question } from './learning';
import { normalize } from './normalize';
import { ANCHORS, planRoutineShift } from './routine';
import { stockLeft } from './scheduler';
import { clockText, dateKey, hhmm, minutesOf } from './time';
import type { Anchor, Belief, Dose, GuardrailCheck, ProtectedItem, Reminder, StockRecord } from '../store/types';

export type StagedAction =
  | { type: 'call_transition'; nextCall: Call; effects: CallEffect[]; spoken: string[]; nextPrompt?: string }
  | { type: 'dose_statement'; doseId: string; kind: 'not_taken' | 'forgot' | 'unsure' }
  | { type: 'stock_count'; medicineId: string; count: number }
  | { type: 'routine'; anchor: Anchor; time: string }
  | { type: 'med_name'; medicineId: string; name: string; explicit: boolean }
  | { type: 'belief_check'; key: string; confirmed: boolean }
  | { type: 'reminder_shift'; medicineId: string; slot: string; toTime: string; reason: string }
  | { type: 'comfort'; symptom: string }
  | { type: 'health_change'; proposal: ProposedHealthChange }
  | { type: 'bp_reading'; reading: string }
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
  };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const BP_RE = /^\d{2,3}\/\d{2,3}$/;
const COMFORT_SYMPTOMS = new Set(['dizzy', 'acidity', 'sleep', 'anxiety', 'weakness']);

interface Session {
  previewCall: Call | null;
  previewQuestion: (Question & { retried?: boolean }) | null;
  staged: StagedAction[];
  spokenPrompts: string[];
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
  return { nextCall: call, effects, spoken, nextPrompt };
}

function execDoseStatus(tc: AgentToolCall, session: Session, ctx: AgentContext): ToolOutcome {
  const status = strArg(tc.args, 'status', 30);
  const doseId = strArg(tc.args, 'doseId', 80);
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
  const kn = ctx.p.elder.language === 'kn-IN';
  const prompt = dbDose.status === 'taken' || status === 'unsure' || dbDose.status === 'unsure' || !check.ok
    ? (kn ? `ಈಗ ನಿಲ್ಲಿ. ನಾನು ${family} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Abhi ruk jaiye. Main ${family} se pooch kar aapko batati hoon.`)
    : (kn ? `ಪರವಾಗಿಲ್ಲ, ${ctx.p.elder.addressAs}. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ. ನಾನು 10 ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : `Koi baat nahi, ${ctx.p.elder.addressAs}. Abhi le lijiye. Main 10 minute baad poochungi.`);
  session.spokenPrompts.push(prompt);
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
          allowedFoods: ctx.p.elder.allowed ?? [],
          hasGlucometer: ctx.p.elder.hasGlucometer,
          hasBpMachine: Boolean(ctx.p.elder.hasBpMachine),
          canTakePhotos: ctx.p.elder.canTakePhotos,
          comfortPlan: ctx.p.comfortPlan.map((c) => ({ symptom: c.symptom, steps: c.steps, hasLowSugarStep: Boolean(c.lowSugarStep) })),
          medicines: ctx.p.medicines.map((m) => ({
            id: m.id, name: m.name, purpose: m.purpose, description: m.description, unit: m.unit, storage: m.storage ?? '', flexMin: m.flexMin,
          })),
          routine: Object.fromEntries(ctx.beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => [b.key.slice(8), b.value])),
          medicineNames: Object.fromEntries(ctx.beliefs.filter((b) => b.key.startsWith('name.')).map((b) => [b.key.slice(5), b.value])),
        },
      };
    }

    case 'propose_dose_status':
      return execDoseStatus(tc, session, ctx);

    case 'schedule_callback': {
      const doseId = strArg(tc.args, 'doseId', 80);
      const rawMin = tc.args.minutes;
      const minutes = rawMin === undefined ? 30 : typeof rawMin === 'number' && Number.isFinite(rawMin) ? Math.trunc(rawMin) : null;
      if (!doseId || minutes === null || minutes < 1 || minutes > 180) {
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
      return { ok: true, result: { ok: true, nextState: res.nextCall.state, spokenPrompt: res.spoken.join(' ') } };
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
      const prompt = safeSteps.length
        ? [
          kn ? `ಭಯಪಡಬೇಡಿ, ${ctx.p.elder.addressAs}.` : `Ghabraiye mat, ${ctx.p.elder.addressAs}.`,
          ...safeSteps,
          ...(entry?.lowSugarStep && ctx.p.elder.hasGlucometer ? [kn ? 'ಶುಗರ್ ಎಷ್ಟು ಬಂದಿದೆ?' : 'Sugar kitni aayi?'] : []),
        ].join(' ')
        : (kn ? `ನಾನು ${ctx.p.contacts.family.name} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : `Main ${ctx.p.contacts.family.name} ko khabar kar rahi hoon.`);
      session.spokenPrompts.push(prompt);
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
      const reason = strArg(tc.args, 'reason', 200) ?? 'AI asked the family';
      session.staged.push({ type: 'ask_family', reason });
      const prompt = ctx.p.elder.language === 'kn-IN'
        ? `ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು ${ctx.p.contacts.family.name} ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.`
        : `Yeh sawaal main ${ctx.p.contacts.family.name} se poochti hoon. Woh aapko batayenge.`;
      session.spokenPrompts.push(prompt);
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
  opts: { timeoutMs?: number; maxSteps?: number } = {},
): Promise<AgentLoopOutcome> {
  const maxSteps = opts.maxSteps ?? MAX_AGENT_STEPS;
  const timeoutMs = opts.timeoutMs ?? AGENT_TIMEOUT_MS;
  const deadlineMs = ctx.realNow() + timeoutMs;

  const session: Session = {
    previewCall: ctx.call ? structuredClone(ctx.call) : null,
    previewQuestion: ctx.question ? { ...ctx.question } : null,
    staged: [],
    spokenPrompts: [],
    toolsUsed: [],
    checks: [],
    clearQuestion: false,
  };
  const steps: AgentStep[] = [];

  for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
    const req = buildRequest(ctx.p, ctx.beliefs, ctx.extra.turns ?? [], ctx.heard, {
      ...ctx.extra,
      steps: steps.length ? steps : undefined,
    });
    const remaining = deadlineMs - ctx.realNow();
    let res: LlmResponse;
    try {
      const raced = await callWithDeadline((signal) => llm(req, { signal }), remaining);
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

    // Legacy single-turn action compatibility (used by existing llm.test.ts mocks)
    if (!res.toolCalls?.length && res.action) {
      return { outcome: 'legacy', response: res };
    }

    const toolCalls = res.toolCalls ?? [];
    const reply = typeof res.reply === 'string' ? res.reply.trim() : '';

    if (!toolCalls.length) {
      if (!reply && !session.spokenPrompts.length) {
        return { outcome: 'fallback', reason: 'invalid_output', detail: 'AI returned neither tool calls nor reply', checks: session.checks };
      }
      if (reply) {
        const vetted = vetReply({ status: 'ok', reply }, ctx.p);
        session.checks.push(...vetted.checks);
        if (!vetted.allowed) {
          return { outcome: 'guardrail_blocked_reply', reply, checks: session.checks };
        }
      }
      return {
        outcome: 'ok',
        reply,
        staged: session.staged,
        spokenPrompts: session.spokenPrompts,
        nextPrompt: session.nextPrompt,
        toolsUsed: session.toolsUsed,
        checks: session.checks,
        clearQuestion: session.clearQuestion,
      };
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

    steps.push({ assistantText: reply || undefined, toolCalls, toolResults });

    // If we hit the final allowed step and a staged tool already produced a scripted prompt (or reply is safe), finish cleanly.
    if (stepIdx === maxSteps - 1) {
      if (reply) {
        const vetted = vetReply({ status: 'ok', reply }, ctx.p);
        session.checks.push(...vetted.checks);
        if (!vetted.allowed) {
          return { outcome: 'guardrail_blocked_reply', reply, checks: session.checks };
        }
      }
      if (session.spokenPrompts.length || reply) {
        return {
          outcome: 'ok',
          reply,
          staged: session.staged,
          spokenPrompts: session.spokenPrompts,
          nextPrompt: session.nextPrompt,
          toolsUsed: session.toolsUsed,
          checks: session.checks,
          clearQuestion: session.clearQuestion,
        };
      }
    }
  }

  return { outcome: 'fallback', reason: 'max_steps', detail: `AI exceeded max steps (${maxSteps})`, checks: session.checks };
}
