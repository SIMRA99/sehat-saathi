import { describe, expect, it } from 'vitest';
import { endsWithQuestion, hasMedicineInHerWords, spellsMedicineInHindi } from '../logic/agent';

const MED = 'chhoti safed gol goli';

describe('checks on an AI-worded reminder', () => {
  it('accepts a Hindi reminder that spells the medicine as Saathi would', () => {
    const line = 'नमस्ते अम्मा। नाश्ते के बाद वाली छोटी सफेद गोल गोली का समय हो गया है। ले ली आपने?';
    expect(spellsMedicineInHindi(line, MED)).toBe(true);
    expect(endsWithQuestion(line)).toBe(true);
  });

  it('rejects a misspelt word that the looser check lets through', () => {
    // Heard from the model in a real run: "चोटी" (braid) for "छोटी" (small).
    const line = 'अम्मा, क्या आप नाश्ते के बाद वाली चोटी सफेद गोल गोली ले चुकी हैं?';
    expect(hasMedicineInHerWords(line, MED)).toBe(true);
    expect(spellsMedicineInHindi(line, MED)).toBe(false);
  });

  it('accepts the nukta spelling and leaves other scripts to the looser check', () => {
    expect(spellsMedicineInHindi('छोटी सफ़ेद गोल गोली ले ली?', MED)).toBe(true);
    expect(spellsMedicineInHindi('Amma, did you take the chhoti safed gol goli?', MED)).toBe(true);
    expect(spellsMedicineInHindi('ಅಮ್ಮ, ಮಾತ್ರೆ ತೆಗೆದುಕೊಂಡಿರಾ?', MED)).toBe(true);
  });

  it('rejects a reminder that keeps talking after its question', () => {
    expect(endsWithQuestion('छोटी सफेद गोल गोली ले चुकी हैं? मैं पूछ लूँगी।')).toBe(false);
    expect(endsWithQuestion('ले ली आपने?  ')).toBe(true);
  });
});
