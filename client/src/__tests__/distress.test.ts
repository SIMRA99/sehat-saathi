import { describe, expect, it } from 'vitest';
import { assessOk, assessRecovery, detectDistress, worstDistress } from '../logic/distress';

describe('distress detection', () => {
  it.each(['bachao', 'seene mein dard', 'seene mein bahut tez dard ho raha hai', 'chest pain', 'saans nahi aa rahi', 'main gir gayi', 'gir gaya', 'help', 'सीने में दर्द', 'बचाओ', 'गिर गई'])(
    '%s is severe', (t) => expect(detectDistress(t)?.severity).toBe('severe'));
  it.each([['chakkar aa raha hai', 'dizzy'], ['चक्कर आ रहा है', 'dizzy'], ['ghabrahat', 'anxiety'], ['acidity ho rahi', 'acidity'], ['seene mein jalan', 'acidity'], ['neend nahi aa rahi', 'sleep'], ['kamzori', 'weakness']])(
    '%s is mild', (t, symptom) => expect(detectDistress(t)).toMatchObject({ severity: 'mild', symptom }));
  it.each(['ab chakkar nahi hai', 'seene mein dard nahi hai', 'meri goli gir gayi', 'aaj nashta accha tha', 'haan le li'])(
    '%s is not distress', (t) => expect(detectDistress(t)).toBeNull());
  it.each(['help', 'help me', 'help!', 'bachao', 'main gir gayi', 'I fell', 'emergency', 'emergency hai'])(
    '%s is still a real cry', (t) => expect(detectDistress(t)?.severity).toBe('severe'));
  it.each(['mera phone gir gaya', 'chashma gir gaya', 'remote gir gaya', 'bp gir gaya', 'kya aap meri help kar sakte ho', 'emergency button kahan hai', 'can you help me with my medicine'])(
    '%s is not an emergency', (t) => expect(detectDistress(t)).toBeNull());
  it.each(['meri sugar gir gayi', 'sugar low ho gayi'])('%s is low sugar, not a fall', (t) =>
    expect(detectDistress(t)).toMatchObject({ severity: 'mild', symptom: 'low sugar' }));
  it('keeps the most serious of the recognition alternatives', () => {
    expect(worstDistress(['chakkar', 'seene mein dard'])?.severity).toBe('severe');
  });
  it('reads replies to check-in questions', () => {
    expect(assessOk('haan')).toBe('fine');
    expect(assessOk('main theek hoon')).toBe('fine');
    expect(assessOk('theek nahi')).toBe('unwell');
    expect(assessOk('hmm woh')).toBe('unclear');
    expect(assessRecovery('ab behtar hai')).toBe('better');
    expect(assessRecovery('nahi, abhi bhi chakkar')).toBe('worse');
  });
});
