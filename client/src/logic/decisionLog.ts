import type { Decision, GuardrailCheck, Route } from '../store/types';

export interface DecisionInput {
  heard: string; route: Route; intent: string; chosen: string;
  guardrails?: GuardrailCheck[]; options?: string[]; contacted?: string[];
}
const MAX_DECISIONS = 100;

export function createDecision(id: string, ts: number, input: DecisionInput, versions: Record<string, number>): Decision {
  return {
    id, ts, heard: input.heard, route: input.route, intent: input.intent, guardrails: input.guardrails ?? [],
    options_considered: input.options ?? [input.chosen], chosen: input.chosen, contacted: input.contacted ?? [],
    record_versions_used: versions,
  };
}
export const appendDecision = (log: Decision[], d: Decision): Decision[] => [...log, d].slice(-MAX_DECISIONS);
