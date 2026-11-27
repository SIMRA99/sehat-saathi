import { useState } from 'react';
import { ANCHOR_LABEL } from '../logic/routine';
import { atTime, clockText, dateKey, hhmm } from '../logic/time';
import type { Anchor } from '../store/types';
import type { App } from '../useSaathi';

export default function DemoPanel({ app }: { app: App }) {
  const { saathi, db } = app;
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('slot:09:00');
  const [anchor, setAnchor] = useState<Anchor>('breakfast');
  const [routineTime, setRoutineTime] = useState('10:00');
  const [result, setResult] = useState('');
  const now = saathi.now();
  const meds = saathi.p.medicines;
  const slots = [...new Set(meds.flatMap((m) => m.schedule.map((s) => s.time)))].sort();

  const trigger = () => {
    const [kind, ...rest] = target.split(':');
    saathi.triggerDose(kind === 'slot' ? { slot: rest.join(':') } : { medicineId: rest.join(':') });
  };
  const reset = () => {
    if (!window.confirm('Reset all data to the sample data?')) return;
    app.loop.dispose();
    db.reset();
    window.location.reload();
  };

  return (
    <aside className={`demo ${open ? 'open' : ''}`}>
      <button className="demo-toggle primary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close demo panel' : `Demo panel · ${clockText(now)}`}
      </button>
      {open && (
        <div className="demo-body">
          <h3>Simulated clock: {clockText(now)}</h3>
          <div className="row">
            <input type="time" aria-label="Set the simulated time" value={hhmm(now)} onChange={(e) => e.target.value && saathi.setClock(atTime(dateKey(now), e.target.value))} />
            <button onClick={() => saathi.advance(15)}>+15 min</button>
            <button onClick={() => saathi.advance(60)}>+1 hour</button>
          </div>
          <h3>Dose call</h3>
          <div className="row">
            <select aria-label="Choose a medicine" value={target} onChange={(e) => setTarget(e.target.value)}>
              {slots.map((t) => (
                <option key={t} value={`slot:${t}`}>{t}: {meds.filter((m) => m.schedule.some((s) => s.time === t)).map((m) => m.name).join(' + ')}</option>
              ))}
              {meds.map((m) => <option key={m.id} value={`med:${m.id}`}>{m.name} only</option>)}
            </select>
            <button onClick={trigger} disabled={!!saathi.call}>Trigger dose now</button>
          </div>
          <h3>Log routine time (today)</h3>
          <div className="row">
            <select aria-label="Routine" value={anchor} onChange={(e) => setAnchor(e.target.value as Anchor)}>
              {Object.entries(ANCHOR_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input type="time" aria-label="Routine time" value={routineTime} onChange={(e) => setRoutineTime(e.target.value)} />
            <button onClick={() => routineTime && saathi.logRoutine(anchor, routineTime, `Demo: ${anchor} at ${routineTime}`)}>Log routine time</button>
          </div>
          <h3>Memory (learning day {saathi.learningDay})</h3>
          <button onClick={() => { const changes = saathi.runConsolidation(); setResult(changes.length ? `${changes.length} belief(s) changed.` : 'No beliefs changed.'); }}>Run nightly consolidation</button>
          <span role="status"> {result}</span>
          <h3>Safety rules</h3>
          <div className="row">
            <button onClick={() => saathi.suggest('Haldi wala doodh pijiye.')}>Try a non-plan remedy</button>
            <button onClick={() => saathi.suggest('Thodi mithai khaiye.')}>Try offering sweets</button>
          </div>
          <h3>Data</h3>
          <button onClick={reset}>Reset data</button>
        </div>
      )}
    </aside>
  );
}
