import { useEffect, useState } from 'react';
import VoiceAgent from './agent/VoiceAgent';
import DemoPanel from './demo/DemoPanel';
import FamilyPage from './family/FamilyPage';
import Landing from './home/Landing';
import FastTrack from './register/FastTrack';
import Register from './register/Register';
import { useSaathi } from './useSaathi';

type View = 'home' | 'register' | 'fasttrack' | 'agent' | 'family' | 'report' | 'memory' | 'brain';
const VIEWS: View[] = ['home', 'register', 'fasttrack', 'agent', 'family', 'report', 'memory', 'brain'];
const fromHash = (): View | null => { const v = window.location.hash.replace(/^#\/?/, '') as View; return VIEWS.includes(v) ? v : null; };

/** Registered: straight to Saathi. Not yet: the welcome page and registration. */
export default function App() {
  const app = useSaathi();
  const registered = app.saathi.p.activated;
  const [view, setView] = useState<View>(() => fromHash() ?? (registered ? 'agent' : 'home'));
  // The "How Saathi decided" view on the elder screen is only offered while the demo panel is open.
  const [demoOpen, setDemoOpen] = useState(false);
  useEffect(() => {
    const onHash = () => { const v = fromHash(); if (v) setView(v); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (v: View) => { setView(v); window.history.pushState(null, '', `#/${v}`); window.scrollTo({ top: 0 }); };

  let shown = view;
  if (!registered && (view === 'agent' || view === 'family' || view === 'report' || view === 'memory' || view === 'brain')) shown = 'home';
  // Registered users can still open the welcome page from the menu, but not registration.
  if (registered && (view === 'register' || view === 'fasttrack')) shown = 'agent';

  const registerNew = () => {
    if (!window.confirm(`This clears everything about ${app.saathi.p.elder.name}, including their history, and starts a new registration. Continue?`)) return;
    app.startFresh();
    go('register');
  };

  return (
    <>
      {shown === 'home' && <Landing app={app} onFastTrack={() => go('fasttrack')} onRegister={() => go('register')} onDemo={() => { app.loadDemo(); go('agent'); }} onOpen={() => go('agent')} onJoined={() => go('agent')} />}
      {shown === 'register' && <Register app={app} onDone={() => { if (app.cloud.available && !app.cloud.on) void app.cloud.turnOn().catch(() => {}); go('agent'); }} onExit={() => go('home')} />}
      {shown === 'fasttrack' && <FastTrack app={app} onDone={() => { if (app.cloud.available && !app.cloud.on) void app.cloud.turnOn().catch(() => {}); go('agent'); }} onExit={() => go('home')} onFullForm={() => go('register')} />}
      {shown === 'agent' && <VoiceAgent app={app} showBrain={demoOpen} onNavigate={(v) => (v === 'new' ? registerNew() : go(v))} />}
      {(shown === 'family' || shown === 'report' || shown === 'memory' || shown === 'brain') && <FamilyPage app={app} view={shown} onNavigate={go} />}
      {registered && shown !== 'home' && <DemoPanel app={app} open={demoOpen} onOpenChange={setDemoOpen} />}
    </>
  );
}
