import { LOW_STOCK } from '../logic/doseCall';
import { stockLeft } from '../logic/scheduler';
import { clockText, dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import Approvals from './Approvals';
import Consults from './Consults';
import Conversations from './Conversations';
import DecisionLog from './DecisionLog';
import DoseTable from './DoseTable';
import Learned from './Learned';
import Observations from './Observations';
import PhotoMemory from './PhotoMemory';
import Setup from './Setup';
import { Section, useToast, WhatsAppButton } from './shared';
import Transcripts from './Transcripts';
import WeeklySummary from './WeeklySummary';
import CloudSave from './CloudSave';
import PhoneReminders from './PhoneReminders';

const CHIPS = [
  ['observations', 'Today'],
  ['doses', 'Doses'],
  ['approvals', 'Approvals'],
  ['photos', 'Photos'],
  ['conversations', 'Conversations'],
  ['transcripts', 'Transcripts'],
  ['decisions', 'Decision log'],
  ['learned', 'Learned'],
  ['setup', 'Setup'],
] as const;

export default function Dashboard({ app }: { app: App }) {
  const { saathi, db } = app;
  const p = saathi.p;
  const now = saathi.now();
  const doses = db.get('dose');
  const today = doses.filter((d) => d.date === dateKey(now));
  const stock = db.get('stock');
  const lowest = p.medicines
    .map((m) => ({ name: m.name, left: stockLeft(m, stock.find((s) => s.medicineId === m.id), doses) }))
    .sort((a, b) => a.left - b.left)[0];
  // Decisions are shown above, with their own buttons.
  // AI lines stopped by a safety check stay in the decision log, not among the family's alerts.
  const open = db.get('alert').filter((a) => !a.acknowledged && !a.title.startsWith('Decision needed') && a.title !== 'An AI reply was blocked').reverse();
  // Notes are listed below but do not raise a red tile.
  const urgent = open.filter((a) => a.severity !== 'info');
  const [toast, showToast] = useToast();
  const taken = today.filter((d) => d.status === 'taken').length;
  const next = today.filter((d) => d.status === 'pending' && d.scheduled >= now).sort((a, b) => a.scheduled - b.scheduled)[0];
  const lastSpoke = db.get('transcript').filter((t) => t.who === 'amma').at(-1);
  const waiting = db.get('consult').filter((c) => c.status === 'open').length + db.get('approval').filter((a) => a.status === 'pending').length;

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el instanceof HTMLDetailsElement) el.open = true;
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  };
  const ago = (ts: number) => {
    if (dateKey(ts) !== dateKey(now)) return `${dateKey(ts)}, ${clockText(ts)}`;
    const min = Math.round((now - ts) / 60000);
    return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : clockText(ts);
  };

  return (
    <>
      <section className="card today-hero" aria-label={`${p.elder.name} today`}>
        <h2>{p.elder.name} today</h2>
        <dl className="today-stats">
          <div><dt>Doses taken</dt><dd>{taken}<small> of {today.length}</small></dd></div>
          <div><dt>Next dose</dt><dd>{next ? clockText(next.scheduled) : '–'}{next && <small>{saathi.medName(next.medicineId)}</small>}</dd></div>
          <div><dt>Last spoke to Saathi</dt><dd>{lastSpoke ? ago(lastSpoke.ts) : '–'}</dd></div>
          <div className={waiting ? 'waiting' : ''}><dt>Decisions waiting</dt><dd>{waiting}</dd></div>
        </dl>
      </section>
      <nav className="section-chips no-print" aria-label="Jump to section">
        {CHIPS.map(([id, label]) => <button key={id} type="button" onClick={() => jump(id)}>{label}</button>)}
      </nav>
      <Consults app={app} />
      {/* Shown only when something needs doing. */}
      {(urgent.length > 0 || (lowest && lowest.left <= LOW_STOCK)) && (
        <div className="tiles">
          {lowest && lowest.left <= LOW_STOCK && <div className="card tile"><span>Running low</span><strong>{lowest.left}</strong><span>{lowest.name}</span></div>}
          {urgent.length > 0 && <div className="card tile alerting"><span>Alerts</span><strong>{urgent.length}</strong><span>{urgent[0].title}</span></div>}
        </div>
      )}
      {open.length > 0 && (
        <Section title="Open alerts">
          <ul className="list">
            {open.slice(0, 8).map((a) => (
              <li key={a.id} className={`alert ${a.severity}`}>
                <div><strong>{a.title}</strong> <span className="muted">{clockText(a.ts)} · {a.severity}</span><div>{a.message}</div></div>
                <div className="row">
                  {a.severity !== 'info' && <WhatsAppButton phone={p.contacts.family.phone} text={`Sehat Saathi alert: ${a.title}. ${a.message}`} />}
                  <button onClick={() => { saathi.acknowledgeAlert(a.id); showToast(`Acknowledged: ${a.title}`); }}>Acknowledge</button>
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
      <PhotoMemory app={app} />
      <Conversations app={app} />
      <Transcripts app={app} />
      <DecisionLog app={app} />
      <Learned app={app} />
      <Setup app={app} />
      <PhoneReminders app={app} />
      <CloudSave app={app} />
      {toast}
    </>
  );
}
