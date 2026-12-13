import { syncHealthBeliefs } from '../logic/healthMemory';
import { addDays, atTime, dateKey, MINUTE } from '../logic/time';
import { dueOn } from '../logic/scheduler';
import type { Alert, Belief, Consult, Dose, Elder, Episode, ImageRecord, ProtectedItem, Tables } from './types';

export const seedProtected = (lang: Elder['language'] = 'hi-IN'): ProtectedItem => {
  const en = lang === 'en-IN';
  return {
  elder: {
    name: 'Amma', age: 72, language: en ? 'en-IN' : 'hi-IN', addressAs: 'Amma', gender: 'female',
    address: '14, Sample Colony, Indira Nagar, Lucknow 226016',
    conditions: ['diabetes', 'high blood pressure', 'heart stent (2023)'],
    allergies: ['penicillin'], avoid: ['grapefruit', 'sweets'], hasGlucometer: true, canTakePhotos: false,
    allowed: en ? ['lentils', 'flatbread', 'vegetables', 'yoghurt'] : ['dal', 'roti', 'sabzi', 'dahi'], hasBpMachine: false, proofPhotoIds: [],
  },
  medicines: [
    { id: 'bp', name: 'BP', purpose: 'bp', description: en ? 'small white round tablet' : 'chhoti safed gol goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '09:00', anchor: 'breakfast' }], storage: en ? 'kitchen cupboard' : 'rasoi ki almari', extraDoseRisk: 'low' },
    { id: 'sugar', name: 'Sugar', purpose: 'sugar', description: en ? 'long white tablet' : 'lambi safed goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '09:00', anchor: 'breakfast' }, { time: '21:00', anchor: 'dinner' }], storage: en ? 'kitchen cupboard' : 'rasoi ki almari', extraDoseRisk: 'high' },
    { id: 'heart', name: 'Heart', purpose: 'heart', description: en ? 'pink capsule' : 'gulabi capsule', unit: 'capsule', quantity: 1, flexMin: 30,
      schedule: [{ time: '21:00', anchor: 'dinner' }], storage: en ? 'bedroom side table' : 'bedroom ki side table', extraDoseRisk: 'high' },
  ],
  combinations: [{ a: 'Heart', b: 'ibuprofen', note: 'Painkillers like ibuprofen should not be taken with the heart capsule.' }],
  comfortPlan: en ? [
    { symptom: 'dizzy', steps: ['Sit down.', 'Check your sugar.'], lowSugarStep: 'Take a glucose tablet or something sweet.', lowSugarBelow: 70 },
    { symptom: 'acidity', steps: ['Sip some lukewarm water.', 'Sit upright.'] },
    { symptom: 'sleep', steps: ['Close your eyes and breathe slowly.'] },
  ] : [
    { symptom: 'dizzy', steps: ['Baith jaiye.', 'Sugar check kijiye.'], lowSugarStep: 'Ek glucose tablet ya meetha lijiye.', lowSugarBelow: 70 },
    { symptom: 'acidity', steps: ['Gungune paani ki chuski lijiye.', 'Seedha baithiye.'] },
    { symptom: 'sleep', steps: ['Aankhen band karke dheere saans lijiye.'] },
  ],
  contacts: {
    family: { name: 'Rahul', relation: 'son', phone: '+91 90000 00001' },
    guardian: { name: 'Mrs. Sharma', relation: 'neighbour', phone: '+91 90000 00002' },
    emergency: { name: 'Emergency services', relation: 'emergency', phone: '112' },
  },
  settings: { homeListening: true, confidenceThreshold: 0.6, wakeWord: 'saathi, beta' },
  declarationAccepted: true,
  declaration: { accurate: true, doctorReviewed: true, terms: true },
  activated: true,
  };
};

/** Small deterministic random numbers, so the sample history is the same on every load. */
function random(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

const HISTORY_DAYS = 60;

/**
 * Two months of made-up history with patterns worth finding: night doses are missed more
 * than morning ones (less so this month), the morning dose is confirmed about 20 minutes late,
 * breakfast moved from 8:30 to 9:00 three weeks ago, and dizziness comes in the afternoon.
 */
function history(p: ProtectedItem, today: string, lang: Elder['language'] = 'hi-IN') {
  const en = lang === 'en-IN';
  const rnd = random(7);
  const dose: Dose[] = [];
  const episode: Episode[] = [];
  const alert: Alert[] = [];
  const consult: Consult[] = [];
  const at = (ago: number, time: string) => atTime(addDays(today, -ago), time);
  const add = (e: Omit<Episode, 'id' | 'confidence'> & { confidence?: number }) => episode.push({ id: `seed-${episode.length}`, confidence: 1, ...e });

  for (let ago = HISTORY_DAYS; ago >= 1; ago--) {
    const date = addDays(today, -ago);
    const recent = ago <= 30;
    for (const m of p.medicines) {
      if (!dueOn(m, date)) continue;
      for (const s of m.schedule) {
        const night = s.time >= '19:00';
        const scheduled = atTime(date, s.time);
        const missChance = night ? (recent ? 0.1 : 0.22) : (recent ? 0.03 : 0.06);
        const roll = rnd();
        const base = { id: `${date}:${m.id}:${s.time}`, medicineId: m.id, date, slot: s.time, scheduled, rung: true };
        if (roll < missChance) {
          dose.push({ ...base, status: 'missed', attempts: 2, missedRings: 2, callbacks: 0, transcript: '' });
          alert.push({ id: `seed-a-${alert.length}`, ts: scheduled + 30 * MINUTE, severity: 'urgent', title: `Missed dose: ${m.name} (${s.time})`, message: `Amma has not confirmed the ${m.name} dose.`, acknowledged: true });
          continue;
        }
        if (recent && roll > 0.985) {
          dose.push({ ...base, status: 'unsure', attempts: 1, callbacks: 0,           transcript: en ? 'not sure' : 'yaad nahi' });
          consult.push({
                      id: `seed-c-${consult.length}`, ts: scheduled + 5 * MINUTE, kind: 'unsure', doseId: base.id, heard: en ? 'not sure' : 'yaad nahi',
            summary: `Amma is not sure whether she took the ${m.name} dose due at ${s.time}`, options: ['skip', 'take_now', 'will_call'],
            status: 'answered', answer: { choice: 'skip', ts: scheduled + 20 * MINUTE }, relayed: true,
          });
          continue;
        }
        // Morning doses wait for breakfast: about 20 minutes late. Night doses are close to time.
        const delay = night ? 3 + Math.round(rnd() * 12) : 8 + Math.round(rnd() * 25);
        const callbacks = rnd() < 0.08 ? 1 : 0;
        dose.push({ ...base, status: 'taken', confirmedAt: scheduled + (delay + callbacks * 30) * MINUTE, attempts: 1 + callbacks, callbacks, transcript: en ? 'yes, I took it' : 'haan le li' });
      }
    }
    // Breakfast at 8:30 until three weeks ago, then 9:00; logged every few days.
    if (ago % 3 === 0) add({ ts: at(ago, '09:30'), type: 'routine', text: '', salience: 0.3, data: { key: 'routine.breakfast', value: ago > 21 ? '08:30' : '09:00' } });
    if (ago % 4 === 0) add({ ts: at(ago, '21:30'), type: 'routine', text: '', salience: 0.3, data: { key: 'routine.dinner', value: '21:00' } });
  }
  // Symptoms: afternoon dizziness, more often this month; a little acidity at night.
  for (const [ago, time] of [[27, '14:20'], [19, '15:05'], [11, '14:40'], [3, '14:00'], [45, '15:30']] as const) {
    add({ ts: at(ago, time), type: 'distress',     text: en ? 'Reported dizziness: "I feel dizzy"' : 'Reported dizziness: "chakkar aa raha hai"', salience: 1, confidence: 0.9 });
        add({ ts: at(ago, time) + MINUTE, type: 'comfort_step', text: en ? 'Sit down. Check your sugar.' : 'Baith jaiye. Sugar check kijiye.', salience: 0.5 });
    add({ ts: at(ago, time) + 20 * MINUTE, type: 'better', text: 'Felt better after dizziness', salience: 0.5 });
  }
  for (const ago of [22, 8]) add({ ts: at(ago, '22:10'), type: 'distress', text: en ? 'Reported acidity: "burning in my chest"' : 'Reported acidity: "seene mein jalan"', salience: 1, confidence: 0.9 });
  const night = p.medicines.find((m) => m.id === 'heart') ?? p.medicines.find((m) => m.schedule.some((s) => s.time >= '19:00'));
  if (night) for (const ago of [16, 5]) add({ ts: at(ago, '21:15'), type: 'forgot', text: `Forgot to take ${night.name} (21:00)`, salience: 0.8 });
  return { dose, episode, alert, consult };
}

/** Sample photos for the demo, served from client/public/demo-photos (credits in CREDITS.txt there). */
export const DEMO_PHOTO_PREFIX = 'demo:';
export const demoPhotoUrl = (blobId: string): string | null =>
  blobId.startsWith(DEMO_PHOTO_PREFIX) && /^[a-z0-9-]+$/.test(blobId.slice(DEMO_PHOTO_PREFIX.length)) ? `/demo-photos/${blobId.slice(DEMO_PHOTO_PREFIX.length)}.jpg` : null;

/** One photo the family "uploaded" during registration, already read and confirmed by them. */
function demoImages(now: number): ImageRecord[] {
  const day = 24 * 60 * MINUTE;
  return [{
    id: 'demo-img-amlo', blobId: `${DEMO_PHOTO_PREFIX}amlodipine`, kind: 'medicine_strip', subjectKey: 'amlodipine-5mg',
    description: 'A bottle of Amlodipine 5 mg (Apo-Amlo 5) tablets, with small round white tablets in a pill box.',
    fields: { name: 'Amlodipine', strength: '5 mg', appearance: 'small round white tablet' },
    medicineId: 'bp', capturedAt: now - 58 * day, version: 1, previousVersionIds: [], status: 'approved', confidence: 0.92, readable: true,
  }];
}

/** The demo shown in the app: Amma, 72, three medicines a day and a multivitamin every other day. Sample data, not advice. */
export function demoTables(now = Date.now(), lang: Elder['language'] = 'hi-IN'): Tables {
  const en = lang === 'en-IN';
  const today = dateKey(now);
  const p = seedProtected(lang);
  const storage = en ? 'kitchen cupboard' : 'rasoi ki almari';
  p.elder = { ...p.elder, conditions: ['thyroid', 'diabetes', 'high blood pressure'] };
  p.medicines = [
    { id: 'thyroid', name: 'Thyroxine 50 mcg', purpose: 'thyroid', description: en ? 'tiny white tablet' : 'bahut chhoti safed goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '07:00', anchor: 'wake', food: 'empty' }], storage, extraDoseRisk: 'unknown' },
    { id: 'sugar', name: 'Glimepiride 1 mg', purpose: 'sugar', description: en ? 'long white tablet' : 'lambi safed goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '12:30', anchor: 'lunch', food: 'before' }], storage, extraDoseRisk: 'high' },
    { id: 'bp', name: 'Amlodipine 5 mg', purpose: 'bp', description: en ? 'small white round tablet' : 'chhoti safed gol goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '21:00', anchor: 'dinner', food: 'after' }], storage, extraDoseRisk: 'low' },
    { id: 'vitamin', name: 'Multivitamin', purpose: 'vitamin', description: en ? 'orange oval tablet' : 'narangi lambi goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '15:00', anchor: 'lunch', food: 'after' }], storage, extraDoseRisk: 'unknown', everyDays: 2, startDate: today },
  ];
  // The demo shows the full emergency flow, so the emergency services are contacted too.
  p.settings = { ...p.settings, callEmergencyServices: true };
  p.combinations = [];
  const tables = seedTables(now, p, lang);
  // Enough stock that the demo calls don't also ask for a count.
  tables.stock = p.medicines.map((m) => ({ medicineId: m.id, count: 20, seq: 0 }));
  tables.image = demoImages(now);
  // The morning tablet is already taken, so the family page and a family call have something true to report.
  const id = `${today}:thyroid:07:00`;
  const said = en ? 'yes, I took it' : 'haan le li';
  tables.dose.push({ id, medicineId: 'thyroid', date: today, slot: '07:00', scheduled: atTime(today, '07:00'), status: 'taken', confirmedAt: atTime(today, '07:10'), attempts: 1, callbacks: 0, rung: true, transcript: said });
  tables.episode.push({ id: 'seed-demo-taken', ts: atTime(today, '07:10'), type: 'dose_taken', text: 'Thyroxine 50 mcg (07:00) taken', confidence: 1, salience: 0.5, data: { medicineId: 'thyroid', doseId: id, said } });
  tables.belief = tables.belief.map((b) => (b.key === 'routine.wake' ? { ...b, value: '06:45' } : b));
  tables.belief.push({ key: 'routine.lunch', value: '13:00', confidence: 0.7, evidence_episode_ids: [], next_check: atTime(addDays(today, 3), '12:00'), checks: 1, source: 'elder', date: addDays(today, -1) });
  // A little before the before-lunch tablet.
  tables.state.clock = { sim: atTime(today, '12:15'), real: now };
  return tables;
}

export function seedTables(now = Date.now(), given?: ProtectedItem, lang: Elder['language'] = 'hi-IN'): Tables {
  // Without her own details, the sample is in the language asked for.
  const p = given ?? seedProtected(lang);
  const today = dateKey(now);
  const { dose, episode, alert, consult } = history(p, today, lang);
  const later = atTime(addDays(today, 3), '12:00');
  // Breakfast comes first: it is the belief that is re-checked first in chat.
  const learnedDate = addDays(today, -1);
  const seededDate = addDays(today, -HISTORY_DAYS);
  const belief: Belief[] = syncHealthBeliefs(
    p,
    [
      { key: 'routine.breakfast', value: '09:00', confidence: 0.8, evidence_episode_ids: [], next_check: atTime(today, '23:00'), checks: 2, source: 'elder', date: learnedDate },
      { key: 'routine.dinner', value: '21:00', confidence: 0.7, evidence_episode_ids: [], next_check: atTime(today, '23:00'), checks: 2, source: 'elder', date: learnedDate },
      { key: 'routine.wake', value: '06:00', confidence: 0.7, evidence_episode_ids: [], next_check: later, checks: 1, source: 'elder', date: learnedDate },
      { key: 'routine.sleep', value: '22:00', confidence: 0.6, evidence_episode_ids: [], next_check: later, checks: 1, source: 'elder', date: learnedDate },
    ],
    'family',
    atTime(seededDate, '10:00'),
  );
  return {
    protected_item: p,
    stock: [{ medicineId: 'bp', count: 12, seq: 0 }, { medicineId: 'sugar', count: 20, seq: 0 }, { medicineId: 'heart', count: 6, seq: 0 }],
    dose, episode, belief, task: [], alert, approval: [], reminder: [], decision: [], transcript: [], summary: [], photo: [], consult, image: [],
    // The demo clock starts a little before the morning medicines. The learning week ended long ago.
    state: {
      clock: { sim: atTime(today, '08:45'), real: now }, alertLevel: 'calm', callCards: [], learningStart: addDays(today, -HISTORY_DAYS),
      learnIndex: 0, seq: 1, onboarding: { stage: 4, meet: { done: true, flags: [], lines: [] } },
    },
  };
}

/** Nothing registered yet: the app opens on the welcome page. */
export function blankTables(now = Date.now()): Tables {
  const contact = (relation: string) => ({ name: '', relation, phone: '' });
  return {
    protected_item: {
      elder: {
        name: '', age: 70, language: 'hi-IN', addressAs: 'Amma', gender: 'female', address: '', conditions: [], allergies: [], avoid: [],
        allowed: [], hasGlucometer: false, hasBpMachine: false, canTakePhotos: false, proofPhotoIds: [],
      },
      medicines: [], combinations: [], comfortPlan: [],
      contacts: { family: contact('son'), guardian: contact('neighbour'), emergency: { name: 'Emergency services', relation: 'emergency', phone: '112' } },
      settings: { homeListening: true, confidenceThreshold: 0.6, wakeWord: 'saathi, beta' },
      declarationAccepted: false, declaration: { accurate: false, doctorReviewed: false, terms: false }, activated: false,
    },
    stock: [], dose: [], task: [], episode: [], belief: [], alert: [], approval: [], reminder: [], decision: [], transcript: [], summary: [], photo: [], consult: [], image: [],
    state: { clock: { sim: now, real: now }, alertLevel: 'calm', callCards: [], learningStart: dateKey(now), learnIndex: 0, seq: 1, onboarding: { stage: 1 } },
  };
}

/** What still has to be done before Saathi may be activated. */
export function activationProblems(p: ProtectedItem): string[] {
  return [
    ...elderProblems(p), ...medicineProblems(p), ...contactProblems(p),
    !p.declarationAccepted && 'Tick all three parts of the declaration',
  ].filter((x): x is string => !!x);
}
export const elderProblems = (p: ProtectedItem) => [
  !p.elder.name.trim() && 'Enter their name',
  !p.elder.addressAs.trim() && 'Say what Saathi should call them',
  !p.elder.address.trim() && 'Enter their address (it is read out only in an emergency)',
].filter((x): x is string => !!x);
export const medicineProblems = (p: ProtectedItem) => [
  !p.medicines.length && 'Add at least one medicine',
  p.medicines.some((m) => !m.name.trim() || !m.description.trim() || !m.schedule.length) && 'Give every medicine a name, a description and a time',
].filter((x): x is string => !!x);
export const contactProblems = (p: ProtectedItem) => [
  (!p.contacts.family.name.trim() || !p.contacts.family.phone.trim()) && 'Add at least one trusted person with a phone number',
].filter((x): x is string => !!x);
