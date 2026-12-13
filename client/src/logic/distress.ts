import { findPhrase, hasPhrase, normalize, tokens } from './normalize';

export type DistressSeverity = 'severe' | 'mild';
export interface Distress { severity: DistressSeverity; symptom: string; phrase: string }

/** Symptom name for thoughts of ending one's life: it has its own words, never remedies. */
export const SELF_HARM = 'thoughts of self-harm';
const SEVERE: Record<string, string[]> = {
  // Poison first: it needs an ambulance whatever the reason.
  'poisoning or overdose': [
    'zeher kha', 'zeher pi', 'zehar kha', 'zehar pi', 'ज़हर खा', 'ज़हर पी', 'drank poison', 'swallowed poison', 'took poison', 'took an overdose', 'overdose ho', 'overdose le',
    'took too many of', 'taken too many of', 'too many tablets', 'too many pills', 'too many medicines', 'poori strip kha', 'poora patta kha', 'ek saath saari goliyan', 'saari goliyan ek saath', 'bahut saari goliyan kha',
    'पूरा पत्ता खा', 'एक साथ सारी गोलियां', 'सारी गोलियां एक साथ', 'ವಿಷ ಕುಡಿದ', 'ವಿಷ ಕುಡಿದೆ', 'ವಿಷ ತಿಂದೆ', 'visha kudide',
  ],
  [SELF_HARM]: [
    'want to die', 'wanna die', 'dont want to live', 'do not want to live', 'dont want to be alive', 'end my life', 'ending my life', 'kill myself', 'suicide', 'no reason to live',
    'marna chahti', 'marna chahta', 'mar jana chahti', 'mar jana chahta', 'mar jaana chahti', 'mar jaana chahta', 'jeena nahi chahti', 'jeena nahi chahta', 'jina nahi chahti', 'jina nahi chahta',
    'jeene ka mann nahi', 'jeene ka man nahi', 'jeene ki ichha nahi', 'khudkushi', 'aatmahatya', 'atmahatya',
    'marne ka mann', 'marne ka man', 'marane ka man', 'marne ki ichha', 'marne ki iccha', 'zinda nahi rehna', 'jeena nahi hai', 'i want to end it',
    'मरना चाहती', 'मरना चाहता', 'मर जाना चाहती', 'मर जाना चाहता', 'जीना नहीं चाहती', 'जीना नहीं चाहता', 'जीने का मन नहीं', 'आत्महत्या', 'खुदकुशी',
    'ಸಾಯಬೇಕು ಅನಿಸ', 'ಸಾಯಬೇಕು ಅನಿಸುತ್ತಿದೆ', 'ಸಾಯಬೇಕು ಅನ್ನಿಸುತ್ತಿದೆ', 'ಸಾಯಲು ಬಯಸುತ್ತೇನೆ', 'ಬದುಕಲು ಇಷ್ಟ ಇಲ್ಲ', 'ಬದುಕೋಕೆ ಇಷ್ಟ ಇಲ್ಲ', 'ಆತ್ಮಹತ್ಯೆ', 'badukalu ishta illa', 'sayabeku anisuttide',
  ],
  'stroke signs': [
    'face drooping', 'face is drooping', 'slurred speech', 'speech is slurred', 'weak arm', 'arm is weak', 'cannot move my arm', 'cant move my arm', 'one side is numb',
    'muh tedha', 'mooh tedha', 'chehra tedha', 'zuban ladkhada', 'zubaan ladkhada', 'awaaz ladkhada', 'bol nahi pa', 'haath uth nahi', 'ek taraf sunn', 'ek side sunn', 'haath pair sunn', 'aadha sharir sunn', 'aadha shareer sunn',
    'मुंह टेढ़ा', 'चेहरा टेढ़ा', 'ज़ुबान लड़खड़ा', 'बोल नहीं पा', 'हाथ उठ नहीं', 'एक तरफ सुन्न',
    'ಬಾಯಿ ಸೊಟ್ಟ', 'ಬಾಯಿ ಸೊಟ್ಟಗಾಗಿದೆ', 'ಮುಖ ಒಂದು ಕಡೆ ಜೋತು', 'ಮಾತು ತೊದಲುತ್ತಿದೆ', 'ಮಾತಾಡಲು ಆಗುತ್ತಿಲ್ಲ', 'ಕೈ ಎತ್ತಲು ಆಗುತ್ತಿಲ್ಲ',
  ],
  seizure: [
    'seizure', 'having a fit', 'having fits', 'mirgi', 'daura pad', 'jhatke aa rahe', 'मिर्गी', 'दौरा पड़', 'झटके आ रहे', 'ಫಿಟ್ಸ್', 'ಫಿಟ್ಸ್ ಬಂದಿದೆ', 'ಮೂರ್ಛೆ ರೋಗ',
  ],
  fainting: [
    'behosh', 'fainted', 'fainting', 'passing out', 'ಪ್ರಜ್ಞೆ ತಪ್ಪ', 'unconscious', 'not waking up', 'hosh nahi', 'hosh mein nahi', 'बेहोश', 'होश नहीं',
    'ಪ್ರಜ್ಞೆ ಇಲ್ಲ', 'ಪ್ರಜ್ಞೆ ತಪ್ಪಿದೆ', 'ಎಚ್ಚರ ಆಗುತ್ತಿಲ್ಲ',
  ],
  bleeding: ['khoon beh', 'khoon nikal', 'bleeding', 'khoon ruk nahi', 'ರಕ್ತ ಬರುತ್ತಿದೆ', 'ರಕ್ತ ನಿಲ್ಲುತ್ತಿಲ್ಲ'],
  'chest pain': [
    'dil ka daura', 'having a heart attack', 'heart attack aa', 'दिल का दौरा', 'ಹೃದಯಾಘಾತ',
    'seene mein dard', 'chhati mein dard', 'seene dard', 'chest mein dard', 'chest pain', 'pain in my chest', 'seene mein bhari', 'chest mein pain', 'seene mein pain', 'chhati mein pain', 'heart attack', 'seene mein pressure', 'chest mein pressure', 'chhati mein pressure', 'chest tight', 'tightness in my chest', 'seene mein jakdan', 'chhati mein bhari',
    'ಎದೆ ನೋವು', 'ಎದೆಯಲ್ಲಿ ನೋವು', 'ಎದೆ ನೋಯುತ್ತಿದೆ', 'ಎದೆ ಭಾರ', 'ಎದೆಯಲ್ಲಿ ಭಾರ', 'ಹೃದಯದಲ್ಲಿ ನೋವು', 'ಛಾತಿಯಲ್ಲಿ ನೋವು', 'ede novu', 'edeyalli novu', 'chest novu',
  ],
  'trouble breathing': [
    'not breathing', 'ಉಸಿರಾಡುತ್ತಿಲ್ಲ', 'saans nahi aa', 'saans nahi', 'saans lene mein dikkat', 'dam ghut', 'cant breathe', 'cannot breathe',
    'saans lene mein taklif', 'saans lene mein takleef', 'saans lene mein takaliph', 'saans lene mein pareshani', 'saans lene mein problem', 'saans phool', 'saans ful', 'saans ruk',
    'difficulty breathing', 'trouble breathing', 'breathing problem', 'short of breath', 'shortness of breath', 'hard to breathe',
    'ಉಸಿರಾಡಲು ಕಷ್ಟ', 'ಉಸಿರು ಬರುತ್ತಿಲ್ಲ', 'ಉಸಿರು ಕಟ್ಟುತ್ತಿದೆ', 'ಉಸಿರಾಟದ ತೊಂದರೆ', 'ಉಸಿರು ನಿಂತಂತಿದೆ', 'ದಮ್ಮು ಕಟ್ಟುತ್ತಿದೆ', 'usiradalu kashta', 'usiru baruttilla', 'usiru kattuttide',
  ],
  'a fall': [
    'gir gayi', 'gir gaya', 'gir padi', 'gir pada', 'i fell', 'fallen down',
    'ಬಿದ್ದೆ', 'ಬಿದ್ದುಹೋದೆ', 'ಬಿದ್ದು ಹೋದೆ', 'ಬಿದ್ದಿದ್ದೇನೆ', 'ಕೆಳಗೆ ಬಿದ್ದೆ', 'ಜಾರಿ ಬಿದ್ದೆ', 'bidde', 'biddu hode', 'kelage bidde',
  ],
  'a call for help': [
    'bachao', 'madad karo', 'madad kijiye', 'madad kariye', 'help me', 'help', 'emergency', 'ambulance bulao', 'ambulance bulaiye', 'call ambulance',
    '108 ko call', '108 ko phone', '108 call', '108 phone', '108 lagao', '108 milao', '112 ko call', '112 ko phone', '112 call', '112 phone', '112 lagao', '112 milao',
    // Not a bare "call 108": Saathi itself says "Please call 108 or 112", and the microphone can hear it.
    'ambulance ko call', 'ambulance ko phone', 'call an ambulance', 'call the ambulance',
    'ಕಾಪಾಡಿ', 'ರಕ್ಷಿಸಿ', 'ಸಹಾಯ ಮಾಡಿ', 'ಸಹಾಯ ಬೇಕು', 'ಬೇಗ ಬನ್ನಿ', 'kaapadi', 'kapadi', 'sahaya madi',
  ],
};
const MILD: Record<string, string[]> = {
  // Checked first: low sugar needs action straight away.
  'low sugar': [
    'sugar low', 'low sugar', 'sugar kam ho', 'sugar gir gayi', 'sugar gir gaya', 'sugar down', 'sugar bahut kam', 'haath kaanp',
    'ಶುಗರ್ ಕಡಿಮೆ ಆಗಿದೆ', 'ಶುಗರ್ ಲೋ', 'ಕೈ ನಡುಗುತ್ತಿದೆ',
  ],
  dizzy: ['chakkar', 'sir ghoom', 'sir ghum', 'sar ghoom', 'sar ghum', 'dizzy', 'giddy', 'ತಲೆ ಸುತ್ತು', 'ತಲೆ ಸುತ್ತುತ್ತಿದೆ', 'ತಲೆ ತಿರುಗುತ್ತಿದೆ', 'ತಲೆ ಸುತ್ತಿ ಬರುತ್ತಿದೆ', 'tale suttu', 'tale suttuttide', 'tale tiruguttide'],
  anxiety: ['ghabrahat', 'ghabra', 'ಗಾಬರಿ', 'ಗಾಬರಿಯಾಗುತ್ತಿದೆ', 'ಭಯವಾಗುತ್ತಿದೆ', 'ಮನಸ್ಸು ಆತಂಕ', 'ಆತಂಕವಾಗುತ್ತಿದೆ', 'gaabari', 'gabari'],
  acidity: ['acidity', 'jalan', 'pet mein gas', 'gas ho', 'ಎಸಿಡಿಟಿ', 'ಹೊಟ್ಟೆ ಉರಿ', 'ಎದೆ ಉರಿ', 'ಗ್ಯಾಸ್', 'ಗ್ಯಾಸ್ಟ್ರಿಕ್', 'ಹೊಟ್ಟೆಯಲ್ಲಿ ಉರಿ', 'hotte uri', 'ede uri'],
  sleep: ['neend nahi', 'nind nahi', 'cant sleep', 'cannot sleep', 'ನಿದ್ದೆ ಬರುತ್ತಿಲ್ಲ', 'ನಿದ್ರೆ ಬರುತ್ತಿಲ್ಲ', 'ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ', 'ನಿದ್ರೆ ಬರ್ತಿಲ್ಲ', 'nidde baruttilla', 'nidre baruttilla'],
  weakness: ['kamzori', 'weakness', 'tabiyat kharab', 'tabiyat theek nahi', 'tabiyat thik nahi', 'ಸುಸ್ತು', 'ಸುಸ್ತಾಗುತ್ತಿದೆ', 'ಬಲಹೀನತೆ', 'ಆಯಾಸ', 'ಆಯಾಸವಾಗುತ್ತಿದೆ', 'ಹುಷಾರಿಲ್ಲ', 'ಆರೋಗ್ಯ ಸರಿ ಇಲ್ಲ', 'ಮೈ ಸರಿ ಇಲ್ಲ', 'sustu', 'sustaguttide', 'husharilla'],
  pain: [
    'dard ho', 'dard hai', 'dard kar', 'sar dard', 'sir dard', 'pet dard', 'kamar dard', 'headache', 'it hurts', 'i have pain',
    'pain ho', 'pain hai', 'pain kar', 'stomach pain', 'stomach ache', 'back pain', 'knee pain', 'body pain', 'body ache', 'ghutne mein dard',
    'ನೋವಾಗುತ್ತಿದೆ', 'ತಲೆ ನೋವು', 'ಹೊಟ್ಟೆ ನೋವು',
  ],
  'feeling ill': ['bukhar', 'ulti', 'pasina aa', 'fever', 'vomiting', 'pet kharab', 'pet kharaab', 'stomach upset', 'upset stomach', 'loose motion', 'loose motions', 'dast', 'diarrhoea', 'diarrhea', 'jee machal', 'ji machal', 'nausea', 'cold ho', 'cough ho', 'khansi', 'zukaam', 'zukam', 'ಜ್ವರ', 'ವಾಂತಿ', 'ಬೆವರು'],
};
/** Words that may sit inside a phrase: "seene mein bahut tez dard". */
const FILLERS = new Set([
  'bahut', 'bohot', 'thoda', 'thodi', 'tez', 'zyada', 'sa', 'si', 'mere', 'mujhe', 'bhi', 'phir', 'se', 'very',
  // Spoken fillers: "seene mein na bahut dard", "woh saans na phool rahi hai".
  'na', 'naa', 'woh', 'wo', 'vo', 'arre', 'are', 'ji', 'beta', 'kaafi', 'kafi', 'itna', 'itni', 'really', 'so',
  'ತುಂಬಾ', 'ತುಂಬ', 'ಬಹಳ', 'ಸ್ವಲ್ಪ', 'ಜೋರಾಗಿ', 'ಜಾಸ್ತಿ', 'ನನಗೆ', 'ನನ್ನ', 'ಕೂಡ', 'ಮತ್ತೆ', 'tumba', 'bahala', 'swalpa', 'nanage',
]);
const NA_VERBS = new Set(['ho', 'hoye', 'hoe', 'aaye', 'aye', 'aa', 'kare', 'kar', 'lage', 'lagi', 'mile', 'jaye', 'jaaye', 'rahe']);
// Low sugar or blood pressure also "gir gaya", and so does an object: neither is a fall.
const THINGS = ['goli', 'dawai', 'dawa', 'capsule', 'tablet', 'chashma', 'glass', 'phone', 'mobile', 'remote', 'sugar', 'bp', 'pressure', 'ಮಾತ್ರೆ', 'ಗೋಲಿ', 'ಔಷಧಿ', 'ಕ್ಯಾಪ್ಸೂಲ್', 'ಟ್ಯಾಬ್ಲೆಟ್', 'ಕನ್ನಡಕ', 'ಲೋಟ', 'ಫೋನ್'];

/** Phrases are written in any script and read the same way as what she says. */
for (const table of [SEVERE, MILD]) {
  for (const key of Object.keys(table)) table[key] = [...new Set(table[key].map(normalize))];
}

const WEAK_HELP = ['help', 'help me', 'emergency'].map(normalize);
const ASKING = ['kya', 'kahan', 'kaise', 'kaun', 'sakte', 'sakti', 'sakta', 'can', 'could', 'where', 'how', 'what', 'with', 'button'];

/** A bare "help" or "emergency" inside an ordinary question ("emergency button kahan hai") is not a cry. */
function asking(norm: string, phrase: string): boolean {
  return WEAK_HELP.includes(phrase) && norm.split(' ').some((w) => ASKING.includes(w));
}

function negated(norm: string, phrase: string): boolean {
  if (['dont', 'do not', 'not', 'never'].some((no) => hasPhrase(norm, `${no} ${phrase}`))) return true;
  if (phrase.includes('nahi') || phrase.includes('ಇಲ್ಲ') || phrase.includes('ಬರುತ್ತಿಲ್ಲ')) return false;
  return (
    hasPhrase(norm, `${phrase} nahi`) ||
    hasPhrase(norm, `${phrase} aa nahi`) ||
    // "Seene mein dard na ho, isliye goli leti hoon": so that it does not happen.
    hasPhrase(norm, `${phrase} na ho`) ||
    hasPhrase(norm, `${phrase} na hoye`) ||
    hasPhrase(norm, `${phrase} na aaye`) ||
    hasPhrase(norm, `no ${phrase}`) ||
    hasPhrase(norm, `koi ${phrase} nahi`) ||
    hasPhrase(norm, `${phrase} ಇಲ್ಲ`) ||
    hasPhrase(norm, `${phrase} ಬರುತ್ತಿಲ್ಲ`) ||
    hasPhrase(norm, `${phrase} ಆಗುತ್ತಿಲ್ಲ`) ||
    hasPhrase(norm, `${phrase} ಆಗ್ತಿಲ್ಲ`)
  );
}

/** Reflex route: needs no wake word and no network. Severe wins over mild. */
export function detectDistress(text: string): Distress | null {
  const words = tokens(text);
  // "se" is a filler, except that removing it must never hide a phrase, so check both forms.
  // "na" is a filler ("seene mein na dard"), except as "not" before a verb ("dard na ho").
  const keep = (w: string, next: string | undefined) => !FILLERS.has(w) || ((w === 'na' || w === 'naa') && !!next && NA_VERBS.has(next));
  const forms = [words.join(' '), words.filter((w, i) => keep(w, words[i + 1])).join(' ')];
  // A low reading she volunteers ("meri sugar 55 hai") counts too, unless something severe was said.
  const reading = /\bsugar\b(?:\s+\S+){0,2}?\s+(\d{2})\b/.exec(forms[0]);
  const lowReading = reading && Number(reading[1]) >= 20 && Number(reading[1]) < 70;
  for (const [severity, table] of [['severe', SEVERE], ['mild', MILD]] as const) {
    if (severity === 'mild' && lowReading) return { severity, symptom: 'low sugar', phrase: reading![0] };
    for (const norm of forms) {
      for (const [symptom, phrases] of Object.entries(table)) {
        const phrase = phrases.find((p) => hasPhrase(norm, p) && !negated(norm, p) && !asking(norm, p));
        if (!phrase) continue;
        // "goli gir gayi" is a dropped tablet, not a fall.
        if (symptom === 'a fall' && THINGS.some((t) => hasPhrase(norm, `${t} ${phrase}`))) continue;
        return { severity, symptom, phrase };
      }
    }
  }
  return null;
}

/** Check every recognition alternative and keep the most serious reading. */
export function worstDistress(texts: string[]): Distress | null {
  const found = texts.map(detectDistress).filter((d): d is Distress => !!d);
  return found.find((d) => d.severity === 'severe') ?? found[0] ?? null;
}

const UNWELL = [
  'theek nahi', 'accha nahi', 'acchi nahi', 'not fine', 'not ok', 'not good', 'not better', 'waisa hi', 'vaisa hi', 'abhi bhi', 'kharab', 'zyada ho', 'worse', 'same',
  'ಸರಿ ಇಲ್ಲ', 'ಚೆನ್ನಾಗಿಲ್ಲ', 'ಹಾಗೇ ಇದೆ', 'ಇನ್ನೂ ಹಾಗೇ ಇದೆ', 'ಇನ್ನೂ ಇದೆ', 'ಕಡಿಮೆ ಆಗಿಲ್ಲ', 'ಜಾಸ್ತಿ ಆಗಿದೆ', 'ಹೆಚ್ಚಾಗಿದೆ', 'ಕೆಟ್ಟದಾಗಿದೆ',
  'sari illa', 'chennagilla', 'haage ide', 'innu ide',
];

/** Answer to "aap theek hain?" */
export function assessOk(text: string): 'fine' | 'unwell' | 'unclear' {
  const norm = tokens(text).join(' ');
  if (detectDistress(text) || findPhrase(norm, UNWELL)) return 'unwell';
  if (
    findPhrase(norm, [
      'theek hoon', 'theek hai', 'theek', 'kuch nahi', 'fine', 'ok', 'okay', 'accha hoon', 'acchi hoon',
      'ಚೆನ್ನಾಗಿದ್ದೇನೆ', 'ಚೆನ್ನಾಗಿದೆ', 'ಸರಿ ಇದ್ದೇನೆ', 'ಸರಿ ಇದೆ', 'ಪರವಾಗಿಲ್ಲ', 'ಏನೂ ಇಲ್ಲ', 'ಆರಾಮಾಗಿದ್ದೇನೆ',
      'chennagiddene', 'sari iddene', 'paravagilla',
    ]) ||
    ['haan', 'haan ji', 'yes', 'ji haan', 'ಹೌದು', 'ಹೌದ್ರಿ', 'haudu', 'houdu'].includes(norm)
  ) return 'fine';
  if (findPhrase(norm, ['nahi', 'no', 'ಇಲ್ಲ', 'illa'])) return 'unwell';
  return 'unclear';
}

/** Answer to "ab kaisa lag raha hai?" */
export function assessRecovery(text: string): 'better' | 'worse' | 'unclear' {
  const norm = tokens(text).join(' ');
  if (detectDistress(text) || findPhrase(norm, UNWELL)) return 'worse';
  if (findPhrase(norm, [
    'behtar', 'theek', 'accha', 'acchi', 'aaram', 'better', 'fine', 'good', 'kam hai', 'kam ho gaya', 'chala gaya',
    'ಪರವಾಗಿಲ್ಲ', 'ಕಡಿಮೆ ಆಗಿದೆ', 'ಕಡಿಮೆಯಾಗಿದೆ', 'ಸುಧಾರಿಸಿದೆ', 'ಚೆನ್ನಾಗಿದೆ', 'ಚೆನ್ನಾಗಿದ್ದೇನೆ', 'ಆರಾಮಾಗಿದೆ', 'ಹೋಗಿದೆ', 'ಸರಿ ಇದೆ', 'ವಾಸಿಯಾಗಿದೆ',
    'paravagilla', 'kadime agide', 'chennagide', 'aaramagide',
  ])) return 'better';
  if (findPhrase(norm, ['nahi', 'no', 'ಇಲ್ಲ', 'illa'])) return 'worse';
  return 'unclear';
}
