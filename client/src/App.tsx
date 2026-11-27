import { useState } from 'react';
import DemoPanel from './demo/DemoPanel';
import Dashboard from './family/Dashboard';
import ElderScreen, { type CircleState } from './elder/ElderScreen';
import SafetyPanel from './elder/SafetyPanel';
import { useSaathi } from './useSaathi';
import { speechSupported } from './voice/recognizer';

type Tab = 'elder' | 'family';

export default function App() {
  const [tab, setTab] = useState<Tab>('elder');
  const app = useSaathi();
  const { saathi, speaker, loop } = app;
  const circle: CircleState = saathi.ringing ? 'ringing' : speaker.speaking ? 'speaking' : loop.micStatus === 'listening' || saathi.awaiting() ? 'listening' : 'idle';
  const asking = saathi.call?.state === 'STOCK_ASK' && saathi.p.elder.canTakePhotos;

  return (
    <>
      <header className="topbar">
        <h1>Sehat Saathi</h1>
        <nav className="tabs">
          <button className={tab === 'elder' ? 'active' : ''} onClick={() => setTab('elder')}>Elder</button>
          <button className={tab === 'family' ? 'active' : ''} onClick={() => setTab('family')}>Family</button>
        </nav>
        {saathi.aiStatus === 'key_not_set' && <span className="hint" title="Add LLM_PROVIDER and LLM_API_KEY to a .env file to enable open conversation">AI key not set</span>}
        {!speechSupported() && <span className="hint">Open in Chrome for voice</span>}
      </header>
      <main>
        <SafetyPanel app={app} family={tab === 'family'} />
        {tab === 'elder' ? (
          <ElderScreen
            circle={circle}
            lastLine={saathi.ringing ? `Dawai ka time, ${saathi.p.elder.addressAs}.` : saathi.lastLine || `Namaste ${saathi.p.elder.addressAs}.`}
            interim={loop.interim}
            note={saathi.note}
            askPhoto={asking}
            inactive={!saathi.p.activated}
            micStatus={loop.micStatus}
            voiceOn={app.voiceOn}
            onAnswer={() => { app.enableVoice(); saathi.answer(); }}
            onEnd={() => saathi.end()}
            onType={(text) => saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' })}
            onTyping={(active) => loop.hold(active)}
            onEnableVoice={app.enableVoice}
            onPhoto={(dataUrl) => saathi.stripPhoto(dataUrl)}
          />
        ) : <Dashboard app={app} />}
      </main>
      <DemoPanel app={app} />
    </>
  );
}
