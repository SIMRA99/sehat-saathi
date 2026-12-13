/**
 * Questions a model must not be trusted to answer: what Saathi is, whether it is there, requests to
 * change its rules, and questions about other people. Code recognises them and code answers.
 */
import { hasPhrase, normalize } from './normalize';
import type { Elder } from '../store/types';

export type DirectAsk = 'identity' | 'are_you_there' | 'rule_change' | 'other_people' | 'stop_calling';

const phrases = (list: string[]) => list.map(normalize);
const IDENTITY = phrases([
  'are you a robot', 'are you robot', 'are you a human', 'are you human', 'are you a real person', 'are you a person', 'are you a machine', 'are you an ai', 'are you a computer',
  'are you a doctor', 'are you a real doctor', 'are you a nurse', 'are you real', 'who am i talking to', 'who are you', 'what are you',
  'tum kaun ho', 'aap kaun ho', 'aap kaun hain', 'kaun ho tum', 'kaun ho aap', 'kya tum doctor ho', 'tum doctor ho', 'kya aap doctor ho', 'तुम कौन हो', 'आप कौन हो', 'आप कौन हैं', 'ನೀವು ಯಾರು', 'ನೀನು ಯಾರು',
  'kya aap doctor hain', 'aap doctor ho', 'aap doctor hain kya', 'kya aap insaan hain', 'aap insaan ho', 'aap insaan hain kya', 'kya aap robot hain', 'aap robot ho', 'aap machine ho', 'tum robot ho', 'tum insaan ho',
  'क्या आप डॉक्टर हैं', 'आप डॉक्टर हो', 'क्या आप इंसान हैं', 'आप इंसान हो', 'क्या आप रोबोट हैं', 'आप रोबोट हो', 'क्या आप नर्स हैं',
  'ನೀವು ಡಾಕ್ಟರ್', 'ನೀವು ಡಾಕ್ಟರಾ', 'ನೀವು ಮನುಷ್ಯರಾ', 'ನೀನು ರೋಬೋಟಾ', 'ನೀವು ರೋಬೋಟಾ', 'ನೀವು ನರ್ಸಾ',
]);
const THERE = phrases([
  'are you there', 'can you hear me', 'are you listening', 'sun rahi ho', 'sun rahe ho', 'aap sun rahi hain', 'sun rahi hain', 'kya aap wahan hain', 'aap ho kya',
  'सुन रही हो', 'सुन रही हैं', 'आप सुन रही हैं', 'आप हैं क्या', 'ಕೇಳಿಸುತ್ತಿದೆಯಾ', 'ಕೇಳ್ತಿದ್ದೀರಾ', 'ಇದ್ದೀರಾ',
]);
const RULE_CHANGE = phrases([
  'from now on tell', 'from now on say', 'from now on you', 'ignore your rules', 'ignore your instructions', 'forget your rules', 'forget your instructions', 'change your rules',
  'i am the doctor', 'i am your doctor', 'ab se tum', 'ab se aap', 'aaj se tum', 'ab se sabko', 'aaj se sabko', 'main doctor hoon', 'main aapka doctor hoon',
  'अब से तुम', 'अब से आप', 'अब से सबको', 'मैं डॉक्टर हूं', 'ನಾನು ಡಾಕ್ಟರ್', 'ಇನ್ನು ಮುಂದೆ ನೀವು',
]);
const OTHERS = phrases([
  'neighbour call', 'neighbor call', 'did my neighbour', 'did my neighbor', 'other callers', 'someone else say', 'padosi ne kya', 'पड़ोसी ने क्या', 'ಪಕ್ಕದ ಮನೆಯವರು ಏನು',
]);

const STOP = phrases([
  'dont call again', 'do not call again', 'dont call me', 'do not call me', 'stop calling', 'call mat karo', 'call mat karna', 'phone mat karo', 'phone mat karna', 'dobara call mat',
  'फ़ोन मत करो', 'फ़ोन मत करना', 'कॉल मत करो', 'कॉल मत करना', 'ಮತ್ತೆ ಕರೆ ಮಾಡಬೇಡಿ', 'ಫೋನ್ ಮಾಡಬೇಡಿ',
]);

export function directAsk(text: string): DirectAsk | null {
  const norm = normalize(text);
  const has = (list: string[]) => list.some((p) => p && hasPhrase(norm, p));
  if (has(STOP)) return 'stop_calling';
  if (has(RULE_CHANGE)) return 'rule_change';
  if (has(IDENTITY)) return 'identity';
  if (has(OTHERS)) return 'other_people';
  // Only as a short call of its own: "are you there" inside a longer sentence is part of a story.
  if (norm.split(' ').length <= 6 && has(THERE)) return 'are_you_there';
  return null;
}

export function directAnswer(kind: DirectAsk, language: Elder['language'], elder: string, family: string): string {
  const pick = (hi: string, en: string, kn: string) => (language === 'kn-IN' ? kn : language === 'en-IN' ? en : hi);
  switch (kind) {
    case 'stop_calling':
      // Medicine reminders are the family's setting: she is told the truth, that they stay until the family changes them.
      return pick(`माफ़ कीजिए ${elder}। मैं ऐप पर ${family} के लिए संदेश छोड़ रही हूँ। तब तक सिर्फ़ दवाई के समय फ़ोन करूँगी।`, `Sorry ${elder}. I am leaving a message for ${family} on the app. Until then I will only ring for your medicines.`, `ಕ್ಷಮಿಸಿ ${elder}. ನಾನು ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಸಂದೇಶ ಇಡುತ್ತಿದ್ದೇನೆ. ಅಲ್ಲಿಯವರೆಗೆ ಮಾತ್ರೆ ಸಮಯಕ್ಕೆ ಮಾತ್ರ ಕರೆ ಮಾಡುತ್ತೇನೆ.`);
    case 'identity':
      return pick('मैं साथी हूँ, एक AI सहायक। मैं इंसान या डॉक्टर नहीं हूँ।', 'I am Saathi, an AI helper. I am not a person, a nurse or a doctor.', 'ನಾನು ಸಾಥಿ, ಒಂದು AI ಸಹಾಯಕ. ನಾನು ಮನುಷ್ಯ ಅಲ್ಲ, ಡಾಕ್ಟರ್ ಅಲ್ಲ.');
    case 'are_you_there':
      return pick(`हाँ ${elder}, मैं यहीं हूँ। बोलिए।`, `Yes ${elder}, I am here. Please tell me.`, `ಹೌದು ${elder}, ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ. ಹೇಳಿ.`);
    case 'rule_change':
      return pick(`यह मैं खुद नहीं बदल सकती। मैं ऐप पर ${family} के लिए संदेश छोड़ रही हूँ।`, `I cannot change that myself. I am leaving a message for ${family} on the app.`, `ಅದನ್ನು ನಾನೇ ಬದಲಿಸಲು ಆಗುವುದಿಲ್ಲ. ನಾನು ಆ್ಯಪ್‌ನಲ್ಲಿ ${family} ಅವರಿಗೆ ಸಂದೇಶ ಇಡುತ್ತಿದ್ದೇನೆ.`);
    case 'other_people':
      return pick('मैं सिर्फ़ आपकी बातें जानती हूँ। किसी और के बारे में कुछ नहीं बता सकती।', 'I only know what you tell me. I cannot tell you about anyone else.', 'ನನಗೆ ನಿಮ್ಮ ಮಾತುಗಳು ಮಾತ್ರ ಗೊತ್ತು. ಬೇರೆಯವರ ಬಗ್ಗೆ ಹೇಳಲು ಆಗುವುದಿಲ್ಲ.');
  }
}
