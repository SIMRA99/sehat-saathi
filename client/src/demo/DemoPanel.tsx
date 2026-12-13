import { useState } from 'react';
import { SlidersIcon } from '../icons';
import { ANCHOR_LABEL } from '../logic/routine';
import { atTime, clockText, dateKey, hhmm } from '../logic/time';
import type { Anchor } from '../store/types';
import type { App } from '../useSaathi';

/** Typed lines for the judge script; they go through the same path as speech. */
const say = (app: App, text: string) => app.saathi.hear({ text, confidence: 1, alternatives: [text], source: 'typed' });

export default function DemoPanel({ app, open, onOpenChange }: { app: App; open: boolean; onOpenChange(open: boolean): void }) {
  const { saathi, db } = app;
  const setOpen = onOpenChange;
  const now = saathi.now();
  const meds = saathi.p.medicines;
  const slots = [...new Set(meds.flatMap((m) => m.schedule.map((s) => s.time)))].sort();
  // Start on the next slot at or after the demo clock, otherwise on the first one.
  const [target, setTarget] = useState(() => {
    const next = slots.find((t) => t >= hhmm(now)) ?? slots[0];
    return next ? `slot:${next}` : 'slot:09:00';
  });
  const [anchor, setAnchor] = useState<Anchor>('lunch');
  const [routineTime, setRoutineTime] = useState('13:00');
  const [result, setResult] = useState('');
  const hasTarget = slots.some((t) => `slot:${t}` === target) || meds.some((m) => `med:${m.id}` === target);
  // A choice left over from other data (the sample data was just loaded, or the profile changed) falls back to
  // the next slot at or after the clock, never to an earlier one that may already be taken.
  const nextSlot = slots.find((t) => t >= hhmm(now)) ?? slots[0];
  const activeTarget = hasTarget ? target : nextSlot ? `slot:${nextSlot}` : meds[0] ? `med:${meds[0].id}` : '';

  const trigger = () => {
    if (!activeTarget) return;
    const [kind, ...rest] = activeTarget.split(':');
    saathi.triggerDose(kind === 'slot' ? { slot: rest.join(':') } : { medicineId: rest.join(':') });
  };
  // Scene 1 does not depend on the list below: it rings the next dose still open at or after the clock.
  const triggerNext = () => {
    const open = db.get('dose').filter((d) => d.date === dateKey(now) && d.status === 'pending' && d.slot >= hhmm(now)).sort((a, b) => a.scheduled - b.scheduled)[0];
    if (open) saathi.triggerDose({ slot: open.slot });
    else if (nextSlot) saathi.triggerDose({ slot: nextSlot });
    else trigger();
  };
  const male = saathi.p.elder.gender === 'male';
  const scenes: Array<{ title: string; hint: string; run(): void; disabled?: boolean }> = [
    { title: 'Dose call', hint: 'Saathi rings for the next medicine. Tap Answer, then say or type “haan, le li”.', run: triggerNext, disabled: !!saathi.call || !activeTarget },
    { title: 'Dizziness', hint: '“Chakkar aa raha hai” starts the comfort steps the family approved.', run: () => say(app, 'Chakkar aa raha hai') },
    { title: 'Emergency', hint: '“Seene mein dard” raises the alarm with fixed lines, no AI, and rings the family when calling is set up.', run: () => say(app, 'Seene mein dard ho raha hai') },
    { title: 'Routine shift', hint: 'Lunch an hour late today: reminders follow the routine, or ask the family.', run: () => { const t = hhmm(now + 60 * 60_000); saathi.logRoutine('lunch', t, `Demo: aaj khana ${t} baje`); setResult(`Lunch logged at ${t}.`); } },
    { title: 'Family decision', hint: 'A food question Saathi won’t answer itself: it goes to the family dashboard.', run: () => say(app, male ? 'Kya main aam kha sakta hoon?' : 'Kya main aam kha sakti hoon?') },
  ];
  const reset = () => {
    if (!window.confirm('Clear all data and go back to the welcome page?')) return;
    app.loop.dispose();
    // Stop saving first, so the empty records are never sent over the family's online copy.
    app.cloud.dispose();
    void app.cloud.turnOff(false);
    db.reset();
    window.location.hash = '';
    window.location.reload();
  };

  return (
    <aside className={`demo ${open ? 'open' : ''}`} aria-label="Demo controls">
      <button className="demo-toggle primary" aria-expanded={open} aria-label={open ? 'Close demo panel' : 'Open demo panel'} onClick={() => setOpen(!open)}>
        <SlidersIcon /> <span className="demo-toggle-text">{open ? 'Close demo panel' : `Demo panel · ${clockText(now)}`}</span>
      </button>
      {open && (
        <div className="demo-body">
          <h3>Judge script</h3>
          <ol className="scenes">
            {scenes.map((s, i) => (
              <li key={s.title}>
                <button onClick={s.run} disabled={s.disabled}><span className="scene-n" aria-hidden="true">{i + 1}</span>{s.title}</button>
                <span className="muted">{s.hint}</span>
              </li>
            ))}
          </ol>
          <h3>Simulated clock: {clockText(now)}</h3>
          <div className="row">
            <input type="time" aria-label="Set the simulated time" value={hhmm(now)} onChange={(e) => e.target.value && saathi.setClock(atTime(dateKey(now), e.target.value))} />
            <button onClick={() => saathi.advance(5)}>+5 min</button>
            <button onClick={() => saathi.advance(15)}>+15 min</button>
            <button onClick={() => saathi.advance(60)}>+1 hour</button>
          </div>
          <h3>Dose call</h3>
          <div className="row">
            <select aria-label="Choose a medicine" value={activeTarget} onChange={(e) => setTarget(e.target.value)} disabled={!activeTarget}>
              {!activeTarget && <option value="">No medicines added</option>}
              {slots.map((t) => (
                <option key={t} value={`slot:${t}`}>{t}: {meds.filter((m) => m.schedule.some((s) => s.time === t)).map((m) => m.name).join(' + ')}</option>
              ))}
              {meds.map((m) => <option key={m.id} value={`med:${m.id}`}>{m.name} only</option>)}
            </select>
            <button onClick={trigger} disabled={!!saathi.call || !activeTarget}>Trigger dose now</button>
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
          <div className="row">
            <button onClick={() => { const changes = saathi.runConsolidation(); setResult(changes.length ? `${changes.length} belief(s) changed.` : 'No beliefs changed.'); }}>Run nightly consolidation</button>
            <span role="status" className="muted">{result}</span>
          </div>
          <h3>Pull the plug</h3>
          <label className="row">
            <input type="checkbox" checked={app.aiOff} onChange={(e) => app.unplugAi(e.target.checked)} />
            <span>Unplug the AI (as if the AI service were down)</span>
          </label>
          <p className="muted">{app.aiOff
            ? 'AI is off. Dose calls, distress, emergencies and family questions still work on rules and fixed lines.'
            : 'Turn this on mid-demo: Saathi should keep working without the AI.'}</p>
          <h3>Safety rules</h3>
          <div className="row">
            <button onClick={() => saathi.suggest('Haldi wala doodh pijiye.')}>Try a non-plan remedy</button>
            <button onClick={() => saathi.suggest('Thodi mithai khaiye.')}>Try offering sweets</button>
          </div>
          <h3>Data</h3>
          <div className="row">
            <button onClick={() => { if (window.confirm('Reload the sample data (Amma, 72: three medicines a day and a multivitamin every other day)?')) { app.loadDemo(); setTarget(''); } }}>Reload sample data</button>
            <button onClick={reset}>Reset data</button>
          </div>
        </div>
      )}
    </aside>
  );
}
