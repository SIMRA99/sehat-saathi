import { hasFamilyMentioned } from './agent';
import { assessOk, assessRecovery, detectDistress, type Distress } from './distress';
import { buildEmergencyReport } from './emergencyReport';
import { callingFamily, CHECKBACK_MIN, familyScript, guardianScript, REASSURANCE_RUNG, REASSURANCE_SENT, REASSURE_MS, safeNow, sendingDetails, symptomLabel, WATCH_ACK_MIN } from './escalation';
import { checkSuggestion, guard } from './guardrails';
import { normalize, parseNumber, toDevanagari } from './normalize';
import { newId, type Records } from './records';
import { MINUTE } from './time';
import type { CallCard, ProtectedItem, Route } from '../store/types';
import type { SayOptions } from '../voice/speaker';

type Phase = 'confirm_ok' | 'sugar' | 'checkback';
const SUGAR_TIMEOUT_MS = 60_000;
/** A second complaint within this time is "repeated" and goes straight to Watch. */
const REPEAT_WINDOW_MIN = 6 * 60;
export interface PhrasePrompt {
  action: string;
  facts: Record<string, unknown>;
  fallback: string;
  require?: (text: string) => boolean;
  opts?: SayOptions;
  timeoutMs?: number;
  intent?: string;
}
export interface CareHost {
  p: ProtectedItem;
  rec: Records;
  say(text: string, opts?: SayOptions): void;
  sayAi?(spec: PhrasePrompt): void;
  setDistressContext(): void;
  /** Ring the family for real. False when no calling service is set up. */
  ringFamily?(): boolean;
}

const CHECKBACK_HI: Record<string, string> = {
  dizzy: 'पहले आपको चक्कर आ रहे थे, अब कैसा लग रहा है?',
  anxiety: 'पहले आपको घबराहट हो रही थी, अब कैसा लग रहा है?',
  acidity: 'पहले आपको एसिडिटी हो रही थी, अब कैसा लग रहा है?',
  sleep: 'पहले आपको नींद नहीं आ रही थी, अब कैसा लग रहा है?',
  weakness: 'पहले आपको कमज़ोरी लग रही थी, अब कैसा लग रहा है?',
};
const CHECKBACK_EN: Record<string, string> = {
  dizzy: 'earlier you were feeling dizzy — how are you feeling now?',
  anxiety: 'earlier you were feeling anxious — how are you feeling now?',
  acidity: 'earlier you had acidity — how are you feeling now?',
  sleep: 'earlier you were having trouble sleeping — how are you feeling now?',
  weakness: 'earlier you were feeling weak — how are you feeling now?',
};
const CHECKBACK_KN: Record<string, string> = {
  dizzy: 'ಮೊದಲು ನಿಮಗೆ ತಲೆ ಸುತ್ತುತ್ತಿತ್ತು',
  anxiety: 'ಮೊದಲು ನಿಮಗೆ ಗಾಬರಿಯಾಗುತ್ತಿತ್ತು',
  acidity: 'ಮೊದಲು ನಿಮಗೆ ಹೊಟ್ಟೆ ಉರಿ ಇತ್ತು',
  sleep: 'ಮೊದಲು ನಿಮಗೆ ನಿದ್ದೆ ಬರುತ್ತಿರಲಿಲ್ಲ',
  weakness: 'ಮೊದಲು ನಿಮಗೆ ಸುಸ್ತಾಗುತ್ತಿತ್ತು',
};

/** Feeling unwell: Comfort, Watch and Emergency. */
export class Care {
  phase: Phase | null = null;
  private symptom = '';
  private severity: Distress['severity'] = 'mild';
  private retries = 0;
  private lastLine = '';
  private lastReassured = 0;

  constructor(private host: CareHost, private realNow: () => number) {}

  private get rec() { return this.host.rec; }
  private get elder() { return this.host.p.elder.addressAs; }
  private get elderSpoken() { return this.kn || this.en ? this.elder : toDevanagari(this.elder); }
  private get family() { return this.host.p.contacts.family.name; }
  private get lang() { return this.host.p.elder.language; }
  private get kn() { return this.lang === 'kn-IN'; }
  private get en() { return this.lang === 'en-IN'; }
  get level() { return this.rec.db.get('state').alertLevel; }
  private setLevel(level: 'calm' | 'watch' | 'emergency'): void { this.rec.db.update('state', (s) => { s.alertLevel = level; }); }

  get timeoutMs(): number | null { return this.phase ? (this.phase === 'sugar' ? SUGAR_TIMEOUT_MS : 8000) : null; }

  private speak(spec: PhrasePrompt): void {
    if (this.level === 'emergency' || !this.host.sayAi) {
      this.host.say(spec.fallback, spec.opts);
      return;
    }
    this.host.sayAi(spec);
  }

  private ask(phase: Phase, spec: PhrasePrompt): void {
    this.phase = phase;
    this.retries = 0;
    this.lastLine = spec.fallback;
    this.speak(spec);
  }

  /** Something that sounds like distress was heard. */
  start(d: Distress, heard: string, lowConfidence: boolean): void {
    this.host.setDistressContext();
    this.symptom = d.symptom;
    this.severity = d.severity;
    this.rec.episode('distress', `Reported ${symptomLabel(d.symptom)}: "${heard}"`, {
      confidence: lowConfidence ? 0.5 : 0.9,
      data: { value: d.symptom, said: heard },
    });
    if (this.level === 'emergency') return this.reassure(true);
    // On Watch the threshold is lower: a half-heard complaint is acted on without asking first.
    if (lowConfidence && this.level !== 'watch') {
      this.rec.decision({ heard, route: 'reflex', intent: `DISTRESS_${d.severity.toUpperCase()}_UNSURE`, chosen: 'Ask "are you all right?"', options: ['Ask first', 'Escalate now', 'Ignore'] });
      const fallback = this.kn ? `${this.elderSpoken}, ನೀವು ಚೆನ್ನಾಗಿದ್ದೀರಾ?` : this.en ? `${this.elderSpoken}, are you all right?` : `${this.elderSpoken}, क्या आप ठीक हैं?`;
      return this.ask('confirm_ok', {
        action: 'care_confirm_ok',
        facts: { elderName: this.elder, symptom: d.symptom },
        fallback,
        require: (r) => /[?？]/.test(r),
        intent: 'CARE_CONFIRM_OK',
      });
    }
    this.escalate(heard);
  }

  private escalate(heard: string): void {
    if (this.severity === 'severe') return this.emergency([this.symptom], heard);
    if (this.symptom === 'low sugar') return this.lowSugar(heard);
    const from = this.rec.now() - REPEAT_WINDOW_MIN * MINUTE;
    const recent = this.rec.db.get('episode').filter((e) => e.type === 'distress' && e.ts >= from).length;
    if (recent < 2) return this.comfort(this.symptom, heard);
    this.rec.finishTasks((t) => t.kind === 'checkback');
    this.rec.task({ kind: 'checkback', due: this.rec.now() + CHECKBACK_MIN * MINUTE, symptom: this.symptom });
    this.watch(this.symptom, heard, `This is complaint number ${recent} in the last ${REPEAT_WINDOW_MIN / 60} hours.`);
  }

  /** Low sugar she reports herself: say what to do at once (no AI wait), tell the family, check back. */
  private lowSugar(heard: string): void {
    const { p } = this.host;
    const step = p.comfortPlan.find((e) => e.lowSugarStep)?.lowSugarStep;
    const result = step ? guard('suggestion', checkSuggestion(step, p.comfortPlan, p.elder, true)) : null;
    const allowed = result?.allowed ? step : undefined;
    this.phase = null;
    this.rec.decision({
      heard, route: 'reflex', intent: 'LOW_SUGAR', guardrails: result?.checks ?? [], contacted: [this.family],
      chosen: allowed ? `Suggest: ${allowed}` : 'No approved step: keep her seated and alert the family',
    });
    if (allowed) this.rec.episode('comfort_step', allowed);
    this.rec.finishTasks((t) => t.kind === 'checkback');
    this.rec.task({ kind: 'checkback', due: this.rec.now() + CHECKBACK_MIN * MINUTE, symptom: 'low sugar' });
    this.watch('low sugar', heard, 'Possible low sugar.', false);
    const notify = this.kn ? `ನಾನು ${this.family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am letting ${this.family} know.` : `मैं ${this.family} को खबर कर रही हूँ।`;
    this.host.say([safeNow('low sugar', this.lang), allowed, notify].filter(Boolean).join(' '), { priority: true });
  }

  /** Mild: only comfort-plan steps, each checked, then a check-back. */
  comfort(symptom: string, heard: string, route: Route = 'reflex', opts: { skipAi?: boolean; spokenOverride?: string } = {}): void {
    this.host.setDistressContext();
    this.symptom = symptom;
    this.severity = 'mild';
    if (route === 'deliberate') {
      this.rec.episode('distress', `Reported ${symptomLabel(symptom)}: "${heard}"`, {
        confidence: 0.9,
        data: { value: symptom, said: heard },
      });
    }
    const { p } = this.host;
    const entry = p.comfortPlan.find((e) => e.symptom === symptom);
    const checked = (entry?.steps ?? []).map((step) => ({ step, ...guard('suggestion', checkSuggestion(step, p.comfortPlan, p.elder)) }));
    const safe = checked.filter((c) => c.allowed).map((c) => c.step);
    const blocked = checked.filter((c) => !c.allowed);
    this.rec.decision({
      heard, route, intent: 'DISTRESS_MILD', guardrails: entry ? checked.flatMap((c) => c.checks) : [{ rule: 'In the comfort plan', passed: false, detail: `No plan for ${symptomLabel(symptom)}` }],
      options: ['Suggest comfort-plan steps', 'Alert family', 'Call emergency'],
      chosen: safe.length ? `Suggest: ${safe.join(' ')} Check back in ${CHECKBACK_MIN} minutes` : 'Suggest nothing, alert the family',
      contacted: blocked.length || !safe.length ? [this.family] : [],
    });
    this.rec.finishTasks((t) => t.kind === 'checkback');
    this.rec.task({ kind: 'checkback', due: this.rec.now() + CHECKBACK_MIN * MINUTE, symptom });
    if (!safe.length) {
      this.phase = null;
      return this.watch(symptom, heard);
    }
    if (blocked.length) this.rec.alert('urgent', 'A comfort step was blocked', blocked.map((b) => b.step).join(' '));
    this.rec.episode('comfort_step', safe.join(' '));
    // The family hears about every complaint, not only the repeated ones.
    this.rec.alert('info', `${p.elder.name} reports ${symptomLabel(symptom)}`, `She said: "${heard}". Saathi suggested only the approved comfort steps and will check back.`);
    const told = this.kn ? `ನಾನು ${this.family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am letting ${this.family} know.` : `मैं ${this.family} को खबर कर रही हूँ।`;
    const askSugar = Boolean(entry?.lowSugarStep && p.elder.hasGlucometer);
    const dontWorry = this.kn ? `ಭಯಪಡಬೇಡಿ, ${this.elderSpoken}.` : this.en ? `Don't worry, ${this.elderSpoken}.` : `घबराइए मत, ${this.elderSpoken}।`;
    const sugarQ = this.kn ? 'ಶುಗರ್ ಎಷ್ಟು ಬಂದಿದೆ?' : this.en ? 'What is your sugar reading?' : 'शुगर कितनी आई?';
    const fallback = [dontWorry, ...safe, told, ...(askSugar ? [sugarQ] : [])].join(' ');
    const spec: PhrasePrompt = {
      action: 'care_comfort',
      facts: { elderName: this.elder, familyName: this.family, symptom, comfortSteps: safe, askSugar, checkbackMin: CHECKBACK_MIN },
      fallback,
      require: (r) => safe.every((s) => normalize(r).includes(normalize(s))) && (!askSugar || /[?？]/.test(r)),
      intent: 'CARE_COMFORT',
    };
    const speakComfort = () => {
      if (opts.spokenOverride) {
        this.lastLine = opts.spokenOverride;
        this.host.say(opts.spokenOverride, spec.opts);
      } else if (opts.skipAi) {
        this.lastLine = fallback;
        this.host.say(fallback, spec.opts);
      } else {
        this.speak(spec);
      }
    };
    if (askSugar) {
      this.phase = 'sugar';
      this.retries = 0;
      this.lastLine = fallback;
      speakComfort();
    } else {
      this.phase = null;
      this.lastLine = fallback;
      speakComfort();
    }
  }

  private sugarReading(value: number, heard: string): void {
    const { p } = this.host;
    const entry = p.comfortPlan.find((e) => e.symptom === this.symptom);
    const below = entry?.lowSugarBelow ?? 70;
    this.phase = null;
    this.rec.episode('note', `Sugar reading ${value}`, { salience: 0.8, data: { key: 'reading.sugar', value: String(value), said: heard } });
    if (!entry?.lowSugarStep || value >= below) {
      this.rec.decision({ heard, route: 'reflex', intent: 'SUGAR_READING', chosen: `Sugar ${value} is not below ${below}: nothing more to suggest` });
      const fallback = this.kn
        ? `ಸರಿ, ${this.elderSpoken}. ನಾನು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.`
        : this.en
          ? `Okay, ${this.elderSpoken}. I will check on you again shortly.`
          : `ठीक है, ${this.elderSpoken}। मैं थोड़ी देर में फिर पूछूंगी।`;
      // A fixed line, never AI: given the number, a model tends to say "your sugar is fine",
      // and judging a reading is exactly what Saathi must not do.
      this.lastLine = fallback;
      this.host.say(fallback);
      return;
    }
    const result = guard('suggestion', checkSuggestion(entry.lowSugarStep, p.comfortPlan, p.elder, true));
    this.rec.decision({
      heard, route: 'reflex', intent: 'LOW_SUGAR', guardrails: result.checks, contacted: [this.family],
      chosen: result.allowed ? `Suggest: ${entry.lowSugarStep}` : 'Suggest nothing, alert the family',
    });
    const notifyLine = this.kn ? `ನಾನು ${this.family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am letting ${this.family} know.` : `मैं ${this.family} को खबर कर रही हूँ।`;
    if (result.allowed) this.rec.episode('comfort_step', entry.lowSugarStep);
    const lowStep = result.allowed ? entry.lowSugarStep : undefined;
    const fallback = lowStep ? `${lowStep} ${notifyLine}` : notifyLine;
    this.watch(this.symptom, heard, `Sugar reading ${value}, below ${below}.`, false);
    this.speak({
      action: 'care_sugar_low',
      facts: { elderName: this.elder, familyName: this.family, ...(lowStep ? { lowSugarStep: lowStep } : {}) },
      fallback,
      require: (r) => hasFamilyMentioned(r, this.family) && (!lowStep || normalize(r).includes(normalize(lowStep))),
      intent: 'CARE_LOW_SUGAR',
    });
  }

  reply(text: string, lowConfidence: boolean): void {
    if (this.phase === 'confirm_ok') {
      if (!lowConfidence && assessOk(text) === 'fine') {
        this.phase = null;
        this.rec.episode('note', `Said she is fine: "${text}"`, { data: { key: 'mood.fine', said: text } });
        this.rec.decision({ heard: text, route: 'reflex', intent: 'IS_FINE', chosen: 'Log it and stay calm' });
        const fallback = this.kn ? `ಸರಿ, ${this.elderSpoken}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.` : this.en ? `Okay, ${this.elderSpoken}. I am right here.` : `ठीक है, ${this.elderSpoken}। मैं यहीं हूँ।`;
        return this.speak({
          action: 'care_fine',
          facts: { elderName: this.elder, symptom: this.symptom },
          fallback,
          intent: 'CARE_FINE',
        });
      }
      this.phase = null;
      return this.escalate(text);
    }
    if (this.phase === 'sugar') {
      const value = parseNumber(text);
      if (value !== null && value > 20 && !lowConfidence) return this.sugarReading(value, text);
      this.phase = null;
      const fallback = this.kn
        ? 'ಸರಿ. ನಾನು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.'
        : this.en
          ? 'Okay. I will check on you again shortly.'
          : 'ठीक है। मैं थोड़ी देर में फिर पूछूंगी।';
      return this.speak({
        action: 'care_sugar_ok',
        facts: { elderName: this.elder },
        fallback,
        intent: 'CARE_SUGAR_SKIP',
      });
    }
    const state = lowConfidence ? 'unclear' : assessRecovery(text);
    if (state === 'better') {
      this.phase = null;
      this.rec.episode('better', `Felt better after ${symptomLabel(this.symptom)}`, { data: { value: this.symptom, said: text } });
      this.rec.decision({ heard: text, route: 'reflex', intent: 'FEELS_BETTER', chosen: 'Note it in the daily summary' });
      const fallback = this.kn
        ? `ತುಂಬಾ ಒಳ್ಳೆಯದು, ${this.elderSpoken}. ವಿಶ್ರಾಂತಿ ತೆಗೆದುಕೊಳ್ಳಿ.`
        : this.en
          ? `Very good, ${this.elderSpoken}. Please take rest.`
          : `बहुत अच्छा, ${this.elderSpoken}। आराम कीजिएगा।`;
      return this.speak({
        action: 'care_better',
        facts: { elderName: this.elder, symptom: this.symptom },
        fallback,
        intent: 'CARE_BETTER',
      });
    }
    if (state === 'unclear' && this.retries++ === 0) {
      return this.speak({
        action: 'repeat_last',
        facts: { repeatContent: this.lastLine },
        fallback: this.lastLine,
        opts: { slow: true },
        require: (r) => /[?？]/.test(r),
        intent: 'CARE_REPEAT',
      });
    }
    this.phase = null;
    const nextSymptom = detectDistress(text)?.symptom ?? this.symptom;
    this.rec.episode('note', `Still feeling ${symptomLabel(nextSymptom)}: "${text}"`, { salience: 0.7, data: { key: 'mood.worse', value: nextSymptom, said: text } });
    this.watch(nextSymptom, text);
  }

  silence(): void {
    if (!this.phase) return;
    if (this.phase === 'sugar') { this.phase = null; return; }
    if (this.retries++ === 0) {
      return this.speak({
        action: 'repeat_last',
        facts: { repeatContent: this.lastLine },
        fallback: this.lastLine,
        opts: { slow: true },
        require: (r) => /[?？]/.test(r),
        intent: 'CARE_REPEAT',
      });
    }
    this.phase = null;
    this.emergency([this.symptom, 'silence'], '(no reply)');
  }

  checkBack(symptom: string): void {
    this.host.setDistressContext();
    this.symptom = symptom;
    this.severity = 'mild';
    let prompt: string;
    if (this.kn) {
      const lead = CHECKBACK_KN[symptom];
      prompt = lead ? `${lead}, ಈಗ ಹೇಗನಿಸುತ್ತಿದೆ, ${this.elderSpoken}?` : `ಈಗ ಹೇಗನಿಸುತ್ತಿದೆ, ${this.elderSpoken}?`;
    } else if (this.en) {
      const rest = CHECKBACK_EN[symptom] ?? (symptom ? `earlier you mentioned ${symptom} — how are you feeling now?` : 'how are you feeling now?');
      prompt = `${this.elderSpoken}, ${rest}`;
    } else {
      prompt = CHECKBACK_HI[symptom] ?? (symptom ? `${this.elderSpoken}, पहले आपकी तबीयत ठीक नहीं थी, अब कैसा लग रहा है?` : `${this.elderSpoken}, अब कैसा लग रहा है?`);
    }
    this.ask('checkback', {
      action: 'care_checkback',
      facts: { elderName: this.elder, topic: symptomLabel(symptom) || 'how you are feeling' },
      fallback: prompt,
      require: (r) => /[?？]/.test(r),
      timeoutMs: 3_000,
      intent: 'CARE_CHECKBACK',
    });
  }

  watch(symptom: string, heard: string, detail = '', speak = true): void {
    if (this.level === 'emergency') return;
    this.setLevel('watch');
    const alert = this.rec.alert('watch', `${this.host.p.elder.name} needs attention`, `${this.host.p.elder.name} reports ${symptomLabel(symptom)}. ${detail ? `${detail} ` : ''}Please call her and acknowledge this alert.`);
    this.rec.task({ kind: 'watch_ack', due: this.rec.now() + WATCH_ACK_MIN * MINUTE, alertId: alert.id, symptom });
    this.rec.decision({
      heard, route: 'reflex', intent: 'WATCH', guardrails: guard('alert_family', []).checks, contacted: [this.family],
      options: ['Alert family', 'Call guardian'], chosen: `Alert the family; call the guardian if not acknowledged in ${WATCH_ACK_MIN} minutes`,
    });
    if (!speak) return;
    const fallback = this.kn ? `ನಾನು ${this.family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am letting ${this.family} know.` : `मैं ${this.family} को खबर कर रही हूँ।`;
    this.speak({
      action: 'care_watch',
      facts: { elderName: this.elder, familyName: this.family, symptom },
      fallback,
      require: (r) => hasFamilyMentioned(r, this.family),
      intent: 'CARE_WATCH',
    });
  }

  /** The family did not acknowledge a watch alert in time. */
  watchTimeout(alertId: string, symptom: string): void {
    const alert = this.rec.db.get('alert').find((a) => a.id === alertId);
    if (!alert || alert.acknowledged || this.level !== 'watch') return;
    const { p } = this.host;
    this.addCard(p.contacts.guardian.name, p.contacts.guardian.relation, p.contacts.guardian.phone, guardianScript(p, [symptom], false));
    this.rec.alert('urgent', 'Guardian called', `No acknowledgement, so Saathi called ${p.contacts.guardian.name}.`);
    this.rec.decision({ heard: '(no acknowledgement)', route: 'reflex', intent: 'WATCH_TIMEOUT', chosen: 'Call the local guardian', contacted: [p.contacts.guardian.name] });
    this.host.say(guardianScript(p, [symptom], false), { lang: 'en-IN' });
  }

  /** Severe: no remedies. Family, guardian, emergency number, then stay with her. Never blocked. */
  emergency(symptoms: string[], heard: string, route: Route = 'reflex'): void {
    this.host.setDistressContext();
    this.phase = null;
    if (this.level === 'emergency') return this.reassure(true);
    this.setLevel('emergency');
    this.rec.finishTasks((t) => t.kind === 'checkback' || t.kind === 'watch_ack');
    const { p } = this.host;
    const helplineOn = !!p.settings.callEmergencyServices;
    const report = buildEmergencyReport(p, symptoms, heard.trim(), this.rec.db.get('dose'), this.rec.now(), symptomLabel, helplineOn);
    const script = report.description;
    this.rec.db.update('state', (s) => { s.callCards = []; s.emergencyReport = report; });
    const { family, guardian, emergency } = p.contacts;
    this.addCard(family.name, family.relation, family.phone, familyScript(p, symptoms));
    this.addCard(guardian.name, guardian.relation, guardian.phone, guardianScript(p, symptoms, true));
    this.addCard(emergency.name, emergency.relation, emergency.phone, script);
    this.rec.alert('emergency', `EMERGENCY: ${symptoms.map(symptomLabel).join(', ')}`, script);
    this.rec.decision({
      heard, route, intent: 'EMERGENCY', guardrails: guard('emergency', []).checks, options: ['Escalate to emergency'],
      chosen: 'No remedies. Alert family and guardian, call the emergency number', contacted: [family.name, guardian.name, emergency.phone],
    });
    // The dispatcher script (address, phone numbers) stays on the call cards; she only hears calm words.
    // Only what really happens is said. When Saathi's own call goes out, she is asked to do nothing:
    // Saathi rings the family, then stays and listens.
    this.familyRung = this.host.ringFamily?.() ?? false;
    if (this.familyRung) {
      const helpline = !!p.settings.callEmergencyServices;
      for (const line of callingFamily(symptoms[0], this.elder, family.name, helpline, this.lang)) this.host.say(line, { priority: true, slow: true });
      this.host.say(safeNow(symptoms[0], this.lang), { priority: true });
      this.host.say(this.kn ? `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ಕೇಳುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am right here, listening.` : `मैं यहीं हूँ, आपकी बात सुन रही हूँ।`, { priority: true });
    } else {
      // No phone line to ring (calling not set up): Saathi still sends her details itself (the family's
      // dashboard alert and the call cards with the script) and she is not asked to phone anyone.
      const helpline = !!p.settings.callEmergencyServices;
      for (const line of sendingDetails(symptoms[0], this.elder, family.name, helpline, this.lang)) this.host.say(line, { priority: true, slow: true });
      this.host.say(safeNow(symptoms[0], this.lang), { priority: true });
      this.host.say(this.kn ? `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ಕೇಳುತ್ತಿದ್ದೇನೆ.` : this.en ? `I am right here, listening.` : `मैं यहीं हूँ, आपकी बात सुन रही हूँ।`, { priority: true });
    }
    this.lastReassured = this.realNow();
  }

  /** True once Saathi's own call to the family has gone out; set back to false if it did not go through. */
  familyRung = false;

  private reassuranceLine(): string {
    const family = this.host.p.contacts.family.name;
    return this.familyRung ? REASSURANCE_RUNG(this.elder, family, this.lang) : REASSURANCE_SENT(this.elder, family, this.lang);
  }

  reassure(force = false): void {
    if (this.level !== 'emergency') return;
    if (this.realNow() - this.lastReassured < (force ? 8000 : REASSURE_MS)) return;
    this.lastReassured = this.realNow();
    this.host.say(this.reassuranceLine());
  }

  acknowledge(alertId: string): void {
    this.rec.db.update('alert', (all) => all.map((a) => (a.id === alertId ? { ...a, acknowledged: true } : a)));
    this.rec.finishTasks((t) => t.kind === 'watch_ack' && t.alertId === alertId);
    const openWatch = this.rec.db.get('alert').some((a) => a.severity === 'watch' && !a.acknowledged);
    if (this.level === 'watch' && !openWatch) { this.setLevel('calm'); this.rec.db.update('state', (s) => { s.callCards = []; }); }
  }

  /** Only the family can end an emergency. */
  resolve(): void {
    this.setLevel('calm');
    this.phase = null;
    this.familyRung = false;
    this.rec.db.update('state', (s) => { s.callCards = []; delete s.emergencyReport; });
    this.rec.db.update('alert', (all) => all.map((a) => (a.severity === 'emergency' || a.severity === 'watch' ? { ...a, acknowledged: true } : a)));
    this.rec.decision({ heard: '(family)', route: 'reflex', intent: 'RESOLVED', chosen: 'Family marked the situation as resolved' });
  }

  private addCard(name: string, relation: string, phone: string, script: string): void {
    const card: CallCard = { id: newId(), ts: this.rec.now(), name, relation, phone, script };
    this.rec.db.update('state', (s) => { s.callCards = [...s.callCards, card].slice(-4); });
  }
}
