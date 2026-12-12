import { describe, expect, it } from 'vitest';
import { Saathi } from '../logic/engine';
import { smallTalk } from '../logic/offScript';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

describe('recognising small talk in English, Hinglish, Hindi and Kannada', () => {
  it.each([
    ['bye', 'bye'], ['ok bye beta', 'bye'], ['बाय बाय', 'bye'], ['चलो बाय', 'bye'], ['theek hai bye', 'bye'], ['good night', 'bye'], ['गुड नाइट', 'bye'], ['phir milenge', 'bye'], ['achha chalo', 'bye'], ['ಬೈ', 'bye'],
    ['thank you so much', 'thanks'], ['थैंक यू', 'thanks'], ['shukriya ji', 'thanks'], ['धन्यवाद', 'thanks'], ['ಧನ್ಯವಾದ', 'thanks'],
    ['how are you', 'how_are_you'], ['aap kaise ho', 'how_are_you'], ['कैसी हो', 'how_are_you'],
    ['i am fine', 'fine'], ['main theek hoon', 'fine'], ['मैं ठीक हूँ', 'fine'],
    ['hi', 'greet'], ['Hello!', 'greet'], ['हाय', 'greet'], ['हेलो', 'greet'], ['namaste ji', 'greet'], ['good morning', 'greet'], ['ನಮಸ್ಕಾರ', 'greet'],
  ])('%s → %s', (text, kind) => expect(smallTalk(text)).toBe(kind));

  it.each(['hi, meri dawai kab hai', 'bye ke baad goli leni hai kya', 'thank you, mujhe chakkar aa raha hai', 'theek hai', 'haan'])('is not small talk when more was said: %s', (text) => {
    expect(smallTalk(text)).toBeNull();
  });
});

function setup() {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => demoTables(real));
  const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
  const hear = (text: string, after = 2000) => { real += after; saathi.hear({ text, confidence: 0.95, alternatives: [text], source: 'typed' }); };
  return { saathi, spoken, hear, wait: (ms: number) => { real += ms; } };
}

describe('small talk in a conversation', () => {
  it('answers a bare greeting even when no conversation is open', () => {
    const t = setup();
    t.hear('hello');
    expect(t.spoken.at(-1)).toContain('नमस्ते');
    expect(t.saathi.inConversation).toBe(true);
  });

  it('says goodbye to a "bye" after the conversation window has closed, and closes the conversation', () => {
    const t = setup();
    t.saathi.greetOnVoiceEnable();
    t.saathi.spoke();
    t.hear('bye', 30_000); // past the 15-second window
    expect(t.spoken.at(-1)).toContain('फिर बात करेंगे');
    t.saathi.spoke();
    expect(t.saathi.inConversation).toBe(false);
  });

  it('ignores a stray "bye" long after Saathi last spoke', () => {
    const t = setup();
    t.saathi.greetOnVoiceEnable();
    t.saathi.spoke();
    const before = t.spoken.length;
    t.hear('bye', 10 * 60_000);
    expect(t.spoken.length).toBe(before);
  });

  it('thanks and "how are you" get a reply without the AI, not "I could not hear you"', () => {
    const t = setup();
    t.saathi.greetOnVoiceEnable();
    t.hear('थैंक यू');
    expect(t.spoken.at(-1)).toContain('कोई बात नहीं');
    t.hear('aap kaise ho');
    expect(t.spoken.at(-1)).toContain('मैं ठीक हूँ');
    expect(t.spoken.join(' ')).not.toContain('सुन नहीं पाई');
  });

  it('never takes over a symptom conversation or a dose call', () => {
    const t = setup();
    t.hear('chakkar aa raha hai');
    const lines = t.spoken.length;
    t.hear('thank you');
    expect(t.spoken.slice(lines).join(' ')).not.toContain('कोई बात नहीं, अम्मा। मैं यहीं हूँ');
  });
});
