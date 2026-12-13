/** The pieces of the family's setup form, shared by registration and "Edit details". */
import { useRef, useState } from 'react';
import { readImage } from '../elder/image';
import { stockLeft } from '../logic/scheduler';
import type { Approval, ComfortEntry, Declaration, Elder, ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';
import { Check, Field, ListField, Text } from './fields';
import MedicineEditor, { newMedicine } from './MedicineEditor';
import PhotoReader from './PhotoReader';

export type Edit = (change: (d: ProtectedItem) => void) => void;
interface Props { app: App; draft: ProtectedItem; edit: Edit; showErrors?: boolean }

const savePhoto = async (app: App, file: File, kind: 'proof' | 'tablet' | 'prescription', maxSide: number, medicineId?: string) => {
  const id = `${kind}-${medicineId ?? ''}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const dataUrl = await readImage(file, maxSide);
  app.db.update('photo', (all) => [...all, { id, ts: app.saathi.now(), kind, medicineId, dataUrl }], 'family');
  return id;
};
const IMAGE_ERROR = 'Could not read that image. Please use a photo (JPG or PNG).';
const applyApprovedToDraft = (edit: Edit, a: Approval) => {
  if (!a.payload) return;
  const p = a.payload;
  edit((d) => {
    if (p.allowed !== undefined) d.elder.allowed = p.allowed;
    if (p.hasBpMachine !== undefined) d.elder.hasBpMachine = p.hasBpMachine;
  });
};

export function ElderFields({ app, draft, edit, showErrors }: Props) {
  const e = draft.elder;
  const proofs = app.db.get('photo').filter((x) => e.proofPhotoIds?.includes(x.id));
  const [photoError, setPhotoError] = useState('');
  return (
    <>
      <fieldset><legend>About them</legend>
        <div className="grid">
          <Text label="Full name" value={e.name} invalid={showErrors && !e.name.trim()} onChange={(v) => edit((d) => { d.elder.name = v; })} />
          <Text label="Age" type="number" value={e.age} onChange={(v) => edit((d) => { d.elder.age = Number(v); })} />
          <Field label="Saathi should call them">
            <input list="address-as" value={e.addressAs} aria-invalid={(showErrors && !e.addressAs.trim()) || undefined} onChange={(ev) => edit((d) => { d.elder.addressAs = ev.target.value; })} />
            <datalist id="address-as">{['Amma', 'Maa', 'Papa', 'Dadi', 'Dadaji', 'Nani', 'Nanaji', 'Aunty', 'Uncle'].map((x) => <option key={x} value={x} />)}</datalist>
          </Field>
          <Field label="Preferred language">
            <select value={e.language} onChange={(ev) => edit((d) => { d.elder.language = ev.target.value as Elder['language']; })}>
              <option value="hi-IN">Hindi / Hinglish</option>
              <option value="en-IN">English (India)</option>
              <option value="kn-IN">Kannada (ಕನ್ನಡ)</option>
            </select>
          </Field>
          <Field label="Speak to them as">
            <select value={e.gender ?? 'female'} onChange={(ev) => edit((d) => { d.elder.gender = ev.target.value as 'female'; })}>
              <option value="female">a woman (leti hain)</option><option value="male">a man (lete hain)</option>
            </select>
          </Field>
        </div>
        <Text label="Home address (read out only to emergency services)" value={e.address} invalid={showErrors && !e.address.trim()} onChange={(v) => edit((d) => { d.elder.address = v; })} />
      </fieldset>
      <fieldset><legend>Health</legend>
        <ListField label="Diagnosis / conditions (comma separated)" value={e.conditions} onChange={(v) => edit((d) => { d.elder.conditions = v; })} />
        <Field label="Medical proof: prescription, reports, discharge papers (optional, up to 3 photos)">
          <input type="file" accept="image/*" disabled={(e.proofPhotoIds?.length ?? 0) >= 3}
            onChange={(ev) => { const f = ev.target.files?.[0]; if (f) { setPhotoError(''); savePhoto(app, f, 'proof', 1000).then((id) => edit((d) => { d.elder.proofPhotoIds = [...(d.elder.proofPhotoIds ?? []), id]; })).catch(() => setPhotoError(IMAGE_ERROR)); } ev.target.value = ''; }} />
        </Field>
        {photoError && <p className="banner warn" role="alert">{photoError}</p>}
        {proofs.length > 0 && (
          <div className="proof-list">
            {proofs.map((x) => (
              <figure key={x.id} className="proof-card">
                <div className="proof">
                  <img src={x.dataUrl} alt="Medical document" />
                  <button type="button" onClick={() => edit((d) => { d.elder.proofPhotoIds = d.elder.proofPhotoIds?.filter((id) => id !== x.id); })}>Remove</button>
                </div>
                <PhotoReader app={app} kind="proof" photoId={x.id} dataUrl={x.dataUrl} draft={draft} onApproved={(a) => applyApprovedToDraft(edit, a)} />
              </figure>
            ))}
          </div>
        )}
        <ListField label="Allergies" value={e.allergies} onChange={(v) => edit((d) => { d.elder.allergies = v; })} />
        <div className="grid">
          <ListField label="Foods allowed" value={e.allowed ?? []} onChange={(v) => edit((d) => { d.elder.allowed = v; })} />
          <ListField label="Foods to avoid" value={e.avoid} onChange={(v) => edit((d) => { d.elder.avoid = v; })} />
        </div>
      </fieldset>
      <fieldset><legend>What they can do</legend>
        <Check label="Can take photos with the phone" checked={e.canTakePhotos} onChange={(v) => edit((d) => { d.elder.canTakePhotos = v; })} />
        <Check label="Has a glucometer (sugar machine)" checked={e.hasGlucometer} onChange={(v) => edit((d) => { d.elder.hasGlucometer = v; })} />
        <Check label="Has a BP machine" checked={!!e.hasBpMachine} onChange={(v) => edit((d) => { d.elder.hasBpMachine = v; })} />
      </fieldset>
    </>
  );
}

export function MedicineFields({ app, draft, edit, counts, setCounts, showErrors }: Props & { counts: Record<string, string>; setCounts(c: Record<string, string>): void }) {
  const photos = app.db.get('photo');
  const rx = photos.find((x) => x.id === draft.prescriptionPhotoId);
  const [photoError, setPhotoError] = useState('');
  return (
    <fieldset><legend>Medicines</legend>
      <Field label="Prescription photo (kept for reference; please fill the details below yourself)">
        <input type="file" accept="image/*" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) { setPhotoError(''); savePhoto(app, f, 'prescription', 1000).then((id) => edit((d) => { d.prescriptionPhotoId = id; })).catch(() => setPhotoError(IMAGE_ERROR)); } ev.target.value = ''; }} />
      </Field>
      {photoError && <p className="banner warn" role="alert">{photoError}</p>}
      {rx && (
        <div className="rx-block">
          <img className="rx" src={rx.dataUrl} alt="Uploaded prescription" />
          <PhotoReader app={app} kind="prescription" photoId={rx.id} dataUrl={rx.dataUrl} draft={draft} onApproved={(a) => applyApprovedToDraft(edit, a)} />
        </div>
      )}
      {!draft.medicines.length && <p className="muted">No medicines added yet. Add at least one medicine below.</p>}
      {draft.medicines.map((m, i) => {
        const tabPhoto = photos.find((x) => x.id === m.photoId);
        return (
          <MedicineEditor
            key={m.id}
            medicine={m}
            stockLeft={stockLeft(m, app.db.get('stock').find((x) => x.medicineId === m.id), app.db.get('dose'))}
            count={counts[m.id] ?? ''}
            photo={tabPhoto?.dataUrl}
            photoReader={tabPhoto ? <PhotoReader app={app} kind="tablet" photoId={tabPhoto.id} dataUrl={tabPhoto.dataUrl} draft={draft} onApproved={(a) => applyApprovedToDraft(edit, a)} /> : undefined}
            showErrors={showErrors}
            onPhoto={(f) => { setPhotoError(''); savePhoto(app, f, 'tablet', 320, m.id).then((id) => edit((d) => { d.medicines[i].photoId = id; })).catch(() => setPhotoError(IMAGE_ERROR)); }}
            onCount={(v) => setCounts({ ...counts, [m.id]: v })}
            onChange={(next) => edit((d) => { d.medicines[i] = next; })}
            onRemove={() => edit((d) => { d.medicines.splice(i, 1); })}
          />
        );
      })}
      <button type="button" className="primary" onClick={() => edit((d) => { d.medicines.push(newMedicine()); })}>+ Add a medicine</button>
    </fieldset>
  );
}

const RELATIONS = ['son', 'daughter', 'daughter-in-law', 'son-in-law', 'grandchild', 'neighbour', 'caregiver', 'friend', 'relative'];

export function PeopleFields({ draft, edit, showErrors }: Omit<Props, 'app'>) {
  const person = (k: 'family' | 'guardian', title: string, hint: string) => (
    <fieldset key={k}><legend>{title}</legend>
      <p className="muted">{hint}</p>
      <div className="grid">
        <Text label="Name" value={draft.contacts[k].name} invalid={k === 'family' && showErrors && !draft.contacts[k].name.trim()} onChange={(v) => edit((d) => { d.contacts[k].name = v; })} />
        <Field label="Relation">
          <input list="relations" value={draft.contacts[k].relation} onChange={(ev) => edit((d) => { d.contacts[k].relation = ev.target.value; })} />
        </Field>
        <Text label="Phone (with country code)" value={draft.contacts[k].phone} invalid={k === 'family' && showErrors && !draft.contacts[k].phone.trim()} onChange={(v) => edit((d) => { d.contacts[k].phone = v; })} />
      </div>
    </fieldset>
  );
  return (
    <>
      <datalist id="relations">{RELATIONS.map((r) => <option key={r} value={r} />)}</datalist>
      {person('family', 'Main trusted person (required)', 'Family member, neighbour or caregiver. Gets the daily update, refill alerts, missed or forgotten doses and emergencies, and answers whenever Saathi is not sure what to do.')}
      {person('guardian', 'Someone nearby (optional)', 'Called if the main person does not respond in 10 minutes, and in an emergency.')}
      <fieldset><legend>In an emergency</legend>
        <p className="muted">
          Saathi phones the main trusted person (and the nearby person, if set) straight away. It does not ask them to make the call.
          Then it stays with them and listens.
        </p>
        <Check
          label={`Phone ${draft.contacts.family.name || 'the family member'} and talk them through it: Saathi calls, tells them what happened with all the details, and answers their questions`}
          checked={draft.settings.callFamily !== false}
          onChange={(v) => edit((d) => { d.settings.callFamily = v; })}
        />
        <Check
          label="Also contact emergency services: Saathi phones the emergency helpline number set up for it (for example a hospital or ambulance desk), gives all the details and answers their questions."
          checked={!!draft.settings.callEmergencyServices}
          onChange={(v) => edit((d) => { d.settings.callEmergencyServices = v; })}
        />
        <p className="muted small">
          Saathi cannot dial 108 or 112 itself. If it cannot place a call (calling not set up, or the call fails), it sends their details to the family straight away instead. Saathi never asks them to make the call themselves, and keeps listening to them afterwards.
        </p>
        <Text label="Emergency number shown on the call cards" value={draft.contacts.emergency.phone} onChange={(v) => edit((d) => { d.contacts.emergency.phone = v; })} />
      </fieldset>
    </>
  );
}

const SUGGESTED_PLAN: ComfortEntry[] = [
  { symptom: 'dizzy', steps: ['Baith jaiye.', 'Sugar check kijiye.'], lowSugarStep: 'Ek glucose tablet lijiye.', lowSugarBelow: 70 },
  { symptom: 'acidity', steps: ['Gungune paani ki chuski lijiye.', 'Seedha baithiye.'] },
  { symptom: 'sleep', steps: ['Aankhen band karke dheere saans lijiye.'] },
];
const SUGGESTED_PLAN_KN: ComfortEntry[] = [
  { symptom: 'dizzy', steps: ['ಕುಳಿತುಕೊಳ್ಳಿ.', 'ಶುಗರ್ ಪರೀಕ್ಷಿಸಿ.'], lowSugarStep: 'ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.', lowSugarBelow: 70 },
  { symptom: 'acidity', steps: ['ಬೆಚ್ಚಗಿನ ನೀರು ಕುಡಿಯಿರಿ.', 'ನೆಟ್ಟಗೆ ಕುಳಿತುಕೊಳ್ಳಿ.'] },
  { symptom: 'sleep', steps: ['ಕಣ್ಣು ಮುಚ್ಚಿ ನಿಧಾನವಾಗಿ ಉಸಿರಾಡಿ.'] },
];

const nextUiId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function SafetyPlanFields({ draft, edit }: Omit<Props, 'app' | 'showErrors'>) {
  const comfortKeys = useRef<string[]>([]);
  while (comfortKeys.current.length < draft.comfortPlan.length) comfortKeys.current.push(nextUiId('comfort'));
  if (comfortKeys.current.length > draft.comfortPlan.length) comfortKeys.current.length = draft.comfortPlan.length;

  const comboKeys = useRef<string[]>([]);
  while (comboKeys.current.length < draft.combinations.length) comboKeys.current.push(nextUiId('combo'));
  if (comboKeys.current.length > draft.combinations.length) comboKeys.current.length = draft.combinations.length;

  return (
    <>
      <fieldset><legend>Comfort plan (the only things Saathi may ever suggest)</legend>
        <p className="muted">Please review these with their doctor. For anything not listed here, Saathi suggests nothing and tells you.</p>
        {!draft.comfortPlan.length && <p className="muted">No comfort entries yet. Start from a suggested plan or add your own.</p>}
        {draft.comfortPlan.map((c, i) => (
          <div className="sub" key={c.id ?? comfortKeys.current[i]}>
            <Field label="When they report">
              <select value={c.symptom} onChange={(ev) => edit((d) => { d.comfortPlan[i].symptom = ev.target.value; })}>
                {[['dizzy', 'Dizziness'], ['acidity', 'Acidity'], ['sleep', 'Trouble sleeping'], ['anxiety', 'Anxiety'], ['weakness', 'Weakness']].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <ListField lines label="Steps, one per line (in their language)" value={c.steps} onChange={(v) => edit((d) => { d.comfortPlan[i].steps = v; })} />
            {c.symptom === 'dizzy' && (
              <div className="grid">
                <Text label="If sugar is below" type="number" value={c.lowSugarBelow ?? 70} onChange={(v) => edit((d) => { d.comfortPlan[i].lowSugarBelow = Number(v); })} />
                <Text label="then say" value={c.lowSugarStep ?? ''} onChange={(v) => edit((d) => { d.comfortPlan[i].lowSugarStep = v || undefined; })} />
              </div>
            )}
            <div className="row">
              <button type="button" className="danger-link" onClick={() => { comfortKeys.current.splice(i, 1); edit((d) => { d.comfortPlan.splice(i, 1); }); }}>Remove</button>
            </div>
          </div>
        ))}
        <div className="row">
          {!draft.comfortPlan.length && (
            <button type="button" onClick={() => {
              comfortKeys.current = [];
              const plan = draft.elder.language === 'kn-IN' ? SUGGESTED_PLAN_KN : SUGGESTED_PLAN;
              edit((d) => { d.comfortPlan = plan.map((item) => ({ ...structuredClone(item), id: nextUiId('comfort') })); });
            }}>Start from a suggested plan</button>
          )}
          <button type="button" onClick={() => {
            const id = nextUiId('comfort');
            comfortKeys.current.push(id);
            edit((d) => { d.comfortPlan.push({ id, symptom: 'acidity', steps: [] }); });
          }}>+ Add a comfort entry</button>
        </div>
      </fieldset>
      <fieldset><legend>Medicines never to combine</legend>
        {!draft.combinations.length && <p className="muted">None listed yet. Add any medicine pairs that must not be taken close together.</p>}
        {draft.combinations.map((c, i) => (
          <div className="sub" key={c.id ?? comboKeys.current[i]}>
            <div className="grid">
              <Text label="Medicine" value={c.a} onChange={(v) => edit((d) => { d.combinations[i].a = v; })} />
              <Text label="With" value={c.b} onChange={(v) => edit((d) => { d.combinations[i].b = v; })} />
              <Text label="Why" value={c.note} onChange={(v) => edit((d) => { d.combinations[i].note = v; })} />
            </div>
            <div className="row">
              <button type="button" className="danger-link" onClick={() => { comboKeys.current.splice(i, 1); edit((d) => { d.combinations.splice(i, 1); }); }}>Remove</button>
            </div>
          </div>
        ))}
        <button type="button" onClick={() => {
          const id = nextUiId('combo');
          comboKeys.current.push(id);
          edit((d) => { d.combinations.push({ id, a: '', b: '', note: '' }); });
        }}>+ Add a pair</button>
      </fieldset>
    </>
  );
}

export function VoiceFields({ draft, edit }: Omit<Props, 'app' | 'showErrors'>) {
  const s = draft.settings;
  return (
    <fieldset><legend>Voice</legend>
      <Check label="Always listening while the app is open (for distress and the wake words)" checked={s.homeListening} onChange={(v) => edit((d) => { d.settings.homeListening = v; })} />
      <Check label="Busy room: Saathi keeps talking over other voices. To interrupt, say “Saathi” or “stop”." checked={s.noisyRoom !== false} onChange={(v) => edit((d) => { d.settings.noisyRoom = v; })} />
      <Check label="Reply in the language they speak (Hindi, English or Kannada)" checked={s.followLanguage !== false} onChange={(v) => edit((d) => { d.settings.followLanguage = v; })} />
      <Check label="Also detect the spoken language from the microphone (experimental, Sarvam only)" checked={s.detectSpokenLanguage === true} onChange={(v) => edit((d) => { d.settings.detectSpokenLanguage = v; })} />
      <div className="voice-choice" role="group" aria-label="Saathi's voice">
        <span className="voice-choice-label">Saathi's voice</span>
        <div className="voice-choice-options">
          {([['female', 'Woman'], ['male', 'Man']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={(s.voice ?? 'female') === value} onClick={() => edit((d) => { d.settings.voice = value; })}>{label}</button>
          ))}
        </div>
      </div>
      <p className="muted">The man's voice speaks English only for now. Hindi and Kannada lines use the woman's voice. Phone calls use the same choice.</p>
      <div className="grid">
        <Text label="Wake words (comma-separated)" value={s.wakeWord} onChange={(v) => edit((d) => { d.settings.wakeWord = v; })} />
        <Text label="Low-confidence threshold (0–1)" type="number" value={s.confidenceThreshold} onChange={(v) => edit((d) => { d.settings.confidenceThreshold = Math.min(1, Math.max(0, Number(v))); })} />
      </div>
    </fieldset>
  );
}

export function DeclarationFields({ draft, edit, showErrors }: Omit<Props, 'app'>) {
  const declaration: Declaration = draft.declaration ?? { accurate: draft.declarationAccepted, doctorReviewed: draft.declarationAccepted, terms: draft.declarationAccepted };
  const declare = (part: keyof Declaration, value: boolean) => edit((d) => {
    d.declaration = { ...declaration, [part]: value };
    d.declarationAccepted = Object.values(d.declaration).every(Boolean);
    if (!d.declarationAccepted) d.activated = false;
  });
  return (
    <fieldset className={showErrors && !draft.declarationAccepted ? 'invalid-group' : undefined}><legend>Declaration</legend>
      <Check label="The information above is accurate and matches the doctor’s prescription." checked={declaration.accurate} onChange={(v) => declare('accurate', v)} />
      <Check label="The comfort plan and the medicine safety answers have been reviewed with their doctor." checked={declaration.doctorReviewed} onChange={(v) => declare('doctorReviewed', v)} />
      <Check label="I accept the terms: Saathi is a reminder companion. It does not give medical advice, does not decide doses and does not replace a doctor or emergency care. When unsure, it asks me." checked={declaration.terms} onChange={(v) => declare('terms', v)} />
    </fieldset>
  );
}
