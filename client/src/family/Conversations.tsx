import { useState } from 'react';
import { conversations } from '../logic/conversations';
import { costInr, emptyUsage, meter, type Usage } from '../logic/meter';
import { clockText, dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import { Section } from './shared';

const LANGUAGE = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'kn-IN': 'Kannada' } as const;
const TEST_KEY = 'saathi.testConversations';
const readTests = (): string[] => {
  try {
    const ids = JSON.parse(localStorage.getItem(TEST_KEY) ?? '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
};

export default function Conversations({ app }: { app: App }) {
  const [count, setCount] = useState(8);
  const [tests, setTests] = useState(readTests);
  const { db, rates, saathi } = app;
  const who = saathi.p.elder.addressAs;
  const all = conversations(
    db.get('transcript'),
    { alerts: db.get('alert'), consults: db.get('consult'), tasks: db.get('task') },
    saathi.p.contacts.family.name,
  ).reverse();

  const toggleTest = (id: string) => {
    const next = tests.includes(id) ? tests.filter((t) => t !== id) : [...tests, id].slice(-200);
    localStorage.setItem(TEST_KEY, JSON.stringify(next));
    setTests(next);
  };
  // Usage is recorded in seconds of real time, a little before the first line and after the last.
  const used = (start: number, end: number): Usage => meter.between(start - 15_000, end + 15_000);
  const money = (u: Usage) => (rates ? ` · ₹${costInr(u, rates).toFixed(2)}` : '');
  const amounts = (u: Usage) =>
    `${Math.round(u.listenSeconds)}s listened · ${u.spokenChars} characters spoken · AI tokens ${u.inputTokens} in, ${u.cachedTokens} cached, ${u.outputTokens} out`;
  const total = all.filter((c) => !tests.includes(c.id)).reduce((sum, c) => {
    const u = used(c.start, c.end);
    for (const key of Object.keys(sum) as (keyof Usage)[]) sum[key] += u[key];
    return sum;
  }, emptyUsage());

  return (
    <Section title="Conversations" id="conversations" fold>
      <p className="muted">
        Worked out from the saved record, newest first. {amounts(total)}{money(total)}.
        {!rates && ' Add your own rates in the server settings to see rupees.'} The safety checker and photo reading are not counted.
      </p>
      {!all.length && <p className="muted">Nothing has been said to Saathi yet.</p>}
      <ul className="list">
        {all.slice(0, count).map((c) => {
          const u = used(c.start, c.end);
          const test = tests.includes(c.id);
          return (
            <li key={c.id} className={c.urgency === 'none' || c.urgency === 'info' ? '' : `alert ${c.urgency}`}>
              <div>
                <strong>{dateKey(c.start)}, {clockText(c.start)}</strong>{' '}
                <span className="muted">
                  {Math.round((c.end - c.start) / 1000)}s · {c.language ? LANGUAGE[c.language] : 'language unclear'} · {c.urgency === 'none' ? 'nothing flagged' : c.urgency}
                  {test && ' · test'}
                </span>
                <div>“{c.why}”</div>
                {c.flags.map((f) => <div key={f}>⚑ {f}</div>)}
                {c.promised.map((p) => <div key={p}>Promised: {p}</div>)}
                <div className="muted">{amounts(u)}{money(u)}</div>
                <details>
                  <summary>Transcript ({c.lines.length})</summary>
                  {c.lines.map((l) => <div key={l.id}><strong>{l.who === 'amma' ? who : 'Saathi'}:</strong> {l.text}</div>)}
                </details>
              </div>
              <button type="button" onClick={() => toggleTest(c.id)}>{test ? 'Not a test' : 'Mark as test'}</button>
            </li>
          );
        })}
      </ul>
      {all.length > count && <button type="button" onClick={() => setCount(count + 10)}>Show more ({all.length - count})</button>}
    </Section>
  );
}
