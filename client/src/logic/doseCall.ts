import { FOLLOW_UP_MIN, MAX_FOLLOW_UPS } from './dosePolicy';
import type { IntentResult } from './intents';
import { findPhrase, normalize } from './normalize';
import type { Elder, Medicine } from '../store/types';

/** The dose call as a pure state machine: (call, event) -> (call, effects). */
export type CallState =
  | 'RINGING' | 'GREETING' | 'ASK' | 'WAIT_REPLY' | 'CONFIRM' | 'TAKING' | 'BOX_CHECK' | 'STOCK_ASK'
  | 'DONE' | 'CALLBACK_SCHEDULED' | 'MISSED' | 'UNSURE' | 'UNCLEAR';
export const FINAL_STATES: CallState[] = ['DONE', 'CALLBACK_SCHEDULED', 'MISSED', 'UNSURE', 'UNCLEAR'];
export const MAX_CALLBACKS = 2;
export const DEFAULT_CALLBACK_MIN = 30;
export const LOW_STOCK = 5;

export interface CallDose {
  doseId: string; medicineId: string;
  /** her own name for it, or the family's description */
  name: string;
  anchorPhrase: string; unit: 'goli' | 'capsule'; partOfDay: string; callbacks: number;
  /** tablets left before this dose */
  stock: number;
  /** last moment she may take it without the family deciding (prescribed time + doctor's window) */
  deadline: number;
  /** an extra dose is high-risk or of unknown risk */
  highRisk: boolean;
  /** this ring is the 10-minute "did you take it?" check */
  followUp: boolean;
  followUps: number;
}
export interface CallContext { elder: string; familyName: string; canTakePhotos: boolean; medicines: Medicine[]; now: number; language?: Elder['language'] }
export interface Call {
  state: CallState; doses: CallDose[]; index: number; unclear: number; silences: number;
  /** we've established the dose is not yet taken, so "haan" now means "I'll take it" */
  notTaken: boolean;
  boxChecked: boolean; lastLine: string;
}
export type CallEvent =
  | { type: 'answer' }
  | { type: 'silence' }
  | { type: 'photo' }
  | { type: 'reply'; intent: IntentResult; yesNo: 'yes' | 'no' | null; lowConfidence: boolean; number: number | null; text: string };
export type CallEffect =
  | { type: 'say'; text: string; slow?: boolean }
  | { type: 'log'; doseId: string; status: 'taken' | 'missed' | 'unsure' | 'unclear'; note?: string }
  | { type: 'callback'; doseId: string; minutes: number }
  | { type: 'alert'; doseId: string; reason: 'unsure' | 'unclear' | 'missed' | 'stock_out' }
  | { type: 'stock_out'; medicineId: string }
  | { type: 'stock_count'; medicineId: string; count: number }
  | { type: 'unanswered'; doseIds: string[] }
  | { type: 'deliberate'; text: string }
  /** ask again in a few minutes whether she took it */
  | { type: 'follow_up'; doseId: string; minutes: number }
  /** the family must decide: Saathi gives no instruction about this dose */
  | { type: 'consult'; doseId: string; reason: 'unsure' | 'late' }
  | { type: 'incident'; doseId: string; kind: 'forgot' }
  | { type: 'end' };

const ANCHORS: Record<string, string> = {
  breakfast: 'nashte ke baad wali', lunch: 'dopahar ke khaane ke baad wali', dinner: 'raat ke khaane ke baad wali', bath: 'nahaane ke baad wali',
  wake: 'subah uthne ke baad wali', prayer: 'pooja ke baad wali', sleep: 'sone se pehle wali',
};
const ANCHORS_KN: Record<string, string> = {
  breakfast: 'ತಿಂಡಿ ಆದ ಮೇಲಿನ', lunch: 'ಮಧ್ಯಾಹ್ನದ ಊಟ ಆದ ಮೇಲಿನ', dinner: 'ರಾತ್ರಿ ಊಟ ಆದ ಮೇಲಿನ', bath: 'ಸ್ನಾನ ಆದ ಮೇಲಿನ',
  wake: 'ಬೆಳಿಗ್ಗೆ ಎದ್ದ ಮೇಲಿನ', prayer: 'ಪೂಜೆ ಆದ ಮೇಲಿನ', sleep: 'ಮಲಗುವ ಮುಂಚಿನ',
};
export const anchorPhrase = (anchor: string, lang: Elder['language'] = 'hi-IN') => (lang === 'kn-IN' ? ANCHORS_KN : ANCHORS)[anchor] ?? '';
export const PURPOSE_LABEL: Record<string, string> = { sugar: 'Sugar', bp: 'BP', heart: 'Dil' };
export const PURPOSE_LABEL_KN: Record<string, string> = { sugar: 'ಶುಗರ್', bp: 'ಬಿಪಿ', heart: 'ಹೃದಯದ' };

export const startCall = (doses: CallDose[]): Call =>
  ({ state: 'RINGING', doses, index: 0, unclear: 0, silences: 0, notTaken: false, boxChecked: false, lastLine: '' });

const PART_KN: Record<string, string> = { subah: 'ಬೆಳಗಿನ', dopahar: 'ಮಧ್ಯಾಹ್ನದ', shaam: 'ಸಂಜೆಯ', raat: 'ರಾತ್ರಿಯ' };
const unitKn = (u: CallDose['unit'], plural = false) =>
  u === 'goli' ? (plural ? 'ಮಾತ್ರೆಗಳು' : 'ಮಾತ್ರೆ') : (plural ? 'ಕ್ಯಾಪ್ಸೂಲ್‌ಗಳು' : 'ಕ್ಯಾಪ್ಸೂಲ್');
const taken = (d: CallDose) => (d.unit === 'capsule' ? 'le liya' : 'le li');
const shortAsk = (d: CallDose, kn = false) => (kn ? 'ತೆಗೆದುಕೊಂಡಿರಾ?' : d.unit === 'capsule' ? 'Le liya?' : 'Le li?');
const dawaiName = (d: CallDose, kn = false) => {
  if (kn) return /ಮೇಲಿನ|ಮುಂಚಿನ/.test(d.name) || !d.anchorPhrase ? d.name : `${d.anchorPhrase} ${d.name}`;
  return /\bwal[ie]\b/i.test(d.name) || !d.anchorPhrase ? d.name : `${d.anchorPhrase} ${d.name}`;
};
export const describePill = (m: Medicine, name = m.description, lang: Elder['language'] = 'hi-IN') =>
  lang === 'kn-IN'
    ? `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'} ${name} ಆಗಿದೆ.`
    : `${PURPOSE_LABEL[m.purpose] ?? m.name} ki dawai ${name} hai.`;

export function transition(call: Call, event: CallEvent, ctx: CallContext): { call: Call; effects: CallEffect[] } {
  const c: Call = { ...call, doses: call.doses };
  const effects: CallEffect[] = [];
  const kn = ctx.language === 'kn-IN';
  const dose = () => c.doses[c.index];
  const say = (text: string, slow?: boolean) => effects.push({ type: 'say', text, slow });
  const ask = (state: CallState, text: string) => { c.state = state; c.lastLine = text; say(text); };
  const log = (status: 'taken' | 'missed' | 'unsure' | 'unclear', note?: string) => effects.push({ type: 'log', doseId: dose().doseId, status, note });
  const alert = (reason: 'unsure' | 'unclear' | 'missed' | 'stock_out') => effects.push({ type: 'alert', doseId: dose().doseId, reason });

  /** Finish this medicine and move to the next one in the same call. */
  const next = (outcome: CallState) => {
    c.index++;
    if (c.index >= c.doses.length) {
      c.index = c.doses.length - 1;
      c.state = outcome;
      effects.push({ type: 'end' });
      return;
    }
    Object.assign(c, { unclear: 0, silences: 0, notTaken: false, boxChecked: false });
    ask('WAIT_REPLY', kn ? `ಈಗ ${dawaiName(dose(), true)} ಸಮಯ. ${shortAsk(dose(), true)}` : `Ab ${dawaiName(dose())} ka time hai. ${shortAsk(dose())}`);
  };

  const markTaken = () => {
    log('taken');
    say(kn ? `ತುಂಬಾ ಒಳ್ಳೆಯದು, ${ctx.elder}.` : `Bahut accha, ${ctx.elder}.`);
    const d = dose();
    if (d.stock - 1 <= LOW_STOCK) {
      c.unclear = 0;
      const stockPrompt = kn
        ? (ctx.canTakePhotos ? 'ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಪಟ್ಟಿಯ ಫೋಟೋ ಕಳುಹಿಸಿ.' : `ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಎಷ್ಟು ${unitKn(d.unit, true)} ಉಳಿದಿವೆ?`)
        : (ctx.canTakePhotos ? 'Dawai kam hai. Strip ki photo bhej dijiye.' : `Dawai kam hai. Kitni ${d.unit === 'goli' ? 'goliyan' : 'capsule'} bachi hain?`);
      ask('STOCK_ASK', stockPrompt);
    } else next('DONE');
  };

  const later = (minutes = DEFAULT_CALLBACK_MIN) => {
    if (dose().callbacks >= MAX_CALLBACKS) {
      say(kn ? 'ಎರಡು ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ.' : 'Do baar yaad dila chuki hoon.');
      say(kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : `Main ${ctx.familyName} ko bata deti hoon.`);
      log('missed', 'Postponed more than twice');
      alert('missed');
      next('MISSED');
      return;
    }
    effects.push({ type: 'callback', doseId: dose().doseId, minutes });
    say(kn
      ? `ಸರಿ, ${minutes === 30 ? 'ಅರ್ಧ ಗಂಟೆ' : minutes === 60 ? 'ಒಂದು ಗಂಟೆ' : `${minutes} ನಿಮಿಷ`} ನಂತರ ನೆನಪಿಸುತ್ತೇನೆ.`
      : `Theek hai, ${minutes === 30 ? 'aadhe ghante' : minutes === 60 ? 'ek ghante' : `${minutes} minute`} baad yaad dilaungi.`);
    next('CALLBACK_SCHEDULED');
  };

  /** She doesn't know whether she took it: no instruction, the family decides. */
  const unsure = () => {
    log('unsure');
    effects.push({ type: 'consult', doseId: dose().doseId, reason: 'unsure' });
    say(kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ನಿಲ್ಲಿ.' : 'Koi baat nahi. Abhi ruk jaiye.');
    say(kn ? `ನಾನು ${ctx.familyName} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` : `Main ${ctx.familyName} se pooch kar aapko batati hoon.`);
    next('UNSURE');
  };

  /**
   * She will take it now. Inside the doctor's window: remind, and check back in 10 minutes.
   * Too late: say nothing about taking it and ask the family.
   */
  const remindNow = (line: string) => {
    const d = dose();
    if (ctx.now > d.deadline) {
      say(kn ? 'ನಿಲ್ಲಿ.' : 'Ruk jaiye.');
      say(kn ? `ಇದರ ಸಮಯ ಮೀರಿದೆ, ಆದ್ದರಿಂದ ನಾನು ${ctx.familyName} ಅವರನ್ನು ಕೇಳಿ ಹೇಳುತ್ತೇನೆ.` : `Iska samay nikal gaya hai, isliye main ${ctx.familyName} se pooch kar batati hoon.`);
      log('missed', `Not taken by ${new Date(d.deadline).toTimeString().slice(0, 5)}; family asked`);
      effects.push({ type: 'consult', doseId: d.doseId, reason: 'late' });
      next('MISSED');
      return;
    }
    if (d.followUps >= MAX_FOLLOW_UPS) {
      say(kn ? `ನಾನು ${d.followUps + 1} ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ.` : `Maine ${d.followUps + 1} baar yaad dilaya.`);
      say(kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : `Main ${ctx.familyName} ko bata deti hoon.`);
      log('missed', `Not taken after ${d.followUps + 1} reminders`);
      alert('missed');
      next('MISSED');
      return;
    }
    say(line);
    say(kn ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : `Main ${FOLLOW_UP_MIN} minute baad poochungi.`);
    effects.push({ type: 'follow_up', doseId: d.doseId, minutes: FOLLOW_UP_MIN });
    next('CALLBACK_SCHEDULED');
  };

  /** An unclear or noisy reply never counts as confirmation. */
  const unclear = () => {
    c.unclear++;
    if (c.unclear === 1) say(kn ? 'ಕೇಳಿಸಲಿಲ್ಲ, ದಯವಿಟ್ಟು ಮತ್ತೆ ಹೇಳಿ?' : 'Sunai nahi diya, phir se boliye?');
    else if (c.unclear === 2) { say(kn ? 'ಟಿವಿ ಸ್ವಲ್ಪ ಕಡಿಮೆ ಮಾಡಿ.' : 'TV thoda dheere kar dijiye.'); say(c.lastLine, true); }
    else {
      log('unclear');
      alert('unclear');
      say(kn ? `ಪರವಾಗಿಲ್ಲ. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : `Koi baat nahi. Main ${ctx.familyName} ko bata deti hoon.`);
      next('UNCLEAR');
    }
  };

  if (event.type === 'answer') {
    if (c.state !== 'RINGING') return { call: c, effects };
    c.state = 'GREETING';
    say(kn ? `ನಮಸ್ಕಾರ ${ctx.elder}.` : `Namaste ${ctx.elder}.`);
    c.state = 'ASK';
    const d = dose();
    const prompt = kn
      ? (d.followUp ? `${ctx.elder}, ನೀವು ${dawaiName(d, true)} ತೆಗೆದುಕೊಂಡಿರಾ?` : `${ctx.elder}, ${dawaiName(d, true)} ಸಮಯವಾಗಿದೆ. ${shortAsk(d, true)}`)
      : (d.followUp ? `${ctx.elder}, aapne ${dawaiName(d)} ${taken(d)}?` : `${ctx.elder}, ${dawaiName(d)} ka time ho gaya. ${shortAsk(d)}`);
    ask('WAIT_REPLY', prompt);
    return { call: c, effects };
  }
  if (c.state === 'RINGING' || FINAL_STATES.includes(c.state)) return { call: c, effects };

  if (event.type === 'photo') {
    if (c.state === 'STOCK_ASK') { say(kn ? 'ಫೋಟೋ ಸಿಕ್ಕಿತು. ಧನ್ಯವಾದಗಳು.' : 'Photo mil gayi. Dhanyavaad.'); next('DONE'); }
    return { call: c, effects };
  }

  if (event.type === 'silence') {
    if (c.state === 'STOCK_ASK') next('DONE');
    else if (++c.silences < 2) say(c.lastLine, true);
    else if (c.state === 'BOX_CHECK') unsure();
    else if (c.state === 'CONFIRM') {
      // She may well have taken it: do not ring again.
      log('unclear', 'No reply to the confirmation');
      alert('unclear');
      next('UNCLEAR');
    } else {
      effects.push({ type: 'unanswered', doseIds: c.doses.slice(c.index).map((d) => d.doseId) });
      c.state = 'MISSED';
      effects.push({ type: 'end' });
    }
    return { call: c, effects };
  }

  const { intent, yesNo, lowConfidence, number, text } = event;
  c.silences = 0;

  if (c.state === 'STOCK_ASK') {
    const unit = kn ? unitKn(dose().unit, true) : (dose().unit === 'goli' ? 'goliyan' : 'capsule');
    if (number !== null && !lowConfidence) {
      effects.push({ type: 'stock_count', medicineId: dose().medicineId, count: number });
      say(kn ? `ಸರಿ, ${number} ${unit}. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ಹೇಳುತ್ತೇನೆ.` : `Theek hai, ${number} ${unit}. Main ${ctx.familyName} ko batati hoon.`);
      next('DONE');
    } else if (!ctx.canTakePhotos && ++c.unclear < 2) say(kn ? `ಎಷ್ಟು ${unit} ಉಳಿದಿವೆ?` : `Kitni ${unit} bachi hain?`);
    else next('DONE');
    return { call: c, effects };
  }

  if (intent.intent === 'REPEAT') { say(c.lastLine, true); return { call: c, effects }; }
  if (lowConfidence) { unclear(); return { call: c, effects }; }

  if (intent.intent === 'WHICH_PILL') {
    const med = ctx.medicines.find((m) => m.purpose === intent.extracted.purpose);
    const current = ctx.medicines.find((m) => m.id === dose().medicineId)!;
    say(describePill(med ?? current, !med || med.id === current.id ? dose().name : med.description, ctx.language));
    say(c.state === 'WAIT_REPLY' ? shortAsk(dose(), kn) : c.lastLine);
    return { call: c, effects };
  }

  if (c.state === 'BOX_CHECK') {
    // Still in the box means not taken. Anything else stays unsure: never prompt another dose.
    const inBox = yesNo === 'yes' || (kn && !!findPhrase(normalize(text), ['ಇದೆ', 'ide']));
    if (inBox && intent.intent !== 'UNSURE') remindNow(kn ? 'ಹಾಗಾದರೆ ಇನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Toh abhi tak nahi li. Abhi le lijiye.');
    else unsure();
    return { call: c, effects };
  }

  if (intent.intent === 'STOCK_OUT') {
    effects.push({ type: 'stock_out', medicineId: dose().medicineId });
    say(kn ? `ಸರಿ. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : `Theek hai. Main ${ctx.familyName} ko batati hoon.`);
    log('missed', 'Out of stock');
    alert('stock_out');
    next('MISSED');
  } else if (intent.intent === 'UNSURE') {
    // A pill-box check is only safe for low-risk medicines; otherwise the family decides straight away.
    if (c.boxChecked || dose().highRisk) unsure();
    else {
      c.boxChecked = true;
      ask(
        'BOX_CHECK',
        kn
          ? `ಪರವಾಗಿಲ್ಲ. ನಿಮ್ಮ ಮಾತ್ರೆ ಪೆಟ್ಟಿಗೆ ನೋಡಿ. ಇವತ್ತಿನ ${PART_KN[dose().partOfDay] ?? ''} ${unitKn(dose().unit)} ಇನ್ನೂ ಇದೆಯಾ?`
          : `Koi baat nahi. Apna dawai ka dabba dekhiye. Aaj ${dose().partOfDay} wali ${dose().unit} hai?`,
      );
    }
  } else if (intent.intent === 'FORGOT') {
    effects.push({ type: 'incident', doseId: dose().doseId, kind: 'forgot' });
    remindNow(kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Koi baat nahi. Abhi le lijiye.');
  } else if (intent.intent === 'LATER') later(intent.extracted.minutes);
  else if (c.state === 'CONFIRM') {
    if (yesNo === 'no' || intent.intent === 'NOT_TAKEN') remindNow(kn ? 'ಸರಿ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Theek hai. Abhi le lijiye.');
    else if (intent.intent === 'TAKING_NOW') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Theek hai, le lijiye.');
    else if (yesNo === 'yes' || intent.intent === 'TAKEN') markTaken();
    else unclear();
  } else if (intent.intent === 'TAKING_NOW' || intent.intent === 'OK') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Theek hai, le lijiye.');
  else if (intent.intent === 'TAKEN' && (intent.explicit || !c.notTaken)) {
    ask('CONFIRM', kn ? `ಹಾಗಾದರೆ ನೀವು ${unitKn(dose().unit)} ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ, ಹೌದಾ?` : `Toh aapne ${dose().unit} ${taken(dose())}, sahi?`);
  } else if (c.notTaken && yesNo === 'yes') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Theek hai, le lijiye.');
  else if (intent.intent === 'NOT_TAKEN') {
    // At a 10-minute check, "no" means remind again; at the first reminder, ask once whether she'll take it.
    if (c.notTaken || dose().followUp) remindNow(kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : 'Koi baat nahi. Abhi le lijiye.');
    else { c.notTaken = true; ask('WAIT_REPLY', kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೀರಾ?' : 'Koi baat nahi. Abhi le lengi?'); }
  } else {
    effects.push({ type: 'deliberate', text });
    c.unclear++;
    if (c.unclear > 2) { c.unclear = 2; unclear(); }
  }
  return { call: c, effects };
}
