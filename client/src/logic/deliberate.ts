/** The client side of the optional LLM route: what is sent, and what may be done with the answer. */
import { checkReply, guard } from './guardrails';
import type { Belief, GuardrailCheck, ProtectedItem, TranscriptLine } from '../store/types';

export interface LlmResponse { status: 'ok' | 'key_not_set' | 'error'; reply?: string; action?: string; params?: Record<string, string> }
export type LlmCall = (request: ReturnType<typeof buildRequest>) => Promise<LlmResponse>;

/** Minimum context only: no address, no contacts, no medical history. */
export function buildRequest(p: ProtectedItem, beliefs: Belief[], turns: TranscriptLine[], text: string) {
  const learned = (key: string) => beliefs.find((b) => b.key === key)?.value;
  return {
    text,
    elderName: p.elder.addressAs,
    medicines: p.medicines.map((m) => ({ name: m.name, purpose: m.purpose, description: learned(`name.${m.id}`) ?? m.description })),
    routine: Object.fromEntries(beliefs.filter((b) => b.key.startsWith('routine.')).map((b) => [b.key.slice(8), b.value])),
    turns: turns.slice(-6).map((t) => ({ who: t.who, text: t.text })),
  };
}

export function vetReply(response: LlmResponse, p: ProtectedItem): { allowed: boolean; checks: GuardrailCheck[] } {
  // Emergencies are never blocked; their own words are replaced by scripted lines anyway.
  if (response.action === 'emergency') return guard('emergency', []);
  const text = [response.reply, response.params?.step].filter(Boolean).join('. ');
  return guard('suggestion', checkReply(text, p.comfortPlan, p.elder, p.combinations, p.medicines.map((m) => m.name)));
}
