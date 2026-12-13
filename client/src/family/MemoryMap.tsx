import { currentRecords } from '../logic/photoMemory';
import { ANCHOR_LABEL } from '../logic/routine';
import { addDays, dateKey, MINUTE } from '../logic/time';
import type { Anchor, Belief, Dose, ImageRecord, Medicine, MemorySource } from '../store/types';
import type { App } from '../useSaathi';
import { pronouns, time12 } from './shared';
import StoredPhoto from './StoredPhoto';

/**
 * Everything Saathi holds about the person, shown with what backs each fact: the family's
 * registration, a confirmed photo, her own words in conversation, or the dose history.
 */

const SOURCE: Record<MemorySource | 'history' | 'photo', { label: string; tone: string }> = {
  registration: { label: 'Registration', tone: 'reg' },
  family: { label: 'Family', tone: 'fam' },
  elder: { label: 'Her own words', tone: 'elder' },
  ai: { label: 'AI photo reading', tone: 'ai' },
  history: { label: 'Dose history', tone: 'hist' },
  photo: { label: 'Photo', tone: 'photo' },
};
function Source({ of, note }: { of: keyof typeof SOURCE; note?: string }) {
  const s = SOURCE[of];
  return <span className={`mem-src ${s.tone}`} title={note}>{s.label}{note ? ` · ${note}` : ''}</span>;
}

const PURPOSE: Record<string, string> = { bp: 'Blood pressure', sugar: 'Diabetes', heart: 'Heart' };
const MED_COLOURS = ['#0f766e', '#c2410c', '#7c3aed', '#be185d', '#15803d'];
const LANGUAGE: Record<string, string> = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'kn-IN': 'Kannada' };

/** Words families use for how a tablet looks, so a photo's reading can be checked against the description. */
const LOOKS: Array<[RegExp, string]> = [
  [/safed|white|सफ़ेद|सफेद/i, 'white'], [/gulabi|pink|गुलाबी/i, 'pink'], [/peel[ai]|yellow|पीली/i, 'yellow'],
  [/laal|red|लाल/i, 'red'], [/neel[ai]|blue|नीली/i, 'blue'], [/gol\b|round|गोल/i, 'round'], [/lamb[ai]|long|oblong|लंबी/i, 'long'],
  [/capsule|कैप्सूल/i, 'capsule'],
];
const looksWords = (text: string) => LOOKS.filter(([r]) => r.test(text)).map(([, w]) => w);

/** Photo notes about this medicine: the name read off the pack shares a word with the medicine's name. */
export function photosFor(med: Medicine, images: ImageRecord[]): ImageRecord[] {
  const words = med.name.toLowerCase().split(/[^a-zऀ-ॿ]+/).filter((w) => w.length >= 4);
  if (!words.length) return [];
  return images
    .filter((r) => r.status !== 'rejected' && r.readable)
    .filter((r) => { const hay = `${r.fields.name ?? ''} ${r.subjectKey}`.toLowerCase(); return words.some((w) => hay.includes(w)); })
    .sort((a, b) => b.capturedAt - a.capturedAt);
}

export function doseStats(doses: Dose[], medicineId: string, today: string, days = 30) {
  const from = addDays(today, -days);
  const mine = doses.filter((d) => d.medicineId === medicineId && d.date >= from && d.date < today);
  const taken = mine.filter((d) => d.status === 'taken');
  const delays = taken.filter((d) => d.confirmedAt).map((d) => Math.round((d.confirmedAt! - d.scheduled) / MINUTE)).sort((a, b) => a - b);
  return {
    total: mine.length,
    taken: taken.length,
    missed: mine.filter((d) => d.status === 'missed').length,
    unsure: mine.filter((d) => d.status === 'unsure' || d.status === 'unclear').length,
    typicalDelay: delays.length ? delays[Math.floor(delays.length / 2)] : null,
  };
}

function Chips({ items, tone, empty }: { items: string[]; tone?: string; empty: string }) {
  if (!items.length) return <span className="muted">{empty}</span>;
  return <span className="mem-chips">{items.map((x) => <span key={x} className={`mem-chip ${tone ?? ''}`}>{x}</span>)}</span>;
}

function Confidence({ value }: { value: number }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <span className="mem-conf" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`Confidence ${pct}%`}>
      <span style={{ width: `${pct}%` }} />
      <em>{pct}%</em>
    </span>
  );
}

/** One day from 5 am to 11 pm: her routine (as learned) and each medicine time. */
function DayStrip({ meds, beliefs }: { meds: Medicine[]; beliefs: Belief[] }) {
  const START = 5 * 60;
  const END = 23 * 60;
  const pos = (t: string) => { const [h, m] = t.split(':').map(Number); return Math.max(0, Math.min(100, ((h * 60 + m - START) / (END - START)) * 100)); };
  const routine = beliefs.filter((b) => b.key.startsWith('routine.') && /^\d{2}:\d{2}$/.test(b.value)).sort((a, b) => a.value.localeCompare(b.value));
  const hours = [6, 9, 12, 15, 18, 21];
  return (
    <div className="mem-day" aria-label="Her day: routine and medicine times">
      <div className="mem-day-track">
        {hours.map((h) => <span key={h} className="mem-day-hour" style={{ left: `${pos(`${String(h).padStart(2, '0')}:00`)}%` }}>{time12(`${h}:00`).replace(':00', '')}</span>)}
        {routine.map((b) => (
          <span key={b.key} className="mem-day-routine" style={{ left: `${pos(b.value)}%` }} title={`${ANCHOR_LABEL[b.key.slice(8) as Anchor] ?? b.key.slice(8)} ${time12(b.value)}`}>
            <span>{ANCHOR_LABEL[b.key.slice(8) as Anchor] ?? b.key.slice(8)}</span>
          </span>
        ))}
        {meds.flatMap((m, i) => m.schedule.map((s) => (
          <span key={`${m.id}${s.time}`} className="mem-day-dose" style={{ left: `${pos(s.time)}%`, background: MED_COLOURS[i % MED_COLOURS.length] }} title={`${m.name} at ${time12(s.time)}`}>
            <span style={{ transform: `translateX(${pos(s.time) > 75 ? -88 : pos(s.time) < 20 ? -12 : -50}%)` }}>{m.name.split(' ')[0]} · {time12(s.time)}</span>
          </span>
        )))}
      </div>
      <div className="mem-day-legend muted"><span className="mem-day-key routine" /> her routine (learned) <span className="mem-day-key dose" /> medicine time (prescribed)</div>
      <p className="mem-day-list muted">{routine.map((b) => `${ANCHOR_LABEL[b.key.slice(8) as Anchor] ?? b.key.slice(8)} ${time12(b.value)}`).join(' · ')}</p>
    </div>
  );
}

function MedicineCard({ app, med, colour }: { app: App; med: Medicine; colour: string }) {
  const { saathi, db } = app;
  const allImages = db.get('image');
  const photos = photosFor(med, allImages);
  const current = new Set(currentRecords(allImages).map((r) => r.id));
  const today = dateKey(saathi.now());
  const stats = doseStats(db.get('dose'), med.id, today);
  const stock = db.get('stock').find((s) => s.medicineId === med.id);
  const herName = db.get('belief').find((b) => b.key === `name.${med.id}`);
  const photoLooks = [...new Set(photos.flatMap((p) => looksWords(`${p.fields.appearance ?? ''} ${p.description}`)))];
  const saidLooks = looksWords(med.description);
  const lookMatch = photos.length && saidLooks.length ? saidLooks.every((w) => photoLooks.includes(w)) : null;
  const confirmedPhotos = photos.filter((p) => p.status === 'approved').length;
  const pct = stats.total ? Math.round((stats.taken / stats.total) * 100) : null;

  return (
    <article className="mem-med" style={{ borderTopColor: colour }}>
      <header>
        <span className="mem-med-dot" style={{ background: colour }} aria-hidden="true" />
        <div>
          <h3>{med.name}</h3>
          <div className="muted">{PURPOSE[med.purpose] ?? med.purpose} · {med.quantity} {med.unit === 'capsule' ? 'capsule' : 'tablet'}</div>
        </div>
      </header>

      {photos.length > 0 ? (
        <div className="mem-photos">
          {photos.map((p) => (
            <figure key={p.id}>
              <StoredPhoto blobId={p.blobId} alt={`${med.name}: ${p.description}`} className="mem-photo" link />
              <figcaption>
                <span className={`status ${p.status === 'approved' ? 'taken' : 'pending'}`}>{p.status === 'approved' ? 'Confirmed by family' : 'Not checked yet'}</span>
                <span className="muted">{dateKey(p.capturedAt)}{current.has(p.id) ? ' · latest' : ` · older version`}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : <p className="mem-empty">No photo of this medicine yet. A photo of the strip lets Saathi check what she is holding.</p>}

      <dl className="mem-facts">
        <dt>Name</dt>
        <dd>{med.name} <Source of="registration" />{photos.length > 0 && <Source of="photo" note={`${photos[0].fields.name ?? ''} ${photos[0].fields.strength ?? ''}`.trim()} />}</dd>

        <dt>Looks like</dt>
        <dd>
          “{med.description}” <Source of="registration" />
          {lookMatch === true && <span className="mem-check ok">✓ Photo agrees: {photos[0].fields.appearance ?? photoLooks.join(', ')}</span>}
          {lookMatch === false && <span className="mem-check warn">Check: the photo reads “{photos[0].fields.appearance ?? photoLooks.join(', ')}”</span>}
        </dd>

        <dt>What she calls it</dt>
        <dd>{herName ? <>“{herName.value}” <Source of={herName.source ?? 'elder'} /></> : <span className="muted">Not learned yet: Saathi says “{med.description}”</span>}</dd>

        <dt>When</dt>
        <dd>
          {med.schedule.map((s) => `${time12(s.time)} (with ${ANCHOR_LABEL[s.anchor]})`).join(', ')}{(med.everyDays ?? 1) >= 2 ? `, ${med.everyDays === 2 ? 'every other day' : `every ${med.everyDays} days`}` : ''} <Source of="registration" />
          <div className="muted">Doctor allows ±{med.flexMin} min. Kept in: {med.storage || 'not said'}.</div>
        </dd>

        <dt>Last 30 days</dt>
        <dd>
          {pct === null ? <span className="muted">No doses recorded yet.</span> : (
            <>
              <span className="mem-adh" aria-label={`${stats.taken} taken, ${stats.missed} missed, ${stats.unsure} unsure`}>
                <span className="t" style={{ flexGrow: stats.taken }} />
                <span className="m" style={{ flexGrow: stats.missed }} />
                <span className="u" style={{ flexGrow: stats.unsure }} />
              </span>
              <strong>{pct}% taken</strong> · {stats.taken} taken, {stats.missed} missed{stats.unsure ? `, ${stats.unsure} unsure` : ''} <Source of="history" note={`${stats.total} dose calls`} />
              {stats.typicalDelay !== null && <div className="muted">Usually confirmed {stats.typicalDelay} min after the reminder.</div>}
            </>
          )}
        </dd>

        <dt>Stock</dt>
        <dd>{stock ? `${stock.count} left` : 'Not counted yet'}</dd>

        <dt>Extra dose</dt>
        <dd>{med.extraDoseRisk === 'low' ? 'Low risk (doctor said)' : 'High risk: Saathi never decides alone, it asks the family'}</dd>
      </dl>
      {photos.length > 0 && <p className="muted mem-backing">Backed by {photos.length} photo{photos.length > 1 ? 's' : ''} ({confirmedPhotos} confirmed) and {stats.total} recorded dose calls.</p>}
    </article>
  );
}

export default function MemoryMap({ app }: { app: App }) {
  const { saathi, db } = app;
  const p = saathi.p;
  const e = p.elder;
  const beliefs = db.get('belief');
  const episodes = db.get('episode');
  const images = db.get('image');
  const health = (key: string) => beliefs.find((b) => b.key === key);
  const allowedSrc = health('health.allowed');
  const { she } = pronouns(e);
  const routine = beliefs.filter((b) => b.key.startsWith('routine.')).sort((a, b) => a.value.localeCompare(b.value));
  const readings = beliefs.filter((b) => /^(reading|observation|mood|chat_observation)\./.test(b.key) || b.key === 'chat_observation');
  const symptoms = Object.entries(episodes.filter((x) => x.type === 'distress').reduce<Record<string, number>>((acc, x) => {
    const what = /dizz|chakkar/i.test(x.text) ? 'Dizziness' : /acid|jalan/i.test(x.text) ? 'Acidity' : /chest|seene|dard/i.test(x.text) ? 'Chest pain' : 'Other distress';
    acc[what] = (acc[what] ?? 0) + 1;
    return acc;
  }, {}));
  const evidence = [
    { n: db.get('dose').length, label: 'dose calls' },
    { n: episodes.length, label: 'things she said or did' },
    { n: images.length, label: 'photo notes' },
    { n: db.get('transcript').length, label: 'conversation lines' },
    { n: db.get('consult').length, label: 'family decisions' },
  ];

  return (
    <div className="mem">
      <section className="card mem-hero">
        <div className="mem-avatar" aria-hidden="true">{(e.name || '?').slice(0, 1)}</div>
        <div className="mem-hero-body">
          <h2>What Saathi knows about {e.name || 'them'}</h2>
          <p className="muted">Every fact shows where it came from. Saathi only acts on facts the family entered or confirmed; things {she} says are kept as notes until the family agrees.</p>
          <div className="mem-stats">
            {evidence.map((x) => <div key={x.label}><strong>{x.n}</strong><span>{x.label}</span></div>)}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head"><h2>Profile</h2><Source of="registration" /></div>
        <dl className="mem-facts mem-profile">
          <dt>Age</dt><dd>{e.age}</dd>
          <dt>Gender</dt><dd>{e.gender === 'male' ? 'Male' : 'Female'}</dd>
          <dt>Language</dt><dd>{LANGUAGE[e.language] ?? e.language}; Saathi calls {e.gender === 'male' ? 'him' : 'her'} “{e.addressAs}”</dd>
          <dt>Health conditions</dt><dd><Chips items={e.conditions} tone="cond" empty="None listed" /></dd>
          <dt>Allergies</dt><dd><Chips items={e.allergies} tone="danger" empty="None listed" /></dd>
          <dt>Must avoid</dt><dd><Chips items={e.avoid} tone="danger" empty="Nothing listed" /></dd>
          <dt>Foods that are fine</dt><dd><Chips items={e.allowed ?? []} tone="ok" empty="None listed" /> {allowedSrc?.source && <Source of={allowedSrc.source} note={allowedSrc.date} />}</dd>
          <dt>At home</dt><dd>{[e.hasGlucometer && 'Sugar meter', e.hasBpMachine && 'BP machine'].filter(Boolean).join(', ') || 'No devices listed'}</dd>
          <dt>Address</dt><dd className="muted">On file; read out only in an emergency</dd>
        </dl>
      </section>

      <section className="card">
        <div className="section-head"><h2>{e.addressAs}’s day</h2></div>
        <DayStrip meds={p.medicines} beliefs={beliefs} />
      </section>

      <h2 className="mem-h">Medicines</h2>
      <div className="mem-meds">
        {p.medicines.map((m, i) => <MedicineCard key={m.id} app={app} med={m} colour={MED_COLOURS[i % MED_COLOURS.length]} />)}
        {!p.medicines.length && <p className="muted">No medicines added yet.</p>}
      </div>

      <section className="card">
        <div className="section-head"><h2>Routine Saathi has learned</h2></div>
        {routine.length ? (
          <table className="mem-table">
            <thead><tr><th>Routine</th><th>Time</th><th>Confidence</th><th>Backed by</th></tr></thead>
            <tbody>
              {routine.map((b) => {
                const logged = episodes.filter((x) => x.data?.key === b.key).length;
                return (
                  <tr key={b.key}>
                    <td>{ANCHOR_LABEL[b.key.slice(8) as Anchor] ?? b.key.slice(8)}</td>
                    <td>{time12(b.value)}</td>
                    <td><Confidence value={b.confidence} /></td>
                    <td>
                      <Source of={b.source ?? 'elder'} note={b.date} />
                      <div className="muted">{b.checks ? `confirmed ${b.checks}× in chat` : 'not re-checked yet'}{logged ? ` · seen on ${logged} days` : ''}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="muted">Nothing learned yet. Saathi asks one short question after each dose call in the first week.</p>}
      </section>

      <section className="card">
        <div className="section-head"><h2>Health notes from conversations</h2><Source of="elder" /></div>
        {symptoms.length > 0 && (
          <p>Symptoms {she} reported: {symptoms.map(([what, n]) => <span key={what} className="mem-chip cond">{what} × {n}</span>)}</p>
        )}
        {readings.length > 0 ? (
          <ul className="list">
            {readings.map((b) => <li key={b.key}><div><strong>{b.key.replace(/^[a-z_]+\./, '').replace(/_/g, ' ') || b.key}</strong>: {b.value} <Source of={b.source ?? 'elder'} note={b.date} /></div></li>)}
          </ul>
        ) : <p className="muted">No readings yet. If {she} says a BP or sugar reading, it is noted here for the family.</p>}
      </section>

      <section className="card">
        <div className="section-head"><h2>Safety rules Saathi follows</h2><Source of="family" /></div>
        <h3>Never together</h3>
        {p.combinations.length ? <ul className="list">{p.combinations.map((c) => <li key={`${c.a}${c.b}`}><div><strong>{c.a} + {c.b}</strong><div className="muted">{c.note}</div></div></li>)}</ul> : <p className="muted">None listed.</p>}
        <h3>Comfort steps the family approved</h3>
        {p.comfortPlan.length ? (
          <ul className="list">{p.comfortPlan.map((c) => <li key={c.symptom}><div><strong>{c.symptom}</strong>: {c.steps.join(' ')}{c.lowSugarStep ? ` If sugar is below ${c.lowSugarBelow}: ${c.lowSugarStep}` : ''}</div></li>)}</ul>
        ) : <p className="muted">None yet. Without a plan, Saathi only offers to call the family.</p>}
        <h3>Who Saathi contacts</h3>
        <ul className="list">
          {[p.contacts.family, p.contacts.guardian].filter((c) => c.name).map((c) => <li key={c.name}><div><strong>{c.name}</strong> ({c.relation})</div></li>)}
          <li><div><strong>Emergency</strong>: 112 / 108</div></li>
        </ul>
      </section>
      <p className="muted mem-foot">Shown from this device’s memory as of {dateKey(saathi.now())}. Data from the last 30 days is counted up to yesterday.</p>
    </div>
  );
}
