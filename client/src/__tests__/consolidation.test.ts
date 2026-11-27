import { describe, expect, it } from 'vitest';
import { cleanName, consolidate, findUsedName, parseNameStatement } from '../logic/consolidation';
import { atTime } from '../logic/time';
import type { Belief, Episode, EpisodeType } from '../store/types';

const now = atTime('2026-11-27', '23:00');
const episode = (date: string, key: string, value: string, type: EpisodeType = 'routine', explicit?: boolean, time = '10:00'): Episode =>
  ({ id: `${date}${key}${value}${type}${time}`, ts: atTime(date, time), type, text: '', confidence: 1, salience: 0.3, data: { key, value, explicit } });
const breakfast: Belief = { key: 'routine.breakfast', value: '09:00', confidence: 0.8, evidence_episode_ids: [], next_check: 0 };
const run = (episodes: Episode[], learningStart = '2026-10-01', beliefs = [breakfast]) =>
  consolidate({ episodes, beliefs, transcripts: [], learningStart, now });
const value = (r: ReturnType<typeof run>, key = 'routine.breakfast') => r.beliefs.find((b) => b.key === key)?.value;

describe('nightly consolidation', () => {
  it('needs 3 of the last 5 days to agree before moving a routine', () => {
    const two = [episode('2026-11-26', 'routine.breakfast', '10:00'), episode('2026-11-27', 'routine.breakfast', '10:00')];
    expect(value(run(two))).toBe('09:00');
    expect(value(run([...two, episode('2026-11-24', 'routine.breakfast', '10:10')]))).toBe('10:00');
  });
  it('ignores days outside the window and counts each day once', () => {
    const old = ['2026-11-10', '2026-11-11', '2026-11-12'].map((d) => episode(d, 'routine.breakfast', '10:00'));
    const sameDay = ['08:00', '09:00', '10:00'].map((t) => episode('2026-11-27', 'routine.breakfast', '10:00', 'routine', undefined, t));
    expect(value(run([...old, ...sameDay]))).toBe('09:00');
  });
  it('needs only one day during the learning phase', () => {
    expect(value(run([episode('2026-11-27', 'routine.breakfast', '10:00')], '2026-11-25'))).toBe('10:00');
  });
  it('adopts a name after one explicit statement or two uses', () => {
    const use = (d: string) => episode(d, 'name.bp', 'chhoti goli', 'med_name', false);
    expect(value(run([use('2026-11-26')]), 'name.bp')).toBeUndefined();
    expect(value(run([use('2026-11-26'), use('2026-11-27')]), 'name.bp')).toBe('chhoti goli');
    expect(value(run([episode('2026-11-27', 'name.bp', 'safed wali', 'med_name', true)]), 'name.bp')).toBe('safed wali');
  });
  it('lets a correction replace a belief, ignoring older evidence', () => {
    const evidence = ['2026-11-23', '2026-11-24', '2026-11-25'].map((d) => episode(d, 'routine.breakfast', '10:00'));
    expect(value(run([...evidence, episode('2026-11-26', 'routine.breakfast', '08:30', 'correction')]))).toBe('08:30');
  });
  it('deletes transcripts older than 30 days', () => {
    const line = (date: string) => ({ id: date, ts: atTime(date, '09:00'), who: 'amma' as const, text: '', context: 'dose' as const });
    const r = consolidate({ episodes: [], beliefs: [], transcripts: [line('2026-10-01'), line('2026-11-20')], learningStart: '2026-10-01', now });
    expect(r.transcripts.map((t) => t.id)).toEqual(['2026-11-20']);
  });
  it('reads names from speech', () => {
    expect(parseNameStatement('BP wali goli ko main chhoti goli kehti hoon')).toEqual({ purpose: 'bp', name: 'chhoti goli' });
    expect(cleanName('usko main safed wali kehti hoon')).toBe('safed wali');
    expect(cleanName('pata nahi')).toBeNull();
    expect(findUsedName('woh gulabi capsule le liya')).toBe('gulabi capsule');
  });
});
