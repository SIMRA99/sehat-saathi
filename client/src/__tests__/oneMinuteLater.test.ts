import { describe, expect, it } from 'vitest';
import { setup } from './harness';

/** "I will take it in 1 minute" on a dose call: Saathi rings again one minute later, not half an hour later. */
describe('a dose put off by one minute', () => {
  const english = [
    'I will take the medicine in 1 minute',
    'I will take it in one minute',
    'I will take it in a minute',
    'give me a minute',
    'one minute please',
    'remind me in 1 minute',
    'call me back in one minute',
  ];
  for (const phrase of english) {
    it(`English: "${phrase}"`, () => {
      const t = setup();
      t.db.update('protected_item', (p) => { p.elder.language = 'en-IN'; }, 'family');
      t.saathi.triggerDose({ medicineId: 'bp' });
      t.saathi.answer();
      t.hear(phrase);
      expect(t.dose('bp')).toMatchObject({ status: 'pending', callbacks: 1 });
      expect(t.spoken.at(-1)).toBe('Okay, I will remind you in 1 minute.');
      expect(t.saathi.ringing).toBe(false);
      t.saathi.advance(1);
      expect(t.saathi.ringing).toBe(true);
    });
  }

  const hindi = ['ek minute mein le lungi', 'ek minute baad', 'एक मिनट में ले लूंगी', '1 मिनट बाद', 'bas ek minute'];
  for (const phrase of hindi) {
    it(`Hindi: "${phrase}"`, () => {
      const t = setup();
      t.saathi.triggerDose({ medicineId: 'bp' });
      t.saathi.answer();
      t.hear(phrase);
      expect(t.dose('bp')).toMatchObject({ status: 'pending', callbacks: 1 });
      expect(t.spoken.at(-1)).toBe('ठीक है, 1 मिनट बाद याद दिलाऊंगी।');
      t.saathi.advance(1);
      expect(t.saathi.ringing).toBe(true);
    });
  }
});
