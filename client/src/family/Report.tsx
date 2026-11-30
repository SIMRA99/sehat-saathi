import { monthlyReport, PART_LABEL, reportText, type MonthlyReport, type Rate } from '../logic/report';
import { symptomLabel } from '../logic/escalation';
import { atTime } from '../logic/time';
import type { App } from '../useSaathi';
import { pronouns, Section, WhatsAppButton } from './shared';

const day = (date: string, opts: Intl.DateTimeFormatOptions) => new Date(atTime(date, '12:00')).toLocaleDateString('en-IN', opts);
const time12 = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };

export default function Report({ app }: { app: App }) {
  const { saathi, db } = app;
  const p = saathi.p;
  const r = monthlyReport(p, db.get('dose'), db.get('episode'), db.get('belief'), db.get('alert'), db.get('consult'), saathi.now());
  const delta = r.adherence.pct !== null && r.previous.pct !== null ? r.adherence.pct - r.previous.pct : null;
  const symptomTotal = r.symptoms.reduce((n, s) => n + s.count, 0);

  return (
    <div className="report">
      <div className="report-head">
        <div>
          <h2>Monthly report · {p.elder.name}</h2>
          <p className="muted">{day(r.from, { day: 'numeric', month: 'long' })} to {day(r.to, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className="row no-print">
          <WhatsAppButton phone={p.contacts.family.phone} text={reportText(p, r)} label="Share on WhatsApp" />
          <button onClick={() => window.print()}>Print</button>
        </div>
      </div>

      <div className="tiles">
        <div className="card tile"><span>Doses taken</span><strong>{r.adherence.pct ?? '–'}%</strong>
          <span>{r.adherence.taken} of {r.adherence.total}{delta !== null && <> · <b className={delta >= 0 ? 'up' : 'down'}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)} pts</b> vs last month</>}</span></div>
        <div className="card tile"><span>Missed or not confirmed</span><strong>{r.counts.missed + r.counts.unsure + r.counts.unclear}</strong><span>{r.counts.missed} missed · {r.counts.unsure} unsure · {r.counts.unclear} unclear</span></div>
        <div className="card tile"><span>Family asked to decide</span><strong>{r.counts.consults}</strong><span>{r.counts.forgot} forgotten doses reported</span></div>
        <div className="card tile"><span>Symptoms reported</span><strong>{symptomTotal}</strong><span>{r.counts.emergencies ? `${r.counts.emergencies} emergencies` : 'no emergencies'}</span></div>
      </div>

      <Section title="What Saathi noticed">
        <ul className="observations">{r.observations.map((o) => <li key={o}>{o}</li>)}</ul>
        <p className="muted disclaimer">These are patterns in Saathi’s records, not medical advice. Please discuss anything that worries you with the doctor.</p>
      </Section>

      <Section title="Doses taken each day">
        <DailyChart days={r.days} />
      </Section>

      <div className="two-col">
        <Section title="By medicine">
          <Bars rows={r.byMedicine.map((m) => ({ label: m.name, rate: m, note: m.avgDelayMin !== null ? `usually ${m.avgDelayMin} min after its time` : '' }))} />
        </Section>
        <Section title="By time of day">
          <Bars rows={r.byPart.map((x) => ({ label: x.label, rate: x, note: '' }))} />
        </Section>
      </div>

      <div className="two-col">
        <Section title="Symptoms">
          {r.symptoms.length ? (
            <div className="scroll"><table>
              <thead><tr><th>Symptom</th><th>Times</th>{(['subah', 'dopahar', 'shaam', 'raat'] as const).map((k) => <th key={k}>{PART_LABEL[k]}</th>)}<th>Last month</th></tr></thead>
              <tbody>{r.symptoms.map((s) => (
                <tr key={s.label}><td>{symptomLabel(s.label)}</td><td><b>{s.count}</b></td>{(['subah', 'dopahar', 'shaam', 'raat'] as const).map((k) => <td key={k}>{s.byPart[k] || '–'}</td>)}<td>{s.previous}</td></tr>
              ))}</tbody>
            </table></div>
          ) : <p className="muted">No symptoms were reported this month.</p>}
        </Section>
        <Section title="Patterns Saathi has learned">
          <ul className="list learned">
            {r.routines.map((x) => (
              <li key={x.label}><div><strong>{x.label}</strong> around {time12(x.value)}{x.from && <span className="changed"> · moved from {time12(x.from)}</span>}</div><span className="muted">{Math.round(x.confidence * 100)}% sure</span></li>
            ))}
            {r.names.map((n) => <li key={n.medicine}><div><strong>{n.medicine}</strong> medicine: {pronouns(p.elder).she} calls it “{n.name}”</div></li>)}
            {!r.routines.length && !r.names.length && <li><span className="muted">Nothing learned yet.</span></li>}
          </ul>
        </Section>
      </div>
    </div>
  );
}

/** Share of doses taken, one bar per day. Single series: the title names it, no legend. */
function DailyChart({ days }: { days: MonthlyReport['days'] }) {
  const W = 660, H = 170, top = 10, left = 46, bw = (W - left) / days.length;
  // A tick every 7 days, plus the last day when it isn't crowded by the one before.
  const tick = (i: number) => i % 7 === 0 || (i === days.length - 1 && i % 7 >= 4);
  const y = (pct: number) => top + H - (pct / 100) * H;
  return (
    <figure className="chart wide">
      <svg viewBox={`0 0 ${W} ${H + 40}`} role="img" aria-label="Percentage of doses taken on each of the last 30 days">
        {[0, 50, 100].map((v) => (
          <g key={v}><line x1={left} x2={W} y1={y(v)} y2={y(v)} className="grid-line" /><text x={left - 6} y={y(v) + 4} textAnchor="end">{v}%</text></g>
        ))}
        {days.map((d, i) => {
          const x = left + i * bw + 1;
          const label = `${day(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.pct === null ? 'no doses' : `${d.taken} of ${d.total} taken (${d.pct}%)`}`;
          return (
            <g key={d.date} className="bar-hit">
              <rect x={x - 1} y={top} width={bw} height={H} fill="transparent"><title>{label}</title></rect>
              {d.pct === null ? <line x1={x + 2} x2={x + bw - 4} y1={y(0) - 1} y2={y(0) - 1} className="no-data"><title>{label}</title></line>
                : <path d={roundTop(x, y(d.pct), bw - 2, y(0) - y(d.pct))} className={`bar ${d.pct < 100 ? 'short' : ''}`}><title>{label}</title></path>}
              {tick(i) && <text x={x + bw / 2 - 1} y={H + top + 18} textAnchor="middle">{day(d.date, { day: 'numeric', month: 'short' })}</text>}
            </g>
          );
        })}
      </svg>
      <table className="sr-only"><thead><tr><th>Date</th><th>Taken</th><th>Total</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.date}><td>{d.date}</td><td>{d.taken}</td><td>{d.total}</td></tr>)}</tbody></table>
    </figure>
  );
}

/** A bar with 4px rounded top corners, anchored square on the baseline. */
function roundTop(x: number, yTop: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${yTop + h} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${yTop + h} Z`;
}

function Bars({ rows }: { rows: Array<{ label: string; rate: Rate; note: string }> }) {
  if (!rows.length) return <p className="muted">No doses yet.</p>;
  return (
    <ul className="hbars">
      {rows.map((row) => (
        <li key={row.label} title={`${row.rate.taken} of ${row.rate.total} doses taken`}>
          <span className="hb-label">{row.label}</span>
          <span className="hb-track"><span className="hb-fill" style={{ width: `${row.rate.pct ?? 0}%` }} /></span>
          <span className="hb-value">{row.rate.pct ?? '–'}%</span>
          {row.note && <span className="hb-note muted">{row.note}</span>}
        </li>
      ))}
    </ul>
  );
}
