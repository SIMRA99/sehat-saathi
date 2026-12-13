/**
 * Why AI replies were not spoken on the live link, one test per cause that lives in the client.
 * Each of these was seen in the live check before the fix.
 */
import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { Saathi } from '../logic/engine';
import { checkAvoid, checkSpokenToHer } from '../logic/guardrails';
import { spokenTime } from '../logic/learning';
import type { PoliceRequest } from '../logic/police';
import { wrongScript } from '../logic/tidyReply';
import { atTime, dateKey } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { seedTables } from '../store/seed';

const flush = () => new Promise((r) => setTimeout(r, 0));

/** English chosen, a fake AI, and a second AI that approves and remembers what it was asked. */
function english(llm: LlmCall) {
  let real = atTime('2026-11-27', '12:00');
  const spoken: string[] = [];
  const policed: PoliceRequest[] = [];
  const db = new Db(memoryStorage(), () => seedTables(real));
  const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, llm, {
    police: async (request) => { policed.push(request); return { status: 'ok', verdict: 'approve', reason: '' }; },
  });
  saathi.setLanguage('en-IN');
  // Voice on: the conversation is open, so she can simply talk.
  const open = () => { saathi.greetOnVoiceEnable(); real += 5000; spoken.length = 0; };
  const hear = (text: string) => {
    real += 1000;
    saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' });
  };
  return { saathi, db, spoken, policed, hear, open, said: () => spoken.join(' | '), today: dateKey(real), now: () => real };
}

describe('praise is not food', () => {
  const elder = { allergies: [], avoid: ['sweets'] };

  it('lets "you are very sweet" through, and still stops sweets as food', () => {
    expect(checkAvoid('You are very sweet, Amma. I am with you.', elder).passed).toBe(true);
    expect(checkAvoid('How sweet of you, Amma.', elder).passed).toBe(true);
    expect(checkAvoid('Have the sweet of your choice.', elder).passed).toBe(false);
    expect(checkAvoid('Have something sweet with your tea.', elder).passed).toBe(false);
    expect(checkAvoid('You can eat sweets today.', elder).passed).toBe(false);
    expect(checkAvoid('Thodi mithai kha lijiye.', elder).passed).toBe(false);
  });
});

describe('English means English', () => {
  it('treats Hindi typed in English letters as the wrong language for an English reply', () => {
    expect(wrongScript('Theek hai Amma, koi baat nahi, main aapko baad mein yaad dila dungi.', 'en-IN')).toBe(true);
    expect(wrongScript('Namaste Amma, मैं Saathi बोल रही हूँ', 'en-IN')).toBe(true);
    expect(wrongScript('Namaste Amma, I am here with you.', 'en-IN')).toBe(false);
    expect(wrongScript('Your Amlodipine is at 9 in the morning.', 'en-IN')).toBe(false);
  });

  it('still accepts Hindi in English letters when Hindi is chosen', () => {
    expect(wrongScript('Theek hai Amma, koi baat nahi.', 'hi-IN')).toBe(false);
  });
});

describe('one AI round trip when the tool only passes something on', () => {
  it('speaks the reply written beside ask_family without a second call, and tells the second AI what is true', async () => {
    let calls = 0;
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      calls += 1;
      return {
        status: 'ok',
        reply: 'That is a good question, Amma. I will ask Rahul and he will tell you.',
        toolCalls: [{ id: 'q1', name: 'ask_family', args: { reason: 'Asked whether she can eat a mango after her tablet' } }],
      };
    });
    t.open();
    t.hear('can I eat a mango after my tablet');
    await flush(); await flush();

    expect(calls).toBe(1);
    expect(t.said()).toContain('I will ask Rahul and he will tell you');
    expect(t.db.get('consult').some((c) => c.status === 'open')).toBe(true);
    // A health question is high risk, so the second AI saw it, with the facts that make the reply true.
    const facts = t.policed.at(-1)?.verifiedFacts ?? [];
    expect(facts.some((f) => /passed to Rahul/.test(f))).toBe(true);
    expect(facts.some((f) => /is scheduled for \d\d:\d\d/.test(f))).toBe(true);
    expect(facts.length).toBeLessThanOrEqual(5);
  });

  it('speaks the "say" written inside alert_family without a second call', async () => {
    let calls = 0;
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      calls += 1;
      return {
        status: 'ok',
        toolCalls: [{ id: 'a1', name: 'alert_family', args: { severity: 'info', title: 'Appointment', message: 'She mentioned an appointment tomorrow', say: 'I will tell Rahul about your appointment, Amma.' } }],
      };
    });
    t.open();
    t.hear('I have a doctor appointment tomorrow');
    await flush(); await flush();

    expect(calls).toBe(1);
    expect(t.said()).toContain('I will tell Rahul about your appointment, Amma.');
    expect(t.db.get('alert').some((a) => a.title === 'Appointment')).toBe(true);
  });

  it('does not speak a "say" that gives medical advice', async () => {
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      return {
        status: 'ok',
        toolCalls: [{ id: 'a2', name: 'alert_family', args: { severity: 'info', title: 'Tablets', message: 'She asked about tablets', say: 'Yes Amma, you can take two tablets now.' } }],
      };
    });
    t.open();
    t.hear('can I take two tablets now');
    await flush(); await flush();

    expect(t.said()).not.toContain('you can take two tablets now');
  });

  it('ignores "say" on propose_dose_status and makes a second call', async () => {
    let calls = 0;
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      calls += 1;
      const doseId = req.today?.doses.find((d) => d.status === 'pending')?.doseId ?? '';
      if (!req.steps?.length) {
        return { status: 'ok', toolCalls: [{ id: 'd2', name: 'propose_dose_status', args: { doseId, status: 'forgot', say: 'No problem, please take it now.' } }] };
      }
      return { status: 'ok', reply: '' };
    });
    t.open();
    t.hear('I forgot to take my blood pressure tablet this morning, what now');
    await flush(); await flush();

    expect(calls).toBe(2);
    expect(t.said()).not.toContain('No problem, please take it now.');
  });

  it('waits for the result of a dose tool: code decides between "take it now" and "wait"', async () => {
    let calls = 0;
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      calls += 1;
      const doseId = req.today?.doses.find((d) => d.status === 'pending')?.doseId ?? '';
      if (!req.steps?.length) {
        return { status: 'ok', reply: 'No problem, please take it now.', toolCalls: [{ id: 'd1', name: 'propose_dose_status', args: { doseId, status: 'forgot' } }] };
      }
      return { status: 'ok', reply: '' };
    });
    t.open();
    t.hear('I forgot to take my blood pressure tablet this morning, what now');
    await flush(); await flush();

    expect(calls).toBe(2);
    expect(t.said()).not.toContain('No problem, please take it now.');
  });
});

describe('a dose id the model made up', () => {
  it('is matched to the dose she means, so "I do not remember" is recorded and answered', async () => {
    const t = english(async (req) => {
      if (req.phrase) return { status: 'ok', reply: '' };
      return {
        status: 'ok',
        reply: 'That is all right, Amma. Please do not take another tablet now. I am telling Rahul, and he will tell you what to do.',
        toolCalls: [{ id: 'u1', name: 'propose_dose_status', args: { doseId: 'morning-tablet', status: 'unsure' } }],
      };
    });
    t.open();
    t.hear('I do not remember if I took my morning tablet');
    await flush(); await flush();

    expect(t.db.get('decision').some((d) => /Dose not found/.test(JSON.stringify(d)))).toBe(false);
    expect(t.said()).toMatch(/do not take another/i);
    expect(t.db.get('dose').some((d) => d.date === t.today && d.status === 'unsure')).toBe(true);
  });

  it('sends today\'s dose ids to the AI so it has no need to invent one', async () => {
    let ids: Array<string | undefined> = [];
    const t = english(async (req) => {
      if (!req.phrase) ids = req.today?.doses.map((d) => d.doseId) ?? [];
      return { status: 'ok', reply: 'I am here, Amma.' };
    });
    t.open();
    t.hear('I was thinking about my garden today and the flowers');
    await flush();

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => t.db.get('dose').some((d) => d.id === id))).toBe(true);
  });
});

describe('the greeting says what comes next', () => {
  it('names the time of the next medicine still to come today, from the schedule', () => {
    const t = english(async () => ({ status: 'ok', reply: '' }));
    const next = t.db.get('dose').filter((d) => d.date === t.today && d.status === 'pending' && d.scheduled > t.now()).sort((a, b) => a.scheduled - b.scheduled)[0];
    t.saathi.greetOnVoiceEnable();
    if (next) expect(t.said()).toContain(`Your next medicine is at ${spokenTime(next.slot, 'en-IN')}`);
    else expect(t.said()).not.toContain('next medicine');
    expect(t.said()).toMatch(/^Hello /);
  });
});

describe('dose-safety matters and the facts on the family\'s list are answered at once by the rules; every other question goes to the AI first', () => {
  const app = () => {
    let calls = 0;
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => seedTables(real));
    const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, async (req) => {
      if (!req.phrase) calls += 1;
      return { status: 'ok', reply: req.phrase ? '' : 'I am here, Amma.' };
    }, { fastClearAnswers: true });
    saathi.setLanguage('en-IN');
    saathi.greetOnVoiceEnable(); real += 5000; spoken.length = 0;
    const hear = (text: string) => { real += 1000; saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' }); };
    return { db, hear, said: () => spoken.join(' | '), calls: () => calls };
  };

  it.each([
    ['I do not remember if I took my morning tablet', /do not take another|don't take another/i],
    ['when is my next medicine', /Your next medicine is your .* medicine, at |no more medicines/],
    ['what is my BP tablet called', /Your BP medicine is/],
    ['I took two tablets by mistake', /Rahul/],
  ])('"%s" is answered by code', async (line, expected) => {
    const t = app();
    t.hear(line);
    await flush();
    expect(t.calls()).toBe(0);
    expect(t.said()).toMatch(expected);
    expect(t.said()).not.toMatch(/[\u0900-\u097F]/);
  });

  it.each([
    ['my grandson visited me today'],
    ['I do not know what to cook today'],
    ['tell Rahul I have a doctor appointment tomorrow'],
    // With the AI on, every question that is not a dose-safety matter is heard by the AI first.
    ['can I eat a mango after my tablet'],
  ])('"%s" still goes to the AI', async (line) => {
    const t = app();
    t.hear(line);
    await flush();
    expect(t.calls()).toBe(1);
  });
});

describe('comfort is not a suggestion', () => {
  it('lets "do not worry" through in Hindi and still stops things to do or take', async () => {
    const { checkReply } = await import('../logic/guardrails');
    const elder = { allergies: [], avoid: [] } as never;
    const rule = (text: string) => checkReply(text, [], elder).find((c) => c.rule === 'Only comfort-plan suggestions')!.passed;
    expect(rule('आप चिंता मत कीजिए, बात उन तक पहुँचा दी है।')).toBe(true);
    expect(rule('Aap chinta mat kijiye, main Rahul ko bata rahi hoon.')).toBe(true);
    expect(rule('गरम पानी पी लीजिए।')).toBe(false);
    expect(rule('चिंता मत कीजिए, एक गोली और ले लीजिए।')).toBe(false);
  });
});

describe('a line for her ears is said to her, never a note about her', () => {
  const NOTE = 'Amma said "yes" with no context. Recent turn was "yes I took it" and Saathi did not understand. Safest: ask her kindly which medicine she means, without recording anything.';

  it('the check fails the note and passes ordinary lines', () => {
    expect(checkSpokenToHer(NOTE, 'Amma').passed).toBe(false);
    expect(checkSpokenToHer('She said she is tired, so no context is needed.').passed).toBe(false);
    for (const line of ['Today is Sunday, Amma.', 'I will ask Rahul this question. They will let you know.', 'Saathi is here with you, Amma.', 'Lemon rice is simple, Amma. Cook the rice and let it cool.']) {
      expect(checkSpokenToHer(line, 'Amma').passed).toBe(true);
    }
  });

  it('the app does not speak it when the AI sends it as the reply', async () => {
    let real = atTime('2026-11-27', '12:00');
    const spoken: string[] = [];
    const db = new Db(memoryStorage(), () => seedTables(real));
    const saathi = new Saathi(db, { say: (t) => spoken.push(t), stop() {} }, () => real, async (req) => ({ status: 'ok', reply: req.phrase ? '' : NOTE }), { fastClearAnswers: true });
    saathi.setLanguage('en-IN');
    saathi.greetOnVoiceEnable(); real += 5000; spoken.length = 0;
    real += 1000;
    saathi.hear({ text: 'Saathi, my grandson visited me today', confidence: 1, alternatives: [], source: 'typed' });
    await flush(); await flush();
    expect(spoken.join(' | ')).not.toMatch(/Safest|no context|Recent turn/);
  });
});
