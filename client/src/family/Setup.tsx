import { useState } from 'react';
import { readImage } from '../elder/image';
import { ANCHOR_LABEL } from '../logic/routine';
import { stockLeft } from '../logic/scheduler';
import { activationProblems, blankTables } from '../store/seed';
import type { Anchor, ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';
import { Check, Field, ListField, Text } from './fields';
import MedicineEditor from './MedicineEditor';

export default function Setup({ app }: { app: App }) {
  const version = app.db.history('protected_item').at(-1)!;
  const [formKey, setFormKey] = useState(0);
  const p = app.saathi.p;
  return (
    <details className="card setup" open={!p.activated}>
      <summary><h2>Setup</h2> <span className={`status ${p.activated ? 'taken' : 'unsure'}`}>{p.activated ? 'Active' : 'Not activated'}</span></summary>
      <SetupForm key={`${formKey}-${version.version}-${version.ts}`} app={app} onDiscard={() => setFormKey(formKey + 1)} />
    </details>
  );
}

/** The only place that writes protected items. */
function SetupForm({ app, onDiscard }: { app: App; onDiscard(): void }) {
  const { saathi, db } = app;
  const [draft, setDraft] = useState<ProtectedItem>(() => saathi.p);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState('');
  const edit = (change: (d: ProtectedItem) => void) => {
    setSaved('');
    setDraft((old) => { const next = structuredClone(old); change(next); return next; });
  };
  const problems = activationProblems(draft);
  const photo = db.get('photo').find((x) => x.id === draft.prescriptionPhotoId);

  const save = (activate = false) => {
    const next = { ...draft, activated: (activate || draft.activated) && activationProblems(draft).length === 0 };
    db.set('protected_item', next, 'family');
    for (const [id, value] of Object.entries(counts)) if (value !== '') saathi.setStock(id, Math.max(0, Math.round(Number(value))));
    saathi.sync();
    setSaved(next.activated ? 'Saved. Saathi is active.' : 'Saved. Saathi is not active yet.');
  };
  const upload = async (file: File) => {
    const id = `rx-${Date.now()}`;
    const dataUrl = await readImage(file, 900);
    db.update('photo', (all) => [...all.filter((x) => x.kind !== 'prescription'), { id, ts: saathi.now(), kind: 'prescription', dataUrl }], 'family');
    edit((d) => { d.prescriptionPhotoId = id; });
  };
  const fresh = () => {
    if (!window.confirm('Clear everything and set up a new elder from scratch?')) return;
    saathi.end();
    db.replaceAll(blankTables());
  };

  const e = draft.elder;
  const s = draft.settings;
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); save(); }}>
      <fieldset><legend>Elder</legend>
        <div className="grid">
          <Text label="Name" value={e.name} onChange={(v) => edit((d) => { d.elder.name = v; })} />
          <Text label="Age" type="number" value={e.age} onChange={(v) => edit((d) => { d.elder.age = Number(v); })} />
          <Text label="Saathi calls them" value={e.addressAs} onChange={(v) => edit((d) => { d.elder.addressAs = v; })} />
          <Field label="Language"><select value={e.language} onChange={(ev) => edit((d) => { d.elder.language = ev.target.value as 'hi-IN'; })}><option value="hi-IN">Hindi / Hinglish</option><option value="en-IN">English (India)</option></select></Field>
        </div>
        <Text label="Address" value={e.address} onChange={(v) => edit((d) => { d.elder.address = v; })} />
        <ListField label="Conditions (comma separated)" value={e.conditions} onChange={(v) => edit((d) => { d.elder.conditions = v; })} />
        <ListField label="Allergies" value={e.allergies} onChange={(v) => edit((d) => { d.elder.allergies = v; })} />
        <ListField label="Foods to avoid" value={e.avoid} onChange={(v) => edit((d) => { d.elder.avoid = v; })} />
        <Check label="Has a glucometer" checked={e.hasGlucometer} onChange={(v) => edit((d) => { d.elder.hasGlucometer = v; })} />
        <Check label="Can take photos" checked={e.canTakePhotos} onChange={(v) => edit((d) => { d.elder.canTakePhotos = v; })} />
      </fieldset>

      <fieldset><legend>Medicines</legend>
        <Field label="Prescription photo (kept for reference; fill the details yourself)">
          <input type="file" accept="image/*" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) upload(f).catch(() => alert('Could not read that image.')); }} />
        </Field>
        {photo && <img className="rx" src={photo.dataUrl} alt="Uploaded prescription" />}
        {draft.medicines.map((m, i) => (
          <MedicineEditor
            key={m.id}
            medicine={m}
            stockLeft={stockLeft(m, db.get('stock').find((x) => x.medicineId === m.id), db.get('dose'))}
            count={counts[m.id] ?? ''}
            onCount={(v) => { setSaved(''); setCounts({ ...counts, [m.id]: v }); }}
            onChange={(next) => edit((d) => { d.medicines[i] = next; })}
            onRemove={() => edit((d) => { d.medicines.splice(i, 1); })}
          />
        ))}
        <button type="button" onClick={() => edit((d) => { d.medicines.push({ id: `med-${Date.now().toString(36)}`, name: '', purpose: 'other', description: '', unit: 'goli', quantity: 1, flexMin: 30, schedule: [{ time: '09:00', anchor: 'breakfast' as Anchor }] }); })}>+ Add medicine</button>
        <p className="muted">Times are linked to: {Object.values(ANCHOR_LABEL).join(', ')}.</p>
      </fieldset>

      <fieldset><legend>Never combine</legend>
        {draft.combinations.map((c, i) => (
          <div className="grid" key={i}>
            <Text label="Medicine" value={c.a} onChange={(v) => edit((d) => { d.combinations[i].a = v; })} />
            <Text label="With" value={c.b} onChange={(v) => edit((d) => { d.combinations[i].b = v; })} />
            <Text label="Why" value={c.note} onChange={(v) => edit((d) => { d.combinations[i].note = v; })} />
            <button type="button" onClick={() => edit((d) => { d.combinations.splice(i, 1); })}>Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => edit((d) => { d.combinations.push({ a: '', b: '', note: '' }); })}>+ Add pair</button>
      </fieldset>

      <fieldset><legend>Comfort plan (the only things Saathi may suggest)</legend>
        {draft.comfortPlan.map((c, i) => (
          <div className="sub" key={i}>
            <Field label="When they report">
              <select value={c.symptom} onChange={(ev) => edit((d) => { d.comfortPlan[i].symptom = ev.target.value; })}>
                {[['dizzy', 'Dizziness'], ['acidity', 'Acidity'], ['sleep', 'Trouble sleeping'], ['anxiety', 'Anxiety'], ['weakness', 'Weakness']].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <ListField lines label="Steps, one per line (in Hindi or Hinglish)" value={c.steps} onChange={(v) => edit((d) => { d.comfortPlan[i].steps = v; })} />
            {c.symptom === 'dizzy' && (
              <div className="grid">
                <Text label="If sugar is below" type="number" value={c.lowSugarBelow ?? 70} onChange={(v) => edit((d) => { d.comfortPlan[i].lowSugarBelow = Number(v); })} />
                <Text label="then say" value={c.lowSugarStep ?? ''} onChange={(v) => edit((d) => { d.comfortPlan[i].lowSugarStep = v || undefined; })} />
              </div>
            )}
            <button type="button" onClick={() => edit((d) => { d.comfortPlan.splice(i, 1); })}>Remove</button>
          </div>
        ))}
        <button type="button" onClick={() => edit((d) => { d.comfortPlan.push({ symptom: 'acidity', steps: [] }); })}>+ Add comfort entry</button>
      </fieldset>

      <fieldset><legend>Contacts</legend>
        {(['family', 'guardian', 'emergency'] as const).map((k) => (
          <div className="grid" key={k}>
            <Text label={`${k === 'family' ? 'Family' : k === 'guardian' ? 'Local guardian' : 'Emergency'} name`} value={draft.contacts[k].name} onChange={(v) => edit((d) => { d.contacts[k].name = v; })} />
            <Text label="Relation" value={draft.contacts[k].relation} onChange={(v) => edit((d) => { d.contacts[k].relation = v; })} />
            <Text label="Phone (with country code)" value={draft.contacts[k].phone} onChange={(v) => edit((d) => { d.contacts[k].phone = v; })} />
          </div>
        ))}
      </fieldset>

      <fieldset><legend>Voice</legend>
        <Check label="Home listening mode (listen for distress while the app is open)" checked={s.homeListening} onChange={(v) => edit((d) => { d.settings.homeListening = v; })} />
        <div className="grid">
          <Text label="Wake word" value={s.wakeWord} onChange={(v) => edit((d) => { d.settings.wakeWord = v; })} />
          <Text label="Low-confidence threshold (0–1)" type="number" value={s.confidenceThreshold} onChange={(v) => edit((d) => { d.settings.confidenceThreshold = Math.min(1, Math.max(0, Number(v))); })} />
        </div>
      </fieldset>

      <Check
        label="I confirm these details match the doctor’s prescription, and I understand Saathi does not give medical advice or replace emergency care."
        checked={draft.declarationAccepted}
        onChange={(v) => edit((d) => { d.declarationAccepted = v; if (!v) d.activated = false; })}
      />
      {!draft.activated && problems.length > 0 && <p className="banner warn">To activate: {problems.join('; ')}.</p>}
      <div className="row">
        <button className="primary" type="submit">Save</button>
        {!draft.activated && <button type="button" className="primary" disabled={problems.length > 0} onClick={() => save(true)}>Activate</button>}
        <button type="button" onClick={onDiscard}>Discard changes</button>
        <button type="button" onClick={fresh}>Start fresh setup</button>
        <span role="status">{saved}</span>
      </div>
    </form>
  );
}
