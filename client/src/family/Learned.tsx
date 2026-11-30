import { useState } from 'react';
import { LEARNING_DAYS } from '../logic/consolidation';
import { healthMemoryItems } from '../logic/healthMemory';
import { ANCHOR_LABEL } from '../logic/routine';
import { dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import type { Anchor, Belief } from '../store/types';
import { Section, time12, useToast } from './shared';

const SOURCE_LABEL: Record<string, string> = {
  registration: 'Registration',
  family: 'Family',
  elder: 'Elder',
  ai: 'AI photo reading',
};

export default function Learned({ app }: { app: App }) {
  const { saathi, db } = app;
  const beliefs = db.get('belief');
  const beliefHistory = db.history('belief');
  const protectedVer = db.history('protected_item').at(-1);
  const photos = db.get('photo');
  const meds = saathi.p.medicines;
  const anchors = [...new Set<Anchor>([...meds.flatMap((m) => m.schedule.map((s) => s.anchor)), 'wake', 'prayer', 'sleep'])];
  const rows = [
    ...anchors.map((a) => ({ key: `routine.${a}`, label: `${ANCHOR_LABEL[a]} time`, type: 'time', fallback: 'Not learned yet' })),
    ...meds.map((m) => ({ key: `name.${m.id}`, label: `What they call the ${m.name} medicine`, type: 'text', fallback: `Using: ${m.description}` })),
  ];
  const healthItems = healthMemoryItems(saathi.p);
  const day = saathi.learningDay;
  const [toast, showToast] = useToast();
  const reminders = db.get('reminder').filter((r) => r.time !== r.slot);

  return (
    <Section title="What Saathi has learned" id="learned" fold>
      <p className="muted">{day <= LEARNING_DAYS ? `Learning phase, day ${day} of ${LEARNING_DAYS}: Saathi asks one short question after a dose call.` : 'Routines change only when 3 of the last 5 days agree. Saathi re-checks each item with them after 1, 3, 7, 14 and then every 30 days.'} Your edits count as corrections.</p>
      <ul className="list">
        {rows.map((r) => {
          const belief = beliefs.find((b) => b.key === r.key);
          return <Row key={`${r.key}:${belief?.value ?? ''}`} label={r.label} type={r.type} fallback={r.fallback} belief={belief} onSave={(v) => { saathi.correctBelief(r.key, v); showToast(`Saved: ${r.label}`); }} />;
        })}
      </ul>
      <h3>Health details in memory</h3>
      <ul className="list">
        {healthItems.map((item) => {
          const belief = beliefs.find((b) => b.key === item.key);
          const source = belief?.source ? (SOURCE_LABEL[belief.source] ?? belief.source) : 'Family';
          const date = belief?.date ?? (protectedVer ? dateKey(protectedVer.ts) : '–');
          const prevBelief = beliefHistory.length > 1
            ? beliefHistory.slice(0, -1).reverse().map((v) => v.data.find((b) => b.key === item.key)).find((b) => b && b.value !== (belief?.value ?? item.value))
            : undefined;
          const thumbs = item.photoIds.map((id) => photos.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
          return (
            <li key={item.key}>
              <div>
                <strong>{item.label}:</strong> {item.displayValue}
                <div className="muted">
                  Source: {source} · Date: {date}
                  {prevBelief ? ` · Previously: ${prevBelief.value || 'none'}` : ''}
                </div>
              </div>
              {thumbs.length > 0 && (
                <div className="row">
                  {thumbs.map((p) => <img key={p.id} className="photo-thumb-sm" src={p.dataUrl} alt={item.label} />)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {reminders.length > 0 && (
        <>
          <h3>Moved reminders</h3>
          <ul className="moved-list">{reminders.map((r) => <li key={`${r.medicineId}${r.slot}${r.date ?? ''}`}>{saathi.medName(r.medicineId)}: {time12(r.slot)} → {time12(r.time)} ({r.date ?? 'every day'})</li>)}</ul>
        </>
      )}
      {toast}
    </Section>
  );
}

function Row({ label, type, fallback, belief, onSave }: { label: string; type: string; fallback: string; belief?: Belief; onSave(v: string): void }) {
  const [value, setValue] = useState(belief?.value ?? '');
  return (
    <li>
      <div>
        <strong>{label}</strong>
        <div className="muted">
          {belief
            ? `Confidence ${Math.round(belief.confidence * 100)}% · ${belief.evidence_episode_ids.length} piece(s) of evidence${belief.source ? ` · Source: ${SOURCE_LABEL[belief.source] ?? belief.source}` : ''}${belief.date ? ` · Date: ${belief.date}` : ''}`
            : fallback}
        </div>
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSave(value.trim()); }}>
        <input type={type} aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" disabled={!value.trim() || value === belief?.value}>Save</button>
      </form>
    </li>
  );
}
