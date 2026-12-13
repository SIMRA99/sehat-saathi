import type { ImageKind } from '../../../server/photoShape';
import type { Call } from '../logic/doseCall';

export type Anchor = 'breakfast' | 'lunch' | 'dinner' | 'bath' | 'wake' | 'prayer' | 'sleep';
export type DoseStatus = 'pending' | 'taken' | 'missed' | 'unclear' | 'unsure';
export type AlertLevel = 'calm' | 'watch' | 'emergency';
import type { PoliceOutcome } from '../logic/police';
import type { RiskAssessment } from '../logic/risk';
import type { EmergencyReport } from '../logic/emergencyReport';

export type Route = 'reflex' | 'habit' | 'deliberate';

export interface Elder {
  name: string; age: number; language: 'hi-IN' | 'en-IN' | 'kn-IN'; addressAs: string; address: string;
  conditions: string[]; allergies: string[]; avoid: string[]; hasGlucometer: boolean; canTakePhotos: boolean;
  /** foods the family has said are fine */
  allowed?: string[]; hasBpMachine?: boolean;
  /** used for the verb forms in the registration conversation */
  gender?: 'female' | 'male';
  /** ids of `proof` photos: prescriptions, reports, discharge papers */
  proofPhotoIds?: string[];
}
export interface Slot {
  time: string; anchor: Anchor;
  /** food timing as the family entered it; absent means what the anchor phrase says ("after ...") */
  food?: 'before' | 'after' | 'empty';
}
/**
 * How risky an extra or doubled dose is, as told by the doctor.
 * Anything but "low" is treated as high: Saathi never decides on its own whether to take it.
 */
export type ExtraDoseRisk = 'high' | 'low' | 'unknown';
export interface Medicine {
  id: string; name: string; purpose: string; description: string; unit: 'goli' | 'capsule';
  quantity: number; schedule: Slot[];
  /** minutes either side of the prescribed time that the doctor allows */
  flexMin: number;
  /** id of a `tablet` photo */
  photoId?: string;
  /** where it is usually kept, in their words: "rasoi ki almari" */
  storage?: string;
  extraDoseRisk?: ExtraDoseRisk;
  /** absent or 1 = every day; 2 = every other day */
  everyDays?: number;
  /** `YYYY-MM-DD`, a day on which it IS due; absent means 2026-01-01 */
  startDate?: string;
}
export interface Declaration { accurate: boolean; doctorReviewed: boolean; terms: boolean }
export interface ComfortEntry { id?: string; symptom: string; steps: string[]; lowSugarStep?: string; lowSugarBelow?: number }
export interface Contact { name: string; relation: string; phone: string }
export interface Combination { id?: string; a: string; b: string; note: string }
export interface Settings {
  homeListening: boolean; confidenceThreshold: number; wakeWord: string;
  /** answer in whichever of Hindi, English or Kannada she is speaking; on unless set to false */
  followLanguage?: boolean;
  /** let speech-to-text detect the spoken language (Sarvam only; off until tested live) */
  detectSpokenLanguage?: boolean;
  /**
   * A room with other voices: Saathi stops talking only for her name, a request to stop, or distress
   * words, because other people's talk reads the same as hers in a transcript. On unless set to false.
   */
  noisyRoom?: boolean;
  /** which voice Saathi speaks with; absent means female */
  voice?: 'female' | 'male';
  /**
   * In an emergency, also ring the emergency helpline number set up on the server (a hospital or
   * ambulance desk). Saathi can never dial 108 or 112 itself. Off unless the family turns it on.
   */
  callEmergencyServices?: boolean;
  /** in an emergency Saathi phones the family and talks them through it; on unless set to false */
  callFamily?: boolean;
}

/** Safety-critical data. Only the Family screens write it; Saathi's logic only reads it. */
export interface ProtectedItem {
  elder: Elder; medicines: Medicine[]; combinations: Combination[]; comfortPlan: ComfortEntry[];
  /** `family` is the main trusted person (any relation); `guardian` is an optional second, nearby person */
  contacts: { family: Contact; guardian: Contact; emergency: Contact };
  settings: Settings; declarationAccepted: boolean; activated: boolean; prescriptionPhotoId?: string;
  /** the three parts of the declaration; `declarationAccepted` is true only when all are ticked */
  declaration?: Declaration;
  /** who signed the terms, typed in full, and when (fast-track registration) */
  signature?: { name: string; at: number };
}

export interface StockRecord { medicineId: string; count: number; /** sequence number of the count */ seq: number; lowAlerted?: boolean }
export interface Dose {
  id: string; medicineId: string; date: string; slot: string; scheduled: number; status: DoseStatus;
  confirmedAt?: number; takenSeq?: number; attempts: number; callbacks: number; rung: boolean; transcript: string; note?: string;
  /** "I'll take it" check-ins already made for this dose */
  followUps?: number;
  /** rings nobody answered */
  missedRings?: number;
}
export type TaskKind = 'callback' | 'follow_up' | 'ring_again' | 'checkback' | 'watch_ack' | 'daily_summary';
export interface Task {
  id: string; kind: TaskKind; due: number; done: boolean; doseId?: string; symptom?: string; alertId?: string;
  /** How many minutes the elder asked to wait, when she made the promise, and her words. */
  promisedMin?: number; promisedAt?: number; said?: string;
}
export type EpisodeType =
  | 'distress' | 'comfort_step' | 'better' | 'alert' | 'dose_taken' | 'dose_missed' | 'dose_unsure' | 'dose_unclear'
  | 'correction' | 'routine' | 'med_name' | 'stock' | 'note' | 'forgot' | 'consult';
export interface Episode {
  id: string; ts: number; type: EpisodeType; text: string; confidence: number; salience: number;
  data?: { key?: string; value?: string; explicit?: boolean; minutes?: number; medicineId?: string; doseId?: string; said?: string };
}
export type MemorySource = 'registration' | 'family' | 'elder' | 'ai';
export type HealthFieldKey = 'allowed' | 'hasBpMachine' | 'proofPhotoIds' | 'prescriptionPhotoId' | 'tabletPhoto';

export interface Belief {
  key: string; value: string; confidence: number; evidence_episode_ids: string[]; next_check: number;
  /** how many times she has confirmed it in chat; sets the gap to the next check */
  checks?: number;
  /** provenance and date for versioned long-term memory */
  source?: MemorySource;
  date?: string;
  ts?: number;
  /** her own words, when she told Saathi this in conversation */
  said?: string;
  /** a readable name for a `fact.*` item ("Prayer", "Daughter's name") */
  label?: string;
}
export type Severity = 'info' | 'watch' | 'urgent' | 'emergency';
export interface Alert { id: string; ts: number; severity: Severity; title: string; message: string; acknowledged: boolean }
export interface ApprovalPayload {
  allowed?: string[];
  hasBpMachine?: boolean;
  proofPhotoIds?: string[];
  prescriptionPhotoId?: string;
  tabletPhotoId?: string;
  medicineId?: string;
  /** for photo notes: check the description, or say whether it is the same item as an earlier one */
  photoAction?: 'confirm' | 'same';
}
export interface Approval {
  id: string; ts: number; medicineId: string; slot: string; to: string; reason: string;
  /** set for a one-day shift; omitted for a standing change */
  date?: string; status: 'pending' | 'approved' | 'rejected';
  /** omitted for routine shifts; 'health' for elder/AI health-field updates; 'photo' for photo notes */
  kind?: 'routine' | 'health' | 'photo';
  field?: HealthFieldKey;
  fromValue?: string;
  toValue?: string;
  payload?: ApprovalPayload;
  source?: MemorySource;
  photoId?: string;
  /** the `image` row a photo approval is about */
  imageId?: string;
}
export interface Reminder { medicineId: string; slot: string; time: string; date?: string }
export interface GuardrailCheck { rule: string; passed: boolean; detail?: string }
export interface Decision {
  id: string; ts: number; heard: string; route: Route; intent: string; guardrails: GuardrailCheck[];
  options_considered: string[]; chosen: string; contacted: string[]; record_versions_used: Record<string, number>;
  review?: 'appropriate' | 'not_appropriate';
  /** the router's view of what was spoken for this decision, the second AI's answer, and the final words */
  risk?: RiskAssessment;
  police?: PoliceOutcome;
  said?: string;
  /** the AI's own wording for this turn, kept even when a safety check held it back */
  draft?: string;
  /** the tools the AI agent called while deciding */
  tools?: string[];
  /** why the AI gave no usable answer (timeout, error...), when it failed */
  aiError?: string;
  /** milliseconds from hearing her to Saathi's first words */
  ms?: number;
}
export interface TranscriptLine { id: string; ts: number; who: 'amma' | 'saathi'; text: string; context: 'dose' | 'chat' | 'distress'; /** set on every line Saathi speaks */ risk?: RiskAssessment }
export interface Summary { date: string; text: string; generatedAt: number }
export interface Photo { id: string; ts: number; kind: 'prescription' | 'strip' | 'tablet' | 'proof'; medicineId?: string; dataUrl: string }
/**
 * One version of what Saathi remembers about a photographed item. Only this text lives in the browser;
 * the original picture stays in server storage under `blobId`. An update adds a row and keeps the old ones.
 */
export interface ImageRecord {
  id: string; blobId: string; kind: ImageKind; subjectKey: string; description: string; fields: Record<string, string>;
  capturedAt: number; version: number;
  /** earlier versions of the same item, oldest first */
  previousVersionIds: string[];
  status: 'pending' | 'approved' | 'rejected';
  confidence: number;
  /** false when nothing could be read from it (blurry, no AI key, or the AI failed) */
  readable: boolean;
  /** a possible earlier record the family has not yet said yes or no to */
  maybeSameAs?: string;
  /** the medicine this photo is proof for (set automatically by name, or by the family) */
  medicineId?: string;
}
export interface CallCard { id: string; ts: number; name: string; relation: string; phone: string; script: string; result?: 'ok' | 'error' | 'already_calling' }

/** What the family can tell Saathi to do about a dose it would not decide on alone. */
export type ConsultChoice = 'take_now' | 'skip' | 'will_call';
export type ConsultKind = 'unsure' | 'late' | 'question' | 'blocked' | 'record_conflict';
/** A question Saathi could not safely answer itself, waiting for the family. */
export interface Consult {
  id: string; ts: number; kind: ConsultKind; doseId?: string;
  /** her words */
  heard: string;
  /** one line for the family */
  summary: string;
  options: ConsultChoice[];
  status: 'open' | 'answered';
  answer?: { choice?: ConsultChoice; text?: string; ts: number };
  /** Saathi has passed the answer on to her */
  relayed?: boolean;
}

/** What she said in the confirmation conversation at the end of registration. */
export interface MeetResult { done: boolean; flags: string[]; lines: Array<{ who: 'saathi' | 'elder'; text: string }> }
export interface AppState {
  clock: { sim: number; real: number }; alertLevel: AlertLevel; callCards: CallCard[]; learningStart: string; learnIndex: number; lastConsolidated?: string; seq: number;
  /** everything Saathi sent in the current emergency, shown on screen until it is resolved */
  emergencyReport?: EmergencyReport;
  /** registration progress: the stage reached (1-4) and the conversation result */
  onboarding?: { stage: number; meet?: MeetResult };
  /** unfinished dose call persisted so it survives page refresh */
  activeCall?: {
    call: Call;
    ringStarted: { sim: number; real: number };
    lastLine?: string;
    lastHeard?: string;
    heardFor?: string;
  } | null;
}

export interface Tables {
  protected_item: ProtectedItem; stock: StockRecord[]; dose: Dose[]; task: Task[]; episode: Episode[]; belief: Belief[];
  alert: Alert[]; approval: Approval[]; reminder: Reminder[]; decision: Decision[]; transcript: TranscriptLine[];
  summary: Summary[]; photo: Photo[]; consult: Consult[]; state: AppState; image: ImageRecord[];
}
export type TableName = keyof Tables;
