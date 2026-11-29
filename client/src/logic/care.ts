import { assessOk, assessRecovery, detectDistress, type Distress } from './distress';
import { CHECKBACK_MIN, emergencyScript, familyScript, guardianScript, REASSURANCE, REASSURE_MS, symptomLabel, WATCH_ACK_MIN } from './escalation';
import { checkSuggestion, guard } from './guardrails';
import { parseNumber } from './normalize';
import { newId, type Records } from './records';
import { MINUTE } from './time';
import type { CallCard, ProtectedItem, Route } from '../store/types';
import type { SayOptions } from '../voice/speaker';

type Phase = 'confirm_ok' | 'sugar' | 'checkback';
const SUGAR_TIMEOUT_MS = 60_000;
/** A second complaint within this time is "repeated" and goes straight to Watch. */
const REPEAT_WINDOW_MIN = 6 * 60;
export interface CareHost { p: ProtectedItem; rec: Records; say(text: string, opts?: SayOptions): void; setDistressContext(): void }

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
  private get family() { return this.host.p.contacts.family.name; }
  private get lang() { return this.host.p.elder.language; }
  private get kn() { return this.lang === 'kn-IN'; }
  get level() { return this.rec.db.get('state').alertLevel; }
  private setLevel(level: 'calm' | 'watch' | 'emergency'): void { this.rec.db.update('state', (s) => { s.alertLevel = level; }); }

  get timeoutMs(): number | null { return this.phase ? (this.phase === 'sugar' ? SUGAR_TIMEOUT_MS : 8000) : null; }

  private ask(phase: Phase, text: string): void {
    this.phase = phase;
    this.retries = 0;
    this.lastLine = text;
    this.host.say(text);
  }

  /** Something that sounds like distress was heard. */
  start(d: Distress, heard: string, lowConfidence: boolean): void {
    this.host.setDistressContext();
    this.symptom = d.symptom;
    this.severity = d.severity;
    this.rec.episode('distress', `Reported ${symptomLabel(d.symptom)}: "${heard}"`, { confidence: lowConfidence ? 0.5 : 0.9 });
    if (this.level === 'emergency') return this.reassure(true);
    // On Watch the threshold is lower: a half-heard complaint is acted on without asking first.
    if (lowConfidence && this.level !== 'watch') {
      this.rec.decision({ heard, route: 'reflex', intent: `DISTRESS_${d.severity.toUpperCase()}_UNSURE`, chosen: 'Ask "are you all right?"', options: ['Ask first', 'Escalate now', 'Ignore'] });
      return this.ask('confirm_ok', this.kn ? `${this.elder}, ನೀವು ಚೆನ್ನಾಗಿದ್ದೀರಾ?` : `${this.elder}, aap theek hain?`);
    }
    this.escalate(heard);
  }

  private escalate(heard: string): void {
    if (this.severity === 'severe') return this.emergency([this.symptom], heard);
    const from = this.rec.now() - REPEAT_WINDOW_MIN * MINUTE;
    const recent = this.rec.db.get('episode').filter((e) => e.type === 'distress' && e.ts >= from).length;
    if (recent < 2) return this.comfort(this.symptom, heard);
    this.rec.finishTasks((t) => t.kind === 'checkback');
    this.rec.task({ kind: 'checkback', due: this.rec.now() + CHECKBACK_MIN * MINUTE, symptom: this.symptom });
    this.watch(this.symptom, heard, `This is complaint number ${recent} in the last ${REPEAT_WINDOW_MIN / 60} hours.`);
  }

  /** Mild: only comfort-plan steps, each checked, then a check-back. */
  comfort(symptom: string, heard: string, route: Route = 'reflex'): void {
    this.host.setDistressContext();
    this.symptom = symptom;
    this.severity = 'mild';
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
    this.host.say(this.kn ? `ಭಯಪಡಬೇಡಿ, ${this.elder}.` : `Ghabraiye mat, ${this.elder}.`);
    safe.forEach((s) => this.host.say(s));
    this.rec.episode('comfort_step', safe.join(' '));
    if (entry?.lowSugarStep && p.elder.hasGlucometer) this.ask('sugar', this.kn ? 'ಶುಗರ್ ಎಷ್ಟು ಬಂದಿದೆ?' : 'Sugar kitni aayi?');
    else this.phase = null;
  }

  private sugarReading(value: number, heard: string): void {
    const { p } = this.host;
    const entry = p.comfortPlan.find((e) => e.symptom === this.symptom);
    const below = entry?.lowSugarBelow ?? 70;
    this.phase = null;
    this.rec.episode('note', `Sugar reading ${value}`, { salience: 0.8 });
    if (!entry?.lowSugarStep || value >= below) {
      this.rec.decision({ heard, route: 'reflex', intent: 'SUGAR_READING', chosen: `Sugar ${value} is not below ${below}: nothing more to suggest` });
      return this.host.say(this.kn ? `ಸರಿ, ${this.elder}. ನಾನು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.` : `Theek hai, ${this.elder}. Main thodi der mein phir poochungi.`);
    }
    const result = guard('suggestion', checkSuggestion(entry.lowSugarStep, p.comfortPlan, p.elder, true));
    this.rec.decision({
      heard, route: 'reflex', intent: 'LOW_SUGAR', guardrails: result.checks, contacted: [this.family],
      chosen: result.allowed ? `Suggest: ${entry.lowSugarStep}` : 'Suggest nothing, alert the family',
    });
    if (result.allowed) { this.host.say(entry.lowSugarStep); this.rec.episode('comfort_step', entry.lowSugarStep); }
    // A bad reading is a Watch matter: the family must acknowledge, or the guardian is called.
    this.watch(this.symptom, heard, `Sugar reading ${value}, below ${below}.`);
  }

  reply(text: string, lowConfidence: boolean): void {
    if (this.phase === 'confirm_ok') {
      if (!lowConfidence && assessOk(text) === 'fine') {
        this.phase = null;
        this.rec.episode('note', `Said she is fine: "${text}"`);
        this.rec.decision({ heard: text, route: 'reflex', intent: 'IS_FINE', chosen: 'Log it and stay calm' });
        return this.host.say(this.kn ? `ಸರಿ, ${this.elder}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.` : `Theek hai, ${this.elder}. Main yahin hoon.`);
      }
      this.phase = null;
      return this.escalate(text);
    }
    if (this.phase === 'sugar') {
      const value = parseNumber(text);
      if (value !== null && value > 20 && !lowConfidence) return this.sugarReading(value, text);
      this.phase = null;
      return this.host.say(this.kn ? 'ಸರಿ. ನಾನು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.' : 'Theek hai. Main thodi der mein phir poochungi.');
    }
    const state = lowConfidence ? 'unclear' : assessRecovery(text);
    if (state === 'better') {
      this.phase = null;
      this.rec.episode('better', `Felt better after ${symptomLabel(this.symptom)}`);
      this.rec.decision({ heard: text, route: 'reflex', intent: 'FEELS_BETTER', chosen: 'Note it in the daily summary' });
      return this.host.say(this.kn ? `ತುಂಬಾ ಒಳ್ಳೆಯದು, ${this.elder}. ವಿಶ್ರಾಂತಿ ತೆಗೆದುಕೊಳ್ಳಿ.` : `Bahut accha, ${this.elder}. Aaraam kijiyega.`);
    }
    if (state === 'unclear' && this.retries++ === 0) return this.host.say(this.lastLine, { slow: true });
    this.phase = null;
    this.watch(detectDistress(text)?.symptom ?? this.symptom, text);
  }

  silence(): void {
    if (!this.phase) return;
    if (this.phase === 'sugar') { this.phase = null; return; }
    if (this.retries++ === 0) return this.host.say(this.lastLine, { slow: true });
    this.phase = null;
    this.emergency([this.symptom, 'silence'], '(no reply)');
  }

  checkBack(symptom: string): void {
    this.host.setDistressContext();
    this.symptom = symptom;
    this.severity = 'mild';
    this.ask('checkback', this.kn ? `ಈಗ ಹೇಗನಿಸುತ್ತಿದೆ, ${this.elder}?` : `Ab kaisa lag raha hai, ${this.elder}?`);
  }

  watch(symptom: string, heard: string, detail = ''): void {
    if (this.level === 'emergency') return;
    this.setLevel('watch');
    const alert = this.rec.alert('watch', `${this.host.p.elder.name} needs attention`, `${this.host.p.elder.name} reports ${symptomLabel(symptom)}. ${detail ? `${detail} ` : ''}Please call her and acknowledge this alert.`);
    this.rec.task({ kind: 'watch_ack', due: this.rec.now() + WATCH_ACK_MIN * MINUTE, alertId: alert.id, symptom });
    this.rec.decision({
      heard, route: 'reflex', intent: 'WATCH', guardrails: guard('alert_family', []).checks, contacted: [this.family],
      options: ['Alert family', 'Call guardian'], chosen: `Alert the family; call the guardian if not acknowledged in ${WATCH_ACK_MIN} minutes`,
    });
    this.host.say(this.kn ? `ನಾನು ${this.family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : `Main ${this.family} ko khabar kar rahi hoon.`);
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
    const script = emergencyScript(p, symptoms, this.rec.db.get('dose'), this.rec.now());
    this.rec.db.update('state', (s) => { s.callCards = []; });
    const { family, guardian, emergency } = p.contacts;
    this.addCard(family.name, family.relation, family.phone, familyScript(p, symptoms));
    this.addCard(guardian.name, guardian.relation, guardian.phone, guardianScript(p, symptoms, true));
    this.addCard(emergency.name, emergency.relation, emergency.phone, script);
    this.rec.alert('emergency', `EMERGENCY: ${symptoms.map(symptomLabel).join(', ')}`, script);
    this.rec.decision({
      heard, route, intent: 'EMERGENCY', guardrails: guard('emergency', []).checks, options: ['Escalate to emergency'],
      chosen: 'No remedies. Alert family and guardian, call the emergency number', contacted: [family.name, guardian.name, emergency.phone],
    });
    this.host.say(REASSURANCE(this.elder, this.lang), { priority: true });
    this.host.say(script, { lang: 'en-IN', priority: true });
    this.host.say(REASSURANCE(this.elder, this.lang), { priority: true });
    this.lastReassured = this.realNow();
  }

  reassure(force = false): void {
    if (this.level !== 'emergency') return;
    if (this.realNow() - this.lastReassured < (force ? 8000 : REASSURE_MS)) return;
    this.lastReassured = this.realNow();
    this.host.say(REASSURANCE(this.elder, this.lang));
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
    this.rec.db.update('state', (s) => { s.callCards = []; });
    this.rec.db.update('alert', (all) => all.map((a) => (a.severity === 'emergency' || a.severity === 'watch' ? { ...a, acknowledged: true } : a)));
    this.rec.decision({ heard: '(family)', route: 'reflex', intent: 'RESOLVED', chosen: 'Family marked the situation as resolved' });
  }

  private addCard(name: string, relation: string, phone: string, script: string): void {
    const card: CallCard = { id: newId(), ts: this.rec.now(), name, relation, phone, script };
    this.rec.db.update('state', (s) => { s.callCards = [...s.callCards, card].slice(-4); });
  }
}
