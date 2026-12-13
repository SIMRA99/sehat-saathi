/**
 * Saathi on a real phone call: it tells the family (or the emergency helpline) what happened, with
 * the details from the app, then answers their questions with the AI, one short turn at a time.
 *
 * Plivo asks this server what to say: the answer URL gives the opening, and each thing the person
 * says comes back to the turn URL as text (GetInput, speech). Saathi's words are nested inside
 * GetInput, so recognition is already listening while it speaks; turns are kept short so the person
 * never waits long to be heard. Only facts the app sent are used: nothing is made up, no medical advice.
 */
import { randomUUID } from 'node:crypto';
import { anthropicQuick, fetchProviderText, providerRequest, type LlmConfig } from './llm';

export type TalkRole = 'family' | 'guardian' | 'helpline';
export interface CallBrief {
  /** who is being rung: "Rahul" or "the emergency service" */
  recipient: string;
  /** "son", "neighbour", "emergency service" */
  relation: string;
  elder: string;
  /** one line: what happened and when */
  summary: string;
  /** everything the app sent: patient, symptoms, medicines, doses, contacts */
  details: string;
  lang: 'hi' | 'en';
}
interface Turn { who: 'saathi' | 'caller'; text: string }
export interface TalkSession { role: TalkRole; brief: CallBrief; history: Turn[]; turns: number; silences: number; expires: number }

export const TURN_PATH = '/voice/turn';
const SESSION_TTL_MS = 30 * 60 * 1000;
export const MAX_TURNS = 10;
const LLM_TIMEOUT_MS = 7000;

const clean = (raw: unknown, max: number): string =>
  typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Only short plain text is taken from the browser, and every field has a limit. */
export function sanitizeBrief(raw: unknown): CallBrief | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const brief: CallBrief = {
    recipient: clean(b.recipient, 60), relation: clean(b.relation, 40), elder: clean(b.elder, 40),
    summary: clean(b.summary, 300), details: clean(b.details, 3000), lang: b.lang === 'en' ? 'en' : 'hi',
  };
  return brief.details && brief.elder ? brief : null;
}

export class TalkStore {
  private items = new Map<string, TalkSession>();
  constructor(private now: () => number) {}
  add(role: TalkRole, brief: CallBrief): string {
    const t = this.now();
    for (const [k, v] of this.items) if (v.expires <= t) this.items.delete(k);
    const token = randomUUID();
    this.items.set(token, { role, brief, history: [], turns: 0, silences: 0, expires: t + SESSION_TTL_MS });
    return token;
  }
  get(token: string): TalkSession | undefined {
    const s = this.items.get(token);
    return s && s.expires > this.now() ? s : undefined;
  }
}

export const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Hindi voice for the family (it also reads English words), Indian English for the helpline. */
const voiceOf = (s: TalkSession) => (s.brief.lang === 'hi' && s.role !== 'helpline'
  ? { voice: 'Polly.Aditi', speak: 'hi-IN', listen: 'hi-IN' }
  : { voice: 'Polly.Raveena', speak: 'en-IN', listen: 'en-IN' });
const hindi = (s: TalkSession) => voiceOf(s).speak === 'hi-IN';

const speak = (s: TalkSession, text: string) => {
  const v = voiceOf(s);
  return `<Speak voice="${v.voice}" language="${v.speak}">${escapeXml(text)}</Speak>`;
};

/**
 * Saathi speaks while listening; if nobody answers, one goodbye and the call ends.
 * `first` is spoken before listening starts, outside GetInput, so it is heard even if the phone
 * service cannot listen in this language (its docs do not confirm Hindi speech recognition).
 */
function listenXml(s: TalkSession, token: string, publicUrl: string, said: string[], first: string[] = []): string {
  const v = voiceOf(s);
  const bye = hindi(s) ? 'ठीक है, मैं फ़ोन रख रही हूँ। ऐप पर सारी जानकारी है। धन्यवाद।' : 'All right, I will hang up now. All the details are in the app. Thank you.';
  return '<?xml version="1.0" encoding="UTF-8"?><Response>'
    + first.map((t) => speak(s, t)).join('')
    + `<GetInput action="${escapeXml(`${publicUrl}${TURN_PATH}/${token}`)}" method="POST" inputType="speech" language="${v.listen}" `
    + 'executionTimeout="12" speechEndTimeout="auto" retries="1" redirect="true" log="false">'
    + said.map((t) => speak(s, t)).join('')
    + '</GetInput>'
    + speak(s, bye) + '<Hangup/></Response>';
}

const hangupXml = (s: TalkSession, text: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${speak(s, text)}<Hangup/></Response>`;
export const EMPTY_XML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** The first thing the person hears when they pick up. */
export function openingXml(s: TalkSession, token: string, publicUrl: string): string {
  const b = s.brief;
  const lines = s.role === 'helpline'
    ? [
      `Hello. This is Sehat Saathi, an automated care assistant, calling about a medical emergency for ${b.elder}.`,
      b.details,
      'You can ask me anything about her, and I will answer from what I know.',
    ]
    : hindi(s)
      ? [
        `नमस्ते ${b.recipient}, मैं सेहत साथी बोल रही हूँ। ${b.elder} के लिए इमरजेंसी है।`,
        b.details,
        'आप मुझसे कुछ भी पूछ सकते हैं, मैं बताऊँगी।',
      ]
      : [
        `Hello ${b.recipient}, this is Sehat Saathi. There is an emergency with ${b.elder}.`,
        b.details,
        'You can ask me anything, and I will tell you what I know.',
      ];
  s.history.push({ who: 'saathi', text: lines.join(' ') });
  // The emergency itself is always heard in full; only the invitation to ask is inside the listening.
  return listenXml(s, token, publicUrl, lines.slice(-1), lines.slice(0, -1));
}

export function talkSystemPrompt(s: TalkSession): string {
  const b = s.brief;
  const who = s.role === 'helpline' ? 'an emergency service operator' : `${b.recipient}, ${b.elder}'s ${b.relation}`;
  return [
    `You are Saathi (Sehat Saathi), an AI companion that looks after ${b.elder}, an elderly person at home.`,
    `You placed an urgent phone call and are now talking to ${who}. You are NOT talking to ${b.elder}.`,
    'Facts recorded by Saathi (true, and the only facts you know):',
    b.details,
    'Rules:',
    '- This is a phone call: reply in 1 to 3 short spoken sentences, no lists, no markdown.',
    '- Answer their questions using only the facts above. If something is not in them, say you do not know.',
    '- Never give medical advice, never diagnose, never suggest a medicine or dose. For what to do medically, say to follow the doctor or the emergency services.',
    '- Never say an ambulance or help is coming unless the facts say so.',
    s.role === 'helpline' ? '- Speak English.' : '- Reply in the language they use: Hindi in Devanagari script, or English. Hinglish is fine.',
    '- If they say goodbye, thank you, or have no more questions, say a short warm goodbye and set "end" to true.',
    'Return only JSON: {"reply": "...", "end": true|false}',
  ].join('\n');
}

export function parseTalkReply(raw: string): { reply: string; end: boolean } | null {
  try {
    const m = /\{[\s\S]*\}/.exec(raw);
    const data = JSON.parse(m ? m[0] : raw) as { reply?: unknown; end?: unknown };
    const reply = clean(data.reply, 600);
    return reply ? { reply, end: data.end === true } : null;
  } catch {
    return null;
  }
}

/** Words that end the call without asking the AI. */
const BYE = /^(bye|goodbye|ok bye|thank you|thanks|thank you bye|that's all|no thanks|बाय|धन्यवाद|शुक्रिया|ठीक है बाय|ok thank you)[.! ]*$/i;

export async function talkTurn(
  s: TalkSession, token: string, heard: string, publicUrl: string, config: LlmConfig | null, fetchImpl: typeof fetch, allowAi: boolean,
): Promise<string> {
  const text = clean(heard, 500);
  if (!text) {
    s.silences++;
    if (s.silences >= 2) return hangupXml(s, hindi(s) ? 'मैं फ़ोन रख रही हूँ। धन्यवाद।' : 'I will hang up now. Thank you.');
    return listenXml(s, token, publicUrl, [hindi(s) ? 'क्या आप कुछ पूछना चाहते हैं?' : 'Is there anything you would like to ask?']);
  }
  s.silences = 0;
  s.turns++;
  s.history.push({ who: 'caller', text });
  if (BYE.test(text) || s.turns > MAX_TURNS) {
    return hangupXml(s, hindi(s) ? 'ठीक है। ऐप पर सारी जानकारी है। धन्यवाद, नमस्ते।' : 'All right. All the details are in the app. Thank you, goodbye.');
  }
  let answer: { reply: string; end: boolean } | null = null;
  if (config && allowAi) {
    const messages = s.history.slice(-12).map((t) => ({ role: t.who === 'caller' ? 'user' : 'assistant', content: t.text }));
    const system = talkSystemPrompt(s);
    const req = providerRequest(config, {
      openaiBody: { model: config.model, response_format: { type: 'json_object' }, max_completion_tokens: 1000, messages: [{ role: 'system', content: system }, ...messages] },
      anthropicBody: { model: config.model, max_tokens: 600, ...anthropicQuick(config.model), system, messages },
    });
    const raw = await fetchProviderText(config, req, LLM_TIMEOUT_MS, fetchImpl);
    answer = raw === null ? null : parseTalkReply(raw);
  }
  // No AI, or it failed: repeat the key facts rather than leave silence.
  const reply = answer?.reply ?? (hindi(s)
    ? `माफ़ कीजिए, मैं अभी ठीक से जवाब नहीं दे पा रही। मुख्य बात: ${s.brief.summary || s.brief.details.slice(0, 300)}`
    : `Sorry, I cannot answer that properly right now. The key facts: ${s.brief.summary || s.brief.details.slice(0, 300)}`);
  s.history.push({ who: 'saathi', text: reply });
  if (answer?.end) return hangupXml(s, reply);
  return listenXml(s, token, publicUrl, [reply]);
}
