import { useEffect, useState } from 'react';
import { BrandMark } from '../icons';
import LangSwitch from '../agent/LangSwitch';
import { JoinFamily } from '../family/CloudSave';
import type { App } from '../useSaathi';

/** One dose call, word for word as the app runs it: the dose is logged only after the repeat-back. */
const CALL: Array<{ who: 'saathi' | 'amma'; hi: string; en: string }> = [
  { who: 'saathi', hi: 'नमस्ते अम्मा। नाश्ते के बाद वाली छोटी सफेद गोल गोली का समय हो गया है। ले ली आपने?', en: 'Amma, it is time for the small round white tablet after breakfast. Have you taken it?' },
  { who: 'amma', hi: 'हाँ, ले ली।', en: 'Yes, I took it.' },
  { who: 'saathi', hi: 'तो आपने गोली ले ली है ना?', en: 'So you have taken the tablet, right?' },
  { who: 'amma', hi: 'हाँ।', en: 'Yes.' },
  { who: 'saathi', hi: 'बहुत अच्छा, अम्मा।', en: 'Very good, Amma.' },
];

/** What she can say, and what Saathi does with it. */
const REPLIES: Array<[string, string, string]> = [
  ['हाँ, ले ली', 'Yes, I took it', 'Logged as taken, once she confirms the repeat-back'],
  ['अभी लेती हूँ', 'I will take it now', 'Saathi checks back in ten minutes'],
  ['बाद में', 'Later', 'Saathi rings again in half an hour, twice at most'],
  ['याद नहीं', 'I do not remember', 'She checks the pill box. Still unsure? The family decides'],
];

const STEP_MS = 1900;
const HOLD_STEPS = 3;

/** Plays the sample call one line at a time, then starts again. Shows it all at once if motion is reduced. */
function useCallStep(lines: number): number {
  const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [step, setStep] = useState(still ? lines + 1 : 1);
  useEffect(() => {
    if (still) return;
    const timer = setInterval(() => setStep((s) => (s >= lines + 1 + HOLD_STEPS ? 1 : s + 1)), STEP_MS);
    return () => clearInterval(timer);
  }, [lines, still]);
  return step;
}

/** The first page for anyone not registered yet. Registered users go straight to Saathi. */
export default function Landing({ app, onRegister, onFastTrack, onDemo, onOpen, onJoined }: { app: App; onRegister(): void; onFastTrack?(): void; onDemo(): void; onOpen?(): void; onJoined?(): void }) {
  const stage = app.db.get('state').onboarding?.stage ?? 1;
  const registered = app.saathi.p.activated;
  const en = app.saathi.p.elder.language === 'en-IN';
  const started = stage > 1 || !!app.saathi.p.elder.name;
  const step = useCallStep(CALL.length);
  const shown = CALL.slice(0, Math.min(step, CALL.length));
  const logged = step > CALL.length;
  const next = CALL[shown.length];

  return (
    <main className="lp">
      <header className="lp-top">
        <span className="lp-brand"><BrandMark className="icon-lg" /> Sehat Saathi {!en && <span lang="hi">सेहत साथी</span>}</span>
        <LangSwitch app={app} />
        <span className="lp-langs">{en ? 'Hindi · Hinglish · English · Kannada' : 'हिंदी · Hinglish · English · ಕನ್ನಡ'} <em>beta</em></span>
      </header>

      <section className="lp-hero">
        <div className="lp-copy">
          <p className="lp-kicker"><i aria-hidden="true" /> A voice companion for your parents' medicines</p>
          <h1>
            {en ? (
              <span className="lp-hi">Did you<br /><mark>take it?</mark></span>
            ) : (
              <>
                <span className="lp-hi" lang="hi">दवाई<br /><mark>ली?</mark></span>
                <span className="lp-gloss">“Did you take your medicine?”</span>
              </>
            )}
          </h1>
          <p className="lp-lead">
            You ask it on every phone call home. Saathi asks it for you, out loud and in their language, at the moment the tablet is due.
            They just answer. You see what happened.
          </p>
          <div className="lp-actions">
            {registered && onOpen ? (
              <button className="lp-cta" onClick={onOpen}>Open Saathi for {app.saathi.p.elder.name}</button>
            ) : (
              <>
                <button className="lp-cta" onClick={onDemo}>Try the demo</button>
                <button className="lp-ghost" onClick={onRegister}>{started ? `Continue registration · step ${stage} of 4` : 'Register a parent'}</button>
                {onFastTrack && <button className="lp-ghost lp-fast" onClick={onFastTrack}>Fast-track: Saathi calls you</button>}
              </>
            )}
          </div>
          {!registered && <p className="lp-note">No sign-up. The demo loads a sample: Amma, 72, with two months of history. Fast-track: give your number and Saathi phones you to register in about 3 minutes.</p>}
          {!registered && <div className="lp-join"><JoinFamily app={app} compact onJoined={onJoined} /></div>}
        </div>

        <aside className="lp-call" aria-label="A sample dose call">
          <div className="lp-call-top">
            <span className="orb small speaking" aria-hidden="true"><i /><i /><i /></span>
            <span><b>Saathi</b><small>calling Amma · 9:00 am</small></span>
            <span className="lp-live">voice call</span>
          </div>
          <ol className="lp-lines">
            {shown.map((m, i) => (
              <li key={i} className={m.who}>
                {en ? <span>{m.en}</span> : <><span lang="hi">{m.hi}</span><small>{m.en}</small></>}
              </li>
            ))}
            {next && <li className={`${next.who} waiting`} aria-hidden="true"><i /><i /><i /></li>}
          </ol>
          <p className={`lp-logged ${logged ? 'on' : ''}`}>✓ Logged as taken at 9:02 am. Rahul can see it.</p>
        </aside>
      </section>

      <section className="lp-bento" aria-label="How Sehat Saathi helps">
        <article className="b-talk">
          <h2>She just talks.</h2>
          <p>No reading, no tapping, no app to learn. One medicine at a time, tied to her day: after breakfast, after prayer, before sleep.</p>
          <ul className="lp-replies">
            {REPLIES.map(([said, saidEn, does]) => <li key={said}><q lang={en ? undefined : 'hi'}>{en ? saidEn : said}</q><span>{does}</span></li>)}
          </ul>
        </article>
        <article className="b-doctor">
          <h2>It never plays doctor.</h2>
          <p className="lp-ask" lang={en ? undefined : 'hi'}>{en ? '“Can I eat a mango?”' : '“क्या मैं आम खा सकती हूँ?”'}</p>
          <p className="lp-answer" lang={en ? undefined : 'hi'}>{en ? '“I will ask Rahul.”' : '“मैं राहुल से पूछ लूँगी।”'}</p>
          <p>Health questions go to the family, never to an AI.</p>
        </article>
        <article className="b-distress">
          <h2>It hears trouble.</h2>
          <p><q lang={en ? undefined : 'hi'}>{en ? 'I feel dizzy' : 'चक्कर आ रहा है'}</q> starts the comfort steps you approved. <q lang={en ? undefined : 'hi'}>{en ? 'chest pain' : 'सीने में दर्द'}</q> raises an emergency from fixed scripts: an alert on the family page, and call cards for the family, a neighbour and 112 on screen. Saathi never dials 112 itself. No wake word needed.</p>
          <small>Saathi phones the family only when the server is set up with a phone service (Plivo). Without one, each call is shown on screen and no phone rings.</small>
        </article>
        <article className="b-code">
          <h2>Code decides. AI only finds the words.</h2>
          <p>Every action comes from rules you can read back in the decision log. If the AI or the voice service is down, Saathi keeps working on scripted lines.</p>
        </article>
        <article className="b-family">
          <h2>You stay in the loop.</h2>
          <dl>
            <div><dt>Doses today</dt><dd>1 of 2</dd></div>
            <div><dt>Next dose</dt><dd>9:00 pm</dd></div>
            <div><dt>Waiting for you</dt><dd>1 question</dd></div>
          </dl>
          <p>A dashboard for the family, and a daily summary you can share on WhatsApp.</p>
        </article>
      </section>

      <ul className="lp-stack" aria-label="How it runs">
        <li>Sarvam AI voices for Hindi, English and Kannada</li>
        <li>Works with no keys on rules and browser speech</li>
        <li>One command: docker compose up</li>
        <li>Data stays in this browser</li>
      </ul>

      <p className="lp-fine">
        A prototype, not a medical device. It never changes a dose and gives no medical advice. Phone calls need a phone service on the server; without one they are only shown on screen. WhatsApp messages are share links you send yourself.
        Safety checks are pattern-based and not clinically validated. Reminders only run while the app is open. Kannada has not been reviewed by a native speaker.
        Without API keys, voice uses the browser's own speech service, so use Google Chrome.
      </p>
    </main>
  );
}
