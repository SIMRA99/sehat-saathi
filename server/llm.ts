/** Optional "Deliberate" route: a provider-agnostic LLM call over plain fetch. */
export const ACTIONS = ['none', 'log_routine', 'answer_pill', 'comfort', 'alert_family', 'emergency'] as const;
export type Action = (typeof ACTIONS)[number];
export interface LlmReply { reply: string; action: Action; params: Record<string, string> }
export interface LlmConfig { provider: 'openai' | 'anthropic'; key: string; model: string }
export interface ChatContext {
  text: string; elderName: string;
  medicines: Array<{ name: string; purpose: string; description: string }>;
  routine: Record<string, string>;
  turns: Array<{ who: 'amma' | 'saathi'; text: string }>;
}

export const TIMEOUT_MS = 8_000;
/** Used when LLM_MODEL is empty. Anthropic has no default: the model must be named. */
const DEFAULT_MODEL = { openai: 'gpt-4o-mini', anthropic: '' };

/** null means the AI route is off: no key, no provider, or the example placeholders. */
export function readConfig(env: Record<string, string | undefined>): LlmConfig | null {
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  const key = env.LLM_API_KEY?.trim();
  if ((provider !== 'openai' && provider !== 'anthropic') || !key || key === 'your-key-here') return null;
  const named = env.LLM_MODEL?.trim();
  const model = named && named !== 'model-name-here' ? named : DEFAULT_MODEL[provider];
  return model ? { provider, key, model } : null;
}

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** Copy only the allowed fields, so an address or phone number can never be forwarded. */
export function sanitizeContext(body: unknown): ChatContext | null {
  const b = obj(body);
  const text = str(b.text).trim();
  if (!text) return null;
  return {
    text,
    elderName: str(b.elderName, 40),
    medicines: (Array.isArray(b.medicines) ? b.medicines.slice(0, 20) : []).map((m) => ({
      name: str(obj(m).name, 60), purpose: str(obj(m).purpose, 30), description: str(obj(m).description, 100),
    })),
    routine: Object.fromEntries(Object.entries(obj(b.routine)).slice(0, 10).map(([k, v]) => [k.slice(0, 30), str(v, 20)])),
    turns: (Array.isArray(b.turns) ? b.turns.slice(-6) : []).map((t) => ({ who: obj(t).who === 'saathi' ? 'saathi' : 'amma', text: str(obj(t).text) })),
  };
}

export function systemPrompt(c: ChatContext): string {
  return [
    `You are Saathi, a calm voice companion for an elderly person in India called "${c.elderName}".`,
    'Reply in simple spoken Hindi or Hinglish written in Roman script, one sentence under 15 words.',
    'Never give medical advice. Never mention dose amounts, never change or add doses, never name remedies or foods.',
    'Return ONLY a JSON object, with no other text:',
    '{"reply": "<short sentence>", "action": "none|log_routine|answer_pill|comfort|alert_family|emergency", "params": {}}',
    'params: log_routine {"anchor": "breakfast|lunch|dinner|bath", "time": "HH:MM"}; answer_pill {"purpose": "bp|sugar|heart"};',
    'comfort {"symptom": "dizzy|acidity|sleep|anxiety|weakness"}; emergency {"symptom": "<short English phrase>"}.',
    'Use emergency for chest pain, breathing trouble, a fall or a cry for help. Use alert_family if she needs a person.',
    `Her medicines: ${JSON.stringify(c.medicines)}`,
    `Her routine: ${JSON.stringify(c.routine)}`,
    `Recent conversation: ${JSON.stringify(c.turns)}`,
  ].join('\n');
}

/** Reject anything that isn't exactly the agreed shape. */
export function parseReply(raw: string): LlmReply | null {
  try {
    const data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>;
    const { reply, action, params = {} } = data;
    if (typeof reply !== 'string' || !reply.trim() || reply.length > 200) return null;
    if (!ACTIONS.includes(action as Action)) return null;
    if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
    const entries = Object.entries(params as Record<string, unknown>);
    if (entries.some(([, v]) => typeof v !== 'string' && typeof v !== 'number')) return null;
    return { reply: reply.trim(), action: action as Action, params: Object.fromEntries(entries.map(([k, v]) => [k, String(v)])) };
  } catch {
    return null;
  }
}

function request(config: LlmConfig, context: ChatContext): { url: string; headers: Record<string, string>; body: object } {
  const system = systemPrompt(context);
  const messages = [{ role: 'user', content: context.text }];
  if (config.provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/chat/completions',
      headers: { authorization: `Bearer ${config.key}` },
      body: { model: config.model, response_format: { type: 'json_object' }, max_completion_tokens: 1000, messages: [{ role: 'system', content: system }, ...messages] },
    };
  }
  return {
    url: 'https://api.anthropic.com/v1/messages',
    headers: { 'x-api-key': config.key, 'anthropic-version': '2026-10-21' },
    body: { model: config.model, max_tokens: 4000, system, messages },
  };
}

function replyText(provider: LlmConfig['provider'], data: unknown): string {
  const d = data as { choices?: Array<{ message?: { content?: string } }>; stop_reason?: string; content?: Array<{ type: string; text?: string }> };
  if (provider === 'openai') return d.choices?.[0]?.message?.content ?? '';
  if (d.stop_reason === 'refusal') return '';
  return d.content?.filter((b) => b.type === 'text').map((b) => b.text).join('') ?? '';
}

/** Resolves to null on any failure or after 8 seconds; the client then uses its scripted line. */
export async function callLlm(config: LlmConfig, context: ChatContext, fetchImpl: typeof fetch = fetch): Promise<LlmReply | null> {
  const { url, headers, body } = request(config, context);
  try {
    const res = await fetchImpl(url, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`LLM call failed with status ${res.status}`);
      return null;
    }
    return parseReply(replyText(config.provider, await res.json()));
  } catch (error) {
    console.warn(`LLM call failed: ${(error as Error).name}`);
    return null;
  }
}
