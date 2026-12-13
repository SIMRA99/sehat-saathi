import { describe, expect, it } from 'vitest';
import { mentionsExtraDose } from '../logic/dosePolicy';
import { assessRisk, saysTakeNow, unsafeTakeNow, type RiskInput, type RiskLevel } from '../logic/risk';
import { seedProtected } from '../store/seed';

const p = seedProtected();
const assess = (heard: string, extra: Partial<RiskInput> = {}) => assessRisk({ heard, reply: '', p, ...extra });

describe('risk router: her words', () => {
  const table: Array<[string, string, RiskLevel, Partial<RiskInput>?]> = [
    // emergencies stay on the reflex path
    ['Hinglish', 'seene mein dard ho raha hai', 'emergency'],
    ['Hindi', 'सीने में दर्द हो रहा है', 'emergency'],
    ['English', 'I have chest pain', 'emergency'],
    ['Hinglish', 'main gir gayi', 'emergency'],
    ['Kannada', 'ಎದೆ ನೋವು', 'emergency'],
    // high
    ['Hinglish', 'chakkar aa raha hai', 'high'],
    ['Hindi', 'मेरी शुगर कम हो गई है', 'high'],
    ['English', 'my ankle has some swelling', 'high'],
    ['Hinglish', 'haath pe khujli ho rahi hai', 'high'],
    ['Hinglish', 'pata nahi goli li ya nahi', 'high'],
    ['Hindi', 'याद नहीं गोली ली या नहीं', 'high'],
    ['English', 'I am not sure if I took my medicine', 'high'],
    ['Hinglish', 'goli dobara le loon', 'high'],
    ['Hindi', 'मैंने दो बार गोली ले ली', 'high'],
    ['English', 'I took it twice', 'high'],
    ['Hinglish', 'bhool gayi thi, ab dobara le loon', 'high'],
    ['Hinglish', 'kya main paracetamol le sakti hoon?', 'high'],
    ['English', 'can I take my tablet with milk?', 'high'],
    ['Hinglish', 'doodh ke saath dawai kha loon kya', 'high'],
    ['Hinglish', 'aaj mithai khane ka man hai', 'high'],
    ['English', 'my neighbour gave me ibuprofen', 'high'],
    ['Hinglish', 'sugar wali goli lena bhool gayi', 'high'],
    // medium
    ['Hinglish', 'BP wali goli lena bhool gayi', 'medium'],
    ['Hinglish', 'abhi tak goli nahi li', 'medium'],
    ['Hinglish', 'haan le li', 'medium', { medicineId: 'sugar' }],
    ['Hindi', 'आज का मौसम अच्छा है', 'medium', { medicineId: 'heart' }],
    // low: harmless talk is not risky
    ['Hinglish', 'aaj mausam bahut accha hai', 'low'],
    ['Hindi', 'आज मेरा पोता आया था', 'low'],
    ['English', 'I watched a nice film yesterday', 'low'],
    ['Hinglish', 'pata nahi aaj baarish hogi ya nahi', 'low'],
    ['Hinglish', 'phir se bolo', 'low'],
    ['Hinglish', 'bazaar se phir se le aana sabzi', 'low'],
    ['English', 'we had tea again with the neighbours', 'low'],
    ['Hinglish', 'ab dard nahi hai', 'low'],
    ['Hinglish', 'haan le li', 'low', { medicineId: 'bp' }],
  ];
  it.each(table)('%s: "%s" is %s', (_lang, heard, level, extra) => {
    expect(assess(heard, extra).level).toBe(level);
  });

  it('gives a route, a score and reasons', () => {
    expect(assess('seene mein dard')).toMatchObject({ route: 'reflex', level: 'emergency', score: 100 });
    expect(assess('aaj mausam accha hai')).toEqual({ route: 'rules', level: 'low', score: 0, reasons: [] });
    const high = assess('chakkar aa raha hai', { aiWorded: true });
    expect(high.route).toBe('ai');
    expect(high.reasons).toContain('Mentions a symptom');
    expect(assess('yaad nahi goli li', { family: true }).route).toBe('family');
    expect(assess('kamzori hai', { distress: true }).route).toBe('reflex');
  });

  it('lets the AI raise the level but never lower it', () => {
    expect(assess('aaj mausam accha hai', { aiRisk: 'high' }).level).toBe('high');
    expect(assess('chakkar aa raha hai', { aiRisk: 'low' }).level).toBe('high');
    expect(assess('seene mein dard', { aiRisk: 'low' }).level).toBe('emergency');
    expect(assess('aaj mausam accha hai', { aiRisk: 'nonsense' }).level).toBe('low');
  });

  it('reads the AI draft for new claims, but not what code itself decided', () => {
    const draft = 'Please take it now.';
    expect(assess('', { reply: draft, aiWorded: true }).level).toBe('high');
    expect(assess('', { reply: draft, aiWorded: true, scripted: 'Okay, please take it.' }).level).toBe('low');
    expect(assess('', { reply: draft }).level).toBe('low');
  });
});

describe('double-dose doubts', () => {
  it('are recognised in three languages', () => {
    for (const t of ['dobara le loon', 'do baar le li', 'ek aur goli', 'दोबारा ले लूँ', 'should I take it again', 'I need another tablet', 'fir se le li', 'dobaara kha li', 'dobara le li', 'dusri baar le li', 'teen baar le li', 'dono goli kha li', 'ek aur le li', 'took it again', 'took another one']) {
      expect(mentionsExtraDose(t), t).toBe(true);
    }
    for (const t of ['phir se boliye', 'dobara batao', 'haan le li', 'take care again', 'ek goli le li']) {
      expect(mentionsExtraDose(t), t).toBe(false);
    }
  });
  it('never pass a "take it" draft', () => {
    for (const reply of ['अभी ले लीजिए।', 'Please take it now.', 'Haan, le lijiye.', 'You can take one.', 'ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.']) {
      expect(saysTakeNow(reply), reply).toBe(true);
      expect(unsafeTakeNow({ heard: 'yaad nahi goli li ya nahi', reply, p }), reply).toBe(true);
      expect(unsafeTakeNow({ heard: 'goli dobara le loon', reply, p }), reply).toBe(true);
    }
    expect(unsafeTakeNow({ heard: 'yaad nahi goli li', reply: 'Please wait. I will ask Rahul.', p })).toBe(false);
  });
});
