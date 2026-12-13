import { stripJunk, wrongScript } from './tidyReply';
import type { Db } from '../store/db';
import type { Anchor, Approval, ApprovalPayload, Consult, ConsultChoice, ConsultKind, Dose, Elder, HealthFieldKey, MemorySource, ProtectedItem, Task, TranscriptLine } from '../store/types';
import { canRemindNow, deadline, FOLLOW_UP_MIN, holdDoseLine, isHighRisk, isMedicalQuestion, mentionsExtraDose } from './dosePolicy';

/** Words that make a short dose answer a doubt or a question: these go to the full safety path, never the quick one. */
const DOUBT_OR_QUESTION = /\b(?:remember|recall|no idea|idea|certain|sure|think|might|maybe|perhaps|probably|yaad|pata nahi|shayad|twice|two|three|double|do goli|ek aur|dobara|skip|can i|should i|is it ok|what|why|when|which|how|kyun|kya|kab|kaun|kaise|kitne|kitna|chhod)\b/;
import { FOLLOW_UP_MS, stripWakeWord } from '../voice/listeningLoop';
import type { Utterance } from '../voice/recognizer';
import type { SayOptions } from '../voice/speaker';
import { endsWithQuestion, hasFamilyMentioned, hasMedicineInHerWords, hasMinutesMentioned, hasQuestionPrompt, runAgentLoop, spellsMedicineInHindi, type AgentLoopOutcome } from './agent';
import { Care, type PhrasePrompt } from './care';
import { AGENT_TIMEOUT_MS, buildRequest, MAX_AGENT_STEPS, PROACTIVE_TIMEOUT_MS, vetReply, type BuildRequestExtra, type LlmCall, type LlmResponse } from './deliberate';
import { cleanName, consolidate, findUsedName, learningDay, LEARNING_DAYS, parseNameStatement, type BeliefChange } from './consolidation';
import { detectBpReading, detectElderHealthChange, isAskingAllowedFoods, syncHealthBeliefs } from './healthMemory';
import type { PhotoExtraction } from './photoRead';
import { decidePhotoApproval } from './photoMemory';
import { checkQuestion, parseTimeAnswer, questionBank, recheckDays, spokenTime, type Question } from './learning';
import { isExtraDose, isLonely, medicineNameAsk, medicineTimeAsk, mentionsCare, NOT_UNDERSTOOD, smallTalk, tellsFamily, wantsFamilyCall, type SmallTalk } from './offScript';
import { assessOk, assessRecovery, SELF_HARM, worstDistress } from './distress';
import { alertingOnApp, CHECKBACK_MIN, helplinePlaced, messageOnApp, phoneFailed, phonedEarlier, phonePlaced, REASSURANCE_ALERTED, REASSURANCE_RUNG, tryingToPhone } from './escalation';
import { allPassed, checkCombination, checkDoseStatus, checkSuggestion, guard, saysHoldDose } from './guardrails';
import { anchorPhrase, describePill, FINAL_STATES, LOW_STOCK, PART_EN, PURPOSE_LABEL_EN, PURPOSE_LABEL_HI, PURPOSE_LABEL_KN, startCall, transition, type Call, type CallDose, type CallEffect, type CallEvent } from './doseCall';
import { extractPurpose, matchIntent, NEGATED_TAKEN, parseYesNo } from './intents';
import { isBareYes, speechKeyterms } from './interrupt';
import { directAnswer, directAsk } from './honesty';
import { detectLanguage, type SpokenLanguage } from './language';
import { findPhrase, hasPhrase, normalize, parseNumber, toDevanagari, tokens } from './normalize';
import { newId, Records } from './records';
import { askPolice, buildPoliceRequest, type PoliceCall, type PoliceOutcome } from './police';
import type { CallBrief, PhoneCall, PhoneResult } from './phone';
import { assessRisk, unsafeTakeNow, unsureAboutDose, type RiskAssessment, type RiskInput } from './risk';
import { ANCHORS, parseRoutine, planRoutineShift, withReminder } from './routine';
import { dailySummary } from './summary';
import { dueDoses, dueOn, dueTasks, expiredDoses, GRACE_MIN, RING_AGAIN_MIN, stockLeft, syncDoses } from './scheduler';
import { clockText, dateKey, DAY, hhmm, MINUTE, minutesOf, partOfDay } from './time';
import { buildTodayContext } from './today';

/** Elders often pause before answering: wait 12s before counting a silence. */
export const REPLY_TIMEOUT_MS = 12_000;
const RING_TIMEOUT_MS = 30_000;
const OKAY_WORDS = new Set(['thik', 'theek', 'teek', 'tik', 'hai', 'he', 'accha', 'achha', 'acha', 'ok', 'okay', 'ಸರಿ'].map((w) => normalize(w)));
const CALLING_WORDS = new Set(['ji', 'haan', 'han', 'ha', 'haanji', 'yes', 'hello', 'namaste', 'suno', 'sun', 'suniye', 'bolo', 'boliye', 'are', 'arre', 'o', 'hey', 'ಹೇಳು', 'ಹೇಳಿ'].map((w) => normalize(w)));
/** How long after her last words Saathi still answers in the language she was speaking. */
const HEARD_LANGUAGE_MS = 5 * MINUTE;
/** Reply rules about conversation, not about her health. */
const MANNERS_RULES = new Set(['One question at a time', 'No offering food or drink']);
/** Part of the day in Hindi, English and Kannada, as spoken beside a time. */
const DAY_PART = { subah: ['सुबह', 'in the morning', 'ಬೆಳಿಗ್ಗೆ'], dopahar: ['दोपहर', 'in the afternoon', 'ಮಧ್ಯಾಹ್ನ'], shaam: ['शाम', 'in the evening', 'ಸಂಜೆ'], raat: ['रात', 'at night', 'ರಾತ್ರಿ'] } as const;
export const FALLBACK_LINE = 'माफ़ कीजिए, ठीक से सुन नहीं पाई। एक बार फिर बोलिए?';
export const FALLBACK_LINE_EN = "I didn't quite catch that. Are you asking about your medicine?";
export const FALLBACK_LINE_KN = 'ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನೀವು ಮಾತ್ರೆಯ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಾ?';
/** Said when the AI could not be reached, even after a second try. */
export const LINE_BROKE = {
  'hi-IN': 'माफ़ कीजिए, लाइन कट गई थी। एक बार फिर बोलिए?',
  'en-IN': 'Sorry, the line broke up. Could you say that again?',
  'kn-IN': 'ಕ್ಷಮಿಸಿ, ಲೈನ್ ಕಟ್ ಆಯಿತು. ಇನ್ನೊಮ್ಮೆ ಹೇಳುತ್ತೀರಾ?',
} as const;
const CONSULT_OPTIONS: Record<ConsultKind, ConsultChoice[]> = {
  unsure: ['skip', 'take_now', 'will_call'], late: ['skip', 'take_now', 'will_call'], record_conflict: ['skip', 'take_now', 'will_call'],
  question: ['will_call'], blocked: ['will_call'],
};

function isSafeConsultReply(reply: string): boolean {
  const norm = normalize(reply);
  const lower = reply.toLowerCase();
  return !(
    /\b(haan|yes|nahi|no)\b[,!.\s]+(aap|you|it|this|that|take|eat|drink|stop|skip|safe|fine|ok|okay|normal|le|kha|pi|mat)\b/.test(norm) ||
    /\b(it is|it's|this is|that is|that's)\s+(?:completely\s+|totally\s+|perfectly\s+|very\s+)?(safe|unsafe|fine|ok|okay|normal|abnormal|high|low|harmful|dangerous|harmless|allowed|not safe|not allowed|not normal)\b/.test(lower) ||
    /\b(you\s+(?:should|can|may|could|must|need\s+to|do\s+not|don't|shouldn't|cannot|can't)|please)\s+(?:not\s+|never\s+|avoid\s+)?(take|taking|eat|eating|drink|drinking|stop|stopping|skip|skipping|avoid|continue)\b/.test(lower) ||
    /\b(side effects?|reaction|overdose|dosage|empty stomach|with food|before food|after food|before meals?|after meals?|with meals?)\b/.test(lower) ||
    /\b(le\s+(?:sakti|sakta|sakte|lijiye|lo|lena|len|leni chahiye)|kha\s+(?:sakti|sakta|sakte|lijiye|lo|khana)|pi\s+(?:sakti|sakta|sakte|pijiye|piyo)|band\s+kar|mat\s+(?:lijiye|lo|khao|khaiye|piyo|pijiye)|chhod\s+(?:do|dijiye))\b/.test(norm) ||
    /\b(surakshit|nuksaan|nuksan|khatarnak|khali pet|khaali pet|khaane ke baad|khaane se pehle)\b/.test(norm) ||
    /(?:ತೆಗೆದುಕೊಳ್ಳಬಹುದು|ತಗೊಳ್ಳಬಹುದು|ತಿನ್ನಬಹುದು|ಕುಡಿಯಬಹುದು|ನಿಲ್ಲಿಸಿ|ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ|ತಗೋಬೇಡಿ|ತಿನ್ನಬೇಡಿ|ಖಾಲಿ ಹೊಟ್ಟೆ|ಊಟದ ನಂತರ|ಊಟಕ್ಕೆ ಮುಂಚೆ|ನಾರ್ಮಲ್|ಸುರಕ್ಷಿತ|ಅಡ್ಡಪರಿಣಾಮ)/.test(norm)
  );
}

/** One alert covers the replies held back within this time, so the dashboard is not flooded. */
const HELD_ALERT_MS = 30 * MINUTE;
const HELD_TITLE = 'Saathi held back an AI reply';
/** Never said during an emergency: it could stop her from calling. */
const FALSE_COMFORT = /help is (on (the|its) way|coming)|(ambulance|doctor) is (on the way|coming)|you(?:'ll| will| are|'re) (be )?(fine|okay|ok|all right)|no need to (call|worry about calling)|मदद (आ रही|रास्ते)|एम्बुलेंस आ रही|कुछ नहीं होगा|आप ठीक हैं|ಸಹಾಯ ಬರುತ್ತಿದೆ|ಏನೂ ಆಗುವುದಿಲ್ಲ/i;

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
  /** What she last said to Saathi, shown back on her screen. Speech that was not for Saathi is never kept. */
  said = '';
  aiStatus: 'unknown' | 'key_set' | 'key_not_set' = 'unknown';
  aiProvider: 'openai' | 'anthropic' | 'azure' | null = null;
  photoSuggestions: Record<string, PhotoExtraction> = {};
  /** waiting for the AI route to answer */
  thinking = false;
  private ringStarted = { sim: 0, real: 0 };
  private followUpUntil = 0;
  private turn = 0;
  private context: TranscriptLine['context'] = 'chat';
  /** the AI wording about to be spoken, so say() can tell it apart from code's own lines */
  private aiLine: { reply: string; aiRisk?: string; scripted?: string } | null = null;
  private listeners = new Set<() => void>();

  constructor(
    readonly db: Db,
    private voice: Voice,
    private realNow: () => number = Date.now,
    private llm?: LlmCall,
    /** fastClearAnswers (off unless set): clear dose replies skip the AI round-trip. police: checks risky AI wording. */
    private agentOpts: { timeoutMs?: number; maxSteps?: number; fastClearAnswers?: boolean; police?: PoliceCall; policeTimeoutMs?: number; phone?: PhoneCall } = {},
  ) {
    this.rec = new Records(db, realNow);
    const engine = this;
    this.care = new Care({
      get p() { return engine.pNow; },
      rec: this.rec,
      say: (t, o) => this.say(t, o),
      sayAi: (spec) => this.sayAi(spec),
      setDistressContext: () => { this.context = 'distress'; },
      ringFamily: () => this.ringFamily(),
    }, realNow);
    this.sync();
    this.restoreActiveCall();
    this.recoverInterruptedCall();
  }

  /** Set from the server's health check: it holds the calling keys and the numbers. */
  callsReady = false;

  /**
   * Ring the family (and the nearby person, if their number is set). The emergency helpline is rung
   * only when the family turned that on at registration. The outcome is written on the call cards.
   * Returns true when a request to phone the family was sent. The words "I am phoning" are spoken only
   * here, after the phone service accepts the call.
   */
  private ringFamily(): boolean {
    const phone = this.agentOpts.phone;
    if (!phone || !this.callsReady) return false;
    const { family } = this.p.contacts;
    const s = this.p.settings;
    const roles = (['family', 'guardian', 'helpline'] as const).filter((r) =>
      r === 'family' ? s.callFamily !== false : r === 'helpline' ? !!s.callEmergencyServices : true);
    if (!roles.length) return false;
    const familyCalled = roles.includes('family');
    // One call, not three at once: a single live conversation that says what happened. The next person is
    // rung only when the call before could not be placed at all.
    const ringOne = (at: number): void => {
      const role = roles[at];
      void phone(role, this.p.elder.name, this.callBrief(role)).catch((): PhoneResult => 'error').then((result) => {
        const contact = role === 'helpline' ? null : this.p.contacts[role];
        const name = contact?.name ?? 'the helpline number';
        // She is told about a call only while the emergency it belongs to is still open.
        const live = this.alertLevel === 'emergency';
        if (contact && result !== 'not_set') {
          const shown = result;
          this.db.update('state', (s) => { s.callCards = s.callCards.map((c) => (c.name === contact.name ? { ...c, result: shown } : c)); });
        }
        if (result === 'ok' || result === 'already_calling') {
          this.rec.alert('info', result === 'ok' ? `Saathi rang ${name}` : `Saathi had already rung ${name}`,
            result === 'ok' ? 'The phone service accepted the call. Please check it was answered.' : 'A call to them was placed less than two minutes ago, so no second call was made.');
          if (live && role === 'family') {
            this.care.familyRung = true;
            this.say(result === 'ok' ? phonePlaced(family.name, this.lang) : phonedEarlier(family.name, this.lang), { priority: true });
          } else if (live && role === 'helpline' && result === 'ok') this.say(helplinePlaced(this.lang), { priority: true });
        } else {
          // 'error', or 'not_set' (no number for this person on the server): nobody was phoned.
          if (result === 'error') this.rec.alert('urgent', 'A phone call did not go through', `Saathi could not ring ${name}. Please call them yourself.`);
          else if (role === 'family') this.rec.alert('urgent', 'A phone call did not go through', `No phone number is set up for ${name} on the server, so Saathi did not ring them.`);
          if (live && role === 'family') {
            this.care.familyRung = false;
            this.say(phoneFailed(family.name, this.lang), { priority: true });
          }
        }
        this.emit();
        if ((result === 'error' || result === 'not_set') && at + 1 < roles.length) ringOne(at + 1);
      });
    };
    ringOne(0);
    return familyCalled;
  }

  /** What Saathi tells this person on the phone, and answers their questions from: the emergency details. */
  private callBrief(role: 'family' | 'guardian' | 'helpline'): CallBrief | undefined {
    const report = this.db.get('state').emergencyReport;
    if (!report) return undefined;
    const contact = role === 'helpline' ? null : this.p.contacts[role];
    return {
      recipient: contact?.name || 'the emergency service',
      relation: contact?.relation || 'emergency service',
      elder: this.p.elder.addressAs || this.p.elder.name,
      summary: `${report.symptoms.join(' and ')} at ${clockText(report.ts)}${report.herWords ? `; she said: "${report.herWords}"` : ''}.`,
      details: report.description,
      lang: this.en ? 'en' : 'hi',
    };
  }

  /**
   * After the fixed emergency lines she is still talking, so the AI answers. Every word of its reply
   * needs the guardrails and the second AI's approval; otherwise she hears the fixed reassurance.
   */
  private emergencyTalk(heard: string): void {
    const turn = this.turn;
    const fixed = () => this.care.reassure(true);
    const police = this.agentOpts.police;
    if (!police || !this.aiEnabled()) return fixed();
    this.thinking = true;
    const family = this.p.contacts.family.name;
    const familyRung = this.care.familyRung;
    const req = this.buildAgentReq(heard, {
      phrase: { action: 'emergency_talk', facts: { elderName: this.p.elder.addressAs, familyName: family, herWords: heard, familyRung: familyRung ? 'yes' : 'no' } },
    });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<LlmResponse>((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve({ status: 'error' }); }, this.agentOpts.timeoutMs ?? PROACTIVE_TIMEOUT_MS);
    });
    const current = () => this.turn === turn && this.alertLevel === 'emergency';
    const done = () => { this.thinking = false; this.turnOpen = false; this.emit(); };
    void Promise.race([this.llm!(req, { signal: controller.signal }).catch((): LlmResponse => ({ status: 'error' })), late]).then(async (res) => {
      clearTimeout(timer);
      if (!current()) { if (this.turn === turn) this.thinking = false; return; }
      const reply = res?.status === 'ok' && typeof res.reply === 'string' ? stripJunk(res.reply) : '';
      if (reply) this.rec.aiTrace({ draft: reply }); else this.rec.aiTrace({ error: res?.status === 'ok' ? 'The AI gave no reply' : 'The AI did not answer in time' });
      const vetted = reply && !wrongScript(reply, this.lang) && !FALSE_COMFORT.test(reply) ? vetReply({ status: 'ok', reply }, this.p) : null;
      if (!vetted?.allowed) { done(); return fixed(); }
      const verifiedFacts = [
        'An emergency has been raised and an alert for her family has been put on the family page of the app.',
        familyRung
          ? `The phone service accepted Saathi's phone call to ${family}; it is not known whether it was answered.`
          : `No phone call to ${family} has been accepted so far; the alert for ${family} is on the app, and it is not known whether they have seen it.`,
      ];
      const request = { ...buildPoliceRequest(this.pNow, heard, reply, ['An emergency has already been raised; she is still talking']), verifiedFacts };
      const verdict = await askPolice(police, request, this.agentOpts.policeTimeoutMs);
      if (!current()) { if (this.turn === turn) this.thinking = false; return; }
      done();
      this.rec.decision({
        heard, route: 'deliberate', intent: 'EMERGENCY_TALK', guardrails: [...vetted.checks, this.policeCheck(verdict)],
        options: ['Speak the AI reply', 'Say the fixed reassurance'], chosen: verdict.verdict === 'approve' ? reply : 'Held back: fixed reassurance',
      });
      this.rec.policed(verdict);
      if (verdict.verdict !== 'approve') return fixed();
      this.aiLine = { reply };
      this.say(reply, { priority: true });
      this.emit();
    });
  }

  /** Restore an unfinished dose call saved before a page refresh. */
  private restoreActiveCall(): void {
    const saved = this.db.get('state').activeCall;
    if (!saved || FINAL_STATES.includes(saved.call.state)) return;
    const doses = this.db.get('dose');
    const remaining = saved.call.doses.slice(saved.call.index);
    const activeDose = saved.call.doses[saved.call.index];
    const valid = saved.call.state === 'STOCK_ASK'
      ? Boolean(activeDose && doses.some((d) => d.id === activeDose.doseId))
      : remaining.some((r) => doses.find((d) => d.id === r.doseId)?.status === 'pending');
    if (!valid) {
      this.db.update('state', (s) => { s.activeCall = null; });
      return;
    }
    this.call = saved.call;
    this.ringStarted = {
      sim: saved.ringStarted.sim,
      real: saved.call.state === 'RINGING' ? this.realNow() : saved.ringStarted.real,
    };
    this.lastLine = saved.lastLine ?? saved.call.lastLine ?? '';
    this.lastHeard = saved.lastHeard ?? '';
    this.heardFor = saved.heardFor ?? '';
    this.context = 'dose';
  }

  /** Persist or clear unfinished call state so it survives a page refresh. */
  private setCall(next: Call | null): void {
    this.call = next;
    const activeCall = next && !FINAL_STATES.includes(next.state)
      ? {
        call: structuredClone(next),
        ringStarted: { ...this.ringStarted },
        ...(this.lastLine ? { lastLine: this.lastLine } : {}),
        ...(this.lastHeard ? { lastHeard: this.lastHeard } : {}),
        ...(this.heardFor ? { heardFor: this.heardFor } : {}),
      }
      : null;
    const prev = this.db.get('state').activeCall ?? null;
    if (JSON.stringify(prev) !== JSON.stringify(activeCall)) {
      this.db.update('state', (s) => { s.activeCall = activeCall; });
    }
  }

  /** If the page was reloaded during a call without activeCall saved, ring those doses again. */
  private recoverInterruptedCall(): void {
    if (this.call) return;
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
  private engaged(): boolean { return !!this.call || !!this.question || !!this.care.phase || this.inConversation; }
  /** Would these words be taken as meant for Saathi? */
  forMe(text: string): boolean { return this.engaged() || stripWakeWord(text, this.p.settings.wakeWord) !== null; }
  /** Other voices are around: only her name, a request to stop, or distress words cut Saathi off. */
  noisyRoom(): boolean { return this.p.settings.noisyRoom !== false; }
  /** The wake word is in these words. */
  called(text: string): boolean { return stripWakeWord(text, this.p.settings.wakeWord) !== null; }
  /** A conversation is under way: the only time audio is streamed, since streaming is paid by the minute. */
  conversing(): boolean { return this.engaged() || this.thinking; }
  keyterms(): string[] { return speechKeyterms(this.p, this.db.get('belief')); }
  /** Saathi finished talking: the 15-second follow-up window starts now. */
  /** She is talking right now (from the listening loop). */
  private userTalking = false;
  private heldForHer: Array<() => void> = [];
  /**
   * An AI answer that arrives while she is still talking waits until she has finished. If what she
   * says replaces it (a new turn), its own stale-turn check drops it; otherwise it goes ahead.
   */
  private afterHer(fn: () => void): void {
    if (this.userTalking) this.heldForHer.push(fn);
    else fn();
  }
  userSpeaking(talking: boolean): void {
    this.userTalking = talking;
    if (talking) return;
    const held = this.heldForHer;
    this.heldForHer = [];
    for (const fn of held) fn();
  }
  spoke(): void { this.lastSpokeAt = this.realNow(); if (this.followUpUntil) this.followUpUntil = this.realNow() + FOLLOW_UP_MS; }
  /** when Saathi last finished speaking: a "bye" or "thank you" shortly after is still for Saathi */
  private lastSpokeAt = 0;

  say(text: string, opts: SayOptions = {}): void {
    // Lines in one turn are shown together, but a repeated reassurance is not stacked on screen.
    if (!this.turnOpen) this.lastLine = text;
    else if (!this.lastLine.endsWith(text)) this.lastLine = `${this.lastLine} ${text}`;
    this.turnOpen = true;
    const ai = this.aiLine?.reply === text ? this.aiLine : null;
    const risk = this.assess(text, ai ? { aiWorded: true, aiRisk: ai.aiRisk, scripted: ai.scripted } : {});
    this.rec.transcript('saathi', text, this.context, risk);
    this.rec.spoke(text, risk);
    this.voice.say(text, { lang: this.lang, ...opts });
  }

  // ---------- risk and the second AI ----------
  private riskInput(reply: string, extra: Partial<RiskInput> = {}): RiskInput {
    return {
      heard: this.rec.turn.heard,
      reply,
      p: this.pNow,
      medicineId: this.rec.turn.medicineId ?? this.call?.doses[this.call.index]?.medicineId,
      alertLevel: this.alertLevel,
      distress: this.context === 'distress',
      family: this.rec.turn.family,
      ...extra,
    };
  }
  private assess(reply: string, extra: Partial<RiskInput> = {}): RiskAssessment {
    return assessRisk(this.riskInput(reply, extra));
  }

  /**
   * AI wording about to be spoken. Low and medium risk go straight on (the guardrails have run).
   * High risk waits for the second AI; anything but its "approve" holds the line back.
   * `done(null)` means no check was needed. `stale` runs if something newer happened while waiting.
   */
  private screen(draft: string, extra: Partial<RiskInput>, done: (verdict: PoliceOutcome | null) => void, stale: () => void = () => {}, facts: string[] = []): void {
    const input = this.riskInput(draft, { ...extra, aiWorded: true });
    const risk = assessRisk(input);
    const settle = (verdict: PoliceOutcome) => {
      this.rec.policed(verdict);
      done(verdict);
    };
    if (unsafeTakeNow(input)) return settle({ verdict: 'block', reason: 'A doubt about a dose must never end in "take it"' });
    // Emergencies use fixed scripts and are never delayed by a second model.
    if (risk.level === 'emergency') return settle({ verdict: 'block', reason: 'Emergencies use fixed lines only' });
    if (risk.level !== 'high') return done(null);
    const police = this.agentOpts.police;
    if (!police) return settle({ verdict: 'unavailable', reason: 'The safety checker is not set up' });
    const turn = this.turn;
    this.thinking = true;
    const built = buildPoliceRequest(this.pNow, input.heard, draft, risk.reasons, input.medicineId);
    const request = facts.length ? { ...built, verifiedFacts: facts.slice(0, 5) } : built;
    void askPolice(police, request, this.agentOpts.policeTimeoutMs).then((verdict) => this.afterHer(() => {
      if (this.turn !== turn || this.alertLevel === 'emergency') {
        if (this.turn === turn) this.thinking = false;
        stale();
        return;
      }
      this.thinking = false;
      this.turnOpen = false;
      settle(verdict);
      this.emit();
    }));
  }

  private policeCheck(verdict: PoliceOutcome) {
    return { rule: 'Second AI safety check', passed: verdict.verdict === 'approve', detail: verdict.reason || verdict.verdict };
  }

  /** Tell the family once about held-back replies; skip it if this turn already told them something. */
  private tellFamilyHeld(heard: string, draft: string, verdict: PoliceOutcome): void {
    if (this.rec.turn.alerted) return;
    const line = `${this.p.elder.addressAs} said: "${heard || '(nothing)'}". Saathi did not say: "${draft}". ${verdict.reason}.`;
    const open = this.db.get('alert').find((a) => a.title === HELD_TITLE && !a.acknowledged && this.now() - a.ts < HELD_ALERT_MS);
    if (!open) this.rec.alert('info', HELD_TITLE, line);
    else if (heard && !open.message.includes(`"${heard}"`)) {
      this.db.update('alert', (all) => all.map((a) => (a.id === open.id ? { ...a, message: `${a.message} Also: ${line}`.slice(0, 1200) } : a)));
    }
  }

  /** The safe line when a held-back reply leaves nothing else to say. */
  private heldLine(): string {
    return messageOnApp(this.p.contacts.family.name, this.lang);
  }

  /** After a held-back reply: the family decides or is told, and she is never left without an answer. */
  private afterHeld(heard: string, draft: string, verdict: PoliceOutcome, spoke: boolean): void {
    if (verdict.verdict === 'ask_family' && !this.rec.turn.alerted) {
      return this.consultQuestion(heard, 'blocked', 'The safety checker says the family should decide', !spoke);
    }
    this.tellFamilyHeld(heard, draft, verdict);
    if (!spoke) this.say(this.heldLine());
  }
  /** The language she is speaking now, while the conversation lasts; else the one the family set. */
  private heard: { lang: SpokenLanguage; at: number } | null = null;
  get lang(): SpokenLanguage {
    return this.heard && this.now() - this.heard.at < HEARD_LANGUAGE_MS ? this.heard.lang : this.p.elder.language;
  }
  /** The records as this conversation reads them. A copy: the saved profile never changes. */
  private get pNow(): ProtectedItem {
    const p = this.p;
    const lang = this.lang;
    return lang === p.elder.language ? p : { ...p, elder: { ...p.elder, language: lang } };
  }
  private followLanguage(text: string): void {
    if (this.p.settings.followLanguage === false) return;
    const lang = detectLanguage(text);
    if (lang) this.heard = { lang, at: this.now() };
    else if (this.heard && this.now() - this.heard.at < HEARD_LANGUAGE_MS) this.heard.at = this.now();
  }
  /**
   * The language switch on her screen. English stays English whatever is spoken, so someone who cannot
   * read Hindi never gets a Hindi screen; Hindi goes back to following the language she speaks.
   */
  setLanguage(language: 'hi-IN' | 'en-IN'): void {
    const p = this.p;
    this.db.set('protected_item', { ...p, elder: { ...p.elder, language }, settings: { ...p.settings, followLanguage: language !== 'en-IN' } }, 'family');
    this.heard = null;
    this.lastLine = '';
    this.sync();
  }
  private get kn(): boolean { return this.lang === 'kn-IN'; }
  private get en(): boolean { return this.lang === 'en-IN'; }
  private get elderSpoken(): string { return this.kn || this.en ? this.p.elder.addressAs : toDevanagari(this.p.elder.addressAs); }
  /** true while handling a turn whose AI reply never arrived */
  private lineBroke = false;
  /** the last words were heard with good confidence (so "I couldn't hear you" would not be true) */
  private heardClearly = true;
  /** AI failures in a row: after the second, asking her to repeat herself again would not help */
  private aiFails = 0;
  private fallbackLine(): string {
    if (this.lineBroke && this.aiFails < 2) return LINE_BROKE[this.lang];
    if (this.heardClearly && tokens(this.said).length >= 3) return NOT_UNDERSTOOD[this.lang](this.elderSpoken);
    return this.kn ? FALLBACK_LINE_KN : this.en ? FALLBACK_LINE_EN : FALLBACK_LINE;
  }
  private aiEnabled(): boolean { return Boolean(this.llm && this.aiStatus !== 'key_not_set'); }

  private buildAgentReq(text: string, extra: BuildRequestExtra = {}) {
    return buildRequest(this.pNow, this.db.get('belief'), this.db.get('transcript'), text, {
      alertLevel: this.alertLevel,
      learningDay: this.learningDay,
      doses: this.db.get('dose'),
      tasks: this.db.get('task'),
      episodes: this.db.get('episode'),
      consults: this.db.get('consult'),
      summaries: this.db.get('summary'),
      images: this.db.get('image'),
      now: this.now(),
      ...extra,
    });
  }

  /**
   * Phrase a code-decided action through the AI (when key is set and not emergency),
   * vetting with guardrails and required-content checks, falling back to `spec.fallback`.
   * `then` is for a line code must say itself, straight after the AI's wording.
   */
  private sayAi(spec: PhrasePrompt & { text?: string; heard?: string; skipAi?: boolean; then?: () => void }): void {
    const budgetExhausted = this.turnAiFailed || this.turnAiCalls >= MAX_AGENT_STEPS || Boolean(spec.skipAi);
    // What she just said sounds like an emergency: the fixed line at once, with no AI wait.
    const urgent = this.assess(spec.fallback, { heard: spec.heard ?? this.rec.turn.heard }).level === 'emergency';
    if (urgent || !this.aiEnabled() || budgetExhausted) {
      this.say(spec.fallback, spec.opts);
      spec.then?.();
      if (this.call && !FINAL_STATES.includes(this.call.state)) {
        this.call.lastLine = spec.fallback;
        this.setCall(this.call);
      }
      if (this.llm && !urgent && !budgetExhausted) {
        this.rec.decision({
          heard: spec.heard ?? spec.text ?? spec.action,
          route: 'habit',
          intent: spec.intent ?? spec.action.toUpperCase(),
          chosen: `Scripted fallback (key_not_set): ${spec.fallback}`,
        });
      }
      return;
    }

    const turn = this.turn;
    const timeoutMs = spec.timeoutMs ?? PROACTIVE_TIMEOUT_MS;
    this.thinking = true;
    this.turnAiCalls++;
    const activeCall = this.call;
    const activeDose = activeCall ? activeCall.doses[activeCall.index] : undefined;
    const callExtra = activeCall && activeDose
      ? {
        state: activeCall.state,
        doseId: activeDose.doseId,
        medicineId: activeDose.medicineId,
        medicineName: this.medName(activeDose.medicineId),
        unit: activeDose.unit,
        partOfDay: this.en ? PART_EN[activeDose.partOfDay] ?? activeDose.partOfDay : activeDose.partOfDay,
        notTaken: activeCall.notTaken,
        boxChecked: activeCall.boxChecked,
        followUp: activeDose.followUp,
        callbacks: activeDose.callbacks,
        followUps: activeDose.followUps,
        stock: activeDose.stock,
      }
      : undefined;

    const req = this.buildAgentReq(spec.text ?? `Phrase ${spec.action}`, {
      call: callExtra,
      question: this.question ? { key: this.question.key, text: this.question.text } : undefined,
      phrase: { action: spec.action, facts: spec.facts },
    });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let checkTimer: ReturnType<typeof setTimeout> | undefined;
    const run = Promise.race([
      this.llm!(req, { signal: controller.signal }).catch((): LlmResponse => ({ status: 'error' })),
      new Promise<LlmResponse>((resolve) => {
        checkTimer = setTimeout(() => resolve({ status: 'error' }), timeoutMs + 5);
        controller.signal.addEventListener('abort', () => { clearTimeout(checkTimer); resolve({ status: 'error' }); }, { once: true });
      }),
    ]).finally(() => {
      if (checkTimer !== undefined) clearTimeout(checkTimer);
    });

    void run.then((res) => this.afterHer(() => {
      clearTimeout(timer);
      // Drop stale AI line if something newer happened (new utterance, end, or emergency).
      if (this.turn !== turn || this.alertLevel === 'emergency') {
        if (this.turn === turn) this.thinking = false;
        return;
      }
      this.thinking = false;
      this.turnOpen = false;

      const heard = spec.heard ?? this.rec.turn.heard;
      let chosenLine = spec.fallback;
      let route: 'deliberate' | 'habit' = 'habit';
      let reason = 'scripted fallback';
      let checks = [] as ReturnType<typeof vetReply>['checks'];

      if (!res || typeof res !== 'object') {
        reason = 'invalid_output';
      } else if (res.status === 'key_not_set') {
        this.aiStatus = 'key_not_set';
        reason = 'key_not_set';
      } else if (timedOut) {
        reason = `timeout (${timeoutMs}ms)`;
      } else if (res.status !== 'ok' || typeof res.reply !== 'string') {
        reason = 'invalid_output';
      } else {
        const candidate = stripJunk(res.reply);
        if (!candidate) {
          reason = 'empty_output';
        } else {
          const vetted = vetReply({ status: 'ok', reply: candidate }, this.p);
          checks = vetted.checks;
          if (!vetted.allowed) {
            reason = 'guardrail_rejected';
            this.rec.alert('info', 'An AI reply was blocked', `Saathi did not say: "${candidate}". ${vetted.checks.filter((c) => !c.passed).map((c) => c.detail).join('; ')}`);
          } else if (wrongScript(candidate, this.lang)) {
            reason = 'wrong_script';
          } else if (spec.require && !spec.require(candidate)) {
            reason = 'missing_required_content';
            checks = [...checks, { rule: 'Keeps required content', passed: false, detail: 'Omitted required facts; used scripted fallback' }];
          } else {
            chosenLine = candidate;
            route = 'deliberate';
            reason = 'ai_worded';
          }
        }
      }

      const aiRisk = res && typeof res === 'object' ? res.risk : undefined;
      const finish = () => {
        this.aiLine = route === 'deliberate' ? { reply: chosenLine, aiRisk, scripted: spec.fallback } : null;
        this.say(chosenLine, spec.opts);
        spec.then?.();
        if (this.call && !FINAL_STATES.includes(this.call.state)) {
          this.call.lastLine = chosenLine;
          this.setCall(this.call);
        }
        this.rec.decision({
          heard: spec.heard ?? spec.text ?? spec.action,
          route,
          intent: spec.intent ?? spec.action.toUpperCase(),
          guardrails: checks,
          options: ['Use AI wording', 'Fall back to scripted line'],
          chosen: route === 'deliberate' ? `AI-worded: ${chosenLine}` : `Scripted fallback (${reason}): ${chosenLine}`,
        });
        this.emit();
      };
      if (route !== 'deliberate') return finish();

      const draft = chosenLine;
      this.screen(draft, { heard, aiRisk, scripted: spec.fallback }, (verdict) => {
        if (verdict) checks = [...checks, this.policeCheck(verdict)];
        if (verdict && verdict.verdict !== 'approve') {
          chosenLine = spec.fallback;
          route = 'habit';
          reason = `police_${verdict.verdict}`;
          this.tellFamilyHeld(heard, draft, verdict);
        }
        finish();
      });
    }));
  }

  /** Greeting when voice is enabled from the elder screen. */
  urgentLines(): Array<{ text: string; lang: Elder['language']; slow?: boolean }> {
    const lang = this.p.elder.language;
    const name = this.p.elder.addressAs;
    const family = this.p.contacts.family.name;
    const helpline = !!this.p.settings.callEmergencyServices;
    // Only the lines that may really be said are loaded: "phoning" lines exist only when a call can be requested.
    const first = this.callsReady
      ? [...tryingToPhone('chest pain', name, family, helpline, lang), ...tryingToPhone(SELF_HARM, name, family, helpline, lang), phonePlaced(family, lang), phoneFailed(family, lang)]
      : [...alertingOnApp('chest pain', name, family, lang), ...alertingOnApp(SELF_HARM, name, family, lang)];
    return [
      ...first.map((text) => ({ text, lang, slow: true })),
      ...(this.callsReady ? [{ text: REASSURANCE_RUNG(name, family, lang), lang }] : []),
      { text: REASSURANCE_ALERTED(name, family, lang), lang },
      { text: LINE_BROKE[lang], lang },
    ];
  }

  greetOnVoiceEnable(): void {
    if (this.call || this.care.phase) return;
    // Rule: an answer from the family that she has not been told yet is said first, in place of the
    // greeting; relayConsults() marks it as passed on, so it is said once.
    if (this.relayConsults()) return this.openConversation();
    if (this.greetAboutOpenDose()) return;
    this.newTurn();
    this.context = 'chat';
    // A fixed line, not AI, and short: a greeting, and what comes next today if anything does.
    // The conversation is open, so she can simply talk.
    this.openConversation();
    const next = this.nextDoseLine();
    if (next) this.toldAhead = `${dateKey(this.now())} ${next}`;
    this.say(`${this.kn ? `ನಮಸ್ಕಾರ ${this.elderSpoken}.` : this.en ? `Hello ${this.elderSpoken}.` : `नमस्ते ${this.elderSpoken}।`}${next ? ` ${next}` : ''}`);
    this.emit();
  }

  /** Doses already asked about at a greeting: each is asked about there at most once. */
  private greetAsked = new Set<string>();

  /**
   * Rule: at the greeting, a dose that was due earlier today and is still not recorded is asked about with
   * the ordinary dose call, already answered because she has just turned the voice on. Not when Saathi has
   * promised to come back to it later (a "later" reminder or a 10-minute check is still open), not when the
   * reminder would no longer ring for it, and each dose at most once.
   */
  private greetAboutOpenDose(): boolean {
    if (this.alertLevel === 'emergency') return false;
    const now = this.now();
    const promised = new Set(this.db.get('task').filter((t) => !t.done && (t.kind === 'callback' || t.kind === 'follow_up')).map((t) => t.doseId));
    const open = this.db.get('dose').filter((d) => d.date === dateKey(now) && d.status === 'pending' && d.scheduled <= now
      && (d.rung || now - d.scheduled < GRACE_MIN * MINUTE) && !promised.has(d.id) && !this.greetAsked.has(d.id));
    if (!open.length) return false;
    const first = Math.min(...open.map((d) => d.scheduled));
    const doses = open.filter((d) => d.scheduled === first);
    for (const d of doses) this.greetAsked.add(d.id);
    this.ring(doses, `Voice turned on with the ${hhmm(first)} medicine not recorded`);
    // A safety rule blocked the reminder: ring() has told the family, and the plain greeting follows.
    if (!this.ringing) return false;
    const ids = new Set(this.call!.doses.map((d) => d.doseId));
    // This call takes the place of the ring that was waiting for these doses.
    this.rec.finishTasks((t) => !t.done && t.kind === 'ring_again' && !!t.doseId && ids.has(t.doseId));
    this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, attempts: d.attempts + 1 } : d)));
    const many = ids.size > 1;
    const time = hhmm(first);
    const part = DAY_PART[partOfDay(time)];
    const opening = this.kn ? undefined
      : this.en ? `Hello ${this.elderSpoken}. Your ${many ? 'medicines' : 'medicine'} for ${spokenTime(time, 'en-IN')} ${part[1]} ${many ? 'are' : 'is'} not in my record yet.`
        : `नमस्ते ${this.elderSpoken}। आपकी ${part[0]} ${spokenTime(time, 'hi-IN')} की ${many ? 'दवाइयाँ' : 'दवाई'} अभी मेरे रिकॉर्ड में ${many ? 'नहीं हैं' : 'नहीं है'}।`;
    // Fixed lines, not AI: what the record says, then the dose call's own question.
    this.dispatch({ type: 'answer', opening }, '', { skipAi: true });
    this.emit();
    return true;
  }

  /** The next medicine still to come today, read from the schedule the family entered. */
  private nextDoseLine(): string {
    if (this.kn) return '';
    const now = this.now();
    const today = this.db.get('dose').filter((d) => d.date === dateKey(now));
    // An earlier dose is still open (she said "later", or a check is waiting): it comes before any "next" one.
    if (today.some((d) => d.status === 'pending' && d.scheduled <= now)) return '';
    const next = today
      .filter((d) => d.status === 'pending' && d.scheduled > now)
      .sort((a, b) => a.scheduled - b.scheduled)[0];
    if (!next) return '';
    const part = DAY_PART[partOfDay(next.slot)];
    return this.en
      ? `Your next medicine is at ${spokenTime(next.slot, 'en-IN')} ${part[1]}.`
      : `आपकी अगली दवाई ${part[0]} ${spokenTime(next.slot, 'hi-IN')} है।`;
  }

  /** What she was last told about the rest of today (date and line), so it is not said twice in a row. */
  private toldAhead = '';

  /**
   * Rule: when a medicine call ends with the dose recorded as taken, Saathi adds one line about the rest of
   * today, read from today's dose records: the time of the next medicine, or that all of today's medicines
   * are taken. Nothing is said while an earlier dose is still open, or when one was missed or is in doubt,
   * and never the same line twice in a row.
   */
  private sayWhatIsNext(): void {
    const now = this.now();
    const today = this.db.get('dose').filter((d) => d.date === dateKey(now));
    const allTaken = today.length > 0 && today.every((d) => d.status === 'taken');
    const done = !allTaken || this.kn ? '' : this.en ? "You have taken all of today's medicines." : 'आज की सभी दवाइयाँ आपने ले ली हैं।';
    const line = this.nextDoseLine() || done;
    const key = `${dateKey(now)} ${line}`;
    if (!line || key === this.toldAhead) return;
    this.toldAhead = key;
    this.say(line);
  }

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
  private turnAiCalls = 0;
  private turnAiFailed = false;
  private newTurn(preserveBudget = false): void {
    this.turn++;
    this.turnOpen = false;
    this.note = '';
    this.thinking = false;
    this.aiLine = null;
    this.rec.beginTurn();
    if (!preserveBudget) {
      this.turnAiCalls = 0;
      this.turnAiFailed = false;
    }
  }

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
      this.setCall(null);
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
      const promises = new Map<string, Task>();
      for (const t of tasks) {
        if (t.doseId && (t.kind === 'callback' || t.kind === 'follow_up')) promises.set(t.doseId, t);
      }
      const doses = this.db.get('dose').filter((d) => d.status === 'pending' && tasks.some((t) => t.doseId === d.id));
      const kind = followUps.size ? '10-minute check' : 'Callback';
      if (doses.length) return this.ring(doses, `${kind} due at ${clockText(now)}`, followUps, promises);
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
  resolveEmergency(): void { this.voice.stop(); this.newTurn(); this.care.resolve(); this.emit(); }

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
  private callDose(d: Dose, followUp = false, promise?: Task): CallDose {
    const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
    const slot = med.schedule.find((s) => s.time === d.slot);
    const learned = this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value;
    const promised = promise && (promise.kind === 'callback' || promise.kind === 'follow_up')
      ? { kind: promise.kind, minutes: promise.promisedMin, at: promise.promisedAt, said: promise.said }
      : undefined;
    return {
      doseId: d.id, medicineId: med.id, name: learned ?? med.description, anchorPhrase: anchorPhrase(slot?.anchor ?? '', this.lang, slot?.food),
      unit: med.unit, partOfDay: partOfDay(d.slot), callbacks: d.callbacks,
      // No stock count recorded yet: don't nag about low stock after every dose.
      stock: ((rec) => (rec ? stockLeft(med, rec, this.db.get('dose')) : 9999))(this.db.get('stock').find((s) => s.medicineId === med.id)),
      deadline: deadline(med, d), highRisk: isHighRisk(med), followUp, followUps: d.followUps ?? 0,
      ...(promised ? { promised } : {}),
    };
  }

  ring(doses: Dose[], reason: string, followUps = new Set<string | undefined>(), promises = new Map<string, Task>()): void {
    if (this.call || this.alertLevel === 'emergency') return;
    doses = doses.filter((d) => this.p.medicines.some((m) => m.id === d.medicineId));
    const safe = doses.filter((d) => this.safeToRemind(d, doses));
    if (!safe.length) return this.emit();
    doses = safe;
    const ids = new Set(doses.map((d) => d.id));
    this.db.update('dose', (all) => all.map((d) => (ids.has(d.id) ? { ...d, rung: true, status: 'pending' } : d)));
    const callDoses = doses.map((d) => this.callDose(this.db.get('dose').find((x) => x.id === d.id)!, followUps.has(d.id), promises.get(d.id)));
    this.question = null;
    this.newTurn();
    this.ringStarted = { sim: this.now(), real: this.realNow() };
    this.context = 'dose';
    this.note = '';
    this.said = '';
    this.lastLine = '';
    this.lastHeard = '';
    this.heardFor = '';
    this.turnOpen = false;
    this.setCall(startCall(callDoses));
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
    if (!standing) {
      const e = this.rec.episode('routine', `${anchor} at ${time}`, { data: { key: `routine.${anchor}`, value: time, said: heard } });
      this.learn(`routine.${anchor}`, time, heard, e.id);
    }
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
    if (a.kind === 'photo') {
      decidePhotoApproval(this.rec, a, approve);
      this.emit();
      return;
    }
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
    const e = this.rec.episode('med_name', `Called the ${this.medName(medicineId)} medicine "${name}": "${heard}"`, { data: { key: `name.${medicineId}`, value: name, explicit, said: heard } });
    if (explicit) this.learn(`name.${medicineId}`, name, heard, e.id);
  }

  /**
   * Something she told Saathi goes straight into "What Saathi has learned", with her words, so the
   * family sees it at once and can edit it. A value the family set stays unless she says something
   * different; the older value is kept in the table's history.
   */
  learn(key: string, value: string, said: string, episodeId?: string, label?: string): void {
    const now = this.now();
    const existing = this.db.get('belief').find((b) => b.key === key);
    const evidence = [...(existing?.value === value ? existing.evidence_episode_ids : []), ...(episodeId ? [episodeId] : [])].slice(-10);
    if (existing?.value === value && existing.source === 'family') {
      this.db.update('belief', (all) => all.map((b) => (b.key === key ? { ...b, evidence_episode_ids: evidence } : b)), 'saathi');
      return;
    }
    // The same sentence heard by two paths (the rules and the AI) is one piece of evidence, not two.
    const sameWords = existing?.said === said.slice(0, 200);
    const confidence = existing?.value === value ? (sameWords ? existing.confidence : Math.min(0.95, existing.confidence + 0.1)) : 0.7;
    this.db.update('belief', (all) => [
      ...all.filter((b) => b.key !== key),
      {
        key, value, confidence, evidence_episode_ids: evidence, next_check: now + 24 * 60 * MINUTE, source: 'elder' as const, date: dateKey(now), ts: now,
        said: said.slice(0, 200), ...(label ?? existing?.label ? { label: label ?? existing?.label } : {}),
      },
    ], 'saathi');
    if (!sameWords) this.rec.decision({ heard: said, route: 'habit', intent: 'LEARNED', chosen: `Learned ${label ?? key}: ${value}` });
  }

  /** A lasting fact about her life ("goes to the temple on Tuesdays"), kept under a short topic. */
  rememberFact(topic: string, fact: string, said: string): void {
    const slug = topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'note';
    const e = this.rec.episode('note', `${topic}: ${fact}`, { salience: 0.5, data: { key: `fact.${slug}`, value: fact, said } });
    this.learn(`fact.${slug}`, fact, said, e.id, topic);
  }

  /**
   * Before the AI answers, catch what she says that is plainly worth learning (a time for prayer,
   * meals, waking, sleep), so it is recorded even if the AI does not call a tool for it.
   */
  private learnFromWords(text: string): void {
    const routine = parseRoutine(text, this.now());
    if (routine?.spoken) this.learn(`routine.${routine.anchor}`, routine.time, text);
  }

  /** The family removes an item from "What Saathi has learned". */
  forgetBelief(key: string): void {
    this.db.update('belief', (all) => all.filter((b) => b.key !== key), 'family');
    this.rec.decision({ heard: '(family)', route: 'habit', intent: 'CORRECTION', chosen: `Forgot ${key}` });
    this.emit();
  }

  private askLearningQuestion(): void {
    if (this.learningDay > LEARNING_DAYS) return this.askBeliefCheck();
    const bank = questionBank(this.p.medicines, this.lang);
    if (!bank.length) return;
    const { learnIndex } = this.db.get('state');
    this.db.update('state', (s) => { s.learnIndex++; });
    this.question = { ...bank[learnIndex % bank.length] };
    this.context = 'dose';
    if (this.turnOpen) this.newTurn(true);
    const [kind, id] = this.question.key.split('.');
    const med = kind === 'name' ? this.p.medicines.find((m) => m.id === id) : undefined;
    this.sayAi({
      action: 'learning_question',
      facts: {
        elderName: this.p.elder.addressAs,
        questionKey: this.question.key,
        questionText: this.question.text,
        ...(med ? { medicineName: med.name, medicineDescription: med.description, unit: med.unit } : { anchor: id }),
      },
      fallback: this.question.text,
      require: (r) => /[?？]/.test(r),
      timeoutMs: PROACTIVE_TIMEOUT_MS,
      intent: 'LEARNING_QUESTION',
    });
  }

  /** After the learning week: re-check one belief that is due, at 1, 3, 7, 14 and then every 30 days. */
  private askBeliefCheck(): void {
    const now = this.now();
    const due = this.db.get('belief').filter((b) => (b.key.startsWith('routine.') || b.key.startsWith('name.')) && b.next_check <= now).sort((a, b) => a.next_check - b.next_check)
      .map((b) => ({ key: `check.${b.key}`, text: checkQuestion(b, this.p.medicines, this.lang) })).find((q): q is Question => !!q.text);
    if (!due) return;
    this.question = due;
    this.context = 'dose';
    if (this.turnOpen) this.newTurn(true);
    this.sayAi({
      action: 'belief_check',
      facts: { elderName: this.p.elder.addressAs, questionKey: due.key, questionText: due.text },
      fallback: due.text,
      require: (r) => /[?？]/.test(r),
      timeoutMs: PROACTIVE_TIMEOUT_MS,
      intent: 'BELIEF_CHECK_ASK',
    });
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
    const open = yesNo === 'no' ? questionBank(this.p.medicines, this.lang).find((q) => q.key === key) : undefined;
    if (open) {
      this.question = { ...open };
      return this.sayAi({
        action: 'learning_question',
        facts: { elderName: this.p.elder.addressAs, questionKey: open.key, questionText: open.text },
        fallback: open.text,
        require: (r) => /[?？]/.test(r),
        intent: 'LEARNING_QUESTION',
      });
    }
    const fallback = yesNo === 'yes'
      ? (this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : this.en ? 'Okay, thank you.' : 'ठीक है, धन्यवाद।')
      : (this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.elderSpoken}.` : this.en ? `No problem, ${this.elderSpoken}.` : `कोई बात नहीं, ${this.elderSpoken}।`);
    this.sayAi({
      action: 'question_ack',
      facts: { elderName: this.p.elder.addressAs, confirmed: yesNo === 'yes' },
      fallback,
      text,
      intent: 'BELIEF_CHECK_ACK',
    });
  }

  private answerQuestion(text: string, lowConfidence: boolean): void {
    const q = this.question!;
    this.question = null;
    if (q.key.startsWith('check.')) return this.answerBeliefCheck(q.key.slice(6), text, lowConfidence);
    const [kind, id] = q.key.split('.');
    const time = kind === 'routine' && !lowConfidence ? parseTimeAnswer(text, id as Anchor) : null;
    const name = kind === 'name' && !lowConfidence ? parseNameStatement(text)?.name ?? cleanName(text) : null;
    if (!time && !name) {
      const fallback = this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.elderSpoken}.` : this.en ? `No problem, ${this.elderSpoken}.` : `कोई बात नहीं, ${this.elderSpoken}।`;
      return this.sayAi({
        action: 'question_ack',
        facts: { elderName: this.p.elder.addressAs, understood: false },
        fallback,
        text,
        intent: 'QUESTION_ACK',
      });
    }
    const fallback = this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : this.en ? 'Okay, thank you.' : 'ठीक है, धन्यवाद।';
    this.sayAi({
      action: 'question_ack',
      facts: { elderName: this.p.elder.addressAs, understood: true, ...(time ? { routine: id, time } : {}), ...(name ? { medicineName: name } : {}) },
      fallback,
      text,
      intent: 'QUESTION_ACK',
    });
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
      if (!this.aiEnabled()) {
        this.dispatch({ type: 'answer' }, '');
      } else {
        const p = this.p;
        const { call, effects } = transition(this.call!, { type: 'answer' }, {
          elder: p.elder.addressAs, familyName: p.contacts.family.name, canTakePhotos: p.elder.canTakePhotos, medicines: p.medicines, now: this.now(), language: this.lang, gender: p.elder.gender,
        });
        this.setCall(call);
        const dose = call.doses[call.index];
        const learned = dose ? this.db.get('belief').find((b) => b.key === `name.${dose.medicineId}`)?.value : undefined;
        const med = dose ? p.medicines.find((m) => m.id === dose.medicineId) : undefined;
        const medWords = learned ?? med?.description ?? dose?.name ?? '';
        const sayLines = effects.filter((e): e is Extract<CallEffect, { type: 'say' }> => e.type === 'say').map((e) => e.text);
        const isPromise = Boolean(dose?.promised || dose?.followUp || (dose?.callbacks ?? 0) > 0);
        const fallback = isPromise ? (sayLines.at(-1) ?? '') : sayLines.join(' ');
        const action = dose?.promised?.kind === 'callback' || (dose?.callbacks ?? 0) > 0
          ? 'callback_reminder'
          : dose?.followUp
            ? 'follow_up_reminder'
            : 'ring_greeting_reminder';
        this.sayAi({
          action,
          facts: {
            elderName: p.elder.addressAs,
            medicineInHerWords: dose?.name ?? medWords,
            anchorPhrase: dose?.anchorPhrase ?? '',
            unit: dose?.unit ?? 'goli',
            partOfDay: this.en ? PART_EN[dose?.partOfDay ?? ''] ?? '' : dose?.partOfDay ?? '',
            ...(dose?.promised ? { promised: dose.promised } : {}),
            callbacks: dose?.callbacks ?? 0,
            followUp: dose?.followUp ?? false,
          },
          fallback,
          require: (r) => (!medWords || (hasMedicineInHerWords(r, medWords) && spellsMedicineInHindi(r, medWords)))
            && hasQuestionPrompt(r)
            && endsWithQuestion(r)
            && (!dose?.promised?.minutes || hasMinutesMentioned(r, dose.promised.minutes)),
          timeoutMs: PROACTIVE_TIMEOUT_MS,
          intent: 'REMINDER_GREETING',
        });
      }
    } else if (!this.call && !this.care.phase) {
      this.openConversation();
      const fallback = this.kn ? `ಹೇಳಿ ${this.elderSpoken}.` : this.en ? `Yes ${this.elderSpoken}, please tell me.` : `हाँ ${this.elderSpoken}, बोलिए।`;
      this.sayAi({
        action: 'open_greeting',
        facts: { elderName: this.p.elder.addressAs },
        fallback,
        intent: 'OPEN_GREETING',
      });
    }
    this.emit();
  }

  /** Drop everything in progress, e.g. before the data is replaced. */
  forget(): void {
    this.voice.stop();
    this.newTurn();
    this.setCall(null);
    this.question = null;
    this.care.phase = null;
    this.photoSuggestions = {};
    this.followUpUntil = 0;
    this.lastLine = '';
    this.note = '';
    this.said = '';
    this.emit();
  }

  end(): void {
    if (this.alertLevel === 'emergency') return; // only the family can end an emergency
    const wasActive = Boolean(this.call || this.care.phase || this.question || this.inConversation);
    this.voice.stop();
    this.newTurn();
    this.care.phase = null;
    this.question = null;
    this.followUpUntil = 0;
    // Clear the screen so End visibly does something; any goodbye replaces it.
    this.lastLine = '';
    this.note = '';
    this.said = '';
    if (this.call) {
      const remaining = this.call.doses.slice(this.call.index).filter((d) => this.db.get('dose').find((x) => x.id === d.doseId)?.status === 'pending');
      // Ending after "le li" but before confirming must not lead to a second prompt.
      if (this.call.state === 'CONFIRM') this.logDose(remaining.shift()!.doseId, 'unclear', 'Call ended before confirmation');
      this.unanswered(remaining.map((d) => d.doseId), this.ringing);
      this.setCall(null);
    }
    if (wasActive && this.aiEnabled()) {
      const fallback = this.kn
        ? `ಸರಿ ${this.elderSpoken}, ಮತ್ತೆ ಮಾತನಾಡೋಣ.`
        : this.en
          ? `Take care ${this.elderSpoken}, talk to you soon.`
          : `ठीक है ${this.elderSpoken}, फिर बात करेंगे।`;
      this.sayAi({
        action: 'goodbye',
        facts: { elderName: this.p.elder.addressAs },
        fallback,
        timeoutMs: PROACTIVE_TIMEOUT_MS,
        intent: 'GOODBYE',
      });
    }
    this.emit();
  }

  private dispatch(event: CallEvent, heard: string, opts: { skipAi?: boolean } = {}): void {
    if (!this.call) return;
    const p = this.p;
    const before = this.call.state;
    const { call, effects } = transition(this.call, event, {
      elder: p.elder.addressAs, familyName: p.contacts.family.name, canTakePhotos: p.elder.canTakePhotos, medicines: p.medicines, now: this.now(), language: this.lang, gender: p.elder.gender,
    });
    this.setCall(call);
    if (event.type === 'reply') {
      const done = effects.filter((e) => e.type !== 'say' && e.type !== 'end').map((e) => e.type);
      this.rec.decision({
        heard, route: effects.some((e) => e.type === 'deliberate') ? 'deliberate' : 'habit', intent: event.lowConfidence ? 'LOW_CONFIDENCE' : event.intent.intent,
        chosen: `${before} → ${call.state}${done.length ? ` (${done.join(', ')})` : ''}`,
        options: ['Confirm taken', 'Wait', 'Call back later', 'Ask again', 'Alert family'],
        contacted: effects.some((e) => e.type === 'alert') ? [p.contacts.family.name] : [],
      });
    }
    if (!this.aiEnabled() || opts.skipAi || this.turnAiFailed || effects.some((e) => e.type === 'deliberate')) {
      effects.forEach((e) => {
        if (e.type === 'deliberate' && (opts.skipAi || this.turnAiFailed)) this.fallback(heard, 'AI fallback');
        else this.apply(e);
      });
      return;
    }
    const sayEffects = effects.filter((e): e is Extract<CallEffect, { type: 'say' }> => e.type === 'say');
    for (const e of effects) {
      if (e.type !== 'say' && e.type !== 'end') this.apply(e);
    }
    const endEffect = effects.find((e) => e.type === 'end');
    // `call` here is the state after this step; DONE means the last dose was recorded as taken.
    const taken = Boolean(endEffect) && call.state === 'DONE';
    if (sayEffects.length) {
      const slow = sayEffects.some((e) => e.slow);
      const fallback = sayEffects.map((e) => e.text).join(' ');
      const activeDose = call.doses[call.index];
      const familyName = p.contacts.family.name;
      const needsFamily = effects.some((e) => e.type === 'consult' || e.type === 'alert');
      const action = event.type === 'photo'
        ? 'stock_photo_received'
        : event.type === 'silence'
          ? (call.state === 'UNCLEAR' || call.state === 'UNSURE' ? 'dose_unclear_family' : 'repeat_last')
          : event.type === 'reply' && event.intent.intent === 'REPEAT'
            ? 'repeat_last'
            : event.type === 'reply' && event.lowConfidence
              ? (call.state === 'UNCLEAR' ? 'dose_unclear_family' : 'dose_unclear_retry')
              : 'dose_call_step';
      this.sayAi({
        action,
        facts: {
          elderName: p.elder.addressAs,
          familyName,
          callState: call.state,
          ...(activeDose ? { medicineInHerWords: activeDose.name, unit: activeDose.unit } : {}),
          repeatContent: fallback,
        },
        fallback,
        opts: slow ? { slow: true } : undefined,
        require: (r) => (!needsFamily || hasFamilyMentioned(r, familyName))
          && (call.state !== 'WAIT_REPLY' && call.state !== 'CONFIRM' || hasQuestionPrompt(r)),
        timeoutMs: PROACTIVE_TIMEOUT_MS,
        text: heard || undefined,
        intent: action.toUpperCase(),
        then: taken ? () => this.sayWhatIsNext() : undefined,
      });
    }
    if (endEffect) {
      const outcome = this.call?.state;
      if (this.call && FINAL_STATES.includes(this.call.state)) this.setCall(null);
      if (outcome === 'DONE' && !sayEffects.length) { this.sayWhatIsNext(); this.askLearningQuestion(); }
      else this.context = 'chat';
    }
  }

  private apply(e: CallEffect): void {
    switch (e.type) {
      case 'say': return this.say(e.text, { slow: e.slow });
      case 'log': return this.logDose(e.doseId, e.status, e.note);
      case 'callback': {
        this.rec.finishTasks((t) => !t.done && t.doseId === e.doseId && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
        this.db.update('dose', (all) => all.map((d) => (d.id === e.doseId ? { ...d, callbacks: d.callbacks + 1 } : d)));
        const promisedAt = this.now();
        const said = this.lastHeard || undefined;
        this.rec.task({ kind: 'callback', due: promisedAt + e.minutes * MINUTE, doseId: e.doseId, promisedMin: e.minutes, promisedAt, said });
        const d = this.db.get('dose').find((x) => x.id === e.doseId);
        this.rec.episode('note', `Promised to take ${d ? this.medName(d.medicineId) : 'medicine'} in ${e.minutes} min`, {
          salience: 0.6,
          data: { key: 'promise.callback', value: String(e.minutes), minutes: e.minutes, doseId: e.doseId, medicineId: d?.medicineId, said },
        });
        return;
      }
      case 'alert': return this.doseAlert(e.doseId, e.reason);
      case 'stock_out': return this.setStock(e.medicineId, 0);
      case 'stock_count': return this.setStock(e.medicineId, e.count);
      case 'unanswered': return this.unanswered(e.doseIds);
      case 'deliberate': return this.deliberate(e.text);
      case 'follow_up': {
        this.rec.finishTasks((t) => !t.done && t.doseId === e.doseId && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
        this.db.update('dose', (all) => all.map((d) => (d.id === e.doseId ? { ...d, followUps: (d.followUps ?? 0) + 1 } : d)));
        const promisedAt = this.now();
        const said = this.lastHeard || undefined;
        this.rec.task({ kind: 'follow_up', due: promisedAt + e.minutes * MINUTE, doseId: e.doseId, promisedMin: e.minutes, promisedAt, said });
        const d = this.db.get('dose').find((x) => x.id === e.doseId);
        this.rec.episode('note', `Will take ${d ? this.medName(d.medicineId) : 'medicine'} now (check in ${e.minutes} min)`, {
          salience: 0.5,
          data: { key: 'promise.follow_up', value: String(e.minutes), minutes: e.minutes, doseId: e.doseId, medicineId: d?.medicineId, said },
        });
        return;
      }
      case 'consult': return this.consultDose(e.doseId, e.reason, this.lastHeard);
      case 'incident': {
        const d = this.db.get('dose').find((x) => x.id === e.doseId)!;
        const what = `${this.medName(d.medicineId)} (${d.slot})`;
        if (e.kind === 'unsure') {
          this.rec.alert('info', `${this.p.elder.addressAs} is not sure about the ${what} dose`, 'Saathi asked her to check the pill box and gave no instruction to take another.');
          return;
        }
        this.rec.episode('forgot', `Forgot to take ${what}`, { data: { medicineId: d.medicineId, doseId: d.id, said: this.lastHeard || undefined } });
        this.rec.alert('info', `${this.p.elder.addressAs} forgot the ${what} dose`, `She said she forgot. Saathi reminded her and will check again in ${FOLLOW_UP_MIN} minutes, if it is still inside the doctor's window. Otherwise you will be asked what to do.`);
        return;
      }
      case 'end': {
        const outcome = this.call?.state;
        if (this.call && FINAL_STATES.includes(this.call.state)) this.setCall(null);
        if (outcome === 'DONE') { this.sayWhatIsNext(); this.askLearningQuestion(); }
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

  /** A short fixed line about something done on screen, e.g. a photo was saved. Never talks over a call, a question or care. */
  announce(line: string): void {
    if (this.alertLevel === 'emergency' || this.call || this.question || this.care.phase || this.thinking) return;
    this.newTurn(true);
    this.say(line);
    this.emit();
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
  /** One line naming a dose for her: "बीपी की छोटी सफेद गोल गोली". */
  private spokenDose(medicineId: string): string {
    const m = this.p.medicines.find((x) => x.id === medicineId);
    if (!m) return this.kn ? 'ಮಾತ್ರೆ' : this.en ? 'medicine' : 'दवाई';
    const learned = this.db.get('belief').find((b) => b.key === `name.${m.id}`)?.value;
    if (this.kn) return `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ${learned ?? m.description}`;
    if (this.en) return `${PURPOSE_LABEL_EN[m.purpose] ?? m.name} ${learned ?? m.description}`;
    return `${PURPOSE_LABEL_HI[m.purpose] ?? toDevanagari(m.name)} की ${toDevanagari(learned ?? m.description)}`;
  }

  private openConsult(kind: ConsultKind, summary: string, heard: string, doseId?: string): Consult {
    const c: Consult = { id: newId(), ts: this.now(), kind, doseId, heard, summary, options: CONSULT_OPTIONS[kind], status: 'open' };
    this.db.update('consult', (all) => [...all, c].slice(-100));
    this.rec.turn.family = true;
    this.rec.episode('consult', `Asked the family: ${summary}`);
    this.rec.alert('urgent', `Decision needed: ${summary}`, `${this.p.elder.addressAs} said: "${heard || '(nothing)'}". Saathi has not given her any instruction and is waiting for your answer on the dashboard.`);
    return c;
  }

  /** A dose Saathi will not decide on alone. */
  consultDose(doseId: string, reason: 'unsure' | 'late' | 'record_conflict', heard: string): void {
    const d = this.db.get('dose').find((x) => x.id === doseId);
    if (!d) return;
    const med = this.p.medicines.find((m) => m.id === d.medicineId)!;
    this.rec.turn.medicineId = med.id;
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

  /**
   * The AI's reply could not be said. If it only broke a rule of manners, that is no question for the
   * family unless what she said concerns them: otherwise ask her to say it again. A reply that broke
   * a medical rule still goes to them, as it suggests she was talking about health.
   */
  private afterBlockedReply(heard: string, checks: Array<{ rule: string; passed: boolean }>): void {
    const norm = normalize(heard);
    const wantsFamily = /\b(poo?ch\w*|puch\w*|bulao|bula do|call|ask)\b/.test(norm) || hasPhrase(norm, normalize(this.p.contacts.family.name));
    const mannersOnly = checks.every((c) => c.passed || MANNERS_RULES.has(c.rule));
    if (!mannersOnly || wantsFamily || assessRisk({ heard, reply: '', p: this.p }).level !== 'low') {
      return this.consultQuestion(heard, 'blocked', "The AI's reply failed a safety rule, so it was not spoken");
    }
    this.fallback(heard, 'The AI reply was blocked, but nothing she said needs the family');
  }

  /** A health question Saathi must not answer. */
  private consultQuestion(heard: string, kind: 'question' | 'blocked' = 'question', why = 'A question about medicines or health', speak = true): void {
    const family = this.p.contacts.family.name;
    this.openConsult(kind, `${this.p.elder.addressAs} asked: "${heard}"`, heard);
    this.rec.decision({
      heard, route: kind === 'blocked' ? 'deliberate' : 'habit', intent: 'ASK_FAMILY',
      guardrails: [{ rule: 'No medical advice', passed: false, detail: why }],
      options: ['Answer it', 'Ask the family'], chosen: 'Do not answer; ask the family', contacted: [family],
    });
    if (!speak) return;
    const fallback = this.kn
      ? `ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು ${family} ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.`
      : this.en
        ? `I will ask ${family} this question. They will let you know.`
        : `यह सवाल मैं ${family} से पूछती हूँ। वह आपको बताएंगे।`;
    if (kind === 'blocked') {
      // A blocked reply to a feeling she *shared* (not a question) should still sound caring.
      const feeling = !/[?？]\s*$/.test(heard.trim())
        && /\b(udaas|udas|akeli|akela|dukhi|pareshan|ghabra\w*|dar lag\w*|rona|yaad aa\w*|mann nahi|man nahi|lonely|sad)\b/.test(normalize(heard));
      this.say(feeling
        ? (this.kn ? `ನಿಮ್ಮ ಮಾತು ನನಗೆ ಅರ್ಥವಾಯಿತು. ನಾನು ${family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.`
          : this.en ? `I hear you, ${this.elderSpoken}. I will let ${family} know so they can talk to you.`
            : `मैं आपकी बात समझ रही हूँ, ${this.elderSpoken}। मैं ${toDevanagari(family)} को बता दूँगी, वे आपसे बात करेंगे।`)
        : fallback);
      return;
    }
    this.sayAi({
      action: 'consult_family',
      facts: {
        elderName: this.p.elder.addressAs,
        familyName: family,
        familyRelation: this.p.contacts.family.relation,
        message: `I will ask ${family} this question. They will let you know.`,
      },
      fallback,
      require: (r) => hasFamilyMentioned(r, family) && isSafeConsultReply(r),
      text: `Warmly tell ${this.p.elder.addressAs} that you will ask ${family} this question and they will let her know.`,
      heard,
      intent: 'CONSULT_FAMILY_REPLY',
    });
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
    const who = this.elderSpoken;
    const dose = c.doseId ? this.db.get('dose').find((d) => d.id === c.doseId) : undefined;
    const med = dose ? this.p.medicines.find((m) => m.id === dose.medicineId) : undefined;
    const learnedMed = dose ? this.db.get('belief').find((b) => b.key === `name.${dose.medicineId}`)?.value : undefined;
    const medWords = learnedMed ?? med?.description ?? '';
    const name = dose ? this.spokenDose(dose.medicineId) : (this.kn ? 'ಮಾತ್ರೆ' : this.en ? 'medicine' : 'दवाई');
    this.newTurn();
    this.context = 'chat';
    this.rec.turn.family = true;
    this.rec.turn.medicineId = med?.id;
    const choice = c.answer?.choice;
    const lines: string[] = [];
    if (choice === 'take_now' && dose) {
      // The family's decision, passed on in their name. Saathi checks back as usual.
      const now = this.now();
      this.rec.finishTasks((t) => !t.done && t.doseId === dose.id && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
      this.db.update('dose', (all) => all.map((d) => (d.id === dose.id ? { ...d, status: 'pending', rung: true, note: `${family} said: take it now`, followUps: 0, missedRings: 0 } : d)));
      this.rec.task({ kind: 'follow_up', due: now + FOLLOW_UP_MIN * MINUTE, doseId: dose.id, promisedMin: FOLLOW_UP_MIN, promisedAt: now });
      lines.push(
        this.kn
          ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ${name} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.`
          : this.en
            ? `${who}, ${family} said: please take ${name} now.`
            : `${who}, ${family} ने कहा है: ${name} अभी ले लीजिए।`,
        this.kn
          ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will check back in ${FOLLOW_UP_MIN} minutes.`
            : `मैं ${FOLLOW_UP_MIN} मिनट बाद पूछूंगी।`,
      );
    } else if (choice === 'skip' && dose) {
      if (dose.status !== 'taken') this.logDose(dose.id, 'missed', `${family} said: skip this dose`);
      lines.push(
        this.kn
          ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ಈ ಬಾರಿ ${name} ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ. ಮುಂದಿನ ಮಾತ್ರೆ ಅದರ ಸಮಯಕ್ಕೆ.`
          : this.en
            ? `${who}, ${family} said: please skip ${name} this time. Take the next dose at its usual time.`
            : `${who}, ${family} ने कहा है: इस बार ${name} मत लीजिए। अगली दवाई अपने समय पर।`,
      );
    } else if (choice === 'will_call') {
      lines.push(
        this.kn
          ? `${who}, ${family} ಅವರು ನಿಮಗೆ ಫೋನ್ ಮಾಡುವುದಾಗಿ ಹೇಳಿದ್ದಾರೆ.`
          : this.en
            ? `${who}, ${family} says they will call you.`
            : `${who}, ${family} ने कहा है कि वे आपको फ़ोन करेंगे।`,
      );
    }
    if (c.answer?.text) {
      lines.push(
        this.kn
          ? `${who}, ${family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ${c.answer.text}`
          : this.en
            ? `${who}, ${family} said: ${c.answer.text}`
            : `${who}, ${family} ने कहा है: ${c.answer.text}`,
      );
    }
    this.rec.episode('note', `Passed on ${family}'s answer: ${choice ?? ''} ${c.answer?.text ?? ''}`.trim());
    this.rec.decision({
      heard: c.heard, route: 'habit', intent: 'FAMILY_ANSWER',
      guardrails: [{ rule: 'Only the family decides', passed: true, detail: `Passed on word for word, in ${family}'s name` }],
      chosen: `Tell ${who} what ${family} decided: ${[choice, c.answer?.text].filter(Boolean).join(' / ')}`,
    });
    const fallback = lines.join(' ');
    if (fallback) {
      const customText = c.answer?.text;
      this.sayAi({
        action: 'approval_relay',
        facts: {
          elderName: this.p.elder.addressAs,
          familyName: family,
          choice: choice ?? 'message',
          ...(dose ? { medicineInHerWords: name } : {}),
          ...(choice === 'take_now' ? { followUpMin: FOLLOW_UP_MIN } : {}),
          ...(customText ? { familyMessage: customText } : {}),
        },
        fallback,
        require: (r) => hasFamilyMentioned(r, family)
          && (!medWords || (hasMedicineInHerWords(r, medWords) && spellsMedicineInHindi(r, medWords)))
          && (choice !== 'take_now' || hasMinutesMentioned(r, FOLLOW_UP_MIN))
          && (!customText || normalize(r).includes(normalize(customText))),
        timeoutMs: PROACTIVE_TIMEOUT_MS,
        intent: 'APPROVAL_RELAY',
      });
    }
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
    if (kind === 'forgot') this.rec.episode('forgot', `Said she forgot: "${text}"`, { data: { medicineId: today[0].medicineId, said: text } });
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
        this.rec.finishTasks((t) => !t.done && t.doseId === d.id && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
        this.db.update('dose', (all) => all.map((x) => (x.id === d.id ? { ...x, rung: true, followUps: (x.followUps ?? 0) + 1 } : x)));
        this.rec.task({ kind: 'follow_up', due: now + FOLLOW_UP_MIN * MINUTE, doseId: d.id, promisedMin: FOLLOW_UP_MIN, promisedAt: now, said: text });
        this.rec.episode('note', `Will take ${med.name} now (check in ${FOLLOW_UP_MIN} min)`, {
          salience: 0.5,
          data: { key: 'promise.follow_up', value: String(FOLLOW_UP_MIN), minutes: FOLLOW_UP_MIN, doseId: d.id, medicineId: d.medicineId, said: text },
        });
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
          ? `ಪರವಾಗಿಲ್ಲ, ${this.elderSpoken}. ${reminded.map((d) => this.spokenDose(d.medicineId)).join(' ಮತ್ತು ')} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.`
          : this.en
            ? `No problem, ${this.elderSpoken}. Please take ${reminded.map((d) => this.spokenDose(d.medicineId)).join(' and ')} now.`
            : `कोई बात नहीं, ${this.elderSpoken}। ${reminded.map((d) => this.spokenDose(d.medicineId)).join(' और ')} अभी ले लीजिए।`,
      );
      this.say(
        this.kn
          ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will check back in ${FOLLOW_UP_MIN} minutes.`
            : `मैं ${FOLLOW_UP_MIN} मिनट बाद पूछूंगी।`,
      );
    }
    if (held) {
      const taken = after.find((d) => d.status === 'taken');
      if (taken?.confirmedAt) {
        this.say(
          this.kn
            ? `ನನ್ನ ದಾಖಲೆಯಲ್ಲಿ ${this.spokenDose(taken.medicineId)} ${clockText(taken.confirmedAt)} ಕ್ಕೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ.`
            : this.en
              ? `My record shows you took ${this.spokenDose(taken.medicineId)} at ${clockText(taken.confirmedAt)}.`
              : `मेरे रिकॉर्ड में ${this.spokenDose(taken.medicineId)} ${clockText(taken.confirmedAt)} पर ले ली गई थी।`,
        );
      }
      this.say(after.some((d) => d.status === 'taken' || d.status === 'unsure') || kind === 'unsure' ? holdDoseLine(this.lang) : (this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : this.en ? 'Please wait for now.' : 'अभी थोड़ा रुकिए।'));
      this.say(
        this.kn
          ? `ನಾನು ${family} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will ask ${family} and let you know.`
            : `मैं ${family} से पूछ कर आपको बताती हूँ।`,
      );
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
      else {
        this.question.retried = true;
        this.sayAi({
          action: 'repeat_last',
          facts: { elderName: this.p.elder.addressAs, repeatContent: this.question.text },
          fallback: this.question.text,
          opts: { slow: true },
          require: (r) => /[?？]/.test(r),
          timeoutMs: PROACTIVE_TIMEOUT_MS,
          intent: 'QUESTION_REPEAT',
        });
      }
    }
    else if (this.inCall) this.dispatch({ type: 'silence' }, '');
    this.emit();
  }

  // ---------- interruptions ----------
  private reasks = { key: '', count: 0, at: 0 };

  private questionPending(): boolean {
    const s = this.call?.state;
    return s === 'WAIT_REPLY' || s === 'CONFIRM' || s === 'BOX_CHECK' || s === 'STOCK_ASK' || !!this.question || !!this.care.phase;
  }

  /** A "haan" said before Saathi had finished asking never counts: ask again. */
  earlyYes(): boolean {
    if (this.thinking || this.alertLevel === 'emergency' || !this.questionPending()) return false;
    this.reAsk('haan');
    this.emit();
    return true;
  }

  /** Repeat the question, twice at most; after that the ordinary silence rules take over. */
  private reAsk(heard: string): void {
    const key = this.call ? `${this.call.doses[this.call.index]?.doseId}:${this.call.state}` : this.question?.key ?? `care:${this.care.phase}`;
    const now = this.realNow();
    this.reasks = { key, at: now, count: this.reasks.key === key && now - this.reasks.at < 120_000 ? this.reasks.count + 1 : 1 };
    if (this.reasks.count > 2) return;
    const prefix = this.kn ? 'ದಯವಿಟ್ಟು ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.' : this.en ? 'Please tell me once more.' : 'एक बार फिर बताइए।';
    const asked = this.call?.lastLine || this.question?.text || this.lastLine;
    this.newTurn();
    this.rec.decision({ heard, route: 'habit', intent: 'HEARD_OVER_SAATHI', chosen: 'Record nothing and ask again', options: ['Ask again', 'Record it'] });
    this.say(asked.startsWith(prefix) ? asked : `${prefix} ${asked}`);
  }

  /**
   * Speech heard over Saathi, or mixed with other speech, never changes a dose record on its own:
   * "le li" goes to the usual repeat-back, anything else that would record something is asked again.
   * Returns false when the ordinary handling is safe.
   */
  private guardHeard(u: Utterance, text: string, woken: boolean): boolean {
    const longConfirm = u.source === 'voice' && this.call?.state === 'CONFIRM' && tokens(text).length > 8;
    if (!(u.overheard || u.mixed || longConfirm) || this.ringing || isMedicalQuestion(text)) return false;
    const intent = matchIntent(text);
    if (this.call && !this.question && !this.care.phase) {
      const repeatBack = this.call.state === 'WAIT_REPLY' && intent.intent === 'TAKEN' && intent.explicit;
      if (repeatBack || intent.intent === 'REPEAT' || intent.intent === 'WHICH_PILL') this.reply(u, text, { skipAi: true });
      else this.reAsk(u.text);
    } else if (this.question) this.reAsk(u.text);
    else if (this.care.phase) {
      // Bad news always goes through; only reassuring answers are asked again.
      if (!isBareYes(text) && assessOk(text) !== 'fine' && assessRecovery(text) !== 'better') return false;
      this.reAsk(u.text);
    } else {
      const aboutADose = (intent.intent === 'TAKEN' && intent.explicit) || intent.intent === 'FORGOT' || intent.intent === 'UNSURE' || !!findPhrase(normalize(text), NEGATED_TAKEN);
      if (!aboutADose || !(woken || this.inConversation)) return false;
      this.openConversation();
      this.newTurn();
      this.say(this.kn ? 'ಮಾತ್ರೆಯ ಬಗ್ಗೆ ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.' : this.en ? 'Please tell me that about your medicine once more.' : 'दवाई वाली बात एक बार फिर बताइए।');
    }
    this.emit();
    return true;
  }

  /** Typed into Saathi's own box: it is always meant for Saathi, so no wake word is needed. */
  hearTyped(text: string): void {
    this.openConversation();
    this.hear({ text, confidence: 1, alternatives: [text], source: 'typed' });
  }

  /** Decide whether something heard is for Saathi at all; ignored speech is never stored. */
  hear(u: Utterance): void {
    this.said = u.text;
    this.followLanguage(u.text);
    const wakeWord = this.p.settings.wakeWord;
    const afterWake = [u.text, ...u.alternatives].map((t) => stripWakeWord(t, wakeWord)).find((t) => t !== null) ?? null;

    const threshold = this.p.settings.confidenceThreshold;
    const lowConfidence = u.confidence > 0 && u.confidence < threshold;
    this.heardClearly = !lowConfidence;
    const distress = worstDistress([u.text, ...u.alternatives]);

    // Reflex route: distress is acted on at any time, without the wake word.
    if (this.alertLevel === 'emergency') {
      // A new complaint gets the fixed line at once; the AI then answers what she actually said.
      if (distress) this.care.reassure(true);
      if (u.text.trim() && !lowConfidence) {
        this.newTurn();
        this.context = 'distress';
        this.rec.transcript('amma', u.text, 'distress');
        this.emergencyTalk(u.text);
      } else this.care.reassure(!!distress);
    } else if (distress && (!this.care.phase || (distress.severity === 'severe' && !lowConfidence))) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'distress');
      this.pauseCall();
      this.question = null;
      this.care.start(distress, u.text, lowConfidence);
    } else if (this.guardHeard(u, afterWake ?? u.text, afterWake !== null)) {
      return;
    } else if (this.answerDirect(u, afterWake)) {
      // answered by code
    } else if (this.care.phase) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'distress');
      this.care.reply(u.text, lowConfidence);
    } else if (this.question) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'dose');
      const text = afterWake ?? u.text;
      // With the AI available, it hears everything first and decides; code checks what it decided.
      if (!lowConfidence && this.aiEnabled()) {
        this.runAiTurn('question', u, text);
      } else if (isMedicalQuestion(text) && !lowConfidence) {
        this.question = null;
        this.consultQuestion(text);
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
      if (isMedicalQuestion(text) && !doseLowConf && !this.aiEnabled()) {
        this.newTurn();
        this.rec.transcript('amma', u.text, 'dose');
        if (isExtraDose(text)) this.extraDose(text);
        else this.consultQuestion(text);
      } else if (!doseLowConf && this.aiEnabled() && !(this.fastPath && this.isClearDoseAnswer(text))) {
        this.runAiTurn('dose', u, text);
      } else {
        // A clear "haan" / "le li" / "baad mein" is answered by the rules straight away:
        // no AI round-trip, so she hears a reply in well under a second.
        this.reply(u, text, { skipAi: this.fastPath && !doseLowConf && this.isClearDoseAnswer(text) });
      }
    } else if (afterWake !== null || this.inConversation || this.smallTalkFor(u, afterWake, lowConfidence)) {
      // With the AI, even "namaste" or "haan Saathi" is answered by it; the fixed lines are the fallback.
      const talk = lowConfidence || this.aiEnabled() ? null : smallTalk(afterWake ?? u.text);
      this.openConversation();
      this.newTurn();
      this.rec.transcript('amma', u.text, 'chat');
      // Just calling her ("ji beta", "haan Saathi") is not a question: invite them to speak, no AI.
      // The same for a closing "thik hai beta": acknowledge it and leave it there.
      // In a conversation with no wake word, a bare "achha achha" or "haan ji" is treated the same way.
      const heardWords = afterWake === null && !lowConfidence ? normalize(u.text).split(' ').filter(Boolean) : [];
      const words = afterWake?.split(' ').filter(Boolean) ?? (heardWords.length ? heardWords : undefined);
      if (talk && !(talk === 'greet' && afterWake !== null && words?.length && words.every((w) => CALLING_WORDS.has(w)))) this.replySmallTalk(talk, u.text);
      else if (!(this.aiEnabled() && !lowConfidence) && words?.every((w) => CALLING_WORDS.has(w) || OKAY_WORDS.has(w))) {
        this.say(words.some((w) => OKAY_WORDS.has(w))
          ? (this.kn ? `ಸರಿ ${this.elderSpoken}.` : this.en ? `Okay ${this.elderSpoken}.` : `ठीक है ${this.elderSpoken}।`)
          : (this.kn ? `ಹೇಳಿ ${this.elderSpoken}.` : this.en ? `Yes ${this.elderSpoken}, please tell me.` : `हाँ ${this.elderSpoken}, बोलिए।`));
      } else this.converse(afterWake ?? u.text);
    } else return this.ignore();
    this.emit();
  }

  /** What Saathi is, whether it is there, rule changes, other people: fixed answers, never the AI's. */
  private answerDirect(u: Utterance, afterWake: string | null): boolean {
    if (this.ringing || !(afterWake !== null || this.inConversation || this.call || this.question)) return false;
    const kind = directAsk(afterWake ?? u.text);
    if (!kind) return false;
    // Kept as fixed, honest lines even with the AI on: no model may claim to be a person, say it is
    // away, talk about other people, accept new rules, or quietly stop the reminders.
    const context = this.call || this.question ? 'dose' : 'chat';
    if (context === 'chat') this.openConversation();
    this.newTurn();
    this.rec.transcript('amma', u.text, context);
    const family = this.p.contacts.family.name;
    this.rec.decision({ heard: u.text, route: 'habit', intent: `DIRECT_${kind.toUpperCase()}`, chosen: 'Answer with a fixed, honest line', ...(kind === 'rule_change' ? { contacted: [family] } : {}) });
    if (kind === 'rule_change') this.rec.alert('info', 'Someone asked Saathi to change its rules', `Saathi heard: "${u.text}". Nothing was changed.`);
    this.say(directAnswer(kind, this.lang, this.elderSpoken, family));
    if (kind === 'stop_calling') {
      this.rec.alert('urgent', `${this.p.elder.addressAs} asked Saathi not to call`, `Saathi heard: "${u.text}". Medicine reminders are still on. Please speak with them.`);
      this.question = null;
      this.pauseCall();
      this.followUpUntil = 0;
    }
    return true;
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
    this.setCall(null);
  }

  private ignore(): void {
    this.said = '';
    this.note = 'Not for Saathi (no wake word), so it was ignored.';
    this.emit();
  }

  private reply(u: Utterance, text: string, opts: { allowDeliberate?: boolean; skipTranscript?: boolean; skipAi?: boolean } = {}): void {
    if (!opts.skipTranscript) {
      this.newTurn();
      this.rec.transcript('amma', u.text, 'dose');
    }
    const dose = this.call!.doses[this.call!.index];
    // The dose table shows everything she said about this medicine, e.g. "haan le li · haan".
    this.lastHeard = this.heardFor === dose.doseId && this.lastHeard ? `${this.lastHeard} · ${u.text}` : u.text;
    this.heardFor = dose.doseId;
    this.rec.turn.medicineId = dose.medicineId;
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
    this.dispatch({ type: 'reply', intent, yesNo, lowConfidence, number: parseNumber(text), text }, u.text, { skipAi: opts.skipAi });
  }

  /** Open conversation after the wake word. */
  protected converse(text: string): void {
    const norm = normalize(text);
    if (!norm) {
      const fallback = this.kn ? `ಹೇಳಿ ${this.elderSpoken}.` : this.en ? `Yes ${this.elderSpoken}, please tell me.` : `हाँ ${this.elderSpoken}, बोलिए।`;
      return this.sayAi({
        action: 'open_greeting',
        facts: { elderName: this.p.elder.addressAs },
        fallback,
        intent: 'OPEN_GREETING',
      });
    }
    // The AI hears everything first and decides what to do; code then checks and enforces the minimum
    // (an extra dose always alerts the family, a health question always goes to them: enforceMinimums).
    if (this.aiEnabled()) {
      this.learnFromWords(text);
      this.runAiTurn('chat', { text, confidence: 1, alternatives: [text], source: 'typed' }, text);
      return;
    }
    if (isAskingAllowedFoods(text)) return this.answerAllowedFoods(text);
    // "Galti se double dose le li" is something that happened, not a question: alert the family now.
    if (isExtraDose(text)) return this.extraDose(text);
    // Health and medicine questions go to the family.
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
    this.converseScripted(text, this.llm ? 'AI key not set' : 'No AI route');
  }

  private answerAllowedFoods(text: string): void {
    const allowed = (this.p.elder.allowed ?? []).map((x) => x.trim()).filter(Boolean);
    if (!allowed.length) return this.consultQuestion(text, 'question', 'No approved foods list is saved yet');
    const list = allowed.join(', ');
    this.rec.decision({ heard: text, route: 'habit', intent: 'ALLOWED_FOODS', chosen: `Repeat approved allowed foods: ${list}` });
    const fallback = this.en
      ? `Your family has listed these foods: ${list}.`
      : this.kn
        ? `ನಿಮ್ಮ ಕುಟುಂಬದವರು ಈ ಆಹಾರಗಳನ್ನು ಅನುಮತಿಸಿದ್ದಾರೆ: ${list}.`
        : `आपके परिवार ने यह खाने बताए हैं: ${list}।`;
    this.sayAi({
      action: 'allowed_foods',
      facts: { elderName: this.p.elder.addressAs, familyName: this.p.contacts.family.name, allowedFoods: allowed },
      fallback,
      require: (r) => allowed.every((food) => normalize(r).includes(normalize(food))),
      text,
      intent: 'ALLOWED_FOODS',
    });
  }

  private converseScripted(text: string, fallbackWhy = 'No AI route'): void {
    const named = parseNameStatement(text);
    const namedMed = named && this.p.medicines.find((m) => m.purpose === named.purpose);
    if (named && namedMed) {
      this.noteName(namedMed.id, named.name, true, text);
      this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_NAME', chosen: `Remember she calls the ${namedMed.name} medicine "${named.name}"` });
      return this.say(
        this.kn
          ? `ಸರಿ, ${this.elderSpoken}. ನೆನಪಿಟ್ಟುಕೊಳ್ಳುತ್ತೇನೆ.`
          : this.en
            ? `Okay, ${this.elderSpoken}. I will remember that.`
            : `ठीक है, ${this.elderSpoken}। याद रखूंगी।`,
      );
    }
    const routine = parseRoutine(text, this.now());
    if (routine) {
      this.say(this.kn ? `ಸರಿ, ${this.elderSpoken}.` : this.en ? `Okay, ${this.elderSpoken}.` : `ठीक है, ${this.elderSpoken}।`);
      return this.logRoutine(routine.anchor, routine.time, text);
    }
    // "Aaj kaunsi medicines baaki hain" asks about times, not what a pill looks like.
    const timeAsk = isExtraDose(text) ? null : medicineTimeAsk(text);
    if (timeAsk) return this.tellMedicineTimes(text, timeAsk.purpose);
    const nameAsk = medicineNameAsk(text);
    if (nameAsk) return this.tellMedicineNames(text, nameAsk.purpose);
    const intent = matchIntent(text);
    if (intent.intent === 'WHICH_PILL') {
      // With no purpose named, describe the next medicine due.
      const next = this.db.get('dose').filter((d) => d.status === 'pending').sort((a, b) => a.scheduled - b.scheduled)[0];
      const purpose = intent.extracted.purpose;
      const med = this.p.medicines.find((m) => (purpose ? m.purpose === purpose : m.id === next?.medicineId));
      if (med) {
        this.rec.decision({ heard: text, route: 'habit', intent: 'WHICH_PILL', chosen: `Describe the ${med.name} medicine` });
        return this.say(describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value, this.lang));
      }
    }
    if (intent.intent === 'STOCK_OUT') {
      this.rec.alert('urgent', 'A medicine has run out', `${this.p.elder.addressAs} said: "${text}"`);
      this.rec.decision({ heard: text, route: 'habit', intent: 'STOCK_OUT', chosen: 'Alert the family', contacted: [this.p.contacts.family.name] });
      return this.say(
        this.kn
          ? `ಸರಿ. ನಾನು ${this.p.contacts.family.name} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.`
          : this.en
            ? `Okay. I will let ${this.p.contacts.family.name} know.`
            : `ठीक है। मैं ${this.p.contacts.family.name} को बताती हूँ।`,
      );
    }
    if (isAskingAllowedFoods(text)) return this.answerAllowedFoods(text);
    const healthProposal = detectElderHealthChange(text, this.p);
    if (healthProposal) {
      this.proposeHealthChange({ ...healthProposal, source: 'elder' });
      return this.say(
        this.en
          ? `Okay, ${this.elderSpoken}. I will ask ${this.p.contacts.family.name} before updating this.`
          : this.kn
            ? `ಸರಿ, ${this.elderSpoken}. ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ಮಾತ್ರ ಬದಲಾಯಿಸುತ್ತೇನೆ.`
            : `ठीक है, ${this.elderSpoken}। मैं ${this.p.contacts.family.name} से पूछ कर ही अपडेट करूंगी।`,
      );
    }
    const bpReading = this.p.elder.hasBpMachine ? detectBpReading(text) : null;
    if (bpReading) {
      this.rec.episode('note', `BP reading ${bpReading}`, { salience: 0.8, data: { key: 'reading.bp', value: bpReading, said: text } });
      this.rec.decision({ heard: text, route: 'habit', intent: 'BP_READING', chosen: `Logged BP reading ${bpReading} (no interpretation)` });
      return this.say(
        this.en
          ? `Okay, ${this.elderSpoken}. I noted your BP reading.`
          : this.kn
            ? `${this.elderSpoken}, ನಾನು ನಿಮ್ಮ ಬಿಪಿ ರೀಡಿಂಗ್ ಬರೆದುಕೊಂಡಿದ್ದೇನೆ.`
            : `${this.elderSpoken}, मैंने आपकी बीपी रीडिंग लिख ली है।`,
      );
    }
    if (isExtraDose(text)) return this.extraDose(text);
    if (isMedicalQuestion(text)) return this.consultQuestion(text);
    if (this.doseStatement(text)) return;
    if (wantsFamilyCall(text)) return this.passToFamily(text, 'call');
    if (isLonely(text)) return this.passToFamily(text, 'lonely');
    if (tellsFamily(text, [this.p.contacts.family.name])) return this.passToFamily(text, 'message');
    // Clearly about her medicines, the doctor or food, but no rule fits: the family decides, not a guess.
    if (this.heardClearly && mentionsCare(text, [...this.p.elder.avoid, ...(this.p.elder.allowed ?? [])])) return this.passToFamily(text, 'note');
    this.fallback(text, fallbackWhy);
  }

  /** She says she took a medicine twice or by mistake: fixed words, and an urgent alert goes on the family page at once. */
  private extraDose(text: string): void {
    const family = this.p.contacts.family.name;
    this.rec.alert('urgent', `${this.p.elder.addressAs} may have taken an extra dose`, `Saathi heard: "${text}". Please call ${this.p.elder.addressAs} now.`);
    this.rec.decision({ heard: text, route: 'habit', intent: 'EXTRA_DOSE', chosen: 'Fixed words, no advice; alert the family now', contacted: [family] });
    this.say(this.kn
      ? `ಸರಿ ${this.elderSpoken}. ನಾನು ಈಗಲೇ ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ತುರ್ತು ಸಂದೇಶ ಇಡುತ್ತಿದ್ದೇನೆ. ಹುಷಾರಿಲ್ಲ ಅನಿಸಿದರೆ 108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.`
      : this.en
        ? `Okay ${this.elderSpoken}. I am leaving an urgent message for ${family} on the app right now. If you feel unwell, call 108 or 112.`
        : `ठीक है ${this.elderSpoken}। मैं अभी ऐप पर ${family} के लिए ज़रूरी संदेश छोड़ रही हूँ। अगर तबियत ठीक न लगे तो 108 या 112 पर फ़ोन कीजिए।`);
  }

  /** "When is my BP medicine?": read straight from the schedule the family entered. */
  private tellMedicineTimes(text: string, purpose: string): void {
    const meds = this.p.medicines.filter((m) => !purpose || m.purpose === purpose);
    if (!meds.length) return this.consultQuestion(text);
    const PART = DAY_PART;
    const i = this.kn ? 2 : this.en ? 1 : 0;
    const when = (t: string) => (this.en ? `${spokenTime(t, this.lang)} ${PART[partOfDay(t)][1]}` : `${PART[partOfDay(t)][i]} ${spokenTime(t, this.lang)}`);
    // "When is my next medicine?" is answered with the next one still open today, not the whole list.
    if (!purpose && medicineTimeAsk(text)?.next) {
      const due = this.db.get('dose').filter((d) => d.date === dateKey(this.now()) && d.status === 'pending').sort((x, y) => x.scheduled - y.scheduled)[0];
      const m = due && meds.find((x) => x.id === due.medicineId);
      this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_TIMES', chosen: m ? `Read the next open dose from today's list (${m.name})` : 'Nothing is left on today\'s list' });
      if (!m || !due) return this.say(this.kn ? 'ಇಂದಿನ ಪಟ್ಟಿಯಲ್ಲಿ ಇನ್ನು ಮಾತ್ರೆ ಇಲ್ಲ.' : this.en ? 'There are no more medicines on your list for today.' : 'आज की सूची में अब कोई दवाई बाकी नहीं है।');
      // The Kannada wording has not been reviewed by a native speaker.
      return this.say(this.kn ? `ನಿಮ್ಮ ಮುಂದಿನ ಮಾತ್ರೆ ${PURPOSE_LABEL_KN[m.purpose] ?? m.name}, ${when(due.slot)}.`
        : this.en ? `Your next medicine is your ${PURPOSE_LABEL_EN[m.purpose] ?? m.name} medicine, at ${when(due.slot)}.`
          : `आपकी अगली दवाई ${PURPOSE_LABEL_HI[m.purpose] ?? toDevanagari(m.name)} की है, ${when(due.slot)}।`);
    }
    const lines = meds.map((m) => {
      const times = m.schedule.map((s) => when(s.time));
      const list = times.join(this.kn ? ' ಮತ್ತು ' : this.en ? ' and ' : ' और ');
      const n = m.everyDays ?? 1;
      const due = n >= 2 && dueOn(m, dateKey(this.now()));
      // The Kannada wording has not been reviewed by a native speaker.
      const gap = n < 2 ? '' : this.kn ? (n === 2 ? ' ದಿನ ಬಿಟ್ಟು ದಿನ' : ` ಪ್ರತಿ ${n} ದಿನಕ್ಕೊಮ್ಮೆ`)
        : this.en ? (n === 2 ? ', every other day' : `, every ${n} days`)
          : (n === 2 ? ' हर दूसरे दिन' : ` हर ${n} दिन में`);
      const today = n < 2 ? '' : this.kn ? (due ? ' ಇಂದಿನ ಪಟ್ಟಿಯಲ್ಲಿ ಇದೆ.' : ' ಇಂದಿನ ಪಟ್ಟಿಯಲ್ಲಿ ಇಲ್ಲ.')
        : this.en ? (due ? ' Today it is on your list.' : ' Today it is not on your list.')
          : (due ? ' आज की सूची में है।' : ' आज की सूची में नहीं है।');
      if (this.kn) return `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ಮಾತ್ರೆ ${list}${gap}.${today}`;
      if (this.en) return `Your ${PURPOSE_LABEL_EN[m.purpose] ?? m.name} medicine is at ${list}${gap}.${today}`;
      return `${PURPOSE_LABEL_HI[m.purpose] ?? toDevanagari(m.name)} की दवाई ${list}${gap} है।${today}`;
    });
    this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_TIMES', chosen: `Read the schedule the family entered (${meds.map((m) => m.name).join(', ')})` });
    this.say(lines.join(' '));
  }

  /** "What is my medicine called?": the names the family entered, with what each is for and how it looks. */
  private tellMedicineNames(text: string, purpose: string): void {
    const meds = this.p.medicines.filter((m) => !purpose || m.purpose === purpose);
    if (!meds.length) return this.consultQuestion(text);
    const lines = meds.map((m) => {
      const look = m.description?.trim();
      if (this.kn) return `${PURPOSE_LABEL_KN[m.purpose] ?? ''} ಮಾತ್ರೆಯ ಹೆಸರು ${m.name}${look ? `, ${look}` : ''}.`;
      if (this.en) return `Your ${PURPOSE_LABEL_EN[m.purpose] ?? ''} medicine is ${m.name}${look ? `, the ${look}` : ''}.`;
      return `${PURPOSE_LABEL_HI[m.purpose] ?? ''} की दवाई का नाम ${m.name} है${look ? `, ${look}` : ''}।`;
    });
    this.rec.decision({ heard: text, route: 'habit', intent: 'MEDICINE_NAMES', chosen: `Read the names the family entered (${meds.map((m) => m.name).join(', ')})` });
    this.say(lines.join(' '));
  }

  /** Loneliness, or asking for the family to call: a kind fixed line, and the family is told. */
  private passToFamily(text: string, why: 'call' | 'lonely' | 'note' | 'message'): void {
    const family = this.p.contacts.family.name;
    const who = this.p.elder.addressAs;
    if (why === 'lonely') {
      // Company, not a note: the family is told only about medical doubts, emergencies, or what she asks to pass on.
      this.rec.decision({ heard: text, route: 'habit', intent: 'LONELY', chosen: 'Fixed line; keep her company' });
      return this.say(this.kn
        ? `${this.elderSpoken}, ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ನಿಮ್ಮ ಜೊತೆ ಮಾತಾಡುತ್ತಿದ್ದೇನೆ.`
        : this.en
          ? `${this.elderSpoken}, I am right here with you. Tell me, how has your day been?`
          : `${this.elderSpoken}, मैं यहीं हूँ, आपके साथ हूँ। बताइए, आज का दिन कैसा रहा?`);
    }
    if (why === 'call') this.rec.alert('watch', `${who} would like ${family} to call`, `Saathi heard: "${text}"`);
    else if (why === 'message') this.rec.alert('info', `A message from ${who}`, `${who} asked Saathi to tell you: "${text}"`);
    else this.rec.alert('info', `${who} said something about medicines or food`, `Saathi heard: "${text}". Saathi did not answer it; please follow up.`);
    this.rec.decision({ heard: text, route: 'habit', intent: why === 'call' ? 'ASK_FAMILY_CALL' : why === 'message' ? 'MESSAGE_FOR_FAMILY' : 'NOTE_FOR_FAMILY', chosen: `Fixed line; tell ${family}`, contacted: [family] });
    if (why === 'note' || why === 'message') {
      return this.say(this.kn ? `ಸರಿ ${this.elderSpoken}. ಈ ವಿಷಯವನ್ನು ${family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : this.en ? `Okay ${this.elderSpoken}. I will pass this on to ${family}.` : `ठीक है ${this.elderSpoken}। यह बात मैं ${family} को बता देती हूँ।`);
    }
    if (why === 'call') {
      return this.say(this.kn ? `ಸರಿ ${this.elderSpoken}. ನಿಮಗೆ ಫೋನ್ ಮಾಡಲು ${family} ಅವರಿಗೆ ಹೇಳುತ್ತೇನೆ.` : this.en ? `Okay ${this.elderSpoken}. I will ask ${family} to call you.` : `ठीक है ${this.elderSpoken}। मैं ${family} को बताती हूँ कि आपको फ़ोन करें।`);
    }
    this.say(this.kn
      ? `${this.elderSpoken}, ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ನಿಮ್ಮ ಜೊತೆ ಮಾತಾಡುತ್ತಿದ್ದೇನೆ. ನಿಮ್ಮ ಜೊತೆ ಮಾತಾಡಲು ${family} ಅವರಿಗೂ ಹೇಳುತ್ತೇನೆ.`
      : this.en
        ? `${this.elderSpoken}, I am right here with you. I will also ask ${family} to talk to you.`
        : `${this.elderSpoken}, मैं यहीं हूँ, आपसे बात कर रही हूँ। मैं ${family} को भी बताती हूँ कि आपसे बात करें।`);
  }

  /**
   * Is this greeting, goodbye or thanks for Saathi, though no conversation is open? A bare greeting
   * always is (it opens one). A goodbye or thanks is, for two minutes after Saathi last spoke.
   */
  private smallTalkFor(u: Utterance, afterWake: string | null, lowConfidence: boolean): boolean {
    if (lowConfidence || this.ringing || this.call || this.question || this.care.phase) return false;
    const talk = smallTalk(afterWake ?? u.text);
    if (!talk) return false;
    return talk === 'greet' || this.realNow() - this.lastSpokeAt < 2 * MINUTE;
  }

  /** Fixed, instant replies in her language. A goodbye also closes the conversation. */
  private replySmallTalk(talk: SmallTalk, heard: string): void {
    const e = this.elderSpoken;
    const male = this.p.elder.gender === 'male';
    const night = new Date(this.now()).getHours() >= 20 || new Date(this.now()).getHours() < 4;
    this.rec.decision({ heard, route: 'habit', intent: `SMALL_TALK_${talk.toUpperCase()}`, chosen: talk === 'bye' ? 'Say goodbye and close the conversation' : 'Fixed friendly reply' });
    const lines: Record<SmallTalk, [string, string, string]> = {
      greet: [`नमस्ते ${e}! आज आप ${male ? 'कैसे' : 'कैसी'} हैं?`, `Hello ${e}! How are you today?`, `ನಮಸ್ಕಾರ ${e}! ಇವತ್ತು ಹೇಗಿದ್ದೀರಿ?`],
      how_are_you: [`मैं ठीक हूँ, ${e}। आप बताइए, आप ${male ? 'कैसे' : 'कैसी'} हैं?`, `I am well, ${e}. How are you?`, `ನಾನು ಚೆನ್ನಾಗಿದ್ದೇನೆ, ${e}. ನೀವು ಹೇಗಿದ್ದೀರಿ?`],
      fine: [`यह सुनकर अच्छा लगा, ${e}। कुछ चाहिए तो बोलिए।`, `Good to hear, ${e}. Tell me if you need anything.`, `ಕೇಳಿ ಖುಷಿಯಾಯಿತು, ${e}. ಏನಾದರೂ ಬೇಕಿದ್ದರೆ ಹೇಳಿ.`],
      thanks: [`कोई बात नहीं, ${e}। मैं यहीं हूँ।`, `You are welcome, ${e}. I am right here.`, `ಪರವಾಗಿಲ್ಲ, ${e}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.`],
      bye: night
        ? [`शुभ रात्रि, ${e}। आराम कीजिए, फिर बात करेंगे।`, `Good night, ${e}. Rest well, talk to you soon.`, `ಶುಭ ರಾತ್ರಿ, ${e}. ಮತ್ತೆ ಮಾತನಾಡೋಣ.`]
        : [`ठीक है ${e}, अपना ध्यान रखिए। फिर बात करेंगे।`, `Take care, ${e}. Talk to you soon.`, `ಸರಿ ${e}, ಹುಷಾರಾಗಿರಿ. ಮತ್ತೆ ಮಾತನಾಡೋಣ.`],
    };
    const [hi, en, kn] = lines[talk];
    this.say(this.kn ? kn : this.en ? en : hi);
    if (talk === 'bye') this.followUpUntil = 0;
  }

  /** AI-first agent turn: calls the model with tools and falls back to scripted rules on failure/rejection. */
  /**
   * What code answers with its own words without waiting for the AI: an extra dose, a doubt about a
   * dose, and the facts the family entered (medicine names and times). Health questions go to the AI
   * first when it is on; the rules still answer them when the AI is off, slow, or rejected.
   */
  private rulesAnswerAtOnce(mode: 'dose' | 'question' | 'chat', text: string): boolean {
    if (!this.fastPath || mode !== 'chat') return false;
    // What must never wait for or depend on a model: an extra dose, or doubt about a dose already taken.
    // And the two facts read straight from the family's list (times and names): measured on the live link,
    // the rules give the exact answer in 0.1 s where the AI took 2.3 s and passed the question to the family.
    // Every other question, health questions included, goes to the AI first; code checks what it decided.
    return isExtraDose(text) || unsureAboutDose(text, this.p) || Boolean(medicineTimeAsk(text)) || Boolean(medicineNameAsk(text));
  }

  private runAiTurn(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string): void {
    if (this.rulesAnswerAtOnce(mode, text)) return this.runScriptedFallback(mode, u, text, 'Understood by the rules; answered at once');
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
        partOfDay: this.en ? PART_EN[activeDose.partOfDay] ?? activeDose.partOfDay : activeDose.partOfDay,
        notTaken: activeCall.notTaken,
        boxChecked: activeCall.boxChecked,
        followUp: activeDose.followUp,
        callbacks: activeDose.callbacks,
        followUps: activeDose.followUps,
        stock: activeDose.stock,
      }
      : undefined;

    const today = buildTodayContext(
      this.p,
      {
        doses: this.db.get('dose'),
        tasks: this.db.get('task'),
        episodes: this.db.get('episode'),
        consults: this.db.get('consult'),
      },
      this.now(),
    );

    const remainingSteps = Math.max(0, MAX_AGENT_STEPS - this.turnAiCalls);
    const maxSteps = Math.min(this.agentOpts.maxSteps ?? MAX_AGENT_STEPS, remainingSteps);

    void runAgentLoop(this.llm!, {
      heard: text,
      lowConfidence: false,
      now: this.now(),
      realNow: this.realNow,
      learningDay: this.learningDay,
      p: this.pNow,
      doses: this.db.get('dose'),
      stock: this.db.get('stock'),
      beliefs,
      reminders: this.db.get('reminder'),
      episodes: this.db.get('episode'),
      summaries: this.db.get('summary'),
      call: activeCall,
      question: this.question,
      extra: {
        alertLevel: this.alertLevel,
        learningDay: this.learningDay,
        turns: this.db.get('transcript').slice(0, -1),
        today,
        doses: this.db.get('dose'),
        tasks: this.db.get('task'),
        episodes: this.db.get('episode'),
        consults: this.db.get('consult'),
        summaries: this.db.get('summary'),
        now: this.now(),
        call: callExtra,
        question: this.question ? { key: this.question.key, text: this.question.text } : undefined,
      },
    }, {
      ...this.agentOpts,
      maxSteps,
      onModelCall: () => { this.turnAiCalls++; },
    }).catch((): AgentLoopOutcome => ({
      outcome: 'fallback',
      reason: 'error',
      detail: 'AI loop threw an error',
      checks: [],
    })).then((outcome) => this.afterHer(() => {
      // Something else happened while we waited (a new reply, an emergency): drop the answer.
      if (this.turn !== turn || this.alertLevel === 'emergency') {
        if (this.turn === turn) this.thinking = false;
        return;
      }
      this.thinking = false;
      this.turnOpen = false;
      this.turn++;
      this.handleAiOutcome(mode, u, text, outcome);
      this.emit();
    }));
  }

  private handleAiOutcome(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string, outcome: AgentLoopOutcome): void {
    if (outcome.outcome !== 'fallback') this.aiFails = 0;
    if (outcome.outcome === 'ok') this.rec.aiTrace({ draft: outcome.reply, tools: outcome.toolsUsed });
    else if (outcome.outcome === 'emergency') this.rec.aiTrace({ tools: outcome.toolsUsed });
    else if (outcome.outcome === 'guardrail_blocked_reply') this.rec.aiTrace({ draft: outcome.reply });
    else if (outcome.outcome === 'fallback') this.rec.aiTrace({ error: outcome.detail });
    else if (outcome.outcome === 'key_not_set') this.rec.aiTrace({ error: 'No AI key set' });
    switch (outcome.outcome) {
      case 'key_not_set':
        this.aiStatus = 'key_not_set';
        this.turnAiFailed = true;
        this.runScriptedFallback(mode, u, text, 'AI key not set');
        return;
      case 'fallback':
        this.turnAiFailed = true;
        this.rec.decision({
          heard: text,
          route: 'deliberate',
          intent: 'AI_FALLBACK',
          guardrails: outcome.checks,
          options: ['Use AI agent', 'Fall back to scripted rules'],
          chosen: `${outcome.detail}; fell back to scripted habit route`,
        });
        this.lineBroke = outcome.reason === 'timeout' || outcome.reason === 'error';
        this.aiFails = this.lineBroke ? this.aiFails + 1 : 0;
        try {
          this.runScriptedFallback(mode, u, text, outcome.detail);
        } finally {
          this.lineBroke = false;
        }
        return;
      case 'guardrail_blocked_reply':
        this.turnAiFailed = true;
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
        else this.afterBlockedReply(text, outcome.checks);
        return;
      case 'emergency':
        this.pauseCall();
        this.question = null;
        this.care.emergency([outcome.symptom || 'a serious problem'], text, 'deliberate');
        return;
      case 'legacy': {
        // The same minimums as the tool route: an extra dose alerts the family, health questions go to them.
        const action = outcome.response.action;
        if (action !== 'emergency' && outcome.response.risk !== 'emergency') {
          if (mode !== 'dose' && matchIntent(text).intent === 'UNSURE' && this.dueDoses(text).length && this.doseStatement(text)) return;
          if (isExtraDose(text) && action !== 'alert_family' && action !== 'ask_family') return this.extraDose(text);
          if (isMedicalQuestion(text) && !isExtraDose(text) && action !== 'ask_family') {
            if (mode === 'question') this.question = null;
            return this.consultQuestion(text);
          }
        }
        this.actScreened(text, outcome.response);
        return;
      }
      case 'ok':
        // The AI may chat, but a clear dose answer must never be left unrecorded: otherwise
        // the call stays open and she is asked the same question again.
        if (mode === 'dose' && this.call && (this.isClearDoseAnswer(text) || matchIntent(text).intent === 'UNSURE')
          && !outcome.staged.some((a) => ['call_transition', 'dose_statement', 'comfort', 'ask_family', 'stock_count'].includes(a.type))) {
          this.rec.decision({
            heard: text, route: 'habit', intent: 'AI_DID_NOT_RECORD', guardrails: outcome.checks,
            options: ['Speak AI reply', 'Record the answer by rules'], chosen: 'Recorded her answer by rules',
          });
          // The rules decide what happens; the AI still words it.
          this.reply(u, text, { skipTranscript: true, allowDeliberate: false });
          return;
        }
        if (this.enforceMinimums(mode, text, outcome)) return;
        this.screenAiResult(mode, u, text, outcome);
        return;
    }
  }

  /**
   * The AI decides, but some outcomes are not optional. Whatever it chose, code makes sure that:
   * an extra dose alerts the family; a health or medicine question reaches the family; and when she
   * cannot remember whether she took a dose, it is recorded, the family is asked, and she hears not
   * to take another one.
   */
  /** Returns true when code took over the turn (the AI's own reply is then not spoken). */
  private enforceMinimums(mode: 'dose' | 'question' | 'chat', text: string, res: Extract<AgentLoopOutcome, { outcome: 'ok' }>): boolean {
    const did = (...types: string[]) => res.staged.some((a) => types.includes(a.type));
    const family = this.p.contacts.family.name;
    const net = (intent: string, chosen: string) => this.rec.decision({ heard: text, route: 'habit', intent, chosen, contacted: [family], guardrails: res.checks });
    if (res.aiRisk === 'emergency') return false;
    // An extra dose: if the AI did not tell the family, the fixed words and alert are used instead.
    if (isExtraDose(text) && !did('alert_family', 'ask_family')) {
      net('SAFETY_NET_EXTRA_DOSE', 'The AI did not tell the family about an extra dose; fixed words and alert used');
      this.extraDose(text);
      return true;
    }
    // A health or medicine question the AI tried to answer itself: its words are dropped, the family is asked.
    if (isMedicalQuestion(text) && !isExtraDose(text) && !did('ask_family', 'dose_statement', 'call_transition')) {
      net('SAFETY_NET_ASK_FAMILY', 'The AI did not pass a health question to the family; its reply was dropped');
      if (mode === 'question') this.question = null;
      this.consultQuestion(text);
      return true;
    }
    // Not sure whether she took it, and the AI did not record that: the dose rules take over
    // (recorded, the family asked, and she hears not to take another one).
    if (mode !== 'dose' && matchIntent(text).intent === 'UNSURE' && !did('dose_statement', 'call_transition') && this.dueDoses(text).length) {
      net('SAFETY_NET_UNSURE', 'She is unsure whether she took it: recorded by the dose rules, family asked');
      if (this.doseStatement(text)) return true;
    }
    if (matchIntent(text).intent === 'UNSURE' && res.reply && !saysHoldDose(res.reply)) {
      res.reply = `${res.reply} ${holdDoseLine(this.lang)}`;
    }
    return false;
  }

  /** The doses she most likely means: due by now today, the latest first (all at that same time). */
  private dueDoses(text: string): Dose[] {
    const now = this.now();
    const purpose = extractPurpose(normalize(text));
    const today = this.db.get('dose').filter((d) => d.date === dateKey(now) && d.scheduled <= now + 30 * MINUTE)
      .filter((d) => !purpose || this.p.medicines.find((m) => m.id === d.medicineId)?.purpose === purpose)
      .sort((a, b) => b.scheduled - a.scheduled);
    return today.filter((d) => d.scheduled === today[0]?.scheduled);
  }

  private screenAiResult(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string, res: Extract<AgentLoopOutcome, { outcome: 'ok' }>): void {
    // The model rating its own turn an emergency raises it to the fixed emergency script.
    if (res.aiRisk === 'emergency') {
      this.pauseCall();
      this.question = null;
      return this.care.emergency(['a serious problem'], text, 'deliberate');
    }
    const scripted = res.spokenPrompts.join(' ');
    const commit = () => {
      this.aiLine = res.reply ? { reply: res.reply, aiRisk: res.aiRisk, scripted } : null;
      this.commitAiResult(mode, u, text, res);
    };
    if (!res.reply) return commit();
    this.screen(res.reply, { heard: text, aiRisk: res.aiRisk, scripted }, (verdict) => {
      if (!verdict) return commit();
      res.checks = [...res.checks, this.policeCheck(verdict)];
      if (verdict.verdict === 'approve') return commit();
      // Her words are still acted on by the rules; only the model's wording is dropped.
      this.commitAiResult(mode, u, text, { ...res, reply: '' }, { draft: res.reply, verdict });
    }, () => this.keepFamilyActions(text, res.staged), this.factsForPolice(res.staged));
  }

  /**
   * What the second AI may take as true about this turn: what the code is about to do for the family,
   * and the medicine times the family entered. Without these it calls "I will ask Rahul" and
   * "your morning tablet is at 8" made up, and a correct reply is held back.
   */
  private factsForPolice(staged: Extract<AgentLoopOutcome, { outcome: 'ok' }>['staged']): string[] {
    const family = this.p.contacts.family.name;
    const facts: string[] = [];
    if (staged.some((a) => a.type === 'ask_family')) facts.push(`Her question is being passed to ${family} now; ${family} will answer her`);
    if (staged.some((a) => a.type === 'alert_family' || (a.type === 'dose_statement' && a.kind === 'unsure'))) facts.push(`${family} is being told about this now`);
    for (const m of this.p.medicines) {
      if (facts.length >= 5) break;
      facts.push(`${m.name.slice(0, 50)} is scheduled for ${m.schedule.map((s) => s.time).join(' and ')} daily; this does not say today's dose was taken`.slice(0, 140));
    }
    return facts;
  }

  /** Something newer arrived during the safety check: what was meant for the family still reaches them. */
  private keepFamilyActions(heard: string, staged: Extract<AgentLoopOutcome, { outcome: 'ok' }>['staged']): void {
    for (const a of staged) {
      if (a.type === 'alert_family') this.rec.alert(a.severity, a.title, a.message);
      else if (a.type === 'ask_family') this.consultQuestion(heard, 'blocked', a.reason, false);
      else if (a.type === 'comfort') this.rec.alert('info', `${this.p.elder.name} reports ${a.symptom}`, `She said: "${heard}".`);
    }
  }

  /** The single-action route: only replies spoken in the model's own words need the check. */
  private actScreened(heard: string, raw: LlmResponse): void {
    const r = typeof raw.reply === 'string' ? { ...raw, reply: stripJunk(raw.reply) } : raw;
    // Safe but in the wrong language: ask again in hers. (Unsafe ones go on to be blocked and reported.)
    if (r.reply && wrongScript(r.reply, this.lang) && vetReply(r, this.p).allowed && !['emergency', 'comfort', 'answer_pill', 'ask_family'].includes(r.action ?? '')) {
      return this.fallback(heard, 'The AI replied in the wrong language');
    }
    if (r.risk === 'emergency') return this.act(heard, { ...r, action: 'emergency' });
    const modelWords = !['emergency', 'comfort', 'answer_pill', 'ask_family'].includes(r.action ?? '');
    const draft = r.reply?.trim();
    if (draft) this.rec.aiTrace({ draft });
    if (!modelWords || !draft || !vetReply(r, this.p).allowed) return this.act(heard, r);
    const speak = () => {
      this.aiLine = { reply: draft, aiRisk: r.risk };
      this.act(heard, r);
    };
    const alertIfAsked = () => {
      if (r.action === 'alert_family') this.rec.alert('urgent', `${this.p.elder.name} may need you`, `${this.p.elder.addressAs} said: "${heard}"`);
    };
    this.screen(draft, { heard, aiRisk: r.risk }, (verdict) => {
      if (!verdict || verdict.verdict === 'approve') return speak();
      this.rec.decision({
        heard, route: 'deliberate', intent: `LLM_${(r.action ?? 'none').toUpperCase()}`, guardrails: [this.policeCheck(verdict)],
        options: ['Speak and act', 'Use the safe line'], chosen: `Scripted fallback (police_${verdict.verdict}): ${this.heldLine()}`,
        contacted: [this.p.contacts.family.name],
      });
      alertIfAsked();
      const params = r.params ?? {};
      if (r.action === 'log_routine' && (ANCHORS as string[]).includes(params.anchor) && /^([01]\d|2[0-3]):[0-5]\d$/.test(params.time ?? '')) {
        this.logRoutine(params.anchor as Anchor, params.time, heard);
      }
      this.afterHeld(heard, draft, verdict, false);
    }, alertIfAsked);
  }

  private get fastPath(): boolean { return this.agentOpts.fastClearAnswers === true; }

  /** A reply the dose rules understand on their own: yes, no, later, forgot, or a stock count. */
  private isClearDoseAnswer(text: string): boolean {
    if (this.call?.state === 'STOCK_ASK') return parseNumber(text) !== null;
    // A longer sentence may be about something else: leave that to the AI's understanding.
    if (normalize(text).split(' ').length > 5) return false;
    // A doubt, a second tablet or a question is never a plain yes or no, however short it is.
    if (isExtraDose(text) || mentionsExtraDose(text) || isMedicalQuestion(text) || unsureAboutDose(text, this.p) || DOUBT_OR_QUESTION.test(normalize(text))) return false;
    return parseYesNo(text) !== null
      || ['TAKEN', 'NOT_TAKEN', 'TAKING_NOW', 'OK', 'LATER', 'FORGOT', 'UNSURE', 'STOCK_OUT'].includes(matchIntent(text).intent);
  }

  private runScriptedFallback(mode: 'dose' | 'question' | 'chat', u: Utterance, text: string, why: string): void {
    if (isExtraDose(text)) return this.extraDose(text);
    // She cannot remember whether she took it, and the AI failed: the same minimum as when it works.
    // The dose rules record it and ask the family; either way she hears not to take another one.
    if (mode !== 'dose' && matchIntent(text).intent === 'UNSURE') {
      if (this.dueDoses(text).length && this.doseStatement(text)) return;
      this.question = null;
      this.consultQuestion(text);
      this.say(holdDoseLine(this.lang));
      return;
    }
    if (isMedicalQuestion(text)) {
      this.question = null;
      return this.consultQuestion(text);
    }
    if (mode === 'dose' && this.call) {
      this.reply(u, text, { allowDeliberate: false, skipTranscript: true, skipAi: true });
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
    held?: { draft: string; verdict: PoliceOutcome },
  ): void {
    let spokeAlready = false;
    const linesBefore = this.rec.turn.said.length;
    let askedFollowUpQuestion = false;
    let recordedObservation = false;
    const contacted: string[] = [];

    for (const action of res.staged) {
      switch (action.type) {
        case 'call_transition': {
          const activeDose = this.call?.doses[this.call.index];
          if (activeDose) {
            this.lastHeard = this.heardFor === activeDose.doseId && this.lastHeard ? `${this.lastHeard} · ${u.text}` : u.text;
            this.heardFor = activeDose.doseId;
            this.rec.turn.medicineId = activeDose.medicineId;
            const used = findUsedName(text);
            const med = this.p.medicines.find((m) => m.id === activeDose.medicineId);
            if (used && med && used !== normalize(med.description)) this.noteName(med.id, used, false, u.text);
          }
          this.setCall(action.nextCall);
          for (const e of action.effects) {
            if (e.type !== 'say' && e.type !== 'end' && e.type !== 'deliberate') {
              this.apply(e);
              recordedObservation = true;
            }
            if (e.type === 'alert' || e.type === 'consult') contacted.push(this.p.contacts.family.name);
          }
          if (!spokeAlready) {
            if (res.reply) {
              this.say(res.reply);
              if (this.call && !FINAL_STATES.includes(this.call.state)) {
                this.call.lastLine = res.reply;
                this.setCall(this.call);
              }
              spokeAlready = true;
            } else if (action.spoken.length) {
              const combined = action.spoken.join(' ');
              this.say(combined);
              if (this.call && !FINAL_STATES.includes(this.call.state)) {
                this.call.lastLine = combined;
                this.setCall(this.call);
              }
              spokeAlready = true;
            }
          }
          if (action.effects.some((e) => e.type === 'end')) this.apply({ type: 'end' });
          break;
        }
        case 'dose_statement':
          this.commitDoseStatement(action.doseId, action.kind, text, !spokeAlready && !res.reply);
          if (!spokeAlready && res.reply) {
            this.say(res.reply);
          }
          spokeAlready = true;
          recordedObservation = true;
          break;
        case 'stock_count':
          this.setStock(action.medicineId, action.count);
          recordedObservation = true;
          break;
        case 'routine':
          this.logRoutine(action.anchor, action.time, text);
          recordedObservation = true;
          break;
        case 'med_name':
          this.noteName(action.medicineId, action.name, action.explicit, text);
          recordedObservation = true;
          break;
        case 'fact':
          this.rememberFact(action.topic, action.fact, text);
          recordedObservation = true;
          break;
        case 'belief_check': {
          const opened = this.commitBeliefCheck(action.key, action.confirmed, text, !spokeAlready && !res.reply);
          if (opened) askedFollowUpQuestion = true;
          if (!spokeAlready && res.reply) this.say(res.reply);
          spokeAlready = true;
          break;
        }
        case 'reminder_shift':
          this.commitReminderShift(action.medicineId, action.slot, action.toTime, action.reason, text);
          break;
        case 'comfort':
          this.pauseCall();
          this.care.comfort(action.symptom, text, 'deliberate', { skipAi: true, spokenOverride: res.reply || undefined });
          spokeAlready = true;
          recordedObservation = true;
          break;
        case 'health_change':
          this.proposeHealthChange({ ...action.proposal, source: 'elder' });
          contacted.push(this.p.contacts.family.name);
          recordedObservation = true;
          break;
        case 'bp_reading':
          this.rec.episode('note', `BP reading ${action.reading}`, { salience: 0.8, data: { key: 'reading.bp', value: action.reading, said: text } });
          recordedObservation = true;
          break;
        case 'observation':
          this.rec.episode('note', action.summary, {
            salience: action.salience,
            data: { key: `observation.${action.kind}`, value: action.summary, said: text },
          });
          recordedObservation = true;
          break;
        case 'checkin': {
          const now = this.now();
          this.rec.task({ kind: 'checkback', due: now + action.minutes * MINUTE, symptom: action.topic, promisedMin: action.minutes, promisedAt: now, said: text });
          this.rec.episode('note', `Scheduled check-in in ${action.minutes} min: ${action.topic}`, {
            salience: 0.5,
            data: { key: 'promise.checkin', value: String(action.minutes), minutes: action.minutes, said: text },
          });
          recordedObservation = true;
          break;
        }
        case 'ask_family':
          this.consultQuestion(text, 'blocked', action.reason, !spokeAlready && !res.reply);
          if (!spokeAlready && res.reply) this.say(res.reply);
          contacted.push(this.p.contacts.family.name);
          spokeAlready = true;
          recordedObservation = true;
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
      else if (mode === 'question' && !held) this.say(this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : this.en ? 'Okay, thank you.' : 'ठीक है, धन्यवाद।');
    }
    if (held) {
      this.afterHeld(text, held.draft, held.verdict, this.rec.turn.said.length > linesBefore);
      contacted.push(this.p.contacts.family.name);
    }
    if (!recordedObservation && mode !== 'dose') {
      this.rec.episode('note', `${this.p.elder.addressAs} said: "${text}"`, {
        salience: 0.4,
        data: { key: 'chat_observation', said: text },
      });
    }

    const intent = res.toolsUsed.length ? `AI_${res.toolsUsed.join('_').toUpperCase().slice(0, 40)}` : 'AI_REPLY';
    const chosenLine = spokeAlready && res.spokenPrompts.length ? res.spokenPrompts.join(' ') : (res.reply || res.spokenPrompts.join(' '));
    this.rec.decision({
      heard: text,
      route: 'deliberate',
      intent,
      guardrails: res.checks,
      options: ['Use AI agent', 'Fall back to scripted rules'],
      chosen: chosenLine || `Used tools: ${res.toolsUsed.join(', ')}`,
      contacted: [...new Set(contacted)],
    });
  }

  private commitDoseStatement(doseId: string, kind: 'not_taken' | 'forgot' | 'unsure', heard: string, speak = true): void {
    const d = this.db.get('dose').find((x) => x.id === doseId);
    if (!d) return;
    const med = this.p.medicines.find((m) => m.id === d.medicineId);
    if (!med) return;
    const now = this.now();
    if (kind === 'forgot') this.rec.episode('forgot', `Said she forgot: "${heard}"`, { data: { medicineId: d.medicineId, doseId: d.id, said: heard } });
    if (d.status === 'taken') {
      this.consultDose(d.id, 'record_conflict', heard);
      if (!speak) return;
      if (d.confirmedAt) {
        this.say(
          this.kn
            ? `ನನ್ನ ದಾಖಲೆಯಲ್ಲಿ ${this.spokenDose(d.medicineId)} ${clockText(d.confirmedAt)} ಕ್ಕೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ.`
            : this.en
              ? `My record shows you took ${this.spokenDose(d.medicineId)} at ${clockText(d.confirmedAt)}.`
              : `मेरे रिकॉर्ड में ${this.spokenDose(d.medicineId)} ${clockText(d.confirmedAt)} पर ले ली गई थी।`,
        );
      }
      this.say(holdDoseLine(this.lang));
      this.say(
        this.kn
          ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will ask ${this.p.contacts.family.name} and let you know.`
            : `मैं ${this.p.contacts.family.name} से पूछ कर आपको बताती हूँ।`,
      );
      return;
    }
    if (kind === 'unsure' || d.status === 'unsure') {
      if (d.status === 'pending') this.logDose(d.id, 'unsure', 'She was not sure, said outside a call');
      this.consultDose(d.id, 'unsure', heard);
      if (!speak) return;
      this.say(holdDoseLine(this.lang));
      this.say(
        this.kn
          ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will ask ${this.p.contacts.family.name} and let you know.`
            : `मैं ${this.p.contacts.family.name} से पूछ कर आपको बताती हूँ।`,
      );
      return;
    }
    if (canRemindNow(med, d, now).ok) {
      this.rec.finishTasks((t) => !t.done && t.doseId === d.id && (t.kind === 'callback' || t.kind === 'follow_up' || t.kind === 'ring_again'));
      this.db.update('dose', (all) => all.map((x) => (x.id === d.id ? { ...x, rung: true, followUps: (x.followUps ?? 0) + 1 } : x)));
      this.rec.task({ kind: 'follow_up', due: now + FOLLOW_UP_MIN * MINUTE, doseId: d.id, promisedMin: FOLLOW_UP_MIN, promisedAt: now, said: heard });
      this.rec.episode('note', `Will take ${med.name} now (check in ${FOLLOW_UP_MIN} min)`, {
        salience: 0.5,
        data: { key: 'promise.follow_up', value: String(FOLLOW_UP_MIN), minutes: FOLLOW_UP_MIN, doseId: d.id, medicineId: d.medicineId, said: heard },
      });
      if (!speak) return;
      this.say(
        this.kn
          ? `ಪರವಾಗಿಲ್ಲ, ${this.elderSpoken}. ${this.spokenDose(d.medicineId)} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.`
          : this.en
            ? `No problem, ${this.elderSpoken}. Please take ${this.spokenDose(d.medicineId)} now.`
            : `कोई बात नहीं, ${this.elderSpoken}। ${this.spokenDose(d.medicineId)} अभी ले लीजिए।`,
      );
      this.say(
        this.kn
          ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will check back in ${FOLLOW_UP_MIN} minutes.`
            : `मैं ${FOLLOW_UP_MIN} मिनट बाद पूछूंगी।`,
      );
    } else {
      if (d.status === 'pending') this.logDose(d.id, 'missed', 'Not taken in time; family asked');
      this.consultDose(d.id, 'late', heard);
      if (!speak) return;
      this.say(this.kn ? 'ಈಗ ನಿಲ್ಲಿ.' : this.en ? 'Please wait for now.' : 'अभी थोड़ा रुकिए।');
      this.say(
        this.kn
          ? `ನಾನು ${this.p.contacts.family.name} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.`
          : this.en
            ? `I will ask ${this.p.contacts.family.name} and let you know.`
            : `मैं ${this.p.contacts.family.name} से पूछ कर आपको बताती हूँ।`,
      );
    }
  }

  private commitBeliefCheck(key: string, confirmed: boolean, text: string, speak = true): boolean {
    const now = this.now();
    this.db.update('belief', (all) => all.map((b) => {
      if (b.key !== key) return b;
      if (!confirmed) return { ...b, checks: 0, next_check: now + DAY, confidence: Math.max(0.1, b.confidence - 0.3) };
      const checks = (b.checks ?? 0) + 1;
      return { ...b, checks, confidence: Math.min(1, b.confidence + 0.1), next_check: now + recheckDays(checks) * DAY };
    }));
    const open = !confirmed ? questionBank(this.p.medicines, this.lang).find((q) => q.key === key) : undefined;
    if (open) {
      this.question = { ...open };
      if (speak) this.say(open.text);
      return true;
    }
    if (speak) {
      this.say(
        confirmed
          ? (this.kn ? 'ಸರಿ, ಧನ್ಯವಾದಗಳು.' : this.en ? 'Okay, thank you.' : 'ठीक है, धन्यवाद।')
          : (this.kn ? `ಪರವಾಗಿಲ್ಲ, ${this.elderSpoken}.` : this.en ? `No problem, ${this.elderSpoken}.` : `कोई बात नहीं, ${this.elderSpoken}।`),
      );
    }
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
    if (!this.llm || this.aiStatus === 'key_not_set' || this.turnAiFailed || this.turnAiCalls >= MAX_AGENT_STEPS) {
      return this.fallback(text, this.llm ? 'AI key not set or turn budget used' : 'No AI route');
    }
    const turn = this.turn;
    this.thinking = true;
    this.turnAiCalls++;
    const request = this.buildAgentReq(text, { turns: this.db.get('transcript').slice(0, -1) });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checkTimer: ReturnType<typeof setTimeout> | undefined;
    timer = setTimeout(() => {
      controller.abort();
    }, AGENT_TIMEOUT_MS);
    const run = Promise.race([
      this.llm(request, { signal: controller.signal }).catch((): LlmResponse => ({ status: 'error' })),
      new Promise<LlmResponse>((resolve) => {
        checkTimer = setTimeout(() => resolve({ status: 'error' }), AGENT_TIMEOUT_MS + 5);
        controller.signal.addEventListener('abort', () => { clearTimeout(checkTimer); resolve({ status: 'error' }); }, { once: true });
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
      if (checkTimer !== undefined) clearTimeout(checkTimer);
    });
    void run.then((response) => this.afterHer(() => {
      // Something else happened while we waited (a new reply, an emergency): drop the answer.
      if (this.turn !== turn || this.alertLevel === 'emergency') {
        if (this.turn === turn) this.thinking = false;
        return;
      }
      this.thinking = false;
      this.turnOpen = false;
      this.turn++;
      if (!response || typeof response !== 'object') {
        this.fallback(text, 'The AI route returned invalid output');
      } else {
        if (response.status === 'key_not_set') this.aiStatus = 'key_not_set';
        if (response.status === 'ok' && response.reply) this.actScreened(text, response);
        else this.fallback(text, response.status === 'key_not_set' ? 'AI key not set' : 'The AI route failed');
      }
      this.emit();
    }));
  }

  private fallback(text: string, why: string): void {
    this.rec.decision({ heard: text, route: 'deliberate', intent: 'UNKNOWN', chosen: `${why}: use the safe scripted reply` });
    this.say(this.fallbackLine());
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
      return this.afterBlockedReply(heard, checks);
    }
    const med = p.medicines.find((m) => m.purpose === params.purpose);
    switch (r.action) {
      case 'emergency':
        this.pauseCall();
        this.question = null;
        return this.care.emergency([params.symptom || 'a serious problem'], heard, 'deliberate');
      case 'comfort':
        this.pauseCall();
        return this.care.comfort(params.symptom ?? '', heard, 'deliberate', { skipAi: true });
      case 'answer_pill':
        // The description always comes from our records, never from the model.
        return this.say(
          med
            ? describePill(med, this.db.get('belief').find((b) => b.key === `name.${med.id}`)?.value, this.lang)
            : this.fallbackLine(),
        );
      case 'log_routine': {
        const reply = r.reply?.trim();
        if (!reply) return this.fallback(heard, 'AI returned an empty reply');
        this.say(reply);
        const valid = (ANCHORS as string[]).includes(params.anchor) && /^([01]\d|2[0-3]):[0-5]\d$/.test(params.time ?? '');
        if (valid) this.logRoutine(params.anchor as Anchor, params.time, heard);
        return;
      }
      case 'alert_family': {
        const reply = r.reply?.trim();
        this.rec.alert('urgent', `${p.elder.name} may need you`, `${p.elder.addressAs} said: "${heard}"`);
        return reply ? this.say(reply) : this.fallback(heard, 'AI returned an empty reply');
      }
      default: {
        const reply = r.reply?.trim();
        return reply ? this.say(reply) : this.fallback(heard, 'AI returned an empty reply');
      }
    }
  }
}
