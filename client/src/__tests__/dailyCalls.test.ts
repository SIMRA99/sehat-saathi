import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { DailySchedule, dailyXml, DEFAULT_TIMES, indianTime, parseTimes, readDailyCalls, registerDailyCalls } from '../../../server/dailyCalls';

const ENV = { DAILY_CALL_NUMBER: '+91 90000-00000', PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com' };
/** A moment given as Indian time on 1 Dec 2026. */
const ist = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00+05:30`);

describe('daily medicine-time phone calls', () => {
  it('is off without a number, Plivo keys or a public address', () => {
    expect(readDailyCalls({})).toBeNull();
    expect(readDailyCalls({ ...ENV, DAILY_CALL_NUMBER: '6362700000' })).toBeNull();
    expect(readDailyCalls({ ...ENV, DAILY_CALL_NUMBER: '+112' })).toBeNull();
    expect(readDailyCalls({ ...ENV, RENDER_EXTERNAL_URL: 'http://localhost:3000' })).toBeNull();
    expect(readDailyCalls(ENV)).toMatchObject({ to: '+919000000000', times: DEFAULT_TIMES });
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
    expect(daily.times).toEqual(['08:00', '14:00', '20:00']);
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
