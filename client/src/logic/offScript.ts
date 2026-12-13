/**
 * Things people say that are not medicine replies and not distress, which the rules can still answer
 * well when the AI is off or down: when a medicine is due (read from the family's own schedule),
 * loneliness, asking for the family to call, and an extra dose taken by mistake.
 */
import { hasPhrase, normalize } from './normalize';

const has = (norm: string, list: string[]) => list.some((p) => hasPhrase(norm, normalize(p)));

const TIME_ASK = ['kitne baje', 'kitne bje', 'kab leni', 'kab lena', 'kab khani', 'kab khana hai', 'kis time', 'kis samay', 'what time', 'when do i take', 'when should i take', 'when is my', 'next medicine', 'next dose', 'next tablet', 'agli dawai', 'agli goli', 'agla dose', 'baaki hai', 'baaki hain', 'baki hai', 'baki hain', 'bachi hai', 'bachi hain', 'which medicines', 'what medicines', 'कितने बजे', 'कब लेनी', 'ಎಷ್ಟು ಗಂಟೆಗೆ', 'ಯಾವಾಗ ತೆಗೆದುಕೊಳ್ಳಬೇಕು'];
const MED_WORDS = ['goli', 'goliyan', 'goliyon', 'davaiyan', 'davaiyon', 'dawaiyon', 'dawai', 'dawaiyan', 'dawa', 'davai', 'medicine', 'medicines', 'tablet', 'tablets', 'capsule', 'pill', 'pills', 'dose', 'गोली', 'दवाई', 'ಮಾತ್ರೆ', 'ಔಷಧಿ'];

/** "Meri BP ki goli kitne baje hai?": the purpose named, or '' for all medicines; null if it is not such a question. */
export function medicineTimeAsk(text: string): { purpose: string; next?: boolean } | null {
  const norm = normalize(text);
  if (!has(norm, TIME_ASK) || !has(norm, [...MED_WORDS, 'bp', 'sugar', 'heart', 'dil', 'thyroid', 'vitamin', 'multivitamin'])) return null;
  return { purpose: purposeNamed(norm), ...(has(norm, ['next', 'agli', 'agla', 'अगली', 'अगला']) ? { next: true } : {}) };
}

/** The medicine a question names by what it is for, or '' when it names none. */
function purposeNamed(norm: string): string {
  return has(norm, ['bp', 'blood pressure', 'बीपी', 'ಬಿಪಿ']) ? 'bp'
    : has(norm, ['sugar', 'diabetes', 'शुगर', 'ಶುಗರ್']) ? 'sugar'
      : has(norm, ['heart', 'dil', 'दिल', 'ಹೃದಯ']) ? 'heart'
        : has(norm, ['thyroid', 'थायराइड', 'थायरॉइड']) ? 'thyroid'
          : has(norm, ['vitamin', 'multivitamin', 'विटामिन']) ? 'vitamin' : '';
}

const NAME_ASK = ['naam kya', 'nam kya', 'nam batao', 'nam bataiye', 'nam bata do', 'kya nam', 'naam bataiye', 'naam batao', 'naam bataiye', 'naam bata do', 'kya naam', 'name kya', 'what is the name', 'whats the name', 'name of my', 'what is my medicine called', 'tablet called', 'tablets called', 'medicine called', 'medicines called', 'pill called', 'what are my medicines', 'kaun kaun si dawai', 'kaun si dawai leti', 'kaunsi dawai leti', 'kaun si dawaiyan', 'kaunsi dawaiyan', 'kaun kaun si goli', 'नाम क्या', 'ಹೆಸರು ಏನು', 'ಹೆಸರೇನು'];
/** "Beta, meri dawai ka naam kya hai?": the purpose named, or '' for all medicines; null if it is not such a question. */
export function medicineNameAsk(text: string): { purpose: string } | null {
  const norm = normalize(text);
  if (!has(norm, NAME_ASK) || !has(norm, [...MED_WORDS, 'bp', 'sugar', 'heart', 'dil', 'thyroid', 'vitamin', 'multivitamin'])) return null;
  return { purpose: purposeNamed(norm) };
}

const LONELY = ['akeli', 'akela', 'akelapan', 'udaas', 'udas', 'lonely', 'feel alone', 'feeling alone', 'mann nahi lag', 'man nahi lag', 'koi baat nahi karta', 'अकेली', 'अकेला', 'उदास', 'ಒಂಟಿ', 'ಬೇಸರ'];
export const isLonely = (text: string): boolean => has(normalize(text), LONELY);

const CALL_ME = ['se baat karni', 'mujhse baat kare', 'mujhse baat karein', 'mujhse baat kar le', 'mere se baat kare', 'se baat karwa', 'baat karwa do', 'phone kare', 'phone karein', 'phone kar le', 'call kare', 'call karein', 'ko call karo', 'ko call kar do', 'ko call lagao', 'ko call laga do', 'ko phone karo', 'ko phone kar do', 'ko phone lagao', 'ko phone laga do', 'se baat karao', 'se baat kara do', 'call my son', 'call my daughter', 'call my family', 'phone my','call me back', 'ask him to call', 'ask her to call', 'tell him to call', 'tell her to call', 'want to talk to my', 'को बोलो', 'फ़ोन करे', 'ಫೋನ್ ಮಾಡಲು ಹೇಳಿ'];
export const wantsFamilyCall = (text: string): boolean => has(normalize(text), CALL_ME);

const TELL = ['ko bata dena', 'ko bata do', 'ko bata dijiye', 'ko batana', 'ko bata dete', 'ko bol dena', 'ko bol do', 'ko bolna', 'ko bolo', 'ko keh dena', 'ko keh do', 'ko kehna', 'ko kaho', 'ko khabar kar', 'tak baat pahuncha', 'tell my son', 'tell my daughter', 'tell my family', 'let my son know', 'let my daughter know', 'let him know', 'let her know', 'pass it on', 'को बता देना', 'को बता दो', 'को बोल देना', 'ಗೆ ಹೇಳಿ', 'ಅವರಿಗೆ ಹೇಳು'];
/** "Beta, Rahul ko bata dena ki kal doctor appointment hai": a message for the family. */
export function tellsFamily(text: string, names: string[] = []): boolean {
  const norm = normalize(text);
  return has(norm, TELL) || names.some((n) => n.trim() && hasPhrase(norm, normalize(`tell ${n}`)));
}

const QUESTION = ['kya', 'sakti', 'sakta', 'can i', 'should i', 'may i', 'le loon', 'le lu', 'kha loon', 'chahiye'];
const MISTAKE = ['by mistake', 'accidentally', 'galti se', 'bhool se', 'गलती से', 'ತಪ್ಪಿ'];
const TOOK = ['le li', 'le liya', 'kha li', 'kha liya', 'li hai', 'took', 'have taken', 'ली', 'खा ली', 'ತೆಗೆದುಕೊಂಡೆ'];
const EXTRA = ['do baar le li', 'do baar kha li', 'dobara le li', 'dobara kha li', 'double dose', 'took two', 'took it twice', 'taken twice', 'took an extra', 'do goli le li', 'do goli kha li', 'ek ki jagah do', 'extra goli le li', 'दो बार ले ली', 'दोबारा ले ली', 'ಎರಡು ಬಾರಿ ತೆಗೆದುಕೊಂಡೆ'];

/** She says she took a medicine twice or by mistake. A question about doing so is not this. */
export function isExtraDose(text: string): boolean {
  const norm = normalize(text);
  if (has(norm, QUESTION)) return false;
  return has(norm, EXTRA) || (has(norm, MISTAKE) && has(norm, TOOK));
}

const CARE_WORDS = [...MED_WORDS, 'doctor', 'daktar', 'hospital', 'prescription', 'parchi', 'report', 'mithai', 'meetha', 'kha loon', 'kha lu', 'pee loon', 'डॉक्टर', 'मिठाई', 'ಡಾಕ್ಟರ್'];
/** About medicines, the doctor or what she may eat, given her own avoid and allowed lists. */
export function mentionsCare(text: string, foods: string[] = []): boolean {
  const norm = normalize(text);
  return has(norm, CARE_WORDS) || foods.some((f) => f.trim() && hasPhrase(norm, normalize(f)));
}

/** Said when the words were heard clearly but none of the rules fit and there is no AI to help. */
export const NOT_UNDERSTOOD = {
  'hi-IN': (elder: string) => `माफ़ कीजिए ${elder}, यह मैं समझ नहीं पाई। मैं दवाई, तबियत और परिवार से बात कराने में मदद करती हूँ।`,
  'en-IN': (elder: string) => `Sorry ${elder}, I did not understand that. I can help with your medicines, how you feel, and reaching your family.`,
  'kn-IN': (elder: string) => `ಕ್ಷಮಿಸಿ ${elder}, ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನಾನು ಮಾತ್ರೆ, ಆರೋಗ್ಯ ಮತ್ತು ಮನೆಯವರ ಜೊತೆ ಮಾತಾಡಿಸಲು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ.`,
} as const;

/**
 * Greetings, goodbyes and thanks, as spoken in English, Hinglish, Hindi (the speech-to-text often writes
 * English words in Devanagari: "बाय", "थैंक यू") and Kannada. Only when that is all she said:
 * "hi, meri dawai kab hai" is a question, not small talk.
 */
export type SmallTalk = 'bye' | 'thanks' | 'how_are_you' | 'fine' | 'greet';
const SMALL_TALK: Array<[SmallTalk, string[]]> = [
  ['bye', ['achha chalo', 'acha chalo', 'accha chalo', 'chalo ji', 'bye bye', 'bay bay', 'ok bye', 'good bye', 'goodbye', 'bye', 'bay', 'tata', 'ta ta', 'good night', 'gud nait', 'good nite', 'gn', 'phir milenge', 'phir baat karenge', 'baad mein baat karenge', 'baad mein baat karte hain', 'alavida', 'alvida', 'see you later', 'see you', 'talk later', 'talk to you later', 'take care', 'phone rakhti hoon', 'phone rakhta hoon', 'rakhti hoon', 'rakhta hoon', 'shubh ratri', 'ಬೈ', 'ಶುಭ ರಾತ್ರಿ', 'ಮತ್ತೆ ಸಿಗೋಣ']],
  ['thanks', ['thank you', 'thank u', 'thankyou', 'thanks', 'thanku', 'thaink yu', 'thainkyu', 'shukriya', 'dhanyavaad', 'dhanyawad', 'dhanyavad', 'dhanyawaad', 'ಧನ್ಯವಾದ', 'ಧನ್ಯವಾದಗಳು', 'ಥ್ಯಾಂಕ್ಸ್']],
  ['how_are_you', ['how are you', 'how r u', 'kaisi ho', 'kaise ho', 'kaisi hain', 'kaise hain', 'kya haal hai', 'kya haal', 'kaisa hai', 'kaisi hai', 'ಹೇಗಿದ್ದೀರಾ', 'ಹೇಗಿದ್ದೀಯ', 'ಹೇಗಿದ್ದೀಯಾ']],
  ['fine', ['main fine hoon', 'fine hoon', 'i am fine', 'im fine', 'i am good', 'i am ok', 'i am okay', 'i am doing well', 'doing well', 'main theek hoon', 'main thik hoon', 'theek hoon', 'thik hoon', 'badhiya hoon', 'sab badhiya', 'sab theek hai', 'sab thik hai', 'main achhi hoon', 'achhi hoon', 'main achha hoon', 'achha hoon', 'ಚೆನ್ನಾಗಿದ್ದೇನೆ', 'ಆರಾಮಾಗಿದ್ದೇನೆ']],
  ['greet', ['good morning', 'gud morning', 'good afternoon', 'good evening', 'gud evening', 'namaste', 'namaskar', 'namaskaar', 'hello', 'helo', 'hailo', 'hii', 'hi', 'hey', 'hay', 'ram ram', 'jai shri krishna', 'radhe radhe', 'sat sri akal', 'ಹಾಯ್', 'ಹಲೋ', 'ನಮಸ್ಕಾರ']],
];
/** Words that may come along without changing what was meant: "ok bye beta", "thank you so much ji". */
const SMALL_FILLERS = new Set(['beta', 'bete', 'saathi', 'sathi', 'amma', 'ji', 'haan', 'han', 'ha', 'haanji', 'arre', 'are', 'umm', 'um', 'hmm', 'achha', 'na','ok', 'okay', 'oke', 'achha', 'acha', 'accha', 'chalo', 'theek', 'thik', 'hai', 'so', 'much', 'very', 'bahut', 'aap', 'tum', 'aapka', 'dear', 'and', 'aur', 'to', 'phir', 'ab', 'ಸರಿ'].map(normalize));
const SMALL_PHRASES = SMALL_TALK.map(([kind, list]) => [kind, [...new Set(list.map(normalize))].sort((a, b) => b.length - a.length)] as const);

export function smallTalk(text: string): SmallTalk | null {
  let rest = ` ${normalize(text)} `;
  if (rest.trim().split(' ').length > 8) return null;
  const found = new Set<SmallTalk>();
  for (const [kind, phrases] of SMALL_PHRASES) {
    for (const p of phrases) {
      const hit = ` ${p} `;
      while (rest.includes(hit)) { rest = rest.replace(hit, ' '); found.add(kind); }
    }
  }
  if (!found.size || rest.trim().split(' ').some((w) => w && !SMALL_FILLERS.has(w))) return null;
  for (const kind of ['bye', 'thanks', 'how_are_you', 'fine', 'greet'] as const) if (found.has(kind)) return kind;
  return null;
}
