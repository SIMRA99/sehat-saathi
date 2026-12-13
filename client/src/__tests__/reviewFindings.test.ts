/**
 * Findings of the independent review of e77d431 and d972a0e (13 Dec 2026).
 * Each `it.fails` states what SHOULD happen and fails today: it is a bug that is not fixed yet.
 * When a bug is fixed its test starts passing, `it.fails` turns red, and the `.fails` must be removed.
 * The plain `it` tests pin behaviour that was checked and is correct.
 */
import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { checkAvoid } from '../logic/guardrails';
import type { PoliceRequest } from '../logic/police';
import { wrongScript } from '../logic/tidyReply';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';

const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

/** English chosen, the real app's options (fast answers on), a second AI that approves and remembers. */
function rig(llm?: LlmCall) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const policed: PoliceRequest[] = [];
  let calls = 0;
  const counted: LlmCall | undefined = llm && (async (req, opts) => { if (!req.phrase) calls += 1; return llm(req, opts); });
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, counted, {
    fastClearAnswers: true,
    police: async (request) => { policed.push(request); return { status: 'ok', verdict: 'approve', reason: '' }; },
  });
  saathi.setLanguage('en-IN');
  const today = dateKey(real);
  const hear = (text: string) => { real += 1000; saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' }); };
  return {
    saathi, db, spoken, policed, hear, today,
    /** Voice on (the seed clock is 08:45, so the 09:00 medicines are 15 minutes away). */
    open: () => { saathi.greetOnVoiceEnable(); real += 5000; spoken.length = 0; },
    clock: (hhmm: string) => saathi.setClock(atTime(today, hhmm)),
    /** The 09:00 call, answered: Saathi has asked about the BP tablet. */
    morningCall: () => { saathi.advance(15); saathi.answer(); spoken.length = 0; },
    status: (medicine: string, slot: string) => db.get('dose').find((d) => d.id === `${today}:${medicine}:${slot}`)!.status,
    openConsults: () => db.get('consult').filter((c) => c.status === 'open'),
    alertsSince: (ts: number) => db.get('alert').filter((a) => a.ts >= ts),
    calls: () => calls,
    said: () => spoken.join(' | '),
  };
}

const silent: LlmCall = async () => ({ status: 'ok', reply: '' });
const HOLD = 'That is all right, Amma. Please do not take another tablet now. I am telling Rahul, and he will tell you what to do.';
/** A model that calls the dose tool with an id it made up. */
const madeUpId = (status: 'unsure' | 'forgot'): LlmCall => async (req) => {
  if (req.phrase || req.steps?.length) return { status: 'ok', reply: '' };
  return { status: 'ok', reply: status === 'unsure' ? HOLD : '', toolCalls: [{ id: 'u1', name: 'propose_dose_status', args: { doseId: 'morning-tablet', status } }] };
};

describe('fast answers on a dose call (fastClearAnswers is now on in the app)', () => {
  it('never answers a doubt with "take it": "do not remember taking it"', async () => {
    const t = rig(silent);
    t.morningCall();
    t.hear('do not remember taking it');
    await flush();
    expect(t.said()).not.toMatch(/please take it/i);
  });

  it('never answers a doubt at the repeat-back with "take it now": "I do not remember"', async () => {
    const t = rig(silent);
    t.morningCall();
    t.hear('haan le li');
    await flush();
    t.spoken.length = 0;
    t.hear('I do not remember');
    await flush();
    expect(t.said()).not.toMatch(/take it now/i);
  });

  it('tells the family about two tablets: "haan do goli le li"', async () => {
    const t = rig(silent);
    t.morningCall();
    const since = t.saathi.now();
    t.hear('haan do goli le li');
    await flush();
    expect(t.alertsSince(since).length + t.openConsults().length).toBeGreaterThan(0);
  });

  it('does not record "taken" for a question at the repeat-back: "yes can I take two"', async () => {
    const t = rig(silent);
    t.morningCall();
    t.hear('haan le li');
    await flush();
    t.hear('yes can I take two');
    await flush();
    expect(t.status('bp', '09:00')).toBe('pending');
    expect(t.openConsults().length).toBeGreaterThan(0);
  });

  // Not new in these commits (the rules read "hai" as yes), but with fast answers on no AI ever sees it.
  it.fails('does not record "taken" for words about something else: "kya time hua hai"', async () => {
    const t = rig(silent);
    t.morningCall();
    t.hear('haan le li');
    await flush();
    t.hear('kya time hua hai');
    await flush();
    expect(t.status('bp', '09:00')).toBe('pending');
  });

  it('still records a plain "haan le li" then "haan" as taken, without waiting for the AI', async () => {
    const t = rig(silent);
    t.morningCall();
    t.hear('haan le li');
    t.hear('haan');
    await flush();
    expect(t.status('bp', '09:00')).toBe('taken');
    expect(t.calls()).toBe(0);
  });
});

describe('a reply spoken in the same step as a tool', () => {
  it('does not promise to ask the family when ask_family was refused', async () => {
    const t = rig(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      if (req.steps?.length) return { status: 'ok', reply: 'I am here with you, Amma.' };
      return { status: 'ok', reply: 'I will ask Rahul about this, Amma, and he will let you know.', toolCalls: [{ id: 'a', name: 'ask_family', args: { reason: 'x' } }] };
    });
    t.open();
    const since = t.saathi.now();
    t.hear('I miss my sister');
    await flush();
    const reachedFamily = t.openConsults().length + t.alertsSince(since).length > 0;
    expect(/ask Rahul/.test(t.said()) && !reachedFamily).toBe(false);
  });

  it('does not say a reminder was moved before the routine tool has said so', async () => {
    const t = rig(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      if (req.steps?.length) return { status: 'ok', reply: 'Okay Amma.' };
      return { status: 'ok', reply: 'Okay Amma, I have moved your medicine reminder to 11 as well.', toolCalls: [{ id: 'a', name: 'record_routine_time', args: { anchor: 'breakfast', time: '11:00' } }] };
    });
    t.open();
    t.hear('I have my breakfast at 11 now');
    await flush();
    expect(t.db.get('reminder')).toHaveLength(0);
    expect(t.said()).not.toContain('moved your medicine reminder');
  });

  it('speaks the hold-the-dose reply beside "unsure" once, not twice', async () => {
    const t = rig(madeUpId('unsure'));
    t.open();
    t.hear("I don't remember if I took my BP tablet");
    await flush();
    // The rules now answer this doubt at once, with their own hold-the-dose words, and nothing is said twice.
    expect(t.spoken.join(' ')).toMatch(/do not take another/i);
    expect(new Set(t.spoken).size).toBe(t.spoken.length);
  });
});

describe('a dose id the model made up', () => {
  it('does not mark a dose that is not due yet as "unsure" (07:00, she means last night)', async () => {
    const t = rig(madeUpId('unsure'));
    t.clock('07:00');
    t.open();
    t.hear("I don't remember if I took my tablet last night");
    await flush();
    expect([t.status('bp', '09:00'), t.status('sugar', '09:00')]).toEqual(['pending', 'pending']);
  });

  it('does not tell her to take a dose two hours early (07:00, "forgot" about last night)', async () => {
    const t = rig(madeUpId('forgot'));
    t.clock('07:00');
    t.open();
    t.hear('I forgot to take my tablet last night');
    await flush();
    expect(t.said()).not.toMatch(/take .* now/i);
  });

  it.fails('handles both medicines due at the same time, as the dose rules do', async () => {
    const t = rig(madeUpId('unsure'));
    t.open();
    t.hear("I don't remember if I took my morning tablets");
    await flush();
    expect([t.status('bp', '09:00'), t.status('sugar', '09:00')]).toEqual(['unsure', 'unsure']);
  });

  it.fails('picks the medicine she asked about, not one whose name is an everyday word', async () => {
    const t = rig(madeUpId('unsure'));
    t.open();
    t.hear("my sugar was high today and I don't remember if I took my BP tablet");
    await flush();
    expect(t.status('sugar', '09:00')).toBe('pending');
  });

  it('cannot log "taken" in a call without the repeat-back and a yes', async () => {
    const t = rig(async (req) => {
      if (req.phrase || req.steps?.length) return { status: 'ok', reply: '' };
      return { status: 'ok', toolCalls: [{ id: 'x', name: 'propose_dose_status', args: { doseId: 'tablet-1', status: 'taken' } }] };
    });
    t.morningCall();
    t.hear('I was watering the plants in the garden this morning');
    await flush();
    expect(t.status('bp', '09:00')).toBe('pending');
  });
});

describe('praise is not food, but food is still food', () => {
  const elder = { allergies: [], avoid: ['sweets'] };

  it.each([
    ['Have the sweet of your choice.'],
    ['Take a sweet of any kind.'],
    ['They are very sweet mangoes, have one.'],
    ['How sweet tea tastes in the morning, have a cup.'],
  ])('still stops "%s"', (line) => {
    expect(checkAvoid(line, elder).passed).toBe(false);
  });

  it.each([
    ['You are so sweet, have a sweet.'],
    ['How sweet, eat some sweets.'],
    ['Sweet of you to offer mithai.'],
    ['That sweet child brought you sweets.'],
    ['How sweet of Rahul to bring you jalebi.'],
  ])('stops "%s"', (line) => {
    expect(checkAvoid(line, elder).passed).toBe(false);
  });
});

describe('English means English', () => {
  // Still open: the Hinglish check is a short word list.
  it.fails.each([
    ['Theek hai Amma.'],
    ['Koi baat nahi, Amma.'],
    ['Accha Amma, dawai le lijiye.'],
    ['Your tablet subah 9 baje hai.'],
  ])('refuses Hinglish: "%s"', (line) => {
    expect(wrongScript(line, 'en-IN')).toBe(true);
  });

  it.fails.each([
    ['The lambi safed goli is in the rasoi ki almari.'],
    ['Time for the BP ki goli, Amma. Is it done?'],
    ['Aloo ka paratha and dal ka tadka sound tasty.'],
  ])('accepts an English sentence that uses the family\'s own words: "%s"', (line) => {
    expect(wrongScript(line, 'en-IN')).toBe(false);
  });
});

describe('facts given to the second AI', () => {
  it('does not say the family is being told when she only forgot and is inside the window', async () => {
    const t = rig(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      const doseId = req.today?.doses.find((d) => d.medicine === 'BP')?.doseId ?? '';
      if (!req.steps?.length) return { status: 'ok', risk: 'high', toolCalls: [{ id: 'd1', name: 'propose_dose_status', args: { doseId, status: 'forgot' } }] };
      return { status: 'ok', risk: 'high', reply: 'No problem, Amma. Please take it now, I will check back in 10 minutes. Rahul is being told about this too.' };
    });
    t.open();
    const since = t.saathi.now();
    t.hear('I forgot to take my BP tablet');
    await flush();
    const told = t.openConsults().length + t.alertsSince(since).length > 0;
    const facts = t.policed.at(-1)?.verifiedFacts ?? [];
    expect(facts.some((f) => /Rahul is being told/.test(f)) && !told).toBe(false);
  });

  it.fails('does not send a name that the rest of the request hides', async () => {
    const t = rig(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      return { status: 'ok', reply: 'That is a good question, Amma. I will ask Mrs. Sharma and she will tell you.', toolCalls: [{ id: 'q1', name: 'ask_family', args: { reason: 'mango' } }] };
    });
    // The same person is the family contact and the nearby guardian.
    const p = t.saathi.p;
    t.db.set('protected_item', { ...p, contacts: { ...p.contacts, family: { ...p.contacts.family, name: p.contacts.guardian.name } } }, 'family');
    t.open();
    t.hear('can I eat a mango after my tablet');
    await flush();
    const request = t.policed.at(-1)!;
    expect(request.draft).toContain('[redacted]');
    expect(JSON.stringify(request.verifiedFacts)).not.toContain(p.contacts.guardian.name);
  });
});

describe('the greeting', () => {
  it('does not call the night medicine "next" while the morning one is still waiting', async () => {
    const t = rig();
    t.clock('09:01');
    t.saathi.answer();
    t.hear('later');
    t.hear('later');
    await flush();
    expect(t.saathi.call).toBeNull();
    expect(t.status('bp', '09:00')).toBe('pending');
    t.spoken.length = 0;
    t.clock('09:10');
    t.saathi.greetOnVoiceEnable();
    expect(t.said()).not.toContain('at night');
  });

  it('says nothing about a next medicine when none is left today, or none is registered', () => {
    const t = rig();
    t.db.update('dose', (all) => all.map((d) => (d.date === t.today ? { ...d, status: 'taken' as const } : d)));
    t.clock('22:30');
    t.saathi.greetOnVoiceEnable();
    expect(t.said()).toBe('Hello Amma.');
  });
});
