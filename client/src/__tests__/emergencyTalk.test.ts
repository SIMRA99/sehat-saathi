import { describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import type { PhoneCall } from '../logic/phone';
import type { PoliceCall } from '../logic/police';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';

const AI_LINE = 'अम्मा, मैं आपकी बात सुन रही हूँ।';
const verdict = (v: 'approve' | 'block'): PoliceCall => async () => ({ status: 'ok', verdict: v, reason: 'test' });
const replies = (reply: string): LlmCall => async () => ({ status: 'ok', reply });

function setup(opts: { llm?: LlmCall; police?: PoliceCall; phone?: PhoneCall; callsReady?: boolean } = {}) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, opts.llm, { police: opts.police, phone: opts.phone });
  saathi.callsReady = opts.callsReady ?? false;
  const hear = (text: string, after = 10_000) => {
    real += after;
    saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' });
  };
  return { saathi, db, spoken, hear };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('talking to her after an emergency is raised', () => {
  it('raises it with fixed lines first, then speaks an approved AI reply', async () => {
    const llm = vi.fn(replies(AI_LINE));
    const police = vi.fn(verdict('approve'));
    const t = setup({ llm, police });
    t.hear('seene mein dard ho raha hai');
    expect(llm).not.toHaveBeenCalled();
    expect(t.spoken.join(' ')).toContain('ऐप पर Rahul के लिए अलर्ट छोड़ रही हूँ');
    t.hear('beta mujhe dar lag raha hai');
    await vi.waitFor(() => expect(t.spoken.at(-1)).toBe(AI_LINE));
    expect(llm.mock.calls[0][0].phrase?.action).toBe('emergency_talk');
    expect(police).toHaveBeenCalledTimes(1);
    expect(t.saathi.thinking).toBe(false);
    expect(t.saathi.alertLevel).toBe('emergency');
  });

  const held: Array<[string, string, PoliceCall | undefined]> = [
    ['the second AI blocks it', AI_LINE, verdict('block')],
    ['there is no second AI', AI_LINE, undefined],
    ['it gives medicine advice', 'आप एक गोली ले लीजिए।', verdict('approve')],
    ['it promises help is coming', 'घबराइए मत, मदद आ रही है।', verdict('approve')],
  ];
  it.each(held)('says the fixed reassurance when %s', async (_name, reply, police) => {
    const t = setup({ llm: replies(reply), police });
    t.hear('seene mein dard ho raha hai');
    const before = t.spoken.length;
    t.hear('beta mujhe dar lag raha hai');
    await settle();
    expect(t.spoken).not.toContain(reply);
    expect(t.spoken.length).toBeGreaterThan(before);
    expect(t.saathi.thinking).toBe(false);
  });

  it('drops a late answer once the family has resolved it', async () => {
    let answer!: (v: Awaited<ReturnType<LlmCall>>) => void;
    const t = setup({ llm: () => new Promise((r) => { answer = r; }), police: verdict('approve') });
    t.hear('seene mein dard ho raha hai');
    t.hear('beta mujhe dar lag raha hai');
    t.saathi.resolveEmergency();
    answer({ status: 'ok', reply: AI_LINE });
    await settle();
    expect(t.spoken).not.toContain(AI_LINE);
  });
});

describe('ringing the family', () => {
  it('puts an alert on the app, and does not ask her to phone, when no calling service is set up', () => {
    const phone = vi.fn<PhoneCall>(async () => 'ok');
    const t = setup({ phone });
    t.hear('seene mein dard ho raha hai');
    expect(phone).not.toHaveBeenCalled();
    expect(t.spoken.join(' ')).toContain('ऐप पर Rahul के लिए अलर्ट छोड़ रही हूँ');
    expect(t.spoken.join(' ')).not.toMatch(/फ़ोन कीजिए|108|112/);
  });

  it('rings once, says so, and marks the card', async () => {
    const phone = vi.fn<PhoneCall>(async (role) => (role === 'family' ? 'ok' : 'not_set'));
    const t = setup({ phone, callsReady: true });
    t.hear('seene mein dard ho raha hai');
    t.hear('seene mein bahut dard hai');
    await settle();
    expect(phone.mock.calls.filter(([role]) => role === 'family')).toHaveLength(1);
    expect(t.spoken.join(' ')).toContain('Rahul को फ़ोन लगा रही हूँ।');
    expect(t.db.get('state').callCards[0].result).toBe('ok');
  });

  it('when the call fails, says an alert is on the app (she is not asked to phone)', async () => {
    const t = setup({ phone: async (role) => (role === 'family' ? 'error' : 'not_set'), callsReady: true });
    t.hear('seene mein dard ho raha hai');
    await settle();
    expect(t.spoken.at(-1)).toBe('Rahul को फ़ोन नहीं लग पाया। मैंने ऐप पर Rahul के लिए अलर्ट छोड़ा है।');
    expect(t.db.get('alert').some((a) => a.title === 'A phone call did not go through')).toBe(true);
  });
});
