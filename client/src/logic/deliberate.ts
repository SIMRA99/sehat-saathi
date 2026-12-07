/** The client side of the AI agent route: what is sent, and what may be done with the answer. */
import type { AgentCallState, AgentPhraseSpec, AgentRequest, AgentStep, AgentTodayContext, AgentToolCall } from '../../../server/llm';
import { checkReply, guard } from './guardrails';
import { assembleMemoryContext } from './memory';
import type { AlertLevel, Belief, Consult, Dose, Episode, GuardrailCheck, ImageRecord, ProtectedItem, Summary, Task, TranscriptLine } from '../store/types';

export type { AgentCallState, AgentPhraseSpec, AgentRequest, AgentStep, AgentTodayContext, AgentToolCall };

export const AGENT_TIMEOUT_MS = 6_000;
export const PROACTIVE_TIMEOUT_MS = 3_000;
export const MAX_AGENT_STEPS = 4;

export interface LlmResponse {
  status: 'ok' | 'key_not_set' | 'error';
  reply?: string;
  toolCalls?: AgentToolCall[];
  action?: string;
  params?: Record<string, string>;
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
  return guard('suggestion', [...baseChecks, oneQuestionCheck, offerCheck]);
}
