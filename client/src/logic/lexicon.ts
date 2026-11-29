/**
 * Shared Hindi lexicon: [Devanagari, Roman] pairs.
 * Read one way to normalise what Chrome hears (Devanagari -> Roman), and the other
 * way so a Hindi voice pronounces Saathi's Roman script correctly.
 * The FIRST pair for a Roman word is the one used for speech.
 */
export const PHRASES: Array<[string, string]> = [
  ['ले ली', 'le li'], ['ले लिया', 'le liya'], ['खा ली', 'kha li'], ['खा लिया', 'kha liya'],
  ['बाद में', 'baad mein'], ['याद नहीं', 'yaad nahi'], ['पता नहीं', 'pata nahi'], ['सीने में दर्द', 'seene mein dard'],
  ['गिर गई', 'gir gayi'], ['गिर गयी', 'gir gayi'], ['गिर गया', 'gir gaya'],
];

export const WORDS: Array<[string, string]> = [
  // replies
  ['हां', 'haan'], ['हा', 'haan'], ['जी', 'ji'], ['नहीं', 'nahi'], ['नही', 'nahi'], ['ना', 'na'], ['सही', 'sahi'], ['ठीक', 'theek'],
  ['ले', 'le'], ['ली', 'li'], ['लिया', 'liya'], ['लीं', 'li'], ['लिए', 'liye'], ['खा', 'kha'], ['खाई', 'khayi'], ['खाया', 'khaya'],
  ['चुकी', 'chuki'], ['चुका', 'chuka'], ['लेती', 'leti'], ['लेता', 'leta'], ['लूंगी', 'lungi'], ['लूंगा', 'lunga'], ['खाती', 'khati'],
  ['रही', 'rahi'], ['रहा', 'raha'], ['रहे', 'rahe'], ['हूं', 'hoon'], ['हुं', 'hoon'], ['है', 'hai'], ['हैं', 'hain'], ['था', 'tha'], ['थी', 'thi'],
  ['हो', 'ho'], ['गया', 'gaya'], ['गई', 'gayi'], ['गयी', 'gayi'], ['अभी', 'abhi'], ['बाद', 'baad'], ['में', 'mein'], ['थोड़ी', 'thodi'], ['थोड़ा', 'thoda'],
  ['देर', 'der'], ['मिनट', 'minute'], ['घंटा', 'ghanta'], ['घंटे', 'ghante'], ['आधे', 'aadhe'], ['आधा', 'aadha'], ['याद', 'yaad'], ['पता', 'pata'], ['शायद', 'shayad'],
  ['कौन', 'kaun'], ['कौनसी', 'kaunsi'], ['सी', 'si'], ['सा', 'sa'], ['क्या', 'kya'], ['फिर', 'phir'], ['से', 'se'], ['बोलो', 'bolo'], ['बोलिए', 'boliye'],
  ['समझ', 'samajh'], ['आया', 'aaya'], ['आई', 'aayi'], ['दोबारा', 'dobara'], ['खत्म', 'khatam'], ['ख़त्म', 'khatam'], ['बची', 'bachi'], ['बचा', 'bacha'],
  // medicines and routine
  ['गोली', 'goli'], ['गोलियां', 'goliyan'], ['दवाई', 'dawai'], ['दवा', 'dawa'], ['कैप्सूल', 'capsule'], ['शुगर', 'sugar'], ['बीपी', 'bp'], ['दिल', 'dil'], ['वाली', 'wali'], ['वाला', 'wala'],
  ['छोटी', 'chhoti'], ['लंबी', 'lambi'], ['सफेद', 'safed'], ['सफ़ेद', 'safed'], ['गोल', 'gol'], ['गुलाबी', 'gulabi'], ['पीली', 'peeli'], ['बड़ी', 'badi'],
  ['नाश्ता', 'nashta'], ['नाश्ते', 'nashte'], ['खाना', 'khana'], ['खाने', 'khaane'], ['रात', 'raat'], ['सुबह', 'subah'], ['दोपहर', 'dopahar'], ['शाम', 'shaam'],
  ['नहाने', 'nahaane'], ['नहा', 'naha'], ['बजे', 'baje'], ['करती', 'karti'], ['करता', 'karta'], ['किया', 'kiya'], ['कर', 'kar'], ['कहती', 'kehti'], ['कहता', 'kehta'], ['बोलती', 'bolti'], ['को', 'ko'], ['मैं', 'main'],
  // health
  ['चक्कर', 'chakkar'], ['बचाओ', 'bachao'], ['सीने', 'seene'], ['छाती', 'chhati'], ['दर्द', 'dard'], ['सांस', 'saans'], ['गिर', 'gir'], ['घबराहट', 'ghabrahat'],
  ['एसिडिटी', 'acidity'], ['जलन', 'jalan'], ['नींद', 'neend'], ['कमज़ोरी', 'kamzori'], ['कमजोरी', 'kamzori'], ['मदद', 'madad'], ['हेल्प', 'help'], ['करो', 'karo'],
  ['आ', 'aa'], ['बहुत', 'bahut'], ['तेज़', 'tez'], ['तेज', 'tez'], ['अच्छा', 'accha'], ['अच्छी', 'acchi'], ['बेहतर', 'behtar'], ['आराम', 'aaram'], ['वैसा', 'waisa'], ['ही', 'hi'], ['भी', 'bhi'], ['अब', 'ab'], ['कुछ', 'kuch'],
  ['साथी', 'saathi'], ['धन्यवाद', 'dhanyavaad'], ['बस', 'bas'],
  // numbers
  ['एक', 'ek'], ['दो', 'do'], ['तीन', 'teen'], ['चार', 'chaar'], ['पांच', 'paanch'], ['छह', 'chhe'], ['छः', 'chhe'], ['सात', 'saat'], ['आठ', 'aath'], ['नौ', 'nau'], ['दस', 'das'],
  ['ग्यारह', 'gyarah'], ['बारह', 'barah'], ['तेरह', 'terah'], ['चौदह', 'chaudah'], ['पंद्रह', 'pandrah'], ['सोलह', 'solah'], ['सत्रह', 'satrah'], ['अठारह', 'atharah'], ['उन्नीस', 'unnis'], ['बीस', 'bees'],
  ['तीस', 'tees'], ['चालीस', 'chalis'], ['पचास', 'pachas'], ['साठ', 'saath'], ['सत्तर', 'sattar'], ['अस्सी', 'assi'], ['नब्बे', 'nabbe'], ['सौ', 'sau'],
  // words Saathi speaks
  ['अम्मा', 'amma'], ['नमस्ते', 'namaste'], ['आप', 'aap'], ['आपने', 'aapne'], ['तो', 'toh'], ['के', 'ke'], ['की', 'ki'], ['का', 'ka'], ['समय', 'time'], ['टाइम', 'time'],
  ['लीजिए', 'lijiye'], ['लेंगी', 'lengi'], ['लाइन', 'line'], ['पर', 'par'], ['यहीं', 'yahin'], ['कोई', 'koi'], ['बात', 'baat'], ['अपना', 'apna'], ['डिब्बा', 'dabba'], ['देखिए', 'dekhiye'],
  ['आज', 'aaj'], ['और', 'aur'], ['मत', 'mat'], ['बता', 'bata'], ['बताती', 'batati'], ['देती', 'deti'], ['दिलाऊंगी', 'dilaungi'], ['दिला', 'dila'], ['सुनाई', 'sunai'], ['दिया', 'diya'],
  ['टीवी', 'tv'], ['धीरे', 'dheere'], ['दीजिए', 'dijiye'], ['पायी', 'paayi'], ['पाई', 'paayi'], ['बारे', 'baare'], ['पूछ', 'pooch'], ['कितनी', 'kitni'], ['कितने', 'kitne'], ['कितना', 'kitna'],
  ['बची', 'bachi'], ['स्ट्रिप', 'strip'], ['फोटो', 'photo'], ['भेज', 'bhej'], ['बैठ', 'baith'], ['जाइए', 'jaiye'], ['चेक', 'check'], ['कीजिए', 'kijiye'],
  ['ग्लूकोज़', 'glucose'], ['टैबलेट', 'tablet'], ['या', 'ya'], ['मीठा', 'meetha'], ['गुनगुने', 'gungune'], ['पानी', 'paani'], ['चुस्की', 'chuski'], ['सीधा', 'seedha'], ['बैठिए', 'baithiye'],
  ['आंखें', 'aankhen'], ['बंद', 'band'], ['करके', 'karke'], ['सांस', 'saans'], ['लगे', 'lage'], ['लग', 'lag'], ['कैसा', 'kaisa'], ['आ', 'aa'], ['रही', 'rahi'], ['मदद', 'madad'],
  ['साढ़े', 'saadhe'], ['साढे', 'saadhe'], ['खाती', 'khati'], ['नहाती', 'nahati'], ['वाले', 'wale'],
  ['खबर', 'khabar'], ['घबराइए', 'ghabraiye'], ['सुन', 'sun'], ['रही', 'rahi'], ['लेकिन', 'lekin'], ['आधे', 'aadhe'], ['बार', 'baar'], ['चुकी', 'chuki'],
  // Devanagari safety, medical, and dose terms (kept after first entries to preserve toDevanagari)
  ['गैस', 'gas'], ['चीनी', 'cheeni'], ['हलवा', 'halwa'], ['पेनिसिलिन', 'penicillin'],
  ['पैरासिटामोल', 'paracetamol'], ['पैरासीटामोल', 'paracetamol'], ['क्रोसिन', 'crocin'], ['डिस्प्रिन', 'disprin'],
  ['एस्पिरिन', 'aspirin'], ['इबुप्रोफेन', 'ibuprofen'], ['आइबुप्रोफेन', 'ibuprofen'], ['कॉम्बिफ्लैम', 'combiflam'],
  ['इंसुलिन', 'insulin'], ['सॉर्बिट्रेट', 'sorbitrate'], ['डाइजीन', 'digene'], ['ईनो', 'eno'], ['डोलो', 'dolo'],
  ['पेनकिलर', 'painkiller'], ['एंटीबायोटिक', 'antibiotic'], ['एंटासिड', 'antacid'],
  ['डबल', 'double'], ['दुगनी', 'dugni'], ['दोगुनी', 'dugni'], ['एक्स्ट्रा', 'extra'], ['ज्यादा', 'zyada'], ['ज़्यादा', 'zyada'],
  ['डोज', 'dose'], ['डोज़', 'dose'], ['खुराक', 'dose'], ['एमजी', 'mg'], ['मिलीग्राम', 'mg'], ['एमएल', 'ml'],
  ['पीजिए', 'pijiye'], ['खाइए', 'khaiye'], ['लगाइए', 'lagaiye'], ['दें', 'dein'], ['लें', 'lein'],
  ['दूं', 'doon'], ['लूं', 'loon'], ['खाऊं', 'khaun'], ['पियूं', 'piyun'],
  ['जुकाम', 'zukam'], ['ज़ुकाम', 'zukam'], ['बुखार', 'bukhar'], ['खांसी', 'khansi'],
  ['साइड', 'side'], ['इफेक्ट', 'effect'], ['इफ़ेक्ट', 'effect'], ['ओवरडोज', 'overdose'], ['ओवरडोज़', 'overdose'],
  ['नॉर्मल', 'normal'], ['प्रेशर', 'pressure'], ['रीडिंग', 'reading'], ['ब्लड', 'blood'], ['हाई', 'high'], ['लो', 'low'],
  ['सकती', 'sakti'], ['सकता', 'sakta'], ['सकते', 'sakte'], ['मेरा', 'mera'], ['मेरी', 'meri'],
  ['लाल', 'laal'], ['नीली', 'neeli'], ['हरी', 'hari'], ['दादी', 'dadi'], ['नानी', 'nani'],
  ['पच्चीस', 'pachees'], ['पैंतालीस', 'paitalees'], ['मिनटों', 'minute'], ['मिनिट', 'minute'], ['घंटों', 'ghante'],
  ['उठने', 'uthne'], ['पूजा', 'pooja'], ['सोने', 'sone'], ['पहले', 'pehle'],
];
