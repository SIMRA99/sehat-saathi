/** With English chosen, nothing Saathi says aloud may contain Devanagari. */
import { describe, expect, it } from 'vitest';
import { Saathi } from '../logic/engine';
import { tidyReply } from '../logic/tidyReply';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';
import { setup } from './harness';

const DEVANAGARI = /[\u0900-\u097F]/;

const english = () => {
  const t = setup();
  t.saathi.setLanguage('en-IN');
  return t;
};

describe('English only', () => {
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
