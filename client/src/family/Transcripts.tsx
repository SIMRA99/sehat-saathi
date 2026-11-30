import { useState } from 'react';
import { TRANSCRIPT_DAYS } from '../logic/consolidation';
import { clockText, dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import { Section } from './shared';

const CONTEXT_LABEL = { dose: 'dose call', chat: 'chat', distress: 'unwell' } as const;

/** Conversations with Saathi only: anything not meant for Saathi is never stored. */
export default function Transcripts({ app }: { app: App }) {
  const [count, setCount] = useState(12);
  const who = app.saathi.p.elder.addressAs;
  const today = dateKey(app.saathi.now());
  const all = app.db.get('transcript').slice().reverse();
  return (
    <Section title="Transcripts" id="transcripts" fold>
      <p className="muted">Only conversations with Saathi are kept, newest first, and they are deleted after {TRANSCRIPT_DAYS} days.</p>
      {!all.length && <p className="muted">Nothing has been said to Saathi yet.</p>}
      <ul className="list">
        {all.slice(0, count).map((t) => (
          <li key={t.id}>
            <div>
              <span className={`speaker-tag ${t.who === 'amma' ? '' : 'saathi'}`}>{t.who === 'amma' ? who : 'Saathi'}</span>{' '}
              <span className="muted">{dateKey(t.ts) === today ? '' : `${dateKey(t.ts)}, `}{clockText(t.ts)} · {CONTEXT_LABEL[t.context]}</span>
              <div>{t.text}</div>
            </div>
          </li>
        ))}
      </ul>
      {all.length > count && <button onClick={() => setCount(count + 20)}>Show more ({all.length - count})</button>}
    </Section>
  );
}
