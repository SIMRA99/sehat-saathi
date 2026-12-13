import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../server/app';
import { MemoryVaultStore } from '../../../server/vault';
import { backupFile, CloudSync, mergeSnapshots, newFamilyCode, normalizeCode, openContent, readBackup, sealContent, vaultKeys } from '../logic/cloudSync';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { blankTables, demoTables } from '../store/seed';

const NOW = atTime('2026-11-27', '12:00');
let servers: Server[] = [];
afterEach(() => { servers.forEach((s) => s.close()); servers = []; });

function start(store = new MemoryVaultStore()) {
  const app = createApp({ env: {}, vaultStore: store, clientDir: '.' });
  const server = app.listen(0);
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fetchImpl = ((url: string, init?: RequestInit) => fetch(base + url, init)) as typeof fetch;
  return { store, base, fetchImpl };
}

/** One phone: its own browser storage, records and sync. */
function phone(fetchImpl: typeof fetch, seed = () => demoTables(NOW)) {
  const storage = memoryStorage();
  const db = new Db(storage, seed);
  const cloud = new CloudSync({ db, storage, fetch: fetchImpl });
  cloud.available = true;
  return { db, cloud, storage };
}

describe('the family code', () => {
  it('is 20 characters in four groups, from letters and digits that are hard to confuse', () => {
    const code = newFamilyCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/);
    expect(new Set(Array.from({ length: 50 }, () => newFamilyCode())).size).toBe(50);
  });
  it('is accepted however it was typed', () => {
    const code = newFamilyCode();
    expect(normalizeCode(code.toLowerCase().replace(/-/g, ' '))).toBe(code);
    expect(normalizeCode('12345-ABCDE')).toBeNull();
    expect(normalizeCode('OOOOO-OOOOO-OOOOO-OOOOO')).toBeNull();
  });
});

describe('sealing', () => {
  it('opens only with the same code, and refuses anything altered', async () => {
    const code = newFamilyCode();
    const { key } = await vaultKeys(code);
    const content = { format: 1 as const, savedAt: NOW, tables: { summary: { ts: 1, data: [{ date: '2026-11-26', text: 'Amma took both medicines', generatedAt: 1 }] } } };
    const blob = await sealContent(key, content);
    expect(blob).not.toContain('Amma');
    expect(await openContent(key, blob)).toEqual(content);
    expect(await openContent((await vaultKeys(newFamilyCode())).key, blob)).toBeNull();
    const tampered = blob.slice(0, -4) + (blob.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(await openContent(key, tampered)).toBeNull();
  });
  it('looks the copy up by a hash, never by the code', async () => {
    const code = newFamilyCode();
    const { id } = await vaultKeys(code);
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(id).not.toContain(code.replace(/-/g, '').toLowerCase());
  });
});

describe('merging two phones', () => {
  it('takes the newer write of each kind of record', () => {
    const local = { dose: { ts: 20, data: 'L' }, protected_item: { ts: 5, data: 'L' }, alert: { ts: 9, data: 'L' } };
    const remote = { dose: { ts: 10, data: 'R' }, protected_item: { ts: 30, data: 'R' }, alert: { ts: 9, data: 'R' } };
    const { merged, fromRemote, localNewer } = mergeSnapshots(local, remote);
    expect(merged.dose!.data).toBe('L');
    expect(merged.protected_item!.data).toBe('R');
    expect(merged.alert!.data).toBe('L');
    expect(fromRemote).toEqual(['protected_item']);
    expect(localNewer).toBe(true);
  });
});

describe('saving online and opening on another phone', () => {
  it('opens the same records on a new phone with the code', async () => {
    const { fetchImpl, store } = start();
    const a = phone(fetchImpl);
    const code = await a.cloud.turnOn();
    expect(a.cloud.status).toBe('saved');

    const b = phone(fetchImpl, () => blankTables(NOW));
    expect(b.db.get('protected_item').elder.name).toBe('');
    expect(await b.cloud.join(code.toLowerCase())).toBe('ok');
    expect(b.db.get('protected_item').medicines.map((m) => m.name)).toEqual(['Thyroxine 50 mcg', 'Glimepiride 1 mg', 'Amlodipine 5 mg', 'Multivitamin']);
    expect(b.db.get('dose').length).toBe(a.db.get('dose').length);

    // What the server holds is sealed: no names, medicines or numbers in it.
    const { id } = await vaultKeys(code);
    const held = (await store.get(id))!.blob;
    for (const secret of ['Amma', 'Amlodipine', 'Rahul', 'penicillin', '+91']) expect(held).not.toContain(secret);
  });

  it('brings each phone the other one’s changes', async () => {
    const { fetchImpl } = start();
    const amma = phone(fetchImpl);
    const code = await amma.cloud.turnOn();
    const son = phone(fetchImpl, () => blankTables(NOW));
    await son.cloud.join(code);

    // The son edits a medicine; a little later Amma's phone logs an alert.
    son.db.update('protected_item', (p) => { p.medicines[0].storage = 'fridge ke upar'; }, 'family');
    await son.cloud.flush();
    await new Promise((r) => setTimeout(r, 5));
    amma.db.update('alert', (al) => [...al, { id: 'new-alert', ts: NOW, severity: 'info', title: 'Test alert', message: '', acknowledged: false }]);
    await amma.cloud.flush(); // conflicts with the son's save, merges, saves again

    expect(amma.db.get('protected_item').medicines[0].storage).toBe('fridge ke upar');
    await son.cloud.check();
    expect(son.db.get('alert').some((x) => x.id === 'new-alert')).toBe(true);
    expect(son.db.get('protected_item').medicines[0].storage).toBe('fridge ke upar');
  });

  it('says so for a wrong code, and changes nothing', async () => {
    const { fetchImpl } = start();
    const b = phone(fetchImpl);
    expect(await b.cloud.join(newFamilyCode())).toBe('not_found');
    expect(await b.cloud.join('hello')).toBe('bad_code');
    expect(b.cloud.on).toBe(false);
    expect(b.db.get('protected_item').elder.name).toBe('Amma');
  });

  it('keeps working offline and reports it', async () => {
    const down = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const a = phone(down);
    await a.cloud.turnOn();
    expect(a.cloud.status).toBe('offline');
    expect(a.cloud.on).toBe(true);
  });

  it('can delete the online copy', async () => {
    const { fetchImpl, store } = start();
    const a = phone(fetchImpl);
    const code = await a.cloud.turnOn();
    await a.cloud.turnOff(true);
    expect(await store.get((await vaultKeys(code)).id)).toBeNull();
    expect(a.cloud.on).toBe(false);
  });
});

describe('the vault routes', () => {
  it('refuses bad ids and bad bodies, and a save that is not based on the latest version', async () => {
    const { base } = start();
    const id = 'a'.repeat(64);
    const put = (body: unknown, path = id) => fetch(`${base}/api/vault/${path}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await put({ base: 0, blob: 'v1z.AAAA.BBBB' }, 'not-an-id')).status).toBe(400);
    expect((await put({ base: 0, blob: 'plain text' })).status).toBe(400);
    expect((await put({ base: -1, blob: 'v1z.AAAA.BBBB' })).status).toBe(400);
    expect((await put({ base: 0, blob: 'v1z.AAAA.BBBB' })).status).toBe(200);
    expect((await put({ base: 0, blob: 'v1z.AAAA.CCCC' })).status).toBe(409);
    expect((await put({ base: 1, blob: 'v1z.AAAA.CCCC' })).status).toBe(200);
    expect(await (await fetch(`${base}/api/vault/${id}/version`)).json()).toMatchObject({ status: 'ok', version: 2 });
    expect((await fetch(`${base}/api/vault/${id}`, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });
  it('is off, and says so, without a database', async () => {
    const app = createApp({ env: {}, clientDir: '.' });
    const server = app.listen(0);
    servers.push(server);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/api/vault/${'a'.repeat(64)}`)).status).toBe(503);
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ cloud: false });
  });
});

describe('backup file', () => {
  it('round-trips everything on the phone', () => {
    const db = new Db(memoryStorage(), () => demoTables(NOW));
    const { name, text } = backupFile(db, NOW);
    expect(name).toBe('sehat-saathi-amma-2026-11-27.json');
    const tables = readBackup(text)!;
    expect((tables.protected_item!.data as { elder: { name: string } }).elder.name).toBe('Amma');
    expect(readBackup('{"hello":1}')).toBeNull();
  });
});
