import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../../../server/database';
import { DailySchedule, dailyXml, DEFAULT_TIMES, indianTime, parseTimes, readDailyCalls, registerDailyCalls } from '../../../server/dailyCalls';

const ENV = { DAILY_CALL_NUMBER: '+91 90000-00000', PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com' };
/** A moment given as Indian time on 1 Dec 2026. */
const ist = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00+05:30`);

describe('daily medicine-time phone calls', () => {
  it('is off without Plivo keys or a public address, and a fixed number is optional', () => {
    expect(readDailyCalls({})).toBeNull();
    expect(readDailyCalls({ ...ENV, PLIVO_AUTH_TOKEN: '' })).toBeNull();
    expect(readDailyCalls({ ...ENV, RENDER_EXTERNAL_URL: 'http://localhost:3000' })).toBeNull();
    expect(readDailyCalls({ ...ENV, DAILY_CALLS: 'off' })).toBeNull();
    expect(readDailyCalls(ENV)).toMatchObject({ fixed: '+919000000000', times: DEFAULT_TIMES });
    expect(readDailyCalls({ ...ENV, DAILY_CALL_NUMBER: '+112' })).toMatchObject({ fixed: null });
    expect(readDailyCalls({ ...ENV, DAILY_CALL_NUMBER: undefined })).toMatchObject({ fixed: null });
  });


  it('reads the times, and falls back to three a day', () => {
    expect(parseTimes('20:30, 7:05,13:00,7:05')).toEqual([425, 780, 1230]);
    expect(parseTimes('25:00, soon')).toEqual(DEFAULT_TIMES);
    expect(parseTimes(undefined)).toEqual(DEFAULT_TIMES);
  });

  it('works in Indian time', () => {
    expect(indianTime(Date.parse('2026-12-01T20:00:00Z'))).toEqual({ day: '2026-12-02', minute: 90 });
  });

  it('rings each time once a day, never late and never again after a restart', () => {
    const s = new DailySchedule(DEFAULT_TIMES, ist('07:00'));
    expect(s.due(ist('07:59'))).toEqual([]);
    expect(s.due(ist('08:00'))).toEqual([480]);
    expect(s.due(ist('08:01'))).toEqual([]);
    expect(s.due(ist('14:09'))).toEqual([840]);
    expect(s.due(ist('20:10'))).toEqual([]); // too late: skipped, not rung at an odd hour
    expect(s.due(ist('08:00') + 24 * 60 * 60 * 1000)).toEqual([480]);
    // Restarted at 08:03: the 08:00 call has already gone out.
    expect(new DailySchedule(DEFAULT_TIMES, ist('08:03')).due(ist('08:04'))).toEqual([]);
  });

  it('asks her to open Saathi and never tells her to take a tablet', () => {
    expect(dailyXml(480)).toContain('morning medicine');
    expect(dailyXml(840)).toContain('दोपहर');
    expect(dailyXml(1200)).toContain('night medicine');
    expect(dailyXml(480)).not.toMatch(/take (it|your)|लीजिए/);
  });

  it('places the call through Plivo and speaks only at its own secret address', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    let now = ist('07:00');
    const app = express();
    const daily = registerDailyCalls(app, { env: ENV, fetchImpl, now: () => now, start: false });
    expect(daily.available).toBe(true);
    await daily.check();
    expect(fetchImpl).not.toHaveBeenCalled();
    now = ist('14:00');
    await daily.check();
    await daily.check();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.plivo.com/v1/Account/MAXXXX/Call/');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ from: '+918000000000', to: '+919000000000', answer_method: 'POST' });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const words = await (await fetch(`${base}${new URL(sent.answer_url).pathname}`, { method: 'POST' })).text();
      expect(words).toContain('afternoon medicine');
      expect(await (await fetch(`${base}/voice/daily/made-up/840`)).text()).toContain('<Hangup/>');
      expect(await (await fetch(`${base}/voice/daily/made-up/840`)).text()).not.toContain('medicine');
    } finally {
      server.close();
    }
  });
});

const NO_FIXED = { ...ENV, DAILY_CALL_NUMBER: undefined };
const PHONE = '+919000000000';
const DAY = 24 * 60 * 60 * 1000;

/** The app on a free port with a mocked phone service and a clock the test can move. */
async function setup(env: Record<string, string | undefined>, db?: Queryable) {
  const fetchImpl = vi.fn().mockImplementation(async () => new Response('{}', { status: 201 }));
  const time = { now: ist('07:00') };
  const app = express();
  const daily = registerDailyCalls(app, { env, fetchImpl, now: () => time.now, start: false, db });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown) => (await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
  return { fetchImpl, time, daily, base, post, close: () => server.close() };
}

describe('daily calls set up in the app', () => {
  it('saves a number and its times, then rings it at those times', async () => {
    const s = await setup(NO_FIXED);
    try {
      expect(await s.post('/api/daily-calls/status', { phone: PHONE })).toEqual({ status: 'ok', times: null, fixed: false });
      expect(await s.post('/api/daily-calls', { phone: '90000 00000', times: ['20:00', '08:00'] })).toEqual({ status: 'ok' });
      expect(await s.post('/api/daily-calls/status', { phone: PHONE })).toEqual({ status: 'ok', times: ['08:00', '20:00'], fixed: false });
      // Other numbers are never listed or echoed.
      expect(await s.post('/api/daily-calls/status', { phone: '+919000000001' })).toEqual({ status: 'ok', times: null, fixed: false });
      await s.daily.check();
      expect(s.fetchImpl).not.toHaveBeenCalled();
      s.time.now = ist('08:00');
      await s.daily.check();
      await s.daily.check();
      expect(s.fetchImpl).toHaveBeenCalledTimes(1);
      expect(JSON.parse(s.fetchImpl.mock.calls[0][1].body)).toMatchObject({ to: PHONE });
      expect(await s.post('/api/daily-calls/remove', { phone: PHONE })).toEqual({ status: 'ok' });
      expect(await s.post('/api/daily-calls/status', { phone: PHONE })).toMatchObject({ times: null });
    } finally {
      s.close();
    }
  });

  it('refuses a bad number and bad times, with no fall back to the defaults', async () => {
    const s = await setup(NO_FIXED);
    try {
      expect(await s.post('/api/daily-calls', { phone: '12345', times: ['08:00'] })).toEqual({ status: 'bad_number' });
      expect(await s.post('/api/daily-calls/status', { phone: '+14155550100' })).toEqual({ status: 'bad_number' });
      expect(await s.post('/api/daily-calls/remove', {})).toEqual({ status: 'bad_number' });
      expect(await s.post('/api/daily-calls/test', { phone: 5 })).toEqual({ status: 'bad_number' });
      for (const times of [undefined, [], ['8:00'], ['25:00'], ['soon'], [800], '08:00', ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00']]) {
        expect(await s.post('/api/daily-calls', { phone: PHONE, times })).toEqual({ status: 'bad_times' });
      }
      expect(await s.post('/api/daily-calls/status', { phone: PHONE })).toMatchObject({ times: null });
    } finally {
      s.close();
    }
  });

  it('keeps at most five numbers made in the browser', async () => {
    const s = await setup(NO_FIXED);
    try {
      for (let i = 1; i <= 5; i++) expect(await s.post('/api/daily-calls', { phone: `+91900000000${i}`, times: ['08:00'] })).toEqual({ status: 'ok' });
      expect(await s.post('/api/daily-calls', { phone: '+919000000006', times: ['08:00'] })).toEqual({ status: 'full' });
      expect(await s.post('/api/daily-calls', { phone: '+919000000001', times: ['09:00'] })).toEqual({ status: 'ok' });
      await s.post('/api/daily-calls/remove', { phone: '+919000000002' });
      expect(await s.post('/api/daily-calls', { phone: '+919000000006', times: ['08:00'] })).toEqual({ status: 'ok' });
    } finally {
      s.close();
    }
  });

  it('keeps the fixed number from the environment out of the browser\'s reach', async () => {
    const s = await setup(ENV);
    try {
      expect(await s.post('/api/daily-calls/status', { phone: PHONE })).toEqual({ status: 'ok', times: ['08:00', '14:00', '20:00'], fixed: true });
      expect(await s.post('/api/daily-calls', { phone: PHONE, times: ['09:00'] })).toEqual({ status: 'fixed' });
      expect(await s.post('/api/daily-calls/remove', { phone: PHONE })).toEqual({ status: 'fixed' });
      s.time.now = ist('14:00');
      await s.daily.check();
      expect(s.fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      s.close();
    }
  });

  it('rings now for a test call, once per number every two minutes, and the words are accepted', async () => {
    const s = await setup(NO_FIXED);
    try {
      expect(await s.post('/api/daily-calls/test', { phone: PHONE })).toEqual({ status: 'ok' });
      expect(await s.post('/api/daily-calls/test', { phone: PHONE })).toEqual({ status: 'already_calling' });
      expect(await s.post('/api/daily-calls/test', { phone: '+919000000001' })).toEqual({ status: 'ok' });
      expect(s.fetchImpl).toHaveBeenCalledTimes(2);
      const sent = JSON.parse(s.fetchImpl.mock.calls[0][1].body);
      expect(sent.to).toBe(PHONE);
      // 07:00 is not a saved time, yet its address answers with the morning words.
      expect(await (await fetch(`${s.base}${new URL(sent.answer_url).pathname}`, { method: 'POST' })).text()).toContain('morning medicine');
      s.time.now += 2 * 60 * 1000;
      expect(await s.post('/api/daily-calls/test', { phone: PHONE })).toEqual({ status: 'ok' });
    } finally {
      s.close();
    }
  });

  it('answers error when the phone service refuses, and allows another try', async () => {
    const s = await setup(NO_FIXED);
    try {
      s.fetchImpl.mockResolvedValueOnce(new Response('{}', { status: 400 }));
      expect(await s.post('/api/daily-calls/test', { phone: PHONE })).toEqual({ status: 'error' });
      expect(await s.post('/api/daily-calls/test', { phone: PHONE })).toEqual({ status: 'ok' });
    } finally {
      s.close();
    }
  });

  it('shares one daily cap between test and scheduled calls, counted per Indian day', async () => {
    const s = await setup({ ...ENV, DAILY_LIMIT_DAILY_CALLS: '2' });
    try {
      expect(await s.post('/api/daily-calls/test', { phone: '+919000000001' })).toEqual({ status: 'ok' });
      s.time.now = ist('08:00');
      await s.daily.check();
      expect(s.fetchImpl).toHaveBeenCalledTimes(2);
      expect(await s.post('/api/daily-calls/test', { phone: '+919000000002' })).toEqual({ status: 'daily_limit' });
      s.time.now = ist('14:00');
      await s.daily.check();
      expect(s.fetchImpl).toHaveBeenCalledTimes(2);
      s.time.now = ist('08:00') + DAY;
      await s.daily.check();
      expect(s.fetchImpl).toHaveBeenCalledTimes(3);
    } finally {
      s.close();
    }
  });

  it('answers not_available on every route when Plivo is missing or it is switched off', async () => {
    for (const env of [{}, { ...ENV, PLIVO_AUTH_ID: '' }, { ...ENV, DAILY_CALLS: 'off' }]) {
      const s = await setup(env);
      try {
        expect(s.daily.available).toBe(false);
        for (const path of ['/api/daily-calls', '/api/daily-calls/status', '/api/daily-calls/remove', '/api/daily-calls/test']) {
          expect(await s.post(path, { phone: PHONE, times: ['08:00'] })).toEqual({ status: 'not_available' });
        }
        expect(s.fetchImpl).not.toHaveBeenCalled();
      } finally {
        s.close();
      }
    }
  });

  it('keeps schedules in the database when there is one, and works without it when it fails', async () => {
    const rows = new Map<string, string>([['+919000000001', '09:30']]);
    const queries: string[] = [];
    const db: Queryable = {
      async query(text, values = []) {
        queries.push(text);
        if (text.startsWith('INSERT')) rows.set(values[0] as string, values[1] as string);
        if (text.startsWith('DELETE')) rows.delete(values[0] as string);
        return { rows: text.startsWith('SELECT') ? [...rows].map(([phone, times]) => ({ phone, times })) : [] };
      },
    };
    const s = await setup(NO_FIXED, db);
    try {
      await s.daily.check();
      expect(queries[0]).toContain('CREATE TABLE IF NOT EXISTS daily_calls');
      expect(await s.post('/api/daily-calls/status', { phone: '+919000000001' })).toMatchObject({ times: ['09:30'] });
      expect(await s.post('/api/daily-calls', { phone: PHONE, times: ['10:00', '06:15'] })).toEqual({ status: 'ok' });
      expect(rows.get(PHONE)).toBe('06:15,10:00');
      await s.post('/api/daily-calls/remove', { phone: PHONE });
      expect(rows.has(PHONE)).toBe(false);
    } finally {
      s.close();
    }

    const logged: string[] = [];
    const spies = [vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')].map((spy) => spy.mockImplementation((...args) => void logged.push(args.join(' '))));
    const broken = await setup(NO_FIXED, { query: () => Promise.reject(new Error(`failed for ${PHONE}`)) });
    try {
      await broken.daily.check();
      expect(await broken.post('/api/daily-calls', { phone: PHONE, times: ['08:00'] })).toEqual({ status: 'ok' });
      expect(await broken.post('/api/daily-calls/status', { phone: PHONE })).toMatchObject({ times: ['08:00'] });
      await broken.post('/api/daily-calls/test', { phone: PHONE });
      expect(logged.length).toBeGreaterThan(0);
      expect(logged.join('\n')).not.toMatch(/9000000|\+91/);
    } finally {
      broken.close();
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
