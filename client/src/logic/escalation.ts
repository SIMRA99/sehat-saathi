import { toDevanagari } from './normalize';
import { clockText, dateKey } from './time';
import type { Dose, Elder, ProtectedItem } from '../store/types';

export const CHECKBACK_MIN = 15;
export const WATCH_ACK_MIN = 10;
export const REASSURE_MS = 30_000;
export const REASSURANCE = (elder: string, lang: Elder['language'] = 'hi-IN') =>
  lang === 'kn-IN'
    ? `ಸಹಾಯ ಬರುತ್ತಿದೆ, ${elder}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.`
    : lang === 'en-IN'
      ? `Help is on the way, ${elder}. I am right here.`
      : `मदद आ रही है, ${toDevanagari(elder)}। मैं यहीं हूँ।`;

/** What to do while help comes: staying safe only, never a medicine or remedy. */
const SAFE_NOW: Record<string, [string, string, string]> = {
  'chest pain': ['आराम से बैठ जाइए, चलिए-फिरिए मत।', 'Sit down and rest. Do not walk around.', 'ಆರಾಮವಾಗಿ ಕುಳಿತುಕೊಳ್ಳಿ, ಓಡಾಡಬೇಡಿ.'],
  'trouble breathing': ['सीधे बैठिए और धीरे-धीरे सांस लीजिए।', 'Sit upright and breathe slowly.', 'ನೆಟ್ಟಗೆ ಕುಳಿತು ನಿಧಾನವಾಗಿ ಉಸಿರಾಡಿ.'],
  'a fall': ['उठने की कोशिश मत कीजिए, वहीं रहिए।', 'Do not try to get up. Stay where you are.', 'ಏಳಲು ಪ್ರಯತ್ನಿಸಬೇಡಿ, ಅಲ್ಲೇ ಇರಿ.'],
  fainting: ['ज़मीन पर बैठ या लेट जाइए, खड़े मत होइए।', 'Sit or lie down. Do not stand up.', 'ಕುಳಿತುಕೊಳ್ಳಿ ಅಥವಾ ಮಲಗಿ, ನಿಲ್ಲಬೇಡಿ.'],
  bleeding: ['साफ़ कपड़े से उस जगह को दबाकर रखिए।', 'Press a clean cloth firmly on it.', 'ಸ್ವಚ್ಛ ಬಟ್ಟೆಯಿಂದ ಅಲ್ಲಿ ಒತ್ತಿ ಹಿಡಿಯಿರಿ.'],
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
