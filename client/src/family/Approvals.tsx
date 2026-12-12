import { photoApprovalTitle } from '../logic/photoMemory';
import type { Approval } from '../store/types';
import type { App } from '../useSaathi';
import { Section, time12, useToast } from './shared';
import StoredPhoto from './StoredPhoto';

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
  if (a.kind === 'photo') return photoApprovalTitle(app.db.get('image'), a);
  if (a.kind === 'health') {
    const label = FIELD_LABEL[a.field ?? ''] ?? a.field ?? 'Health detail';
    return `${label}: ${a.fromValue ?? 'old'} → ${a.toValue ?? a.to}`;
  }
  return `Move ${app.saathi.medName(a.medicineId)} from ${time12(a.slot)} to ${time12(a.to)}${a.date ? ' (today only)' : ' (every day)'}?`;
}

export default function Approvals({ app }: { app: App }) {
  const raw = app.db.get('approval').slice().reverse();
  const pending = raw.filter((a) => a.status === 'pending');
  const decided = raw.filter((a) => a.status !== 'pending');
  const all = [...pending, ...decided].slice(0, Math.max(8, pending.length + 4));
  const photos = app.db.get('photo');
  const [toast, showToast] = useToast();
  const decide = (a: Approval, approve: boolean) => {
    app.saathi.decideApproval(a.id, approve);
    const done = a.kind === 'photo' ? 'Saved your answer about the photo.' : approve ? `Approved: ${approvalTitle(app, a).replace(/\?$/, '')}` : 'Rejected. Nothing was changed.';
    showToast(done);
  };

  return (
    <Section title="Approvals" id="approvals" fold={pending.length === 0}>
      {!all.length && <p className="muted">Nothing waiting. Reminder changes outside a medicine’s flex window and suggested health updates appear here.</p>}
      <ul className="list">
        {all.map((a) => {
          const photo = a.photoId ? photos.find((p) => p.id === a.photoId) : undefined;
          const image = a.imageId ? app.db.get('image').find((x) => x.id === a.imageId) : undefined;
          return (
            <li key={a.id}>
              <div className="approval-body">
                {photo && <img className="photo-thumb-sm" src={photo.dataUrl} alt="Source document" />}
                {image && <StoredPhoto blobId={image.blobId} className="photo-thumb-sm" alt="Added photo" />}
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
                  <button className="primary" onClick={() => decide(a, true)}>{a.payload?.photoAction === 'same' ? 'Yes, same item' : 'Approve'}</button>
                  <button onClick={() => decide(a, false)}>{a.payload?.photoAction === 'same' ? 'No, keep separate' : 'Reject'}</button>
                </div>
              ) : <span className={`status ${a.status === 'approved' ? 'taken' : a.status === 'rejected' ? 'missed' : 'pending'}`}>{a.status}</span>}
            </li>
          );
        })}
      </ul>
      {toast}
    </Section>
  );
}
