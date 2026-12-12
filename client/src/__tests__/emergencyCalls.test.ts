/**
 * In an emergency Saathi rings the family itself and never asks her to phone anyone. Emergency
 * services (the helpline number set on the server) are rung only if the family turned that on at
 * registration. If no call can be placed, Saathi sends her details to the family instead.
 */
import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import type { PhoneCall, PhoneResult } from '../logic/phone';
import type { PoliceCall } from '../logic/police';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

const ASKS_HER_TO_CALL = /108|112|फ़ोन कीजिए|please phone|call 108/i;

function setup(opts: { phone?: PhoneResult | null; helpline?: boolean; llm?: LlmCall; police?: PoliceCall } = {}) {
  const real = atTime('2026-11-27', '12:00');
  let now = real + 5000;
  const spoken: string[] = [];
  const rung: string[] = [];
  const db = new Db(memoryStorage(), () => demoTables(real));
  // The demo turns the emergency services on; these tests choose for themselves.
  db.set('protected_item', { ...db.get('protected_item'), settings: { ...db.get('protected_item').settings, callEmergencyServices: !!opts.helpline } }, 'family');
  const phone: PhoneCall | undefined = opts.phone === null ? undefined : async (role) => { rung.push(role); return opts.phone ?? 'ok'; };
  const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => now, opts.llm, { phone, police: opts.police });
  saathi.callsReady = opts.phone !== null;
  return { saathi, db, spoken, rung, advance: (ms: number) => { now += ms; } };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

describe('emergency: Saathi rings the family, she is not asked to call', () => {
  it('chest pain: rings Rahul, says so, and never tells her to phone anyone', async () => {
    const t = setup();
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.saathi.alertLevel).toBe('emergency');
    expect(t.rung).toEqual(['family', 'guardian']);
    const said = t.spoken.join(' ');
    expect(said).toContain('Rahul को फ़ोन लगा रही हूँ');
    expect(said).toContain('सुन रही हूँ');
    expect(said).not.toMatch(ASKS_HER_TO_CALL);
  });

  it('emergency services are not rung unless the family turned that on', async () => {
    const off = setup();
    off.saathi.hear({ text: 'Saans nahi aa rahi', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(off.rung).not.toContain('helpline');

    const on = setup({ helpline: true });
    on.saathi.hear({ text: 'Saans nahi aa rahi', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(on.rung).toEqual(['family', 'guardian', 'helpline']);
    expect(on.spoken.join(' ')).toContain('आपातकालीन नंबर');
    expect(on.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
  });

  it('the repeated reassurance says Rahul was phoned, not "call 108"', async () => {
    const t = setup();
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.hear({ text: 'dard badh raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.spoken.join(' ')).toContain('मैंने Rahul को फ़ोन किया है');
    expect(t.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
  });

  it('thoughts of self-harm: rings Rahul and gently offers Tele-MANAS', async () => {
    const t = setup();
    t.saathi.hear({ text: 'Mujhe marne ka mann karta hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    const said = t.spoken.join(' ');
    expect(said).toContain('अकेले नहीं');
    expect(said).toContain('Rahul को फ़ोन लगा रही हूँ');
    expect(said).toContain('14416');
    expect(said).not.toContain('112');
  });
});

describe('emergency: when no call can be placed, Saathi sends her details itself', () => {
  it('calling not set up: details go to Rahul (alert and call cards); she is not asked to call', async () => {
    const t = setup({ phone: null });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.rung).toEqual([]);
    expect(t.spoken.join(' ')).toContain('Rahul को आपकी जानकारी भेज रही हूँ');
    expect(t.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
    expect(t.db.get('alert').some((a) => a.severity === 'emergency')).toBe(true);
    expect(t.db.get('state').callCards.map((c) => c.name)).toContain('Rahul');
  });

  it('with emergency services turned on, the details go there too', async () => {
    const t = setup({ phone: null, helpline: true });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.spoken.join(' ')).toContain('Rahul को और आपातकालीन सेवा को आपकी जानकारी भेज रही हूँ');
  });

  it('the call to Rahul fails: she hears her details were sent, and later reassurance says the same', async () => {
    const t = setup({ phone: 'error' });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.spoken.join(' ')).toContain('फ़ोन नहीं लग पाया, पर मैंने Rahul को आपकी जानकारी भेज दी है');
    expect(t.saathi.care.familyRung).toBe(false);
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.care.reassure(true);
    expect(t.spoken.join(' ')).toContain('मैंने Rahul को आपकी जानकारी भेज दी है');
    expect(t.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
  });
});

describe('emergency: afterwards the AI listens and answers her', () => {
  it('her next words go to the AI, which is told the family was phoned', async () => {
    const requests: unknown[] = [];
    const llm: LlmCall = async (req) => { requests.push(req); return { status: 'ok', reply: 'मैं यहीं हूँ अम्मा, आपके साथ। Rahul को फ़ोन कर दिया है।' }; };
    const police: PoliceCall = async () => ({ status: 'ok', verdict: 'approve', reason: 'test' });
    const t = setup({ llm, police });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    t.spoken.length = 0;
    t.saathi.hear({ text: 'beta mujhe bahut darr lag raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(JSON.stringify(requests.at(-1))).toContain('"familyRung":"yes"');
    expect(t.spoken.join(' ')).toContain('मैं यहीं हूँ अम्मा, आपके साथ');
  });
});
