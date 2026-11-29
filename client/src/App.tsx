import { useEffect, useState } from 'react';
import VoiceAgent from './agent/VoiceAgent';
import DemoPanel from './demo/DemoPanel';
import FamilyPage from './family/FamilyPage';
import Landing from './home/Landing';
import Register from './register/Register';
import { useSaathi } from './useSaathi';

type View = 'home' | 'register' | 'agent' | 'family' | 'report';
const VIEWS: View[] = ['home', 'register', 'agent', 'family', 'report'];
const fromHash = (): View | null => { const v = window.location.hash.replace(/^#\/?/, '') as View; return VIEWS.includes(v) ? v : null; };

/** Registered: straight to Saathi. Not yet: the welcome page and registration. */
export default function App() {
  const app = useSaathi();
  const registered = app.saathi.p.activated;
  const [view, setView] = useState<View>(() => fromHash() ?? (registered ? 'agent' : 'home'));
  useEffect(() => {
    const onHash = () => { const v = fromHash(); if (v) setView(v); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (v: View) => { setView(v); window.history.pushState(null, '', `#/${v}`); window.scrollTo({ top: 0 }); };

  let shown = view;
  if (!registered && (view === 'agent' || view === 'family' || view === 'report')) shown = 'home';
  if (registered && (view === 'home' || view === 'register')) shown = 'agent';

  const registerNew = () => {
    if (!window.confirm(`This clears everything about ${app.saathi.p.elder.name}, including their history, and starts a new registration. Continue?`)) return;
    app.startFresh();
    go('register');
  };

  return (
    <>
      {shown === 'home' && <Landing app={app} onRegister={() => go('register')} onDemo={() => { app.loadDemo(); go('agent'); }} />}
      {shown === 'register' && <Register app={app} onDone={() => go('agent')} onExit={() => go('home')} />}
      {shown === 'agent' && <VoiceAgent app={app} onNavigate={(v) => (v === 'new' ? registerNew() : go(v))} />}
      {(shown === 'family' || shown === 'report') && <FamilyPage app={app} view={shown} onNavigate={go} />}
      {registered && <DemoPanel app={app} />}
    </>
  );
}
