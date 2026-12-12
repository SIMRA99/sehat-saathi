import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { alertTwiml, AnswerStore, phoneNumber, placeCall, plivoXml, publicUrl, readCallConfig, registerCalls, spokenName, TRIAL_TEMPLATE_URL } from '../../../server/calls';

const NUMBERS = { CALL_FAMILY_NUMBER: '+91 90000-00000' };
const TWILIO = { ...NUMBERS, TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'token', TWILIO_FROM_NUMBER: '+15005550006' };
const PLIVO = { ...NUMBERS, PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com' };
const reply = (status: number) => new Response('{}', { status });
const store = () => new AnswerStore(Date.now);

describe('emergency phone calls', () => {
  it('is off without keys or a number, and never accepts an emergency number', () => {
    expect(readCallConfig({})).toBeNull();
    expect(readCallConfig({ ...TWILIO, CALL_FAMILY_NUMBER: '' })).toBeNull();
    expect(readCallConfig(TWILIO)?.numbers).toEqual({ family: '+919000000000' });
    for (const n of ['108', '+108', '+112', '9000000000', 'abc']) expect(phoneNumber(n)).toBeUndefined();
  });

  it('uses Plivo only with a public https address, so not on a laptop', () => {
    expect(readCallConfig(PLIVO)?.provider).toBe('plivo');
    expect(readCallConfig({ ...PLIVO, RENDER_EXTERNAL_URL: 'http://localhost:3000' })).toBeNull();
    expect(readCallConfig({ ...PLIVO, ...TWILIO, RENDER_EXTERNAL_URL: '' })?.provider).toBe('twilio');
    expect(publicUrl({ PUBLIC_URL: 'https://a.example/app/' })).toBe('https://a.example/app');
  });

  it('keeps anything but a name out of the spoken message', () => {
    expect(spokenName('<Dial>+1234</Dial> Kamala')).toBe('DialDial Kamala');
    expect(spokenName('कमला')).toBe('कमला');
    expect(spokenName(undefined)).toBe('your family member');
    expect(alertTwiml('Kamala')).toContain('Please call Kamala now.');
    expect(plivoXml('Kamala')).toContain('Kamala को फ़ोन कीजिए');
  });

  it('falls back to the Twilio trial message when our words are refused', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(reply(400)).mockResolvedValueOnce(reply(201));
    expect(await placeCall(readCallConfig(TWILIO)!, '+919000000000', 'Kamala', store(), fetchImpl)).toBe(true);
    expect(new URLSearchParams(fetchImpl.mock.calls[1][1].body).get('Url')).toBe(TRIAL_TEMPLATE_URL);
  });

  it('does not ring twice after a bad key or a lost connection', async () => {
    for (const fetchImpl of [vi.fn().mockResolvedValue(reply(401)), vi.fn().mockRejectedValue(new Error('down'))]) {
      expect(await placeCall(readCallConfig(TWILIO)!, '+919000000000', 'Kamala', store(), fetchImpl)).toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('gives Plivo an address that speaks Saathi’s message once, and nothing for a made-up one', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(201));
    const app = express();
    registerCalls(app, { env: PLIVO, fetchImpl, now: Date.now });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const res = await fetch(`${base}/api/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'family', name: 'Amma' }) });
      expect(await res.json()).toEqual({ status: 'ok' });
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe('https://api.plivo.com/v1/Account/MAXXXX/Call/');
      const sent = JSON.parse(init.body);
      expect(sent).toMatchObject({ from: '+918000000000', to: '+919000000000', answer_method: 'POST' });
      const path = new URL(sent.answer_url).pathname;
      expect(sent.answer_url.startsWith('https://saathi.example.com/voice/answer/')).toBe(true);
      const words = await (await fetch(`${base}${path}`, { method: 'POST' })).text();
      expect(words).toContain('Amma के लिए इमरजेंसी अलर्ट है');
      expect(await (await fetch(`${base}/voice/answer/made-up`)).text()).toContain('<Hangup/>');
      const back = await fetch(`${base}/voice/incoming`, { method: 'POST' });
      expect(back.headers.get('content-type')).toContain('xml');
      expect(await back.text()).toContain('call 112');
    } finally {
      server.close();
    }
  });
});
