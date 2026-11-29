import { AlertIcon, PhoneIcon } from '../icons';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';

const LEVEL_TEXT = { watch: 'Watch: Saathi has asked the family to check in.', emergency: 'EMERGENCY: help is being called.' };
const LEVEL_TEXT_KN = { watch: 'ಎಚ್ಚರಿಕೆ: ಕುಟುಂಬದವರನ್ನು ವಿಚಾರಿಸಲು ಕೇಳಲಾಗಿದೆ.', emergency: 'ತುರ್ತು ಪರಿಸ್ಥಿತಿ: ಸಹಾಯವನ್ನು ಕರೆಯಲಾಗುತ್ತಿದೆ.' };

/** Alert level and on-screen call cards, shown on both tabs. No real calls are made. */
export default function SafetyPanel({ app, family }: { app: App; family: boolean }) {
  const { alertLevel, callCards } = app.db.get('state');
  const kn = !family && app.saathi.p.elder.language === 'kn-IN';
  const levelText = kn ? LEVEL_TEXT_KN : LEVEL_TEXT;
  return (
    <div aria-live="assertive">
      {alertLevel !== 'calm' && (
        <div className={`banner level ${alertLevel === 'emergency' ? 'danger' : 'warn'}`}>
          <span className="level-msg"><AlertIcon /> <span>{levelText[alertLevel]}</span></span>
          {family && <button className="no-print" onClick={() => app.saathi.resolveEmergency()}>Mark resolved</button>}
        </div>
      )}
      {callCards.map((c) => (
        <article key={c.id} className="call-card">
          <h3><PhoneIcon className="icon" /> Calling {c.name} ({c.relation})…</h3>
          <p className="muted">{c.phone} · {clockText(c.ts)} · simulated call</p>
          <p className="call-script">{c.script}</p>
        </article>
      ))}
    </div>
  );
}
