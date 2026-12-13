import { describe, expect, it } from 'vitest';
import { FtStore, ftOpeningXml, ftTurn } from '../../../server/fastTrack';
import { addRecent, loadRecent, removeRecent, RECENT_KEY } from '../logic/fastTrackRecent';

// Fictional numbers only.
const BASE = 'https://x.example';
const start = (lang: 'hi' | 'en' = 'en') => {
  const { token, session: s } = new FtStore(Date.now).add('+919000000001', lang);
  ftOpeningXml(s, token, BASE);
  return { token, s, say: (t: string) => ftTurn(s, token, BASE, t) };
};
const memory = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[RECENT_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('fast-track call: skipping and defaults', () => {
  it('moves on after an empty answer, says fill-later and does not repeat the question', () => {
    const { s, say } = start();
    const out = say('');
    expect(out.done).toBe(false);
    expect(out.xml).toContain('fill that in the app later');
    expect(out.xml).toContain('full name of the patient');
    expect(out.xml).not.toContain('first: what is your name');
    expect(s.answers).toEqual([]);
  });

  it('ends the call after three empty answers in a row, keeping what was heard', () => {
    const { s, say } = start();
    say('Test Kumar, son');
    say('');
    say('');
    const end = say('');
    expect(end.done).toBe(true);
    expect(end.xml).toContain('<Hangup/>');
    expect(end.xml).toContain('fill in the rest in the app');
    expect(s.status).toBe('extracting');
    expect(s.answers.map((a) => a.q)).toEqual(['caller']);
  });

  it('does not count skips towards the three empty answers', () => {
    const { s, say } = start();
    say('');
    say('');
    say('skip');
    expect(say('').done).toBe(false);
    expect(s.status).toBe('in_call');
  });

  it.each(['skip', 'Skip it.', 'छोड़ो', 'pata nahi'])('treats "%s" as a skip', (word) => {
    const { s, say } = start(word === 'छोड़ो' ? 'hi' : 'en');
    const out = say(word);
    expect(out.done).toBe(false);
    expect(s.answers).toEqual([]);
    expect(s.step).toBe(1);
  });

  it('skipping the medicine question goes to the health question', () => {
    const { s, say } = start();
    for (const said of ['A', 'B', 'C', '70', 'Some address']) say(said);
    expect(s.step).toBe(5);
    expect(say('skip').xml).toContain('health conditions');
    expect(s.answers.some((a) => a.q === 'medicine')).toBe(false);
  });

  it('still takes "no" on the more-medicines question as no more medicines', () => {
    const { s, say } = start();
    for (const said of ['A', 'B', 'C', '70', 'Some address', 'Amlodipine white 9 am']) say(said);
    expect(s.step).toBe(6);
    expect(say('no').xml).toContain('health conditions');
    expect(s.answers.some((a) => a.q === 'more')).toBe(false);
  });

  it('uses the default values when asked, without extraction', () => {
    const { s, say } = start();
    const out = say('please use default values');
    expect(out.done).toBe(true);
    expect(out.xml).toContain('<Hangup/>');
    expect(out.xml).toContain('default values');
    expect(s.useDefaults).toBe(true);
    expect(s.status).toBe('ready');
    expect(s.profile).toBeNull();
  });
});

describe('fast-track quick-add list', () => {
  it('keeps five, newest first', () => {
    const st = memory();
    for (let i = 1; i <= 6; i++) addRecent(st, { phone: `900000000${i}` });
    expect(loadRecent(st).map((p) => p.phone)).toEqual(['+919000000006', '+919000000005', '+919000000004', '+919000000003', '+919000000002']);
  });

  it('keeps one entry per number, with or without +91, and keeps the name', () => {
    const st = memory();
    addRecent(st, { phone: '9000000001', name: 'Test Devi' });
    addRecent(st, { phone: '9000000002' });
    addRecent(st, { phone: '+91 90000 00001' });
    expect(loadRecent(st)).toEqual([{ phone: '+919000000001', name: 'Test Devi' }, { phone: '+919000000002' }]);
  });

  it('ignores invalid numbers, corrupt JSON and a throwing storage', () => {
    const st = memory('{not json');
    expect(loadRecent(st)).toEqual([]);
    expect(addRecent(st, { phone: '123' })).toEqual([]);
    expect(addRecent(st, { phone: '9000000001' })).toHaveLength(1);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadRecent(broken)).toEqual([]);
    expect(() => addRecent(broken, { phone: '9000000001' })).not.toThrow();
    expect(loadRecent(broken)).toEqual([]);
  });

  it('removes a number', () => {
    const st = memory();
    addRecent(st, { phone: '9000000001' });
    addRecent(st, { phone: '9000000002' });
    expect(removeRecent(st, '+919000000001')).toEqual([{ phone: '+919000000002' }]);
    expect(loadRecent(st)).toEqual([{ phone: '+919000000002' }]);
  });
});
