import { clockText } from '../logic/time';
import type { App } from '../useSaathi';

const LEVEL_TEXT = { watch: 'Watch: Saathi has asked the family to check in.', emergency: 'EMERGENCY: help is being called.' };

/** Alert level and on-screen call cards, shown on both tabs. No real calls are made. */
export default function SafetyPanel({ app, family }: { app: App; family: boolean }) {
  const { alertLevel, callCards } = app.db.get('state');
  return (
    <div aria-live="assertive">
      {alertLevel !== 'calm' && (
        <div className={`banner level ${alertLevel === 'emergency' ? 'danger' : 'warn'}`}>
          <span>{LEVEL_TEXT[alertLevel]}</span>
          {family && <button onClick={() => app.saathi.resolveEmergency()}>Mark resolved</button>}
        </div>
      )}
      {callCards.map((c) => (
        <article key={c.id} className="call-card">
          <h3>📞 Calling {c.name} ({c.relation})…</h3>
          <p className="muted">{c.phone} · {clockText(c.ts)} · simulated call</p>
          <p>{c.script}</p>
        </article>
      ))}
    </div>
  );
}
