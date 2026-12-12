import AddPhoto, { usePhotoStatus } from '../elder/AddPhoto';
import { deleteStoredPhoto } from '../logic/photoApi';
import { imageItems, KIND_LABEL, linkToMedicine, removeImages } from '../logic/photoMemory';
import { clockText, dateKey } from '../logic/time';
import type { ImageRecord } from '../store/types';
import type { App } from '../useSaathi';
import { Section, useToast } from './shared';
import StoredPhoto from './StoredPhoto';

const STATUS = { pending: ['pending', 'Not checked yet'], approved: ['taken', 'Confirmed'], rejected: ['missed', 'Rejected'] } as const;
const FIELD_LABEL: Record<string, string> = {
  name: 'Name', strength: 'Strength', appearance: 'Looks', expiry: 'Expiry', date: 'Date', values: 'Values', items: 'Items', printedInstructions: 'Printed instructions',
};

function Note({ record }: { record: ImageRecord }) {
  const [style, label] = STATUS[record.status];
  return (
    <div>
      <strong>{KIND_LABEL[record.kind]}</strong> <span className={`status ${style}`}>{label}</span>
      <div>{record.description}</div>
      {Object.entries(record.fields).map(([k, v]) => <div key={k} className="muted">{FIELD_LABEL[k] ?? k}: {v}</div>)}
      <div className="muted">Version {record.version} · {dateKey(record.capturedAt)}, {clockText(record.capturedAt)}</div>
    </div>
  );
}

/** The family's view of photo notes: the original, what was read, older versions, and delete. */
export default function PhotoMemory({ app }: { app: App }) {
  const status = usePhotoStatus();
  const items = imageItems(app.db.get('image'));
  const [toast, showToast] = useToast(4000);

  const remove = async (records: ImageRecord[], what: string) => {
    if (!window.confirm(`Delete ${what}? The original picture and its note are removed for good.`)) return;
    const done: string[] = [];
    for (const r of records) if (await deleteStoredPhoto(r.blobId)) done.push(r.id);
    if (done.length) removeImages(app.db, done);
    showToast(done.length === records.length ? 'Deleted.' : 'Could not delete the original from the server, so its note was kept. Please try again.');
  };

  return (
    <Section title="Photos" id="photos" fold>
      {status?.storage === 'off' && (
        <p className="banner warn">
          {status.reason === 'bad_key'
            ? 'Photo memory is off: the server’s PHOTO_ENCRYPTION_KEY is not a valid 32-byte key.'
            : 'Photo memory is off: this server has no photo storage. Whoever runs it can set PHOTO_STORE_DIR to turn it on.'}
        </p>
      )}
      {status?.storage === 'on' && (
        <>
          <p className="muted">
            Originals are kept on the server{status.encrypted ? ', encrypted' : ''}; this phone keeps only the short notes. There is no login, so do not store real patient documents on a public server.
          </p>
          <AddPhoto app={app} />
        </>
      )}
      {!items.length && <p className="muted">No photos yet.</p>}
      <ul className="list">
        {items.map(({ current, versions }) => {
          const older = versions.filter((v) => v.id !== current.id);
          return (
            <li key={current.id}>
              <div className="approval-body">
                <StoredPhoto blobId={current.blobId} className="photo-thumb-sm" alt={`${KIND_LABEL[current.kind]} photo`} link />
                <Note record={current} />
              </div>
              <label className="proof-for">
                Proof for{' '}
                <select value={current.medicineId ?? ''} onChange={(e) => { linkToMedicine(app.db, current.id, e.target.value || undefined); showToast(e.target.value ? `Linked to ${app.saathi.medName(e.target.value)}` : 'Unlinked'); }}>
                  <option value="">no medicine</option>
                  {app.saathi.p.medicines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => remove(versions, versions.length > 1 ? `this item and all ${versions.length} versions` : 'this photo')}>Delete</button>
              {older.length > 0 && (
                <details className="photo-history">
                  <summary>Other versions ({older.length})</summary>
                  {older.map((v) => (
                    <div key={v.id} className="approval-body">
                      <StoredPhoto blobId={v.blobId} className="photo-thumb-sm" alt={`Version ${v.version}`} link />
                      <Note record={v} />
                      <button type="button" onClick={() => remove([v], `version ${v.version}`)}>Delete</button>
                    </div>
                  ))}
                </details>
              )}
            </li>
          );
        })}
      </ul>
      {toast}
    </Section>
  );
}
