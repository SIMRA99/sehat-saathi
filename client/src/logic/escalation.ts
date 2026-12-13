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

/** Said again while the emergency lasts, only after the phone service accepted Saathi's call to the family; it is not known whether the call was answered. */
export const REASSURANCE_RUNG = (elder: string, family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं यहीं हूँ, ${toDevanagari(elder)}। मैंने ${family} को फ़ोन किया है।`, `I am right here, ${elder}. I have phoned ${family}.`, `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ${elder}. ನಾನು ${family} ಅವರಿಗೆ ಕರೆ ಮಾಡಿದ್ದೇನೆ.`);

/** Said again while the emergency lasts when no phone call has been accepted: only the alert on the app exists. */
export const REASSURANCE_ALERTED = (elder: string, family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं यहीं हूँ, ${toDevanagari(elder)}। मैंने ऐप पर ${family} के लिए अलर्ट छोड़ा है।`, `I am right here, ${elder}. I have put an alert for ${family} on the app.`, `ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ${elder}. ನಾನು ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಎಚ್ಚರಿಕೆ ಇಟ್ಟಿದ್ದೇನೆ.`);

/**
 * The first words when no phone call is being requested (no phone service, or the family is not to be phoned):
 * the only thing done is the alert on the family page, so that is what she hears.
 */
export const alertingOnApp = (symptom: string, elder: string, family: string, lang: Elder['language'] = 'hi-IN'): string[] => {
  const name = lang === 'hi-IN' ? toDevanagari(elder) : elder;
  const alerting = pick(lang, `${name}, मैं अभी ऐप पर ${family} के लिए अलर्ट छोड़ रही हूँ।`, `${name}, I am putting an alert for ${family} on the app right now.`, `${name}, ನಾನು ಈಗಲೇ ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಎಚ್ಚರಿಕೆ ಇಡುತ್ತಿದ್ದೇನೆ.`);
  if (symptom === SELF_HARM) {
    return [
      pick(lang, `${name}, आप अकेले नहीं हैं। मैं आपके साथ हूँ।`, `You are not alone, ${name}. I am here with you.`, `ನೀವು ಒಬ್ಬಂಟಿ ಅಲ್ಲ, ${name}. ನಾನು ನಿಮ್ಮ ಜೊತೆ ಇದ್ದೇನೆ.`),
      alerting,
      pick(lang, 'आप चाहें तो टेली मानस 14416 पर भी बात कर सकती हैं।', 'If you like, you can also talk to Tele-MANAS on 14416.', 'ಬೇಕಿದ್ದರೆ ಟೆಲಿ ಮಾನಸ್ 14416 ಗೆ ಕೂಡ ಮಾತಾಡಬಹುದು.'),
    ];
  }
  return [alerting];
};

/**
 * The first words when a phone call has been requested but the phone service has not answered yet:
 * "trying", never "phoning". The emergency line is never held back to wait for the network.
 * For thoughts of self-harm the Tele-MANAS line is still offered, gently, as safe-messaging asks.
 */
export const tryingToPhone = (symptom: string, elder: string, family: string, helpline: boolean, lang: Elder['language'] = 'hi-IN'): string[] => {
  const name = lang === 'hi-IN' ? toDevanagari(elder) : elder;
  const ringing = helpline
    ? pick(lang, `${name}, मैं अभी ${family} को और आपातकालीन नंबर पर फ़ोन लगाने की कोशिश कर रही हूँ।`, `${name}, I am trying to phone ${family} and the urgent-care number right now.`, `${name}, ನಾನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಮತ್ತು ತುರ್ತು ಸಂಖ್ಯೆಗೆ ಕರೆ ಮಾಡಲು ಪ್ರಯತ್ನಿಸುತ್ತಿದ್ದೇನೆ.`)
    : pick(lang, `${name}, मैं अभी ${family} को फ़ोन लगाने की कोशिश कर रही हूँ।`, `${name}, I am trying to phone ${family} right now.`, `${name}, ನಾನು ಈಗಲೇ ${family} ಅವರಿಗೆ ಕರೆ ಮಾಡಲು ಪ್ರಯತ್ನಿಸುತ್ತಿದ್ದೇನೆ.`);
  if (symptom === SELF_HARM) {
    return [
      pick(lang, `${name}, आप अकेले नहीं हैं। मैं आपके साथ हूँ।`, `You are not alone, ${name}. I am here with you.`, `ನೀವು ಒಬ್ಬಂಟಿ ಅಲ್ಲ, ${name}. ನಾನು ನಿಮ್ಮ ಜೊತೆ ಇದ್ದೇನೆ.`),
      ringing,
      pick(lang, 'आप चाहें तो टेली मानस 14416 पर भी बात कर सकती हैं।', 'If you like, you can also talk to Tele-MANAS on 14416.', 'ಬೇಕಿದ್ದರೆ ಟೆಲಿ ಮಾನಸ್ 14416 ಗೆ ಕೂಡ ಮಾತಾಡಬಹುದು.'),
    ];
  }
  return [ringing];
};

/** Said once the phone service has accepted the call to the family (not known if answered). */
export const phonePlaced = (family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं ${family} को फ़ोन लगा रही हूँ।`, `I am phoning ${family} now.`, `ನಾನು ${family} ಅವರಿಗೆ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.`);

/** The server made no second call because one to the family was placed less than two minutes ago. */
export const phonedEarlier = (family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैंने ${family} को अभी-अभी फ़ोन लगाया है।`, `I phoned ${family} a moment ago.`, `ನಾನು ${family} ಅವರಿಗೆ ಈಗಷ್ಟೇ ಕರೆ ಮಾಡಿದ್ದೇನೆ.`);

/** The call to the family was not placed (refused, unreachable service, or no number on the server). */
export const phoneFailed = (family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `${family} को फ़ोन नहीं लग पाया। मैंने ऐप पर ${family} के लिए अलर्ट छोड़ा है।`, `I could not phone ${family}. I have put an alert for ${family} on the app.`, `${family} ಅವರಿಗೆ ಕರೆ ಹೋಗಲಿಲ್ಲ. ನಾನು ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಎಚ್ಚರಿಕೆ ಇಟ್ಟಿದ್ದೇನೆ.`);

/** Said once the phone service accepted the call to the helpline number. */
export const helplinePlaced = (lang: Elder['language'] = 'hi-IN') =>
  pick(lang, 'मैं आपातकालीन नंबर पर भी फ़ोन लगा रही हूँ।', 'I am also phoning the urgent-care number.', 'ನಾನು ತುರ್ತು ಸಂಖ್ಯೆಗೂ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ.');

/** Where the only thing done is an alert on the family page. */
export const messageOnApp = (family: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `मैं ऐप पर ${family} के लिए संदेश छोड़ रही हूँ।`, `I am leaving a message for ${family} on the app.`, `ನಾನು ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಸಂದೇಶ ಇಡುತ್ತಿದ್ದೇನೆ.`);

/** `elder` is passed already in the right script by the caller. */
export const guardianCardShown = (elder: string, family: string, guardian: string, lang: Elder['language'] = 'hi-IN') =>
  pick(lang, `${elder}, ${family} ने ऐप पर अभी जवाब नहीं दिया है। मैंने ${guardian} का नंबर स्क्रीन पर दिखा दिया है।`, `${elder}, ${family} has not answered on the app yet. I have put ${guardian}'s number on the screen.`, `${elder}, ${family} ಅವರು ಆ್ಯಪ್‌ನಲ್ಲಿ ಇನ್ನೂ ಉತ್ತರಿಸಿಲ್ಲ. ನಾನು ${guardian} ಅವರ ನಂಬರ್ ಸ್ಕ್ರೀನ್ ಮೇಲೆ ತೋರಿಸಿದ್ದೇನೆ.`);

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
