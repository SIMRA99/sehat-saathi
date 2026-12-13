/** With English chosen, nothing Saathi says aloud may contain Devanagari. */
import { describe, expect, it } from 'vitest';
import { Saathi } from '../logic/engine';
import { tidyReply } from '../logic/tidyReply';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables, seedTables } from '../store/seed';
import { setup } from './harness';

const DEVANAGARI = /[\u0900-\u097F]/;

const english = () => {
  const t = setup();
  t.saathi.setLanguage('en-IN');
  return t;
};

describe('English only', () => {
  it('has English sample data when English is chosen, and Hindi data unchanged by default', () => {
    const now = atTime('2026-11-27', '12:00');
    const strings: string[] = [];
    // The medicine unit "goli" is an internal key, not typed text.
    const walk = (v: unknown, key = '') => {
      if (typeof v === 'string') { if (key !== 'unit') strings.push(v); } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
      else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k));
    };
    const en = demoTables(now, 'en-IN');
    walk(en);
    expect(strings.length).toBeGreaterThan(100);
    for (const s of strings) {
      expect(s).not.toMatch(DEVANAGARI);
      expect(s).not.toMatch(/goli|safed|chhoti|rasoi|almari|subah|dawai/i);
    }
    expect(en.protected_item.elder.language).toBe('en-IN');
    expect(demoTables(now)).toEqual(demoTables(now, 'hi-IN'));
    expect(demoTables(now).protected_item.medicines[0].description).toBe('bahut chhoti safed goli');
  });

  it('greets in English', () => {
    const t = english();
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken.length).toBeGreaterThan(0);
    expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it('runs the morning dose call without Devanagari', () => {
    const t = english();
    t.startMorning();
    t.hear('yes I took it');
    t.hear('yes');
    expect(t.spoken.length).toBeGreaterThan(0);
    expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it.each([
    ['later'],
    ['I have not taken it'],
    ['I do not remember if I took it'],
  ])('answers "%s" on the dose call in English', (line) => {
    const t = english();
    t.startMorning();
    t.hear(line);
    expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it.each([
    ['can I eat a mango after my tablet'],
    ['I am feeling dizzy'],
    ['I have chest pain'],
    ['who are you'],
    ['good morning'],
    ['I took two tablets by mistake'],
  ])('answers "%s" in English', (line) => {
    const t = english();
    t.saathi.greetOnVoiceEnable();
    t.hear(line);
    expect(t.spoken.length).toBeGreaterThan(1);
    expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it('refuses an AI reply that mixes Hindi script into English', () => {
    expect(tidyReply('Namaste Amma, मैं Saathi बोल रही हूँ', 'en-IN')).toBe('');
    expect(tidyReply('Hello Amma, I am here.', 'en-IN')).toBe('Hello Amma, I am here.');
  });

  it('opens the morning call with English words and English sample data', () => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => seedTables(real, undefined, 'en-IN'));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
    saathi.setLanguage('en-IN');
    saathi.advance(15);
    saathi.answer();
    const said = spoken.join(' | ');
    expect(said.length).toBeGreaterThan(0);
    expect(said).not.toMatch(/subah|dopahar|shaam|raat|goli|after-breakfast/i);
    expect(said).not.toMatch(DEVANAGARI);
    expect(said).toMatch(/after breakfast/);
  });

  it('still speaks Hindi in Devanagari when Hindi is chosen', () => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => real, undefined);
    saathi.greetOnVoiceEnable(); spoken.length = 0; real += 5000;
    saathi.hear({ text: 'achha achha', confidence: 0.9, alternatives: ['achha achha'], source: 'voice' });
    expect(spoken.join(' ')).toMatch(DEVANAGARI);
  });
});
