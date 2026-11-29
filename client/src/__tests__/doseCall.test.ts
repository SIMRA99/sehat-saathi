import { describe, expect, it } from 'vitest';
import { setup } from './harness';

describe('dose call (acceptance checklist)', () => {
  it('rings, confirms by repeat-back, logs taken and reduces stock, one medicine at a time', () => {
    const t = setup();
    t.db.update('state', (s) => { s.learningStart = t.today; });
    t.saathi.advance(15);
    expect(t.saathi.call?.state).toBe('RINGING');
    t.saathi.answer();
    expect(t.said()).toContain('Amma, nashte ke baad wali chhoti safed gol goli ka time ho gaya. Le li?');
    t.hear('हाँ ले ली');
    expect(t.saathi.call?.state).toBe('CONFIRM');
    expect(t.dose('bp').status).toBe('pending');
    t.hear('हां सही');
    expect(t.dose('bp')).toMatchObject({ status: 'taken', transcript: 'हाँ ले ली · हां सही' });
    expect(t.db.get('dose').filter((d) => d.date === t.today && d.status === 'taken')).toHaveLength(1);
    expect(t.said()).toContain('lambi safed goli');
    t.hear('le li');
    t.hear('haan');
    expect(t.dose('sugar').status).toBe('taken');
    expect(t.db.get('stock').find((s) => s.medicineId === 'bp')!.count).toBe(12);
    expect(t.saathi.call).toBeNull();
    // learning phase: one short question afterwards
    expect(t.saathi.question).not.toBeNull();
    t.hear('saadhe nau baje');
    expect(t.db.get('episode').some((e) => e.type === 'routine' && e.data?.value === '09:30')).toBe(true);
  });

  it('allows at most two callbacks', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'bp' });
    for (let i = 0; i < 2; i++) {
      t.saathi.answer();
      t.hear('baad mein');
      expect(t.dose('bp')).toMatchObject({ status: 'pending', callbacks: i + 1 });
      t.saathi.question = null;
      t.saathi.advance(31);
      expect(t.saathi.ringing).toBe(true);
    }
    t.saathi.answer();
    t.hear('baad mein');
    expect(t.dose('bp')).toMatchObject({ status: 'missed', callbacks: 2 });
    expect(t.db.get('task').filter((x) => x.kind === 'callback')).toHaveLength(2);
  });

  it('logs unsure, asks the family and never prompts again', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('yaad nahi');
    expect(t.said()).toContain('dabba dekhiye');
    t.hear('pata nahi');
    expect(t.dose('bp').status).toBe('unsure');
    expect(t.db.get('alert').at(-1)!.title).toContain('not sure');
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'unsure', status: 'open', doseId: t.dose('bp').id });
    expect(t.said()).not.toMatch(/le lijiye/);
    t.saathi.question = null;
    t.saathi.advance(120);
    // Sugar is due and rings; the unsure BP dose is not in the call.
    expect(t.saathi.call?.doses.map((d) => d.medicineId)).toEqual(['sugar']);
    t.saathi.end();
    t.saathi.triggerDose({ medicineId: 'bp' });
    expect(t.saathi.call).toBeNull();
    expect(t.db.get('decision').at(-1)!.guardrails.some((g) => !g.passed)).toBe(true);
  });

  it('treats a low-risk dose still in the box as not taken, and checks back in 10 minutes', () => {
    const t = setup();
    t.startMorning();
    t.hear('yaad nahi');
    t.hear('haan goli dabbe mein hai');
    expect(t.said()).toContain('Main 10 minute baad poochungi.');
    expect(t.db.get('task').some((x) => x.kind === 'follow_up' && x.doseId === t.dose('bp').id && !x.done)).toBe(true);
  });

  it('never suggests a pill-box check for a high-risk medicine: the family decides', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'sugar' });
    t.saathi.answer();
    t.hear('yaad nahi');
    expect(t.said()).not.toContain('dabba dekhiye');
    expect(t.dose('sugar').status).toBe('unsure');
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'unsure', doseId: t.dose('sugar').id });
    expect(t.db.get('decision').at(-1)!.guardrails.some((g) => g.rule === 'Extra-dose risk' && !g.passed)).toBe(true);
  });

  it('"okay" means she will take it: asks again after 10 minutes, and reminds again on "no"', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('theek hai');
    expect(t.said()).toContain('Main 10 minute baad poochungi.');
    expect(t.saathi.call).toBeNull();
    t.saathi.question = null;
    t.saathi.advance(10);
    expect(t.saathi.ringing).toBe(true);
    t.saathi.answer();
    expect(t.spoken.at(-1)).toBe('Amma, aapne nashte ke baad wali chhoti safed gol goli le li?');
    t.hear('nahi');
    expect(t.dose('bp')).toMatchObject({ status: 'pending', followUps: 2 });
    t.saathi.question = null;
    t.saathi.advance(10);
    t.saathi.answer();
    t.hear('haan le li');
    t.hear('haan');
    expect(t.dose('bp').status).toBe('taken');
  });

  it('gives up after three reminders and tells the family', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('abhi leti hoon');
    for (let i = 0; i < 2; i++) {
      t.saathi.question = null;
      t.saathi.advance(10);
      t.saathi.answer();
      t.hear('nahi');
    }
    expect(t.dose('bp').status).toBe('missed');
    expect(t.db.get('alert').at(-1)!.title).toContain('Missed dose');
  });

  it('"I forgot" is logged and reported, and she is reminded while it is still on time', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('main bhool gayi');
    expect(t.db.get('episode').at(-1)!.type === 'forgot' || t.db.get('episode').some((e) => e.type === 'forgot' && e.text.includes('BP'))).toBe(true);
    expect(t.db.get('alert').some((a) => a.title.includes('forgot'))).toBe(true);
    expect(t.said()).toContain('Abhi le lijiye.');
  });

  it('past the doctor\'s window, gives no instruction and asks the family', () => {
    const t = setup();
    t.saathi.advance(15);
    t.saathi.answer();
    t.hear('baad mein');
    t.hear('baad mein');
    t.saathi.question = null;
    t.saathi.advance(120);
    t.saathi.answer();
    t.hear('abhi leti hoon');
    expect(t.said()).toContain('Iska samay nikal gaya hai');
    expect(t.said()).not.toMatch(/Theek hai, le lijiye/);
    expect(t.db.get('consult').some((c) => c.kind === 'late')).toBe(true);
  });

  it('passes the family\'s answer on to her, in their name', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'sugar' });
    t.saathi.answer();
    t.hear('yaad nahi');
    const c = t.db.get('consult').at(-1)!;
    t.saathi.answerConsult(c.id, { choice: 'skip' });
    expect(t.spoken.at(-1)).toBe('Amma, Rahul ne kaha hai: is baar Sugar ki lambi safed goli mat lijiye. Agli dawai apne samay par.');
    expect(t.db.get('consult').at(-1)).toMatchObject({ status: 'answered', relayed: true });
  });

  it('never counts an unclear or low-confidence reply as confirmation', () => {
    const t = setup();
    t.startMorning();
    t.hear('haan le li', 0.3);
    expect(t.said()).toContain('phir se boliye');
    t.hear('haan le li', 0.3);
    expect(t.said()).toContain('TV thoda dheere');
    t.hear('haan le li', 0.3);
    expect(t.dose('bp').status).toBe('unclear');
  });

  it('marks a dose missed when two rings go unanswered', () => {
    const t = setup();
    t.saathi.advance(15);
    t.saathi.advance(10);
    expect(t.dose('bp')).toMatchObject({ status: 'pending', attempts: 1 });
    t.saathi.advance(10);
    expect(t.saathi.ringing).toBe(true);
    t.saathi.advance(10);
    expect(t.dose('bp')).toMatchObject({ status: 'missed', attempts: 2 });
  });

  it('repeats once on silence, then treats it as unanswered', () => {
    const t = setup();
    t.startMorning();
    const before = t.spoken.length;
    t.saathi.silence();
    expect(t.spoken.length).toBe(before + 1);
    t.saathi.silence();
    expect(t.saathi.call).toBeNull();
    expect(t.db.get('task').some((x) => x.kind === 'ring_again' && !x.done)).toBe(true);
  });

  it('answers which pill, and asks for the count when stock is low', () => {
    const t = setup();
    t.saathi.triggerDose({ medicineId: 'heart' });
    t.saathi.answer();
    t.hear('sugar wali kaunsi hai');
    expect(t.said()).toContain('Sugar ki dawai lambi safed goli hai.');
    t.hear('le liya');
    t.hear('haan');
    expect(t.saathi.call?.state).toBe('STOCK_ASK');
    expect(t.db.get('alert').some((a) => a.title.includes('running low'))).toBe(true);
    t.hear('teen');
    expect(t.stock('heart').count).toBe(3);
  });
});
