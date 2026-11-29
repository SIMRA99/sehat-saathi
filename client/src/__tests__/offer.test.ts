import { describe, expect, it } from 'vitest';
import { vetReply } from '../logic/deliberate';
import { seedProtected } from '../store/seed';

describe('food and drink offers', () => {
  const allowed = (reply: string) => vetReply({ status: 'ok', reply, action: 'none' } as never, seedProtected()).allowed;
  it.each(['क्या आप कुछ खाना चाहेंगी?', 'अभी कुछ खाने या पानी पीना चाहेंगी?', 'Kuch khana chahengi?', 'Would you like something to eat?'])(
    'blocks "%s"', (reply) => expect(allowed(reply)).toBe(false));
  it('allows an ordinary check-in', () => expect(allowed('अम्मा, आज आपका दिन कैसा रहा?')).toBe(true));
});