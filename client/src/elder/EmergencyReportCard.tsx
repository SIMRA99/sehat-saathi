import type { DoseLine, EmergencyReport } from '../logic/emergencyReport';
import { clockText } from '../logic/time';

const STATUS_CLASS: Record<DoseLine['status'], string> = { taken: 'ok', missed: 'bad', 'not confirmed': 'warn', 'due later': 'later' };

const Dose = ({ d, withDay }: { d: DoseLine; withDay?: boolean }) => (
  <li>
    <span>{d.medicine}</span>
    <span className="muted">{withDay ? `${d.day}, ` : ''}{d.time}</span>
    <span className={`dose-status ${STATUS_CLASS[d.status]}`}>{d.status}{d.takenAt ? ` at ${d.takenAt}` : ''}</span>
  </li>
);

/** Everything Saathi sent in this emergency, laid out for the screen. */
export default function EmergencyReportCard({ report }: { report: EmergencyReport }) {
  const r = report;
  return (
    <details className="er-card" open>
      <summary>
        <strong>Details sent to {r.sentTo.join(', ')}</strong>
        <span className="muted">at {clockText(r.ts)}</span>
      </summary>
      <div className="er-grid">
        <section>
          <h4>Patient</h4>
          <p><b>{r.patient.name}</b>, {r.patient.age} · speaks {r.patient.language}</p>
          <p>{r.patient.address || 'Address not given'}</p>
        </section>
        <section>
          <h4>What happened</h4>
          <p><b>{r.symptoms.join(', ')}</b></p>
          {r.herWords && <p className="muted">Words heard: “{r.herWords}”</p>}
        </section>
        <section>
          <h4>Health</h4>
          <p><b>Conditions:</b> {r.conditions.join(', ') || 'none listed'}</p>
          <p><b>Allergies:</b> {r.allergies.join(', ') || 'none listed'}</p>
          {r.avoid.length > 0 && <p><b>Avoids:</b> {r.avoid.join(', ')}</p>}
        </section>
        <section>
          <h4>Regular medicines</h4>
          <ul className="er-list">
            {r.medicines.map((m) => <li key={m.name}><span><b>{m.name}</b> · for {m.purpose}</span><span className="muted">{m.times.join(', ')} · {m.looks}</span></li>)}
          </ul>
        </section>
        <section>
          <h4>Medicines today</h4>
          {r.today.length ? <ul className="er-doses">{r.today.map((d, i) => <Dose key={i} d={d} />)}</ul> : <p className="muted">No doses scheduled today.</p>}
          <p className="muted">Last dose taken: {r.lastTaken ?? 'none confirmed recently'}</p>
        </section>
        <section>
          <h4>Last {r.recent.days} days</h4>
          <p><b>{r.recent.taken} of {r.recent.total}</b> doses taken</p>
          {r.recent.missed.length > 0
            ? <ul className="er-doses">{r.recent.missed.map((d, i) => <Dose key={i} d={d} withDay />)}</ul>
            : <p className="muted">None missed.</p>}
        </section>
        <section>
          <h4>Contacts</h4>
          <p><b>{r.family.name}</b> ({r.family.relation}) · {r.family.phone}</p>
          {r.guardian.name && <p><b>{r.guardian.name}</b> ({r.guardian.relation}) · {r.guardian.phone}</p>}
        </section>
      </div>
      <div className="er-message">
        <h4>Message as sent</h4>
        <p>{r.description}</p>
      </div>
    </details>
  );
}
