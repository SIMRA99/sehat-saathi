import { describe, expect, it } from 'vitest';
import { detectDistress } from '../logic/distress';
import { setup } from './harness';

describe('distress: tell the family and say what to do', () => {
  it.each(['meri sugar low ho gayi hai', 'sugar kam ho rahi hai', 'meri sugar 55 aayi hai', 'मेरी शुगर कम हो गई है'])('low sugar: "%s"', (text) => {
    const t = setup();
    const before = t.db.get('alert').length;
    t.hear(text);
    expect(t.said()).toContain('glucose');
    expect(t.said()).toContain('Rahul');
    expect(t.db.get('alert').length).toBeGreaterThan(before);
    expect(t.saathi.alertLevel).toBe('watch');
  });
  it.each(['chakkar aa raha hai', 'pet dard ho raha hai', 'mujhe bukhar hai'])('family is told: "%s"', (text) => {
    const t = setup();
    const before = t.db.get('alert').length;
    t.hear(text);
    expect(t.db.get('alert').length).toBeGreaterThan(before);
    expect(t.said()).toContain('Rahul');
  });
  it('gives a safety instruction in an emergency', () => {
    const t = setup();
    t.hear('main gir gayi');
    expect(t.said()).toContain('उठने की कोशिश मत कीजिए');
  });
  it.each(['sugar ki goli le li', 'meri sugar 110 hai', 'sugar wali goli gir gayi', 'dard nahi hai'])('not distress: "%s"', (text) => {
    expect(detectDistress(text)).toBeNull();
  });
});
