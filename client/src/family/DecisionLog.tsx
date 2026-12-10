import { useState } from 'react';
import type { PoliceOutcome } from '../logic/police';
import type { RiskAssessment } from '../logic/risk';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';
import type { Decision } from '../store/types';
import { Section } from './shared';

/** Plain-English names for the intents the engine records. Unknown ones fall back to a tidied code. */
const INTENT_TEXT: Record<string, string> = {
  TAKEN: 'Dose taken',
  DOSE_NOT_TAKEN: 'Dose not taken yet',
  UNSURE: 'Not sure about the dose',
  LATER: 'Will take it later',
  REMINDER: 'Reminder set',
  REMINDER_GREETING: 'Reminder greeting',
  ROUTINE_SHIFT: 'Routine changed',
  STOCK_OUT: 'Medicine running out',
  WHICH_PILL: 'Asked which tablet',
  MEDICINE_NAME: 'Learned a name for a medicine',
  GREETING: 'Greeting',
  OPEN_GREETING: 'Started a chat',
  GOODBYE: 'Said goodbye',
  QUESTION_ACK: 'Question noted',
  QUESTION_REPEAT: 'Repeated the question',
  LEARNING_QUESTION: 'Learning question',
  BELIEF_CHECK: 'Re-checked a routine',
  BELIEF_CHECK_ASK: 'Re-checked a routine',
  BELIEF_CHECK_ACK: 'Routine confirmed',
  CONSOLIDATION: 'Nightly learning update',
  CORRECTION: 'Family corrected a detail',
  ALLOWED_FOODS: 'Allowed foods',
  BP_READING: 'BP reading',
  SUGAR_READING: 'Sugar reading',
  LOW_SUGAR: 'Possible low sugar',
  DISTRESS_MILD: 'Feeling unwell',
  EMERGENCY: 'Emergency',
  IS_FINE: 'Said they are fine',
  FEELS_BETTER: 'Feeling better',
  RESOLVED: 'Resolved',
  WATCH: 'Watching closely',
  WATCH_TIMEOUT: 'No reply while watching',
  ASK_FAMILY: 'Asked the family',
  FAMILY_ANSWER: 'Family answered',
  CONSULT_FAMILY_REPLY: 'Passed on the family’s answer',
  CONSULT_UNSURE: 'Unsure dose: asked the family',
  CONSULT_LATE: 'Late dose: asked the family',
  CONSULT_QUESTION: 'Health question: asked the family',
  CONSULT_BLOCKED: 'Blocked request: asked the family',
  CONSULT_RECORD_CONFLICT: 'Records disagree: asked the family',
  APPROVAL: 'Family approval',
  APPROVAL_RELAY: 'Passed on an approval',
  SUGGESTION: 'Suggestion',
  LLM_BLOCKED: 'AI line blocked by a safety check',
  AI_FALLBACK: 'Used a scripted line instead of AI',
  AI_DID_NOT_RECORD: 'AI reply not recorded',
  AI_PHOTO_SUGGESTION: 'AI photo suggestion',
  FAMILY_HEALTH_EDIT: 'Family edited health details',
  HEALTH_CHANGE_PROPOSED: 'Health change proposed',
  CARE_COMFORT: 'Comfort step',
  CARE_CHECKBACK: 'Checked back',
  CARE_BETTER: 'Feeling better',
  CARE_FINE: 'Said they are fine',
  CARE_WATCH: 'Watching closely',
  CARE_REPEAT: 'Repeated the comfort step',
  CARE_CONFIRM_OK: 'Confirmed OK',
  CARE_LOW_SUGAR: 'Possible low sugar',
  CARE_SUGAR_OK: 'Sugar OK',
  CARE_SUGAR_SKIP: 'Sugar check skipped',
  UNKNOWN: 'Did not understand',
};

export function intentText(intent: string): string {
  if (INTENT_TEXT[intent]) return INTENT_TEXT[intent];
  const s = intent.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const ROUTE_TEXT: Record<Decision['route'], string> = { reflex: 'Reflex', habit: 'Rules', deliberate: 'AI' };

/** Why a scripted line was spoken instead of an AI-worded one, in words a family member can read. */
const FALLBACK_TEXT: Record<string, string> = {
  key_not_set: 'no AI key set',
  guardrail_rejected: 'the AI wording was stopped by a safety check',
  missing_required_content: 'the AI wording left out a required fact',
  invalid_output: 'the AI answer was not usable',
  empty_output: 'the AI gave no answer',
  timeout: 'the AI was too slow',
  police_block: 'the second AI safety check stopped the wording',
  police_ask_family: 'the second AI safety check said the family should decide',
  police_unavailable: 'the second AI safety check was not available',
};

const RISK_ROUTE_TEXT: Record<RiskAssessment['route'], string> = {
  reflex: 'Reflex: fixed script', rules: 'Rules', ai: 'AI wording', family: 'Family decides',
};
const RISK_LEVEL_TEXT: Record<RiskAssessment['level'], string> = {
  low: 'Low risk', medium: 'Medium risk', high: 'High risk', emergency: 'Emergency',
};
const POLICE_TEXT: Record<PoliceOutcome['verdict'], string> = {
  approve: 'It approved the wording', block: 'The wording was blocked', ask_family: 'It said the family should decide',
  unavailable: 'It was not available, so the safe line was used',
};

/** "Scripted fallback (guardrail_rejected): ..." becomes "Scripted line (the AI wording was stopped by a safety check): ...". */
export function plainChosen(chosen: string): string {
  return chosen.replace(/^Scripted fallback \(([a-z_]+)[^)]*\)/, (whole, code: string) => (FALLBACK_TEXT[code] ? `Scripted line (${FALLBACK_TEXT[code]})` : whole));
}

/** When Saathi speaks first there is nothing heard; the record holds the name of the prompt instead. */
export function plainHeard(heard: string): string {
  if (!heard) return '(nothing)';
  return /^[a-z]+(_[a-z]+)+$/.test(heard) ? `Nothing. Saathi spoke first (${heard.replace(/_/g, ' ')}).` : heard;
}

const involvesFamily = (d: Decision) =>
  d.contacted.length > 0 || d.intent.startsWith('CONSULT') || d.intent === 'ASK_FAMILY' || d.intent === 'FAMILY_ANSWER';

export default function DecisionLog({ app }: { app: App }) {
  const [count, setCount] = useState(5);
  const all = app.db.get('decision').slice().reverse();
  const review = (id: string, verdict: Decision['review']) =>
    app.db.update('decision', (log) => log.map((d) => (d.id === id ? { ...d, review: verdict } : d)), 'family');

  return (
    <Section title="Decision log" id="decisions" fold>
      <p className="muted">How Saathi decided each step. Reflex: fixed scripts, no AI. Rules: dose rules in code. AI: wording only, checked before it is spoken. Safety checks are pattern-based, not clinically validated.</p>
      {!all.length && <p className="muted">Every reminder change, suggestion and alert will be listed here.</p>}
      {all.slice(0, count).map((d) => {
        const failed = d.guardrails.some((g) => !g.passed);
        return (
          <details key={d.id} className="decision" open={failed || d.intent === 'EMERGENCY'}>
            <summary>
              <span>{clockText(d.ts)} · <strong>{intentText(d.intent)}</strong> · {plainChosen(d.chosen)}</span>
              <span className={`route-badge ${d.route}`}>{d.risk ? RISK_ROUTE_TEXT[d.risk.route] : ROUTE_TEXT[d.route] ?? d.route}</span>
              {involvesFamily(d) && d.risk?.route !== 'family' && <span className="route-badge family">Family</span>}
              {d.risk && <span className={d.risk.level === 'high' || d.risk.level === 'emergency' ? 'status unsure' : 'muted'}>{RISK_LEVEL_TEXT[d.risk.level]}</span>}
              {failed ? <span className="status unsure">Stopped by a safety check</span> : d.guardrails.length > 0 && <span className="status taken">Safety checks passed ✓</span>}
              {d.review && <span className={`status ${d.review === 'appropriate' ? 'taken' : 'unsure'}`}>{d.review.replace('_', ' ')}</span>}
            </summary>
            <ol className="tree">
              <li><b>Heard</b> {plainHeard(d.heard)}</li>
              <li><b>Route</b> {d.risk ? RISK_ROUTE_TEXT[d.risk.route] : ROUTE_TEXT[d.route] ?? d.route} <span className="muted">({d.intent})</span></li>
              {d.risk && <li><b>Risk</b> {RISK_LEVEL_TEXT[d.risk.level]}{d.risk.reasons.length ? `: ${d.risk.reasons.join('; ')}` : ''}</li>}
              {d.police && <li><b>Second AI check</b> {POLICE_TEXT[d.police.verdict]}{d.police.reason ? ` (${d.police.reason})` : ''}</li>}
              <li><b>Safety checks</b>
                {d.guardrails.length ? (
                  <ul>{d.guardrails.map((g, i) => <li key={i} className={g.passed ? 'ok' : 'bad'}>{g.passed ? '✓' : '✗'} {g.rule}{g.detail ? `: ${g.detail}` : ''}</li>)}</ul>
                ) : ' none needed'}
              </li>
              <li><b>Options considered</b> {d.options_considered.join(' · ')}</li>
              <li><b>Chosen</b> {plainChosen(d.chosen)}</li>
              {d.said && <li><b>Saathi said</b> {d.said}</li>}
              <li><b>Contacted</b> {d.contacted.join(', ') || 'no one'}</li>
            </ol>
            <p className="muted">Record versions used: {Object.entries(d.record_versions_used).map(([k, v]) => `${k} v${v}`).join(', ')}</p>
            <div className="row">
              <button className={d.review === 'appropriate' ? 'primary' : ''} onClick={() => review(d.id, 'appropriate')}>Appropriate</button>
              <button className={d.review === 'not_appropriate' ? 'primary' : ''} onClick={() => review(d.id, 'not_appropriate')}>Not appropriate</button>
            </div>
          </details>
        );
      })}
      {all.length > count && <button onClick={() => setCount(count + 10)}>Show more ({all.length - count})</button>}
    </Section>
  );
}
