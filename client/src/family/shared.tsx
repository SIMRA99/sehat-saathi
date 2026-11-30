import { useEffect, useRef, useState, type ReactNode } from 'react';
import { waLink } from '../logic/whatsapp';
import type { DoseStatus, Elder } from '../store/types';

export const STATUS_LABEL: Record<DoseStatus, string> = { taken: '✓ Taken', pending: '… Pending', missed: '✕ Missed', unclear: '? Unclear', unsure: '! Unsure' };

/** "14:30" → "2:30 pm"; anything that is not a time is returned unchanged. */
export function time12(t: string | undefined): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
  if (!m) return t ?? '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}

/** English pronouns for the elder, from their registered gender (female when not set). */
export function pronouns(elder: Pick<Elder, 'gender'>) {
  const male = elder.gender === 'male';
  return { she: male ? 'he' : 'she', her: male ? 'him' : 'her', hers: male ? 'his' : 'her' };
}

export function Section({ title, children, extra, id, fold }: { title: string; children: ReactNode; extra?: ReactNode; id?: string; fold?: boolean }) {
  if (fold) {
    return (
      <details className="card fold" id={id}>
        <summary className="section-head"><h2>{title}</h2>{extra}</summary>
        {children}
      </details>
    );
  }
  return (
    <section className="card" id={id}>
      <div className="section-head"><h2>{title}</h2>{extra}</div>
      {children}
    </section>
  );
}

export function WhatsAppButton({ phone, text, label = 'Send on WhatsApp' }: { phone: string; text: string; label?: string }) {
  return <a className="button wa" href={waLink(phone, text)} target="_blank" rel="noreferrer">{label}</a>;
}

/** A short confirmation that fades after a few seconds. Returns the element to render and a function to show a message. */
export function useToast(ms = 3000): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (m: string) => {
    clearTimeout(timer.current);
    setMessage(m);
    timer.current = setTimeout(() => setMessage(''), ms);
  };
  const node = <p className={`toast ${message ? 'show' : ''}`} role="status" aria-live="polite">{message}</p>;
  return [node, show];
}
