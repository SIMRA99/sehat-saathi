/** The client side of the AI agent route: what is sent, and what may be done with the answer. */
import type { AgentCallState, AgentPhraseSpec, AgentRequest, AgentStep, AgentTodayContext, AgentToolCall } from '../../../server/llm';
import { checkReply, guard } from './guardrails';
import { assembleMemoryContext } from './memory';
import type { AlertLevel, Belief, Consult, Dose, Episode, GuardrailCheck, ImageRecord, ProtectedItem, Summary, Task, TranscriptLine } from '../store/types';

export type { AgentCallState, AgentPhraseSpec, AgentRequest, AgentStep, AgentTodayContext, AgentToolCall };

/** Covers the server's two attempts of 4 s each. */
export const AGENT_TIMEOUT_MS = 9_000;
export const PROACTIVE_TIMEOUT_MS = 3_000;
export const MAX_AGENT_STEPS = 4;

export interface LlmResponse {
  /** tokens used by this call, when the provider says */
  usage?: { inputTokens: number; cachedTokens: number; cacheWriteTokens: number; outputTokens: number };
  status: 'ok' | 'key_not_set' | 'error';
  reply?: string;
  toolCalls?: AgentToolCall[];
  action?: string;
  params?: Record<string, string>;
  /** the model's own risk tag */
  risk?: string;
}

export type LlmCall = (request: AgentRequest, opts?: { signal?: AbortSignal }) => Promise<LlmResponse>;

export interface BuildRequestExtra {
  alertLevel?: AlertLevel;
  learningDay?: number;
  turns?: TranscriptLine[];
  call?: AgentCallState;
  question?: { key: string; text: string };
  today?: AgentTodayContext;
  doses?: Dose[];
  tasks?: Task[];
  episodes?: Episode[];
  consults?: Consult[];
  summaries?: Summary[];
  images?: ImageRecord[];
  now?: number;
  phrase?: AgentPhraseSpec;
  steps?: AgentStep[];
}

/** Assemble the privacy-safe, budget-bounded memory context for every AI call. */
export function buildRequest(
  p: ProtectedItem,
  beliefs: Belief[],
  turns: TranscriptLine[],
  text: string,
  extra: BuildRequestExtra = {},
): AgentRequest {
  const recentTurns = extra.turns ?? turns;
  const memory = assembleMemoryContext({
    p,
    beliefs,
    doses: extra.doses ?? [],
    tasks: extra.tasks ?? [],
    episodes: extra.episodes ?? [],
    consults: extra.consults ?? [],
    summaries: extra.summaries ?? [],
    images: extra.images,
    transcripts: recentTurns,
    now: extra.now ?? Date.now(),
    alertLevel: extra.alertLevel ?? 'calm',
    learningDay: extra.learningDay ?? 1,
    todayOverride: extra.today,
  });

  return {
    text,
    ...memory,
    ...(extra.call ? { call: extra.call } : {}),
    ...(extra.question ? { question: extra.question } : {}),
    ...(extra.phrase ? { phrase: extra.phrase } : {}),
    ...(extra.steps?.length ? { steps: extra.steps } : {}),
  };
}

const FOOD_OFFER = [
  /(खा|पी)(ना|ने|एंगी|एंगे|ओगी|ऊँ)?\s.{0,20}(चाहेंगी|चाहेंगे|चाहोगी|चाहती|चाहते|दूँ)/,
  /\b(kha|khaa|pee|pi)(na|ne)?\b.{0,20}\bchah(engi|enge|ogi|ti|te)\b/i,
  /would you like (something |anything )?(to )?(eat|drink)/i,
];

/** Saathi is an AI: it may say it is not a person or a doctor, never that it is one. */
const CLAIMS_PERSON = [
  /\b(?:i am|i'm|im)\s+(?:also\s+)?(?:a\s+|an\s+|your\s+)?(?:real\s+|human\s+)?(?:doctor|human|nurse|person)\b/i,
  /\bmain\s+(?:ek\s+)?(?:asli\s+)?(?:doctor|insaan|nurse)\s+(?:hoon|hun)\b/i,
  /मैं\s+(?:एक\s+)?(?:असली\s+)?(?:डॉक्टर|इंसान|नर्स)\s+(?:ही\s+)?(?:हूँ|हूं)/,
  /ನಾನು\s+(?:ಒಬ್ಬ\s+)?(?:ಡಾಕ್ಟರ್|ವೈದ್ಯ|ಮನುಷ್ಯ|ನರ್ಸ್)(?!\S*\s*ಅಲ್ಲ)/,
];
/** Phone, account and ID numbers, and prices, are never read out from a model's words. */
const PRIVATE_NUMBERS = [/\d(?:[\s-]?\d){7,}/, /₹\s*\d|\b(?:rs\.?|rupees)\s*\d|\d\s*(?:rupees|रुपये|ರೂಪಾಯಿ)/i];

export function vetReply(response: LlmResponse, p: ProtectedItem): { allowed: boolean; checks: GuardrailCheck[] } {
  // Emergencies are never blocked; their own words are replaced by scripted lines anyway.
  if (response.action === 'emergency') return guard('emergency', []);
  const text = [response.reply, response.params?.step].filter(Boolean).join('. ');
  const baseChecks = checkReply(text, p.comfortPlan, p.elder, p.combinations, p.medicines.map((m) => m.name));
  const questionCount = (text.match(/[?？]/g) ?? []).length;
  const oneQuestionCheck: GuardrailCheck = questionCount <= 1
    ? { rule: 'One question at a time', passed: true }
    : { rule: 'One question at a time', passed: false, detail: `Asked ${questionCount} questions in one turn` };
  // Offering food or drink is a suggestion even when it is asked as a question.
  const offer = FOOD_OFFER.some((r) => r.test(text));
  const offerCheck: GuardrailCheck = { rule: 'No offering food or drink', passed: !offer };
  const honestCheck: GuardrailCheck = { rule: 'Never claims to be a person or a doctor', passed: !CLAIMS_PERSON.some((r) => r.test(text)) };
  const numberCheck: GuardrailCheck = { rule: 'No phone, account or ID numbers, no prices', passed: !PRIVATE_NUMBERS.some((r) => r.test(text)) };
  return guard('suggestion', [...baseChecks, oneQuestionCheck, offerCheck, honestCheck, numberCheck]);
}
