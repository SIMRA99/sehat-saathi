import { LOW_STOCK } from '../logic/doseCall';
import { stockLeft } from '../logic/scheduler';
import { clockText, dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import Approvals from './Approvals';
import Consults from './Consults';
import DecisionLog from './DecisionLog';
import DoseTable from './DoseTable';
import Learned from './Learned';
import Observations from './Observations';
import Setup from './Setup';
import { Section, WhatsAppButton } from './shared';
import Transcripts from './Transcripts';
import WeeklySummary from './WeeklySummary';

export default function Dashboard({ app }: { app: App }) {
  const { saathi, db } = app;
  const p = saathi.p;
  const doses = db.get('dose');
  const today = doses.filter((d) => d.date === dateKey(saathi.now()));
  const stock = db.get('stock');
  const lowest = p.medicines
    .map((m) => ({ name: m.name, left: stockLeft(m, stock.find((s) => s.medicineId === m.id), doses) }))
    .sort((a, b) => a.left - b.left)[0];
  // Decisions are shown above, with their own buttons.
  const open = db.get('alert').filter((a) => !a.acknowledged && !a.title.startsWith('Decision needed')).reverse();

  return (
    <>
      <Consults app={app} />
      <div className="tiles">
        <div className="card tile"><span>Today’s doses</span><strong>{today.filter((d) => d.status === 'taken').length} of {today.length}</strong><span>taken</span></div>
        <div className="card tile"><span>Lowest stock</span><strong>{lowest?.left ?? '–'}</strong><span>{lowest ? lowest.name : 'No medicines'}{lowest && lowest.left <= LOW_STOCK ? ' · low' : ''}</span></div>
        <div className={`card tile ${open.length ? 'alerting' : ''}`}><span>Alerts</span><strong>{open.length}</strong><span>{open[0]?.title ?? 'All clear'}</span></div>
      </div>
      {open.length > 0 && (
        <Section title="Open alerts">
          <ul className="list">
            {open.slice(0, 8).map((a) => (
              <li key={a.id} className={`alert ${a.severity}`}>
                <div><strong>{a.title}</strong> <span className="muted">{clockText(a.ts)} · {a.severity}</span><div>{a.message}</div></div>
                <div className="row">
                  {a.severity !== 'info' && <WhatsAppButton phone={p.contacts.family.phone} text={`Sehat Saathi alert: ${a.title}. ${a.message}`} />}
                  <button onClick={() => saathi.acknowledgeAlert(a.id)}>Acknowledge</button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Observations app={app} />
      <DoseTable app={app} />
      <WeeklySummary app={app} />
      <Approvals app={app} />
      <Transcripts app={app} />
      <DecisionLog app={app} />
      <Learned app={app} />
      <Setup app={app} />
    </>
  );
}
