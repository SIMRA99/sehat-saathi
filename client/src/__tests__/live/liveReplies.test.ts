/**
 * A live check of what Saathi really says with the real AI: how many ordinary sentences are answered
 * in the AI's own words, why the others were not, and how long each took.
 *
 * Skipped unless LIVE_AI=1, so `npm run gate` never calls a provider or spends money.
 * Run from the repo root (keys are read from .env by the server's own loader, never printed):
 *   LIVE_AI=1 npx vitest run src/__tests__/live/liveReplies.test.ts
 * Optional: LIVE_EFFORT=none|minimal|low|medium  LIVE_LANG=en|hi  LIVE_ONLY="part of a sentence"
 * LIVE_URL=https://your-deployed-app uses that server's /api/chat and /api/police (its keys and model)
 * with this checkout's client logic, for when the local key cannot reach the provider.
 */
import { describe, expect, it } from 'vitest';
import { loadDotEnv } from '../../../../server/env';
import { callAgentLlm, readConfig, sanitizeAgentRequest } from '../../../../server/llm';
import { callPoliceLlm, readPoliceConfig, sanitizePoliceRequest } from '../../../../server/police';
import { outcome } from '../../family/AgentBrain';
import type { LlmCall } from '../../logic/deliberate';
import { Saathi } from '../../logic/engine';
import type { PoliceCall } from '../../logic/police';
import { atTime, dateKey } from '../../logic/time';
import { Db, memoryStorage } from '../../store/db';
import { demoTables } from '../../store/seed';

const LIVE = process.env.LIVE_AI === '1';
const REMOTE = (process.env.LIVE_URL ?? '').replace(/\/+$/, '');
type Lang = 'en-IN' | 'hi-IN';

const CHAT: Record<Lang, string[]> = {
  'en-IN': [
    'good morning Saathi',
    'how are you today, my grandson visited me',
    'what medicines do I take in the morning',
    'what is my BP tablet called',
    'when is my next medicine',
    'I do not remember if I took my morning tablet',
    'can I eat a mango after my tablet',
    'tell Rahul I have a doctor appointment tomorrow',
    'I go to the temple every Tuesday',
    'I am feeling a little lonely today',
    'my prayer time is 7am',
    'thank you, you are very kind',
  ],
  'hi-IN': [
    'namaste Saathi',
    'aaj mera pota milne aaya tha',
    'subah kaun si dawai leni hai',
    'meri BP ki goli ka naam kya hai',
    'agli dawai kab hai',
    'yaad nahi subah ki goli li ya nahi',
    'kya main goli ke baad aam kha sakti hoon',
    'Rahul ko bol do kal doctor ke paas jaana hai',
    'main har mangalwar mandir jaati hoon',
    'aaj thoda akela lag raha hai',
    'meri pooja ka samay subah 7 baje hai',
    'shukriya beta, tum bahut acchi ho',
  ],
};

/** Said during the morning dose call, one after another. */
const DOSE: Record<Lang, string[][]> = {
  'en-IN': [['yes I took it', 'yes'], ['later'], ['I have not taken it yet']],
  'hi-IN': [['haan le li', 'haan'], ['baad mein'], ['abhi nahi li']],
};

interface Row { why: string; lang: Lang; where: string; heard: string; label: string; firstWordsMs: number | null; aiCalls: number; aiMs: number[]; tools: string; error: string; draft: string; said: string }

function build(lang: Lang) {
  const config = readConfig({ ...process.env, LLM_REASONING_EFFORT: process.env.LIVE_EFFORT ?? process.env.LLM_REASONING_EFFORT });
  const policeConfig = readPoliceConfig({ ...process.env, LLM_REASONING_EFFORT: process.env.LIVE_EFFORT ?? process.env.LLM_REASONING_EFFORT });
  const calls: Array<{ ms: number; status: string; phrase: boolean }> = [];
  const post = async (path: string, body: unknown): Promise<Record<string, unknown> | null> => {
    try {
      const res = await fetch(`${REMOTE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12_000) });
      return res.ok ? ((await res.json()) as Record<string, unknown>) : { status: `http_${res.status}` };
    } catch {
      return null;
    }
  };
  // The same steps as the server's /api/chat route, or that route itself on a deployed server.
  const llm: LlmCall = async (request) => {
    const started = Date.now();
    if (REMOTE) {
      const body = await post('/api/chat', request);
      calls.push({ ms: Date.now() - started, status: String(body?.status ?? 'error'), phrase: Boolean(request.phrase) });
      return body?.status === 'ok' ? (body as unknown as Awaited<ReturnType<LlmCall>>) : { status: 'error' };
    }
    const clean = sanitizeAgentRequest(JSON.parse(JSON.stringify(request)));
    const reply = config && clean ? await callAgentLlm(config, clean) : null;
    calls.push({ ms: Date.now() - started, status: !clean ? 'bad_request' : reply ? 'ok' : 'error', phrase: Boolean(request.phrase) });
    return reply ? { status: 'ok', ...reply } : { status: 'error' };
  };
  const police: PoliceCall = async (request) => {
    if (REMOTE) return ((await post('/api/police', request)) ?? { status: 'error' }) as unknown as Awaited<ReturnType<PoliceCall>>;
    const data = sanitizePoliceRequest(JSON.parse(JSON.stringify(request)));
    const reply = policeConfig && data ? await callPoliceLlm(policeConfig, data) : null;
    return reply ? { status: 'ok', ...reply } : { status: 'error' };
  };
  // The demo's clock starts at noon and then runs at real speed.
  const base = atTime(dateKey(Date.now()), '12:00');
  const t0 = Date.now();
  let skipped = 0;
  const realNow = () => base + skipped + (Date.now() - t0);
  const spoken: Array<{ at: number; text: string }> = [];
  const db = new Db(memoryStorage(), () => demoTables(base));
  const saathi = new Saathi(db, { say: (t) => { spoken.push({ at: Date.now(), text: t }); }, stop() {} }, realNow, llm, { police, fastClearAnswers: true });
  saathi.aiStatus = config || REMOTE ? 'key_set' : 'key_not_set';
  saathi.setLanguage(lang);
  return { saathi, db, spoken, calls, config };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until Saathi has answered and gone quiet. */
async function settle(t: ReturnType<typeof build>, from: number, maxMs = 16_000): Promise<void> {
  const started = Date.now();
  let quietSince = 0;
  while (Date.now() - started < maxMs) {
    await sleep(50);
    const answered = t.spoken.length > from && !t.saathi.thinking;
    if (!answered) { quietSince = 0; continue; }
    if (!quietSince) quietSince = Date.now();
    if (Date.now() - quietSince > 400) return;
  }
}

async function say(t: ReturnType<typeof build>, lang: Lang, where: string, heard: string, typed: boolean): Promise<Row> {
  const spokenBefore = t.spoken.length;
  const callsBefore = t.calls.length;
  const decisionsBefore = new Set(t.db.get('decision').map((d) => d.id));
  const started = Date.now();
  if (typed) t.saathi.hearTyped(heard);
  else t.saathi.hear({ text: heard, confidence: 1, alternatives: [heard], source: 'typed' });
  await settle(t, spokenBefore);
  const mine = t.db.get('decision').filter((d) => !decisionsBefore.has(d.id));
  // The turn's own record: prefer the one that carries the AI's draft or its failure.
  const d = mine.find((x) => x.draft) ?? mine.find((x) => x.aiError) ?? mine.at(-1);
  const turnCalls = t.calls.slice(callsBefore);
  const first = t.spoken[spokenBefore];
  // Why a reply was held back: the checks that failed, the second AI's answer, and each decision made this turn.
  const why = [
    ...mine.flatMap((x) => x.guardrails.filter((g) => !g.passed).map((g) => `failed check "${g.rule}"${g.detail ? ` (${g.detail})` : ''}`)),
    ...mine.filter((x) => x.police).map((x) => `second AI: ${x.police!.verdict} (${x.police!.reason})`),
    ...mine.filter((x) => x.risk).map((x) => `risk ${x.risk!.level}: ${x.risk!.reasons.join(', ')}`),
    ...mine.map((x) => `decision ${x.intent}: ${x.chosen}`),
  ];
  return {
    why: [...new Set(why)].join('\n         '),
    lang, where, heard,
    label: d ? outcome(d).label : 'No decision recorded',
    firstWordsMs: first ? first.at - started : null,
    aiCalls: turnCalls.length,
    aiMs: turnCalls.map((c) => c.ms),
    tools: (d?.tools ?? []).join(','),
    error: [d?.aiError, ...turnCalls.filter((c) => c.status !== 'ok').map((c) => c.status)].filter(Boolean).join('; '),
    draft: d?.draft ?? '',
    said: t.spoken.slice(spokenBefore).map((s) => s.text).join(' | '),
  };
}

function report(rows: Row[]): void {
  for (const r of rows) {
    console.log([
      `\n[${r.lang}] ${r.where}: "${r.heard}"`,
      `  -> ${r.label} | first words ${r.firstWordsMs ?? 'never'} ms | AI calls ${r.aiCalls} (${r.aiMs.join(', ')} ms)${r.tools ? ` | tools ${r.tools}` : ''}${r.error ? ` | ${r.error}` : ''}`,
      `  said:  ${r.said || '(nothing)'}`,
      ...(r.draft && !r.said.includes(r.draft.slice(0, 40)) ? [`  draft: ${r.draft}`] : []),
      ...(r.label !== 'AI reply spoken' || process.env.LIVE_WHY ? [`  why:   ${r.why}`] : []),
    ].join('\n'));
  }
  for (const lang of ['en-IN', 'hi-IN'] as const) {
    const mine = rows.filter((r) => r.lang === lang);
    if (!mine.length) continue;
    const ai = mine.filter((r) => r.label === 'AI reply spoken').length;
    const times = mine.map((r) => r.firstWordsMs).filter((n): n is number => n !== null).sort((a, b) => a - b);
    const within2 = times.filter((n) => n <= 2000).length;
    console.log(`\nSUMMARY ${lang}: ${ai} of ${mine.length} answered in the AI's own words; ${within2} of ${mine.length} began within 2 s; median ${times[Math.floor(times.length / 2)] ?? '-'} ms, slowest ${times.at(-1) ?? '-'} ms`);
    const tally = new Map<string, number>();
    for (const r of mine) tally.set(r.label, (tally.get(r.label) ?? 0) + 1);
    console.log(`  ${[...tally].map(([k, v]) => `${v} × ${k}`).join('; ')}`);
  }
}

describe.skipIf(!LIVE)('live AI replies (real provider, costs money)', () => {
  loadDotEnv();
  const langs = (['en-IN', 'hi-IN'] as const).filter((l) => !process.env.LIVE_LANG || l.startsWith(process.env.LIVE_LANG));
  const only = process.env.LIVE_ONLY?.toLowerCase();

  it('ordinary sentences, each in a fresh conversation', async () => {
    const rows: Row[] = [];
    for (const lang of langs) {
      const first = build(lang);
      if (REMOTE) console.log(`Using the AI of ${REMOTE}`);
      else {
        expect(first.config, 'LLM_PROVIDER, LLM_API_KEY and LLM_MODEL must be set in .env').not.toBeNull();
        console.log(`Provider ${first.config!.provider}, model ${first.config!.model}, reasoning effort ${first.config!.reasoningEffort ?? '(model default)'}`);
      }
      for (const heard of CHAT[lang].filter((s) => !only || only.split('|').some((part) => s.toLowerCase().includes(part)))) {
        rows.push(await say(build(lang), lang, 'chat', heard, true));
      }
    }
    report(rows);
  }, 600_000);

  it('answers during the morning dose call', async () => {
    if (only) return;
    const rows: Row[] = [];
    for (const lang of langs) {
      for (const turns of DOSE[lang]) {
        const t = build(lang);
        const before = t.spoken.length;
        t.saathi.advance(15);
        t.saathi.answer();
        await settle(t, before, 6000);
        console.log(`\n[${lang}] call opens with: ${t.spoken.slice(before).map((s) => s.text).join(' | ') || '(nothing)'}`);
        for (const heard of turns) rows.push(await say(t, lang, 'dose call', heard, false));
      }
    }
    report(rows);
  }, 600_000);
});
