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

/** 'incoming': someone phoned Saathi's number; the rest are calls Saathi placed in an emergency. */
export type TalkRole = 'family' | 'guardian' | 'helpline' | 'incoming';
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
export interface TalkSession {
  role: TalkRole; brief: CallBrief; history: Turn[]; turns: number; silences: number; expires: number;
  /** What the phone service has made out so far in this turn, sent while the person is still speaking. */
  interim?: string;
  /** How many running updates the phone service sent this turn: shows in the log whether that net is working. */
  interimSeen?: number;
  /** The caller is the saved family or guardian number, asking about her; not the elder herself. */
  guardian?: boolean;
  /** The number that phoned in. It is never the one rung when emergency words are heard on this call. */
  caller?: string;
  /** The answer being prepared from the running transcript, and the words it was prepared for. */
  guess?: { key: string; answer: Promise<{ reply: string; end: boolean } | null> };
  /** How many guesses were started in the current turn. */
  guesses?: number;
  /** Waits for the running transcript to stand still before a guess is started. */
  guessTimer?: ReturnType<typeof setTimeout>;
}

type Answer = { reply: string; end: boolean };

/** The words with case, punctuation and spacing removed, so the running and final transcripts can be compared. */
export const wordsKey = (text: string): string =>
  text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
export const sameWords = (a: string, b: string): boolean => wordsKey(a) === wordsKey(b);

export const TURN_PATH = '/voice/turn';
/** The phone service sends its running transcript here while the person speaks. */
export const INTERIM_PATH = '/voice/interim';
const SESSION_TTL_MS = 30 * 60 * 1000;
export const MAX_TURNS = 10;
/** Someone who phoned Saathi may talk for longer than an emergency call lasts. */
export const MAX_INCOMING_TURNS = 30;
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
  // Plivo cannot listen in Hindi: a GetInput with language="hi-IN" is "Invalid Answer XML" and the call is
  // cut in silence after a few seconds (seen on a real emergency call). She speaks Hindi; listening is en-IN.
  ? { voice: 'Polly.Aditi', speak: 'hi-IN', listen: 'en-IN' }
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
/** The goodbye when someone who phoned cannot be heard at all. */
const bye = (s: TalkSession): string => hindi(s) ? 'मुझे आपकी आवाज़ नहीं आ रही। आप कभी भी दोबारा फ़ोन कर सकते हैं। नमस्ते।' : 'I cannot hear you now. You can call me again any time. Goodbye.';

export function listenXml(s: TalkSession, token: string, publicUrl: string, said: string[], first: string[] = []): string {
  const v = voiceOf(s);
  const bye = hindi(s) ? 'ठीक है, मैं फ़ोन रख रही हूँ। ऐप पर सारी जानकारी है। धन्यवाद।' : 'All right, I will hang up now. All the details are in the app. Thank you.';
  return '<?xml version="1.0" encoding="UTF-8"?><Response>'
    + first.map((t) => speak(s, t)).join('')
    + `<GetInput action="${escapeXml(`${publicUrl}${TURN_PATH}/${token}`)}" method="POST" inputType="speech" language="${v.listen}" `
    // In a noisy room the final transcript sometimes never comes; the running one is kept as a second net.
    + (s.role === 'incoming' ? `interimSpeechResultsCallback="${escapeXml(`${publicUrl}${INTERIM_PATH}/${token}`)}" interimSpeechResultsCallbackMethod="POST" ` : '')
    + `executionTimeout="${s.role === 'incoming' ? 15 : 12}" speechEndTimeout="auto" retries="1" redirect="true" log="false">`
    + said.map((t) => speak(s, t)).join('')
    + '</GetInput>'
    // Someone who phoned is never cut off for one unheard answer: nothing heard comes back as an empty turn,
    // and Saathi says she is listening. (The registration call does the same, and that is heard on a real phone.)
    + (s.role === 'incoming'
      ? `<Redirect method="POST">${escapeXml(`${publicUrl}${TURN_PATH}/${token}`)}</Redirect></Response>`
      : `${speak(s, bye)}<Hangup/></Response>`);
}

const hangupXml = (s: TalkSession, text: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${speak(s, text)}<Hangup/></Response>`;
export const EMPTY_XML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** What she reported, in Hindi, for the family call. Anything not listed is said as the app sent it. */
const SYMPTOM_HINDI: Record<string, string> = {
  'chest pain': 'सीने में दर्द', 'trouble breathing': 'सांस लेने में तकलीफ़', 'a fall': 'गिर जाना', fainting: 'बेहोशी',
  bleeding: 'खून बहना', 'stroke signs': 'लकवे जैसे लक्षण', seizure: 'दौरा पड़ना', 'poisoning or overdose': 'ज़हर या ज़्यादा दवा खा लेना',
  'thoughts of self-harm': 'खुद को नुकसान पहुँचाने के ख़याल', dizziness: 'चक्कर आना', weakness: 'कमज़ोरी',
};

/** The problem named in the app's one-line summary ("chest pain and a fall at 10:30 am; she said: ..."). */
export function reportedProblem(summary: string, hi: boolean): string {
  const m = /^(.+?) at \d{1,2}:\d{2} ?[ap]m\b/i.exec(summary.trim());
  const parts = (m?.[1] ?? '').split(' and ').map((x) => x.trim()).filter((x) => x && x.length <= 40);
  if (!parts.length) return '';
  return hi ? parts.map((x) => SYMPTOM_HINDI[x.toLowerCase()] ?? x).join(' और ') : parts.join(' and ');
}

/**
 * The family hears three short things, in this order: who is calling, what she reported, what to do now.
 * The full record (medicines, doses, address) is not read out: it is long and hard to follow on a phone.
 * It stays with the AI, which answers from it when they ask.
 */
function familyLines(s: TalkSession): { said: string[]; ask: string; again: string } {
  const b = s.brief;
  const problem = reportedProblem(b.summary, hindi(s));
  if (hindi(s)) {
    const what = problem ? `${b.elder} ने अभी-अभी यह तकलीफ़ बताई है: ${problem}।` : `${b.elder} को अभी मदद की ज़रूरत है।`;
    const act = `कृपया अभी ${b.elder} को फ़ोन कीजिए, या उनके पास पहुँचिए। हालत गंभीर लगे तो 112 पर एम्बुलेंस बुलाइए।`;
    return {
      said: [`नमस्ते ${b.recipient}, मैं सेहत साथी बोल रही हूँ। यह ${b.elder} के बारे में ज़रूरी फ़ोन है।`, what, act],
      ask: `${b.elder} की दवाइयों के बारे में आप मुझसे अंग्रेज़ी में पूछ सकते हैं। मैं सुन रही हूँ।`,
      again: `मैं फिर बताती हूँ। ${what} ${act}`,
    };
  }
  const what = problem ? `${b.elder} has just reported ${problem}.` : `${b.elder} needs help right now.`;
  const act = `Please call ${b.elder} now, or go to ${b.elder}. If it looks serious, call 112 for an ambulance.`;
  return {
    said: [`Hello ${b.recipient}, this is Sehat Saathi. This is an urgent call about ${b.elder}.`, what, act],
    ask: `You can ask me about ${b.elder}'s medicines today. I am listening.`,
    again: `I will say it once more. ${what} ${act}`,
  };
}

/** The first thing the person hears when they pick up. */
export function openingXml(s: TalkSession, token: string, publicUrl: string): string {
  const b = s.brief;
  const family = s.role === 'helpline' ? null : familyLines(s);
  const lines = family
    ? [...family.said, family.ask]
    : [
      `Hello. This is Sehat Saathi, an automated care assistant, calling about a medical emergency for ${b.elder}.`,
      b.details,
      'You can ask me anything about her, and I will answer from what I know.',
    ];
  s.history.push({ who: 'saathi', text: lines.join(' ') });
  // The emergency itself is always heard in full; only the invitation to ask is inside the listening.
  return listenXml(s, token, publicUrl, lines.slice(-1), lines.slice(0, -1));
}

/** The first words when someone phones Saathi: short, then it listens at once. */
export function incomingOpeningXml(s: TalkSession, token: string, publicUrl: string): string {
  const name = s.brief.elder;
  if (s.guardian) {
    const who = s.brief.recipient;
    const about = name || 'her';
    const said = [`Hello${who ? ` ${who}` : ''}, this is Saathi.`, `You can ask me about ${about === 'her' ? 'her' : `${about}'s`} medicines today.`];
    s.history.push({ who: 'saathi', text: said.join(' ') });
    return listenXml(s, token, publicUrl, said);
  }
  const lines = hindi(s)
    ? [`नमस्ते${name ? ` ${name}` : ''}, मैं साथी बोल रही हूँ।`, 'आप दवाइयों के बारे में पूछ सकते हैं, या बस बात कर सकते हैं। आज आप कैसे हैं?']
    : [`Hello${name ? ` ${name}` : ''}, this is Saathi.`, 'You can ask me about your medicines, or just talk. How are you today?'];
  s.history.push({ who: 'saathi', text: lines.join(' ') });
  return listenXml(s, token, publicUrl, lines);
}

/** The time in India, in words the AI can read out: "Sunday, 12:20 pm". */
export const indiaNow = (at: number): string =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(at));

/** Saathi was phoned: it handles the talk itself, and leaves to the family only what an AI must not decide. */
/** The family or guardian phoned: Saathi answers from today's record the app sent, and nothing else. */
export function guardianSystemPrompt(s: TalkSession, at: number = Date.now()): string {
  const b = s.brief;
  const elder = b.elder || 'the elder';
  return [
    `You are Saathi (Sehat Saathi), an AI companion that looks after ${elder}, an elderly person at home.`,
    `${b.recipient || 'A family member or guardian'} has phoned you to ask about ${elder}. You are NOT talking to ${elder}.`,
    "Today's record from the Saathi app (true, and the only facts you have):",
    b.details,
    `The time in India now: ${indiaNow(at)}.`,
    'Rules:',
    '- This is a phone call: reply in 1 or 2 short spoken sentences of at most 14 words each, plain words, no lists, no markdown.',
    '- Answer exactly what they ask first: how many doses are confirmed taken, which are not confirmed, and at what times. Count carefully from the record.',
    `- "Confirmed taken" means ${elder} told Saathi she took it and repeated it back. Saathi did not see it. Say "she confirmed", never that you saw her take it.`,
    '- Use only the record above. If something is not in it, say you do not know, and that the family page in the app has the full record.',
    '- Never give medical advice, never diagnose, never say what to do about a missed or repeated dose: for that, say to ask the doctor.',
    '- You cannot phone or message anyone, or change anything, on this call. Never say that you did.',
    '- Speak simple English. If their words arrive oddly spelt, answer what they most likely meant.',
    '- If they say goodbye or have nothing more to ask, say a short warm goodbye and set "end" to true.',
    'Return only JSON: {"reply": "...", "end": true|false}',
  ].join('\n');
}

export function incomingSystemPrompt(s: TalkSession, at: number = Date.now()): string {
  if (s.guardian) return guardianSystemPrompt(s, at);
  const b = s.brief;
  const family = b.recipient || 'your family';
  return [
    'You are Saathi (Sehat Saathi), a warm voice companion that helps an elderly person in India with their medicines.',
    `${b.elder || 'Someone'} phoned you, and you are talking with them on an ordinary phone call.`,
    'What you know about the caller (true, and the only facts you have about them):',
    b.details,
    `The time in India now: ${indiaNow(at)}.`,
    'Rules:',
    '- This is a phone call: reply in 1 or 2 short spoken sentences of at most 14 words each, plain words, no lists, no markdown.',
    '- Keep the talk going: most replies end with one short, friendly question.',
    '- Answer everything you can yourself: how they are, their day, food, family, festivals, the time and day, everyday questions, which medicine is scheduled when (only from the facts above), and how to use Saathi. Do not send these to anyone else.',
    `- Only what an AI must not decide goes to ${family} or the doctor: medical advice, what an illness is, side effects, and whether to take, skip, repeat or change a medicine or dose. For those, say kindly that ${family} or the doctor should answer, and carry on talking.`,
    '- You cannot record a dose on this call, and you cannot phone or message anyone. Never say that you did. If they say they took a medicine, be glad and say the Saathi app or the medicine-time call keeps the record.',
    '- If they describe an emergency (chest pain, trouble breathing, a fall, fainting, heavy bleeding), tell them to hang up and call 112 now.',
    hindi(s) ? '- Reply in the language they use: Hindi in Devanagari script, or English. Hinglish is fine.' : '- Speak simple English. If their words arrive oddly spelt, answer what they most likely meant.',
    '- If they say goodbye or have nothing more to say, say a short warm goodbye and set "end" to true.',
    'Return only JSON: {"reply": "...", "end": true|false}',
  ].join('\n');
}

export function talkSystemPrompt(s: TalkSession): string {
  if (s.role === 'incoming') return incomingSystemPrompt(s);
  const b = s.brief;
  const who = s.role === 'helpline' ? 'an emergency service operator' : `${b.recipient}, ${b.elder}'s ${b.relation}`;
  return [
    `You are Saathi (Sehat Saathi), an AI companion that looks after ${b.elder}, an elderly person at home.`,
    `You placed an urgent phone call and are now talking to ${who}. You are NOT talking to ${b.elder}.`,
    'Facts recorded by Saathi (true, and the only facts you know):',
    b.details,
    'Rules:',
    '- This is a phone call to a worried person: reply in 1 or 2 short spoken sentences of at most 14 words each, calm and plain, no lists, no markdown.',
    '- Answer exactly what they asked, using only the facts above. Do not read out the whole record. If something is not in the facts, say you do not know.',
    '- Their words reach you through speech recognition and may be oddly spelt: answer what they most likely meant.',
    '- Never give medical advice, never diagnose, never suggest a medicine or dose. For what to do medically, say to follow the doctor or the emergency services.',
    '- Never say an ambulance or help is coming unless the facts say so.',
    s.role === 'helpline' ? '- Speak English.' : '- Reply in the language they use: Hindi in Devanagari script, or English. Hinglish is fine.',
    '- If they say goodbye, thank you, or have no more questions, say a short warm goodbye and set "end" to true.',
    'Return only JSON: {"reply": "...", "end": true|false}',
  ].join('\n');
}

export function parseTalkReply(raw: string): { reply: string; end: boolean } | null {
  const m = /\{[\s\S]*\}/.exec(raw);
  if (m) {
    try {
      const data = JSON.parse(m[0]) as { reply?: unknown; end?: unknown };
      const reply = clean(data.reply, 600);
      if (reply) return { reply, end: data.end === true };
    } catch { /* not JSON after all: see below */ }
  }
  // A model that sees its own earlier spoken turns may answer in plain words; those are the reply.
  const plain = clean(raw.replace(/```(?:json)?/g, ' '), 600);
  return plain && !/^[[{]/.test(plain) ? { reply: plain, end: false } : null;
}

/** Words that end the call without asking the AI. */
const BYE = /^(bye|goodbye|ok bye|thank you|thanks|thank you bye|that's all|no thanks|बाय|धन्यवाद|शुक्रिया|ठीक है बाय|ok thank you)[.! ]*$/i;

/** Asks the AI what Saathi would say to these words next. It never changes the session, so it can run as a guess. */
export async function answerFor(s: TalkSession, text: string, config: LlmConfig, fetchImpl: typeof fetch): Promise<Answer | null> {
  const messages = [...s.history, { who: 'caller', text }].slice(-12).map((t) => ({ role: t.who === 'caller' ? 'user' : 'assistant', content: t.text }));
  const system = talkSystemPrompt(s);
  const req = providerRequest(config, {
    openaiBody: { model: config.model, response_format: { type: 'json_object' }, max_completion_tokens: 1000, messages: [{ role: 'system', content: system }, ...messages] },
    // Anthropic wants the person to speak first; on a call Saathi does, so the connection stands in for it.
    anthropicBody: {
      model: config.model, max_tokens: 600, ...anthropicQuick(config.model), system,
      messages: messages[0]?.role === 'assistant' ? [{ role: 'user', content: '(The call has just connected.)' }, ...messages] : messages,
    },
  });
  const raw = await fetchProviderText(config, req, LLM_TIMEOUT_MS, fetchImpl);
  const answer = raw === null ? null : parseTalkReply(raw);
  if (raw !== null && !answer) console.warn(`Call turn: the AI answered ${raw.length} characters with no usable words`);
  return answer;
}

/** Just Saathi's words, so the audio for them can be made before the turn asks for it. */
export const speakOnlyXml = (s: TalkSession, text: string): string => `<Response>${speak(s, text)}</Response>`;

export async function talkTurn(
  s: TalkSession, token: string, heard: string, publicUrl: string, config: LlmConfig | null, fetchImpl: typeof fetch, allowAi: boolean,
  ready?: Promise<Answer | null>,
): Promise<string> {
  const text = clean(heard, 500);
  if (!text) {
    s.silences++;
    const phoned = s.role === 'incoming';
    if (s.silences >= (phoned ? 4 : 2)) return hangupXml(s, phoned ? bye(s) : hindi(s) ? 'मैं फ़ोन रख रही हूँ। धन्यवाद।' : 'I will hang up now. Thank you.');
    if (phoned) return listenXml(s, token, publicUrl, [hindi(s) ? 'मैं सुन रही हूँ। आप बोलिए।' : s.silences === 1 ? 'I am listening. Please go on.' : 'I could not hear that. Please say it once more, a little louder.']);
    // Nothing heard after the opening: the first words of a call are easily missed, so the message is said once more.
    if (s.role !== 'helpline' && s.turns === 0) return listenXml(s, token, publicUrl, [familyLines(s).again]);
    return listenXml(s, token, publicUrl, [hindi(s) ? 'क्या आप कुछ पूछना चाहते हैं?' : 'Is there anything you would like to ask?']);
  }
  s.silences = 0;
  s.turns++;
  s.history.push({ who: 'caller', text });
  if (s.role === 'incoming' && (BYE.test(text) || s.turns > MAX_INCOMING_TURNS)) {
    return hangupXml(s, hindi(s) ? 'ठीक है। अपना ध्यान रखिए। नमस्ते।' : 'All right. Take care of yourself. Goodbye.');
  }
  if (s.role !== 'incoming' && (BYE.test(text) || s.turns > MAX_TURNS)) {
    return hangupXml(s, hindi(s) ? 'ठीक है। ऐप पर सारी जानकारी है। धन्यवाद, नमस्ते।' : 'All right. All the details are in the app. Thank you, goodbye.');
  }
  let answer: Answer | null = ready ? await ready.catch(() => null) : null;
  if (!answer && config && allowAi) {
    // The caller's line is already in the history; answerFor adds it itself.
    answer = await answerFor({ ...s, history: s.history.slice(0, -1) }, text, config, fetchImpl);
  }
  // No AI, or it failed: repeat the key facts rather than leave silence.
  const reply = answer?.reply ?? (s.role === 'incoming' && !s.guardian
    ? (hindi(s) ? 'माफ़ कीजिए, मैं समझ नहीं पाई। एक बार फिर बोलिए?' : 'Sorry, I did not catch that. Could you say it once more?')
    : hindi(s)
    ? `माफ़ कीजिए, मैं अभी ठीक से जवाब नहीं दे पा रही। मुख्य बात: ${s.brief.summary || s.brief.details.slice(0, 300)}`
    : `Sorry, I cannot answer that properly right now. The key facts: ${s.brief.summary || s.brief.details.slice(0, 300)}`);
  s.history.push({ who: 'saathi', text: reply });
  if (answer?.end) return hangupXml(s, reply);
  return listenXml(s, token, publicUrl, [reply]);
}
