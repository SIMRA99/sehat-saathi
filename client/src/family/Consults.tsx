import { useState } from 'react';
import { clockText, dateKey } from '../logic/time';
import type { Consult, ConsultChoice } from '../store/types';
import type { App } from '../useSaathi';
import { pronouns, Section, WhatsAppButton } from './shared';

const choiceLabel = (c: ConsultChoice, her: string): string =>
  ({ take_now: `Tell ${her} to take it now`, skip: `Tell ${her} to skip this dose`, will_call: `I will call ${her}` })[c];
const CHOICE_DONE: Record<ConsultChoice, string> = { take_now: 'take it now', skip: 'skip this dose', will_call: 'you will call' };

/** Saathi never decides these itself: missed, uncertain or late doses, and health questions. */
export default function Consults({ app }: { app: App }) {
  const all = app.db.get('consult').slice().reverse();
  const open = all.filter((c) => c.status === 'open');
  const answered = all.filter((c) => c.status === 'answered').slice(0, 4);
  if (!open.length && !answered.length) return null;
  const pr = pronouns(app.saathi.p.elder);
  return (
    <Section title={open.length ? `Needs your decision (${open.length})` : 'Your recent decisions'}>
      {open.length > 0 && <p className="muted">Saathi has told {app.saathi.p.elder.addressAs} to wait while you decide. It will pass your answer on, in your name.</p>}
      <ul className="list consults">
        {open.map((c) => <OpenConsult key={c.id} app={app} c={c} />)}
        {answered.map((c) => (
          <li key={c.id} className="answered">
            <div>
              <strong>{c.summary}</strong>
              <div className="muted">{when(app, c.ts)} · you said: {[c.answer?.choice && CHOICE_DONE[c.answer.choice], c.answer?.text && `“${c.answer.text}”`].filter(Boolean).join(', ')} · {c.relayed ? 'passed on ✓' : `will be passed on when ${pr.she} is free`}</div>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const when = (app: App, ts: number) => `${dateKey(ts) === dateKey(app.saathi.now()) ? '' : `${dateKey(ts)}, `}${clockText(ts)}`;

function OpenConsult({ app, c }: { app: App; c: Consult }) {
  const [text, setText] = useState('');
  const p = app.saathi.p;
  const pr = pronouns(p.elder);
  return (
    <li className="alert urgent">
      <div>
        <strong>{c.summary}</strong>
        <div className="muted">{when(app, c.ts)}{c.heard ? ` · ${pr.she} said “${c.heard}”` : ''}</div>
        <div className="row choices">
          {c.options.map((o) => <button key={o} className={o === 'skip' ? '' : 'primary'} onClick={() => app.saathi.answerConsult(c.id, { choice: o })}>{choiceLabel(o, pr.her)}</button>)}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); app.saathi.answerConsult(c.id, { text }); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Or type a message Saathi will read to ${p.elder.addressAs}`} aria-label={`Message for ${pr.her}`} />
          <button type="submit" disabled={!text.trim()}>Send</button>
        </form>
      </div>
      <WhatsAppButton phone={p.contacts.family.phone} text={`Sehat Saathi needs your decision: ${c.summary}.`} label="Share" />
    </li>
  );
}
