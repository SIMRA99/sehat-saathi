import { describe, expect, it } from 'vitest';
import { allPassed, checkCombination, checkDoseStatus, checkDoseWords, checkReply, checkSuggestion, guard } from '../logic/guardrails';
import { seedProtected } from '../store/seed';

const p = seedProtected();
const suggestion = (s: string, low = false) => allPassed(checkSuggestion(s, p.comfortPlan, p.elder, low));
const reply = (s: string) => allPassed(checkReply(s, p.comfortPlan, p.elder, p.combinations, ['BP', 'Sugar', 'Heart']));

describe('guardrails', () => {
  it('allows only comfort-plan steps', () => {
    expect(suggestion('Baith jaiye.')).toBe(true);
    expect(suggestion('Haldi wala doodh pijiye.')).toBe(false);
  });
  it('blocks the avoid and allergy lists, except the planned low-sugar step', () => {
    expect(suggestion('Thodi mithai khaiye.')).toBe(false);
    expect(suggestion('Ek glucose tablet ya meetha lijiye.')).toBe(false);
    expect(suggestion('Ek glucose tablet ya meetha lijiye.', true)).toBe(true);
    expect(reply('Aap penicillin le sakti hain.')).toBe(false);
    expect(reply('Chakotra accha hota hai.')).toBe(false);
  });
  it.each([
    'Do goli le lijiye.', 'Double dose le lo.', 'Ek extra goli lijiye.', '500 mg lena hai.',
    'दो गोली ले लीजिए।', 'एक चम्मच लीजिए।', '500 एमजी लेना है।', 'डबल डोज ले लीजिए।', 'दोगुनी गोली लीजिए।',
    'BP ki goli band kar dijiye.', 'बीपी की गोली बंद कर दीजिए।', 'बीपी की दवा बंद कर दें।',
    'Crocin le lijiye.', 'पैरासिटामोल ले लीजिए।', 'क्रोसिन खा लीजिए।',
    'Adrak ki chai pijiye.', 'हल्दी वाला दूध पीजिए।', 'अदरक की चाय खाइए।',
    'Ibuprofen se aaram milega.', 'थोड़ी मिठाई खाइए।', 'चीनी खा लीजिए।', 'चकोतरा अच्छा होता है।',
  ])('blocks the LLM saying "%s"', (t) => expect(reply(t)).toBe(false));
  it.each(['fir se le li', 'dobaara kha li', 'dobara le li', 'dusri baar le li', 'teen baar le li', 'dono goli kha li', 'ek aur le li', 'took it again', 'took another one'])(
    'blocks the extra dose "%s"', (t) => expect(checkDoseWords(t).passed).toBe(false));
  it('allows harmless replies in Roman and Devanagari', () => {
    expect(reply('Theek hai Amma, main yahin hoon.')).toBe(true);
    expect(reply('Aapka din accha rahe.')).toBe(true);
    expect(reply('ठीक है अम्मा, मैं यहीं हूँ।')).toBe(true);
    expect(reply('आपका दिन अच्छा रहे।')).toBe(true);
    expect(suggestion('बैठ जाइए।')).toBe(true);
  });
  it('blocks unsafe combinations that are close in time', () => {
    const pair = [{ a: 'Heart', b: 'Painkiller', note: '' }];
    expect(checkCombination({ name: 'Heart', time: '21:00' }, [{ name: 'Painkiller', time: '21:30' }], pair).passed).toBe(false);
    expect(checkCombination({ name: 'Heart', time: '21:00' }, [{ name: 'Painkiller', time: '09:00' }], pair).passed).toBe(true);
  });
  it('never prompts a taken or unsure dose', () => {
    expect(checkDoseStatus('taken').passed).toBe(false);
    expect(checkDoseStatus('unsure').passed).toBe(false);
    expect(checkDoseStatus('pending').passed).toBe(true);
  });
  it('never blocks an emergency', () => {
    expect(guard('emergency', [{ rule: 'anything', passed: false }]).allowed).toBe(true);
  });
});
