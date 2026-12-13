/**
 * In an emergency Saathi asks the server to phone the family and never asks her to phone anyone. She hears
 * "trying" first and "phoning" only after the phone service accepted the call. Emergency services (the
 * helpline number set on the server) are phoned only if the family turned that on at registration. If no
 * call can be placed, Saathi puts an alert on the app instead.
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

describe('emergency: Saathi asks to phone the family, she is not asked to call', () => {
  it('chest pain: tries to phone Rahul, says "phoning" only after, and never tells her to phone anyone', async () => {
    const t = setup();
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.saathi.alertLevel).toBe('emergency');
    expect(t.rung).toEqual(['family']); // one call, not several at once
    const said = t.spoken.join(' ');
    const trying = t.spoken.findIndex((s) => s.includes('Rahul को फ़ोन लगाने की कोशिश कर रही हूँ'));
    const placed = t.spoken.findIndex((s) => s.includes('मैं Rahul को फ़ोन लगा रही हूँ।'));
    expect(trying).toBeGreaterThanOrEqual(0);
    expect(placed).toBeGreaterThan(trying);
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
    expect(on.rung).toEqual(['family']); // one call: the urgent-care number is rung only when the family cannot be
    expect(on.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
  });

  it('one call at a time: the next person is rung only when the call before could not be placed', async () => {
    const t = setup({ phone: 'error', helpline: true });
    t.saathi.hear({ text: 'Saans nahi aa rahi', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.rung).toEqual(['family', 'guardian', 'helpline']);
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
    expect(said).toContain('Rahul को फ़ोन लगाने की कोशिश कर रही हूँ');
    expect(said).toContain('14416');
    expect(said).not.toContain('112');
  });
});

describe('emergency: when no call can be placed, Saathi puts an alert on the app', () => {
  it('calling not set up: an alert for Rahul on the app (and call cards); she is not asked to call', async () => {
    const t = setup({ phone: null });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.rung).toEqual([]);
    expect(t.spoken.join(' ')).toContain('ऐप पर Rahul के लिए अलर्ट छोड़ रही हूँ');
    expect(t.spoken.join(' ')).not.toMatch(ASKS_HER_TO_CALL);
    expect(t.db.get('alert').some((a) => a.severity === 'emergency')).toBe(true);
    expect(t.db.get('state').callCards.map((c) => c.name)).toContain('Rahul');
  });

  it('with emergency services turned on but no phone service, nothing is said about the urgent-care service', async () => {
    const t = setup({ phone: null, helpline: true });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.spoken.join(' ')).not.toContain('आपातकालीन');
    expect(t.spoken.join(' ')).toContain('ऐप पर Rahul के लिए अलर्ट छोड़ रही हूँ');
  });

  it('the call to Rahul fails: she hears an alert is on the app, and later reassurance says the same', async () => {
    const t = setup({ phone: 'error' });
    t.saathi.hear({ text: 'Seene mein bahut dard ho raha hai', confidence: 0.9, alternatives: [], source: 'voice' });
    await settle();
    expect(t.spoken.join(' ')).toContain('Rahul को फ़ोन नहीं लग पाया। मैंने ऐप पर Rahul के लिए अलर्ट छोड़ा है।');
    expect(t.saathi.care.familyRung).toBe(false);
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.care.reassure(true);
    expect(t.spoken.join(' ')).toContain('मैंने ऐप पर Rahul के लिए अलर्ट छोड़ा है');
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
