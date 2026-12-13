import { describe, expect, it } from 'vitest';
import { incomingOpeningXml, incomingSystemPrompt, parseTalkReply, TalkStore, talkTurn, type TalkSession } from '../../../server/callTalk';
import { incomingBrief } from '../../../server/calls';
import { readFileSync } from 'node:fs';

const URL = 'https://example.test';
const session = (known = true): { s: TalkSession; token: string } => {
  const store = new TalkStore(() => 1000);
  const token = store.add('incoming', incomingBrief(known ? {
    lang: 'en', elder: 'Kamala', family: 'Rahul', medicines: [{ name: 'BP tablet', purpose: 'blood pressure', times: [8 * 60, 20 * 60] }],
  } : null, 'en'));
  return { s: store.get(token)!, token };
};
const aiSays = (reply: object) => (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { status: 200 })) as unknown as typeof fetch;
const config = { provider: 'openai', key: 'k', model: 'm', baseUrl: 'https://ai.test/v1' } as never;

describe('someone phones Saathi', () => {
  it('greets a saved caller by name and listens at once', () => {
    const { s, token } = session();
    const xml = incomingOpeningXml(s, token, URL);
    expect(xml).toContain('Hello Kamala, this is Saathi.');
    expect(xml).toMatch(/<GetInput[^>]*inputType="speech"[^>]*language="en-IN"/);
    expect(xml).toContain(`${URL}/voice/turn/${token}`);
    // Nothing heard: the call comes back for another try instead of ending.
    expect(xml).toContain(`<Redirect method="POST">${URL}/voice/turn/${token}</Redirect>`);
    expect(xml).not.toContain('<Hangup/>');
    expect(xml).toContain(`interimSpeechResultsCallback="${URL}/voice/interim/${token}"`);
  });

  it('knows the saved medicine times, and says the list is not a record of today', () => {
    const { s } = session();
    expect(s.brief.details).toContain('BP tablet (blood pressure) at 8:00 am and 8:00 pm');
    expect(s.brief.details).toContain('not whether today');
  });

  it('tells the AI to handle general talk itself and leave only medical decisions to the family', () => {
    const p = incomingSystemPrompt(session().s, Date.UTC(2026, 11, 13, 7, 0));
    expect(p).toContain('Answer everything you can yourself');
    expect(p).toMatch(/Only what an AI must not decide goes to Rahul or the doctor/);
    expect(p).toContain('You cannot record a dose on this call');
    expect(p).toMatch(/12:30 pm/i);
  });

  it('an unknown caller is still talked to, with nothing made up about them', () => {
    const { s, token } = session(false);
    expect(incomingOpeningXml(s, token, URL)).toContain('Hello, this is Saathi.');
    expect(s.brief.details).toContain('Nothing is saved for this phone number');
  });

  it('answers with the AI and keeps listening', async () => {
    const { s, token } = session();
    const xml = await talkTurn(s, token, 'what day is it today', URL, config, aiSays({ reply: 'It is Sunday. Did you have lunch?', end: false }), true);
    expect(xml).toContain('It is Sunday. Did you have lunch?');
    expect(xml).toContain('<GetInput');
  });

  it('asks her to say it again when the AI fails, and stays on the line through three silences', async () => {
    const { s, token } = session();
    const failed = await talkTurn(s, token, 'hello', URL, null, fetch, false);
    expect(failed).toContain('Could you say it once more?');
    expect(await talkTurn(s, token, '', URL, null, fetch, false)).toContain('I am listening');
    expect(await talkTurn(s, token, '', URL, null, fetch, false)).toContain('a little louder');
    expect(await talkTurn(s, token, '', URL, null, fetch, false)).toContain('<GetInput');
    expect(await talkTurn(s, token, '', URL, null, fetch, false)).toContain('<Hangup/>');
  });

  it('speaks the AI\'s plain words when it forgets the JSON wrapper', () => {
    expect(parseTalkReply('It is Sunday. Did you eat?')).toEqual({ reply: 'It is Sunday. Did you eat?', end: false });
    expect(parseTalkReply('```json\n{"reply":"Namaste","end":true}\n```')).toEqual({ reply: 'Namaste', end: true });
    expect(parseTalkReply('{"reply":""}')).toBeNull();
    expect(parseTalkReply('')).toBeNull();
  });

  it('says goodbye without the emergency wording', async () => {
    const { s, token } = session();
    const xml = await talkTurn(s, token, 'bye', URL, null, fetch, false);
    expect(xml).toContain('Take care of yourself. Goodbye.');
    expect(xml).not.toContain('details are in the app');
  });
});

describe('general questions stay with Saathi', () => {
  it('the app prompt sends only medicine and serious health questions to the family', () => {
    const prompt = readFileSync('server/llm.ts', 'utf8');
    expect(prompt).toContain('ANSWER IT YOURSELF');
    expect(prompt).toContain('never say you will ask the family for those');
    expect(prompt).not.toContain('or anything you cannot answer from the facts below');
  });
});
