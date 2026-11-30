import { BrainIcon, BrandMark, ClockIcon, ShieldIcon, UsersIcon } from '../icons';
import type { App } from '../useSaathi';

/** A short sample of how a dose call sounds, shown as chat bubbles. */
const SAMPLE: Array<{ who: 'saathi' | 'amma'; text: string; note?: string }> = [
  { who: 'saathi', text: 'नमस्ते अम्मा। सुबह की BP वाली गोली का समय हो गया है। ले ली आपने?' },
  { who: 'amma', text: 'अभी नहीं बेटा, नाश्ता कर रही हूँ।' },
  { who: 'saathi', text: 'कोई बात नहीं। मैं दस मिनट बाद फिर पूछूँगी।' },
  { who: 'amma', text: 'हाँ, ले ली।', note: '10 minutes later' },
  { who: 'saathi', text: 'बहुत बढ़िया अम्मा। मैंने लिख लिया है।' },
];

const TRUST = [
  'Never changes a dose',
  'Asks the family when unsure',
  'Emergencies use fixed scripts, not AI',
  'Data stays in this browser',
];

/** The first page for anyone not registered yet. Registered users go straight to Saathi. */
export default function Landing({ app, onRegister, onDemo, onOpen }: { app: App; onRegister(): void; onDemo(): void; onOpen?(): void }) {
  const stage = app.db.get('state').onboarding?.stage ?? 1;
  const registered = app.saathi.p.activated;
  const started = stage > 1 || !!app.saathi.p.elder.name;
  return (
    <main className="landing">
      <section className="hero">
        <div className="orb idle" aria-hidden="true"><i /><i /><i /></div>
        <span className="hero-eyebrow"><BrandMark className="icon" /> Voice-first medication companion</span>
        <h1>Sehat Saathi</h1>
        <p className="lead">
          A caring voice that reminds your parents to take their medicines, in Hindi, Hinglish, English or Kannada{' '}
          <span className="tag-experimental">experimental</span>. It learns their routine, checks back until the dose is taken, and asks you whenever it is not sure.
        </p>
        <div className="hero-actions">
          {registered && onOpen ? (
            <button className="primary big" onClick={onOpen}>Open Saathi for {app.saathi.p.elder.name}</button>
          ) : (
            <>
              <button className="primary big" onClick={onDemo}>Try the demo</button>
              <button className="big" onClick={onRegister}>{started ? `Continue registration · step ${stage} of 4` : 'Register a parent'}</button>
            </>
          )}
        </div>
        {!registered && <p className="hero-note">The demo loads a sample: Amma, 72, with two months of history.</p>}
      </section>

      <section className="sample-chat" aria-label="Sample conversation">
        <h2>What a dose call sounds like</h2>
        <ol className="bubbles">
          {SAMPLE.map((m, i) => (
            <li key={i} className={`bubble ${m.who}`} lang="hi">
              <span className="bubble-who">{m.who === 'saathi' ? 'Saathi' : 'Amma'}{m.note ? ` · ${m.note}` : ''}</span>
              {m.text}
            </li>
          ))}
        </ol>
      </section>

      <section className="how" aria-label="How it works">
        <h2>How it works</h2>
        <ol className="steps">
          <li><span className="step-n" aria-hidden="true">1</span><h3>Family sets up</h3><p>Medicines, routine, doctor-approved comfort steps and who to call. About 10 minutes.</p></li>
          <li><span className="step-n" aria-hidden="true">2</span><h3>Saathi talks at routine moments</h3><p>After breakfast, after prayer, before sleep: one medicine at a time, in their language.</p></li>
          <li><span className="step-n" aria-hidden="true">3</span><h3>Family sees and decides</h3><p>Doses, words and alerts on your dashboard. Anything uncertain waits for your answer.</p></li>
        </ol>
      </section>

      <ul className="trust-strip" aria-label="Safety promises">
        {TRUST.map((t) => <li key={t}><ShieldIcon /> {t}</li>)}
      </ul>

      <section className="features" aria-label="How Sehat Saathi helps">
        <article>
          <span className="feature-icon"><ClockIcon /></span>
          <h3>Works like an alarm</h3>
          <p>Rings at the right moment of their day, one medicine at a time, and checks again 10 minutes after "theek hai".</p>
        </article>
        <article>
          <span className="feature-icon"><BrainIcon /></span>
          <h3>Learns their routine</h3>
          <p>Their meal, prayer and sleep times and their own names for each tablet, re-checked with them over time.</p>
        </article>
        <article>
          <span className="feature-icon"><UsersIcon /></span>
          <h3>Asks you when unsure</h3>
          <p>It never gives medical advice or guesses about a dose. Missed, forgotten or uncertain doses come to you to decide.</p>
        </article>
        <article>
          <span className="feature-icon"><ShieldIcon /></span>
          <h3>Listens for distress</h3>
          <p>"Chakkar aa raha hai", "seene mein dard": comfort steps you approved, or alerts to family, neighbour and 112 in an emergency (simulated in this prototype).</p>
        </article>
      </section>
      <p className="fine">
        A prototype, not a medical device. Calls and WhatsApp messages are simulated on screen. Safety checks are pattern-based and not clinically validated.
        Reminders only run while the app is open. Without API keys, voice uses the browser's own speech service, so use Google Chrome.
      </p>
    </main>
  );
}
