/**
 * Saathi never says something happened that did not happen: "trying" before the phone service answers,
 * "phoning" only after it accepted the call, and only an alert on the app when no call is requested.
 */
import { describe, expect, it } from 'vitest';
import {
  alertingOnApp, guardianCardShown, helplinePlaced, messageOnApp, phoneFailed, phonedEarlier, phonePlaced,
  REASSURANCE_ALERTED, REASSURANCE_RUNG, tryingToPhone,
} from '../logic/escalation';
import { directAnswer } from '../logic/honesty';
import { toDevanagari } from '../logic/normalize';
import type { PhoneCall, PhoneResult, PhoneRole } from '../logic/phone';
import { Saathi } from '../logic/engine';
import { atTime } from '../logic/time';
import { Db, memoryStorage } from '../store/db';
import { demoTables } from '../store/seed';
import { setup as brain } from './harness';

type Lang = 'en-IN' | 'hi-IN';
const DEVANAGARI = /[ऀ-ॿ]/;
const CHEST = { 'hi-IN': 'Seene mein bahut dard ho raha hai', 'en-IN': 'I have chest pain' } as const;
const PHONING = /I am phoning|फ़ोन लगा रही हूँ।|have phoned|फ़ोन किया है/;
const CLAIMS = /answered|picked up|on the way|is coming|आ रहे हैं|उठा लिया/i;

type PhoneOpt = PhoneResult | ((role: PhoneRole) => PhoneResult) | Promise<PhoneResult> | null;

function setup(opts: { phone?: PhoneOpt; helpline?: boolean; lang?: Lang } = {}) {
  const real = atTime('2026-11-27', '12:00');
  let now = real + 5000;
  const spoken: string[] = [];
  const db = new Db(memoryStorage(), () => demoTables(real));
  db.set('protected_item', { ...db.get('protected_item'), settings: { ...db.get('protected_item').settings, callEmergencyServices: !!opts.helpline } }, 'family');
  const choice = opts.phone === undefined ? 'ok' : opts.phone;
  const phone: PhoneCall | undefined = choice === null
    ? undefined
    : async (role) => (typeof choice === 'function' ? choice(role) : choice);
  const saathi = new Saathi(db, { say: (t) => { spoken.push(t); }, stop() {} }, () => now, undefined, { phone });
  saathi.callsReady = choice !== null;
  const lang = opts.lang ?? 'hi-IN';
  if (lang === 'en-IN') saathi.setLanguage('en-IN');
  const elder = db.get('protected_item').elder.addressAs;
  return { saathi, db, spoken, lang, elder, advance: (ms: number) => { now += ms; }, say: () => spoken.join(' ') };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
const hearChest = (t: ReturnType<typeof setup>) => t.saathi.hear({ text: CHEST[t.lang], confidence: 0.9, alternatives: [], source: 'voice' });

describe.each(['en-IN', 'hi-IN'] as const)('honest phone calls in an emergency (%s)', (lang) => {
  const trying = (t: ReturnType<typeof setup>, helpline = false) => tryingToPhone('chest pain', t.elder, 'Rahul', helpline, lang)[0];

  it('says "trying" while the result is unknown, and the app alert in later reassurance', async () => {
    let resolve!: (r: PhoneResult) => void;
    const t = setup({ phone: new Promise<PhoneResult>((r) => { resolve = r; }), lang });
    hearChest(t);
    await settle();
    expect(t.spoken[0]).toBe(trying(t));
    expect(t.say()).not.toMatch(PHONING);
    expect(t.saathi.care.familyRung).toBe(false);
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.care.reassure(true);
    expect(t.spoken).toEqual([REASSURANCE_ALERTED(t.elder, 'Rahul', lang)]);
    expect(t.say()).not.toMatch(PHONING);
    expect(t.say()).not.toMatch(CLAIMS);
    resolve('ok');
    await settle();
  });

  it('"ok": says "phoning" after "trying", then the phoned reassurance', async () => {
    const t = setup({ phone: 'ok', lang });
    hearChest(t);
    await settle();
    const first = t.spoken.indexOf(trying(t));
    const placed = t.spoken.indexOf(phonePlaced('Rahul', lang));
    expect(first).toBe(0);
    expect(placed).toBeGreaterThan(first);
    expect(t.saathi.care.familyRung).toBe(true);
    expect(t.db.get('alert').some((a) => a.title === 'Saathi rang Rahul')).toBe(true);
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.care.reassure(true);
    expect(t.spoken).toEqual([REASSURANCE_RUNG(t.elder, 'Rahul', lang)]);
    expect(t.say()).not.toMatch(CLAIMS);
    if (lang === 'en-IN') expect(t.say()).not.toMatch(DEVANAGARI);
  });

  it.each(['error', 'not_set'] as const)('"%s" for the family: says it could not phone, and an alert is on the app', async (result) => {
    const t = setup({ phone: (role) => (role === 'family' ? result : 'ok'), lang });
    hearChest(t);
    await settle();
    expect(t.spoken).toContain(phoneFailed('Rahul', lang));
    expect(t.saathi.care.familyRung).toBe(false);
    expect(t.say()).not.toMatch(PHONING);
    t.spoken.length = 0;
    t.advance(10_000);
    t.saathi.care.reassure(true);
    expect(t.spoken).toEqual([REASSURANCE_ALERTED(t.elder, 'Rahul', lang)]);
    expect(t.say()).not.toMatch(CLAIMS);
    const alerts = t.db.get('alert');
    if (result === 'not_set') {
      expect(alerts.some((a) => a.title === 'A phone call did not go through' && a.message.includes('No phone number is set up'))).toBe(true);
    } else {
      expect(alerts.some((a) => a.title === 'A phone call did not go through')).toBe(true);
    }
    if (lang === 'en-IN') expect(t.say()).not.toMatch(DEVANAGARI);
  });

  it('"already_calling": says it phoned a moment ago, and does not claim the call was accepted', async () => {
    const t = setup({ phone: 'already_calling', lang });
    hearChest(t);
    await settle();
    expect(t.spoken).toContain(phonedEarlier('Rahul', lang));
    expect(t.db.get('alert').some((a) => a.title === 'Saathi had already rung Rahul')).toBe(true);
    expect(t.db.get('alert').some((a) => a.message.includes('accepted the call'))).toBe(false);
    expect(t.say()).not.toMatch(CLAIMS);
    if (lang === 'en-IN') expect(t.say()).not.toMatch(DEVANAGARI);
  });

  it('no phone service: only the alert on the app is mentioned, even with the urgent-care number turned on', async () => {
    const t = setup({ phone: null, helpline: true, lang });
    hearChest(t);
    await settle();
    expect(t.spoken[0]).toBe(alertingOnApp('chest pain', t.elder, 'Rahul', lang)[0]);
    expect(t.say()).not.toMatch(/urgent-care|आपातकालीन/);
    expect(t.say()).not.toMatch(/sen[dt]|भेज/i);
    expect(t.say()).not.toMatch(/phon|फ़ोन/i);
    expect(t.say()).not.toMatch(CLAIMS);
    if (lang === 'en-IN') expect(t.say()).not.toMatch(DEVANAGARI);
  });

  it('urgent-care number on: "trying" names it, and "also phoning" comes after the results', async () => {
    const t = setup({ phone: 'ok', helpline: true, lang });
    hearChest(t);
    await settle();
    expect(t.spoken[0]).toBe(trying(t, true));
    expect(t.spoken.indexOf(helplinePlaced(lang))).toBeGreaterThan(0);
    expect(t.say()).not.toMatch(CLAIMS);
    if (lang === 'en-IN') expect(t.say()).not.toMatch(DEVANAGARI);
  });
});

describe.each(['en-IN', 'hi-IN'] as const)('other lines that used to overclaim (%s)', (lang) => {
  const hi = lang === 'hi-IN';
  const prepare = () => {
    const t = brain();
    if (!hi) t.saathi.setLanguage('en-IN');
    return t;
  };
  const elderOf = (t: ReturnType<typeof brain>) => (hi ? toDevanagari(t.db.get('protected_item').elder.addressAs) : t.db.get('protected_item').elder.addressAs);

  it('watch timeout shows a call card and says no call was made', () => {
    const t = prepare();
    t.hear('chakkar aa raha hai');
    t.hear('110');
    t.saathi.advance(15);
    t.hear('nahi, waisa hi hai');
    t.saathi.advance(10);
    const alert = t.db.get('alert').find((a) => a.title === 'Please call Mrs. Sharma');
    expect(alert?.severity).toBe('urgent');
    expect(alert?.message).toContain('Saathi has not phoned anyone');
    for (const a of t.db.get('alert')) expect(`${a.title} ${a.message}`).not.toMatch(/Guardian called|Saathi called/);
    expect(t.spoken.at(-1)).toBe(guardianCardShown(elderOf(t), 'Rahul', 'Mrs. Sharma', lang));
    if (!hi) expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it('an extra dose puts an urgent message on the app and offers 108 or 112', () => {
    const t = prepare();
    t.hear(hi ? 'Saathi, maine galti se double dose le liya' : 'Saathi, I took two Clopidogrel by mistake');
    expect(t.said()).toContain(hi ? '108 या 112' : '108 or 112');
    expect(t.said()).toContain(hi ? 'ऐप पर Rahul के लिए ज़रूरी संदेश' : 'urgent message for Rahul on the app');
    expect(t.said()).not.toMatch(/they will tell you|वे बताएंगे/);
    if (!hi) expect(t.said()).not.toMatch(DEVANAGARI);
  });

  it('a mild complaint leaves a message on the app', () => {
    const t = prepare();
    t.hear(hi ? 'chakkar aa raha hai' : 'I feel dizzy');
    expect(t.said()).toContain(messageOnApp('Rahul', lang));
    expect(t.said()).not.toMatch(/letting Rahul know|खबर कर रही/);
  });

  it('"I will call her" from the family is relayed as what they said', async () => {
    const t = prepare();
    t.hear('saathi, kya main aam kha sakti hoon?');
    const c = t.db.get('consult').at(-1)!;
    t.saathi.answerConsult(c.id, { choice: 'will_call' });
    await new Promise((r) => setTimeout(r, 5));
    expect(t.said()).toContain(hi ? 'Rahul ने कहा है कि वे आपको फ़ोन करेंगे' : 'Rahul says they will call you');
    expect(t.said()).not.toMatch(/shortly|अभी फोन/);
    if (!hi) expect(t.said()).not.toMatch(DEVANAGARI);
  });
});

describe('direct answers say the message is on the app', () => {
  it.each(['stop_calling', 'rule_change'] as const)('%s', (kind) => {
    for (const [lang, on] of [['en-IN', 'on the app'], ['hi-IN', 'ऐप पर'], ['kn-IN', 'ಆ್ಯಪ್‌ನಲ್ಲಿ']] as const) {
      const line = directAnswer(kind, lang, 'Amma', 'Rahul');
      expect(line).toContain(on);
      expect(line).not.toMatch(/I will tell|बता दूँगी/);
    }
  });
});
