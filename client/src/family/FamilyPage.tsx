import SafetyPanel from '../elder/SafetyPanel';
import type { App } from '../useSaathi';
import Dashboard from './Dashboard';
import Report from './Report';

/** The family's pages: today's dashboard and the monthly report. */
export default function FamilyPage({ app, view, onNavigate }: { app: App; view: 'family' | 'report'; onNavigate(view: 'agent' | 'family' | 'report'): void }) {
  const open = app.db.get('consult').filter((c) => c.status === 'open').length;
  return (
    <>
      <header className="topbar no-print">
        <button className="ghost" onClick={() => onNavigate('agent')}>← Back to Saathi</button>
        <nav className="tabs" aria-label="Family views">
          <button className={view === 'family' ? 'active' : ''} aria-current={view === 'family' ? 'page' : undefined} onClick={() => onNavigate('family')}>Today{open > 0 && <span className="badge inline">{open}</span>}</button>
          <button className={view === 'report' ? 'active' : ''} aria-current={view === 'report' ? 'page' : undefined} onClick={() => onNavigate('report')}>Monthly report</button>
        </nav>
        <span className="muted">Caring for {app.saathi.p.elder.name}</span>
      </header>
      <main>
        <SafetyPanel app={app} family />
        {view === 'family' ? <Dashboard app={app} /> : <Report app={app} />}
      </main>
    </>
  );
}
