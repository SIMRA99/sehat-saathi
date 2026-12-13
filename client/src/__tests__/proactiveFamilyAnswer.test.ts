/**
 * The family's answer to a question Saathi passed on reaches her before anything else:
 * at the next free moment (this existed), and at the greeting when she turns the voice on.
 */
import { describe, expect, it } from 'vitest';
import { atTime } from '../logic/time';
import type { ConsultChoice } from '../store/types';
import { setup } from './harness';

const HI_SKIP = 'अम्मा, Rahul ने कहा है: इस बार शुगर की लंबी सफेद गोली मत लीजिए। अगली दवाई अपने समय पर।';
const DEVANAGARI = /[ऀ-ॿ]/;

/** She is not sure about the sugar tablet, so Saathi asks the family. */
function askedFamily(t: ReturnType<typeof setup>) {
  t.saathi.triggerDose({ medicineId: 'sugar' });
  t.saathi.answer();
  t.hear('yaad nahi');
  expect(t.saathi.call).toBeNull();
  return t.db.get('consult').at(-1)!;
}

/** The answer arrives in the records without Saathi being told, as it does from the family's own device. */
function answered(t: ReturnType<typeof setup>, id: string, choice: ConsultChoice) {
  t.db.update('consult', (all) => all.map((c) => (c.id === id ? { ...c, status: 'answered' as const, answer: { choice, ts: t.saathi.now() } } : c)), 'family');
}

const relayed = (t: ReturnType<typeof setup>, id: string) => t.db.get('consult').find((c) => c.id === id)?.relayed === true;

describe("the family's answer is told to her first", () => {
  it('waits while a medicine call is going on, then is the next thing said, once', () => {
    const t = setup();
    const c = askedFamily(t);
    t.saathi.advance(15);
    t.saathi.answer();
    t.saathi.answerConsult(c.id, { choice: 'skip' });
    expect(relayed(t, c.id)).toBe(false);
    expect(t.said()).not.toContain('Rahul ने कहा है');
    t.hear('haan le li');
    t.hear('haan');
    expect(t.dose('bp').status).toBe('taken');
    t.saathi.tick();
    expect(t.spoken.at(-1)).toBe(HI_SKIP);
    expect(relayed(t, c.id)).toBe(true);
    t.saathi.tick();
    expect(t.spoken.filter((s) => s === HI_SKIP)).toHaveLength(1);
  });

  it('comes before a medicine reminder that is due at the same moment', () => {
    const t = setup();
    const c = askedFamily(t);
    answered(t, c.id, 'will_call');
    t.saathi.rec.setClock(atTime(t.today, '09:00'));
    t.spoken.length = 0;
    t.saathi.tick();
    expect(t.spoken).toEqual(['अम्मा, Rahul ने कहा है कि वे आपको फ़ोन करेंगे।']);
    expect(t.saathi.ringing).toBe(false);
    t.saathi.tick();
    expect(t.saathi.ringing).toBe(true);
  });

  it('Hindi: when she turns the voice on, the answer is said in place of the greeting, and only once', () => {
    const t = setup();
    const c = askedFamily(t);
    answered(t, c.id, 'skip');
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toEqual([HI_SKIP]);
    expect(relayed(t, c.id)).toBe(true);
    // The conversation is open, as after the greeting: she can simply answer.
    expect(t.saathi.inConversation).toBe(true);
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken.filter((s) => s === HI_SKIP)).toHaveLength(1);
    expect(t.spoken.at(-1)).toMatch(/^नमस्ते अम्मा।/);
  });

  it('English: the answer at the greeting has nothing in Devanagari', () => {
    const t = setup();
    t.saathi.setLanguage('en-IN');
    const c = askedFamily(t);
    answered(t, c.id, 'skip');
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toHaveLength(1);
    expect(t.spoken[0]).toMatch(/^Amma, Rahul said: /);
    expect(t.said()).not.toMatch(DEVANAGARI);
    expect(relayed(t, c.id)).toBe(true);
  });

  it('with no answer waiting, the greeting is the ordinary one', () => {
    const t = setup();
    askedFamily(t);
    t.spoken.length = 0;
    t.saathi.greetOnVoiceEnable();
    expect(t.spoken).toHaveLength(1);
    expect(t.spoken[0]).toMatch(/^नमस्ते अम्मा।/);
  });
});
