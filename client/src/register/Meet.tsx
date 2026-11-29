import { useEffect, useMemo, useRef, useState } from 'react';
import { PlayIcon } from '../icons';
import { meetReply, meetStart, YES_NO_STEPS, type MeetState } from '../logic/meet';
import { dateKey } from '../logic/time';
import { activationProblems } from '../store/seed';
import type { App } from '../useSaathi';
import { SpeechInput } from '../voice/recognizer';

/**
 * Stage 4: Saathi talks to them for the first time and checks what the family entered.
 * They answer by voice; the family member beside them can also tap or type.
 */
export default function Meet({ app, onFix, onDone }: { app: App; onFix(stage: number): void; onDone(): void }) {
  const { saathi, speaker, db } = app;
  const p = saathi.p;
  const lang = p.elder.language;
  const [state, setState] = useState<MeetState | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [typed, setTyped] = useState('');
  const stateRef = useRef<MeetState | null>(null);
  stateRef.current = state;

  const handle = (text: string) => {
    const s = stateRef.current;
    if (!s || s.step === 'done' || !text.trim()) return;
    recognizer.stop();
    setListening(false);
    const turn = meetReply(saathi.p, s, text.trim());
    setState(turn.state);
    turn.say.forEach((line) => speaker.say(line, { lang }));
  };
  const recognizer = useMemo(() => new SpeechInput({
    onFinal: (u) => handle(u.text), onInterim: () => {}, onSpeechStart: () => {}, onStatus: () => {},
  }, () => !!speaker.echoText()), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen only once Saathi has finished speaking, so it never hears itself.
  useEffect(() => speaker.subscribe(() => {
    setSpeaking(speaker.speaking);
    const s = stateRef.current;
    recognizer.setEngine(app.loop.recognizer.engine);
    if (!speaker.speaking && s && s.step !== 'done' && recognizer.supported) {
      recognizer.lang = lang;
      recognizer.start();
      setListening(true);
    }
  }), [speaker, recognizer, lang]);
  useEffect(() => () => recognizer.stop(), [recognizer]);

  const start = () => {
    const turn = meetStart(saathi.p);
    setState(turn.state);
    turn.say.forEach((line) => speaker.say(line, { lang }));
  };

  const finish = () => {
    if (!state) return;
    const result = { done: true, flags: state.flags, lines: state.lines };
    const next = { ...saathi.p, activated: true };
    next.elder = { ...next.elder, addressAs: state.addressAs || next.elder.addressAs };
    db.set('protected_item', next, 'family');
    saathi.syncHealthMemory('registration');
    db.update('state', (s) => { s.onboarding = { stage: 4, meet: result }; s.learningStart = dateKey(saathi.now()); });
    saathi.rec.episode('note', `Registration confirmed with ${next.elder.addressAs}${state.flags.length ? `; to check: ${state.flags.join('; ')}` : ''}`, { salience: 0.7 });
    saathi.rec.decision({
      heard: 'Registration conversation', route: 'habit', intent: 'REGISTRATION',
      guardrails: [{ rule: 'Everything confirmed with them', passed: !state.flags.length, detail: state.flags.join('; ') || undefined }],
      chosen: 'Activate Saathi', contacted: state.flags.length ? [next.contacts.family.name] : [],
    });
    if (state.flags.length) saathi.rec.alert('urgent', 'Please check the registration', state.flags.join('. '));
    recognizer.stop();
    onDone();
  };

  const problems = activationProblems(saathi.p);
  if (problems.length) {
    return <p className="banner warn" role="alert">Before meeting Saathi, please finish: {problems.join('; ')}. <button type="button" onClick={() => onFix(1)}>Go to step 1</button></p>;
  }
  const done = state?.step === 'done';
  const yesNo = state && YES_NO_STEPS.includes(state.step);
  const en = lang === 'en-IN';
  const kn = lang === 'kn-IN';

  return (
    <div className="meet">
      <p>Sit with <strong>{p.elder.name}</strong> and press start. Saathi will introduce itself in {en ? 'English' : kn ? 'Kannada' : 'Hindi'} and check their name, their medicines and where they are kept. They can answer by voice; you can also tap their answer.</p>
      <div className="meet-stage">
        <div className={`orb small ${speaking ? 'speaking' : listening ? 'listening' : 'idle'}`} aria-hidden="true"><i /><i /><i /></div>
        <ul className="meet-lines" aria-live="polite">
          {!state && <li className="meet-empty">Press “Start the conversation” below. Saathi will introduce itself and confirm {p.elder.name}’s details here.</li>}
          {state?.lines.map((l, i) => <li key={i} className={l.who}>{l.text}</li>)}
        </ul>
      </div>
      {!state && <button type="button" className="primary big" onClick={start}><PlayIcon /> Start the conversation</button>}
      {state && !done && (
        <div className="meet-answer">
          <span className="muted">{speaking ? 'Saathi is speaking…' : listening ? 'Listening for their answer…' : 'Waiting for their answer'}</span>
          {yesNo ? (
            <div className="row choices">
              <button type="button" className="primary" onClick={() => handle(en ? 'yes' : kn ? 'ಹೌದು' : 'haan')}>{en ? 'Yes' : kn ? 'ಹೌದು' : 'Haan'}</button>
              <button type="button" onClick={() => handle(en ? 'no' : kn ? 'ಇಲ್ಲ' : 'nahi')}>{en ? 'No' : kn ? 'ಇಲ್ಲ' : 'Nahi'}</button>
            </div>
          ) : null}
          <form className="row" onSubmit={(e) => { e.preventDefault(); handle(typed); setTyped(''); }}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={yesNo ? 'or type their answer' : 'type what they said'} aria-label="Their answer" />
            <button type="submit">Send</button>
          </form>
        </div>
      )}
      {done && (
        <div className="meet-done">
          {state.flags.length ? (
            <div className="banner warn">
              <strong>{p.elder.addressAs} said some details are not right:</strong>
              <ul>{state.flags.map((f) => <li key={f}>{f}</li>)}</ul>
              You can fix them now, or activate and fix them later from the family dashboard.
            </div>
          ) : <p className="banner ok">✓ {state.addressAs} confirmed everything.</p>}
          <div className="row">
            <button type="button" className="primary big" onClick={finish}>Activate Saathi</button>
            {state.flags.length > 0 && <button type="button" onClick={() => onFix(state.flags.some((f) => f.includes('name')) ? 1 : 2)}>Fix the details first</button>}
            <button type="button" onClick={() => { setState(null); speaker.cancel(true); }}>Start again</button>
          </div>
        </div>
      )}
    </div>
  );
}
