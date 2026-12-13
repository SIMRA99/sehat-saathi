import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { registerDailyCalls } from '../../../server/dailyCalls';
import { FeedStore, itemsAt, listenLanguage, MAX_RESULTS, MAX_TURNS, readHindiListen, sanitizeTalk, talkTimes, type DoseResult } from '../../../server/doseTalk';

const ENV = { PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com' };
const PHONE = '+919000000000';
const FAMILY = '+919000000001';
const ist = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00+05:30`);
const DEVANAGARI = /[ऀ-ॿ]/;

const TALK_EN = { lang: 'en', elder: 'Amma', family: 'Rahul', medicines: [{ name: 'Amlodipine', purpose: 'bp', times: ['09:00'] }] };
const TALK_HI = { ...TALK_EN, lang: 'hi' };
const TWO = { ...TALK_EN, medicines: [{ name: 'Amlodipine', purpose: 'bp', times: ['09:00'] }, { name: 'Metformin', purpose: '', times: ['09:00'] }] };

const form = (data: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() });
const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const pathOf = (url: string) => new URL(url).pathname;

async function run(fn: (s: Awaited<ReturnType<typeof setup>>) => Promise<void>, extra: Record<string, string> = {}) {
  const s = await setup(extra);
  try {
    await fn(s);
  } finally {
    s.server.close();
  }
}

async function setup(extra: Record<string, string> = {}) {
  const t = { now: ist('08:00') };
  const fetchImpl = vi.fn().mockImplementation(async () => new Response('{}', { status: 201 }));
  const app = express();
  const daily = registerDailyCalls(app, { env: { ...ENV, ...extra }, fetchImpl, now: () => t.now, start: false });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // The per-minute limit runs on the test clock, so every API call moves it on.
  const api = async (path: string, body: unknown) => {
    t.now += 61_000;
    const res = await fetch(`${base}${path}`, json(body));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const save = (talk: unknown, phone = PHONE) => api('/api/daily-calls', { phone, talk }).then((r) => r.body as { status: string; feed?: string });
  const sent = () => fetchImpl.mock.calls.map((c) => JSON.parse(c[1].body) as Record<string, string>);
  const fire = async (at: string | number) => {
    t.now = typeof at === 'string' ? ist(at) : at;
    const before = sent().length;
    await daily.check();
    return sent().slice(before);
  };
  const results = async (feed: string) => (await (await fetch(`${base}/api/daily-calls/results/${feed}`)).json()) as { status: string; results?: DoseResult[] };
  const open = async (call: Record<string, string>) => {
    const c = {
      xml: await (await fetch(`${base}${pathOf(call.answer_url)}`, { method: 'POST' })).text(),
      replies: [] as string[],
      hangup: call.hangup_url,
      async say(data: Record<string, string>) {
        const action = /action="([^"]+)"/.exec(c.xml)![1];
        c.xml = await (await fetch(`${base}${pathOf(action)}`, form(data))).text();
        c.replies.push(c.xml);
        return c.xml;
      },
      speak: (text: string) => c.say({ Speech: text }),
      press: (digit: string) => c.say({ Digits: digit }),
    };
    c.replies.push(c.xml);
    return c;
  };
  const start = async (talk: typeof TALK_EN, at = '09:00') => {
    const saved = await save({ ...talk, medicines: talk.medicines.map((m) => ({ ...m, times: [at] })) });
    const calls = await fire(at);
    return { feed: saved.feed!, calls, call: await open(calls[0]) };
  };
  return { t, base, server, daily, fetchImpl, api, save, sent, fire, results, open, start };
}

describe('the medicine-time conversation', () => {
  it('confirms a dose by voice, with a repeat-back', () => run(async (s) => {
    const saved = await s.save(TALK_EN);
    expect(saved.status).toBe('ok');
    expect(typeof saved.feed).toBe('string');
    const calls = await s.fire('09:00');
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0].answer_url).pathname).toMatch(/^\/voice\/dose\/.+\/answer$/);
    expect(new URL(calls[0].hangup_url).pathname).toMatch(/^\/voice\/dose\/.+\/hangup$/);
    const call = await s.open(calls[0]);
    for (const part of ['Namaste Amma', 'It is time for your Amlodipine, for BP.', 'press 1', 'inputType="dtmf speech"', 'numDigits="1"', 'speechEndTimeout="auto"', 'language="en-IN"']) {
      expect(call.xml).toContain(part);
    }
    expect(call.xml.indexOf('press 1')).toBeLessThan(call.xml.indexOf('<GetInput'));
    expect(await call.speak('yes I have taken it')).toContain('So you have taken your Amlodipine');
    expect((await s.results(saved.feed!)).results).toEqual([]);
    const last = await call.speak('yes');
    expect(last).toContain('I have noted that you have taken your Amlodipine');
    expect(last).toContain('<Hangup/>');
    const got = (await s.results(saved.feed!)).results!;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ answer: 'taken', medicine: 'Amlodipine', time: '09:00', day: '2026-12-01' });
    expect((await s.results(saved.feed!)).results).toEqual([]);
    const gone = await fetch(`${s.base}/api/daily-calls/results/made-up`);
    expect(gone.status).toBe(404);
  }));

  it('confirms a dose by keypad', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    await call.press('1');
    expect(await call.press('1')).toContain('<Hangup/>');
    expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'taken', said: '' });
  }));

  it('does not record a dose as taken when the repeat-back is answered no', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    await call.speak('yes I have taken it');
    const reply = await call.speak('no');
    expect(reply).toContain('I have not noted it as taken');
    expect(reply).toContain('ring you again in half an hour');
    const got = (await s.results(feed)).results!;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ answer: 'later', reRingMin: 30 });
  }));

  it('rings again after "later" (Hindi), at the promised time and honouring spoken minutes', async () => {
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_HI);
      const reply = await call.speak('baad mein');
      expect(reply).toContain('आधे घंटे बाद फिर फ़ोन करूँगी');
      expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'later', reRingMin: 30 });
      expect(await s.fire('09:29')).toEqual([]);
      const again = await s.fire('09:30');
      expect(again).toHaveLength(1);
      expect((await s.open(again[0])).xml).toContain('फिर से फ़ोन कर रही हूँ');
    });
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_HI);
      await call.speak('10 minute baad');
      expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'later', reRingMin: 10 });
    });
  });

  it('rings again at most twice for one medicine', () => run(async (s) => {
    const first = await s.start(TALK_EN);
    await first.call.speak('baad mein');
    const second = await s.open((await s.fire('09:30'))[0]);
    await second.speak('baad mein');
    const third = await s.open((await s.fire('10:00'))[0]);
    const reply = await third.speak('baad mein');
    expect(reply).toContain('I have already rung you twice more about your Amlodipine');
    const got = (await s.results(first.feed)).results!;
    expect(got.map((r) => r.answer)).toEqual(['later', 'later', 'postponed']);
    expect(await s.fire('10:30')).toEqual([]);
    expect(await s.fire('11:00')).toEqual([]);
    expect(await s.fire('12:00')).toEqual([]);
  }));

  it('counts ring-agains against the daily cap', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    await call.speak('baad mein');
    expect(await s.fire('09:30')).toEqual([]);
    const got = (await s.results(feed)).results!;
    expect(got.map((r) => r.answer)).toEqual(['later', 'postponed']);
    expect(got[1].note).toBe('The ring-again could not be placed');
  }, { DAILY_LIMIT_DAILY_CALLS: '1' }));

  it('never takes a second dose on a guess when she does not remember', async () => {
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_HI);
      const reply = await call.speak('yaad nahi');
      expect(reply).toContain('अभी दूसरी गोली मत लीजिए');
      expect(reply).toMatch(/राहुल|Rahul/);
      expect(reply).not.toContain('बता रही');
      expect((await s.results(feed)).results![0].answer).toBe('unsure');
    });
    await run(async (s) => {
      const { call } = await s.start(TALK_EN);
      const reply = await call.speak("I don't remember");
      expect(reply).toContain('Please do not take another one now');
      expect(reply).toContain('will see it in the app');
      expect(reply).not.toContain('I am telling');
    });
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_EN);
      const reply = await call.press('3');
      expect(reply).toContain('Please do not take another one now');
      expect(reply).not.toContain('I am telling');
      expect((await s.results(feed)).results![0].answer).toBe('unsure');
    });
  });

  it('does not answer a health question', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    const reply = await call.speak('can I take two tablets');
    expect(reply).toContain('I cannot answer health or medicine questions');
    expect(reply).toContain('<Hangup/>');
    expect(reply).not.toMatch(/take it now|yes/);
    const r = (await s.results(feed)).results![0];
    expect(r.answer).toBe('question');
    expect(r.said).toContain('two tablets');
  }));

  it('rings the family only in an emergency, and only if the ring really went out', async () => {
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_EN);
      const reply = await call.speak('I have chest pain');
      for (const part of ['call 108 or 112 now', 'I am phoning Rahul', 'I am ending this call now']) expect(reply).toContain(part);
      const calls = s.sent();
      expect(calls).toHaveLength(2);
      expect(calls[1].to).toBe(FAMILY);
      expect(calls[1].answer_url).toMatch(/\/family$/);
      const alert = await (await fetch(`${s.base}${pathOf(calls[1].answer_url)}`)).text();
      expect(alert).toContain('emergency alert');
      expect((await fetch(`${s.base}${pathOf(calls[1].answer_url)}`, { method: 'POST' })).status).toBe(200);
      expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'distress', familyRung: true, symptom: 'chest pain' });
    }, { CALL_FAMILY_NUMBER: FAMILY });
    await run(async (s) => {
      const { feed, call } = await s.start(TALK_EN);
      const reply = await call.speak('I have chest pain');
      expect(s.sent()).toHaveLength(1);
      expect(reply).toContain('call 108 or 112 now');
      expect(reply).toContain('will see it in the app');
      expect(reply).not.toContain('I am phoning');
      expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'distress', familyRung: false });
    });
    await run(async (s) => {
      const { call } = await s.start(TALK_EN);
      const reply = await call.speak('I have chest pain');
      expect(s.sent()).toHaveLength(1);
      expect(reply).not.toContain('I am phoning');
    }, { CALL_FAMILY_NUMBER: PHONE });
    // The family number is the phone on this call: the other saved contact is rung, never the same phone.
    await run(async (s) => {
      const { call } = await s.start(TALK_EN);
      const reply = await call.speak('I have chest pain');
      expect(reply).toContain('I am phoning');
      const calls = s.sent();
      expect(calls).toHaveLength(2);
      expect(calls[1].to).toBe(FAMILY);
    }, { CALL_FAMILY_NUMBER: PHONE, CALL_GUARDIAN_NUMBER: FAMILY });
  });

  it('ends after one retry when nothing is heard', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    const again = await call.say({});
    expect(again).toContain('Sorry, I did not catch that');
    expect(again).toContain('<GetInput');
    const last = await call.say({});
    expect(last).toContain('<Hangup/>');
    expect(last).toContain('I could not hear you');
    expect((await s.results(feed)).results![0].answer).toBe('no_answer');
  }));

  it('hangs up on a wrong, expired or reused address', () => run(async (s) => {
    for (const leaf of ['answer', 'turn']) {
      const xml = await (await fetch(`${s.base}/voice/dose/made-up/${leaf}`, { method: 'POST' })).text();
      expect(xml).toContain('<Hangup/>');
      expect(xml).not.toContain('<Speak');
    }
    await s.save(TALK_EN);
    const [call] = await s.fire('09:00');
    const url = `${s.base}${pathOf(call.answer_url)}`;
    expect(await (await fetch(url, { method: 'POST' })).text()).toContain('Namaste');
    expect(await (await fetch(url, { method: 'POST' })).text()).not.toContain('<Speak');
  }));

  it('hangs up when the address is more than 30 minutes old', () => run(async (s) => {
    await s.save(TALK_EN);
    const [call] = await s.fire('09:00');
    s.t.now += 31 * 60 * 1000;
    const xml = await (await fetch(`${s.base}${pathOf(call.answer_url)}`, { method: 'POST' })).text();
    expect(xml).toContain('<Hangup/>');
    expect(xml).not.toContain('<Speak');
  }));

  it('speaks one language: no Hindi on an English call, Hindi voice on a Hindi call', async () => {
    const endings = ['yaad nahi', 'can I take two tablets', 'I have chest pain'];
    await run(async (s) => {
      const { call } = await s.start(TALK_EN);
      await call.speak('yes');
      await call.speak('yes');
      const all = [...call.replies];
      for (const [i, said] of endings.entries()) {
        const c = (await s.start(TALK_EN, `${10 + i}:00`)).call;
        all.push(await c.speak(said));
      }
      const silent = (await s.start(TALK_EN, '14:00')).call;
      all.push(await silent.say({}), await silent.say({}));
      for (const xml of all) expect(xml).not.toMatch(DEVANAGARI);
    }, { CALL_FAMILY_NUMBER: FAMILY });
    await run(async (s) => {
      const { call } = await s.start(TALK_HI);
      const opening = call.xml;
      const all = [opening, await call.speak('haan le li'), await call.speak('haan')];
      const silent = (await s.start(TALK_HI, '10:00')).call;
      all.push(await silent.say({}), await silent.say({}));
      for (const xml of all) {
        expect(xml).toMatch(DEVANAGARI);
        expect(xml).toContain('Polly.Aditi');
      }
      expect(opening).toMatch(/<GetInput[^>]*language="en-IN"/);
    });
    await run(async (s) => {
      const { call } = await s.start(TALK_HI);
      expect(call.xml).toMatch(/<GetInput[^>]*language="hi-IN"/);
    }, { DAILY_CALL_LISTEN_HI: 'hi-IN' });
  });

  it('refuses bad settings and limits how often they are saved', async () => {
    await run(async (s) => {
      const bad = [
        'x',
        { ...TALK_EN, lang: 'fr' },
        { ...TALK_EN, medicines: [] },
        { ...TALK_EN, medicines: Array.from({ length: 7 }, (_, i) => ({ name: `M${i}`, times: ['09:00'] })) },
        { ...TALK_EN, medicines: [{ name: 'x'.repeat(61), times: ['09:00'] }] },
        { ...TALK_EN, medicines: [{ name: '<>', times: ['09:00'] }] },
        { ...TALK_EN, medicines: [{ name: 'A', times: ['9:00'] }] },
        { ...TALK_EN, medicines: [{ name: 'A', times: ['06:00', '07:00', '08:00', '09:00', '10:00'] }] },
      ];
      for (const talk of bad) expect(await s.save(talk)).toEqual({ status: 'bad_medicines' });
      const seven = { ...TALK_EN, medicines: [{ name: 'A', times: ['01:00', '02:00', '03:00', '04:00'] }, { name: 'B', times: ['05:00', '06:00', '07:00'] }] };
      expect(await s.save(seven)).toEqual({ status: 'too_many_times' });
      s.t.now += 61_000;
      const big = await fetch(`${s.base}/api/daily-calls`, json({ phone: PHONE, talk: { ...TALK_EN, elder: 'x'.repeat(20_000) } }));
      expect(big.status).toBe(413);
      expect((await s.api('/api/daily-calls/status', { phone: PHONE })).body).toEqual({ status: 'ok', times: null, fixed: false });
    });
    await run(async (s) => {
      expect((await s.save(TALK_EN)).status).toBe('ok');
      const second = await s.api('/api/daily-calls', { phone: PHONE, talk: TALK_EN });
      expect(second.status).toBe(429);
    }, { DAILY_LIMIT_DAILY_CALL_SAVES: '1' });
  });

  it('keeps medicine names, numbers and words out of the log', async () => {
    const spies = [vi.spyOn(console, 'log').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {})];
    try {
      for (const said of ['yes', 'can I take two tablets', 'I have chest pain']) {
        await run(async (s) => {
          const { call } = await s.start(TALK_EN);
          await call.speak(said);
          if (said === 'yes') await call.speak('yes');
        }, { CALL_FAMILY_NUMBER: FAMILY });
      }
      const logged = spies.flatMap((spy) => spy.mock.calls.map((c) => c.join(' '))).join('\n');
      expect(logged).not.toMatch(/Amlodipine|9000000|two tablets|chest pain/);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it('can never loop', () => run(async (s) => {
    const six = { ...TALK_EN, medicines: 'ABCDEF'.split('').map((name) => ({ name, purpose: '', times: ['09:00'] })) };
    const inputs: Array<Record<string, string>> = [{ Speech: 'what' }, { Digits: '9' }];
    for (const [n, data] of inputs.entries()) {
      const { call } = await s.start(six, `${9 + n}:00`.padStart(5, '0'));
      let ended = false;
      for (let i = 1; i <= 40 && !ended; i++) {
        ended = (await call.say(data)).includes('<Hangup/>');
        if (ended) expect(i).toBeLessThanOrEqual(MAX_TURNS + 1);
      }
      expect(ended).toBe(true);
    }
  }));

  it('uses the fixed line without medicine details, and goes back to it when turned off', () => run(async (s) => {
    const first = await s.fire('09:00');
    expect(first).toHaveLength(1);
    expect(first[0].answer_url).toContain('/voice/daily/');
    expect((await s.api('/api/daily-calls/remove', { phone: PHONE })).body).toEqual({ status: 'fixed' });
    expect((await s.save(TALK_EN)).status).toBe('ok');
    expect((await s.api('/api/daily-calls/status', { phone: PHONE })).body).toMatchObject({ fixed: true, talk: true });
    expect((await s.api('/api/daily-calls/remove', { phone: PHONE })).body).toEqual({ status: 'ok', fixed: true });
    const status = (await s.api('/api/daily-calls/status', { phone: PHONE })).body;
    expect(status).toEqual({ status: 'ok', times: ['09:00'], fixed: true });
    const next = await s.fire(ist('09:00') + 24 * 60 * 60 * 1000);
    expect(next).toHaveLength(1);
    expect(next[0].answer_url).toContain('/voice/daily/');
  }, { DAILY_CALL_NUMBER: PHONE, DAILY_CALL_TIMES: '09:00' }));

  it('records a hang-up half way, and a call nobody picked up', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    await fetch(`${s.base}${pathOf(call.hangup)}`, form({ HangupCause: 'Normal Hangup', Duration: '5' }));
    // Cut half way: nothing is written as unanswered, because she is rung again at once.
    expect(((await s.results(feed)).results ?? []).some((r) => r.answer === 'no_answer')).toBe(false);
    const saved = await s.save(TALK_EN);
    const [ring] = await s.fire(ist('09:00') + 24 * 60 * 60 * 1000);
    await fetch(`${s.base}${pathOf(ring.hangup_url)}`, form({ HangupCause: 'No Answer' }));
    expect(saved.feed).not.toBe(feed);
    expect((await s.results(saved.feed!)).results![0]).toMatchObject({ answer: 'no_answer', note: 'The call was not picked up' });
  }));

  it('goes through two medicines at one time in order', () => run(async (s) => {
    const { feed, call } = await s.start(TWO);
    await call.speak('yes I have taken it');
    expect(await call.speak('yes')).toContain('Next, your Metformin');
    expect(await call.speak("I don't remember")).toContain('<Hangup/>');
    const got = (await s.results(feed)).results!;
    expect(got.map((r) => [r.medicine, r.answer])).toEqual([['Amlodipine', 'taken'], ['Metformin', 'unsure']]);
  }));
});

describe('the words fit the facts', () => {
  it('does not say "BP, for BP" when the family named the medicine after its purpose', async () => {
    const named = (lang: string) => ({ ...TALK_EN, lang, medicines: [{ name: 'BP', purpose: 'bp', times: ['09:00'] }] });
    await run(async (s) => {
      expect((await s.start(named('en'))).call.xml).toContain('It is time for your BP medicine.');
      expect((await s.start(named('hi'), '10:00')).call.xml).toContain('आपकी बीपी की दवाई का समय हो गया है।');
    });
  });

  it('does not record "yes, I am taking it now" as taken at the repeat-back', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    await call.press('1');
    const reply = await call.speak('haan abhi leti hoon');
    expect(reply).toContain('I have not noted it as taken');
    expect(reply).toContain('ring you again in 10 minutes');
    expect((await s.results(feed)).results!.map((r) => r.answer)).toEqual(['later']);
  }));

  it('says the fixed emergency words in Hindi on a Hindi call', () => run(async (s) => {
    const { call } = await s.start(TALK_HI);
    const reply = await call.speak('seene mein dard ho raha hai');
    expect(reply).toContain('अभी 108 या 112 पर फ़ोन कीजिए।');
    expect(reply).toContain('मैं यह कॉल अभी रख रही हूँ');
    expect(reply).not.toMatch(/फ़ोन लगा रही|बता रही/);
    expect(reply).toContain('<Hangup/>');
  }));

  it('tells the family when she says she is unwell, without advice', () => run(async (s) => {
    const { feed, call } = await s.start(TALK_EN);
    const reply = await call.speak('I have a headache');
    expect(reply).toContain('I cannot give health advice');
    expect(reply).toContain('<Hangup/>');
    expect((await s.results(feed)).results![0]).toMatchObject({ answer: 'unwell', symptom: 'pain' });
  }));

  it('"Call me now" with medicine details is a real medicine call about the nearest time', () => run(async (s) => {
    const talk = { ...TALK_EN, medicines: [{ name: 'Amlodipine', purpose: 'bp', times: ['09:00', '21:00'] }] };
    const { feed } = await s.save(talk);
    s.t.now = ist('19:00');
    expect((await s.api('/api/daily-calls/test', { phone: PHONE })).body).toEqual({ status: 'ok' });
    const call = await s.open(s.sent()[0]);
    expect(call.xml).toContain('I am calling about your Amlodipine, for BP.');
    await call.press('1');
    await call.press('1');
    expect((await s.results(feed!)).results![0]).toMatchObject({ answer: 'taken', time: '21:00' });
  }));

  it('tells the family when a medicine time was not rung because of the daily cap', () => run(async (s) => {
    const { feed } = await s.save(TALK_EN);
    expect(await s.fire('09:00')).toEqual([]);
    expect((await s.results(feed!)).results![0]).toMatchObject({ answer: 'no_answer', note: 'The call was not placed: the daily limit of calls is used up' });
  }, { DAILY_LIMIT_DAILY_CALLS: '0' }));
});

describe('settings and result storage', () => {
  it('cleans and refuses medicine settings', () => {
    const ok = sanitizeTalk({ lang: 'en', elder: 'Amma 7', family: ' Rahul  K ', extra: 1, medicines: [{ name: ' Amlodipine <b> 5mg ', purpose: 'BP 2', times: ['21:00', '09:00', '09:00'], x: 1 }] });
    expect(ok).toEqual({ lang: 'en', elder: 'Amma', family: 'Rahul K', medicines: [{ name: 'Amlodipine b 5mg', purpose: 'BP 2', times: [540, 1260] }] });
    expect(sanitizeTalk({ lang: 'hi', medicines: [{ name: 'A', times: ['00:00'] }] })).toMatchObject({ elder: '', family: '' });
    expect(sanitizeTalk({ lang: 'en', elder: 'x'.repeat(41), medicines: [{ name: 'A', times: ['09:00'] }] })).toBe('bad_medicines');
    expect(sanitizeTalk({ lang: 'en', medicines: [{ name: 'A', times: ['24:00'] }] })).toBe('bad_medicines');
    expect(sanitizeTalk(null)).toBe('bad_medicines');
  });

  it('lists times and items', () => {
    const t = sanitizeTalk(TWO) as Exclude<ReturnType<typeof sanitizeTalk>, string>;
    expect(talkTimes(t)).toEqual([540]);
    expect(itemsAt(t, 540)).toEqual([{ name: 'Amlodipine', purpose: 'bp', reRings: 0 }, { name: 'Metformin', purpose: '', reRings: 0 }]);
    expect(itemsAt(t, 600)).toEqual([]);
  });

  it('chooses the listening language in one place', () => {
    expect(listenLanguage('en', 'hi-IN')).toBe('en-IN');
    expect(listenLanguage('hi')).toBe('en-IN');
    expect(listenLanguage('hi', 'hi-IN')).toBe('hi-IN');
    expect(readHindiListen('hi-IN')).toBe('hi-IN');
    expect(readHindiListen('hindi')).toBe('en-IN');
    expect(readHindiListen(undefined)).toBe('en-IN');
  });

  it('hands each result over once, one feed per phone, newest kept', () => {
    let now = 1_000_000;
    const feeds = new FeedStore(() => now);
    const result = (n: number): DoseResult => ({ id: String(n), at: now, day: '2026-12-01', time: '09:00', medicine: 'A', answer: 'taken', said: '' });
    const a = feeds.open(PHONE);
    feeds.push(a, result(1));
    expect(feeds.take(a)).toHaveLength(1);
    expect(feeds.take(a)).toEqual([]);
    const b = feeds.open(PHONE);
    expect(feeds.has(a)).toBe(false);
    expect(feeds.take(a)).toBeUndefined();
    for (let i = 0; i < MAX_RESULTS + 5; i++) feeds.push(b, result(i));
    const kept = feeds.take(b)!;
    expect(kept).toHaveLength(MAX_RESULTS);
    expect(kept[kept.length - 1].id).toBe(String(MAX_RESULTS + 4));
    feeds.push(b, result(1));
    now += 49 * 60 * 60 * 1000;
    feeds.push(b, result(2));
    expect(feeds.take(b)!.map((r) => r.id)).toEqual(['2']);
  });
});
