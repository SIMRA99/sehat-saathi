import { useEffect, useRef, useState } from 'react';
import { DeclarationFields, ElderFields, MedicineFields, PeopleFields } from '../family/editors';
import { AlertIcon, BrandMark } from '../icons';
import { indianMobile, profileToDraft, signatureOk, type FastTrackProfile, type FastTrackStatus } from '../logic/fastTrack';
import { addRecent, formatPhone, loadRecent, removeRecent, type RecentPerson, type RecentStorage } from '../logic/fastTrackRecent';
import { dateKey } from '../logic/time';
import { activationProblems } from '../store/seed';
import type { ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';

type Stage = 'phone' | 'calling' | 'review';
interface Poll { status: FastTrackStatus | 'gone'; step: number; questions: number; phone: string; profile: FastTrackProfile | null; aiUsed: boolean; defaults?: boolean }

// Quick-add numbers live only in this browser's localStorage and are never sent to the server.
const browserStorage = (): RecentStorage => {
  try { return window.localStorage; } catch { return { getItem: () => null, setItem: () => undefined }; }
};

const POLL_MS = 3000;
const STATUS_TEXT: Record<FastTrackStatus, string> = {
  calling: 'Saathi is ringing the number now. Please pick up.',
  in_call: 'On the call. Answer each question out loud.',
  extracting: 'Call finished. Saathi is filling in the form from your answers…',
  ready: 'Done.',
  failed: 'The call was not answered.',
};
const START_ERRORS: Record<string, string> = {
  not_available: 'Fast-track calls are not switched on for this app. Please use the full registration instead.',
  bad_number: 'Please enter a 10-digit Indian mobile number.',
  already_called: 'Saathi called this number a few minutes ago. Please wait 10 minutes before trying again.',
  limit: 'Saathi has made all of today’s fast-track calls. Please use the full registration, or try again tomorrow.',
  error: 'The call could not be placed. Please try again in a minute.',
};

/**
 * Fast-track registration: type a phone number, Saathi rings it and asks the questions it must have.
 * The answers come back as a filled-in form to check. Saathi will not start until all three parts of
 * the terms are ticked and signed with a full name.
 */
export default function FastTrack({ app, onDone, onExit, onFullForm }: { app: App; onDone(): void; onExit(): void; onFullForm(): void }) {
  const { saathi, db } = app;
  const [stage, setStage] = useState<Stage>('phone');
  const [phone, setPhone] = useState('');
  const [lang, setLang] = useState<'hi' | 'en'>(() => (saathi.p.elder.language === 'en-IN' ? 'en' : 'hi'));
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [poll, setPoll] = useState<Poll | null>(null);
  const [draft, setDraft] = useState<ProtectedItem>(() => saathi.p);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [signature, setSignature] = useState('');
  const [tried, setTried] = useState(false);
  const [recent, setRecent] = useState<RecentPerson[]>(() => loadRecent(browserStorage()));
  const pollId = useRef<string | null>(null);
  const edit = (change: (d: ProtectedItem) => void) => setDraft((old) => { const next = structuredClone(old); change(next); return next; });

  // Checks on the call every few seconds until the form is ready.
  useEffect(() => {
    if (stage !== 'calling' || !pollId.current) return;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await fetch(`/api/fasttrack/${pollId.current}`);
        const data = (await r.json()) as Poll;
        if (stopped) return;
        if (data.status === 'ready' && data.defaults) {
          // The caller chose the default values: keep the current (demo) profile exactly as it is.
          stopped = true;
          onDone();
          return;
        }
        setPoll(data);
        if (data.status === 'ready' && data.profile) {
          if (data.profile.elder.name) setRecent(addRecent(browserStorage(), { phone: data.phone, name: data.profile.elder.name }));
          const next = profileToDraft(saathi.p, data.profile, data.phone, saathi.now());
          // Saved straight away (not activated), so a reload does not lose the answers.
          db.set('protected_item', next, 'family');
          db.update('state', (s) => { s.onboarding = { ...s.onboarding, stage: 3 }; });
          setDraft(next);
          setStage('review');
          window.scrollTo({ top: 0 });
        } else if (data.status === 'gone') {
          setError('The call has expired. Please start again.');
          setStage('phone');
        }
      } catch { /* try again on the next tick */ }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setError('');
    const number = indianMobile(phone);
    if (!number) return setError(START_ERRORS.bad_number);
    if (!consent) return setError('Please tick that Saathi may call this number.');
    setBusy(true);
    try {
      const r = await fetch('/api/fasttrack', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: number, lang }) });
      const data = (await r.json().catch(() => ({}))) as { status?: string; id?: string };
      if (data.status === 'ok' && data.id) {
        pollId.current = data.id;
        setRecent(addRecent(browserStorage(), { phone: number }));
        setPoll(null);
        setStage('calling');
      } else {
        setError(START_ERRORS[r.status === 429 ? 'limit' : data.status ?? 'error'] ?? START_ERRORS.error);
      }
    } catch {
      setError(START_ERRORS.error);
    } finally {
      setBusy(false);
    }
  };

  const problems = activationProblems(draft);
  const signed = signatureOk(signature);
  const ready = !problems.length && signed;

  const activate = () => {
    if (!ready) { setTried(true); return; }
    const next: ProtectedItem = { ...draft, activated: true, signature: { name: signature.trim(), at: saathi.now() } };
    db.set('protected_item', next, 'family');
    saathi.syncHealthMemory('registration');
    for (const [id, value] of Object.entries(counts)) if (value !== '') saathi.setStock(id, Math.max(0, Math.round(Number(value))));
    db.update('state', (s) => { s.onboarding = { stage: 4, meet: { done: true, flags: [], lines: [] } }; s.learningStart = dateKey(saathi.now()); });
    saathi.rec.episode('note', `Registered by phone (fast-track); terms signed by ${signature.trim()}`, { salience: 0.7 });
    saathi.rec.decision({
      heard: 'Fast-track registration call', route: 'habit', intent: 'REGISTRATION',
      guardrails: [
        { rule: 'Everything required is filled in', passed: true },
        { rule: 'Terms ticked and signed', passed: true, detail: signature.trim() },
      ],
      chosen: 'Activate Saathi', contacted: [],
    });
    onDone();
  };

  const props = { app, draft, edit };
  const status = poll?.status && poll.status !== 'gone' ? poll.status : 'calling';

  return (
    <div className="register fasttrack">
      <header className="reg-top">
        <button className="ghost" onClick={onExit}>← Back</button>
        <span className="brand"><BrandMark className="icon" /> Sehat Saathi</span>
      </header>
      <main>
        {stage === 'phone' && (
          <div className="card">
            <h2>Fast-track registration</h2>
            <p className="muted">Saathi rings you and asks about 8 short questions: who you are, the patient's full name and what Saathi should call them, their age, language and address, their medicines and when they take them, and any illness or allergy. It takes about 3 minutes. You then check the answers here and sign the terms.</p>
            {recent.length > 0 && (
              <div className="ft-recent" role="group" aria-label={lang === 'hi' ? 'जल्दी जोड़ें' : 'Quick add'}>
                <span className="ft-recent-label">{lang === 'hi' ? 'जल्दी जोड़ें' : 'Quick add'}</span>
                {recent.map((p) => (
                  <span className="ft-recent-item" key={p.phone}>
                    <button type="button" className="ft-recent-pick" onClick={() => setPhone(formatPhone(p.phone))}>{p.name || formatPhone(p.phone)}</button>
                    <button
                      type="button" className="ft-recent-remove"
                      aria-label={lang === 'hi' ? `${p.name || formatPhone(p.phone)} को हटाएँ` : `Remove ${p.name || formatPhone(p.phone)}`}
                      onClick={() => setRecent(removeRecent(browserStorage(), p.phone))}
                    >×</button>
                  </span>
                ))}
              </div>
            )}
            <label className="field">
              <span>Your mobile number</span>
              <input type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label className="field">
              <span>Language for the call</span>
              <select value={lang} onChange={(e) => setLang(e.target.value as 'hi' | 'en')}>
                <option value="hi">Hindi</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>This is my number, and Saathi may call it now. The answers are used only to fill in this registration.</span>
            </label>
            {error && <p className="banner warn" role="alert"><AlertIcon /> <span>{error}</span></p>}
            <div className="row nav">
              <button type="button" onClick={onFullForm}>Fill in the full form instead</button>
              <button type="button" className="primary" disabled={busy} onClick={() => void start()}>{busy ? 'Calling…' : 'Call me now'}</button>
            </div>
          </div>
        )}

        {stage === 'calling' && (
          <div className="card ft-calling" aria-live="polite">
            <h2>Saathi is calling {phone}</h2>
            <span className="orb small speaking" aria-hidden="true"><i /><i /><i /></span>
            <p>{STATUS_TEXT[status]}</p>
            {status === 'in_call' && poll && (
              <p className="muted">Question {Math.min(poll.step + 1, poll.questions)} of about {poll.questions}. Speak after Saathi finishes each question.</p>
            )}
            {status === 'failed' && (
              <div className="row nav">
                <button type="button" onClick={() => setStage('phone')}>Try again</button>
                <button type="button" onClick={onFullForm}>Fill in the full form</button>
              </div>
            )}
          </div>
        )}

        {stage === 'review' && (
          <>
            <div className="card">
              <h2>Check what Saathi heard</h2>
              <p className="muted">
                {poll?.aiUsed === false
                  ? 'The AI was not available, so the answers are shown exactly as heard. Please tidy them up.'
                  : 'Phone lines can mishear names. Please correct anything wrong, and fill in anything empty.'}
              </p>
              <ElderFields {...props} showErrors={tried} />
              <MedicineFields {...props} counts={counts} setCounts={setCounts} showErrors={tried} />
              <PeopleFields {...props} showErrors={tried} />
            </div>
            <div className="card ft-terms">
              <h2>Terms and conditions</h2>
              <p className="muted">Saathi starts only after all three are ticked and you sign with your full name.</p>
              <DeclarationFields draft={draft} edit={edit} showErrors={tried} />
              <label className="field">
                <span>Sign with your full name</span>
                <input type="text" autoComplete="name" aria-invalid={(tried && !signed) || undefined} value={signature} onChange={(e) => setSignature(e.target.value)} placeholder={draft.contacts.family.name || 'Your full name'} />
              </label>
              {tried && !ready && (
                <p className="banner warn" role="alert"><AlertIcon /> <span>Before Saathi can start: {[...problems, ...(signed ? [] : ['Sign with your full name'])].join('; ')}.</span></p>
              )}
              <div className="row nav">
                <button type="button" className="primary" aria-disabled={!ready} onClick={activate}>Sign and start Saathi →</button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
