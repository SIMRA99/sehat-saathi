import { FOLLOW_UP_MIN, holdDoseLine, MAX_FOLLOW_UPS } from './dosePolicy';
import type { IntentResult } from './intents';
import { findPhrase, normalize, toDevanagari } from './normalize';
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
  /** what she promised in an earlier turn (e.g. "5 minute baad lungi"), so follow-ups can refer back */
  promised?: { kind: 'callback' | 'follow_up'; minutes?: number; at?: number; said?: string };
}
export interface CallContext { elder: string; familyName: string; canTakePhotos: boolean; medicines: Medicine[]; now: number; language?: Elder['language']; gender?: Elder['gender'] }
/** Hindi verbs addressed to the elder agree with their gender (Saathi's own voice stays feminine). */
const willTakeHi = (g?: Elder['gender']) => (g === 'male' ? 'लेंगे' : 'लेंगी');
export interface Call {
  state: CallState; doses: CallDose[]; index: number; unclear: number; silences: number;
  /** we've established the dose is not yet taken, so "haan" now means "I'll take it" */
  notTaken: boolean;
  boxChecked: boolean; lastLine: string;
}
export type CallEvent =
  /** `opening` replaces the greeting when she is already there, and the dose is asked about as overdue */
  | { type: 'answer'; opening?: string }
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
  | { type: 'incident'; doseId: string; kind: 'forgot' | 'unsure' }
  | { type: 'end' };

const ANCHORS_HI: Record<string, string> = {
  breakfast: 'नाश्ते के बाद वाली', lunch: 'दोपहर के खाने के बाद वाली', dinner: 'रात के खाने के बाद वाली', bath: 'नहाने के बाद वाली',
  wake: 'सुबह उठने के बाद वाली', prayer: 'पूजा के बाद वाली', sleep: 'सोने से पहले वाली',
};
const ANCHORS_EN: Record<string, string> = {
  breakfast: 'after breakfast', lunch: 'after lunch', dinner: 'after dinner', bath: 'after your bath',
  wake: 'after waking up', prayer: 'after prayer', sleep: 'before sleep',
};
const ANCHORS_KN: Record<string, string> = {
  breakfast: 'ತಿಂಡಿ ಆದ ಮೇಲಿನ', lunch: 'ಮಧ್ಯಾಹ್ನದ ಊಟ ಆದ ಮೇಲಿನ', dinner: 'ರಾತ್ರಿ ಊಟ ಆದ ಮೇಲಿನ', bath: 'ಸ್ನಾನ ಆದ ಮೇಲಿನ',
  wake: 'ಬೆಳಿಗ್ಗೆ ಎದ್ದ ಮೇಲಿನ', prayer: 'ಪೂಜೆ ಆದ ಮೇಲಿನ', sleep: 'ಮಲಗುವ ಮುಂಚಿನ',
};
// Kannada phrases here have not been reviewed by a native speaker.
const BEFORE_HI: Record<string, string> = {
  breakfast: 'नाश्ते से पहले वाली', lunch: 'दोपहर के खाने से पहले वाली', dinner: 'रात के खाने से पहले वाली',
};
const BEFORE_EN: Record<string, string> = { breakfast: 'before breakfast', lunch: 'before lunch', dinner: 'before dinner' };
const BEFORE_KN: Record<string, string> = {
  breakfast: 'ತಿಂಡಿಗೆ ಮುಂಚಿನ', lunch: 'ಮಧ್ಯಾಹ್ನದ ಊಟಕ್ಕೆ ಮುಂಚಿನ', dinner: 'ರಾತ್ರಿ ಊಟಕ್ಕೆ ಮುಂಚಿನ',
};
/** `food` is what the family entered for the slot; without it the phrase says "after ..." as before. */
export const anchorPhrase = (anchor: string, lang: Elder['language'] = 'hi-IN', food?: 'before' | 'after' | 'empty') => {
  if (food === 'empty') {
    const wake = anchor === 'wake';
    if (lang === 'kn-IN') return wake ? 'ಬೆಳಿಗ್ಗೆ ಖಾಲಿ ಹೊಟ್ಟೆಯ' : 'ಖಾಲಿ ಹೊಟ್ಟೆಯ';
    if (lang === 'en-IN') return wake ? 'on an empty stomach after waking up' : 'on an empty stomach';
    return wake ? 'सुबह खाली पेट वाली' : 'खाली पेट वाली';
  }
  if (food === 'before') {
    const phrase = (lang === 'kn-IN' ? BEFORE_KN : lang === 'en-IN' ? BEFORE_EN : BEFORE_HI)[anchor];
    if (phrase) return phrase;
  }
  return (lang === 'kn-IN' ? ANCHORS_KN : lang === 'en-IN' ? ANCHORS_EN : ANCHORS_HI)[anchor] ?? '';
};
export const PURPOSE_LABEL: Record<string, string> = { sugar: 'Sugar', bp: 'BP', heart: 'Dil', thyroid: 'Thyroid', vitamin: 'Vitamin' };
export const PURPOSE_LABEL_HI: Record<string, string> = { sugar: 'शुगर', bp: 'बीपी', heart: 'दिल', thyroid: 'थायरॉइड', vitamin: 'विटामिन' };
export const PURPOSE_LABEL_EN: Record<string, string> = { sugar: 'Sugar', bp: 'BP', heart: 'Heart', thyroid: 'Thyroid', vitamin: 'Vitamin' };
export const PURPOSE_LABEL_KN: Record<string, string> = { sugar: 'ಶುಗರ್', bp: 'ಬಿಪಿ', heart: 'ಹೃದಯದ', thyroid: 'ಥೈರಾಯ್ಡ್', vitamin: 'ವಿಟಮಿನ್' };

export const startCall = (doses: CallDose[]): Call =>
  ({ state: 'RINGING', doses, index: 0, unclear: 0, silences: 0, notTaken: false, boxChecked: false, lastLine: '' });

const PART_HI: Record<string, string> = { subah: 'सुबह', dopahar: 'दोपहर', shaam: 'शाम', raat: 'रात' };
export const PART_EN: Record<string, string> = { subah: 'morning', dopahar: 'afternoon', shaam: 'evening', raat: 'night' };
const PART_KN: Record<string, string> = { subah: 'ಬೆಳಗಿನ', dopahar: 'ಮಧ್ಯಾಹ್ನದ', shaam: 'ಸಂಜೆಯ', raat: 'ರಾತ್ರಿಯ' };
const unitHi = (u: CallDose['unit'], plural = false) =>
  u === 'goli' ? (plural ? 'गोलियां' : 'गोली') : 'कैप्सूल';
const unitEn = (u: CallDose['unit'], plural = false) =>
  u === 'goli' ? (plural ? 'tablets' : 'tablet') : (plural ? 'capsules' : 'capsule');
const unitKn = (u: CallDose['unit'], plural = false) =>
  u === 'goli' ? (plural ? 'ಮಾತ್ರೆಗಳು' : 'ಮಾತ್ರೆ') : (plural ? 'ಕ್ಯಾಪ್ಸೂಲ್‌ಗಳು' : 'ಕ್ಯಾಪ್ಸೂಲ್');
const taken = (d: CallDose) => (d.unit === 'capsule' ? 'ले लिया' : 'ले ली');
const shortAsk = (d: CallDose, lang: Elder['language'] = 'hi-IN') =>
  lang === 'kn-IN' ? 'ತೆಗೆದುಕೊಂಡಿರಾ?' : lang === 'en-IN' ? 'Have you taken it?' : d.unit === 'capsule' ? 'ले लिया आपने?' : 'ले ली आपने?';
const dawaiName = (d: CallDose, lang: Elder['language'] = 'hi-IN') => {
  if (lang === 'kn-IN') return /ಮೇಲಿನ|ಮುಂಚಿನ|ಹೊಟ್ಟೆಯ/.test(d.name) || !d.anchorPhrase ? d.name : `${d.anchorPhrase} ${d.name}`;
  if (lang === 'en-IN') return d.anchorPhrase ? `${d.name} ${d.anchorPhrase}` : d.name;
  const name = toDevanagari(d.name);
  return /वाली|वाले/.test(name) || /\bwal[ie]\b/i.test(d.name) || !d.anchorPhrase ? name : `${d.anchorPhrase} ${name}`;
};
export const describePill = (m: Medicine, name = m.description, lang: Elder['language'] = 'hi-IN') =>
  lang === 'kn-IN'
    ? `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ${m.unit === 'capsule' ? 'ಕ್ಯಾಪ್ಸೂಲ್' : 'ಮಾತ್ರೆ'} ${name} ಆಗಿದೆ.`
    : lang === 'en-IN'
      ? `The ${PURPOSE_LABEL_EN[m.purpose] ?? m.name} ${m.unit === 'capsule' ? 'capsule' : 'tablet'} is ${name}.`
      : `${PURPOSE_LABEL_HI[m.purpose] ?? toDevanagari(m.name)} की दवाई ${toDevanagari(name)} है।`;

function askDosePrompt(d: CallDose, elder: string, lang: Elder['language'], initial: boolean, gender?: Elder['gender'], late = false): string {
  const kn = lang === 'kn-IN';
  const en = lang === 'en-IN';
  const name = dawaiName(d, lang);

  if (d.promised?.kind === 'callback' || (!d.followUp && d.callbacks > 0)) {
    const minutes = d.promised?.minutes;
    if (kn) {
      const when = minutes === 30 ? 'ಅರ್ಧ ಗಂಟೆ ನಂತರ' : minutes === 60 ? 'ಒಂದು ಗಂಟೆ ನಂತರ' : minutes ? `${minutes} ನಿಮಿಷದ ನಂತರ` : 'ಆಮೇಲೆ';
      return `${elder}, ನೀವು ${when} ${name} ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ ಎಂದು ಹೇಳಿದ್ದೀರಿ. ಈಗ ತೆಗೆದುಕೊಂಡಿರಾ?`;
    }
    if (en) {
      const when = minutes === 30 ? 'in half an hour' : minutes === 60 ? 'in one hour' : minutes ? `in ${minutes} minute${minutes === 1 ? '' : 's'}` : 'later';
      return `${elder}, you said you would take ${name} ${when}. Have you taken it now?`;
    }
    const when = minutes === 30 ? 'आधे घंटे बाद' : minutes === 60 ? 'एक घंटे बाद' : minutes ? `${minutes} मिनट बाद` : 'बाद में';
    const pillPhrase = /(?:गोली|कैप्सूल|दवाई|दवा)$/.test(name) ? name : `${name} की दवाई`;
    return `${elder}, आपने कहा था ${when} ${pillPhrase} ${willTakeHi(gender)}। क्या अब ${taken(d)}?`;
  }

  if (d.followUp) {
    if (kn) return `${elder}, ನೀವು ${name} ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ ಎಂದು ಹೇಳಿದ್ದೀರಿ. ತೆಗೆದುಕೊಂಡಿರಾ?`;
    if (en) return `${elder}, you said you would take ${name} now. Have you taken it?`;
    return `${elder}, आपने कहा था कि आप ${name} अभी ${willTakeHi(gender)}। क्या आपने ${taken(d)}?`;
  }

  // Asked some time after it was due: "it is time" would no longer be true.
  if (late && !kn) return en ? `Have you taken your ${name}?` : `क्या आपने ${name} ${taken(d)}?`;
  if (kn) return initial ? `${elder}, ${name} ಸಮಯವಾಗಿದೆ. ${shortAsk(d, lang)}` : `ಈಗ ${name} ಸಮಯ. ${shortAsk(d, lang)}`;
  if (en) return initial ? `${elder}, it is time for your ${name}. ${shortAsk(d, lang)}` : `Now it is time for your ${name}. ${shortAsk(d, lang)}`;
  return initial ? `${name} का समय हो गया है। ${shortAsk(d, lang)}` : `अब ${name} का समय है। ${shortAsk(d, lang)}`;
}

export function transition(call: Call, event: CallEvent, ctx: CallContext): { call: Call; effects: CallEffect[] } {
  const c: Call = { ...call, doses: call.doses };
  const effects: CallEffect[] = [];
  const lang = ctx.language ?? 'hi-IN';
  const kn = lang === 'kn-IN';
  const en = lang === 'en-IN';
  const elder = kn || en ? ctx.elder : toDevanagari(ctx.elder);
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
    ask('WAIT_REPLY', askDosePrompt(dose(), elder, lang, false, ctx.gender));
  };

  const markTaken = () => {
    log('taken');
    say(kn ? `ತುಂಬಾ ಒಳ್ಳೆಯದು, ${elder}.` : en ? `Very good, ${elder}.` : `बहुत अच्छा, ${elder}।`);
    const d = dose();
    if (d.stock - 1 <= LOW_STOCK) {
      c.unclear = 0;
      const stockPrompt = kn
        ? (ctx.canTakePhotos ? 'ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಪಟ್ಟಿಯ ಫೋಟೋ ಕಳುಹಿಸಿ.' : `ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಎಷ್ಟು ${unitKn(d.unit, true)} ಉಳಿದಿವೆ?`)
        : en
          ? (ctx.canTakePhotos ? 'Medicine stock is low. Please send a photo of the strip.' : `Medicine stock is low. How many ${unitEn(d.unit, true)} are left?`)
          : (ctx.canTakePhotos ? 'दवाई कम है। स्ट्रिप की फोटो भेज दीजिए।' : `दवाई कम है। कितनी ${unitHi(d.unit, true)} बची हैं?`);
      ask('STOCK_ASK', stockPrompt);
    } else next('DONE');
  };

  const later = (minutes = DEFAULT_CALLBACK_MIN) => {
    if (dose().callbacks >= MAX_CALLBACKS) {
      say(kn ? 'ಎರಡು ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ.' : en ? 'I have reminded you twice already.' : 'आज यह दवाई दो बार टल चुकी है।');
      say(kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : en ? `I will let ${ctx.familyName} know.` : `मैं ${ctx.familyName} को बता देती हूँ।`);
      log('missed', 'Postponed more than twice');
      alert('missed');
      next('MISSED');
      return;
    }
    effects.push({ type: 'callback', doseId: dose().doseId, minutes });
    say(kn
      ? `ಸರಿ, ${minutes === 30 ? 'ಅರ್ಧ ಗಂಟೆ' : minutes === 60 ? 'ಒಂದು ಗಂಟೆ' : `${minutes} ನಿಮಿಷ`} ನಂತರ ನೆನಪಿಸುತ್ತೇನೆ.`
      : en
        ? `Okay, I will remind you in ${minutes === 30 ? 'half an hour' : minutes === 60 ? 'one hour' : `${minutes} minute${minutes === 1 ? '' : 's'}`}.`
        : `ठीक है, ${minutes === 30 ? 'आधे घंटे' : minutes === 60 ? 'एक घंटे' : `${minutes} मिनट`} बाद याद दिलाऊंगी।`);
    next('CALLBACK_SCHEDULED');
  };

  /** She doesn't know whether she took it: no instruction, the family decides. */
  const unsure = () => {
    log('unsure');
    effects.push({ type: 'consult', doseId: dose().doseId, reason: 'unsure' });
    say(`${kn ? 'ಪರವಾಗಿಲ್ಲ.' : en ? 'That is okay.' : 'कोई बात नहीं।'} ${holdDoseLine(ctx.language ?? 'hi-IN')}`);
    say(kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ, ಏನು ಮಾಡಬೇಕು ಎಂದು ಅವರು ಹೇಳುತ್ತಾರೆ.` : en ? `I am telling ${ctx.familyName} now, and they will tell you what to do.` : `मैं ${ctx.familyName} को बता रही हूँ, वे बताएंगे क्या करना है।`);
    next('UNSURE');
  };

  /**
   * She will take it now. Inside the doctor's window: remind, and check back in 10 minutes.
   * Too late: say nothing about taking it and ask the family.
   */
  const remindNow = (line: string) => {
    const d = dose();
    if (ctx.now > d.deadline) {
      say(kn ? 'ನಿಲ್ಲಿ.' : en ? 'Please wait.' : 'अभी थोड़ा रुकिए।');
      say(kn ? `ಇದರ ಸಮಯ ಮೀರಿದೆ, ಆದ್ದರಿಂದ ನಾನು ${ctx.familyName} ಅವರನ್ನು ಕೇಳಿ ಹೇಳುತ್ತೇನೆ.` : en ? `The window for this dose has passed, so I will ask ${ctx.familyName} and let you know.` : `इसका समय निकल गया है, इसलिए मैं ${ctx.familyName} से पूछ कर बताती हूँ।`);
      log('missed', `Not taken by ${new Date(d.deadline).toTimeString().slice(0, 5)}; family asked`);
      effects.push({ type: 'consult', doseId: d.doseId, reason: 'late' });
      next('MISSED');
      return;
    }
    if (d.followUps >= MAX_FOLLOW_UPS) {
      say(kn ? `ನಾನು ${d.followUps + 1} ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ.` : en ? `I have reminded you ${d.followUps + 1} times.` : 'आज यह दवाई अभी तक नहीं हो पाई है।');
      say(kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : en ? `I will let ${ctx.familyName} know.` : `मैं ${ctx.familyName} को बता देती हूँ।`);
      log('missed', `Not taken after ${d.followUps + 1} reminders`);
      alert('missed');
      next('MISSED');
      return;
    }
    say(line);
    say(kn ? `ನಾನು ${FOLLOW_UP_MIN} ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` : en ? `I will check back in ${FOLLOW_UP_MIN} minutes.` : `मैं ${FOLLOW_UP_MIN} मिनट बाद पूछूंगी।`);
    effects.push({ type: 'follow_up', doseId: d.doseId, minutes: FOLLOW_UP_MIN });
    next('CALLBACK_SCHEDULED');
  };

  /** An unclear or noisy reply never counts as confirmation. */
  const unclear = () => {
    c.unclear++;
    if (c.unclear === 1) say(kn ? 'ಕೇಳಿಸಲಿಲ್ಲ, ದಯವಿಟ್ಟು ಮತ್ತೆ ಹೇಳಿ?' : en ? "I couldn't hear you, could you say that again?" : 'सुनाई नहीं दिया, फिर से बोलिए?');
    else if (c.unclear === 2) {
      say(kn ? 'ಟಿವಿ ಸ್ವಲ್ಪ ಕಡಿಮೆ ಮಾಡಿ.' : en ? 'Please lower the TV volume a little.' : 'शायद आस-पास थोड़ा शोर है। मैं फिर से धीरे बोलती हूँ।');
      say(c.lastLine, true);
    } else {
      log('unclear');
      alert('unclear');
      say(kn ? `ಪರವಾಗಿಲ್ಲ. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : en ? `No problem. I will let ${ctx.familyName} know.` : `कोई बात नहीं। मैं ${ctx.familyName} को बता देती हूँ।`);
      next('UNCLEAR');
    }
  };

  if (event.type === 'answer') {
    if (c.state !== 'RINGING') return { call: c, effects };
    c.state = 'GREETING';
    say(event.opening ?? (kn ? `ನಮಸ್ಕಾರ ${elder}.` : en ? `Namaste ${elder}.` : `नमस्ते ${elder}।`));
    c.state = 'ASK';
    ask('WAIT_REPLY', askDosePrompt(dose(), elder, lang, true, ctx.gender, event.opening !== undefined));
    return { call: c, effects };
  }
  if (c.state === 'RINGING' || FINAL_STATES.includes(c.state)) return { call: c, effects };

  if (event.type === 'photo') {
    if (c.state === 'STOCK_ASK') { say(kn ? 'ಫೋಟೋ ಸಿಕ್ಕಿತು. ಧನ್ಯವಾದಗಳು.' : en ? 'Photo received. Thank you.' : 'फोटो मिल गई। धन्यवाद।'); next('DONE'); }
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
    const unit = kn ? unitKn(dose().unit, true) : en ? unitEn(dose().unit, true) : unitHi(dose().unit, true);
    if (number !== null && !lowConfidence) {
      effects.push({ type: 'stock_count', medicineId: dose().medicineId, count: number });
      say(kn ? `ಸರಿ, ${number} ${unit}. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ಹೇಳುತ್ತೇನೆ.` : en ? `Okay, ${number} ${unit}. I will tell ${ctx.familyName}.` : `ठीक है, ${number} ${unit}। मैं ${ctx.familyName} को बताती हूँ।`);
      next('DONE');
    } else if (!ctx.canTakePhotos && ++c.unclear < 2) {
      say(kn ? `ಎಷ್ಟು ${unit} ಉಳಿದಿವೆ?` : en ? `How many ${unit} are left?` : `कितनी ${unit} बची हैं?`);
    } else next('DONE');
    return { call: c, effects };
  }

  if (intent.intent === 'REPEAT') { say(c.lastLine, true); return { call: c, effects }; }
  if (lowConfidence) { unclear(); return { call: c, effects }; }

  if (intent.intent === 'WHICH_PILL') {
    const med = ctx.medicines.find((m) => m.purpose === intent.extracted.purpose);
    const current = ctx.medicines.find((m) => m.id === dose().medicineId)!;
    say(describePill(med ?? current, !med || med.id === current.id ? dose().name : med.description, lang));
    say(c.state === 'WAIT_REPLY' ? shortAsk(dose(), lang) : c.lastLine);
    return { call: c, effects };
  }

  if (c.state === 'BOX_CHECK') {
    // Still in the box means not taken. Anything else stays unsure: never prompt another dose.
    const inBox = yesNo === 'yes' || (kn && !!findPhrase(normalize(text), ['ಇದೆ', 'ide']));
    if (inBox && intent.intent !== 'UNSURE') remindNow(kn ? 'ಹಾಗಾದರೆ ಇನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'Then you have not taken it yet. Please take it now.' : 'तो अभी तक नहीं ली। अभी ले लीजिए।');
    else unsure();
    return { call: c, effects };
  }

  if (intent.intent === 'STOCK_OUT') {
    effects.push({ type: 'stock_out', medicineId: dose().medicineId });
    say(kn ? `ಸರಿ. ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` : en ? `Okay. I will let ${ctx.familyName} know.` : `ठीक है। मैं ${ctx.familyName} को बताती हूँ।`);
    log('missed', 'Out of stock');
    alert('stock_out');
    next('MISSED');
  } else if (intent.intent === 'UNSURE') {
    // A pill-box check is only safe for low-risk medicines; otherwise the family decides straight away.
    if (c.boxChecked || dose().highRisk) unsure();
    else {
      c.boxChecked = true;
      // The family hears about the doubt now, not only if the box check fails.
      effects.push({ type: 'incident', doseId: dose().doseId, kind: 'unsure' });
      say(`${holdDoseLine(ctx.language ?? 'hi-IN')} ${kn ? `ನಾನು ${ctx.familyName} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` : en ? `I am letting ${ctx.familyName} know.` : `मैं ${ctx.familyName} को बता रही हूँ।`}`);
      ask(
        'BOX_CHECK',
        kn
          ? `ಪರವಾಗಿಲ್ಲ. ನಿಮ್ಮ ಮಾತ್ರೆ ಪೆಟ್ಟಿಗೆ ನೋಡಿ. ಇವತ್ತಿನ ${PART_KN[dose().partOfDay] ?? ''} ${unitKn(dose().unit)} ಇನ್ನೂ ಇದೆಯಾ?`
          : en
            ? `No problem. Please check your medicine box. Is today's ${PART_EN[dose().partOfDay] ?? ''} ${unitEn(dose().unit)} still there?`
            : `कोई बात नहीं। अपना दवाई का डिब्बा देखिए। आज ${PART_HI[dose().partOfDay] ?? ''} ${dose().unit === 'capsule' ? 'वाला' : 'वाली'} ${unitHi(dose().unit)} डिब्बे में अभी भी ${dose().unit === 'capsule' ? 'रखा' : 'रखी'} है?`,
      );
    }
  } else if (intent.intent === 'FORGOT') {
    effects.push({ type: 'incident', doseId: dose().doseId, kind: 'forgot' });
    remindNow(kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'No problem. Please take it now.' : 'कोई बात नहीं। अभी ले लीजिए।');
  } else if (intent.intent === 'LATER') later(intent.extracted.minutes);
  else if (c.state === 'CONFIRM') {
    if (yesNo === 'no' || intent.intent === 'NOT_TAKEN') remindNow(kn ? 'ಸರಿ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'Okay. Please take it now.' : 'ठीक है। अभी ले लीजिए।');
    else if (intent.intent === 'TAKING_NOW') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'Okay, please take it.' : 'ठीक है, ले लीजिए।');
    else if (yesNo === 'yes' || intent.intent === 'TAKEN') markTaken();
    else unclear();
  } else if (intent.intent === 'TAKING_NOW' || intent.intent === 'OK') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'Okay, please take it.' : 'ठीक है, ले लीजिए।');
  else if (intent.intent === 'TAKEN' && (intent.explicit || !c.notTaken)) {
    ask(
      'CONFIRM',
      kn
        ? `ಹಾಗಾದರೆ ನೀವು ${unitKn(dose().unit)} ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ, ಹೌದಾ?`
        : en
          ? `So you have taken the ${unitEn(dose().unit)}, right?`
          : `तो आपने ${unitHi(dose().unit)} ${taken(dose())} है ना?`,
    );
  } else if (c.notTaken && yesNo === 'yes') remindNow(kn ? 'ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'Okay, please take it.' : 'ठीक है, ले लीजिए।');
  else if (intent.intent === 'NOT_TAKEN') {
    // At a 10-minute check, "no" means remind again; at the first reminder, ask once whether she'll take it.
    if (c.notTaken || dose().followUp) remindNow(kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.' : en ? 'No problem. Please take it now.' : 'कोई बात नहीं। अभी ले लीजिए।');
    else { c.notTaken = true; ask('WAIT_REPLY', kn ? 'ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೀರಾ?' : en ? 'No problem. Will you take it now?' : `कोई बात नहीं। अभी ले ${willTakeHi(ctx.gender)}?`); }
  } else {
    effects.push({ type: 'deliberate', text });
    c.unclear++;
    if (c.unclear > 2) { c.unclear = 2; unclear(); }
  }
  return { call: c, effects };
}
