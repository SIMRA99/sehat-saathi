import { useState } from 'react';
import { LEARNING_DAYS } from '../logic/consolidation';
import { ANCHOR_LABEL } from '../logic/routine';
import type { App } from '../useSaathi';
import type { Belief } from '../store/types';
import { Section } from './shared';

export default function Learned({ app }: { app: App }) {
  const { saathi, db } = app;
  const beliefs = db.get('belief');
  const meds = saathi.p.medicines;
  const anchors = [...new Set(meds.flatMap((m) => m.schedule.map((s) => s.anchor)))];
  const rows = [
    ...anchors.map((a) => ({ key: `routine.${a}`, label: `${ANCHOR_LABEL[a]} time`, type: 'time', fallback: 'Not learned yet' })),
    ...meds.map((m) => ({ key: `name.${m.id}`, label: `What they call the ${m.name} medicine`, type: 'text', fallback: `Using: ${m.description}` })),
  ];
  const day = saathi.learningDay;
  const reminders = db.get('reminder').filter((r) => r.time !== r.slot);

  return (
    <Section title="What Saathi has learned">
      <p className="muted">{day <= LEARNING_DAYS ? `Learning phase, day ${day} of ${LEARNING_DAYS}: Saathi asks one short question after a dose call.` : 'Routines change only when 3 of the last 5 days agree.'} Your edits count as corrections.</p>
      <ul className="list">
        {rows.map((r) => {
          const belief = beliefs.find((b) => b.key === r.key);
          return <Row key={`${r.key}:${belief?.value ?? ''}`} label={r.label} type={r.type} fallback={r.fallback} belief={belief} onSave={(v) => saathi.correctBelief(r.key, v)} />;
        })}
      </ul>
      {reminders.length > 0 && (
        <>
          <h3>Moved reminders</h3>
          <ul>{reminders.map((r) => <li key={`${r.medicineId}${r.slot}${r.date ?? ''}`}>{saathi.medName(r.medicineId)}: {r.slot} → {r.time} ({r.date ?? 'every day'})</li>)}</ul>
        </>
      )}
    </Section>
  );
}

function Row({ label, type, fallback, belief, onSave }: { label: string; type: string; fallback: string; belief?: Belief; onSave(v: string): void }) {
  const [value, setValue] = useState(belief?.value ?? '');
  return (
    <li>
      <div>
        <strong>{label}</strong>
        <div className="muted">{belief ? `Confidence ${Math.round(belief.confidence * 100)}% · ${belief.evidence_episode_ids.length} piece(s) of evidence` : fallback}</div>
      </div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSave(value.trim()); }}>
        <input type={type} aria-label={label} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" disabled={!value.trim() || value === belief?.value}>Save</button>
      </form>
    </li>
  );
}
