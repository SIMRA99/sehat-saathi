import express from 'express';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_XML } from '../../../server/callTalk';
import { heardXml, noteXml, parseNote, pieces, readProgressCalls, registerProgressCalls } from '../../../server/progressCalls';

const NOTE_URL = 'https://raw.example.com/notes/progress.txt';
const ENV = { PROGRESS_CALLS_URL: NOTE_URL, DAILY_CALL_NUMBER: '+91 90000-00000', PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com' };
const ist = (hhmm: string) => Date.parse(`2026-12-01T${hhmm}:00+05:30`);
const MIN = 60 * 1000;

describe('progress calls settings', () => {
  it('is off without an https note address, Plivo keys or a public address', () => {
    expect(readProgressCalls({})).toBeNull();
    expect(readProgressCalls({ ...ENV, PROGRESS_CALLS_URL: '' })).toBeNull();
    expect(readProgressCalls({ ...ENV, PROGRESS_CALLS_URL: 'http://raw.example.com/n.txt' })).toBeNull();
    expect(readProgressCalls({ ...ENV, PLIVO_AUTH_TOKEN: '' })).toBeNull();
    expect(readProgressCalls({ ...ENV, RENDER_EXTERNAL_URL: 'http://localhost:3000' })).toBeNull();
    expect(readProgressCalls({ ...ENV, DAILY_CALL_NUMBER: undefined })).toBeNull();
  });

  it('rings the daily number unless a progress number is set', () => {
    expect(readProgressCalls(ENV)).toMatchObject({ number: '+919000000000', dailyLimit: 40 });
    expect(readProgressCalls({ ...ENV, PROGRESS_CALL_NUMBER: '+919000000001', DAILY_LIMIT_PROGRESS_CALLS: '3' })).toMatchObject({ number: '+919000000001', dailyLimit: 3 });
  });
});

describe('parseNote', () => {
  it('reads the id, the listen flag and the text', () => {
    expect(parseNote('#step-1.a:b_2\nTests pass.\nNext: deploy.')).toEqual({ id: 'step-1.a:b_2', listen: false, text: 'Tests pass. Next: deploy.' });
    expect(parseNote('#x listen\r\nShall I go on?')).toEqual({ id: 'x', listen: 'en-IN', text: 'Shall I go on?' });
    expect(parseNote('#x listen hi\nKya karna hai?')).toEqual({ id: 'x', listen: 'hi-IN', text: 'Kya karna hai?' });
  });

  it('refuses a bad first line or empty text', () => {
    expect(parseNote('#x listen hindi\nText')).toBeNull();
    expect(parseNote('#x hi\nText')).toBeNull();
    expect(parseNote('hello\nText')).toBeNull();
    expect(parseNote('# x\nText')).toBeNull();
    expect(parseNote('#x listen now\nText')).toBeNull();
    expect(parseNote(`#${'a'.repeat(41)}\nText`)).toBeNull();
    expect(parseNote('#bad/id\nText')).toBeNull();
    expect(parseNote('#x\n \n\t ')).toBeNull();
    expect(parseNote('#x')).toBeNull();
  });

  it('removes control characters and angle brackets, and cuts to 1200', () => {
    expect(parseNote('#x\nA <b>bold</b>\u0007 \u0000 move')?.text).toBe('A b bold /b move');
    expect(parseNote(`#x\n${'a'.repeat(2000)}`)?.text).toHaveLength(1200);
  });
});

describe('pieces', () => {
  it('never exceeds the limit, loses nothing and prefers sentence ends', () => {
    const text = 'First sentence here. Second one is a little longer! Is this the third? ' + 'word '.repeat(80).trim();
    const out = pieces(text, 60);
    expect(out.every((p) => p.length <= 60)).toBe(true);
    expect(out.join(' ')).toBe(text);
    expect(out[0]).toBe('First sentence here. Second one is a little longer!');
    expect(pieces('x'.repeat(700), 300).join('')).toBe('x'.repeat(700));
    expect(pieces('short')).toEqual(['short']);
  });
});

describe('noteXml', () => {
  const base = 'https://saathi.example.com/voice/progress/abc';
  it('escapes the text and says goodbye when it does not listen', () => {
    const xml = noteXml({ id: 'a', listen: false, text: 'Tom & "Jerry" done.' }, base);
    expect(xml).toContain('Tom &amp; &quot;Jerry&quot; done.');
    expect(xml).toContain('This is Saathi, with a progress update from your laptop.');
    expect(xml).toContain('That is all. Goodbye.');
    expect(xml).not.toContain('GetInput');
    expect(xml.endsWith('<Hangup/></Response>')).toBe(true);
  });

  it('listens only when asked, after the note', () => {
    const xml = noteXml({ id: 'a', listen: 'en-IN', text: 'Deploy finished.' }, base);
    expect(xml).toContain(`<GetInput action="${base}/heard" method="POST" inputType="speech" language="en-IN" executionTimeout="20" speechEndTimeout="auto" retries="1" redirect="true" log="false">`);
    expect(xml.indexOf('Deploy finished.')).toBeLessThan(xml.indexOf('<GetInput'));
    expect(xml.indexOf('say it after this message')).toBeLessThan(xml.indexOf('<GetInput'));
    expect(xml).toContain('Please speak now.');
    expect(xml).toContain('I did not hear anything. Goodbye.');
  });

  it('listens in Hindi for "listen hi" while the prompts stay English', () => {
    const xml = noteXml({ id: 'a', listen: 'hi-IN', text: 'Deploy finished.' }, base);
    expect(xml).toContain('inputType="speech" language="hi-IN"');
    expect(xml).toContain('Please speak now.');
    expect(xml).not.toContain('<GetInput action="' + base + '/heard" method="POST" inputType="speech" language="en-IN"');
  });

  it('reads back what was heard', () => {
    expect(heardXml('use blue')).toContain('Got it. I heard: use blue. Goodbye.');
    expect(heardXml('')).toContain('I did not catch that. Goodbye.');
  });
});

/** The app on a free port with a fake note file, a fake phone service and a clock the test can move. */
function setup(env: Record<string, string | undefined> = ENV) {
  const state = { note: '#one\nFirst note.', noteOk: true, plivoOk: true, now: ist('10:00') };
  const fetchImpl = vi.fn().mockImplementation(async (url: string) => {
    if (url === NOTE_URL) return state.noteOk ? new Response(state.note, { status: 200 }) : new Response('no', { status: 404 });
    return new Response('{}', { status: state.plivoOk ? 201 : 500 });
  });
  const app = express();
  const progress = registerProgressCalls(app, { env, fetchImpl, now: () => state.now, start: false });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const calls = () => fetchImpl.mock.calls.filter(([url]) => url !== NOTE_URL);
  return { state, progress, base, calls, fetchImpl, close: () => server.close() };
}

describe('progress calls in the app', () => {
  it('registers nothing when off', async () => {
    const s = setup({});
    try {
      expect(s.progress.available).toBe(false);
      await s.progress.check();
      expect(s.fetchImpl).not.toHaveBeenCalled();
      expect((await fetch(`${s.base}/voice/progress/x/answer`)).status).toBe(404);
    } finally {
      s.close();
    }
  });

  it('does not ring for the first note after a start, rings a new id once, never the same twice', async () => {
    const s = setup();
    try {
      await s.progress.check();
      expect(s.calls()).toHaveLength(0);
      s.state.note = '#two\nSecond note.';
      await s.progress.check();
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
      const [url, init] = s.calls()[0];
      expect(url).toBe('https://api.plivo.com/v1/Account/MAXXXX/Call/');
      const sent = JSON.parse(init.body);
      expect(sent).toMatchObject({ from: '+918000000000', to: '+919000000000', answer_method: 'POST', hangup_method: 'POST' });
      expect(sent.answer_url).toMatch(/^https:\/\/saathi\.example\.com\/voice\/progress\/[^/]+\/answer$/);
      s.state.now += 20 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
    } finally {
      s.close();
    }
  });

  it('ignores an unreadable note file', async () => {
    const s = setup();
    try {
      s.state.noteOk = false;
      await s.progress.check();
      s.state.note = 'not a note';
      s.state.noteOk = true;
      await s.progress.check();
      expect(s.calls()).toHaveLength(0);
    } finally {
      s.close();
    }
  });

  it('makes a second new id wait eight minutes', async () => {
    const s = setup();
    try {
      await s.progress.check();
      s.state.note = '#two\nSecond.';
      await s.progress.check();
      s.state.note = '#three\nThird.';
      s.state.now += 7 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
      s.state.now += 1 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(2);
    } finally {
      s.close();
    }
  });

  it('tries a refused call again after two minutes, and does not count it', async () => {
    const s = setup({ ...ENV, DAILY_LIMIT_PROGRESS_CALLS: '1' });
    try {
      await s.progress.check();
      s.state.note = '#two\nSecond.';
      s.state.plivoOk = false;
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
      s.state.now += 1 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
      s.state.now += 1 * MIN;
      s.state.plivoOk = true;
      await s.progress.check();
      expect(s.calls()).toHaveLength(2);
    } finally {
      s.close();
    }
  });

  it('stops at the daily limit and starts again the next Indian day', async () => {
    const s = setup({ ...ENV, DAILY_LIMIT_PROGRESS_CALLS: '1' });
    try {
      await s.progress.check();
      s.state.note = '#two\nSecond.';
      await s.progress.check();
      s.state.note = '#three\nThird.';
      s.state.now += 10 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(1);
      s.state.now += 24 * 60 * MIN;
      await s.progress.check();
      expect(s.calls()).toHaveLength(2);
    } finally {
      s.close();
    }
  });

  it('speaks the note at its secret address only', async () => {
    const s = setup();
    try {
      await s.progress.check();
      s.state.note = '#two listen\nTests are green & ready.';
      await s.progress.check();
      const answer = new URL(JSON.parse(s.calls()[0][1].body).answer_url);
      const words = await (await fetch(`${s.base}${answer.pathname}`, { method: 'POST' })).text();
      expect(words).toContain('Tests are green &amp; ready.');
      expect(words).toContain('<GetInput');
      const wrong = await (await fetch(`${s.base}${answer.pathname.replace(/\/progress\/[^/]+\//, '/progress/made-up/')}`, { method: 'POST' })).text();
      expect(wrong).toBe(EMPTY_XML);
    } finally {
      s.close();
    }
  });

  it('keeps what was said, reads it back, and ignores a wrong secret', async () => {
    const s = setup();
    try {
      await s.progress.check();
      s.state.note = '#two listen\nAny instruction?';
      await s.progress.check();
      const path = new URL(JSON.parse(s.calls()[0][1].body).answer_url).pathname.replace(/answer$/, 'heard');
      const post = (p: string, body: string) => fetch(`${s.base}${p}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }).then((r) => r.text());
      expect(await post(path, 'Speech=use%20the%20blue%20button%20%3Cb%3E')).toContain('Got it. I heard: use the blue button b. Goodbye.');
      expect(await post(path, 'Speech=')).toContain('I did not catch that. Goodbye.');
      expect(await post(path.replace(/\/progress\/[^/]+\//, '/progress/made-up/'), 'Speech=hello')).toBe(EMPTY_XML);
      expect(s.progress.heard()).toEqual([{ id: 'two', at: s.state.now, text: 'use the blue button b' }]);
      expect(await post(path.replace(/heard$/, 'hangup'), 'HangupCauseName=Normal%20Hangup&Duration=12')).toContain('<Response></Response>');
    } finally {
      s.close();
    }
  });
});
