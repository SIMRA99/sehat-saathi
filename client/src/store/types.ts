export type Anchor = 'breakfast' | 'lunch' | 'dinner' | 'bath';
export type DoseStatus = 'pending' | 'taken' | 'missed' | 'unclear' | 'unsure';
export type AlertLevel = 'calm' | 'watch' | 'emergency';
export type Route = 'reflex' | 'habit' | 'deliberate';

export interface Elder {
  name: string; age: number; language: 'hi-IN' | 'en-IN'; addressAs: string; address: string;
  conditions: string[]; allergies: string[]; avoid: string[]; hasGlucometer: boolean; canTakePhotos: boolean;
}
export interface Slot { time: string; anchor: Anchor }
export interface Medicine {
  id: string; name: string; purpose: string; description: string; unit: 'goli' | 'capsule';
  quantity: number; schedule: Slot[]; flexMin: number;
}
export interface ComfortEntry { symptom: string; steps: string[]; lowSugarStep?: string; lowSugarBelow?: number }
export interface Contact { name: string; relation: string; phone: string }
export interface Combination { a: string; b: string; note: string }
export interface Settings { homeListening: boolean; confidenceThreshold: number; wakeWord: string }

/** Safety-critical data. Only the Family screens write it; Saathi's logic only reads it. */
export interface ProtectedItem {
  elder: Elder; medicines: Medicine[]; combinations: Combination[]; comfortPlan: ComfortEntry[];
  contacts: { family: Contact; guardian: Contact; emergency: Contact };
  settings: Settings; declarationAccepted: boolean; activated: boolean; prescriptionPhotoId?: string;
}

export interface StockRecord { medicineId: string; count: number; /** sequence number of the count */ seq: number; lowAlerted?: boolean }
export interface Dose {
  id: string; medicineId: string; date: string; slot: string; scheduled: number; status: DoseStatus;
  confirmedAt?: number; takenSeq?: number; attempts: number; callbacks: number; rung: boolean; transcript: string; note?: string;
}
export type TaskKind = 'callback' | 'ring_again' | 'checkback' | 'watch_ack' | 'daily_summary';
export interface Task { id: string; kind: TaskKind; due: number; done: boolean; doseId?: string; symptom?: string; alertId?: string }
export type EpisodeType =
  | 'distress' | 'comfort_step' | 'better' | 'alert' | 'dose_taken' | 'dose_missed' | 'dose_unsure' | 'dose_unclear'
  | 'correction' | 'routine' | 'med_name' | 'stock' | 'note';
export interface Episode {
  id: string; ts: number; type: EpisodeType; text: string; confidence: number; salience: number;
  data?: { key?: string; value?: string; explicit?: boolean };
}
export interface Belief { key: string; value: string; confidence: number; evidence_episode_ids: string[]; next_check: number }
export type Severity = 'info' | 'watch' | 'urgent' | 'emergency';
export interface Alert { id: string; ts: number; severity: Severity; title: string; message: string; acknowledged: boolean }
export interface Approval {
  id: string; ts: number; medicineId: string; slot: string; to: string; reason: string;
  /** set for a one-day shift; omitted for a standing change */
  date?: string; status: 'pending' | 'approved' | 'rejected';
}
export interface Reminder { medicineId: string; slot: string; time: string; date?: string }
export interface GuardrailCheck { rule: string; passed: boolean; detail?: string }
export interface Decision {
  id: string; ts: number; heard: string; route: Route; intent: string; guardrails: GuardrailCheck[];
  options_considered: string[]; chosen: string; contacted: string[]; record_versions_used: Record<string, number>;
  review?: 'appropriate' | 'not_appropriate';
}
export interface TranscriptLine { id: string; ts: number; who: 'amma' | 'saathi'; text: string; context: 'dose' | 'chat' | 'distress' }
export interface Summary { date: string; text: string; generatedAt: number }
export interface Photo { id: string; ts: number; kind: 'prescription' | 'strip'; medicineId?: string; dataUrl: string }
export interface CallCard { id: string; ts: number; name: string; relation: string; phone: string; script: string }
export interface AppState {
  clock: { sim: number; real: number }; alertLevel: AlertLevel; callCards: CallCard[]; learningStart: string; learnIndex: number; lastConsolidated?: string; seq: number;
}

export interface Tables {
  protected_item: ProtectedItem; stock: StockRecord[]; dose: Dose[]; task: Task[]; episode: Episode[]; belief: Belief[];
  alert: Alert[]; approval: Approval[]; reminder: Reminder[]; decision: Decision[]; transcript: TranscriptLine[];
  summary: Summary[]; photo: Photo[]; state: AppState;
}
export type TableName = keyof Tables;
