import { describe, expect, it, vi } from 'vitest';
import { callPhotoLlm, MAX_PHOTO_BYTES, parsePhotoReply, sanitizePhotoRequest } from '../../../server/llm';
import { consolidate } from '../logic/consolidation';
import { diffHealthChanges, healthMemoryItems, syncHealthBeliefs } from '../logic/healthMemory';
import { parseClientPhotoResponse } from '../logic/photoRead';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { blankTables, seedTables } from '../store/seed';
import { setup } from './harness';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('unused health fields in long-term memory and approvals', () => {
  it('keeps live values unchanged while a change heard from the elder is pending, then applies on approve', () => {
    const t = setup();
    expect(t.saathi.p.elder.hasBpMachine).toBe(false);

    t.hear('saathi, mere paas BP machine hai');
    expect(t.spoken.at(-1)).toContain('Rahul se pooch');
    expect(t.saathi.p.elder.hasBpMachine).toBe(false);
    expect(t.db.get('belief').find((b) => b.key === 'health.bpMachine')?.value).toBe('no');

    const pending = t.db.get('approval').filter((a) => a.status === 'pending' && a.kind === 'health');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ field: 'hasBpMachine', source: 'elder', fromValue: 'No', toValue: 'Yes' });

    const beforeVersions = t.db.history('protected_item').length;
    t.saathi.decideApproval(pending[0].id, true);
    expect(t.saathi.p.elder.hasBpMachine).toBe(true);
    expect(t.db.get('belief').find((b) => b.key === 'health.bpMachine')).toMatchObject({ value: 'yes', source: 'elder', date: t.today });
    expect(t.db.history('protected_item').length).toBeGreaterThan(beforeVersions);
  });

  it('keeps the old value when a pending change is rejected', () => {
    const t = setup();
    t.hear('saathi, doctor ne kaha khichdi kha sakti hoon');
    expect(t.saathi.p.elder.allowed).toEqual(['dal', 'roti', 'sabzi', 'dahi']);

    // While pending, voice answers only with the approved list.
    t.hear('saathi, what foods can I eat?');
    expect(t.spoken.at(-1)).toContain('dal, roti, sabzi, dahi');
    expect(t.spoken.at(-1)).not.toContain('khichdi');

    const pending = t.db.get('approval').find((a) => a.status === 'pending' && a.field === 'allowed')!;
    t.saathi.decideApproval(pending.id, false);

    expect(t.db.get('approval').find((a) => a.id === pending.id)?.status).toBe('rejected');
    expect(t.saathi.p.elder.allowed).toEqual(['dal', 'roti', 'sabzi', 'dahi']);
    expect(t.db.get('belief').find((b) => b.key === 'health.allowed')?.value).toBe('dal, roti, sabzi, dahi');
  });

  it('applies approved allowed-food updates and still routes specific food questions to the family', () => {
    const t = setup();
    t.hear('saathi, doctor allowed khichdi');
    const pending = t.db.get('approval').find((a) => a.status === 'pending' && a.field === 'allowed')!;
    t.saathi.decideApproval(pending.id, true);

    t.hear('saathi, main kya kha sakti hoon?');
    expect(t.spoken.at(-1)).toContain('dal, roti, sabzi, dahi, khichdi');

    // Asking about a specific food must still ask the family, never approve or guess.
    t.hear('saathi, kya main aam kha sakti hoon?');
    expect(t.spoken.at(-1)).toBe('Yeh sawaal main Rahul se poochti hoon. Woh aapko batayenge.');
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });
  });

  it('logs a BP reading without interpretation only when hasBpMachine is approved', () => {
    const t = setup();
    t.hear('saathi, mera BP 120/80 hai');
    expect(t.db.get('episode').some((e) => e.text.includes('BP reading 120/80'))).toBe(false);

    t.hear('saathi, mere paas BP machine hai');
    const pending = t.db.get('approval').find((a) => a.status === 'pending' && a.field === 'hasBpMachine')!;
    t.saathi.decideApproval(pending.id, true);

    t.hear('saathi, mera BP 120/80 hai');
    expect(t.db.get('episode').some((e) => e.text === 'BP reading 120/80')).toBe(true);
    expect(t.spoken.at(-1)).not.toMatch(/normal|high|low|good|bad|theek/i);

    // Asking for interpretation still goes to the family.
    t.hear('saathi, kya mera BP normal hai?');
    expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });
  });

  it('keeps AI photo suggestions pending until approved and never alters medicines or schedules', () => {
    const t = setup();
    const medsBefore = JSON.stringify(t.saathi.p.medicines);
    const created = t.saathi.proposeAiPhotoChanges('proof-1', {
      kind: 'proof',
      allowedFoods: ['oats'],
      avoidFoods: ['pickles'],
      conditions: ['hypertension'],
      allergies: [],
      hasBpMachine: true,
      medicineSuggestions: [{ name: 'Aspirin', description: 'small white', scheduleNote: 'after lunch' }],
      notes: 'Discharge summary',
    });

    expect(created).toHaveLength(2);
    // Live values and medicines must remain unchanged while pending.
    expect(t.saathi.p.elder.allowed).toEqual(['dal', 'roti', 'sabzi', 'dahi']);
    expect(t.saathi.p.elder.hasBpMachine).toBe(false);
    expect(JSON.stringify(t.saathi.p.medicines)).toBe(medsBefore);

    // Reject one, approve the other.
    const foodApproval = created.find((a) => a.field === 'allowed')!;
    const bpApproval = created.find((a) => a.field === 'hasBpMachine')!;
    t.saathi.decideApproval(foodApproval.id, false);
    t.saathi.decideApproval(bpApproval.id, true);

    expect(t.saathi.p.elder.allowed).toEqual(['dal', 'roti', 'sabzi', 'dahi']);
    expect(t.saathi.p.elder.hasBpMachine).toBe(true);
    expect(t.db.get('belief').find((b) => b.key === 'health.bpMachine')?.source).toBe('ai');
    expect(JSON.stringify(t.saathi.p.medicines)).toBe(medsBefore);
  });

  it('diffs health changes for inline confirm and loads legacy stored data without optional fields', () => {
    const now = atTime('2026-11-29', '10:00');
    const legacy = blankTables(now);
    delete legacy.protected_item.elder.allowed;
    delete legacy.protected_item.elder.hasBpMachine;
    delete legacy.protected_item.elder.proofPhotoIds;
    delete legacy.protected_item.prescriptionPhotoId;

    const storage = memoryStorage();
    storage.setItem('sehat.protected_item', JSON.stringify([{ version: 1, ts: now, by: 'family', data: legacy.protected_item }]));
    const db = new Db(storage, () => blankTables(now));
    const loaded = db.get('protected_item');
    expect(healthMemoryItems(loaded).find((i) => i.key === 'health.bpMachine')?.displayValue).toBe('No');

    const edited = structuredClone(seedTables(now).protected_item);
    edited.elder.allowed = ['dal', 'roti'];
    edited.elder.hasBpMachine = true;
    edited.prescriptionPhotoId = 'rx-1';
    const diffs = diffHealthChanges(seedTables(now).protected_item, edited);
    expect(diffs.map((d) => d.field)).toEqual(['allowed', 'hasBpMachine', 'prescriptionPhotoId']);

    // Nightly consolidation preserves health.* beliefs.
    const beliefs = syncHealthBeliefs(edited, [], 'family', now);
    const consolidated = consolidate({ episodes: [], beliefs, transcripts: [], learningStart: '2026-10-01', now });
    expect(consolidated.beliefs.find((b) => b.key === 'health.bpMachine')).toMatchObject({ value: 'yes', source: 'family' });
  });
});

describe('AI photo reading validation and safety', () => {
  it('validates image type and size in sanitizePhotoRequest', () => {
    expect(sanitizePhotoRequest({ kind: 'proof', dataUrl: TINY_PNG_DATA_URL })).not.toBeNull();
    expect(sanitizePhotoRequest({ kind: 'unknown', dataUrl: TINY_PNG_DATA_URL })).toBeNull();
    expect(sanitizePhotoRequest({ kind: 'proof', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).toBeNull();
    expect(sanitizePhotoRequest({ kind: 'proof', dataUrl: 'data:text/plain;base64,aGVsbG8=' })).toBeNull();
    expect(sanitizePhotoRequest({ kind: 'proof', dataUrl: 'not-a-data-url' })).toBeNull();

    const oversized = `data:image/jpeg;base64,${'A'.repeat(Math.ceil((MAX_PHOTO_BYTES + 100) * 4 / 3))}`;
    expect(sanitizePhotoRequest({ kind: 'prescription', dataUrl: oversized })).toBeNull();
  });

  it('rejects AI photo replies with unexpected shapes', () => {
    const valid = JSON.stringify({
      allowedFoods: ['khichdi'],
      avoidFoods: ['sweets'],
      conditions: ['diabetes'],
      allergies: [],
      hasBpMachine: false,
      medicineSuggestions: [{ name: 'Metformin', description: 'white tablet', scheduleNote: 'morning' }],
      notes: 'Clear prescription',
    });
    expect(parsePhotoReply(valid, 'prescription')).toMatchObject({
      kind: 'prescription',
      allowedFoods: ['khichdi'],
      hasBpMachine: false,
    });

    const unexpectedShapes = [
      'plain text not json',
      '[]',
      '{}',
      '{"reply":"ok","action":"none","params":{}}',
      '{"allowedFoods":["dal"],"unexpectedKey":true}',
      '{"allowedFoods":"dal"}',
      '{"allowedFoods":[123]}',
      '{"hasBpMachine":"yes"}',
      '{"notes":42}',
      '{"medicineSuggestions":[{"name":"BP","extra":"bad"}]}',
      '{"medicineSuggestions":[{"name":"","description":""}]}',
    ];
    for (const bad of unexpectedShapes) {
      expect(parsePhotoReply(bad, 'proof')).toBeNull();
    }

    expect(parseClientPhotoResponse({ status: 'ok', extracted: { unexpected: 1 } }, 'proof')).toEqual({ status: 'error' });
    expect(parseClientPhotoResponse({ status: 'ok', extracted: { allowedFoods: 'dal', avoidFoods: [], conditions: [], allergies: [], hasBpMachine: null, medicineSuggestions: [], notes: '' } }, 'proof')).toEqual({ status: 'error' });
  });

  it('never logs image data or extracted text and returns null on failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const req = sanitizePhotoRequest({ kind: 'tablet', dataUrl: TINY_PNG_DATA_URL })!;
    const config = { provider: 'anthropic' as const, key: 'k', model: 'm' };

    expect(await callPhotoLlm(config, req, async () => new Response('sensitive-secret-text', { status: 500 }))).toBeNull();
    expect(await callPhotoLlm(config, req, async () => { throw new Error('network error'); })).toBeNull();

    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).not.toContain(TINY_PNG_DATA_URL);
    expect(logged).not.toContain('sensitive-secret-text');
    warn.mockRestore();
  });
});
