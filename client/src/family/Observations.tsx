import { useState } from 'react';
import { todayObservations } from '../logic/today';
import type { App } from '../useSaathi';
import { Section } from './shared';

const KIND_LABEL: Record<string, string> = {
  dose: 'Dose',
  promise: 'Promise',
  symptom: 'Symptom',
  comfort: 'Comfort',
  question: 'Family',
  mood: 'Note',
  routine: 'Routine',
  note: 'Note',
};

/** Live plain-English log of what the elder said and did today, with no health interpretation. */
export default function Observations({ app }: { app: App }) {
  const { saathi, db } = app;
  const [count, setCount] = useState(12);
  const items = todayObservations(
    saathi.p,
    {
      doses: db.get('dose'),
      tasks: db.get('task'),
      episodes: db.get('episode'),
      consults: db.get('consult'),
    },
    saathi.now(),
  );

  return (
    <Section title="Today's observations" id="observations">
      <p className="muted">Live record of what {saathi.p.elder.addressAs} said, promised, and took today. Words only — no health interpretation.</p>
      {!items.length && <p className="muted">Nothing recorded yet today.</p>}
      <ul className="list observations-list">
        {items.slice(0, count).map((item) => (
          <li key={item.id}>
            <div>
              <span className="speaker-tag">{KIND_LABEL[item.kind] ?? 'Note'}</span>{' '}
              <span className="muted">{item.time}</span>
              <div>{item.summary}</div>
            </div>
          </li>
        ))}
      </ul>
      {items.length > count && <button onClick={() => setCount(count + 20)}>Show more ({items.length - count})</button>}
    </Section>
  );
}
