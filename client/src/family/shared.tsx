import type { ReactNode } from 'react';
import { waLink } from '../logic/whatsapp';
import type { DoseStatus } from '../store/types';

export const STATUS_LABEL: Record<DoseStatus, string> = { taken: '✓ Taken', pending: '… Pending', missed: '✕ Missed', unclear: '? Unclear', unsure: '! Unsure' };

export function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="card">
      <div className="section-head"><h2>{title}</h2>{extra}</div>
      {children}
    </section>
  );
}

export function WhatsAppButton({ phone, text, label = 'Send on WhatsApp' }: { phone: string; text: string; label?: string }) {
  return <a className="button wa" href={waLink(phone, text)} target="_blank" rel="noreferrer">{label}</a>;
}
