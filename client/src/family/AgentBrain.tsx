import { useState } from 'react';
import type { RiskAssessment } from '../logic/risk';
import { clockText } from '../logic/time';
import type { Decision } from '../store/types';
import type { App } from '../useSaathi';
import { intentText, plainHeard } from './DecisionLog';

/**
 * Every reply Saathi gave, with its risk, whether the AI's words were spoken or held back, and the
 * path it took through the parts of Saathi's "brain". Read from the decision log; nothing new is stored.
 */

const RISK: Record<RiskAssessment['level'], { label: string; cls: string }> = {
  low: { label: 'Low', cls: 'low' },
  medium: { label: 'Medium', cls: 'medium' },
  high: { label: 'High', cls: 'high' },
  emergency: { label: 'Critical', cls: 'critical' },
};

type StageState = 'used' | 'skipped' | 'blocked' | 'failed';
interface Stage { key: string; name: string; what: string; state: StageState; detail: string }

const POLICE_RULE = 'Second AI safety check';
const MEMORY_INTENTS = new Set(['REMINDER', 'ROUTINE_SHIFT', 'BELIEF_CHECK', 'CONSOLIDATION', 'CORRECTION', 'MEDICINE_NAME', 'ALLOWED_FOODS', 'BP_READING', 'MEDICINE_TIMES', 'MEDICINE_NAMES', 'WHICH_PILL', 'HEALTH_CHANGE_PROPOSED']);
const REFLEX_INTENT = /^(EMERGENCY|DISTRESS|CARE_|WATCH|LOW_SUGAR|IS_FINE|FEELS_BETTER)/;
const TOOL_TEXT: Record<string, string> = {
  read_schedule: 'read today’s schedule', read_history_patterns: 'looked at past days', read_memory: 'read her memory',
  record_observation: 'noted an observation', schedule_checkin: 'planned a check-in', propose_dose_status: 'proposed a dose status',
  schedule_callback: 'set a callback', suggest_comfort: 'picked a comfort step', ask_family: 'asked the family', alert_family: 'alerted the family',
  raise_emergency: 'raised an emergency', answer_pill: 'described a tablet',
};
const toolText = (t: string) => TOOL_TEXT[t] ?? t.replace(/_/g, ' ');

/** What happened to the reply in the end. */
export function outcome(d: Decision): { label: string; cls: 'spoken' | 'blocked' | 'rules' | 'reflex' | 'failed' | 'silent' } {
  const said = d.said?.trim() ?? '';
  const policeStopped = d.police && d.police.verdict !== 'approve' && d.police.verdict !== 'unavailable';
  const codeStopped = d.guardrails.some((g) => !g.passed);
  if (d.draft) {
    const spoken = said.includes(d.draft.slice(0, 40)) && !policeStopped;
    if (spoken) return { label: 'AI reply spoken', cls: 'spoken' };
    return { label: 'AI reply blocked, safe line spoken', cls: 'blocked' };
  }
  if (policeStopped || codeStopped) return { label: 'Blocked, safe line spoken', cls: 'blocked' };
  if (d.aiError) return { label: 'AI failed, rules answered', cls: 'failed' };
  if (!said) return { label: 'Recorded, nothing said', cls: 'silent' };
  if (d.route === 'reflex') return { label: 'Fixed script spoken', cls: 'reflex' };
  return { label: 'Rules answer spoken', cls: 'rules' };
}

/** The path one reply took through Saathi's brain, in order. */
export function stages(d: Decision): Stage[] {
  const tools = d.tools ?? [];
  const codeChecks = d.guardrails.filter((g) => g.rule !== POLICE_RULE);
  const codeFailed = codeChecks.filter((g) => !g.passed);
  const reflex = d.route === 'reflex' || REFLEX_INTENT.test(d.intent);
  const memoryTools = tools.filter((t) => /schedule|history|memory|observation/.test(t));
  const usedAi = d.route === 'deliberate' || !!d.draft || tools.length > 0 || !!d.aiError;
  const family = d.contacted.length > 0 || d.intent.startsWith('CONSULT') || d.intent.includes('ASK_FAMILY') || d.intent.includes('FAMILY');
  return [
    { key: 'ears', name: 'Ears', what: 'Speech to text', state: 'used', detail: plainHeard(d.heard) },
    {
      key: 'reflex', name: 'Reflex', what: 'Distress words, instantly, no AI', state: reflex ? 'used' : 'skipped',
      detail: reflex ? intentText(d.intent) : 'No distress words',
    },
    {
      key: 'habit', name: 'Rules', what: 'Dose replies and fixed answers', state: d.route === 'habit' ? 'used' : 'skipped',
      detail: d.route === 'habit' ? intentText(d.intent) : 'No rule needed',
    },
    {
      key: 'memory', name: 'Memory', what: 'Her medicines, routine and history', state: MEMORY_INTENTS.has(d.intent) || memoryTools.length ? 'used' : 'skipped',
      detail: memoryTools.length ? memoryTools.map(toolText).join(', ') : MEMORY_INTENTS.has(d.intent) ? intentText(d.intent) : 'Not needed',
    },
    {
      key: 'ai', name: 'Reasoning (AI)', what: 'Understands her and drafts a reply', state: d.aiError ? 'failed' : usedAi ? 'used' : 'skipped',
      detail: d.aiError ? d.aiError
        : usedAi ? [d.draft ? 'Drafted a reply' : 'Decided an action', tools.length ? `tools: ${tools.map(toolText).join(', ')}` : ''].filter(Boolean).join(' · ')
          : 'Not needed',
    },
    {
      key: 'safety', name: 'Safety rules', what: 'Checks in code before anything is said', state: codeFailed.length ? 'blocked' : codeChecks.length ? 'used' : 'skipped',
      detail: codeFailed.length ? codeFailed.map((g) => g.rule + (g.detail ? `: ${g.detail}` : '')).join('; ')
        : codeChecks.length ? `${codeChecks.length} passed` : 'Fixed words, nothing to check',
    },
    {
      key: 'police', name: 'Second AI check', what: 'A second model reviews risky wording',
      state: !d.police ? 'skipped' : d.police.verdict === 'approve' ? 'used' : d.police.verdict === 'unavailable' ? 'failed' : 'blocked',
      detail: !d.police ? 'Not needed' : `${{ approve: 'Approved', block: 'Blocked', ask_family: 'Family should decide', unavailable: 'Not available' }[d.police.verdict]}${d.police.reason ? `: ${d.police.reason}` : ''}`,
    },
    {
      key: 'family', name: 'Family', what: 'Told or asked whenever unsure', state: family ? 'used' : 'skipped',
      detail: family ? (d.contacted.length ? `Told ${d.contacted.join(', ')}` : 'Asked the family') : 'Not needed',
    },
  ];
}

const FILTERS = [
  { key: 'all', label: 'All replies' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'ai', label: 'AI spoken' },
  { key: 'serious', label: 'High and critical' },
] as const;
type Filter = (typeof FILTERS)[number]['key'];

export default function AgentBrain({ app }: { app: App }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [count, setCount] = useState(15);
  const all = app.db.get('decision').filter((d) => d.heard || d.said || d.draft).slice().reverse();
  const shown = all.filter((d) => {
    const o = outcome(d).cls;
    if (filter === 'blocked') return o === 'blocked';
    if (filter === 'ai') return o === 'spoken';
    if (filter === 'serious') return d.risk?.level === 'high' || d.risk?.level === 'emergency';
    return true;
  });
  const tally = (cls: string) => all.filter((d) => outcome(d).cls === cls).length;
  const byRisk = (level: RiskAssessment['level']) => all.filter((d) => d.risk?.level === level).length;

  return (
    <div className="brain-page">
      <section className="card">
        <h2>Agent brain</h2>
        <p className="muted">
          Each reply Saathi gave: how risky it was, whether the AI’s own words were spoken or held back, and which parts of Saathi’s brain
          handled it. Risk is rated by code on every line: Low, Medium, High, or Critical (an emergency).
        </p>
        <div className="brain-tally">
          <span className="tally spoken">{tally('spoken')} AI spoken</span>
          <span className="tally blocked">{tally('blocked')} blocked</span>
          <span className="tally rules">{tally('rules') + tally('reflex')} rules or fixed script</span>
          <span className="tally failed">{tally('failed')} AI failed</span>
          <span className="sep" />
          {(['low', 'medium', 'high', 'emergency'] as const).map((l) => <span key={l} className={`risk-badge ${RISK[l].cls}`}>{RISK[l].label} {byRisk(l)}</span>)}
        </div>
        <div className="brain-filters" role="group" aria-label="Show">
          {FILTERS.map((f) => <button key={f.key} className={filter === f.key ? 'active' : ''} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</button>)}
        </div>
      </section>

      {!shown.length && <p className="muted card">Nothing here yet. Talk to Saathi and each reply will appear with its trace.</p>}
      {shown.slice(0, count).map((d) => {
        const o = outcome(d);
        const risk = d.risk ? RISK[d.risk.level] : null;
        return (
          <article key={d.id} className={`brain-turn ${o.cls}`}>
            <header>
              <span className="muted">{clockText(d.ts)}</span>
              {risk ? <span className={`risk-badge ${risk.cls}`}>{risk.label} risk</span> : <span className="risk-badge none">No reply</span>}
              <span className={`outcome-badge ${o.cls}`}>{o.label}</span>
              {d.ms !== undefined && <span className="muted">answered in {(d.ms / 1000).toFixed(1)} s</span>}
            </header>
            <p className="brain-heard"><b>She said</b> {plainHeard(d.heard)}</p>
            {o.cls === 'blocked' && d.draft && <p className="brain-draft"><b>AI wanted to say</b> <s>{d.draft}</s></p>}
            {d.said && <p className="brain-said"><b>Saathi said</b> {d.said}</p>}
            {d.risk && d.risk.reasons.length > 0 && <p className="muted small"><b>Why this risk</b> {d.risk.reasons.join('; ')}</p>}
            <ol className="brain-path" aria-label="How Saathi’s brain handled it">
              {stages(d).map((s) => (
                <li key={s.key} className={`stage ${s.state}`} title={s.what}>
                  <span className="stage-name">{s.name}</span>
                  <span className="stage-state">{{ used: 'used', skipped: 'skipped', blocked: 'blocked', failed: 'failed' }[s.state]}</span>
                  <span className="stage-detail">{s.detail}</span>
                </li>
              ))}
            </ol>
          </article>
        );
      })}
      {shown.length > count && <button className="brain-more" onClick={() => setCount(count + 15)}>Show older replies</button>}
    </div>
  );
}
