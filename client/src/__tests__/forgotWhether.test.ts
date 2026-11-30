import { describe, expect, it } from 'vitest';
import { setup } from './harness';

const DOUBT = [
  'bhool gayi ki goli li thi ya nahi', 'भूल गई कि गोली ली थी या नहीं', 'yaad nahi raha ki li', 'bhool gayi ki maine li',
  'yaad nahi', 'I forgot if I have taken it',
];

describe('doubt about having taken a dose', () => {
  it.each(DOUBT)('never says "take it now", and tells the family: "%s"', (text) => {
    for (const medicineId of ['bp', 'heart']) {
      const t = setup();
      t.saathi.triggerDose({ medicineId, ...(medicineId === 'heart' ? {} : {}) });
      t.saathi.answer();
      const alerts = t.db.get('alert').length;
      const from = t.spoken.length;
      t.hear(text);
      const said = t.spoken.slice(from).join(' ');
      expect(said).not.toContain('अभी ले लीजिए');
      expect(said).toContain('Rahul');
      expect(t.db.get('alert').length).toBeGreaterThan(alerts);
    }
  });
});
