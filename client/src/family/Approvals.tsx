import type { Approval } from '../store/types';
import type { App } from '../useSaathi';
import { Section } from './shared';

const FIELD_LABEL: Record<string, string> = {
  allowed: 'Allowed foods',
  hasBpMachine: 'Has a BP machine',
  proofPhotoIds: 'Medical proof photos',
  prescriptionPhotoId: 'Prescription photo',
  tabletPhoto: 'Tablet photo',
};

const SOURCE_LABEL: Record<string, string> = {
  elder: 'heard from elder',
  ai: 'AI photo suggestion',
  family: 'family',
  registration: 'registration',
};

function approvalTitle(app: App, a: Approval): string {
  if (a.kind === 'health') {
    const label = FIELD_LABEL[a.field ?? ''] ?? a.field ?? 'Health detail';
    return `${label}: ${a.fromValue ?? 'old'} → ${a.toValue ?? a.to}`;
  }
  return `Move ${app.saathi.medName(a.medicineId)} from ${a.slot} to ${a.to}${a.date ? ' (today only)' : ' (every day)'}?`;
}

export default function Approvals({ app }: { app: App }) {
  const raw = app.db.get('approval').slice().reverse();
  const pending = raw.filter((a) => a.status === 'pending');
  const decided = raw.filter((a) => a.status !== 'pending');
  const all = [...pending, ...decided].slice(0, Math.max(8, pending.length + 4));
  const photos = app.db.get('photo');

  return (
    <Section title="Approvals">
      {!all.length && <p className="muted">Nothing waiting. Reminder changes outside a medicine’s flex window and suggested health updates appear here.</p>}
      <ul className="list">
        {all.map((a) => {
          const photo = a.photoId ? photos.find((p) => p.id === a.photoId) : undefined;
          return (
            <li key={a.id}>
              <div className="approval-body">
                {photo && <img className="photo-thumb-sm" src={photo.dataUrl} alt="Source document" />}
                <div>
                  <strong>{approvalTitle(app, a)}</strong>
                  <div className="muted">
                    {a.source ? `${SOURCE_LABEL[a.source] ?? a.source} · ` : ''}
                    {a.reason}
                  </div>
                </div>
              </div>
              {a.status === 'pending' ? (
                <div className="row">
                  <button className="primary" onClick={() => app.saathi.decideApproval(a.id, true)}>Approve</button>
                  <button onClick={() => app.saathi.decideApproval(a.id, false)}>Reject</button>
                </div>
              ) : <span className={`status ${a.status === 'approved' ? 'taken' : a.status === 'rejected' ? 'missed' : 'pending'}`}>{a.status}</span>}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
