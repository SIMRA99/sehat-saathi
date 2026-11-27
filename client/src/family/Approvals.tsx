import type { App } from '../useSaathi';
import { Section } from './shared';

export default function Approvals({ app }: { app: App }) {
  const all = app.db.get('approval').slice().reverse();
  return (
    <Section title="Approvals">
      {!all.length && <p className="muted">Nothing waiting. Reminder changes outside a medicine’s flex window appear here.</p>}
      <ul className="list">
        {all.slice(0, 8).map((a) => (
          <li key={a.id}>
            <div>
              <strong>Move {app.saathi.medName(a.medicineId)} from {a.slot} to {a.to}{a.date ? ' (today only)' : ' (every day)'}?</strong>
              <div className="muted">{a.reason}</div>
            </div>
            {a.status === 'pending' ? (
              <div className="row">
                <button className="primary" onClick={() => app.saathi.decideApproval(a.id, true)}>Approve</button>
                <button onClick={() => app.saathi.decideApproval(a.id, false)}>Reject</button>
              </div>
            ) : <span className={`status ${a.status === 'approved' ? 'taken' : 'pending'}`}>{a.status}</span>}
          </li>
        ))}
      </ul>
    </Section>
  );
}
