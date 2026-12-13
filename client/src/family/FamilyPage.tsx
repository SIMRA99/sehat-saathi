import SafetyPanel from '../elder/SafetyPanel';
import type { App } from '../useSaathi';
import AgentBrain from './AgentBrain';
import LangSwitch from '../agent/LangSwitch';
import Dashboard from './Dashboard';
import MemoryMap from './MemoryMap';
import Report from './Report';

type FamilyView = 'family' | 'report' | 'memory' | 'brain';

/** The family's pages: today's dashboard, the monthly report, what Saathi remembers and how it decided. */
export default function FamilyPage({ app, view, onNavigate }: { app: App; view: FamilyView; onNavigate(view: 'agent' | FamilyView): void }) {
  const open = app.db.get('consult').filter((c) => c.status === 'open').length;
  const tab = (v: FamilyView, label: React.ReactNode) => (
    <button className={view === v ? 'active' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => onNavigate(v)}>{label}</button>
  );
  return (
    <>
      <header className="topbar no-print">
        <button className="ghost" onClick={() => onNavigate('agent')}>← Back to Saathi</button>
        <nav className="tabs" aria-label="Family views">
          {tab('family', <>Today{open > 0 && <span className="badge inline">{open}</span>}</>)}
          {tab('report', 'Monthly report')}
          {tab('memory', 'What Saathi knows')}
          {tab('brain', 'Agent brain')}
        </nav>
        <LangSwitch app={app} />
        <span className="muted">Caring for {app.saathi.p.elder.name}</span>
      </header>
      <main>
        <SafetyPanel app={app} family />
        {view === 'family' ? <Dashboard app={app} /> : view === 'memory' ? <MemoryMap app={app} /> : view === 'brain' ? <AgentBrain app={app} /> : <Report app={app} />}
      </main>
    </>
  );
}
