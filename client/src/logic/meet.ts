/**
 * The short conversation at the end of registration: Saathi introduces itself and
 * checks the key facts with the elder, in their language. Anything she says is wrong
 * is flagged for the family; Saathi corrects nothing itself except what to call her.
 */
import { PURPOSE_LABEL, PURPOSE_LABEL_KN } from './doseCall';
import { parseYesNo } from './intents';
import { spokenTime } from './learning';
import { findPhrase, normalize, tokens } from './normalize';
import { partOfDay } from './time';
import type { Elder, MeetResult, ProtectedItem } from '../store/types';

export type MeetStep = 'name' | 'askName' | 'addressAs' | 'askAddress' | 'medicines' | 'storage' | 'done';
export interface MeetState { step: MeetStep; retried: boolean; flags: string[]; addressAs: string; lines: MeetResult['lines'] }
export interface MeetTurn { state: MeetState; say: string[] }
/** Steps that expect a yes or no; the others expect a name. */
export const YES_NO_STEPS: MeetStep[] = ['name', 'addressAs', 'medicines', 'storage'];

const PART_HI: Record<string, string> = { subah: 'Subah', dopahar: 'Dopahar', shaam: 'Shaam', raat: 'Raat' };
const PART_EN: Record<string, string> = { subah: 'morning', dopahar: 'afternoon', shaam: 'evening', raat: 'night' };
const PART_KN: Record<string, string> = { subah: 'ಬೆಳಿಗ್ಗೆ', dopahar: 'ಮಧ್ಯಾಹ್ನ', shaam: 'ಸಂಜೆ', raat: 'ರಾತ್ರಿ' };
const clockEn = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`; };
const toLang = (lang: Elder['language'] | boolean): Elder['language'] => (lang === true ? 'en-IN' : lang === false ? 'hi-IN' : lang);

/** "Subah 9 baje: BP ki chhoti safed gol goli aur Sugar ki lambi safed goli." */
export function scheduleLine(p: ProtectedItem, langOrEn: Elder['language'] | boolean): string {
  const lang = toLang(langOrEn);
  const times = [...new Set(p.medicines.flatMap((m) => m.schedule.map((s) => s.time)))].sort();
  return times.map((t) => {
    const meds = p.medicines.filter((m) => m.schedule.some((s) => s.time === t));
    if (lang === 'en-IN') return `In the ${PART_EN[partOfDay(t)]} at ${clockEn(t)}: ${meds.map((m) => `the ${m.name} ${m.unit === 'goli' ? 'tablet' : 'capsule'}`).join(' and ')}.`;
    if (lang === 'kn-IN') return `${PART_KN[partOfDay(t)]} ${spokenTime(t, 'kn-IN')}: ${meds.map((m) => `${PURPOSE_LABEL_KN[m.purpose] ?? m.name} ${m.description}`).join(' ಮತ್ತು ')}.`;
    // These registration lines are Roman Hindi, so the time must be too.
    return `${PART_HI[partOfDay(t)]} ${spokenTime(t).replace('बजे', 'baje')}: ${meds.map((m) => `${PURPOSE_LABEL[m.purpose] ?? m.name} ki ${m.description}`).join(' aur ')}.`;
  }).join(' ');
}

/** "rasoi ki almari mein", or each place when they differ. Empty when no place was given. */
export function storageLine(p: ProtectedItem, langOrEn: Elder['language'] | boolean): string {
  const lang = toLang(langOrEn);
  const kept = p.medicines.filter((m) => m.storage?.trim());
  if (!kept.length) return '';
  const places = [...new Set(kept.map((m) => m.storage!.trim()))];
  if (places.length === 1 && kept.length === p.medicines.length) {
    if (lang === 'en-IN') return `in the ${places[0]}`;
    if (lang === 'kn-IN') return `${places[0]} ನಲ್ಲಿ`;
    return `${places[0]} mein`;
  }
  return places.map((place) => {
    const names = kept.filter((m) => m.storage!.trim() === place).map((m) => (lang === 'en-IN' ? m.name : (lang === 'kn-IN' ? PURPOSE_LABEL_KN[m.purpose] : PURPOSE_LABEL[m.purpose]) ?? m.name));
    if (lang === 'en-IN') return `the ${names.join(' and ')} medicine in the ${place}`;
    if (lang === 'kn-IN') return `${names.join(' ಮತ್ತು ')} ಮಾತ್ರೆ ${place} ನಲ್ಲಿ`;
    return `${names.join(' aur ')} ki dawai ${place} mein`;
  }).join(lang === 'en-IN' ? ', and ' : lang === 'kn-IN' ? ', ಮತ್ತು ' : ', aur ');
}

export function phrases(p: ProtectedItem, addressAs: string) {
  const lang = p.elder.language;
  const g = (female: string, male: string) => (p.elder.gender === 'male' ? male : female);
  const n = p.medicines.length;
  const places = storageLine(p, lang);
  if (lang === 'en-IN') {
    return {
      intro: 'Namaste! I am Saathi. You can call me beta.',
      name: `Is your name ${p.elder.name}?`, askName: 'Sorry. What is your name?', gotName: 'Thank you. I will tell your family.',
      addressAs: `May I call you ${addressAs}?`, askAddress: 'What should I call you?', gotAddress: (a: string) => `All right, I will call you ${a}.`,
      medicines: `You take ${n === 1 ? 'one medicine' : `${n} medicines`}. ${scheduleLine(p, lang)} Is that right?`,
      storage: places ? `Your medicines are kept ${places}. Is that right?` : '',
      yes: 'Good.', noted: 'No problem. I will ask your family to correct it.', retry: "Sorry, I didn't catch that. Please say yes or no.",
      closing: `${addressAs}, I will learn about your day and help you take your medicines on time, as best I can. Whenever you need me, just say Saathi, or beta.`,
    };
  }
  if (lang === 'kn-IN') {
    return {
      intro: 'ನಮಸ್ಕಾರ! ನಾನು ಸಾಥಿ. ನೀವು ನನ್ನನ್ನು ಮಗು ಅಥವಾ ಸಾಥಿ ಎಂದು ಕರೆಯಬಹುದು.',
      name: `ನಿಮ್ಮ ಹೆಸರು ${p.elder.name} ಹೌದಾ?`, askName: 'ಕ್ಷಮಿಸಿ. ನಿಮ್ಮ ಹೆಸರು ಏನು?', gotName: 'ಧನ್ಯವಾದಗಳು. ನಾನು ನಿಮ್ಮ ಕುಟುಂಬದವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.',
      addressAs: `ನಾನು ನಿಮ್ಮನ್ನು ${addressAs} ಎಂದು ಕರೆಯಬಹುದಾ?`, askAddress: 'ಹಾಗಾದರೆ ನಾನು ನಿಮ್ಮನ್ನು ಏನೆಂದು ಕರೆಯಲಿ?', gotAddress: (a: string) => `ಸರಿ, ನಾನು ನಿಮ್ಮನ್ನು ${a} ಎಂದು ಕರೆಯುತ್ತೇನೆ.`,
      medicines: `ನೀವು ${n === 1 ? 'ಒಂದು ಮಾತ್ರೆ' : `${n} ಮಾತ್ರೆಗಳು`} ತೆಗೆದುಕೊಳ್ಳುತ್ತೀರಿ. ${scheduleLine(p, lang)} ಸರಿನಾ?`,
      storage: places ? `ನಿಮ್ಮ ಮಾತ್ರೆಗಳನ್ನು ${places} ಇಡಲಾಗಿದೆ. ಸರಿನಾ?` : '',
      yes: 'ಸರಿ, ಒಳ್ಳೆಯದು.', noted: 'ಪರವಾಗಿಲ್ಲ. ನಾನು ನಿಮ್ಮ ಕುಟುಂಬದವರಿಗೆ ಹೇಳಿ ಸರಿಪಡಿಸುತ್ತೇನೆ.', retry: 'ಕೇಳಿಸಲಿಲ್ಲ. ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ?',
      closing: `${addressAs}, ನಾನು ನಿಮ್ಮ ದಿನಚರಿಯನ್ನು ಕಲಿತು, ಸಮಯಕ್ಕೆ ಸರಿಯಾಗಿ ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಲು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ. ನಿಮಗೆ ಯಾವಾಗ ಬೇಕಾದರೂ ಸಾಥಿ ಎಂದು ಕರೆಯಿರಿ.`,
    };
  }
  return {
    intro: `Namaste! Main Saathi hoon. Aap mujhe beta bula ${g('sakti', 'sakte')} hain.`,
    name: `Kya aapka naam ${p.elder.name} hai?`, askName: 'Maaf kijiye. Aapka naam kya hai?', gotName: 'Dhanyavaad. Main aapke parivaar ko bata doongi.',
    addressAs: `Kya main aapko ${addressAs} bulaun?`, askAddress: 'Toh main aapko kya bulaun?', gotAddress: (a: string) => `Theek hai, main aapko ${a} bulaungi.`,
    medicines: `Aap ${n === 1 ? 'ek dawai' : `${n} dawaiyan`} ${g('leti', 'lete')} hain. ${scheduleLine(p, lang)} Sahi?`,
    storage: places ? `Aapki dawaiyan ${places} rakhi hain. Sahi?` : '',
    yes: 'Accha.', noted: 'Koi baat nahi. Main aapke parivaar se theek karwa leti hoon.', retry: 'Sunai nahi diya. Haan ya nahi boliye?',
    closing: `${addressAs}, main aapke baare mein seekhungi, aur dawai lene mein aapki poori madad karungi. Jab bhi baat karni ho, Saathi ya beta boliye.`,
  };
}

const FILLER = new Set([
  'mera', 'meri', 'naam', 'nam', 'hai', 'main', 'mujhe', 'aap', 'bulaiye', 'bulao', 'bula', 'bulana', 'sakti', 'sakte', 'ho', 'hain', 'kahiye', 'kaho', 'bas', 'toh', 'my', 'name', 'is', 'call', 'me', 'you', 'can', 'just', 'please', 'its', 'it',
  'ನನ್ನ', 'ಹೆಸರು', 'ನಾನು', 'ನನ್ನನ್ನು', 'ನೀವು', 'ಎಂದು', 'ಕರೆಯಿರಿ', 'ಕರಿ', 'ಹೇಳಿ', 'ಬರಿ', 'ಇದೆ', 'ಆಗಿದೆ', 'nanna', 'hesaru', 'naanu', 'nannannu', 'neevu', 'endu', 'kareyiri', 'kari',
]);
/** "Mera naam Kamla hai" -> "Kamla" */
export function cleanAnswer(text: string): string {
  return tokens(text).filter((w) => !FILLER.has(w)).slice(0, 4).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function yesNo(text: string): 'yes' | 'no' | null {
  const norm = normalize(text);
  if (findPhrase(norm, ['wrong', 'galat', 'ತಪ್ಪು', 'ಸರಿ ಇಲ್ಲ', 'tappu', 'sari illa'])) return 'no';
  if (findPhrase(norm, ['right', 'yep', 'sure', 'of course', 'bilkul', 'ಸರಿ', 'ಸರಿ ಇದೆ', 'ಖಂಡಿತ', 'sari', 'sari ide', 'khandita'])) return 'yes';
  return parseYesNo(text);
}

export function meetStart(p: ProtectedItem): MeetTurn {
  const t = phrases(p, p.elder.addressAs);
  const say = [t.intro, t.name];
  return { state: { step: 'name', retried: false, flags: [], addressAs: p.elder.addressAs, lines: say.map((text) => ({ who: 'saathi', text })) }, say };
}

/** Her reply to the current question. */
export function meetReply(p: ProtectedItem, s: MeetState, text: string): MeetTurn {
  const state: MeetState = { ...s, flags: [...s.flags], lines: [...s.lines, { who: 'elder', text }] };
  const say: string[] = [];
  const t = () => phrases(p, state.addressAs);
  const go = (step: MeetStep) => {
    state.step = step;
    state.retried = false;
    if (step === 'storage' && !t().storage) return go('done');
    if (step === 'done') say.push(t().closing);
    else if (step === 'addressAs') say.push(t().addressAs);
    else if (step === 'medicines') say.push(t().medicines);
    else if (step === 'storage') say.push(t().storage);
  };
  const nextOf: Partial<Record<MeetStep, MeetStep>> = { name: 'addressAs', addressAs: 'medicines', medicines: 'storage', storage: 'done' };
  const flagFor: Partial<Record<MeetStep, string>> = {
    name: `Did not confirm the name "${p.elder.name}"`, medicines: 'Said the medicines or their times are not right: please check the Medicines step',
    storage: 'Said the medicines are not kept where the registration says',
  };

  if (s.step === 'askName') {
    const name = cleanAnswer(text);
    state.flags.push(name ? `Says the name is "${name}", not "${p.elder.name}"` : `Did not confirm the name "${p.elder.name}"`);
    say.push(t().gotName);
    go('addressAs');
  } else if (s.step === 'askAddress') {
    const name = cleanAnswer(text);
    if (name) { state.addressAs = name; say.push(t().gotAddress(name)); }
    go('medicines');
  } else if (YES_NO_STEPS.includes(s.step)) {
    const answer = yesNo(text);
    if (answer === null && !s.retried) { state.retried = true; say.push(t().retry); }
    else if (answer === 'yes') { say.push(t().yes); go(nextOf[s.step]!); }
    else if (s.step === 'name' && answer === 'no') { state.step = 'askName'; say.push(t().askName); }
    else if (s.step === 'addressAs' && answer === 'no') { state.step = 'askAddress'; say.push(t().askAddress); }
    else {
      state.flags.push(answer === null ? `${flagFor[s.step] ?? 'No clear answer'} (no clear answer)` : flagFor[s.step] ?? 'Said something is not right');
      if (s.step === 'medicines' || s.step === 'storage') say.push(t().noted);
      go(nextOf[s.step]!);
    }
  }
  state.lines.push(...say.map((line) => ({ who: 'saathi' as const, text: line })));
  return { state, say };
}
