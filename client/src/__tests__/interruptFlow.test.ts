import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Utterance } from '../voice/recognizer';
import { END_GRACE_MS, ListeningLoop, STOP_WAIT_MS, type Brain } from '../voice/listeningLoop';
import type { Speaker } from '../voice/speaker';
import { setup } from './harness';

const over = (text: string, extra: Partial<Utterance> = {}): Utterance => ({ text, confidence: 0, alternatives: [text], source: 'voice', overheard: true, ...extra });

describe('a dose record never changes from speech heard over Saathi', () => {
  const morning = () => {
    const t = setup();
    t.startMorning();
    const id = t.saathi.call!.doses[0].doseId;
    const status = () => t.db.get('dose').find((d) => d.id === id)!.status;
    return { ...t, status };
  };

  it('asks again when "haan" came before the question was finished', () => {
    const t = morning();
    const question = t.saathi.call!.lastLine;
    expect(t.saathi.earlyYes()).toBe(true);
    expect(t.spoken.at(-1)).toContain(question);
    expect(t.status()).toBe('pending');
    expect(t.saathi.call!.state).toBe('WAIT_REPLY');
  });

  it('asks again at most twice', () => {
    const t = morning();
    t.saathi.earlyYes();
    t.saathi.earlyYes();
    const said = t.spoken.length;
    t.saathi.earlyYes();
    expect(t.spoken).toHaveLength(said);
  });

  it('does nothing for an early "haan" when nothing is being asked', () => {
    expect(setup().saathi.earlyYes()).toBe(false);
  });

  it('sends "le li" heard over Saathi to the repeat-back, and counts only the clean "haan"', () => {
    const t = morning();
    t.saathi.hear(over('haan le li'));
    expect(t.saathi.call!.state).toBe('CONFIRM');
    expect(t.status()).toBe('pending');
    t.saathi.hear(over('haan'));
    t.saathi.hear(over('le li', { mixed: true }));
    expect(t.status()).toBe('pending');
    t.hear('haan');
    expect(t.status()).toBe('taken');
  });

  it('does not take a long, mixed sentence as the confirmation', () => {
    const t = morning();
    t.hear('le li');
    t.saathi.hear({ text: 'haan to aaj ke samachar mein bataya gaya ki mausam accha hai', confidence: 0, alternatives: [], source: 'voice' });
    expect(t.status()).toBe('pending');
  });

  it.each(['baad mein', 'khatam ho gayi', 'yaad nahi', 'nahi'])('records nothing from "%s" heard over Saathi', (text) => {
    const t = morning();
    const records = () => JSON.stringify([t.db.get('dose'), t.db.get('task'), t.db.get('stock')]);
    const before = records();
    t.saathi.hear(over(text));
    expect(records()).toBe(before);
  });

  it('still takes distress heard over Saathi down the reflex path', () => {
    const t = morning();
    t.saathi.hear(over('seene mein dard ho raha hai'));
    expect(t.saathi.alertLevel).toBe('emergency');
  });

  it('asks again after a reassuring answer over a health question, but lets bad news through', () => {
    const t = setup();
    t.saathi.care.checkBack('dizzy');
    t.saathi.hear(over('haan theek hoon'));
    expect(t.saathi.care.phase).toBe('checkback');
    t.saathi.hear(over('abhi bhi waisa hi hai'));
    expect(t.saathi.alertLevel).toBe('watch');
  });

  it('records no dose statement from speech over Saathi outside a call', () => {
    const t = setup();
    t.saathi.advance(15);
    t.saathi.end();
    const before = JSON.stringify(t.db.get('dose'));
    t.saathi.hear(over('saathi maine BP ki goli nahi li'));
    expect(JSON.stringify(t.db.get('dose'))).toBe(before);
    expect(t.spoken.at(-1)).toContain('एक बार फिर');
  });
});

describe('the listening loop while Saathi is talking', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const QUESTION = 'सफ़ेद गोली का समय हो गया है। ले ली आपने?';

  function make(engaged = true, noisy = false) {
    const listeners: Array<() => void> = [];
    let endedAt = 0;
    const speaker = {
      speaking: false, priority: false, cancels: 0,
      subscribe(fn: () => void) { listeners.push(fn); },
      echoText() { return this.speaking || Date.now() - endedAt < 600 ? QUESTION : ''; },
      textSince(since: number) { return this.speaking || endedAt > since ? QUESTION : ''; },
      get interruptible() { return this.speaking && !this.priority; },
      say() { this.speaking = true; listeners.forEach((f) => f()); },
      done() { this.speaking = false; endedAt = Date.now(); listeners.forEach((f) => f()); },
      cancel() { if (this.priority) return; this.cancels++; this.done(); },
    };
    const brain = {
      heard: [] as Utterance[], early: 0, silences: 0, talking: [] as boolean[],
      userSpeaking(on: boolean) { this.talking.push(on); },
      hear(u: Utterance) { this.heard.push(u); },
      silence() { this.silences++; },
      awaiting: () => ({ turn: 1, timeoutMs: 12_000 }),
      shouldListen: () => false,
      spoke() {},
      earlyYes() { this.early++; return true; },
      forMe: (text: string) => engaged || text.includes('saathi'),
      noisyRoom: () => noisy,
      called: (text: string) => /saathi/i.test(text),
    };
    const loop = new ListeningLoop(speaker as unknown as Speaker, brain satisfies Brain, () => {});
    // The private handlers the recognisers call.
    const mic = loop as unknown as { track(): void; partial(t: string): void; final(u: Utterance): void };
    const final = (text: string) => mic.final({ text, confidence: 0, alternatives: [text], source: 'voice' });
    const say = (text: string) => {
      mic.track();
      mic.partial(text);
      final(text);
      // She has finished once a short pause has passed.
      vi.advanceTimersByTime(END_GRACE_MS);
    };
    return { speaker, brain, loop, mic, say, final };
  }

  it('is not stopped by a bare speech start, however long it lasts', () => {
    const t = make();
    t.speaker.say();
    t.mic.track();
    vi.advanceTimersByTime(5_000);
    expect(t.speaker.speaking).toBe(true);
  });

  it.each(['hmm', 'accha', 'ले ली आपने', QUESTION])('carries on through "%s"', (text) => {
    const t = make();
    t.speaker.say();
    t.say(text);
    expect(t.speaker.cancels).toBe(0);
    expect(t.brain.heard).toHaveLength(0);
  });

  it('finishes the question and asks again after an early "haan"', () => {
    const t = make();
    t.speaker.say();
    t.say('haan');
    expect(t.brain.early).toBe(1);
    expect(t.speaker.cancels).toBe(0);
    expect(t.brain.heard).toHaveLength(0);
  });

  it('judges by when she began, not by when the transcript arrived', () => {
    const t = make();
    t.speaker.say();
    t.mic.track();
    vi.advanceTimersByTime(200);
    t.speaker.done();
    vi.advanceTimersByTime(6_000);
    t.final('haan');
    expect(t.brain.early).toBe(1);
    expect(t.brain.heard).toHaveLength(0);
  });

  it('takes a "haan" said after the question as her answer', () => {
    const t = make();
    t.speaker.say();
    t.speaker.done();
    vi.advanceTimersByTime(800);
    t.say('haan');
    expect(t.brain.heard).toHaveLength(1);
    expect(t.brain.heard[0].overheard).toBeUndefined();
  });

  it('stops on "ruko", records nothing and waits longer', () => {
    const t = make();
    t.speaker.say();
    t.say('रुको');
    expect(t.speaker.cancels).toBe(1);
    expect(t.brain.heard).toHaveLength(0);
    vi.advanceTimersByTime(12_000);
    expect(t.brain.silences).toBe(0);
    vi.advanceTimersByTime(STOP_WAIT_MS);
    expect(t.brain.silences).toBe(1);
  });

  it('treats a "haan" after being stopped part-way as not answering the whole question', () => {
    const t = make();
    t.speaker.say();
    t.say('ruko');
    vi.advanceTimersByTime(2_000);
    t.say('haan');
    expect(t.brain.heard[0]).toMatchObject({ text: 'haan', overheard: true });
  });

  it('stops for a new topic and passes on only her words', () => {
    const t = make();
    t.speaker.say();
    t.say('सफ़ेद गोली का समय मैंने अभी नहीं ली');
    expect(t.speaker.cancels).toBe(1);
    expect(t.brain.heard[0]).toMatchObject({ text: 'मैंने अभी नहीं ली', overheard: true, mixed: true });
  });

  it('is not cut off by chatter that is not for it', () => {
    const t = make(false);
    t.speaker.say();
    t.say('आज के समाचार में बताया गया');
    expect(t.speaker.cancels).toBe(0);
    expect(t.brain.heard).toHaveLength(0);
  });

  it('in a busy room, keeps talking over other people\'s words and passes none of them on', () => {
    const t = make(true, true);
    t.speaker.say();
    t.say('so we went to the other hall and then came back here');
    t.say('haan');
    expect(t.speaker.cancels).toBe(0);
    expect(t.brain.heard).toHaveLength(0);
    expect(t.brain.early).toBe(0);
  });

  it('in a busy room, still stops for her name, for "stop", and for distress words', () => {
    const named = make(true, true);
    named.speaker.say();
    named.say('Saathi I took it already');
    expect(named.speaker.cancels).toBe(1);
    expect(named.brain.heard[0]).toMatchObject({ text: 'Saathi I took it already', overheard: true });

    const stopped = make(true, true);
    stopped.speaker.say();
    stopped.say('stop');
    expect(stopped.speaker.cancels).toBe(1);
    expect(stopped.brain.heard).toHaveLength(0);

    const hurt = make(true, true);
    hurt.speaker.say();
    hurt.say('saans nahi aa rahi');
    expect(hurt.speaker.cancels).toBe(1);
    expect(hurt.brain.heard.map((u) => u.text)).toEqual(['saans nahi aa rahi']);
  });

  it('never cuts an emergency line, but still processes distress', () => {
    const t = make();
    t.speaker.priority = true;
    t.speaker.say();
    t.say('hmm');
    t.say('ruko');
    t.say('saans nahi aa rahi');
    expect(t.speaker.speaking).toBe(true);
    expect(t.speaker.cancels).toBe(0);
    expect(t.brain.heard.map((u) => u.text)).toEqual(['saans nahi aa rahi']);
  });
});

describe('listening until she has finished', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function make() {
    const speaker = {
      speaking: false, priority: false, listeners: [] as Array<() => void>,
      subscribe(fn: () => void) { this.listeners.push(fn); },
      echoText() { return ''; }, textSince() { return ''; },
      get interruptible() { return this.speaking; },
      cancel() { this.speaking = false; },
    };
    const brain = {
      heard: [] as Utterance[], talking: [] as boolean[],
      hear(u: Utterance) { this.heard.push(u); }, silence() {}, spoke() {},
      awaiting: () => null, shouldListen: () => false,
      userSpeaking(on: boolean) { this.talking.push(on); },
    };
    const loop = new ListeningLoop(speaker as unknown as Speaker, brain satisfies Brain, () => {});
    const mic = loop as unknown as { track(): void; partial(t: string): void; final(u: Utterance): void };
    const part = (text: string) => { mic.track(); mic.partial(text); mic.final({ text, confidence: 0, alternatives: [text], source: 'voice' }); };
    return { brain, mic, part };
  }

  it('waits through a pause and answers both parts as one', () => {
    const t = make();
    t.part('mujhe yaad nahi');
    vi.advanceTimersByTime(600);
    expect(t.brain.heard).toHaveLength(0);
    t.part('ki subah wali goli li ya nahi');
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(t.brain.heard).toHaveLength(1);
    expect(t.brain.heard[0].text).toBe('mujhe yaad nahi ki subah wali goli li ya nahi');
  });

  it('does not answer while she is still talking, and tells the brain when she starts and stops', () => {
    const t = make();
    t.part('aaj');
    t.mic.partial('aaj mera');
    vi.advanceTimersByTime(END_GRACE_MS * 3);
    expect(t.brain.heard).toHaveLength(0);
    expect(t.brain.talking.at(-1)).toBe(true);
    t.mic.final({ text: 'mera mann nahi hai', confidence: 0, alternatives: [], source: 'voice' });
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(t.brain.heard.map((u) => u.text)).toEqual(['aaj mera mann nahi hai']);
    expect(t.brain.talking.at(-1)).toBe(false);
  });
});

describe('an answer to what she said before is not spoken over what she says now', () => {
  it('holds an AI answer while she talks, then drops it for her new words', async () => {
    let n = 0;
    const llm = async () => ({ status: 'ok' as const, reply: n++ === 0 ? 'पुराना जवाब' : 'नया जवाब' });
    const t = setup(llm);
    t.saathi.userSpeaking(false);
    t.hear('saathi, aaj mausam accha hai');
    t.saathi.userSpeaking(true);          // she starts talking again before the answer arrives
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.spoken.join(' ')).not.toContain('पुराना जवाब');
    t.hear('saathi, mujhe gaana sunna hai');
    t.saathi.userSpeaking(false);
    await vi.waitFor(() => expect(t.spoken.join(' ')).toContain('नया जवाब'));
    expect(t.spoken.join(' ')).not.toContain('पुराना जवाब');
  });
});

