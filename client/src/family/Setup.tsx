import { useEffect, useState } from 'react';
import { diffHealthChanges, type HealthDiff } from '../logic/healthMemory';
import { activationProblems } from '../store/seed';
import type { ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';
import { DeclarationFields, ElderFields, MedicineFields, PeopleFields, SafetyPlanFields, VoiceFields } from './editors';

/** "Edit details" on the family dashboard, after registration. */
export default function Setup({ app }: { app: App }) {
  const version = app.db.history('protected_item').at(-1)!;
  const [formKey, setFormKey] = useState(0);
  return (
    <details className="card setup" id="setup">
      <summary><h2>Edit details</h2> <span className="muted">their health, medicines, trusted people and safety plan</span></summary>
      <SetupForm key={formKey} extVersion={version.version} app={app} onDiscard={() => setFormKey(formKey + 1)} />
    </details>
  );
}

/** The only place, with registration, that writes protected items. */
function SetupForm({ app, extVersion, onDiscard }: { app: App; extVersion: number; onDiscard(): void }) {
  const { saathi, db } = app;
  const [draft, setDraft] = useState<ProtectedItem>(() => saathi.p);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<HealthDiff[] | null>(null);

  useEffect(() => {
    // Sync externally approved fields (e.g. from Approvals) without discarding unsaved edits in other fields.
    const latest = saathi.p;
    setDraft((old) => ({
      ...old,
      elder: { ...old.elder, allowed: latest.elder.allowed, hasBpMachine: latest.elder.hasBpMachine },
    }));
  }, [extVersion, saathi]);

  const edit = (change: (d: ProtectedItem) => void) => {
    setSaved('');
    setPendingConfirm(null);
    setDraft((old) => { const next = structuredClone(old); change(next); return next; });
  };
  const problems = activationProblems(draft);

  const commitSave = (changes: HealthDiff[] = []) => {
    const next = { ...draft, activated: draft.activated && problems.length === 0 };
    db.set('protected_item', next, 'family');
    saathi.syncHealthMemory('family');
    if (changes.length) {
      saathi.rec.decision({
        heard: '(family)',
        route: 'habit',
        intent: 'FAMILY_HEALTH_EDIT',
        chosen: `Family confirmed and saved: ${changes.map((c) => `${c.label} (${c.oldValue} → ${c.newValue})`).join('; ')}`,
      });
    }
    for (const [id, value] of Object.entries(counts)) if (value !== '') saathi.setStock(id, Math.max(0, Math.round(Number(value))));
    saathi.sync();
    setPendingConfirm(null);
    setSaved(next.activated ? 'Saved.' : 'Saved, but Saathi is paused until the problems below are fixed.');
  };

  const requestSave = () => {
    const changes = diffHealthChanges(saathi.p, draft);
    if (changes.length > 0) {
      setPendingConfirm(changes);
      return;
    }
    commitSave();
  };

  const props = { app, draft, edit };
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); requestSave(); }}>
      <ElderFields {...props} />
      <MedicineFields {...props} counts={counts} setCounts={(c) => { setSaved(''); setCounts(c); }} />
      <PeopleFields {...props} />
      <SafetyPlanFields {...props} />
      <VoiceFields {...props} />
      <DeclarationFields {...props} />
      {problems.length > 0 && <p className="banner warn" role="alert">Please fix: {problems.join('; ')}.</p>}
      {pendingConfirm && (
        <div className="inline-confirm" role="region" aria-label="Confirm health changes">
          <strong>Please confirm these changes before saving:</strong>
          <ul>
            {pendingConfirm.map((c) => (
              <li key={c.field}>
                <strong>{c.label}:</strong> <span className="muted">{c.oldValue}</span> → <strong>{c.newValue}</strong>
              </li>
            ))}
          </ul>
          <div className="row">
            <button type="button" className="primary" onClick={() => commitSave(pendingConfirm)}>Confirm and save</button>
            <button type="button" onClick={() => setPendingConfirm(null)}>Cancel</button>
          </div>
        </div>
      )}
      <div className="row">
        <button className="primary" type="submit">Save</button>
        <button type="button" onClick={onDiscard}>Discard changes</button>
        <span role="status" className="muted">{saved}</span>
      </div>
    </form>
  );
}
