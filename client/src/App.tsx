import { useEffect, useMemo, useReducer, useState } from 'react';
import ElderScreen from './elder/ElderScreen';
import { ListeningLoop } from './voice/listeningLoop';
import { speechSupported, type Utterance } from './voice/recognizer';
import { Speaker } from './voice/speaker';

type Tab = 'elder' | 'family';

/** Temporary practice brain: repeats what it hears, to exercise the voice loop. */
function usePracticeVoice() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [lastLine, setLastLine] = useState('Namaste Amma.');
  const [voiceOn, setVoiceOn] = useState(false);
  const voice = useMemo(() => {
    const speaker = new Speaker();
    const say = (line: string) => { setLastLine(line); speaker.say(line); };
    const hear = (u: Utterance) => say(`Aapne kaha: ${u.text}`);
    const loop = new ListeningLoop(speaker, { hear, silence() {}, awaiting: () => null, shouldListen: () => true }, refresh);
    return { speaker, loop, say, hear };
  }, []);
  useEffect(() => () => voice.loop.dispose(), [voice]);
  const enable = () => { setVoiceOn(true); voice.loop.enable(); voice.say('Namaste Amma.'); };
  return { ...voice, lastLine, voiceOn, enable };
}

export default function App() {
  const [tab, setTab] = useState<Tab>('elder');
  const v = usePracticeVoice();
  return (
    <>
      <header className="topbar">
        <h1>Sehat Saathi</h1>
        <nav className="tabs">
          <button className={tab === 'elder' ? 'active' : ''} onClick={() => setTab('elder')}>Elder</button>
          <button className={tab === 'family' ? 'active' : ''} onClick={() => setTab('family')}>Family</button>
        </nav>
        {!speechSupported() && <span className="hint">Open in Chrome for voice</span>}
      </header>
      <main>
        {tab === 'elder' ? (
          <ElderScreen
            circle={v.speaker.speaking ? 'speaking' : v.loop.micStatus === 'listening' ? 'listening' : 'idle'}
            lastLine={v.lastLine}
            interim={v.loop.interim}
            note=""
            micStatus={v.loop.micStatus}
            voiceOn={v.voiceOn}
            onAnswer={v.enable}
            onEnd={() => v.speaker.cancel(true)}
            onType={(text) => v.hear({ text, confidence: 1, alternatives: [text], source: 'typed' })}
            onTyping={(a) => v.loop.hold(a)}
            onEnableVoice={v.enable}
          />
        ) : <section className="card">Family dashboard</section>}
      </main>
    </>
  );
}
