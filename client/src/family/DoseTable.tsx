import { stockLeft } from '../logic/scheduler';
import { LOW_STOCK } from '../logic/doseCall';
import { addDays, atTime, clockText, dateKey } from '../logic/time';
import type { App } from '../useSaathi';
import type { Dose } from '../store/types';
import { pronouns, Section, STATUS_LABEL } from './shared';

export default function DoseTable({ app }: { app: App }) {
  const { saathi, db } = app;
  const today = dateKey(saathi.now());
  const doses = db.get('dose');
  const meds = saathi.p.medicines;
  const stock = db.get('stock');
  const photos = db.get('photo').filter((p) => p.kind === 'strip').slice(-3);
  const rows = doses.filter((d) => d.date === today).sort((a, b) => a.scheduled - b.scheduled);

  return (
    <Section title="Dose table" id="doses">
      <div className="scroll">
        <table>
          <thead><tr><th>Medicine</th><th>Scheduled</th><th>Confirmed</th><th>Status</th><th>Attempts</th><th>What {pronouns(saathi.p.elder).she} said</th></tr></thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td>{saathi.medName(d.medicineId)}</td>
                <td>{clockText(d.scheduled)}</td>
                <td>{d.confirmedAt ? clockText(d.confirmedAt) : '–'}</td>
                <td><span className={`status ${d.status}`}>{STATUS_LABEL[d.status]}</span>{d.note && <div className="muted">{d.note}</div>}</td>
                <td>{d.attempts}{d.callbacks > 0 && ` (${d.callbacks} callback${d.callbacks > 1 ? 's' : ''})`}</td>
                <td className="snippet">{d.transcript ? `“${d.transcript.slice(0, 60)}”` : '–'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="empty-cell">No doses scheduled today.</td></tr>}
          </tbody>
        </table>
      </div>
      <WeekChart doses={doses} today={today} />
      <h3>Stock</h3>
      {!meds.length && <p className="muted">No medicines added yet.</p>}
      <ul className="stock">
        {meds.map((m) => {
          const left = stockLeft(m, stock.find((s) => s.medicineId === m.id), doses);
          return (
            <li key={m.id}>
              <strong>{m.name}</strong> <span className="muted">{m.description}</span>
              <span className="count">{left} left</span>
              {left <= LOW_STOCK && <span className="status missed">Low stock</span>}
            </li>
          );
        })}
      </ul>
      {photos.length > 0 && (
        <>
          <h3>Strip photos from {saathi.p.elder.name}</h3>
          <div className="row">
            {photos.map((p) => <figure key={p.id}><img className="thumb" src={p.dataUrl} alt={`Strip of ${saathi.medName(p.medicineId ?? '')}`} /><figcaption>{saathi.medName(p.medicineId ?? '')}, {clockText(p.ts)}</figcaption></figure>)}
          </div>
        </>
      )}
    </Section>
  );
}

const SERIES = [
  { key: 'taken', label: 'Taken', fill: 'var(--green)', match: (d: Dose) => d.status === 'taken' },
  // Hatched as well as red, so it doesn't rely on colour alone.
  { key: 'missed', label: 'Missed or not confirmed', fill: 'url(#hatch)', match: (d: Dose) => ['missed', 'unsure', 'unclear'].includes(d.status) },
];

/** Seven days of taken vs missed doses as plain SVG bars. */
function WeekChart({ doses, today }: { doses: Dose[]; today: string }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((date) => ({
    date,
    label: new Date(atTime(date, '12:00')).toLocaleDateString('en-IN', { weekday: 'short' }),
    values: SERIES.map((s) => doses.filter((d) => d.date === date && s.match(d)).length),
  }));
  const max = Math.max(1, ...days.flatMap((d) => d.values));
  const H = 130;
  return (
    <figure className="chart">
      <h3>Last 7 days</h3>
      <div className="legend">{SERIES.map((s) => <span key={s.key}><i className={s.key} />{s.label}</span>)}</div>
      <svg viewBox="0 0 560 175" role="img" aria-label="Doses taken and missed over the last seven days">
        <defs>
          <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#b91c1c" /><rect width="2" height="6" fill="#fca5a5" />
          </pattern>
        </defs>
        <line x1="0" x2="560" y1={H + 20} y2={H + 20} stroke="var(--line)" />
        {days.map((d, i) => (
          <g key={d.date} transform={`translate(${i * 80 + 14}, 0)`}>
            {d.values.map((v, k) => {
              const h = (v / max) * H;
              return (
                <g key={SERIES[k].key}>
                  {v > 0 && <rect x={k * 28} y={H + 20 - h} width="26" height={h} rx="4" fill={SERIES[k].fill}><title>{`${d.date}: ${v} ${SERIES[k].label.toLowerCase()}`}</title></rect>}
                  {v > 0 && <text x={k * 28 + 13} y={H + 14 - h} textAnchor="middle">{v}</text>}
                </g>
              );
            })}
            <text x="27" y={H + 40} textAnchor="middle">{d.date === today ? 'Today' : d.label}</text>
          </g>
        ))}
      </svg>
      <table className="sr-only">
        <thead><tr><th>Date</th>{SERIES.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
        <tbody>{days.map((d) => <tr key={d.date}><td>{d.date}</td>{d.values.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
      </table>
    </figure>
  );
}
