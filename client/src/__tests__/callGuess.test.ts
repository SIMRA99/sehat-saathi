import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../../server/app';
import { answerFor, sameWords, TalkStore, talkTurn, wordsKey, type TalkSession } from '../../../server/callTalk';
import { incomingBrief } from '../../../server/calls';

const URL = 'https://example.test';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const config = { provider: 'openai', key: 'k', model: 'm', baseUrl: 'https://ai.test/v1' } as never;

function countingAi(replies: string[]) {
  const state = { requests: 0 };
  const fetchImpl = (async () => {
    const reply = replies[Math.min(state.requests, replies.length - 1)];
    state.requests++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply, end: false }) } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { state, fetchImpl };
}

const session = (): { s: TalkSession; token: string } => {
  const store = new TalkStore(() => 1000);
  const token = store.add('incoming', incomingBrief({ lang: 'en', elder: 'Kamala', family: 'Rahul', medicines: [] }, 'en'));
  return { s: store.get(token)!, token };
};

let server: Server | undefined;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

describe('comparing words', () => {
  it('ignores case, punctuation and extra spaces, keeps Devanagari, and tells different words apart', () => {
    expect(sameWords('What day is it today?', '  what  DAY is it, today ')).toBe(true);
    expect(sameWords('what day is it', 'what day is it today')).toBe(false);
    expect(wordsKey('मेरी दवाई कब है?')).toBe('मेरी दवाई कब है');
    expect(sameWords('मेरी दवाई कब है', 'मेरी दवा कब है')).toBe(false);
  });
});

describe('preparing an answer', () => {
  it('answerFor leaves the history and the turn count alone', async () => {
    const { s } = session();
    const { fetchImpl } = countingAi(['It is Sunday.']);
    const before = JSON.stringify(s.history);
    const answer = await answerFor(s, 'what day is it today', config, fetchImpl);
    expect(answer?.reply).toBe('It is Sunday.');
    expect(JSON.stringify(s.history)).toBe(before);
    expect(s.turns).toBe(0);
  });

  it('talkTurn uses a ready answer without asking the AI, and writes the history once', async () => {
    const { s, token } = session();
    const { state, fetchImpl } = countingAi(['Not used.']);
    const xml = await talkTurn(s, token, 'what day is it today', URL, config, fetchImpl, true, Promise.resolve({ reply: 'Prepared words.', end: false }));
    expect(state.requests).toBe(0);
    expect(xml).toContain('Prepared words.');
    expect(s.history.filter((t) => t.who === 'caller')).toHaveLength(1);
    expect(s.history.filter((t) => t.who === 'saathi' && t.text === 'Prepared words.')).toHaveLength(1);
  });

  it('talkTurn asks the AI once when the ready answer came to nothing', async () => {
    const { s, token } = session();
    const { state, fetchImpl } = countingAi(['Asked now.']);
    const xml = await talkTurn(s, token, 'what day is it today', URL, config, fetchImpl, true, Promise.resolve(null));
    expect(state.requests).toBe(1);
    expect(xml).toContain('Asked now.');
  });
});

describe('through the app', () => {
  const ENV = {
    CALL_FAMILY_NUMBER: '+919000000000', CALL_GUARDIAN_NUMBER: '+919000000003',
    PLIVO_AUTH_ID: 'MAXXXX', PLIVO_AUTH_TOKEN: 'secret', PLIVO_FROM_NUMBER: '+918000000000', RENDER_EXTERNAL_URL: 'https://saathi.example.com', CALL_GUESS_WAIT_MS: '0',
    LLM_PROVIDER: 'openai', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model',
  };
  const form = (fields: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });

  async function openCall(replies: string[]) {
    const ai = countingAi(replies);
    server = createApp({ env: ENV, fetchImpl: ai.fetchImpl, clientDir: '.' }).listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const opening = await (await fetch(`${base}/voice/incoming`, form({ From: '919000000009' }))).text();
    const token = /\/voice\/turn\/([0-9a-f-]{36})/.exec(opening)![1];
    const interim = (words: string) => fetch(`${base}/voice/interim/${token}`, form({ StableSpeech: words }));
    const turn = async (speech: string) => (await fetch(`${base}/voice/turn/${token}`, form({ Speech: speech }))).text();
    return { ai, interim, turn };
  }

  it('answers from the prepared answer when the final words match the running ones', async () => {
    const { ai, interim, turn } = await openCall(['Prepared reply.', 'Second reply.']);
    expect((await interim('what day is it today')).status).toBe(200);
    const xml = await turn('What day is it today?');
    expect(ai.state.requests).toBe(1);
    expect(xml).toContain('Prepared reply.');
  });

  it('asks again when the final words differ from the running ones', async () => {
    const { ai, interim, turn } = await openCall(['Prepared reply.', 'Second reply.']);
    await interim('what day is it today');
    const xml = await turn('What time is it now?');
    expect(ai.state.requests).toBe(2);
    expect(xml).toContain('Second reply.');
    expect(xml).not.toContain('Prepared reply.');
  });

  it('starts no guess for two words, no fourth guess in a turn, and none for distress words', async () => {
    const { ai, interim } = await openCall(['A reply.']);
    await interim('what day');
    await sleep(20);
    expect(ai.state.requests).toBe(0);

    await interim('chest pain right now please');
    await sleep(20);
    expect(ai.state.requests).toBe(0);

    for (const words of ['what day is', 'what day is it', 'what day is it today', 'what day is it today please']) await interim(words);
    await sleep(50);
    expect(ai.state.requests).toBe(3);
  });
});
