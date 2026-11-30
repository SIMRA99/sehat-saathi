# Sehat Saathi: premium upgrade prompt

Give this prompt to a coding agent working in this repo (branch `build`). It is ranked so that if time runs out, the most valuable work is already done. Deadline: 30 Nov, 11:59 PM IST.

---

## Context

Sehat Saathi is a voice companion (Hindi, Hinglish, English, experimental Kannada) for elderly Indians who take several daily medicines, plus a family dashboard. Stack: React + Vite client, Express server (`server/`), Vitest (258 tests), Docker. AI: Azure OpenAI / OpenAI / Anthropic via `server/llm.ts`. Voice: Sarvam `bulbul:v3` / `saaras:v4` via `server/sarvam.ts`, with browser-speech fallback.

The architecture is sound and the safety design is the strongest asset: code decides every action, guardrails check every AI line, emergencies never touch the AI. **Do not weaken any of that.** The gap is the experience: replies are slow, a few Hindi lines sound blunt or wrong, the elder screen shows developer content, and the landing page and dashboard don't sell the idea.

## Ground rules

- Keep `npm run typecheck`, `npm test` and `npm run build` green after every step. Add tests for every logic change.
- Never change dose logic, guardrails, or the "emergency is scripted only" rule except where listed below.
- Don't overclaim anywhere (UI, README, deck): calls and WhatsApp are simulated, safety checks are pattern-based and not clinically validated, it is not a medical device, and reminders only run while the app is open.
- Never commit `.env`, print keys, or put keys in code.
- Small commits, one theme each.

## P0: correctness and safety (do first)

1. **"na" bug can tell her to take a dose twice.** `client/src/logic/intents.ts:58,159`. "na" counts as a "no", so "haan na, le li" or "le li na" reads as NOT_TAKEN, and in the confirm step Saathi says "abhi le lijiye". Treat "na"/"ना" as a tag word when "haan"/"हाँ" or a past-tense "le li"/"ले ली"/"kha li" is present. Add tests for: "haan na", "le li na", "ले ली ना", "na, nahi li" (still NOT_TAKEN), "nahi" (still no).
2. **Gender-aware Hindi.** `elder.gender` exists (`store/types.ts:14`) but verbs are hard-coded feminine: "लेंगी" (`doseCall.ts:124,130,358`), "पूछ रही हैं" (`engine.ts:31`). Add a `g(gender, f, m)` helper, pass gender through `CallContext`, and fix every gendered verb. Do the same for "she/her" in the family UI (`Consults.tsx`, `DoseTable.tsx:21`, `Report.tsx:72`, `Observations.tsx`). Test both genders.
3. **Calm emergency audio.** `care.ts:387-389` speaks the English dispatcher script (with address and phone numbers) to the elder, and it cannot be interrupted. Speak only Hindi reassurance plus "मैंने {family} और {guardian} को खबर कर दी है". Keep the dispatcher script on the on-screen call cards.
4. **Stock nag on every dose.** `scheduler.ts:53` returns 0 when there is no stock record, so every taken dose ends with "दवाई कम है". Skip `STOCK_ASK` when stock is unknown (`engine.ts:460`, `doseCall.ts:168`).
5. **Anthropic path on current models.** Thinking can't be turned off on current Claude models, so `max_tokens: 300` for phrasing (`server/llm.ts:1020`) can run out before any text is produced. If `LLM_PROVIDER=anthropic`, send `output_config: { effort: "low" }` and raise phrasing `max_tokens` to 1024. Don't send `temperature`/`top_p` (the `2026-10-21` API version rejects them).

## P1: make the voice feel fast and human

6. **Answer clear replies instantly.** A plain "haan" during a call goes through the LLM agent (up to 6s) and then AI re-wording (up to 3s): worst case about 10s of silence. In `engine.ts` `hear()` (around line 1505), when the reply is a clear dose answer with good confidence, go straight to the scripted state machine (`skipAi`). Use AI wording only for open questions and chit-chat. Cut `PROACTIVE_TIMEOUT_MS` to about 1500ms (`server/llm.ts:20`, `client/src/logic/deliberate.ts`).
7. **Pipeline and cache TTS.** `voice/speaker.ts:112-220` fetches one sentence at a time. Start all sentence fetches in parallel, play them in order, and cache audio by (text, language) so fixed lines replay instantly. Pre-fetch the ring greeting when a dose is about to be due.
8. **Thinking cue.** If a reply takes more than about 700ms, play a soft tone or say "हम्म, एक पल…" once (`voice/tone.ts`, `engine.ts`).
9. **Gentler timing.** `REPLY_TIMEOUT_MS` 8s → 12s (`engine.ts:27`). `ECHO_TAIL_MS` 900 → 400ms (`speaker.ts:24`) so a quick "haan" isn't thrown away.
10. **Rewrite the weak Hindi lines** (`doseCall.ts`, `engine.ts`):
    - Don't say her name twice in a row after "नमस्ते".
    - "…का समय हो गया। ले ली?" → "…का समय हो गया है। ले ली आपने?"
    - "तो आपने गोली ले ली, सही?" → "तो आपने गोली ले ली है ना?"
    - "आज सुबह वाली गोली है?" → "आज सुबह वाली गोली डिब्बे में अभी भी रखी है?"
    - "रुक जाइए।" → "अभी थोड़ा रुकिए…"
    - "दो बार याद दिला चुकी हूँ" / "मैंने 3 बार याद दिलाया" → warm, non-reproachful wording.
    - "टीवी थोड़ा धीरे कर दीजिए" → "शायद आस-पास थोड़ा शोर है…"
    - Fallback "मैं समझ नहीं पाई। क्या आप दवाई के बारे में पूछ रही हैं?" → "माफ़ कीजिए, ठीक से सुन नहीं पाई। एक बार फिर बोलिए?" (gendered).
    - Make captions all Devanagari for Hindi ("Namaste अम्मा", "Dawai ka samay" in `VoiceAgent.tsx:73-74`, `engine.ts:335`).
    - Update tests that assert the old strings.
11. **AI system prompt tone.** In `server/llm.ts` `systemPrompt`/`buildAgentSystemPrompt`, describe the voice: a warm, patient nurse ("नर्स दीदी") speaking to an elder; at most 2 short sentences; always "आप"; simple everyday Hindi, not Sanskritised; no lists or emojis; never medical advice.

## P2: look premium for judges

12. **Elder screen: calm by default.** Move the "brain" panel and engine/AI pills (`agent/VoiceAgent.tsx:207-234`) behind a small "How Saathi decided" toggle, shown only when the Demo panel is open. The elder sees the orb, caption, tablet photo and two big buttons.
13. **Landing page that sells** (`home/Landing.tsx`):
    - "Try the demo" as the primary button.
    - The Amma sample conversation as chat bubbles.
    - "How it works" in 3 steps (family sets up → Saathi talks at routine moments → family sees and decides).
    - A trust strip: never changes doses, asks family when unsure, emergencies use fixed scripts, data stays in the browser.
    - An "experimental" tag on Kannada.
    - Description and OG meta tags in `client/index.html`.
14. **Family dashboard hero** (`family/Dashboard.tsx`):
    - A "{name} today" card: doses X/Y, next dose time, last spoke to Saathi, decisions waiting.
    - Sticky section chips.
    - Collapse Transcripts, Learned and Decision log into `<details>`.
15. **Readable decision log** (`family/DecisionLog.tsx`): map intents like `CONSULT_UNSURE` to plain English, show the route as a badge (Reflex / Rules / AI / Family), and show a "Safety checks passed ✓" chip.
16. **Demo panel as a judge script** (`demo/DemoPanel.tsx`): numbered one-click scenes (1 dose call, 2 dizziness, 3 emergency, 4 routine shift, 5 family decision). Collapse it to an icon on narrow screens so it doesn't cover the elder's buttons.
17. **Feedback and polish**:
    - A toast or `role=status` message after Approve, Acknowledge and Save.
    - 12-hour times in Approvals.
    - A Home link in the agent menu.
    - Optional dark mode via `prefers-color-scheme` on the existing `:root` tokens.

## P3: README and public deploy

18. **Fix the README**:
    - "Turn on voice" → "Tap to start".
    - There is no "Family tab"; it's the "Family dashboard" button.
    - Team names render on one line.
    - Photo extractions: only allowed foods and BP machine go to Approvals.
    - "Daily WhatsApp summary" is a manual button.
    - Add `agent/`, `home/` and `register/` to the project structure.
    - Add the `-b build` clone command and the live URL.
19. **Make it safe to put online.** The server has no login, so anyone with the link can spend the AI and Sarvam credit. Before deploying:
    - Add a global daily cap per API (env `DAILY_LIMIT_CHAT`, `DAILY_LIMIT_TTS`, `DAILY_LIMIT_STT`, `DAILY_LIMIT_PHOTO`). When a cap is reached, return `429` and let the client fall back to scripted lines and browser voice.
    - Add an optional `DEMO_PASSCODE`. If set, `/api/*` requires header `x-demo-pass`, entered once on the landing page and kept in `sessionStorage`.
    - Run `app.set('trust proxy', 1)` behind the host's proxy so per-IP rate limits see real IPs.
20. **Deploy free** on Render (Docker, free plan, HTTPS, which the microphone needs). Use a `render.yaml` with the existing `Dockerfile`, `HOST=0.0.0.0`, `PORT` from Render, health check `/api/health`, and keys as private env vars set in the dashboard, never in the file. Backup: Hugging Face Spaces (Docker, port 7860). Note in the README that the free plan sleeps after 15 minutes idle.

## Done means

- Typecheck, tests and build pass. New tests cover items 1, 2, 4 and 6.
- Typed demo script works end to end with keys: dose call → "haan na, le li" → "haan" logs TAKEN. "Kya main aam kha sakti hoon?" goes to the family. "Chakkar aa raha hai" starts the care flow. "Seene mein dard" raises an emergency with Hindi-only reassurance.
- A clear "haan" gets a spoken reply in under 2 seconds.
- `docker compose up --build` works on a fresh clone.
- README matches the app. The live URL works over HTTPS with caps on.
