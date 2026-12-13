/** Speech-to-text set to Hindi often writes English words in Devanagari. They must mean the same thing. */
import { describe, expect, it } from 'vitest';
import { detectDistress } from '../logic/distress';
import { Saathi } from '../logic/engine';
import { normalize } from '../logic/normalize';
import { smallTalk } from '../logic/offScript';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

describe('English words written in Hindi script', () => {
  it.each([
    ['बाय बाय', 'bye bye'], ['थैंक यू सो मच', 'thank you so much'], ['ओके', 'ok'], ['हेलो', 'hello'], ['हाउ आर यू', 'how are you'], ['आई एम फाइन', 'i am fine'],
    ['मेडिसिन ले ली', 'medicine le li'], ['डॉक्टर ने बोला', 'doctor ne bola'], ['चेस्ट में पेन है', 'chest mein pain hai'],
  ])('%s reads as "%s"', (dev, en) => expect(normalize(dev)).toBe(en));

  it('leaves Hindi words that only look similar alone', () => {
    expect(normalize('गुड़ खा सकती हूँ')).toBe('gud kha sakti hoon'); // jaggery, not "good"
    expect(normalize('थोड़ी सी जलन')).toBe('thodi si jalan');
    expect(normalize('वो आई थी')).toBe('vo aayi thi');
  });

  it.each([
    ['चेस्ट में पेन है', 'chest pain'], ['हार्ट अटैक आ रहा है', 'chest pain'], ['ब्रीदिंग प्रॉब्लम हो रही है', 'trouble breathing'],
    ['इमरजेंसी है', 'a call for help'], ['मुझे डिज़ी लग रहा है', 'dizzy'], ['फीवर है', 'feeling ill'],
  ])('catches distress: %s', (text, symptom) => expect(detectDistress(text)?.symptom).toBe(symptom));

  it.each([['बाय', 'bye'], ['ओके बाय', 'bye'], ['थैंक्यू', 'thanks'], ['मैं फ़ाइन हूँ', 'fine'], ['टेक केयर', 'bye'], ['गुड मॉर्निंग', 'greet']])('small talk: %s', (text, kind) => {
    expect(smallTalk(text)).toBe(kind);
  });

  it('raises an emergency for chest pain said with English words, end to end', () => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
    real += 1000;
    saathi.hear({ text: 'मेरे चेस्ट में बहुत पेन हो रहा है', confidence: 0.9, alternatives: [], source: 'typed' });
    expect(saathi.alertLevel).toBe('emergency');
    expect(spoken.join(' ')).toMatch(/अलर्ट छोड़ रही|फ़ोन लगाने की कोशिश|putting an alert|trying to phone|ಎಚ್ಚರಿಕೆ ಇಡುತ್ತಿದ್ದೇನೆ|ಕರೆ ಮಾಡಲು ಪ್ರಯತ್ನಿಸುತ್ತಿದ್ದೇನೆ/);
    expect(spoken.join(' ')).not.toMatch(/108|112/);
  });
});

describe('Hinglish (Hindi and English mixed), in Roman or Hindi script, with the AI off', () => {
  const run = (line: string) => {
    let real = atTime('2026-11-27', '15:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
    real += 1000;
    saathi.hear({ text: line, confidence: 0.9, alternatives: [], source: 'typed' });
    return { said: spoken.join(' '), alert: saathi.alertLevel, decisions: db.get('decision').map((d) => d.intent) };
  };

  it.each(['108 ko call karo', '108 ko phone lagao', '११२ को कॉल करो', 'एम्बुलेंस को कॉल करो', 'Saathi, call an ambulance'])('"%s" is an emergency', (line) => {
    expect(run(line).alert).toBe('emergency');
  });

  it.each(['Saathi, maine galti se double dose le liya', 'Saathi, मैंने गलती से डबल डोज़ ले ली'])('"%s" alerts the family at once, no advice', (line) => {
    const r = run(line);
    expect(r.decisions).toContain('EXTRA_DOSE');
    expect(r.said).toContain('108');
  });

  it.each(['Saathi, Rahul ko call karo', 'Saathi, राहुल को कॉल करो', 'Saathi, beta ko phone lagao'])('"%s" asks the family to call', (line) => {
    expect(run(line).decisions).toContain('ASK_FAMILY_CALL');
  });

  it.each(['Saathi, what is my next medicine', 'Saathi, aaj kaunsi medicines baaki hain', 'Saathi, agli goli kab hai', 'Saathi, मेरी बीपी की टैबलेट कब लेनी है'])('"%s" reads the schedule', (line) => {
    expect(run(line).decisions).toContain('MEDICINE_TIMES');
  });

  it.each(['Saathi, mera pet kharab hai', 'Saathi, मेरा पेट खराब है', 'Saathi, stomach upset hai', 'Saathi, loose motion ho rahe hain', 'Saathi, mujhe body pain ho raha hai', 'Saathi, मुझे हेडेक हो रहा है'])('"%s" tells the family she is unwell', (line) => {
    expect(run(line).alert).toBe('watch');
  });

  it.each(['Saathi, I am feeling very lonely aaj', 'Saathi, मुझे बहुत लोनली फील हो रहा है'])('"%s" is heard as lonely', (line) => {
    expect(run(line).decisions).toContain('LONELY');
  });
});

describe('spoken fillers ("arre", "suno na", "woh matlab", "beta") do not hide what she means', () => {
  const run = (line: string) => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
    saathi.greetOnVoiceEnable(); spoken.length = 0; real += 5000;
    saathi.hear({ text: line, confidence: 0.9, alternatives: [line], source: 'voice' });
    return { said: spoken.join(' '), alert: saathi.alertLevel, decisions: db.get('decision').map((d) => d.intent) };
  };

  it.each(['arre suno na, mere seene mein na bahut dard ho raha hai', 'अरे सुनो ना, मेरे सीने में ना बहुत दर्द हो रहा है', 'woh kya hai na beta, saans lene mein thodi taklif hai', 'woh saans na phool rahi hai'])('emergency: %s', (line) => {
    expect(run(line).alert).toBe('emergency');
  });

  it('"dard na ho" (so that it does not hurt) is not an emergency', () => {
    expect(detectDistress('seene mein dard na ho isliye goli leti hoon')).toBeNull();
  });

  it.each([
    ['arre beta suno na, Rahul ko bata dena ki kal doctor ke paas jaana hai', 'MESSAGE_FOR_FAMILY'],
    ['अरे बेटा सुनो ना, राहुल को बोल देना कि कल डॉक्टर के पास जाना है', 'MESSAGE_FOR_FAMILY'],
    ['haan ji beta, woh matlab meri BP wali goli kitne baje leni hai', 'MEDICINE_TIMES'],
    ['arre haan, woh na, maine galti se do baar goli le li', 'EXTRA_DOSE'],
    ['बेटा ज़रा राहुल को फ़ोन लगा दो ना', 'ASK_FAMILY_CALL'],
    ['dekho beta, woh kya hai na, aaj mann nahi lag raha, akeli si lag rahi hoon', 'LONELY'],
    ['haan haan theek hai, thank you beta', 'SMALL_TALK_THANKS'],
    ['अच्छा ठीक है बेटा, चलो बाय', 'SMALL_TALK_BYE'],
  ])('%s → %s', (line, intent) => {
    expect(run(line).decisions).toContain(intent);
  });

  it('a bare "achha achha" is acknowledged, not "I could not hear you"', () => {
    expect(run('achha achha').said).toBe('ठीक है अम्मा।');
  });
});

describe('"what is my medicine called?" is answered from the names the family entered', () => {
  const ask = async (line: string) => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, async () => ({ status: 'error' }));
    saathi.greetOnVoiceEnable(); spoken.length = 0; real += 5000;
    saathi.hear({ text: line, confidence: 0.9, alternatives: [line], source: 'voice' });
    await new Promise((res) => setTimeout(res, 20));
    return { said: spoken.join(' '), decisions: db.get('decision').map((d) => d.intent) };
  };
  it.each(['बेटा, मेरा दवाई का नाम क्या है?', 'beta meri dawai ka naam kya hai', 'what is the name of my medicine', 'मेरी दवाइयों के नाम बताओ', 'kaun kaun si dawai leti hoon main'])('%s', async (line) => {
    const r = await ask(line);
    expect(r.said).toContain('Thyroxine');
    expect(r.said).toContain('Glimepiride');
    expect(r.said).toContain('Amlodipine');
    expect(r.said).toContain('Multivitamin');
  });
  it('names only the BP medicine when she asks about that one', async () => {
    const r = await ask('meri BP ki goli ka naam kya hai');
    expect(r.said).toContain('Amlodipine');
    expect(r.said).not.toContain('Thyroxine');
  });
});
