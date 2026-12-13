import { describe, expect, it } from 'vitest';
import { applyCallResult, talkPayload, type CallAnswer, type CallResult } from '../logic/dailyCalls';
import { setup } from './harness';

function build() {
  const t = setup();
  const result = (answer: CallAnswer, extra: Partial<CallResult> = {}): CallResult =>
    ({ id: 'r1', at: Date.now(), day: t.today, time: '09:00', medicine: 'BP', answer, said: '', ...extra });
  const apply = (answer: CallAnswer, extra: Partial<CallResult> = {}) => applyCallResult(t.saathi, result(answer, extra));
  // The sample data comes with alerts of its own: only the new ones count here.
  const seeded = t.db.get('alert').length;
  return { ...t, apply, alerts: () => t.db.get('alert').slice(seeded), consults: () => t.db.get('consult') };
}

describe('talkPayload', () => {
  it('sends only the agreed fields', () => {
    const { saathi } = build();
    const p = saathi.p;
    const payload = talkPayload(p, 'hi');
    expect(Object.keys(payload).sort()).toEqual(['elder', 'family', 'lang', 'medicines']);
    for (const m of payload.medicines) expect(Object.keys(m).sort()).toEqual(['name', 'purpose', 'times']);
    const text = JSON.stringify(payload);
    expect(text).not.toContain(p.elder.address);
    for (const c of [p.contacts.family, p.contacts.guardian, p.contacts.emergency]) expect(text).not.toContain(c.phone);
  });
});

describe('applying phone call results', () => {
  it('marks a taken dose once, and only that dose', () => {
    const t = build();
    const line = t.apply('taken', { said: 'haan li' });
    expect(line).toContain('marked taken');
    const d = t.dose('bp');
    expect(d.status).toBe('taken');
    expect(d.note).toBe('Confirmed on the medicine-time phone call');
    expect(d.confirmedAt).toBeDefined();
    expect(t.dose('sugar').status).toBe('pending');
    const before = JSON.stringify(t.db.get('dose'));
    expect(t.apply('taken')).toContain('already marked taken');
    expect(JSON.stringify(t.db.get('dose'))).toBe(before);
  });

  it('raises an info alert for a medicine the app does not have', () => {
    const t = build();
    const before = JSON.stringify(t.db.get('dose'));
    t.apply('taken', { medicine: 'Zzz' });
    expect(t.alerts()).toHaveLength(1);
    expect(t.alerts()[0].severity).toBe('info');
    expect(JSON.stringify(t.db.get('dose'))).toBe(before);
  });

  it('opens one consult when she is not sure', () => {
    const t = build();
    t.apply('unsure', { said: 'yaad nahi' });
    expect(t.dose('bp').status).toBe('unsure');
    const c = t.consults().filter((x) => x.doseId === t.dose('bp').id);
    expect(c).toHaveLength(1);
    expect(c[0].kind).toBe('unsure');
  });

  it.each(['question', 'unwell', 'no_answer'] as const)('%s raises one urgent alert and leaves the dose pending', (answer) => {
    const t = build();
    t.apply(answer, { said: 'sir ghoom raha hai' });
    expect(t.alerts()).toHaveLength(1);
    expect(t.alerts()[0].severity).toBe('urgent');
    expect(t.alerts()[0].message).toContain('sir ghoom raha hai');
    expect(t.dose('bp').status).toBe('pending');
  });

  it('says whether the family was rung on an emergency', () => {
    const rung = build();
    rung.apply('distress', { familyRung: true });
    expect(rung.alerts()[0].severity).toBe('emergency');
    expect(rung.alerts()[0].message).toContain('rang the family number');
    const notRung = build();
    notRung.apply('distress', { familyRung: false });
    expect(notRung.alerts()[0].message).toContain('No family phone call was placed');
  });

  it('later changes nothing; postponed marks a pending dose missed', () => {
    const t = build();
    t.apply('later', { reRingMin: 10 });
    expect(t.alerts()).toHaveLength(0);
    expect(t.dose('bp').status).toBe('pending');
    t.apply('postponed');
    expect(t.dose('bp').status).toBe('missed');
    expect(t.alerts()).toHaveLength(1);
    expect(t.alerts()[0].severity).toBe('urgent');
  });

  it.each(['bp', 'B.P.'])('matches the medicine name ignoring case and punctuation: %s', (name) => {
    const t = build();
    t.apply('taken', { medicine: name });
    expect(t.dose('bp').status).toBe('taken');
  });
});
