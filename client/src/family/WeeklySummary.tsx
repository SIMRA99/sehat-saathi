import { weeklySummary } from '../logic/summary';
import { dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import { Section, WhatsAppButton } from './shared';

export default function WeeklySummary({ app }: { app: App }) {
  const { saathi, db } = app;
  const week = weeklySummary(db.get('episode'), db.get('alert'), saathi.now());
  const daily = db.get('summary').find((s) => s.date === dateKey(saathi.now()));
  const block = (title: string, items: string[]) => (
    <>
      <h3>{title}</h3>
      {items.length ? <ul>{items.slice(0, 8).map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="muted">Nothing this week.</p>}
    </>
  );
  return (
    <Section title="Weekly summary" fold>
      <div className="daily">
        <h3>Today’s summary</h3>
        <p>{daily?.text ?? 'Written automatically at 9 pm, or generate it now.'}</p>
        <div className="row">
          <button onClick={() => saathi.makeDailySummary()}>{daily ? 'Refresh' : 'Generate now'}</button>
          {daily && <WhatsAppButton phone={saathi.p.contacts.family.phone} text={daily.text} />}
        </div>
      </div>
      {block('Symptoms mentioned', week.symptoms)}
      {block('Comfort steps used', week.comfort)}
      {block('Alerts raised', week.alerts)}
    </Section>
  );
}
