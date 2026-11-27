import { addDays, atTime, dateKey } from '../logic/time';
import type { Belief, Dose, Episode, ProtectedItem, Tables } from './types';

export const seedProtected = (): ProtectedItem => ({
  elder: {
    name: 'Amma', age: 72, language: 'hi-IN', addressAs: 'Amma',
    address: '14, Sample Colony, Indira Nagar, Lucknow 226016',
    conditions: ['diabetes', 'high blood pressure', 'heart stent (2023)'],
    allergies: ['penicillin'], avoid: ['grapefruit', 'sweets'], hasGlucometer: true, canTakePhotos: false,
  },
  medicines: [
    { id: 'bp', name: 'BP', purpose: 'bp', description: 'chhoti safed gol goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '09:00', anchor: 'breakfast' }] },
    { id: 'sugar', name: 'Sugar', purpose: 'sugar', description: 'lambi safed goli', unit: 'goli', quantity: 1, flexMin: 60,
      schedule: [{ time: '09:00', anchor: 'breakfast' }, { time: '21:00', anchor: 'dinner' }] },
    { id: 'heart', name: 'Heart', purpose: 'heart', description: 'gulabi capsule', unit: 'capsule', quantity: 1, flexMin: 30,
      schedule: [{ time: '21:00', anchor: 'dinner' }] },
  ],
  combinations: [{ a: 'Heart', b: 'ibuprofen', note: 'Painkillers like ibuprofen should not be taken with the heart capsule.' }],
  comfortPlan: [
    { symptom: 'dizzy', steps: ['Baith jaiye.', 'Sugar check kijiye.'], lowSugarStep: 'Ek glucose tablet ya meetha lijiye.', lowSugarBelow: 70 },
    { symptom: 'acidity', steps: ['Gungune paani ki chuski lijiye.', 'Seedha baithiye.'] },
    { symptom: 'sleep', steps: ['Aankhen band karke dheere saans lijiye.'] },
  ],
  contacts: {
    family: { name: 'Rahul', relation: 'son', phone: '+91 90000 00001' },
    guardian: { name: 'Mrs. Sharma', relation: 'neighbour', phone: '+91 90000 00002' },
    emergency: { name: 'Emergency services', relation: 'emergency', phone: '112' },
  },
  settings: { homeListening: true, confidenceThreshold: 0.6, wakeWord: 'saathi' },
  declarationAccepted: true,
  activated: true,
});

/** Six days of made-up history so the dashboard has something to show. */
function history(p: ProtectedItem, today: string): { dose: Dose[]; episode: Episode[] } {
  const dose: Dose[] = [];
  const missed = new Set(['5:sugar:21:00', '2:bp:09:00', '4:heart:21:00']);
  for (let ago = 6; ago >= 1; ago--) {
    const date = addDays(today, -ago);
    for (const m of p.medicines) {
      for (const s of m.schedule) {
        const scheduled = atTime(date, s.time);
        const skip = missed.has(`${ago}:${m.id}:${s.time}`);
        dose.push({
          id: `${date}:${m.id}:${s.time}`, medicineId: m.id, date, slot: s.time, scheduled, rung: true, callbacks: 0,
          status: skip ? 'missed' : 'taken', confirmedAt: skip ? undefined : scheduled + 6 * 60_000, attempts: skip ? 2 : 1,
          transcript: skip ? '' : 'haan le li',
        });
      }
    }
  }
  const at = (ago: number, time: string) => atTime(addDays(today, -ago), time);
  const episode: Episode[] = [
    { id: 'seed1', ts: at(3, '14:00'), type: 'distress', text: 'Felt dizzy', confidence: 0.9, salience: 1 },
    { id: 'seed2', ts: at(3, '14:01'), type: 'comfort_step', text: 'Baith jaiye. Sugar check kijiye.', confidence: 1, salience: 0.5 },
    { id: 'seed3', ts: at(3, '14:20'), type: 'better', text: 'Felt better after resting', confidence: 0.9, salience: 0.5 },
    { id: 'seed4', ts: at(1, '09:10'), type: 'routine', text: 'Breakfast at 09:00', confidence: 1, salience: 0.3, data: { key: 'routine.breakfast', value: '09:00' } },
  ];
  return { dose, episode };
}

export function seedTables(now = Date.now()): Tables {
  const today = dateKey(now);
  const p = seedProtected();
  const { dose, episode } = history(p, today);
  const belief: Belief[] = [
    { key: 'routine.breakfast', value: '09:00', confidence: 0.8, evidence_episode_ids: ['seed4'], next_check: atTime(today, '23:00') },
    { key: 'routine.dinner', value: '21:00', confidence: 0.7, evidence_episode_ids: [], next_check: atTime(today, '23:00') },
  ];
  return {
    protected_item: p,
    stock: [{ medicineId: 'bp', count: 12, seq: 0 }, { medicineId: 'sugar', count: 20, seq: 0 }, { medicineId: 'heart', count: 6, seq: 0 }],
    dose, episode, belief, task: [], alert: [], approval: [], reminder: [], decision: [], transcript: [], summary: [], photo: [],
    // The demo clock starts a little before the morning medicines; today is day 7 of the learning phase.
    state: { clock: { sim: atTime(today, '08:45'), real: now }, alertLevel: 'calm', callCards: [], learningStart: addDays(today, -6), learnIndex: 0, seq: 1 },
  };
}

/** An empty setup: nothing happens until the family fills it in and accepts the declaration. */
export function blankTables(now = Date.now()): Tables {
  const base = seedTables(now);
  const contact = (relation: string) => ({ name: '', relation, phone: '' });
  return {
    ...base,
    protected_item: {
      elder: { name: '', age: 70, language: 'hi-IN', addressAs: 'Amma', address: '', conditions: [], allergies: [], avoid: [], hasGlucometer: false, canTakePhotos: false },
      medicines: [], combinations: [], comfortPlan: [],
      contacts: { family: contact('family'), guardian: contact('neighbour'), emergency: { name: 'Emergency services', relation: 'emergency', phone: '112' } },
      settings: base.protected_item.settings, declarationAccepted: false, activated: false,
    },
    stock: [], dose: [], episode: [], belief: [],
    state: { ...base.state, learningStart: dateKey(now) },
  };
}

/** What still has to be done before Saathi may be activated. */
export function activationProblems(p: ProtectedItem): string[] {
  return [
    !p.elder.name.trim() && 'Enter the elder’s name',
    !p.medicines.length && 'Add at least one medicine',
    p.medicines.some((m) => !m.name.trim() || !m.description.trim() || !m.schedule.length) && 'Give every medicine a name, a description and a time',
    (!p.contacts.family.name.trim() || !p.contacts.family.phone.trim()) && 'Add the family contact',
    !p.declarationAccepted && 'Accept the declaration',
  ].filter((x): x is string => !!x);
}
