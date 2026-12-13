import { useRef, type ReactNode } from 'react';
import { CameraIcon } from '../icons';
import { ANCHOR_LABEL } from '../logic/routine';
import { dateKey } from '../logic/time';
import type { Anchor, ExtraDoseRisk, Medicine, Slot } from '../store/types';
import { Field, Text } from './fields';

interface Props {
  medicine: Medicine; stockLeft: number; count: string;
  /** data URL of the tablet photo, if one was added */
  photo?: string;
  photoReader?: ReactNode;
  showErrors?: boolean;
  onCount(v: string): void; onChange(m: Medicine): void; onRemove(): void; onPhoto(file: File): void;
}

export const newMedicine = (): Medicine => ({
  id: `med-${Date.now().toString(36)}`, name: '', purpose: 'other', description: '', unit: 'goli', quantity: 1, flexMin: 30,
  schedule: [{ time: '09:00', anchor: 'breakfast' as Anchor }], storage: '', extraDoseRisk: 'unknown',
});

export default function MedicineEditor({ medicine: m, stockLeft, count, photo, photoReader, showErrors, onCount, onChange, onRemove, onPhoto }: Props) {
  const set = (patch: Partial<Medicine>) => onChange({ ...m, ...patch });
  const slot = (i: number, patch: Partial<Medicine['schedule'][number]>) => set({ schedule: m.schedule.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const slotKeys = useRef<string[]>([]);
  // "After food" is the default, so it stores nothing.
  const food = (i: number, v: NonNullable<Slot['food']>) => set({ schedule: m.schedule.map((s, k) => {
    if (k !== i) return s;
    const next: Slot = { time: s.time, anchor: s.anchor };
    return v === 'after' ? next : { ...next, food: v };
  }) });
  const often = (v: string) => {
    if (Number(v) === (m.everyDays ?? 1)) return;
    if (v === '2') return set({ everyDays: 2, startDate: dateKey(Date.now()) });
    const next: Medicine = { ...m };
    delete next.everyDays;
    delete next.startDate;
    onChange(next);
  };
  while (slotKeys.current.length < m.schedule.length) slotKeys.current.push(`slot-${Math.random().toString(36).slice(2, 8)}`);
  if (slotKeys.current.length > m.schedule.length) slotKeys.current.length = m.schedule.length;
  return (
    <div className="sub med">
      <div className="med-head">
        <label className="med-photo" title="Add a photo of the tablet or strip">
          {photo ? <><img src={photo} alt={`${m.name || 'Medicine'} photo`} /><span className="sr-only">Change tablet or strip photo</span></> : <span><CameraIcon className="icon-lg" /><br />Photo</span>}
          <input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPhoto(f); e.target.value = ''; }} />
        </label>
        <div className="grid">
          <Text label="Medicine name (as on the strip)" value={m.name} invalid={showErrors && !m.name.trim()} onChange={(name) => set({ name })} />
          <Field label="What is it for?">
            <select value={m.purpose} onChange={(e) => set({ purpose: e.target.value })}>
              <option value="bp">Blood pressure</option><option value="sugar">Sugar / diabetes</option><option value="heart">Heart</option><option value="thyroid">Thyroid</option><option value="vitamin">Vitamin</option><option value="other">Other</option>
            </select>
          </Field>
          <Text label="How it looks, in their words" value={m.description} invalid={showErrors && !m.description.trim()} onChange={(description) => set({ description })} />
          <Field label="Type"><select value={m.unit} onChange={(e) => set({ unit: e.target.value as Medicine['unit'] })}><option value="goli">Tablet</option><option value="capsule">Capsule</option></select></Field>
        </div>
      </div>
      {photoReader}
      <div className="grid">
        <Text label="How many each time" type="number" value={m.quantity} onChange={(v) => set({ quantity: Math.max(1, Number(v)) })} />
        <Text label="Where is it usually kept?" value={m.storage ?? ''} onChange={(storage) => set({ storage })} />
        <Field label={`Count in stock now${stockLeft ? ` (Saathi thinks ${stockLeft})` : ''}`}><input type="number" min="0" value={count} placeholder="e.g. 30" onChange={(e) => onCount(e.target.value)} /></Field>
      </div>
      <h4>When is it taken?</h4>
      <div className="grid">
        <Field label="How often">
          <select value={(m.everyDays ?? 1) >= 2 ? String(m.everyDays) : '1'} onChange={(e) => often(e.target.value)}>
            <option value="1">Every day</option><option value="2">Every other day</option>
            {(m.everyDays ?? 1) > 2 && <option value={String(m.everyDays)}>Every {m.everyDays} days</option>}
          </select>
        </Field>
      </div>
      {m.schedule.map((s, i) => (
        <div className="row med-slot" key={slotKeys.current[i]}>
          <input type="time" aria-label={`${m.name.trim() || 'Medicine'} time ${i + 1}`} value={s.time} onChange={(e) => e.target.value && slot(i, { time: e.target.value })} />
          <span>after / around</span>
          <select aria-label={`${m.name.trim() || 'Medicine'} routine ${i + 1}`} value={s.anchor} onChange={(e) => slot(i, { anchor: e.target.value as Anchor })}>
            {Object.entries(ANCHOR_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {m.schedule.length > 1 && <button type="button" onClick={() => { slotKeys.current.splice(i, 1); set({ schedule: m.schedule.filter((_, k) => k !== i) }); }}>Remove time</button>}
          <select aria-label={`${m.name.trim() || 'Medicine'} with food ${i + 1}`} value={s.food ?? 'after'} onChange={(e) => food(i, e.target.value as NonNullable<Slot['food']>)}>
            <option value="after">After food</option><option value="before">Before food</option><option value="empty">Empty stomach</option>
          </select>
        </div>
      ))}
      <h4>Safety, as told by the doctor</h4>
      <div className="grid">
        <Text label="How late may it still be taken? (± minutes)" type="number" value={m.flexMin} onChange={(v) => set({ flexMin: Math.max(0, Number(v)) })} />
        <Field label="Is an extra or doubled dose risky?">
          <select value={m.extraDoseRisk ?? 'unknown'} onChange={(e) => set({ extraDoseRisk: e.target.value as ExtraDoseRisk })}>
            <option value="unknown">Not sure (treated as risky)</option><option value="high">Yes, risky</option><option value="low">Low risk</option>
          </select>
        </Field>
      </div>
      <p className="muted">Past this window, or whenever they are unsure about a risky medicine, Saathi gives no instruction and asks you.</p>
      <div className="row">
        <button type="button" onClick={() => set({ schedule: [...m.schedule, { time: '21:00', anchor: 'dinner' }] })}>+ Add a time</button>
        <button type="button" className="danger-link" onClick={onRemove}>Remove medicine</button>
      </div>
    </div>
  );
}
