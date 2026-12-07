import { describe, expect, it } from 'vitest';
import { classifyInterruption, isBareYes, isStopRequest, speechKeyterms, stopReason, stripEcho } from '../logic/interrupt';
import { demoTables } from '../store/seed';

const ASK = 'नाश्ते के बाद वाली सफ़ेद गोली का समय हो गया है। ले ली आपने?';
const CHECKBACK = 'अम्मा, पहले आपको चक्कर आ रहे थे, अब कैसा लग रहा है?';
const HELP_EN = 'Help is on the way, Amma. I am right here.';
const kind = (heard: string, spoken = ASK) => classifyInterruption(heard, spoken).kind;

describe('what she said over Saathi', () => {
  it.each(['hmm', 'हम्म', 'accha', 'अच्छा', 'accha ji', 'ok', 'okay', 'theek hai', 'ठीक है', 'oh', 'umm', 'ಸರಿ'])('"%s" is a backchannel: keep talking', (t) => {
    expect(kind(t)).toBe('backchannel');
    expect(stopReason(t, ASK)).toBeNull();
  });

  it.each(['haan', 'हाँ', 'haan ji', 'हाँ जी', 'yes', 'ಹೌದು', 'bilkul'])('"%s" is a bare yes', (t) => {
    expect(kind(t)).toBe('affirm');
    expect(isBareYes(t)).toBe(true);
    expect(stopReason(t, ASK)).toBeNull();
  });

  it.each(['ruko', 'रुको', 'रुकिए', 'रुक जाओ', 'ek minute', 'एक मिनट', 'haan ek second', 'ठहरो', 'bas', 'बस करो', 'suno beta', 'सुनो', 'wait', 'one minute', 'stop', 'please hold on', 'साथी रुको', 'ನಿಲ್ಲಿ'])(
    '"%s" asks Saathi to stop and wait', (t) => {
      expect(kind(t)).toBe('stop');
      expect(stopReason(t, ASK)).toBe('stop');
    });

  it.each(['ek minute baad lungi', 'रुको मैंने दवाई ले ली', 'bas abhi kha li'])('"%s" is more than a request to stop', (t) => {
    expect(isStopRequest(t)).toBe(false);
    expect(kind(t)).toBe('content');
  });

  it.each(['nahi', 'नहीं नहीं मैंने नहीं ली', 'baad mein lungi', 'शुगर वाली कौन सी है', 'aaj Priya ka phone aaya tha', 'I already took it'])('"%s" is a correction or new topic', (t) => {
    expect(kind(t)).toBe('content');
  });

  it.each(['seene mein dard ho raha hai', 'सीने में दर्द है', 'मुझे चक्कर आ रहा है', 'बचाओ', 'help me', 'main gir gayi', 'ಎದೆ ನೋವು'])('"%s" is distress', (t) => {
    expect(kind(t)).toBe('distress');
    expect(stopReason(t, ASK)).toBe('distress');
  });

  it('a single stray word with no meaning is treated as noise', () => {
    expect(kind('समाचार')).toBe('backchannel');
  });
});

describe("Saathi's own voice in the microphone", () => {
  it.each([ASK, 'ले ली आपने', 'सफ़ेद गोली का समय हो गया', 'नाश्ते के बाद वाली सफेद गोली', 'गोली का वक्त हो गया है ले ली आपने'])('"%s" is only echo', (t) => {
    expect(kind(t)).toBe('echo');
    expect(stopReason(t, ASK)).toBeNull();
  });

  it("ignores messy partials that repeat or drop Saathi's words", () => {
    expect(stopReason('गोली गोली का का समय', ASK)).toBeNull();
    expect(stopReason('नाश्ते वाली गोली हो गया', ASK)).toBeNull();
    expect(stopReason('समय हो गया हे', ASK)).toBeNull();
  });

  it('cuts the echo out and keeps what she said', () => {
    const r = classifyInterruption('सफ़ेद गोली का समय हो गया मैंने अभी नहीं ली', ASK);
    expect(r).toMatchObject({ kind: 'content', mixed: true, text: 'मैंने अभी नहीं ली' });
    expect(classifyInterruption('सफ़ेद गोली का समय रुको', ASK)).toMatchObject({ kind: 'stop', text: 'रुको' });
    expect(classifyInterruption('सफ़ेद गोली का समय हो गया हाँ', ASK).kind).toBe('affirm');
    expect(classifyInterruption('सफ़ेद गोली का समय हो गया hmm', ASK).kind).toBe('backchannel');
    expect(stripEcho(ASK, ASK).text).toBe('');
  });

  it("does not take Saathi's mention of a symptom as distress", () => {
    expect(kind(CHECKBACK, CHECKBACK)).toBe('echo');
    expect(kind('पहले आपको चक्कर आ रहे थे', CHECKBACK)).toBe('echo');
    expect(kind('help is on the way', HELP_EN)).toBe('echo');
    expect(kind('help', HELP_EN)).toBe('echo');
    expect(stopReason('पहले आपको चक्कर आ रहे', CHECKBACK)).toBeNull();
  });

  it('still hears her distress when it shares words with what Saathi is saying', () => {
    expect(kind('chakkar aa raha hai', CHECKBACK)).toBe('distress');
    expect(kind('पहले आपको चक्कर आ रहे थे सीने में दर्द है', CHECKBACK)).toBe('distress');
    expect(kind('bachao', HELP_EN)).toBe('distress');
  });
});

describe('words to bias recognition with', () => {
  it("includes the medicines, her names for them and the wake word, within Sarvam's limits", () => {
    const p = demoTables().protected_item;
    const terms = speechKeyterms(p, [{ key: `name.${p.medicines[0].id}`, value: 'chhoti safed', confidence: 1, evidence_episode_ids: [], next_check: 0 }]);
    expect(terms).toContain(p.medicines[0].name);
    expect(terms).toContain('chhoti safed');
    expect(terms).toContain('saathi');
    expect(terms.length).toBeLessThanOrEqual(50);
    expect(terms.every((t) => t.length <= 64)).toBe(true);
  });
});
