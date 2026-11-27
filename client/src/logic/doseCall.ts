import type { IntentResult } from './intents';
import type { Medicine } from '../store/types';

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
}
export interface CallContext { elder: string; familyName: string; canTakePhotos: boolean; medicines: Medicine[] }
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
  | { type: 'end' };

const ANCHORS: Record<string, string> = {
  breakfast: 'nashte ke baad wali', lunch: 'dopahar ke khaane ke baad wali', dinner: 'raat ke khaane ke baad wali', bath: 'nahaane ke baad wali',
};
export const anchorPhrase = (anchor: string) => ANCHORS[anchor] ?? '';
export const PURPOSE_LABEL: Record<string, string> = { sugar: 'Sugar', bp: 'BP', heart: 'Dil' };

export const startCall = (doses: CallDose[]): Call =>
  ({ state: 'RINGING', doses, index: 0, unclear: 0, silences: 0, notTaken: false, boxChecked: false, lastLine: '' });

const taken = (d: CallDose) => (d.unit === 'capsule' ? 'le liya' : 'le li');
const shortAsk = (d: CallDose) => (d.unit === 'capsule' ? 'Le liya?' : 'Le li?');
const dawaiName = (d: CallDose) => (/\bwal[ie]\b/i.test(d.name) || !d.anchorPhrase ? d.name : `${d.anchorPhrase} ${d.name}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const describePill = (m: Medicine, name = m.description) => `${PURPOSE_LABEL[m.purpose] ?? m.name} ki dawai ${name} hai.`;

export function transition(call: Call, event: CallEvent, ctx: CallContext): { call: Call; effects: CallEffect[] } {
  const c: Call = { ...call, doses: call.doses };
  const effects: CallEffect[] = [];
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
    ask('WAIT_REPLY', `Ab ${dawaiName(dose())} ka time hai. ${shortAsk(dose())}`);
  };

  const markTaken = () => {
    log('taken');
    say(`Bahut accha, ${ctx.elder}.`);
    const d = dose();
    if (d.stock - 1 <= LOW_STOCK) {
      c.unclear = 0;
      ask('STOCK_ASK', ctx.canTakePhotos ? 'Dawai kam hai. Strip ki photo bhej dijiye.' : `Dawai kam hai. Kitni ${d.unit === 'goli' ? 'goliyan' : 'capsule'} bachi hain?`);
    } else next('DONE');
  };

  const later = (minutes = DEFAULT_CALLBACK_MIN) => {
    if (dose().callbacks >= MAX_CALLBACKS) {
      say('Do baar yaad dila chuki hoon.');
      say(`Main ${ctx.familyName} ko bata deti hoon.`);
      log('missed', 'Postponed more than twice');
      alert('missed');
      next('MISSED');
      return;
    }
    effects.push({ type: 'callback', doseId: dose().doseId, minutes });
    say(`Theek hai, ${minutes === 30 ? 'aadhe ghante' : minutes === 60 ? 'ek ghante' : `${minutes} minute`} baad yaad dilaungi.`);
    next('CALLBACK_SCHEDULED');
  };

  const unsure = () => {
    log('unsure');
    alert('unsure');
    say('Theek hai. Abhi aur dawai mat lijiye.');
    say(`Main ${ctx.familyName} ko bata rahi hoon.`);
    next('UNSURE');
  };

  /** An unclear or noisy reply never counts as confirmation. */
  const unclear = () => {
    c.unclear++;
    if (c.unclear === 1) say('Sunai nahi diya, phir se boliye?');
    else if (c.unclear === 2) { say('TV thoda dheere kar dijiye.'); say(c.lastLine, true); }
    else {
      log('unclear');
      alert('unclear');
      say(`Koi baat nahi. Main ${ctx.familyName} ko bata deti hoon.`);
      next('UNCLEAR');
    }
  };

  const takeNow = (text: string) => { c.notTaken = true; ask('TAKING', text); };

  if (event.type === 'answer') {
    if (c.state !== 'RINGING') return { call: c, effects };
    c.state = 'GREETING';
    say(`Namaste ${ctx.elder}.`);
    c.state = 'ASK';
    ask('WAIT_REPLY', `${cap(dawaiName(dose()))} ka time ho gaya. ${shortAsk(dose())}`);
    return { call: c, effects };
  }
  if (c.state === 'RINGING' || FINAL_STATES.includes(c.state)) return { call: c, effects };

  if (event.type === 'photo') {
    if (c.state === 'STOCK_ASK') { say('Photo mil gayi. Dhanyavaad.'); next('DONE'); }
    return { call: c, effects };
  }

  if (event.type === 'silence') {
    if (c.state === 'TAKING') ask('WAIT_REPLY', `${shortAsk(dose()).replace('?', '')}, ${ctx.elder}?`);
    else if (c.state === 'STOCK_ASK') next('DONE');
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
    const unit = dose().unit === 'goli' ? 'goliyan' : 'capsule';
    if (number !== null && !lowConfidence) {
      effects.push({ type: 'stock_count', medicineId: dose().medicineId, count: number });
      say(`Theek hai, ${number} ${unit}. Main ${ctx.familyName} ko batati hoon.`);
      next('DONE');
    } else if (!ctx.canTakePhotos && ++c.unclear < 2) say(`Kitni ${unit} bachi hain?`);
    else next('DONE');
    return { call: c, effects };
  }

  if (intent.intent === 'REPEAT') { say(c.lastLine, true); return { call: c, effects }; }
  if (lowConfidence) { unclear(); return { call: c, effects }; }

  if (intent.intent === 'WHICH_PILL') {
    const med = ctx.medicines.find((m) => m.purpose === intent.extracted.purpose);
    const current = ctx.medicines.find((m) => m.id === dose().medicineId)!;
    say(describePill(med ?? current, !med || med.id === current.id ? dose().name : med.description));
    if (c.state !== 'TAKING') say(c.state === 'WAIT_REPLY' ? shortAsk(dose()) : c.lastLine);
    return { call: c, effects };
  }

  if (c.state === 'BOX_CHECK') {
    // Still in the box means not taken. Anything else stays unsure: never prompt another dose.
    if (yesNo === 'yes' && intent.intent !== 'UNSURE') takeNow('Toh abhi tak nahi li. Abhi le lijiye.');
    else unsure();
    return { call: c, effects };
  }

  if (intent.intent === 'STOCK_OUT') {
    effects.push({ type: 'stock_out', medicineId: dose().medicineId });
    say(`Theek hai. Main ${ctx.familyName} ko batati hoon.`);
    log('missed', 'Out of stock');
    alert('stock_out');
    next('MISSED');
  } else if (intent.intent === 'UNSURE') {
    if (c.boxChecked) unsure();
    else { c.boxChecked = true; ask('BOX_CHECK', `Koi baat nahi. Apna dawai ka dabba dekhiye. Aaj ${dose().partOfDay} wali ${dose().unit} hai?`); }
  } else if (intent.intent === 'LATER') later(intent.extracted.minutes);
  else if (c.state === 'CONFIRM') {
    if (yesNo === 'no' || intent.intent === 'NOT_TAKEN') takeNow('Theek hai. Abhi le lijiye.');
    else if (intent.intent === 'TAKING_NOW') takeNow('Le lijiye, main line par hoon.');
    else if (yesNo === 'yes' || intent.intent === 'TAKEN') markTaken();
    else unclear();
  } else if (intent.intent === 'TAKING_NOW') takeNow('Le lijiye, main line par hoon.');
  else if (intent.intent === 'TAKEN' && (intent.explicit || !c.notTaken)) ask('CONFIRM', `Toh aapne ${dose().unit} ${taken(dose())}, sahi?`);
  else if (c.notTaken && yesNo === 'yes') takeNow('Le lijiye, main line par hoon.');
  else if (intent.intent === 'NOT_TAKEN') {
    if (c.notTaken) later();
    else { c.notTaken = true; ask('WAIT_REPLY', 'Koi baat nahi. Abhi le lengi?'); }
  } else if (c.state !== 'TAKING') {
    effects.push({ type: 'deliberate', text });
    c.unclear++;
    if (c.unclear > 2) { c.unclear = 2; unclear(); }
  }
  return { call: c, effects };
}
