import { ANCHOR_LABEL } from '../logic/routine';
import type { Anchor, Medicine } from '../store/types';
import { Field, Text } from './fields';

interface Props {
  medicine: Medicine; stockLeft: number; count: string;
  onCount(v: string): void; onChange(m: Medicine): void; onRemove(): void;
}

export default function MedicineEditor({ medicine: m, stockLeft, count, onCount, onChange, onRemove }: Props) {
  const set = (patch: Partial<Medicine>) => onChange({ ...m, ...patch });
  const slot = (i: number, patch: Partial<Medicine['schedule'][number]>) => set({ schedule: m.schedule.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  return (
    <div className="sub">
      <div className="grid">
        <Text label="Name" value={m.name} onChange={(name) => set({ name })} />
        <Field label="For">
          <select value={m.purpose} onChange={(e) => set({ purpose: e.target.value })}>
            <option value="bp">Blood pressure</option><option value="sugar">Sugar</option><option value="heart">Heart</option><option value="other">Other</option>
          </select>
        </Field>
        <Text label="How it looks, in their words" value={m.description} onChange={(description) => set({ description })} />
        <Field label="Type"><select value={m.unit} onChange={(e) => set({ unit: e.target.value as Medicine['unit'] })}><option value="goli">Tablet</option><option value="capsule">Capsule</option></select></Field>
        <Text label="How many each time" type="number" value={m.quantity} onChange={(v) => set({ quantity: Math.max(1, Number(v)) })} />
        <Text label="Flex window (± minutes)" type="number" value={m.flexMin} onChange={(v) => set({ flexMin: Math.max(0, Number(v)) })} />
        <Field label={`Count in stock now (shows ${stockLeft})`}><input type="number" min="0" value={count} placeholder="new count" onChange={(e) => onCount(e.target.value)} /></Field>
      </div>
      {m.schedule.map((s, i) => (
        <div className="row" key={i}>
          <input type="time" aria-label={`${m.name} time`} value={s.time} onChange={(e) => e.target.value && slot(i, { time: e.target.value })} />
          <span>after / around</span>
          <select aria-label={`${m.name} routine`} value={s.anchor} onChange={(e) => slot(i, { anchor: e.target.value as Anchor })}>
            {Object.entries(ANCHOR_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button type="button" onClick={() => set({ schedule: m.schedule.filter((_, k) => k !== i) })}>Remove time</button>
        </div>
      ))}
      <div className="row">
        <button type="button" onClick={() => set({ schedule: [...m.schedule, { time: '21:00', anchor: 'dinner' }] })}>+ Add time</button>
        <button type="button" onClick={onRemove}>Remove medicine</button>
      </div>
    </div>
  );
}
