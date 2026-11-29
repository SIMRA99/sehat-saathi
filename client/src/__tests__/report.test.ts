import { describe, expect, it } from 'vitest';
import { meetReply, meetStart, cleanAnswer } from '../logic/meet';
import { monthlyReport } from '../logic/report';
import { atTime } from '../logic/time';
import { seedProtected, seedTables } from '../store/seed';

describe('monthly report', () => {
  const now = atTime('2026-11-27', '12:00');
  const t = seedTables(now);
  const r = monthlyReport(t.protected_item, t.dose, t.episode, t.belief, t.alert, t.consult, now);

  it('covers 30 days and compares with the month before', () => {
    expect(r.days).toHaveLength(30);
    expect(r.adherence.total).toBeGreaterThan(100);
    expect(r.previous.pct).not.toBeNull();
    expect(r.adherence.pct!).toBeGreaterThan(r.previous.pct!);
    expect(r.observations[0]).toMatch(/^Amma took \d+ of \d+ doses \(\d+%\), up from \d+% the month before\.$/);
  });
  it('finds the patterns in the records', () => {
    const text = r.observations.join(' ');
    expect(text).toMatch(/Night doses are missed more often than morning doses/);
    expect(text).toMatch(/BP dose is usually confirmed about \d+ minutes after its time/);
    expect(text).toMatch(/Dizziness was reported 4 times, 4 of them in the afternoon \(1 the month before\)/);
    expect(text).toMatch(/Breakfast moved from about 8:30 am to about 9:00 am/);
  });
  it('gives no advice', () => {
    expect(r.observations.join(' ')).not.toMatch(/should|lijiye|take more|increase|reduce/i);
  });
});

describe('registration conversation', () => {
  const p = seedProtected();
  it('introduces itself and checks the name, what to call her, medicines and where they are kept', () => {
    let turn = meetStart(p);
    expect(turn.say).toEqual(['Namaste! Main Saathi hoon. Aap mujhe beta bula sakti hain.', 'Kya aapka naam Amma hai?']);
    turn = meetReply(p, turn.state, 'haan');
    expect(turn.say.at(-1)).toBe('Kya main aapko Amma bulaun?');
    turn = meetReply(p, turn.state, 'haan ji');
    expect(turn.say.at(-1)).toBe('Aap 3 dawaiyan leti hain. Subah 9 baje: BP ki chhoti safed gol goli aur Sugar ki lambi safed goli. Raat 9 baje: Sugar ki lambi safed goli aur Dil ki gulabi capsule. Sahi?');
    turn = meetReply(p, turn.state, 'haan sahi hai');
    expect(turn.say.at(-1)).toBe('Aapki dawaiyan BP aur Sugar ki dawai rasoi ki almari mein, aur Dil ki dawai bedroom ki side table mein rakhi hain. Sahi?');
    turn = meetReply(p, turn.state, 'haan');
    expect(turn.state.step).toBe('done');
    expect(turn.say.at(-1)).toMatch(/^Amma, main aapke baare mein seekhungi/);
    expect(turn.state.flags).toEqual([]);
  });
  it('lets her choose what to be called, and flags anything wrong for the family', () => {
    let turn = meetReply(p, meetStart(p).state, 'nahi');
    expect(turn.say).toEqual(['Maaf kijiye. Aapka naam kya hai?']);
    turn = meetReply(p, turn.state, 'mera naam Kamla hai');
    turn = meetReply(p, turn.state, 'nahi');
    turn = meetReply(p, turn.state, 'mujhe Dadi bulao');
    expect(turn.state.addressAs).toBe('Dadi');
    expect(turn.say[0]).toBe('Theek hai, main aapko Dadi bulaungi.');
    turn = meetReply(p, turn.state, 'nahi galat hai');
    expect(turn.state.flags).toEqual(['Says the name is "Kamla", not "Amma"', 'Said the medicines or their times are not right: please check the Medicines step']);
  });
  it('speaks English to an English speaker', () => {
    const en = { ...p, elder: { ...p.elder, language: 'en-IN' as const } };
    const turn = meetStart(en);
    expect(turn.say[0]).toBe('Namaste! I am Saathi. You can call me beta.');
    expect(meetReply(en, meetReply(en, turn.state, 'yes').state, 'yes').say.at(-1)).toMatch(/^You take 3 medicines\. In the morning at 9 am: the BP tablet and the Sugar tablet\./);
  });
  it('reads a name out of a sentence', () => {
    expect(cleanAnswer('मेरा नाम कमला है')).toBe('Kamala');
  });
});
