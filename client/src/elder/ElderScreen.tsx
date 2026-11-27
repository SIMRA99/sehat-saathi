import { useState } from 'react';
import { readImage } from './image';
import type { MicStatus } from '../voice/recognizer';

export type CircleState = 'idle' | 'listening' | 'speaking' | 'ringing';
const STATE_LABEL: Record<CircleState, string> = { idle: 'Resting', listening: 'Listening', speaking: 'Saathi is speaking', ringing: 'Saathi is calling' };

export interface ElderProps {
  circle: CircleState;
  lastLine: string;
  interim: string;
  note: string;
  askPhoto: boolean;
  inactive: boolean;
  micStatus: MicStatus;
  voiceOn: boolean;
  onAnswer(): void;
  onEnd(): void;
  onType(text: string): void;
  onTyping(active: boolean): void;
  onEnableVoice(): void;
  onPhoto(dataUrl: string): void;
}

export default function ElderScreen(p: ElderProps) {
  const [text, setText] = useState('');
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    p.onType(text.trim());
    setText('');
    p.onTyping(false);
  };
  return (
    <section className="elder">
      <div className={`circle ${p.circle}`} role="status" aria-label={STATE_LABEL[p.circle]}>
        <div className="bars"><i /><i /><i /><i /><i /></div>
      </div>
      {p.inactive && <p className="banner warn">Saathi is not activated yet. Finish Setup on the Family tab.</p>}
      <p className="state-label">{STATE_LABEL[p.circle]}</p>
      <p className={`last-line ${p.lastLine.length > 160 ? 'long' : ''}`} aria-live="polite">{p.lastLine}</p>
      <p className="heard">{p.interim ? `… ${p.interim}` : p.note}</p>
      <div className="call-buttons">
        <button className="answer" onClick={p.onAnswer}>Answer</button>
        <button className="end" onClick={p.onEnd}>End</button>
      </div>
      {p.askPhoto && (
        <label className="photo-ask">
          📷 Strip ki photo
          <input type="file" accept="image/*" capture="environment" onChange={(e) => { const f = e.target.files?.[0]; if (f) readImage(f).then(p.onPhoto).catch(() => alert('Could not read that photo.')); }} />
        </label>
      )}
      {p.micStatus === 'blocked' && <p className="banner warn">The microphone is blocked. Allow it from the address bar, then turn on voice again. You can type below meanwhile.</p>}
      {p.micStatus === 'network' && <p className="banner warn">Voice needs the internet. Trying again…</p>}
      {p.micStatus !== 'unsupported' && (!p.voiceOn || p.micStatus === 'blocked') && (
        <button className="primary" onClick={p.onEnableVoice}>🎤 Turn on voice</button>
      )}
      <details className="type-box">
        <summary>Type instead</summary>
        <form onSubmit={send}>
          <input
            value={text}
            aria-label="Type what Amma says"
            placeholder="e.g. haan le li"
            onChange={(e) => { setText(e.target.value); p.onTyping(!!e.target.value); }}
            onBlur={() => p.onTyping(false)}
          />
          <button className="primary" type="submit">Send</button>
        </form>
      </details>
    </section>
  );
}
