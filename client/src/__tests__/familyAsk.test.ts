import { describe, expect, it, vi } from 'vitest';
import type { LlmCall } from '../logic/deliberate';
import { setup } from './harness';

/** Wake Saathi, say one line, and let the fake AI answer it with `reply`. */
async function talk(heard: string, reply: string) {
  const llm: LlmCall = async () => ({ status: 'ok', reply, toolCalls: [] });
  const t = setup(llm);
  t.hear('Saathi');
  await vi.waitFor(() => expect(t.spoken.length).toBeGreaterThan(0));
  const before = t.spoken.length;
  const already = t.db.get('consult').length; // the demo data holds one
  t.hear(heard);
  await vi.waitFor(() => expect(t.spoken.length).toBeGreaterThan(before));
  return { ...t, line: t.spoken.at(-1)!, asked: t.db.get('consult').length - already };
}

describe('only real matters are put to the family', () => {
  it('cuts a second question off instead of asking the family', async () => {
    const t = await talk('नहीं नहीं, बात कीजिए।', 'ठीक है अम्मा, आज दिन कैसा रहा? खाना हुआ?');
    expect(t.line).toBe('ठीक है अम्मा, आज दिन कैसा रहा?');
    expect(t.asked).toBe(0);
  });

  it('asks her again when a reply only broke manners and nothing she said needs the family', async () => {
    const t = await talk('नहीं नहीं, बात कीजिए।', 'क्या आप कुछ खाना चाहेंगी');
    expect(t.line).not.toContain('Rahul');
    expect(t.asked).toBe(0);
    // The blocked reply is still on the family's dashboard.
    expect(t.db.get('alert').some((a) => a.title === 'An AI reply was blocked')).toBe(true);
  });

  it('still tells the family when she names a symptom, and asks them when she asks for them', async () => {
    const unwell = await talk('mujhe ulti jaisa lag raha hai', 'क्या आप कुछ खाना चाहेंगी');
    expect(unwell.db.get('alert').some((a) => a.title === 'Amma needs attention')).toBe(true);
    expect((await talk('Rahul se poocho', 'क्या आप कुछ खाना चाहेंगी')).asked).toBe(1);
  });

  it('still asks the family when the reply itself was medicine advice', async () => {
    expect((await talk('नहीं नहीं, बात कीजिए।', 'आप दो गोली ले लीजिए।')).asked).toBe(1);
  });
});
