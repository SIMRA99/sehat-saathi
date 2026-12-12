import { SELF_HARM } from './distress';
import { toDevanagari } from './normalize';
import { clockText, dateKey } from './time';
import type { Dose, Elder, ProtectedItem } from '../store/types';

export const CHECKBACK_MIN = 15;
export const WATCH_ACK_MIN = 10;
export const REASSURE_MS = 30_000;
export const REASSURANCE = (elder: string, lang: Elder['language'] = 'hi-IN') =>
  lang === 'kn-IN'
    ? `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ${elder}. 108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.`
    : lang === 'en-IN'
      ? `I am right here, ${elder}. Please call 108 or 112.`
      : `मैं यहीं हूँ, ${toDevanagari(elder)}। 108 या 112 पर फ़ोन कीजिए।`;

const pick = (lang: Elder['language'], hi: string, en: string, kn: string) => (lang === 'kn-IN' ? kn : lang === 'en-IN' ? en : hi);

/** Said again while the emergency lasts, once Saathi has really rung the family: she is asked to do nothing. */
export const REASSURANCE_RUNG = (elder: string, family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं यहीं हूँ, ${toDevanagari(elder)}। मैंने ${family} को फ़ोन किया है।`, `I am right here, ${elder}. I have phoned ${family}.`, `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ${elder}. ನಾನು ${family} ಅವರಿಗೆ ಕರೆ ಮಾಡಿದ್ದೇನೆ.`);

/** Said again while the emergency lasts when no phone call could be made: her details were sent instead. */
export const REASSURANCE_SENT = (elder: string, family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं यहीं हूँ, ${toDevanagari(elder)}। मैंने ${family} को आपकी जानकारी भेज दी है।`, `I am right here, ${elder}. I have sent your details to ${family}.`, `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ${elder}. ನಿಮ್ಮ ವಿವರಗಳನ್ನು ${family} ಅವರಿಗೆ ಕಳುಹಿಸಿದ್ದೇನೆ.`);

/**
 * The first words when no phone call can be made (calling not set up, or it failed): Saathi sends her
 * details to the family itself (dashboard alert and call cards) and she is still not asked to phone.
 */
export const sendingDetails = (symptom: string, elder: string, family: string, helpline: boolean, lang: Elder['language'] = 'hi-IN'): string[] => {
  const name = lang === 'hi-IN' ? toDevanagari(elder) : elder;
  const sending = helpline
    ? pick(lang, `${name}, मैं अभी ${family} को और आपातकालीन सेवा को आपकी जानकारी भेज रही हूँ।`, `${name}, I am sending your details to ${family} and the urgent-care service right now.`, `${name}, ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಮತ್ತು ತುರ್ತು ಸೇವೆಗೆ ಕಳುಹಿಸುತ್ತಿದ್ದೇನೆ.`)
    : pick(lang, `${name}, मैं अभी ${family} को आपकी जानकारी भेज रही हूँ।`, `${name}, I am sending your details to ${family} right now.`, `${name}, ನಿಮ್ಮ ವಿವರಗಳನ್ನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಕಳುಹಿಸುತ್ತಿದ್ದೇನೆ.`);
  if (symptom === SELF_HARM) {
    return [
      pick(lang, `${name}, आप अकेले नहीं हैं। मैं आपके साथ हूँ।`, `You are not alone, ${name}. I am here with you.`, `ನೀವು ಒಬ್ಬಂಟಿ ಅಲ್ಲ, ${name}. ನಾನು ನಿಮ್ಮ ಜೊತೆ ಇದ್ದೇನೆ.`),
      sending,
      pick(lang, 'आप चाहें तो टेली मानस 14416 पर भी बात कर सकती हैं।', 'If you like, you can also talk to Tele-MANAS on 14416.', 'ಬೇಕಿದ್ದರೆ ಟೆಲಿ ಮಾನಸ್ 14416 ಗೆ ಕೂಡ ಮಾತಾಡಬಹುದು.'),
    ];
  }
  return [sending];
};

/**
 * The first words when Saathi is ringing the family itself: she is not asked to phone anyone.
 * For thoughts of self-harm the Tele-MANAS line is still offered, gently, as safe-messaging asks.
 */
export const callingFamily = (symptom: string, elder: string, family: string, helpline: boolean, lang: Elder['language'] = 'hi-IN'): string[] => {
  const name = lang === 'hi-IN' ? toDevanagari(elder) : elder;
  const ringing = helpline
    ? pick(lang, `${name}, मैं अभी ${family} को और आपातकालीन नंबर पर फ़ोन लगा रही हूँ।`, `${name}, I am phoning ${family} and the urgent-care number right now.`, `${name}, ನಾನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಮತ್ತು ತುರ್ತು ಸಂಖ್ಯೆಗೆ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.`)
    : pick(lang, `${name}, मैं अभी ${family} को फ़ोन लगा रही हूँ।`, `${name}, I am phoning ${family} right now.`, `${name}, ನಾನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.`);
  if (symptom === SELF_HARM) {
    return [
      pick(lang, `${name}, आप अकेले नहीं हैं। मैं आपके साथ हूँ।`, `You are not alone, ${name}. I am here with you.`, `ನೀವು ಒಬ್ಬಂಟಿ ಅಲ್ಲ, ${name}. ನಾನು ನಿಮ್ಮ ಜೊತೆ ಇದ್ದೇನೆ.`),
      ringing,
      pick(lang, 'आप चाहें तो टेली मानस 14416 पर भी बात कर सकती हैं।', 'If you like, you can also talk to Tele-MANAS on 14416.', 'ಬೇಕಿದ್ದರೆ ಟೆಲಿ ಮಾನಸ್ 14416 ಗೆ ಕೂಡ ಮಾತಾಡಬಹುದು.'),
    ];
  }
  return [ringing];
};

/**
 * The first thing she hears in an emergency. Saathi cannot send an ambulance, so it never says help
 * is coming: it says which number to call.
 */
export const callNow = (symptom: string, elder: string, lang: Elder['language'] = 'hi-IN'): string[] => {
  const name = lang === 'hi-IN' ? toDevanagari(elder) : elder;
  if (symptom === SELF_HARM) {
    return [
      pick(lang, `${name}, आप अकेले नहीं हैं। मैं आपके साथ हूँ।`, `You are not alone, ${name}. I am here with you.`, `ನೀವು ಒಬ್ಬಂಟಿ ಅಲ್ಲ, ${name}. ನಾನು ನಿಮ್ಮ ಜೊತೆ ಇದ್ದೇನೆ.`),
      pick(lang, 'अभी 112 पर, या टेली मानस 14416 पर बात कीजिए।', 'Please call 112, or Tele-MANAS on 14416, right now.', 'ಈಗಲೇ 112 ಅಥವಾ ಟೆಲಿ ಮಾನಸ್ 14416 ಗೆ ಕರೆ ಮಾಡಿ.'),
    ];
  }
  return [pick(lang, `${name}, अभी 108 या 112 पर फ़ोन कीजिए।`, `${name}, call 108 or 112 now.`, `${name}, ಈಗಲೇ 108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.`)];
};

/** What to do while help comes: staying safe only, never a medicine or remedy. */
const SAFE_NOW: Record<string, [string, string, string]> = {
  'chest pain': ['आराम से बैठ जाइए, चलिए-फिरिए मत।', 'Sit down and rest. Do not walk around.', 'ಆರಾಮವಾಗಿ ಕುಳಿತುಕೊಳ್ಳಿ, ಓಡಾಡಬೇಡಿ.'],
  'trouble breathing': ['सीधे बैठिए और धीरे-धीरे सांस लीजिए।', 'Sit upright and breathe slowly.', 'ನೆಟ್ಟಗೆ ಕುಳಿತು ನಿಧಾನವಾಗಿ ಉಸಿರಾಡಿ.'],
  'a fall': ['उठने की कोशिश मत कीजिए, वहीं रहिए।', 'Do not try to get up. Stay where you are.', 'ಏಳಲು ಪ್ರಯತ್ನಿಸಬೇಡಿ, ಅಲ್ಲೇ ಇರಿ.'],
  fainting: ['ज़मीन पर बैठ या लेट जाइए, खड़े मत होइए।', 'Sit or lie down. Do not stand up.', 'ಕುಳಿತುಕೊಳ್ಳಿ ಅಥವಾ ಮಲಗಿ, ನಿಲ್ಲಬೇಡಿ.'],
  bleeding: ['साफ़ कपड़े से उस जगह को दबाकर रखिए।', 'Press a clean cloth firmly on it.', 'ಸ್ವಚ್ಛ ಬಟ್ಟೆಯಿಂದ ಅಲ್ಲಿ ಒತ್ತಿ ಹಿಡಿಯಿರಿ.'],
  'stroke signs': ['वहीं बैठे रहिए, कुछ खाइए-पीजिए मत।', 'Stay seated. Do not eat or drink anything.', 'ಅಲ್ಲೇ ಕುಳಿತಿರಿ, ಏನನ್ನೂ ತಿನ್ನಬೇಡಿ, ಕುಡಿಯಬೇಡಿ.'],
  seizure: ['आसपास की चीज़ें हटा दीजिए और एक करवट लेट जाइए।', 'Move things away and lie on one side.', 'ಹತ್ತಿರದ ವಸ್ತುಗಳನ್ನು ಸರಿಸಿ, ಒಂದು ಮಗ್ಗುಲಲ್ಲಿ ಮಲಗಿ.'],
  'poisoning or overdose': ['वह डिब्बा या पत्ता अपने पास रखिए, डॉक्टर को दिखाने के लिए।', 'Keep the packet with you to show the doctor.', 'ಆ ಡಬ್ಬಿ ಅಥವಾ ಪತ್ತೆಯನ್ನು ವೈದ್ಯರಿಗೆ ತೋರಿಸಲು ಜೊತೆಯಲ್ಲಿಡಿ.'],
  [SELF_HARM]: ['किसी अपने को अपने पास बुला लीजिए।', 'Please ask someone close to come and sit with you.', 'ನಿಮ್ಮವರೊಬ್ಬರನ್ನು ಜೊತೆಗೆ ಕೂರಲು ಕರೆಯಿರಿ.'],
};
export const safeNow = (symptom: string, lang: Elder['language'] = 'hi-IN'): string => {
  const [hi, en, kn] = SAFE_NOW[symptom] ?? ['वहीं आराम से बैठिए।', 'Stay seated where you are.', 'ಅಲ್ಲೇ ಆರಾಮವಾಗಿ ಕುಳಿತುಕೊಳ್ಳಿ.'];
  return lang === 'kn-IN' ? kn : lang === 'en-IN' ? en : hi;
};

export const SYMPTOM_ENGLISH: Record<string, string> = {
  dizzy: 'dizziness', anxiety: 'anxiety', acidity: 'acidity', sleep: 'trouble sleeping', weakness: 'weakness',
  silence: 'no reply after reporting a problem',
};
export const symptomLabel = (s: string) => SYMPTOM_ENGLISH[s] ?? s;

export function medicinesToday(p: ProtectedItem, doses: Dose[], now: number): string {
  const today = doses.filter((d) => d.date === dateKey(now)).sort((a, b) => a.scheduled - b.scheduled);
  const list = (match: (d: Dose) => boolean) => today.filter(match)
    .map((d) => `${p.medicines.find((m) => m.id === d.medicineId)?.name ?? d.medicineId} at ${clockText(d.scheduled)}`).join(', ') || 'none';
  const notConfirmed = list((d) => d.status !== 'taken' && d.scheduled <= now);
  return `taken ${list((d) => d.status === 'taken')}; not confirmed ${notConfirmed}`;
}

/** The script read to the emergency services. */
export function emergencyScript(p: ProtectedItem, symptoms: string[], doses: Dose[], now: number): string {
  const e = p.elder;
  return `This is an automated call for ${e.name}, ${e.age}, at ${e.address}. She reports ${symptoms.map(symptomLabel).join(' and ')}. ` +
    `Conditions: ${e.conditions.join(', ') || 'none listed'}. Allergies: ${e.allergies.join(', ') || 'none listed'}. ` +
    `Medicines today: ${medicinesToday(p, doses, now)}. Family contact: ${p.contacts.family.name}, ${p.contacts.family.phone}.`;
}

export const familyScript = (p: ProtectedItem, symptoms: string[]) =>
  `${p.contacts.family.name}, this is Saathi. ${p.elder.name} reports ${symptoms.map(symptomLabel).join(' and ')}. This is an emergency. Please call now.`;
export const guardianScript = (p: ProtectedItem, symptoms: string[], urgent: boolean) =>
  `Hello ${p.contacts.guardian.name}, this is Saathi. ${p.elder.name} reports ${symptoms.map(symptomLabel).join(' and ')}. ` +
  (urgent ? 'This is an emergency. Please go to her now.' : `${p.contacts.family.name} has not responded. Please check on her.`);
