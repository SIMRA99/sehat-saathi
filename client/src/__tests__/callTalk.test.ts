import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { escapeXml, parseTalkReply, sanitizeBrief, talkSystemPrompt, TalkStore, openingXml, reportedProblem, talkTurn } from '../../../server/callTalk';
import { registerCalls } from '../../../server/calls';
import { Saathi } from '../logic/engine';
import type { CallBrief, PhoneCall } from '../logic/phone';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';

const PLIVO = {
  CALL_FAMILY_NUMBER: '+919000000000', CALL_HELPLINE_NUMBER: '+919000000001',
  PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com',
  LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model',
};
const BRIEF: CallBrief = {
  recipient: 'Rahul', relation: 'son', elder: 'Amma', summary: 'chest pain at 10:30 am.',
  details: 'This is an automated emergency message from Saathi for Amma, 72. She reports chest pain. Medicines today: Amlodipine 5 mg 9:00 am: taken at 9:20 am.', lang: 'hi',
};
const llmReply = (reply: string, end = false) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply, end }) } }] }), { status: 200 });

async function withServer(fetchImpl: ReturnType<typeof vi.fn>, run: (base: string) => Promise<void>) {
  const app = express();
  registerCalls(app, { env: PLIVO, fetchImpl, now: Date.now });
  const server = app.listen(0);
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); }
}
const form = (speech: string) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ Speech: speech, InputType: 'speech' }).toString() });

describe('Saathi talks to the family on the phone', () => {
  it('rings with the details, tells them what happened, and answers their questions with the AI', async () => {
    const fetchImpl = vi.fn(async (url: string, _init: { body: string }) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : llmReply('अम्मा ने सुबह 9:20 पर Amlodipine ली थी।')));
    await withServer(fetchImpl, async (base) => {
      const res = await fetch(`${base}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'family', name: 'Amma', brief: BRIEF }) });
      expect(await res.json()).toEqual({ status: 'ok' });
      const answerPath = new URL(JSON.parse(fetchImpl.mock.calls[0][1].body).answer_url).pathname;

      const opening = await (await fetch(`${base}${answerPath}`, { method: 'POST' })).text();
      expect(opening).toContain('नमस्ते Rahul, मैं सेहत साथी बोल रही हूँ।');
      expect(opening).toContain('Amma ने अभी-अभी यह तकलीफ़ बताई है: सीने में दर्द।');
      expect(opening).toContain('कृपया अभी Amma को फ़ोन कीजिए');
      expect(opening).not.toContain('Amlodipine'); // the long record is not read out; the AI answers from it when asked
      expect(opening).toMatch(/<GetInput action="https:\/\/saathi\.example\.com\/voice\/turn\/[\w-]+" method="POST" inputType="speech" language="en-IN"/); // the phone service cannot listen in Hindi
      expect(opening).not.toMatch(/<GetInput[^>]*language="hi-IN"/);
      // The emergency is spoken before listening starts, so it is heard even if listening fails;
      // the invitation to ask is inside GetInput, so they can speak over it.
      expect(opening.indexOf('नमस्ते')).toBeLessThan(opening.indexOf('<GetInput'));
      expect(opening.indexOf('सीने में दर्द')).toBeLessThan(opening.indexOf('<GetInput'));
      expect(opening.indexOf('आप मुझसे अंग्रेज़ी में पूछ सकते हैं')).toBeGreaterThan(opening.indexOf('<GetInput'));
      expect(opening.indexOf('</GetInput>')).toBeGreaterThan(opening.indexOf('आप मुझसे अंग्रेज़ी में पूछ सकते हैं'));

      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      const answer = await (await fetch(`${base}${turnPath}`, form('माँ ने आज दवाई ली थी क्या?'))).text();
      expect(answer).toContain('अम्मा ने सुबह 9:20 पर Amlodipine ली थी।');
      expect(answer).toContain('<GetInput');
      const llmBody = JSON.parse(fetchImpl.mock.calls.at(-1)![1].body);
      expect(llmBody.messages[0].content).toContain('You are NOT talking to Amma');
      expect(llmBody.messages.at(-1)).toEqual({ role: 'user', content: 'माँ ने आज दवाई ली थी क्या?' });

      const bye = await (await fetch(`${base}${turnPath}`, form('thank you'))).text();
      expect(bye).toContain('<Hangup/>');
      expect(bye).not.toContain('<GetInput');
    });
  });

  it('never leaves silence: an AI failure repeats the key facts, and two silences end the call', async () => {
    const fetchImpl = vi.fn(async (url: string, _init: { body: string }) => (String(url).includes('plivo.com') ? new Response('{}', { status: 201 }) : new Response('{}', { status: 500 })));
    await withServer(fetchImpl, async (base) => {
      await fetch(`${base}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'family', name: 'Amma', brief: BRIEF }) });
      const answerPath = new URL(JSON.parse(fetchImpl.mock.calls[0][1].body).answer_url).pathname;
      const opening = await (await fetch(`${base}${answerPath}`, { method: 'POST' })).text();
      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      expect(await (await fetch(`${base}${turnPath}`, form('kya hua?'))).text()).toContain('मुख्य बात: chest pain at 10:30 am.');
      expect(await (await fetch(`${base}${turnPath}`, form(''))).text()).toContain('<GetInput');
      expect(await (await fetch(`${base}${turnPath}`, form(''))).text()).toContain('<Hangup/>');
    });
  });

  it('speaks English to the emergency helpline and says it is automated', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: { body: string }) => new Response('{}', { status: 201 }));
    await withServer(fetchImpl, async (base) => {
      await fetch(`${base}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'helpline', name: 'Amma', brief: { ...BRIEF, recipient: 'the emergency service', relation: 'emergency service' } }) });
      const answerPath = new URL(JSON.parse(fetchImpl.mock.calls[0][1].body).answer_url).pathname;
      const opening = await (await fetch(`${base}${answerPath}`, { method: 'POST' })).text();
      expect(opening).toContain('This is Sehat Saathi, an automated care assistant, calling about a medical emergency for Amma.');
      expect(opening).toContain('language="en-IN"');
    });
  });

  it('a made-up turn address gets nothing, and the AI is told never to advise', async () => {
    await withServer(vi.fn(), async (base) => {
      expect(await (await fetch(`${base}/voice/turn/made-up`, form('hello'))).text()).toContain('<Hangup/>');
    });
    const s = new TalkStore(Date.now);
    const prompt = talkSystemPrompt(s.get(s.add('family', BRIEF))!);
    expect(prompt).toMatch(/Never give medical advice/);
    expect(prompt).toMatch(/Never say an ambulance or help is coming/);
  });

  it('keeps the browser’s text plain and safe inside the call’s XML', () => {
    expect(escapeXml('<Dial>+1</Dial> & "x"')).toBe('&lt;Dial&gt;+1&lt;/Dial&gt; &amp; &quot;x&quot;');
    expect(sanitizeBrief({ ...BRIEF, details: '<Dial>9999</Dial> chest pain' })?.details).toBe('Dial 9999 /Dial chest pain');
    expect(sanitizeBrief({ elder: 'Amma' })).toBeNull();
    expect(parseTalkReply('{"reply":"Haan.","end":true}')).toEqual({ reply: 'Haan.', end: true });
    expect(parseTalkReply('I do not know that.')).toEqual({ reply: 'I do not know that.', end: false });
    expect(parseTalkReply('{broken')).toBeNull();
  });
});

describe('the app sends the emergency details with each call', () => {
  it('passes the brief to the family and the helpline, and respects "phone the family" being off', () => {
    const real = atTime('2026-11-27', '12:00');
    const calls: Array<{ role: string; brief?: CallBrief }> = [];
    const phone: PhoneCall = async (role, _n, brief) => { calls.push({ role, brief }); return 'ok'; };
    const db = new Db(memoryStorage(), () => demoTables(real));
    const saathi = new Saathi(db, { say() {}, stop() {} }, () => real, undefined, { phone });
    saathi.callsReady = true;
    saathi.hear({ text: 'seene mein dard ho raha hai', confidence: 1, alternatives: ['seene mein dard ho raha hai'], source: 'typed' });
    expect(calls.map((c) => c.role)).toEqual(['family']); // one call, not several at once
    expect(calls[0].brief).toMatchObject({ recipient: 'Rahul', relation: 'son', elder: 'Amma', lang: 'hi' });
    expect(calls[0].brief?.details).toContain('Regular medicines');

    saathi.resolveEmergency();
    calls.length = 0;
    db.set('protected_item', { ...db.get('protected_item'), settings: { ...db.get('protected_item').settings, callFamily: false } }, 'family');
    saathi.hear({ text: 'seene mein dard ho raha hai', confidence: 1, alternatives: ['seene mein dard ho raha hai'], source: 'typed' });
    expect(calls.map((c) => c.role)).toEqual(['guardian']);
  });
});

describe('someone phones Saathi (routes)', () => {
  it('uses the running transcript when the final one never comes, and keeps listening after silence', async () => {
    const fetchImpl = vi.fn(async () => llmReply('It is Sunday. Did you eat?'));
    await withServer(fetchImpl, async (base) => {
      const opening = await (await fetch(`${base}/voice/incoming`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'From=919000000002' })).text();
      expect(opening).toContain('Hello, this is Saathi.');
      const turnPath = new URL(/action="([^"]+)"/.exec(opening)![1]).pathname;
      const interimPath = new URL(/interimSpeechResultsCallback="([^"]+)"/.exec(opening)![1]).pathname;

      // Nothing at all: she says she is listening, and the AI is not asked.
      const silent = await (await fetch(`${base}${turnPath}`, { method: 'POST' })).text();
      expect(silent).toContain('I am listening. Please go on.');
      expect(fetchImpl).not.toHaveBeenCalled();

      // Words arrive while they speak, then the turn comes back empty: the words are used.
      const sent = await fetch(`${base}${interimPath}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ StableSpeech: 'what day', UnstableSpeech: 'is it today' }).toString() });
      expect(sent.status).toBe(200);
      const answer = await (await fetch(`${base}${turnPath}`, { method: 'POST' })).text();
      expect(answer).toContain('It is Sunday. Did you eat?');
      expect(JSON.parse((fetchImpl.mock.calls.at(-1) as unknown as [string, { body: string }])[1].body).messages.at(-1)).toEqual({ role: 'user', content: 'what day is it today' });

      // The running words are used once only.
      expect(await (await fetch(`${base}${turnPath}`, { method: 'POST' })).text()).toContain('I am listening');
    });
  });
});

describe('the emergency call is short and clear', () => {
  it('says who is calling, what she reported and what to do; the record is not read out; silence gets it once more', async () => {
    expect(reportedProblem('chest pain and a fall at 4:05 pm; she said: "dard".', true)).toBe('सीने में दर्द और गिर जाना');
    expect(reportedProblem('no time here', false)).toBe('');
    const store = new TalkStore(() => 0);
    const token = store.add('family', { ...BRIEF, lang: 'en' });
    const s = store.get(token)!;
    const opening = openingXml(s, token, 'https://saathi.example.com');
    expect(opening).toContain('This is an urgent call about Amma.');
    expect(opening).toContain('Amma has just reported chest pain.');
    expect(opening).toContain('Please call Amma now, or go to Amma. If it looks serious, call 112 for an ambulance.');
    expect(opening).not.toContain('Amlodipine');
    const again = await talkTurn(s, token, '', 'https://saathi.example.com', null, fetch, false);
    expect(again).toContain('I will say it once more. Amma has just reported chest pain.');
    expect(again).toContain('<GetInput');
  });
});
