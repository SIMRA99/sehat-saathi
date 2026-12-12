import { useRef, useState } from 'react';
import { backupFile, readBackup, type JoinResult } from '../logic/cloudSync';
import { clockText, dateKey } from '../logic/time';
import type { TableName, Tables } from '../store/types';
import type { App } from '../useSaathi';
import { Section, useToast } from './shared';

const JOIN_ERROR: Record<Exclude<JoinResult, 'ok'>, string> = {
  bad_code: 'That does not look like a family code. It has 20 letters and numbers, like K7QF2-MZP9X-4HDA8-WN3CE.',
  not_found: 'No saved records were found for that code. Please check it and try again.',
  offline: 'Could not reach the server. Please check the internet and try again.',
};

/** Enter the family code on a new phone to load the same records. */
export function JoinFamily({ app, onJoined, compact = false }: { app: App; onJoined?(): void; compact?: boolean }) {
  const [open, setOpen] = useState(!compact);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!app.cloud.available) return null;
  if (!open) return <button type="button" className="linkish" onClick={() => setOpen(true)}>Already registered on another phone? Use your family code</button>;
  const join = async () => {
    if (app.saathi.p.activated && !window.confirm(`This replaces everything on this phone (${app.saathi.p.elder.name}) with the records saved under that code. Continue?`)) return;
    setBusy(true); setError('');
    const r = await app.cloud.join(code);
    setBusy(false);
    if (r === 'ok') { setCode(''); onJoined?.(); } else setError(JOIN_ERROR[r]);
  };
  return (
    <form className="join-family" onSubmit={(e) => { e.preventDefault(); void join(); }}>
      <label htmlFor="family-code">Family code</label>
      <div className="row">
        <input id="family-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        <button type="submit" className="primary" disabled={busy || !code.trim()}>{busy ? 'Opening…' : 'Open records'}</button>
      </div>
      {error && <p className="banner warn" role="alert">{error}</p>}
    </form>
  );
}

/** The family's view: is it saved, the code for another phone, and a backup file to keep. */
export default function CloudSave({ app }: { app: App }) {
  const { cloud, db } = app;
  const [show, setShow] = useState(false);
  const [toast, showToast] = useToast(4000);
  const file = useRef<HTMLInputElement>(null);
  const status = !cloud.available ? 'This server has no database, so records are kept on this phone only.'
    : !cloud.on ? 'Not saved online yet. Records are only on this phone.'
      : cloud.status === 'saving' ? 'Saving…'
        : cloud.status === 'offline' ? 'Offline: changes are kept on this phone and saved when the internet is back.'
          : cloud.status === 'error' ? 'Saving failed. Records are still on this phone; please try again.'
            : cloud.lastSaved ? `Saved online, encrypted · ${dateKey(cloud.lastSaved)} ${clockText(cloud.lastSaved)}` : 'Saved online, encrypted.';

  const download = () => {
    const { name, text } = backupFile(db);
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Backup downloaded. Keep it private: it has health details.');
  };
  const restore = async (f: File | undefined) => {
    if (!f) return;
    const tables = readBackup(await f.text());
    if (!tables) return showToast('That file is not a Sehat Saathi backup.');
    if (!window.confirm('Replace everything on this phone with this backup?')) return;
    app.saathi.forget();
    const now = Date.now();
    for (const t of Object.keys(tables) as TableName[]) db.importTable(t, tables[t]!.data as Tables[typeof t], now);
    showToast('Backup restored.');
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(cloud.code ?? ''); showToast('Family code copied.'); } catch { setShow(true); }
  };

  return (
    <Section title="Backup & sync" id="backup" fold extra={<span className={`status ${cloud.on && cloud.status === 'saved' ? 'taken' : 'pending'}`}>{cloud.on ? (cloud.status === 'saved' ? 'Saved' : cloud.status === 'saving' ? 'Saving' : 'Not saved') : 'This phone only'}</span>}>
      <p className="muted" role="status">{status}</p>
      {cloud.available && !cloud.on && (
        <>
          <p>Save everything online, encrypted, so it survives a lost phone and can be opened on another phone with a family code.</p>
          <button type="button" className="primary" onClick={() => void cloud.turnOn().then(() => setShow(true), () => showToast('Could not save. Please try again.'))}>Save online</button>
        </>
      )}
      {cloud.on && cloud.code && (
        <div className="family-code">
          <p><strong>Family code.</strong> Enter it on another phone to open the same records. Write it down: without it the saved records cannot be opened, not even by us.</p>
          <div className="row">
            <code aria-label="Family code">{show ? cloud.code : '•••••-•••••-•••••-•••••'}</code>
            <button type="button" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
            <button type="button" onClick={() => void copy()}>Copy</button>
          </div>
          <div className="row">
            <button type="button" onClick={() => void cloud.flush()}>Save now</button>
            <button type="button" className="ghost" onClick={() => { if (window.confirm('Stop saving online and delete the online copy? Records stay on this phone.')) void cloud.turnOff(true); }}>Stop and delete online copy</button>
          </div>
        </div>
      )}
      {cloud.available && !cloud.on && <JoinFamily app={app} compact />}
      <h3>Backup file</h3>
      <p className="muted">A file with everything on this phone, to keep somewhere safe. Original photos are not in it, only their notes.</p>
      <div className="row">
        <button type="button" onClick={download}>Download backup</button>
        <button type="button" onClick={() => file.current?.click()}>Restore from backup</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {toast}
    </Section>
  );
}
