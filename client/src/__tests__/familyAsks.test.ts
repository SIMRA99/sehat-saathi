import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { registerCalls, guardianBrief } from '../../../server/calls';
import { familyBrief, FamilyBriefSender } from '../logic/familyBrief';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

const ENV = {
  CALL_FAMILY_NUMBER: '+919000000000', CALL_GUARDIAN_NUMBER: '+919000000003',
  PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com',
  LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model',
};
const llmReply = (reply: string) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply, end: false }) } }] }), { status: 200 });
const form = (fields: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
const json = (body: object) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function withServer(fetchImpl: ReturnType<typeof vi.fn>, run: (base: string) => Promise<void>) {
  const app = express();
  registerCalls(app, { env: ENV, fetchImpl, now: Date.now });
  const server = app.listen(0);
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); }
}

describe("today's record in words", () => {
  it('counts what is confirmed and names each dose with its state', () => {
    const db = new Db(memoryStorage(), () => demoTables(Date.now()));
    const p = db.get('protected_item');
    const doses = db.get('dose');
    const now = Date.now();
    const b = familyBrief(p, doses, now);
    expect(b.elder).toBeTruthy();
    expect(b.family).toBe(p.contacts.family.name);
    expect(b.today).toMatch(/^(\d+ doses are scheduled today and \d+ (is|are) confirmed taken\.|No doses are scheduled today\.)/);
    expect(b.today).not.toMatch(/undefined|NaN/);
  });

  it('sends only when the record changes, or after five minutes', () => {
    const post = vi.fn();
    const s = new FamilyBriefSender(post);
    const b = { elder: 'Amma', family: 'Rahul', today: '2 doses are scheduled today and 1 is confirmed taken.' };
    expect(s.offer(b, 0)).toBe(true);
    expect(s.offer({ ...b }, 1000)).toBe(false);
    expect(s.offer({ ...b, today: 'changed' }, 2000)).toBe(true);
    expect(s.offer({ ...b, today: 'changed' }, 2000 + 5 * 60_000)).toBe(true);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('sends again when only the voice changes', () => {
    const post = vi.fn();
    const s = new FamilyBriefSender(post);
    const b = { elder: 'Amma', family: 'Rahul', today: 'No doses are scheduled today.', voice: 'female' as const };
    expect(s.offer(b, 0)).toBe(true);
    expect(s.offer({ ...b }, 1000)).toBe(false);
    expect(s.offer({ ...b, voice: 'male' }, 2000)).toBe(true);
    expect(post).toHaveBeenLastCalledWith({ ...b, voice: 'male' });
  });

  it('says plainly when there is no record, or only an old one', () => {
    expect(guardianBrief(null, 0).details).toContain("has not sent today's record");
    const old = guardianBrief({ elder: 'Amma', family: 'Rahul', today: 'x', at: 0 }, 13 * 60 * 60_000);
    expect(old.details).toContain("has not sent today's record");
    expect(guardianBrief({ elder: 'Amma', family: 'Rahul', today: 'One dose.', at: 0 }, 3 * 60_000).details).toContain('3 minutes ago');
  });
});

describe('the family phones Saathi and asks about today', () => {
  const RECORD = { elder: 'Amma', family: 'Rahul', today: '3 doses are scheduled today and 2 are confirmed taken. BP tablet, due 9:00 am: confirmed taken at 9:20 am.' };

  it('tells the saved family number from the record the app sent, and nobody else', async () => {
    const fetchImpl = vi.fn(async () => llmReply('Amma has confirmed two of her three doses today.'));
    await withServer(fetchImpl, async (base) => {
      expect((await fetch(`${base}/api/family-brief`, json(RECORD))).status).toBe(200);

      const opening = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000000' }))).text();
      expect(opening).toContain('Hello Rahul, this is Saathi.');
      expect(opening).toContain('You can ask me about Amma&apos;s medicines today.');
      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      const answer = await (await fetch(`${base}${turnPath}`, form({ Speech: 'has Amma taken her medicines three times today' }))).text();
      expect(answer).toContain('Amma has confirmed two of her three doses today.');
      expect(answer).toContain('<GetInput');
      const sent = JSON.parse((fetchImpl.mock.calls.at(-1) as unknown as [string, { body: string }])[1].body);
      expect(sent.messages[0].content).toContain('You are NOT talking to Amma');
      expect(sent.messages[0].content).toContain('2 are confirmed taken');
      expect(sent.messages[0].content).toContain('Saathi did not see it');

      // Another number is talked to as the elder and is not given the record.
      const stranger = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000009' }))).text();
      expect(stranger).toContain('You can ask me about your medicines, or just talk.');
      const strangerTurn = new URL(/action="([^"]+)"/.exec(stranger)![1]).pathname;
      await fetch(`${base}${strangerTurn}`, form({ Speech: 'what did Amma take today' }));
      const told = JSON.parse((fetchImpl.mock.calls.at(-1) as unknown as [string, { body: string }])[1].body);
      expect(told.messages[0].content).not.toContain('confirmed taken at 9:20');
    });
  });

  it('the guardian number is told too; without the AI the record itself is read out; emergency words ring nobody', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
    await withServer(fetchImpl, async (base) => {
      await fetch(`${base}/api/family-brief`, json(RECORD));
      const opening = await (await fetch(`${base}/voice/incoming`, form({ From: '+91 90000 00003' }))).text();
      expect(opening).toContain('Amma&apos;s medicines today');
      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      const answer = await (await fetch(`${base}${turnPath}`, form({ Speech: 'did she have chest pain today' }))).text();
      expect(answer).toContain('3 doses are scheduled today and 2 are confirmed taken');
      expect(fetchImpl.mock.calls.some((c) => String((c as unknown[])[0]).includes('plivo.com'))).toBe(false);
    });
  });

  it('a saved contact who speaks of their own emergency gets the other contact rung, never their own phone', async () => {
    for (const [caller, other] of [['+919000000000', '+919000000003'], ['+919000000003', '+919000000000']]) {
      const fetchImpl = vi.fn(async (url: unknown) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : new Response('{}', { status: 500 })));
      await withServer(fetchImpl, async (base) => {
        const opening = await (await fetch(`${base}/voice/incoming`, form({ From: caller }))).text();
        const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
        const answer = await (await fetch(`${base}${turnPath}`, form({ Speech: 'I have chest pain' }))).text();
        expect(answer).toContain('Please call 112 now.');
        expect(answer).toContain('I have placed a phone call to your family.');
        const rings = fetchImpl.mock.calls.filter((c) => String((c as unknown[])[0]).includes('plivo.com'));
        expect(rings).toHaveLength(1);
        expect(JSON.parse(((rings[0] as unknown[])[1] as { body: string }).body).to).toBe(other);
      });
    }
  });

  it('with a backup number, the family phone and the backup phone each get the other rung; the app never rings the backup', async () => {
    const BACKUP = '+919000000005';
    for (const [caller, other] of [[ENV.CALL_FAMILY_NUMBER, BACKUP], [BACKUP, ENV.CALL_FAMILY_NUMBER]]) {
      const fetchImpl = vi.fn(async (url: unknown) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : new Response('{}', { status: 500 })));
      const app = express();
      registerCalls(app, { env: { ...ENV, CALL_GUARDIAN_NUMBER: undefined, CALL_BACKUP_NUMBER: BACKUP }, fetchImpl, now: Date.now });
      const server = app.listen(0);
      try {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const opening = await (await fetch(`${base}/voice/incoming`, form({ From: caller }))).text();
        // The backup number is talked to like any caller; only the saved family number is told today's record.
        expect(opening.includes('medicines today') || opening.includes('has not sent')).toBe(caller === ENV.CALL_FAMILY_NUMBER);
        const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
        await (await fetch(`${base}${turnPath}`, form({ Speech: 'I have chest pain' }))).text();
        const rings = fetchImpl.mock.calls.filter((c) => String((c as unknown[])[0]).includes('plivo.com'));
        expect(rings).toHaveLength(1);
        expect(JSON.parse(((rings[0] as unknown[])[1] as { body: string }).body).to).toBe(other);
        expect(await (await fetch(`${base}/api/call`, json({ role: 'backup', name: 'Amma' }))).status).toBe(400);
      } finally { server.close(); }
    }
  });

  it('family, an always-rung second contact and a backup: everyone except the caller is rung, the backup only in place of the family phone', async () => {
    const BACKUP = '+919000000005';
    const [FAMILY, ALWAYS] = [ENV.CALL_FAMILY_NUMBER, ENV.CALL_GUARDIAN_NUMBER];
    for (const [caller, expected] of [[BACKUP, [FAMILY, ALWAYS]], [FAMILY, [ALWAYS, BACKUP]], ['+919000000009', [FAMILY, ALWAYS]]] as Array<[string, string[]]>) {
      const fetchImpl = vi.fn(async (url: unknown) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : new Response('{}', { status: 500 })));
      const app = express();
      registerCalls(app, { env: { ...ENV, CALL_BACKUP_NUMBER: BACKUP }, fetchImpl, now: Date.now });
      const server = app.listen(0);
      try {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const opening = await (await fetch(`${base}/voice/incoming`, form({ From: caller }))).text();
        const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
        await (await fetch(`${base}${turnPath}`, form({ Speech: 'I have chest pain' }))).text();
        const to = fetchImpl.mock.calls.filter((c) => String((c as unknown[])[0]).includes('plivo.com')).map((c) => JSON.parse(((c as unknown[])[1] as { body: string }).body).to).sort();
        expect(to).toEqual([...expected].sort());
      } finally { server.close(); }
    }
  });

  it('one person saved as both contacts is rung once by the app, and not at all on their own call', async () => {
    const fetchImpl = vi.fn(async (url: unknown) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : new Response('{}', { status: 500 })));
    const app = express();
    registerCalls(app, { env: { ...ENV, CALL_GUARDIAN_NUMBER: ENV.CALL_FAMILY_NUMBER }, fetchImpl, now: Date.now });
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const opening = await (await fetch(`${base}/voice/incoming`, form({ From: ENV.CALL_FAMILY_NUMBER }))).text();
      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      const answer = await (await fetch(`${base}${turnPath}`, form({ Speech: 'I have chest pain' }))).text();
      expect(answer).toContain('Please tell your family as well.');
      expect(fetchImpl.mock.calls.some((c) => String((c as unknown[])[0]).includes('plivo.com'))).toBe(false);
      const second = await (await fetch(`${base}/api/call`, { ...json({ role: 'guardian', name: 'Amma' }), headers: { 'content-type': 'application/json', origin: base } })).json();
      expect(second).toEqual({ status: 'not_set' });
    } finally { server.close(); }
  });

  it('refuses an empty record and keeps markup out of it', async () => {
    await withServer(vi.fn(), async (base) => {
      expect((await fetch(`${base}/api/family-brief`, json({ elder: 'Amma' }))).status).toBe(400);
      await fetch(`${base}/api/family-brief`, json({ ...RECORD, today: 'One <Hangup/> dose.' }));
      const opening = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000000' }))).text();
      expect(opening).not.toContain('<Hangup/>');
    });
  });
});
