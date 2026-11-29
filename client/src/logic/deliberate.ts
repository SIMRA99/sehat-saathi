/** The client side of the AI agent route: what is sent, and what may be done with the answer. */
import type { AgentCallState, AgentRequest, AgentStep, AgentToolCall } from '../../../server/llm';
import { checkReply, guard } from './guardrails';
import type { AlertLevel, Belief, GuardrailCheck, ProtectedItem, TranscriptLine } from '../store/types';

export type { AgentCallState, AgentRequest, AgentStep, AgentToolCall };

export const AGENT_TIMEOUT_MS = 6_000;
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
  steps?: AgentStep[];
}

/** Minimum context only: no address, no phones, no guardian, no medical history. */
export function buildRequest(
  p: ProtectedItem,
  beliefs: Belief[],
  turns: TranscriptLine[],
  text: string,
  extra: BuildRequestExtra = {},
): AgentRequest {
  const learned = (key: string) => beliefs.find((b) => b.key === key)?.value;
  const recentTurns = extra.turns ?? turns;
  return {
    text,
    elderName: p.elder.addressAs,
    language: p.elder.language,
    familyName: p.contacts.family.name,
    alertLevel: extra.alertLevel ?? 'calm',
    learningDay: extra.learningDay ?? 1,
    medicines: p.medicines.map((m) => ({
      id: m.id,
      name: m.name,
      purpose: m.purpose,
      description: learned(`name.${m.id}`) ?? m.description,
      unit: m.unit,
      flexMin: m.flexMin,
    })),
    routine: Object.fromEntries(beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => [b.key.slice(8), b.value])),
    turns: recentTurns.slice(-6).map((t) => ({ who: t.who, text: t.text })),
    ...(extra.call ? { call: extra.call } : {}),
    ...(extra.question ? { question: extra.question } : {}),
    ...(extra.steps?.length ? { steps: extra.steps } : {}),
  };
}

export function vetReply(response: LlmResponse, p: ProtectedItem): { allowed: boolean; checks: GuardrailCheck[] } {
  // Emergencies are never blocked; their own words are replaced by scripted lines anyway.
  if (response.action === 'emergency') return guard('emergency', []);
  const text = [response.reply, response.params?.step].filter(Boolean).join('. ');
  return guard('suggestion', checkReply(text, p.comfortPlan, p.elder, p.combinations, p.medicines.map((m) => m.name)));
}
