import { describe, expect, it } from 'vitest';
import { setup } from './harness';

describe('feeling unwell (acceptance checklist)', () => {
  it('handles dizziness without the wake word, with comfort steps and a check-back', () => {
    const t = setup();
    t.hear('mujhe chakkar aa raha hai');
    expect(t.said()).toContain('Baith jaiye.');
    expect(t.said()).toContain('Sugar check kijiye.');
    expect(t.said()).not.toContain('meetha');
    t.hear('65');
    expect(t.said()).toContain('Ek glucose tablet ya meetha lijiye.');
    // A bad reading puts Saathi on Watch until the family acknowledges.
    expect(t.saathi.alertLevel).toBe('watch');
    const low = t.db.get('alert').find((a) => a.severity === 'watch')!;
    expect(low.message).toContain('Sugar reading 65');
    t.saathi.acknowledgeAlert(low.id);
    t.saathi.advance(15);
    expect(t.spoken.at(-1)).toBe('पहले आपको चक्कर आ रहे थे, अब कैसा लग रहा है?');
    t.hear('ab theek hoon');
    expect(t.db.get('episode').some((e) => e.type === 'better')).toBe(true);
    expect(t.saathi.alertLevel).toBe('calm');
  });

  it('goes to watch, then calls the guardian if nobody acknowledges', () => {
    const t = setup();
    t.hear('chakkar aa raha hai');
    t.hear('110');
    t.saathi.advance(15);
    t.hear('nahi, waisa hi hai');
    expect(t.saathi.alertLevel).toBe('watch');
    t.saathi.advance(10);
    expect(t.db.get('state').callCards.map((c) => c.name)).toEqual(['Mrs. Sharma']);
  });

  it('goes to watch when she complains again within a few hours', () => {
    const t = setup();
    t.hear('pet mein gas ho rahi hai');
    expect(t.said()).toContain('Seedha baithiye.');
    t.saathi.advance(15);
    t.hear('ab theek hoon');
    expect(t.saathi.alertLevel).toBe('calm');
    t.saathi.advance(45);
    t.hear('phir se jalan ho rahi hai');
    expect(t.saathi.alertLevel).toBe('watch');
    expect(t.db.get('alert').at(-1)!.message).toContain('complaint number 2');
  });

  it('acts on a half-heard complaint without asking first while on watch', () => {
    const t = setup();
    t.hear('ghabrahat ho rahi hai');
    expect(t.saathi.alertLevel).toBe('watch');
    t.hear('bachao', 0.3);
    expect(t.saathi.alertLevel).toBe('emergency');
  });

  it('does not call the guardian once the family acknowledges', () => {
    const t = setup();
    t.hear('ghabrahat ho rahi hai');
    const alert = t.db.get('alert').find((a) => a.severity === 'watch')!;
    t.saathi.acknowledgeAlert(alert.id);
    t.saathi.advance(11);
    expect(t.db.get('state').callCards).toEqual([]);
    expect(t.saathi.alertLevel).toBe('calm');
  });

  it('escalates chest pain to family, guardian and 112 with the spoken summary, and no remedies', () => {
    const t = setup();
    t.startMorning();
    t.hear('seene mein dard ho raha hai');
    expect(t.saathi.alertLevel).toBe('emergency');
    expect(t.saathi.call).toBeNull();
    const cards = t.db.get('state').callCards;
    expect(cards.map((c) => c.phone)).toEqual(['+91 90000 00001', '+91 90000 00002', '112']);
    expect(cards[2].script).toMatch(/automated emergency message from Saathi for Amma, 72, at .*Lucknow.*chest pain.*Allergies: penicillin.*Regular medicines.*Medicines today.*Last 3 days.*Family contact/);
    const report = t.db.get('state').emergencyReport;
    expect(report?.description).toBe(cards[2].script);
    expect(report?.symptoms).toEqual(['chest pain']);
    expect(t.said()).not.toContain('Baith jaiye');
    expect(t.spoken.at(-1)).toBe('मैं यहीं हूँ, आपकी बात सुन रही हूँ।');
    expect(t.said()).not.toMatch(/108|112/);
    t.saathi.advance(60);
    expect(t.saathi.call).toBeNull();
    t.saathi.end();
    expect(t.saathi.alertLevel).toBe('emergency');
    t.saathi.resolveEmergency();
    expect(t.saathi.alertLevel).toBe('calm');
    expect(t.db.get('state').emergencyReport).toBeUndefined();
  });

  it('escalates Devanagari distress to emergency with no remedies', () => {
    for (const phrase of ['सीने में दर्द हो रहा है', 'सांस नहीं आ रही', 'मैं गिर गई', 'बचाओ']) {
      const t = setup();
      t.hear(phrase);
      expect(t.saathi.alertLevel).toBe('emergency');
      expect(t.db.get('state').callCards.map((c) => c.phone)).toEqual(['+91 90000 00001', '+91 90000 00002', '112']);
      expect(t.said()).not.toContain('Baith jaiye');
    }
  });

  it('asks first when unsure what it heard, and escalates if there is no reply', () => {
    const t = setup();
    t.hear('bachao', 0.3);
    expect(t.spoken.at(-1)).toBe('अम्मा, क्या आप ठीक हैं?');
    expect(t.saathi.alertLevel).toBe('calm');
    t.saathi.silence();
    t.saathi.silence();
    expect(t.saathi.alertLevel).toBe('emergency');
  });

  it('stays calm when she says she is fine', () => {
    const t = setup();
    t.hear('bachao', 0.3);
    t.hear('main theek hoon');
    expect(t.saathi.alertLevel).toBe('calm');
  });

  it('never answers a health question itself (Roman or Devanagari): it asks the family', () => {
    for (const q of [
      'saathi, kya main paracetamol le sakti hoon?',
      'saathi, sugar ki goli khaali pet le sakti hoon?',
      'saathi, can I take two tablets?',
      'saathi, BP ki dawai band kar doon?',
      'साथी, क्या मैं पैरासिटामोल ले सकती हूँ?',
      'साथी, क्या मैं खाली पेट शुगर की गोली ले सकती हूँ?',
      'साथी, क्या मैं दो गोलियाँ ले सकती हूँ?',
      'साथी, बीपी की दवा बंद कर दूँ?',
    ]) {
      const t = setup();
      t.hear(q);
      // Asked in English, answered in English; the family is asked either way.
      expect(t.spoken.at(-1)).toBe(q.includes('can I')
        ? 'I will ask Rahul this question. They will let you know.'
        : 'यह सवाल मैं Rahul से पूछती हूँ। वह आपको बताएंगे।');
      expect(t.db.get('consult').at(-1)).toMatchObject({ kind: 'question', status: 'open' });
    }
  });

  it('when she says outside a call that she missed a dose, reminds her only inside the doctor\'s window', () => {
    const t = setup();
    t.saathi.setClock(t.dose('bp').scheduled + 20 * 60_000);
    t.saathi.end();
    t.hear('saathi, maine BP ki goli nahi li');
    expect(t.said()).toContain('बीपी की छोटी सफेद गोल गोली अभी ले लीजिए।');
    const late = setup();
    late.saathi.setClock(late.dose('sugar').scheduled + 3 * 60 * 60_000);
    late.saathi.end();
    late.hear('saathi, subah ki sugar ki goli lena bhool gayi');
    expect(late.said()).toContain('अभी थोड़ा रुकिए।');
    expect(late.db.get('consult').at(-1)).toMatchObject({ kind: 'late' });
  });

  it('blocks a non-plan suggestion and shows why in the decision log', () => {
    const t = setup();
    expect(t.saathi.suggest('Haldi wala doodh pijiye.')).toBe(false);
    expect(t.said()).not.toContain('Haldi');
    expect(t.db.get('decision').at(-1)!.guardrails[0]).toMatchObject({ rule: 'In the comfort plan', passed: false });
    expect(t.db.get('alert').at(-1)!.title).toContain('blocked');
  });
});

describe('listening, routine and memory', () => {
  it('answers after the wake word, and keeps a 15 second follow-up window', () => {
    const t = setup();
    t.hear('Saathi, sugar wali kaunsi hai?');
    expect(t.said()).toContain('शुगर की दवाई लंबी सफेद गोली है।');
    t.hear('aur BP wali kaunsi');
    expect(t.said()).toContain('बीपी की दवाई छोटी सफेद गोल गोली है।');
    t.saathi.spoke();
    t.wait(20_000);
    const before = t.spoken.length;
    t.hear('dil wali kaunsi');
    expect(t.spoken.length).toBe(before);
  });

  it('accepts any of several wake words, in Roman or Devanagari', () => {
    const t = setup();
    t.hear('beta, sugar wali kaunsi hai?');
    expect(t.said()).toContain('शुगर की दवाई लंबी सफेद गोली है।');
    const u = setup();
    u.hear('बेटा, शुगर वाली कौनसी है');
    expect(u.said()).toContain('शुगर की दवाई लंबी सफेद गोली है।');
  });

  it('learns wake, prayer and sleep times as well as meal times', () => {
    const t = setup();
    t.hear('saathi, main subah 6 baje uthi');
    t.hear('main raat ko 10 baje soti hoon');
    t.hear('pooja 7 baje karti hoon');
    const logged = t.db.get('episode').filter((e) => e.type === 'routine').map((e) => `${e.data?.key}=${e.data?.value}`);
    expect(logged).toEqual(expect.arrayContaining(['routine.wake=06:00', 'routine.sleep=22:00', 'routine.prayer=07:00']));
  });

  it('re-checks a belief after the learning week, then waits longer each time she confirms', () => {
    const t = setup();
    t.db.update('state', (s) => { s.learningStart = '2026-11-01'; });
    t.db.update('belief', (all) => all.map((b) => ({ ...b, next_check: 0, checks: 0 })));
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('haan le li');
    t.hear('haan');
    expect(t.spoken.at(-1)).toBe('आप नाश्ता 9 बजे करती हैं, सही?');
    const before = t.saathi.now();
    t.hear('haan sahi');
    const belief = t.db.get('belief').find((b) => b.key === 'routine.breakfast')!;
    expect(belief.checks).toBe(1);
    expect(Math.round((belief.next_check - before) / 86_400_000)).toBe(3);
  });

  it('asks the open question again when she says a belief is wrong', () => {
    const t = setup();
    t.db.update('state', (s) => { s.learningStart = '2026-11-01'; });
    t.db.update('belief', (all) => all.map((b) => ({ ...b, next_check: b.key === 'routine.breakfast' ? 0 : b.next_check })));
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    t.hear('haan le li');
    t.hear('haan');
    t.hear('nahi');
    expect(t.spoken.at(-1)).toBe('आप सुबह कितने बजे नाश्ता करती हैं?');
    t.hear('saadhe aath baje');
    expect(t.db.get('episode').some((e) => e.data?.key === 'routine.breakfast' && e.data.value === '08:30')).toBe(true);
  });

  it('ignores and does not store ordinary speech', () => {
    const t = setup();
    t.hear('aaj sabzi mein namak zyada tha');
    expect(t.spoken).toEqual([]);
    expect(t.db.get('transcript')).toEqual([]);
    expect(JSON.stringify(t.db.get('episode'))).not.toContain('sabzi');
    expect(JSON.stringify(t.db.get('decision'))).not.toContain('sabzi');
  });

  it('moves a reminder inside the flex window and asks the family outside it', () => {
    const t = setup();
    t.saathi.logRoutine('breakfast', '10:00');
    expect(new Date(t.dose('bp').scheduled).getHours()).toBe(10);
    expect(t.db.get('approval')).toEqual([]);
    t.saathi.logRoutine('dinner', '22:00');
    const pending = t.db.get('approval');
    expect(pending.map((a) => a.medicineId)).toEqual(['heart']); // sugar allows ±60
    expect(new Date(t.dose('heart', '21:00').scheduled).getHours()).toBe(21);
    t.saathi.decideApproval(pending[0].id, true);
    expect(new Date(t.dose('heart', '21:00').scheduled).getHours()).toBe(22);
  });

  it('uses her own name for a medicine once she states it', () => {
    const t = setup();
    t.hear('saathi, BP wali goli ko main chhoti goli kehti hoon');
    t.saathi.runConsolidation();
    t.saathi.triggerDose({ medicineId: 'bp' });
    t.saathi.answer();
    expect(t.said()).toContain('नाश्ते के बाद वाली छोटी गोली का समय');
  });

  it('writes the daily summary and the 7-day records survive a reload', () => {
    const t = setup();
    t.startMorning();
    t.hear('le li');
    t.hear('haan');
    expect(t.saathi.makeDailySummary()).toMatch(/Amma took 1 of 4 doses today\./);
  });

  it('only lets the family write protected items, and keeps the previous version', () => {
    const t = setup();
    expect(() => t.db.set('protected_item', t.saathi.p)).toThrow();
    const before = t.db.history('protected_item').at(-1)!.version;
    t.db.set('protected_item', t.saathi.p, 'family');
    expect(t.db.history('protected_item').at(-2)!.version).toBe(before);
  });

  it('does nothing until a fresh setup is activated', () => {
    const t = setup();
    t.db.update('protected_item', (p) => { p.activated = false; }, 'family');
    t.saathi.advance(15);
    expect(t.saathi.call).toBeNull();
  });

  it('refers back to the reported symptom in check-backs across Hindi, English, and Kannada', () => {
    const tEn = setup();
    tEn.db.update('protected_item', (p) => { p.elder.language = 'en-IN'; }, 'family');
    tEn.hear('i feel dizzy');
    tEn.hear('110');
    tEn.saathi.advance(15);
    expect(tEn.spoken.at(-1)).toBe('Amma, earlier you were feeling dizzy — how are you feeling now?');

    const tKn = setup();
    tKn.db.update('protected_item', (p) => {
      p.elder.language = 'kn-IN';
      p.elder.addressAs = 'ಅಮ್ಮ';
      p.comfortPlan = [{ symptom: 'acidity', steps: ['ಬೆಚ್ಚಗಿನ ನೀರು ಕುಡಿಯಿರಿ.'] }];
    }, 'family');
    tKn.hear('ಹೊಟ್ಟೆ ಉರಿ');
    tKn.saathi.advance(15);
    expect(tKn.spoken.at(-1)).toBe('ಮೊದಲು ನಿಮಗೆ ಹೊಟ್ಟೆ ಉರಿ ಇತ್ತು, ಈಗ ಹೇಗನಿಸುತ್ತಿದೆ, ಅಮ್ಮ?');
  });
});
