import { describe, expect, it, vi } from 'vitest';
import { doseChat } from '../../../server/dailyCalls';
import { doseTurn, MAX_CHATS, SessionStore, type DoseSession } from '../../../server/doseTalk';

const BASE = 'https://saathi.example.com';
const CHAT = 'Who won the cricket match yesterday';

function begin() {
  const { token, session } = new SessionStore(() => 1000).add({
    feed: 'f', phone: '+919000000000', lang: 'en', listen: 'en-IN', elder: 'Amma', family: 'Rahul',
    day: '2026-12-01', minute: 540, kind: 'scheduled', items: [{ name: 'Amlodipine', purpose: 'bp', reRings: 0 }],
  });
  session.state = 'ask';
  return { token, s: session };
}
const turn = (s: DoseSession, token: string, speech: string, talk?: (h: string, s: DoseSession) => Promise<string | null>, digits = '') =>
  doseTurn(s, token, BASE, { speech, digits }, 2000, null, talk);

describe('chatting on the medicine call', () => {
  it('speaks the AI line, then asks the dose again, without a failed try', async () => {
    const { token, s } = begin();
    const talk = vi.fn().mockResolvedValue('India won by five runs.');
    const out = await turn(s, token, CHAT, talk);
    expect(out.done).toBe(false);
    expect(out.xml).toContain('India won by five runs.');
    expect(out.xml).toContain('Sorry, I did not catch that');
    expect(s.state).toBe('ask');
    expect(s.retries).toBe(0);
    expect(s.chats).toBe(1);
    const yes = await turn(s, token, 'yes I took it', talk);
    expect(s.state).toBe('confirm');
    expect(yes.xml).toContain('is that right');
    expect(talk).toHaveBeenCalledTimes(1);
  });

  it('never sends a medical question or distress to the AI', async () => {
    const talk = vi.fn().mockResolvedValue('Anything.');
    const a = begin();
    await turn(a.s, a.token, 'can I take two tablets together', talk);
    expect(a.s.results[0]?.answer).toBe('question');
    const b = begin();
    await turn(b.s, b.token, 'I have chest pain and cannot breathe', talk);
    expect(talk).not.toHaveBeenCalled();
  });

  it('behaves as before when the AI gives nothing or fails', async () => {
    const plain = begin();
    const base = await turn(plain.s, plain.token, CHAT);
    for (const talk of [async () => null, async () => '', async () => { throw new Error('down'); }]) {
      const { token, s } = begin();
      const out = await turn(s, token, CHAT, talk);
      expect(out.xml.split(token).join('T')).toBe(base.xml.split(plain.token).join('T'));
      expect(s.retries).toBe(1);
    }
  });

  it('does not speak an AI line that tells her to take or skip a tablet', async () => {
    const { s } = begin();
    const ask = async (text: string) => {
      const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 }));
      return doseChat({ provider: 'openai', key: 'k', model: 'm' }, fetchImpl, 100, () => 0)('How are you', s);
    };
    expect(await ask('You should skip the tablet today.')).toBeNull();
    expect(await ask('I am very well, thank you.')).toBe('I am very well, thank you.');
  });

  it('stops asking the AI after the limit', async () => {
    const { token, s } = begin();
    const talk = vi.fn().mockResolvedValue('Nice.');
    for (let i = 0; i < MAX_CHATS + 1; i++) await turn(s, token, CHAT, talk);
    expect(talk).toHaveBeenCalledTimes(MAX_CHATS);
  });
});
