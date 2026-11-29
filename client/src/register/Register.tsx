import { useState } from 'react';
import { DeclarationFields, ElderFields, MedicineFields, PeopleFields, SafetyPlanFields } from '../family/editors';
import { AlertIcon, BrandMark } from '../icons';
import { contactProblems, elderProblems, medicineProblems } from '../store/seed';
import type { ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';
import Meet from './Meet';

const STAGES = [
  { title: 'About them', hint: 'Who Saathi will look after, and their health.' },
  { title: 'Medicines', hint: 'What they take, when, what it looks like and where it is kept.' },
  { title: 'Trusted people', hint: 'Who Saathi updates, and asks whenever it is not sure.' },
  { title: 'Meet Saathi', hint: 'A short conversation with them to check everything.' },
];

/** Registration in four stages. Progress is saved at every step, so it can be finished later. */
export default function Register({ app, onDone, onExit }: { app: App; onDone(): void; onExit(): void }) {
  const { saathi, db } = app;
  const [stage, setStage] = useState(() => Math.min(4, Math.max(1, db.get('state').onboarding?.stage ?? 1)));
  const [draft, setDraft] = useState<ProtectedItem>(() => saathi.p);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const edit = (change: (d: ProtectedItem) => void) => setDraft((old) => { const next = structuredClone(old); change(next); return next; });

  const problems = stage === 1 ? elderProblems(draft) : stage === 2 ? medicineProblems(draft)
    : stage === 3 ? [...contactProblems(draft), ...(draft.declarationAccepted ? [] : ['Tick all three parts of the declaration'])] : [];

  const save = (nextStage: number) => {
    db.set('protected_item', { ...draft, activated: false }, 'family');
    saathi.syncHealthMemory('registration');
    for (const [id, value] of Object.entries(counts)) if (value !== '') saathi.setStock(id, Math.max(0, Math.round(Number(value))));
    setCounts({});
    db.update('state', (s) => { s.onboarding = { ...s.onboarding, stage: Math.max(nextStage, s.onboarding?.stage ?? 1) }; });
  };
  const go = (next: number) => {
    if (next > stage && problems.length) { setTried(true); return; }
    save(next);
    setTried(false);
    setStage(next);
    window.scrollTo({ top: 0 });
  };
  const props = { app, draft, edit };

  return (
    <div className="register">
      <header className="reg-top">
        <button className="ghost" onClick={() => { save(stage); onExit(); }}>← Save and finish later</button>
        <span className="brand"><BrandMark className="icon" /> Sehat Saathi</span>
      </header>
      <ol className="stepper" aria-label="Registration steps">
        {STAGES.map((s, i) => (
          <li key={s.title} className={i + 1 === stage ? 'current' : i + 1 < stage ? 'done' : ''} aria-current={i + 1 === stage ? 'step' : undefined}>
            <span className="dot">{i + 1 < stage ? '✓' : i + 1}</span><span>{s.title}</span>
          </li>
        ))}
      </ol>
      <main>
        <div className="card">
          <h2>Step {stage} of 4 · {STAGES[stage - 1].title}</h2>
          <p className="muted">{STAGES[stage - 1].hint}</p>
          {stage === 1 && <ElderFields {...props} showErrors={tried} />}
          {stage === 2 && <MedicineFields {...props} counts={counts} setCounts={setCounts} showErrors={tried} />}
          {stage === 3 && (<><PeopleFields {...props} showErrors={tried} /><SafetyPlanFields {...props} /><DeclarationFields {...props} showErrors={tried} /></>)}
          {stage === 4 && <Meet app={app} onFix={(s) => setStage(s)} onDone={onDone} />}
          {tried && problems.length > 0 && (
            <p className="banner warn" role="alert"><AlertIcon /> <span>Before continuing: {problems.join('; ')}.</span></p>
          )}
          {stage < 4 && (
            <div className="row nav">
              {stage > 1 && <button type="button" onClick={() => go(stage - 1)}>← Back</button>}
              <button type="button" className="primary" onClick={() => go(stage + 1)}>Save and continue →</button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
