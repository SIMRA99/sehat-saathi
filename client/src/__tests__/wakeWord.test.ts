import { describe, expect, it } from 'vitest';
import { stripWakeWord } from '../voice/listeningLoop';

const WAKE = 'saathi, beta';

describe('wake word', () => {
  it('finds the wake word anywhere in what was said', () => {
    expect(stripWakeWord('Saathi, BP wali kaunsi hai?', WAKE)).toBe('bp wali kaunsi hai');
    expect(stripWakeWord('सुनो साथी, क्या मैं आम खा सकती हूँ?', WAKE)).toBe('suno kya main aam kha sakti hoon');
    expect(stripWakeWord('बेटा, क्या मैं आम खा सकती हूँ?', WAKE)).toBe('kya main aam kha sakti hoon');
  });

  it('accepts what speech-to-text hears when the wake word is said first', () => {
    // Heard from Sarvam saaras:v4 for a spoken "साथी, ...".
    expect(stripWakeWord('साथ ही, क्या मैं आम खा सकती हूँ?', WAKE)).toBe('kya main aam kha sakti hoon');
    expect(stripWakeWord('साठी, बीपी वाली गोली कौन सी है?', WAKE)).toBe('bp wali goli kaun si hai');
    expect(stripWakeWord('साखी।', WAKE)).toBe('');
    expect(stripWakeWord('साथ ही।', WAKE)).toBe('');
  });

  it('does not wake on those words in the middle of a sentence, or without a wake word', () => {
    expect(stripWakeWord('मैं उसके साथ ही जाऊँगी', WAKE)).toBeNull();
    expect(stripWakeWord('आज मौसम अच्छा है', WAKE)).toBeNull();
    // A mishearing only counts for a wake word the family has kept.
    expect(stripWakeWord('साथ ही, सुनो', 'beta')).toBeNull();
  });
});
