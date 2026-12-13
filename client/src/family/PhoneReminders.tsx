import { useEffect, useRef, useState } from 'react';
import { applyCallResult, dailyCallStatus, fetchCallResults, removeDailyCall, saveDailyCall, saveDailyTalk, talkPayload, testDailyCall, type CallLang, type DailyCallState } from '../logic/dailyCalls';
import { indianMobile } from '../logic/fastTrack';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';
import { Check } from './fields';
import { Section } from './shared';

const NUMBER_KEY = 'saathi.phoneReminders.number';
const TALK_KEY = 'saathi.phoneReminders.talk';
const FEED_KEY = 'saathi.phoneReminders.feed';
const LANG_KEY = 'saathi.phoneReminders.lang';
const POLL_MS = 20000;
const MAX_LINES = 10;
const GONE_LINE = 'The server no longer has the medicine details (it restarted, or they were saved from another phone). Press Save to send them again.';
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
  bad_medicines: 'The medicine details could not be accepted. At most 6 medicines, each with a name of up to 60 characters and 1 to 4 times.',
  too_many_times: 'The medicines have more than 6 different times in a day. The call can ring at most 6 times a day.',
  rate_limited: 'Too many tries. Please wait a minute and try again.',
  error: 'The call could not be placed. Please try again.',
  offline: 'Could not reach the server. Please check the internet and try again.',
};

function savedNumber(): string {
  try { return localStorage.getItem(NUMBER_KEY) ?? ''; } catch { return ''; }
}

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string | null) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode: not remembered */ }
}

/** The family types a mobile number and the times, or lets the call ask about each medicine; Saathi rings then. */
export default function PhoneReminders({ app }: { app: App }) {
  const p = app.saathi.p;
  const [phone, setPhone] = useState(savedNumber);
  const [times, setTimes] = useState<string[]>(DEFAULT_TIMES);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState('');
  const [talkOn, setTalkOn] = useState(() => stored(TALK_KEY) === '1');
  const [feed, setFeed] = useState(() => stored(FEED_KEY));
  const [lang, setLang] = useState<CallLang>(() => {
    const s = stored(LANG_KEY);
    return s === 'hi' || s === 'en' ? s : p.elder.language === 'en-IN' ? 'en' : 'hi';
  });
  const [applied, setApplied] = useState<string[]>([]);
  const seen = useRef(new Set<string>());

  const number = indianMobile(phone);
  const remember = () => store(NUMBER_KEY, phone);
  const payload = talkPayload(p, lang);

  // Shows what is already saved for the remembered number.
  useEffect(() => {
    const saved = indianMobile(savedNumber());
    if (!saved) return;
    void dailyCallStatus(saved).then((r) => {
      if (r.status === 'ok' && r.times?.length) { setTimes(r.times); setLine(r.fixed ? 'This number is set by the server and rings at these times.' : 'A call is set up for this number at these times.'); }
      else if (r.status === 'not_available') setLine(MESSAGES.not_available);
      if (r.status === 'ok' && r.talk !== true && stored(FEED_KEY)) setLine(GONE_LINE);
    });
  }, []);

  // Results are handed over once, so each id is applied at most once.
  useEffect(() => {
    if (!feed) return;
    let live = true;
    const poll = async () => {
      const r = await fetchCallResults(feed);
      if (!live) return;
      if (r.status === 'gone') { store(FEED_KEY, null); setFeed(null); setLine(GONE_LINE); return; }
      if (r.status !== 'ok') return;
      const lines: string[] = [];
      for (const res of r.results) {
        if (seen.current.has(res.id)) continue;
        seen.current.add(res.id);
        lines.unshift(`${clockText(res.at)} ${applyCallResult(app.saathi, res)}`);
      }
      if (lines.length) setApplied((old) => [...lines, ...old].slice(0, MAX_LINES));
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [feed, app.saathi]);

  const run = async (action: (n: string) => Promise<DailyCallState>, done: string) => {
    if (!number) return setLine(MESSAGES.bad_number);
    remember();
    setBusy(true); setLine('');
    const r = await action(number);
    setBusy(false);
    setLine(r.status === 'ok' ? (r.fixed ? 'Medicine details removed. This number is set by the server and still rings at its own times with the short message.' : done) : MESSAGES[r.status] ?? MESSAGES.error);
    return r;
  };

  const setTime = (i: number, value: string) => setTimes(times.map((t, j) => (j === i ? value : t)));
  const changeTalk = (on: boolean) => { setTalkOn(on); store(TALK_KEY, on ? '1' : '0'); };
  const changeLang = (l: CallLang) => { setLang(l); store(LANG_KEY, l); };
  const hasMedicines = payload.medicines.length > 0;
  const save = async () => {
    if (talkOn) {
      const r = await run((n) => saveDailyTalk(n, payload, feed ?? undefined), 'Saved. Saathi will ring this number at each medicine time and ask about each dose.');
      if (r?.status === 'ok' && r.feed) { store(FEED_KEY, r.feed); setFeed(r.feed); }
    } else {
      const r = await run((n) => saveDailyCall(n, times), 'Saved. Saathi will ring this number at these times every day.');
      if (r?.status === 'ok') { store(FEED_KEY, null); setFeed(null); }
    }
  };
  const turnOff = async () => {
    const r = await run(removeDailyCall, 'Turned off. Saathi will not ring this number.');
    if (r?.status === 'ok') { store(FEED_KEY, null); setFeed(null); }
  };
  const callNow = () => run(testDailyCall, 'Calling now. Please pick up the phone.');

  return (
    <Section title="Phone call at medicine time" id="phone-reminders" fold>
      <label htmlFor="reminder-number">Mobile number</label>
      <input id="reminder-number" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="90000 00000" />
      <Check label="Let her confirm each dose on the call (by voice or keypad)" checked={talkOn} onChange={changeTalk} />
      {!talkOn && (
        <>
          <p className="muted">Saathi rings at these times (Indian time) and asks her to open Sehat Saathi. The call never tells her to take a tablet.</p>
          <h3>Times</h3>
          {times.map((t, i) => (
            <div className="row" key={i}>
              <input type="time" aria-label={`Call time ${i + 1}`} value={t} onChange={(e) => setTime(i, e.target.value)} />
              <button type="button" className="ghost" disabled={times.length <= 1} onClick={() => setTimes(times.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          {times.length < MAX_TIMES && <button type="button" onClick={() => setTimes([...times, '12:00'])}>Add a time</button>}
        </>
      )}
      {talkOn && (
        <>
          <p className="muted">Saathi rings at each medicine time (Indian time), names the medicine and asks whether she has taken it. She can answer by voice, or press 1 for yes, 2 for later, 3 if she does not remember. The call repeats a yes back before noting it. It never tells her to take a tablet and never gives advice.</p>
          <p className="muted">This conversation is new and has not yet been tried on a real phone call. Speech on the call is understood by fixed word lists, not checked by a clinician; the keypad is the surest way to answer.</p>
          <label className="field">
            <span>Call language</span>
            <select value={lang} onChange={(e) => changeLang(e.target.value === 'en' ? 'en' : 'hi')}>
              <option value="hi">Hindi</option>
              <option value="en">English</option>
            </select>
          </label>
          <h3>What is sent to the server when you press Save</h3>
          <ul className="list">
            <li>This mobile number</li>
            <li>Call language: {payload.lang === 'hi' ? 'Hindi' : 'English'}</li>
            <li>What she is called: {payload.elder}</li>
            <li>Family contact's name: {payload.family}</li>
            {payload.medicines.map((m, i) => <li key={i}>{m.name} · for {m.purpose || 'not said'} · {m.times.join(', ')}</li>)}
          </ul>
          <p className="muted">Nothing else is sent: not her address, not any other phone number, not her age or health conditions. The server keeps the medicine details, the two names and what was said on a call in its memory only, until it restarts; they are not written to its database. The mobile number and the call times are saved in the server's database when it has one, as before. After a restart the calls go on with the short fixed message until you press Save here again. The server uses what was last sent: if you change a medicine or its time later, press Save here again.</p>
          {!hasMedicines && <p className="banner warn">Add at least one medicine with a time in "Edit details" first.</p>}
          <p className="muted">With medicine details saved, "Call me now" is a real medicine call about the nearest medicine time: what is said on it is recorded like any other call.</p>
          <h3>From the phone calls</h3>
          <p className="muted">What she says on a call comes back here only while this family page is open: a dose she confirms is marked taken, and anything unclear raises an alert. Results wait on the server, in memory, for up to two days.</p>
          {applied.length > 0 && <ul className="list">{applied.map((a, i) => <li key={i}>{a}</li>)}</ul>}
        </>
      )}
      <div className="row">
        <button type="button" className="primary" disabled={busy || (talkOn && !hasMedicines)} onClick={() => void save()}>Save</button>
        <button type="button" disabled={busy} onClick={() => void callNow()}>Call me now</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => void turnOff()}>Turn off</button>
      </div>
      <p className="muted" role="status">{line}</p>
    </Section>
  );
}
