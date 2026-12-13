import { useEffect, useState } from 'react';
import { dailyCallStatus, removeDailyCall, saveDailyCall, testDailyCall, type DailyCallState } from '../logic/dailyCalls';
import { indianMobile } from '../logic/fastTrack';
import { Section } from './shared';

const NUMBER_KEY = 'saathi.phoneReminders.number';
const DEFAULT_TIMES = ['08:00', '14:00', '20:00'];
const MAX_TIMES = 6;

const MESSAGES: Record<string, string> = {
  bad_number: 'The number must be an Indian mobile number, like 90000 00000.',
  bad_times: 'Please give between 1 and 6 times, each one filled in.',
  full: 'This server already has the most phone numbers it can keep. Turn one off first.',
  fixed: 'This number is set by the server itself, so it cannot be changed or turned off here.',
  not_available: 'Phone calls are not available on this server.',
  daily_limit: 'The daily limit of phone calls has been reached. Please try again tomorrow.',
  already_calling: 'Already calling this number. Please wait two minutes before trying again.',
  error: 'The call could not be placed. Please try again.',
  offline: 'Could not reach the server. Please check the internet and try again.',
};

function savedNumber(): string {
  try { return localStorage.getItem(NUMBER_KEY) ?? ''; } catch { return ''; }
}

/** The family types a mobile number and the times; Saathi rings then to say it is medicine time. */
export default function PhoneReminders() {
  const [phone, setPhone] = useState(savedNumber);
  const [times, setTimes] = useState<string[]>(DEFAULT_TIMES);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState('');

  const number = indianMobile(phone);
  const remember = () => { try { localStorage.setItem(NUMBER_KEY, phone); } catch { /* private mode: not remembered */ } };

  // Shows what is already saved for the remembered number.
  useEffect(() => {
    const saved = indianMobile(savedNumber());
    if (!saved) return;
    void dailyCallStatus(saved).then((r) => {
      if (r.status === 'ok' && r.times?.length) { setTimes(r.times); setLine(r.fixed ? 'This number is set by the server and rings at these times.' : 'A call is set up for this number at these times.'); }
      else if (r.status === 'not_available') setLine(MESSAGES.not_available);
    });
  }, []);

  const run = async (action: (n: string) => Promise<DailyCallState>, done: string) => {
    if (!number) return setLine(MESSAGES.bad_number);
    remember();
    setBusy(true); setLine('');
    const r = await action(number);
    setBusy(false);
    setLine(r.status === 'ok' ? done : MESSAGES[r.status] ?? MESSAGES.error);
  };

  const setTime = (i: number, value: string) => setTimes(times.map((t, j) => (j === i ? value : t)));
  const save = () => run((n) => saveDailyCall(n, times), 'Saved. Saathi will ring this number at these times every day.');
  const turnOff = () => run(removeDailyCall, 'Turned off. Saathi will not ring this number.');
  const callNow = () => run(testDailyCall, 'Calling now. Please pick up the phone.');

  return (
    <Section title="Phone call at medicine time" id="phone-reminders" fold>
      <p className="muted">Saathi rings at these times (Indian time) and asks her to open Sehat Saathi. The call never tells her to take a tablet.</p>
      <label htmlFor="reminder-number">Mobile number</label>
      <input id="reminder-number" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="90000 00000" />
      <h3>Times</h3>
      {times.map((t, i) => (
        <div className="row" key={i}>
          <input type="time" aria-label={`Call time ${i + 1}`} value={t} onChange={(e) => setTime(i, e.target.value)} />
          <button type="button" className="ghost" disabled={times.length <= 1} onClick={() => setTimes(times.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      {times.length < MAX_TIMES && <button type="button" onClick={() => setTimes([...times, '12:00'])}>Add a time</button>}
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>Save</button>
        <button type="button" disabled={busy} onClick={() => void callNow()}>Call me now</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => void turnOff()}>Turn off</button>
      </div>
      <p className="muted" role="status">{line}</p>
    </Section>
  );
}
