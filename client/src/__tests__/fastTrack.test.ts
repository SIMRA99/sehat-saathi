import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { anchorFor, FtStore, ftOpeningXml, ftTurn, indianMobile, QUESTION_COUNT, rawProfile, registerFastTrack, sanitizeProfile } from '../../../server/fastTrack';
import { indianMobile as clientMobile, profileToDraft, purposeOf, signatureOk, type FastTrackProfile } from '../logic/fastTrack';
import { activationProblems, blankTables } from '../store/seed';

// Fictional test data only.
const ENV = {
  PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com',
  LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model',
};
const PROFILE = {
  caller: { name: 'Test Kumar', relation: 'son' },
  elder: { name: 'Test Devi', addressAs: 'Amma', age: 74, language: 'hi-IN', gender: 'female', address: '1 Test Lane, Testnagar', conditions: ['high BP'], allergies: [] },
  medicines: [{ name: 'Amlodipine', description: 'small white round tablet', purpose: 'BP', times: [{ time: '09:00', anchor: 'breakfast' }] }],
};
const llmJson = (data: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) } }] }), { status: 200 });
const form = (speech: string) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ Speech: speech }).toString() });
const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function withServer(env: Record<string, string>, fetchImpl: ReturnType<typeof vi.fn>, run: (base: string) => Promise<void>) {
  const app = express();
  registerFastTrack(app, { env, fetchImpl, now: Date.now });
  const server = app.listen(0);
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); }
}

describe('fast-track registration call (server)', () => {
  it('accepts only Indian mobile numbers', () => {
    expect(indianMobile('98765 43210')).toBe('+919876543210');
    expect(indianMobile('+91-98765-43210')).toBe('+919876543210');
    expect(indianMobile('09876543210')).toBe('+919876543210');
    expect(indianMobile('112')).toBeUndefined();
    expect(indianMobile('+14155550100')).toBeUndefined();
    expect(indianMobile('5876543210')).toBeUndefined();
    expect(clientMobile('98765 43210')).toBe('+919876543210');
  });

  it('asks every must-have question in order, and keeps asking for medicines until they say no', () => {
    const store = new FtStore(Date.now);
    const { token, session: s } = store.add('+919876543210', 'hi');
    const opening = ftOpeningXml(s, token, 'https://x.example');
    expect(opening).toContain('आपका नाम क्या है');
    expect(opening).toMatch(/<GetInput action="https:\/\/x\.example\/voice\/fasttrack\/turn\/[\w-]+"/);
    expect(opening).toContain('<Redirect');
    const say = (t: string) => ftTurn(s, token, 'https://x.example', t);
    expect(say('Test Kumar, main beta hoon').xml).toContain('पूरा नाम');
    expect(say('Test Devi').xml).toContain('किस नाम से बुलाए');
    expect(say('Amma').xml).toContain('उम्र');
    expect(say('74, Hindi').xml).toContain('पता');
    expect(say('1 Test Lane').xml).toContain('पहली दवाई');
    expect(say('Amlodipine, chhoti safed goli, subah 9 baje').xml).toContain('और कोई दवाई');
    expect(say('Metformin, lambi goli, raat ko khane ke baad').xml).toContain('और कोई दवाई');
    expect(say('बस').xml).toContain('आख़िरी सवाल');
    const end = say('BP hai, allergy nahi');
    expect(end.done).toBe(true);
    expect(end.xml).toContain('<Hangup/>');
    expect(s.status).toBe('extracting');
    expect(s.answers.map((a) => a.q)).toEqual(['caller', 'elder', 'callAs', 'age', 'address', 'medicine', 'more', 'health']);
  });

  it('asks again once after silence, then moves on', () => {
    const store = new FtStore(Date.now);
    const { token, session: s } = store.add('+919876543210', 'en');
    ftOpeningXml(s, token, 'https://x.example');
    expect(ftTurn(s, token, 'https://x.example', '').xml).toContain('did not catch that');
    const next = ftTurn(s, token, 'https://x.example', '').xml;
    expect(next).toContain('fill that in the app');
    expect(next).toContain('full name of the patient');
  });

  it('makes the AI output safe, and falls back to the words as heard', () => {
    const p = sanitizeProfile({ ...PROFILE, elder: { ...PROFILE.elder, age: 'old', language: 'fr', name: '<b>Test</b>' }, medicines: [{ name: 'X', times: [{ time: '25:00' }, { time: '21:30' }] }] })!;
    expect(p.elder.age).toBeNull();
    expect(p.elder.language).toBe('hi-IN');
    expect(p.elder.name).not.toContain('<');
    expect(p.medicines[0].times).toEqual([{ time: '21:30', anchor: 'dinner' }]);
    expect(anchorFor('06:00')).toBe('wake');
    const store = new FtStore(Date.now);
    const { session: s } = store.add('+919876543210', 'hi');
    s.answers.push({ q: 'elder', text: 'Test Devi' }, { q: 'callAs', text: 'Amma' }, { q: 'medicine', text: 'Amlodipine subah' });
    const raw = rawProfile(s);
    expect(raw.elder.name).toBe('Test Devi');
    expect(raw.elder.addressAs).toBe('Amma');
    expect(raw.medicines[0].name).toBe('Amlodipine subah');
  });

  it('places the call, runs the interview over HTTP, and hands the draft only to the poll id', async () => {
    const fetchImpl = vi.fn(async (url: string, _init: { body: string }) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : llmJson(PROFILE)));
    await withServer(ENV, fetchImpl, async (base) => {
      const start = await (await fetch(`${base}/api/fasttrack`, post({ phone: '98765 43210', lang: 'hi' }))).json();
      expect(start).toMatchObject({ status: 'ok', questions: QUESTION_COUNT });
      const call = JSON.parse(fetchImpl.mock.calls[0][1].body);
      expect(call.to).toBe('+919876543210');
      expect(call.hangup_url).toMatch(/\/voice\/fasttrack\/hangup\//);

      // The same number cannot be rung again straight away.
      expect(await (await fetch(`${base}/api/fasttrack`, post({ phone: '+919876543210' }))).json()).toEqual({ status: 'already_called' });
      expect((await fetch(`${base}/api/fasttrack`, post({ phone: '112' }))).status).toBe(400);

      expect((await (await fetch(`${base}/api/fasttrack/${start.id}`)).json()).status).toBe('calling');
      let x = await (await fetch(new URL(call.answer_url).pathname.replace(/^/, base), { method: 'POST' })).text();
      for (const said of ['Test Kumar, son', 'Test Devi', 'Amma', '74, Hindi', '1 Test Lane', 'Amlodipine, white, 9 am', 'no', 'high BP']) {
        x = await (await fetch(`${base}${new URL(/action="([^"]+)"/.exec(x)![1]).pathname}`, form(said))).text();
      }
      expect(x).toContain('<Hangup/>');
      await vi.waitFor(async () => expect((await (await fetch(`${base}/api/fasttrack/${start.id}`)).json()).status).toBe('ready'));
      const done = await (await fetch(`${base}/api/fasttrack/${start.id}`)).json();
      expect(done.profile.elder.name).toBe('Test Devi');
      expect(done.aiUsed).toBe(true);
      // The answer and turn addresses are not the poll id: Plivo's token cannot read the draft.
      expect(call.answer_url).not.toContain(start.id);
      expect((await fetch(`${base}/api/fasttrack/not-a-real-id`)).status).toBe(404);
    });
  });

  it('is off without Plivo, or with FASTTRACK_CALLS=off', async () => {
    const fetchImpl = vi.fn();
    await withServer({ ...ENV, FASTTRACK_CALLS: 'off' }, fetchImpl, async (base) => {
      expect(await (await fetch(`${base}/api/fasttrack`, post({ phone: '9876543210' }))).json()).toEqual({ status: 'not_available' });
    });
    await withServer({ LLM_PROVIDER: 'openai' }, fetchImpl, async (base) => {
      expect(await (await fetch(`${base}/api/fasttrack`, post({ phone: '9876543210' }))).json()).toEqual({ status: 'not_available' });
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('fast-track registration (app)', () => {
  it('fills the draft from the call, but never registers without the signed terms', () => {
    const base = blankTables().protected_item;
    const d = profileToDraft(base, PROFILE as FastTrackProfile, '+919876543210');
    expect(d.elder.name).toBe('Test Devi');
    expect(d.medicines[0]).toMatchObject({ name: 'Amlodipine', purpose: 'bp', schedule: [{ time: '09:00', anchor: 'breakfast' }] });
    expect(d.contacts.family).toEqual({ name: 'Test Kumar', relation: 'son', phone: '+919876543210' });
    expect(d.activated).toBe(false);
    expect(activationProblems(d)).toEqual(['Tick all three parts of the declaration']);
  });

  it('never carries terms over from an earlier draft', () => {
    const base = { ...blankTables().protected_item, declarationAccepted: true, declaration: { accurate: true, doctorReviewed: true, terms: true }, signature: { name: 'Someone', at: 1 } };
    const d = profileToDraft(base, PROFILE as FastTrackProfile, '+919876543210');
    expect(d.declarationAccepted).toBe(false);
    expect(d.signature).toBeUndefined();
  });

  it('reads the purpose and checks the signature', () => {
    expect(purposeOf('for blood pressure')).toBe('bp');
    expect(purposeOf('शुगर की')).toBe('sugar');
    expect(purposeOf('vitamin')).toBe('other');
    expect(signatureOk(' ')).toBe(false);
    expect(signatureOk('Test Kumar')).toBe(true);
  });
});
