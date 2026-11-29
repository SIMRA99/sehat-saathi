import { BrainIcon, BrandMark, ClockIcon, ShieldIcon, UsersIcon } from '../icons';
import type { App } from '../useSaathi';

/** The first page for anyone not registered yet. Registered users go straight to Saathi. */
export default function Landing({ app, onRegister, onDemo }: { app: App; onRegister(): void; onDemo(): void }) {
  const stage = app.db.get('state').onboarding?.stage ?? 1;
  const started = stage > 1 || !!app.saathi.p.elder.name;
  return (
    <main className="landing">
      <section className="hero">
        <div className="orb idle" aria-hidden="true"><i /><i /><i /></div>
        <span className="hero-eyebrow"><BrandMark className="icon" /> Voice-first medication companion</span>
        <h1>Sehat Saathi</h1>
        <p className="lead">A caring voice that reminds your parents to take their medicines, in Hindi, Hinglish, Kannada or English. It learns their routine, checks back until the dose is taken, and asks you whenever it is not sure.</p>
        <div className="hero-actions">
          <button className="primary big" onClick={onRegister}>{started ? `Continue registration · step ${stage} of 4` : 'Register a parent'}</button>
          <button className="big" onClick={onDemo}>Try the demo (sample: Amma, 72)</button>
        </div>
      </section>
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
          <p>"Chakkar aa raha hai", "seene mein dard": comfort steps you approved, or family, neighbour and 112 in an emergency.</p>
        </article>
      </section>
      <p className="fine">Registration takes about 10 minutes, in 4 steps you can finish later. Voice works best with the local speech service running; otherwise use Google Chrome. This prototype simulates calls and messages on screen.</p>
    </main>
  );
}
