import { useState } from 'react';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';
import type { Decision } from '../store/types';
import { Section } from './shared';

export default function DecisionLog({ app }: { app: App }) {
  const [count, setCount] = useState(5);
  const all = app.db.get('decision').slice().reverse();
  const review = (id: string, verdict: Decision['review']) =>
    app.db.update('decision', (log) => log.map((d) => (d.id === id ? { ...d, review: verdict } : d)), 'family');

  return (
    <Section title="Decision log">
      {!all.length && <p className="muted">Every reminder change, suggestion and alert will be listed here.</p>}
      {all.slice(0, count).map((d) => (
        <details key={d.id} className="decision" open={d.guardrails.some((g) => !g.passed) || d.intent === 'EMERGENCY'}>
          <summary>
            <span>{clockText(d.ts)} · <strong>{d.intent}</strong> · {d.chosen}</span>
            {d.guardrails.some((g) => !g.passed) && <span className="status missed">rule failed</span>}
            {d.review && <span className={`status ${d.review === 'appropriate' ? 'taken' : 'unsure'}`}>{d.review.replace('_', ' ')}</span>}
          </summary>
          <ol className="tree">
            <li><b>Heard</b> {d.heard || '(nothing)'}</li>
            <li><b>Route</b> {d.route}</li>
            <li><b>Guardrails</b>
              {d.guardrails.length ? (
                <ul>{d.guardrails.map((g, i) => <li key={i} className={g.passed ? 'ok' : 'bad'}>{g.passed ? '✓' : '✗'} {g.rule}{g.detail ? `: ${g.detail}` : ''}</li>)}</ul>
              ) : ' none needed'}
            </li>
            <li><b>Options considered</b> {d.options_considered.join(' · ')}</li>
            <li><b>Chosen</b> {d.chosen}</li>
            <li><b>Contacted</b> {d.contacted.join(', ') || 'no one'}</li>
          </ol>
          <p className="muted">Record versions used: {Object.entries(d.record_versions_used).map(([k, v]) => `${k} v${v}`).join(', ')}</p>
          <div className="row">
            <button className={d.review === 'appropriate' ? 'primary' : ''} onClick={() => review(d.id, 'appropriate')}>Appropriate</button>
            <button className={d.review === 'not_appropriate' ? 'primary' : ''} onClick={() => review(d.id, 'not_appropriate')}>Not appropriate</button>
          </div>
        </details>
      ))}
      {all.length > count && <button onClick={() => setCount(count + 10)}>Show more ({all.length - count})</button>}
    </Section>
  );
}
