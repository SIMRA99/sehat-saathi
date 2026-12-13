/**
 * The app side of the daily medicine-time phone call (server/dailyCalls.ts). Each helper gives back the
 * server's status word, or 'offline' when the server cannot be reached. The demo passcode, when there
 * is one, is added to every /api call by demoPass.ts, so nothing extra is needed here.
 */
export type DailyCallStatus = 'ok' | 'bad_number' | 'bad_times' | 'full' | 'fixed' | 'not_available' | 'daily_limit' | 'already_calling' | 'error' | 'offline';

export type DailyCallState = { status: DailyCallStatus; times?: string[] | null; fixed?: boolean };

async function post(path: string, body: Record<string, unknown>): Promise<DailyCallState> {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as DailyCallState;
    return { ...data, status: data.status ?? 'error' };
  } catch {
    return { status: 'offline' };
  }
}

/** Is a call set up for this number, and at what times. */
export const dailyCallStatus = (phone: string) => post('/api/daily-calls/status', { phone });

/** Save the times (HH:MM) for this number. */
export const saveDailyCall = (phone: string, times: string[]) => post('/api/daily-calls', { phone, times });

/** Turn the call off for this number. */
export const removeDailyCall = (phone: string) => post('/api/daily-calls/remove', { phone });

/** Ring this number now, to hear what the call sounds like. */
export const testDailyCall = (phone: string) => post('/api/daily-calls/test', { phone });
