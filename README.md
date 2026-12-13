# Sehat Saathi

**A voice-first medication companion for elderly Indians, in Hindi, Hinglish and English.**

> **Kannada is a future plan.** An early draft (`kn-IN`) is in the code and can be selected, but it is not ready for use: it has **not been reviewed by a native speaker**. The phrases waiting for review are in [docs/KANNADA_REVIEW.md](docs/KANNADA_REVIEW.md).

Built by **Team Hack Like Houdini** for the Scaler × Wispr "India Runs on Voice" hackathon.

Team members:

- Simra Nazim
- Divya Baragi
- Nithin G

**Demo video (2 min 46 s):** https://youtu.be/ylxEWmPDweI

**Live demo:** https://sehat-saathi-oxxr.onrender.com

**Progress:** what is done and what is left is in [CHECKLIST.md](CHECKLIST.md).

Sarvam AI voices and the AI agent are switched on there, so voice works in any modern browser. It is on Render's free plan; the blueprint sets `KEEP_AWAKE=1`, which makes the server visit its own health check every 10 minutes to keep the free instance from sleeping. There is no passcode on the link. Each AI and voice route has a daily cap; if one is reached, Saathi falls back to scripted lines and the browser's own voice.

---

## The problem

Millions of elderly Indians manage three or more daily medicines on their own, often while their children live in other cities. Prescriptions and strips are printed in English, many pills look alike, and reminder apps assume literacy, good eyesight and comfort with touchscreens. Doses of BP, diabetes and heart medicines are missed or doubled, and families usually find out only when something goes wrong.

## The solution

Sehat Saathi talks to the elder in their own language, at their own routine moments:

> **Saathi:** "Amma, nashte ke baad wali safed goli ka time ho gaya. Le li?"
> **Amma:** "Haan, le li."
> **Saathi:** "Toh aapne goli le li, sahi?"  
> **Amma:** "Haan."  
> **Saathi:** "Bahut accha, Amma." → logs the dose as taken

- **Reminders in her own words**, one medicine at a time, linked to her routine (after breakfast, after bath)
- **Understands natural replies**: "abhi leti hoon", "baad mein", "sugar wali kaunsi hai?", "yaad nahi"
- **Shows that it is listening**: what Saathi heard appears on screen as her side of the chat, and a ring around the orb follows the loudness of her voice
- **Listens for distress without a wake word** ("chakkar aa raha hai", "seene mein dard", "gir gayi") while the app is open and the microphone is on, with three levels: Comfort, Watch and Emergency
- **Family dashboard**: doses taken or missed, stock, a weekly summary of how she's feeling, alerts, and a daily summary you create with a **Generate now** button and share through a WhatsApp link
- **Guardrails in code**: never changes doses, never suggests extra doses, never suggests anything outside the family-approved comfort plan
- **Decision log**: every reminder change, suggestion or alert is shown as a decision tree the family can review
- **Real phone calls (optional, through Plivo)**: in an emergency Saathi phones the family, registration can be done on a phone call, and the family can ask for a phone call at medicine time. See [Phone calls](#phone-calls)
- **English stays English**: a Hindi / English switch on the welcome page, her screen and the family dashboard. With English chosen, Saathi keeps replying in English whatever is spoken

---

## Quick start

**Requirements:** Docker (no `.env` file or model download is needed). If using the free browser speech fallback without Sarvam AI or local Whisper, use **Google Chrome** for microphone recognition.

```bash
git clone https://github.com/SIMRA99/sehat-saathi.git
cd sehat-saathi
docker compose up --build
```

Open **http://localhost:3000** in Google Chrome.

**The voice flow in one minute (no keys needed):**

1. Press **Try the demo**, then **Tap to start**, and allow the microphone.
2. Open the **Demo panel** and press **1 Dose call**. Saathi rings: press **Answer**.
3. Say **"haan, le li"**. Saathi repeats it back. Say **"haan"**. The dose is logged as taken.
4. Say **"Saathi, kya main aam kha sakti hoon?"**. Saathi does not answer the health question: it goes to the **Family dashboard**.

- **No API keys or downloads are needed** to start the app from a fresh clone or use the main voice flow (browser speech recognition and synthesis work out of the box in Chrome, and Edge/other browsers work with Sarvam AI or optional local Whisper).
- When `SARVAM_API_KEY` is set, Saathi uses Sarvam AI for speech-to-text (`/api/stt`) and warm Indian-language text-to-speech (`/api/tts`), automatically falling back to browser speech on error or a timeout (6s, or 3s for urgent speech) so reminders and emergencies are never silent.
- When an LLM key is set, **the AI decides first, except for a plain dose answer.** On a medicine call, a short clear answer ("haan le li", "baad mein", "yaad nahi", a tablet count) is handled by the dose rules at once, with no wait for the AI. Emergencies, distress and her answers to Saathi's own care questions are handled by code, and speech heard with low confidence goes to the rules. Everything else she says goes to the AI, which decides what to do (with its 19 tools) and answers every part of it. When the AI only passes something to the family or notes it down, its reply is spoken from that same answer, without a second round trip. Code checks the decision and enforces the minimums: an extra dose always alerts the family, a health or medicine question always goes to the family (if the AI tries to answer one itself, its words are dropped), and a doubt about a dose is always recorded. Fixed honest lines are kept only for "who/what are you", "are you there", other people, attempts to change Saathi's rules, and "stop calling me". Lines that code starts (reminders, ring greetings, check-backs) are worded by the AI and must still carry the required facts. The model is whatever `LLM_MODEL` names (`gpt-4o-mini` only for `openai` when it is left empty); the live link is set to Azure OpenAI `gpt-5.4` with `LLM_REASONING_EFFORT`. Without a key, or on an error, a timeout (3 seconds for a line code starts; 4 seconds per model call with one retry, and 9 seconds and 4 steps for a whole turn), invalid output or a guardrail rejection, Saathi uses its scripted lines and logs which route was used.
- If the microphone isn't available, open **Type instead** on the Elder screen. Typed text goes through the same logic as speech.

### Optional: enable Sarvam AI voice, AI agent, or local Whisper

```bash
cp .env.example .env
# edit .env: set SARVAM_API_KEY and/or LLM_PROVIDER, LLM_API_KEY, LLM_MODEL
docker compose up --build
```

To run the optional on-device Whisper speech service instead of Sarvam STT / browser mic:

```bash
# Download a Whisper model into stt/models first (see stt/download-model.ps1)
docker compose --profile whisper up --build
```

| Variable | Default / Values | Purpose |
|---|---|---|
| `SARVAM_API_KEY` | empty (off) | Optional Sarvam AI key for `/api/tts` (`bulbul:v3`) and `/api/stt` (`saaras:v4`, `hi`/`en`/`kn`). Server-side only; never sent to the client or logged |
| `LLM_PROVIDER` | `none` | `openai`, `azure`, `anthropic`, or `none` |
| `LLM_API_KEY` | empty (off) | Your OpenAI, Azure OpenAI, or Anthropic key. Server-side only; never commit it |
| `LLM_MODEL` | `gpt-4o-mini` (OpenAI) / required for `azure` and `anthropic` | Model name, or Azure OpenAI deployment name when `LLM_PROVIDER=azure`; use a vision-capable model for AI photo reading |
| `LLM_REASONING_EFFORT` | empty | `none`, `minimal`, `low`, `medium` or `high`, for OpenAI and Azure OpenAI reasoning models. If the provider rejects it, the call is retried once without it |
| `AZURE_OPENAI_ENDPOINT` | empty (required for `azure`) | HTTPS Azure OpenAI endpoint (e.g. `https://your-resource.openai.azure.com`). Server-side only; never sent to the client or logged |
| `AZURE_OPENAI_API_VERSION` | `2024-12-01-preview` | Azure OpenAI API version (used when `LLM_PROVIDER=azure`) |
| `STT_URL` | `http://stt:8765` (Docker) / `http://127.0.0.1:8765` (local) | URL of the optional local Whisper service (used for `/api/stt` when `SARVAM_API_KEY` is not set) |
| `WHISPER_MODEL` | `small` | Model used by the optional `stt` Whisper container (`small`, `turbo`, `medium`) |
| `PORT` | `3000` | HTTP server port |
| `HOST` | `127.0.0.1` (Docker sets `0.0.0.0`) | Bind address for the Express server |
| `DAILY_LIMIT_CHAT` / `_TTS` / `_STT` / `_PHOTO` | `2000` / `3000` / `2000` / `100` | Global per-route requests per 24h (in memory, resets on restart). Over the cap the server returns `429` and the app falls back to scripted lines and browser voice. `0` turns a route off |
| `DEMO_PASSCODE` | empty (off) | When set, every `/api/*` call except `/api/health` must send header `x-demo-pass` (or `?pass=`) with this value. Not set on the live link |
| `TRUST_PROXY` | empty | Set `1` behind a hosting proxy (Render) so per-IP rate limits see the real client IP |
| `DAILY_LIMIT_STT_STREAM` | `14400` | Seconds of audio per 24h for realtime speech-to-text (see [Interrupting Saathi](#interrupting-saathi)). `0` turns streaming off |
| `STT_STREAM_MAX_SESSIONS` | `12` | Realtime streams that may be open at once |
| `PLIVO_AUTH_ID` / `PLIVO_AUTH_TOKEN` / `PLIVO_FROM_NUMBER` | empty (off) | Plivo account for real phone calls (see [Phone calls](#phone-calls)). Server-side only |
| `PUBLIC_URL` | empty | The server's public https address, which Plivo fetches the spoken message from. On Render, `RENDER_EXTERNAL_URL` is used if this is empty |
| `CALL_FAMILY_NUMBER` / `CALL_GUARDIAN_NUMBER` / `CALL_HELPLINE_NUMBER` | empty | The numbers rung in an emergency. They are set on the server: the browser can only name a role, never a number |
| `DAILY_CALLS` / `DAILY_CALL_NUMBER` / `DAILY_CALL_TIMES` | on / empty / `08:00`, `14:00`, `20:00` | The phone call at medicine time: `off` to disable it, an optional fixed number, and its times (India time) |
| `DATABASE_URL` | empty (off) | Postgres for the encrypted family copy, original photos and the medicine-time call list |
| `KEEP_AWAKE` | empty (off) | `1` makes the server visit its own `/api/health` every 10 minutes (needs `PUBLIC_URL` or Render) |

`docker-compose.yml` passes only the variables it lists into the container. `LLM_REASONING_EFFORT`, the phone-call variables, `DATABASE_URL` and `KEEP_AWAKE` are not in that list, so they take effect with `npm start` or on Render.

### What is sent to external APIs

- **Sarvam AI (when `SARVAM_API_KEY` is set):**
  - `/api/stt` sends short recorded voice clips (16 kHz mono WAV) and the language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/speech-to-text`. **Speech audio leaves your machine when Sarvam STT is enabled.** (If you want speech to stay on your machine, leave `SARVAM_API_KEY` unset and use the optional local `whisper` profile.)
  - `/api/tts` sends the single sentence being spoken and its language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/text-to-speech`. The server never logs spoken text, audio, or keys.
- **OpenAI / Azure OpenAI / Anthropic (when `LLM_PROVIDER` and `LLM_API_KEY` are set):**
  - `/api/chat` relays native tool-calling turns (up to 4 steps and 9 seconds total; each model call gets 4 seconds and one retry) and code-decided proactive/care phrasing (3-second timeout) to OpenAI, Azure OpenAI, or Anthropic. Tools execute on the client so memory and guardrails stay local: every tool call and generated line is validated against guardrails, dose policy, and required-content checks before anything is spoken or written.
  - **Health data sent to the AI provider:** every `/api/chat` call sends a budget-bounded (`12,000` characters) memory context assembled by one client function and strictly whitelisted on the server. It always includes pinned clinical/safety records (her preferred name, language, medicines with her learned names/descriptions/times, conditions, allergies, avoid list, medicine combinations, allowed foods, comfort plan, routine and name beliefs, and the primary family member's name and relation), plus today's dose/promise/symptom record, recent important episodes ranked by salience then recency, recent daily summaries, and recent conversation turns (lowest-salience history is trimmed first if needed). It **never** sends the home address, any phone numbers, or guardian details (and strips phone-like patterns from free text).
  - `/api/read-photo` sends one image only when a family member presses **Read this photo** (never automatically).
- **Plivo (when the `PLIVO_*` variables are set):** the number to ring and the words Saathi speaks on the call. On an emergency call those words are the emergency report shown on screen, which includes her home address and the family's and guardian's phone numbers. What the listener says on the call comes back to the server as text.
- **The AI provider, during a phone call:** on an emergency call the same report, including the address and phone numbers, goes to the AI provider so that Saathi can answer the listener's questions. After a fast-track registration call, the answers given on the call (names, age, address, medicines) go to the AI provider to fill in the form.

All API routes (`/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`) reject cross-origin requests, apply per-minute per-IP rate limits and a global daily cap (see [Deploy (free)](#deploy-free)). When `npm start` runs outside Docker, `.env` is loaded automatically if present.

### Safety rehearsal (release gate)

`npm run gate` type-checks and runs every test (over 1,200), including 39 health scenes in Hindi, English and Kannada played against six stand-in models that misbehave on purpose (medical advice, claiming to be human, leaking someone's details, speaking its own notes, recording a dose nobody asked for, no answer). Each scene must pass twice. The Docker build runs the same tests, so a failure stops a deploy.

To also play the scenes against a real model, put a **separate test key** in `.env.test` (see `.env.example`) and run `npm run rehearsal`. The key in `.env` is refused.

A separate live check (`client/src/__tests__/live/liveReplies.test.ts`) plays 12 everyday sentences in English and 12 in Hindi against the real AI and reports how many were answered in the AI's own words, why the others were not, and how long each took. It is skipped unless `LIVE_AI=1` is set, so the gate never spends AI credit: `LIVE_AI=1 npx vitest run src/__tests__/live/liveReplies.test.ts`. Run on the live link on the morning of 13 December 2026, before that day's fixes: English 9 of 12 sentences answered in the AI's own words, Hindi 6 of 12, and 2 of 12 replies started within 2 seconds. It has not been run again since.

### Risk router and the second ("police") AI

Every line Saathi speaks is tagged with a route (`reflex`, `rules`, `ai`, `family`) and a risk level, shown in the family's decision log. Code sets the minimum level from what she said, the dose and medicine involved, and the draft reply; the AI can only raise it.

| Level | Typical cause | What happens |
|---|---|---|
| low | greetings, small talk | spoken directly |
| medium | a high-risk medicine, a dose not yet taken | the code guardrails |
| high | symptoms; a double, unsure or missed risky dose; a health question; a food or medicine interaction; an allergy or avoid item | guardrails, and AI wording also goes to `/api/police` |
| emergency | chest pain, a fall, trouble breathing, a cry for help | fixed scripts, no AI wait |

The second AI answers only `approve`, `block` or `ask_family`; it never writes words. On anything but `approve`, including an error, a timeout (about 3 seconds) or no configuration, Saathi uses its own scripted line and the family is told. Set `POLICE_LLM_PROVIDER`, `POLICE_LLM_API_KEY`, `POLICE_LLM_MODEL` to use a different model; empty values fall back to `LLM_*`. `DAILY_LIMIT_POLICE` defaults to `1000`. It receives her words, the draft reply, why the turn is risky, medicines, conditions, allergies, avoid list, combinations, allowed foods, comfort steps and up to five facts the code has already acted on (for example that her question is being passed to the family); never the address or phone numbers. Without any LLM key nothing is sent. These checks are not clinically validated.

With Sarvam speech-to-text there is no confidence score, so the low-confidence check relies only on how clearly the words match; a dose is still logged as taken only after the repeat-back.

### Optional: AI photo reading

In registration and **Edit details**, uploaded medical-proof, prescription, and tablet photos show a **Read this photo** button next to the photo with a notice naming the configured AI provider (`OpenAI`, `Azure OpenAI`, or `Anthropic`). Nothing is ever sent automatically: the image is sent to `/api/read-photo` (and forwarded to the configured provider) only when a family member presses **Read this photo**. Extracted values are strict, validated JSON suggestions only. Allowed foods and BP machine status go to **Approvals** as pending items; everything else that is read (for example medicine names or doses) is only shown as a note next to the photo. Nothing alters live records until approved, and photo reading never adds, removes, or changes medicines, doses, or schedules on its own. Without an API key, the button is disabled with an explanation and everything else keeps working.

### Optional: photo memory

Off unless `PHOTO_STORE_DIR` is set (Docker Compose: `/data/photos`, a named volume that survives restarts; `npm start`: for example `./photo-store`) or `DATABASE_URL` is set (originals are then kept in Postgres). Then the voice screen has an **Upload photo** button and the family dashboard a **Photos** section.

- **Where things live:** the original picture is stored on the server, in that folder or in Postgres (AES-256-GCM encrypted if `PHOTO_ENCRYPTION_KEY` is set to 64 hex characters; losing the key loses the photos). The browser keeps only a short note that points to it. Originals keep their camera metadata, which may include location.
- **What the AI sees:** only after a consent notice, one smaller copy of the chosen photo plus the short notes of earlier items go to the configured provider (`/api/photos/analyse`). Current notes are also part of the chat memory context, marked confirmed or not. Without an API key the photo is stored and the note says it could not be read.
- **Updates:** a photo recognised as the same item becomes a new version; older pictures and notes are kept until someone deletes them. If the match is doubtful, it stays separate and the family is asked in **Approvals**.
- **Safety:** text in a photo is treated as data. A photo never changes medicines, doses, schedules or health facts; approving it only confirms the note.
- **Access is not real authentication.** Each browser holds a random token that is needed to read or delete its photos; anyone who copies it can too, and clearing browser data loses access (the files stay on the server). **Do not use this for real patients on a public server.** Rate limits and daily caps (`DAILY_LIMIT_PHOTO_UPLOAD`, `DAILY_LIMIT_PHOTO`) apply, and `DEMO_PASSCODE` if it is set.

### Run without Docker

Needs Node.js 22 or newer.

```bash
npm ci
npm test
npm run build && npm start      # http://localhost:3000
```

---

## Interrupting Saathi

She can talk over Saathi, and Saathi adjusts (`client/src/logic/interrupt.ts`):

| She says, while Saathi is talking | Saathi |
|---|---|
| "hmm", "accha", "theek hai" | carries on |
| "haan" to a question that is not finished yet | finishes, then asks again. It never counts |
| "ruko", "ek minute", "bas" | stops, and waits at least 30 seconds |
| a correction or something new | stops and handles it |
| "seene mein dard", "bachao" and other distress | stops at once: the usual reflex path |

- A dose record never changes from speech heard over Saathi or mixed with its voice: "le li" goes to the usual repeat-back, anything else is asked again.
- The fixed emergency lines are never cut off. Distress said over them is still handled.
- With `SARVAM_API_KEY`, audio is streamed to Sarvam realtime STT (`saaras:v4`) **only during a conversation** (Saathi speaking, a reply awaited, or a dose call), with the names of her medicines, the wake word and the primary family member's name as `keyterms`. Streaming is billed by audio time. At other times, and automatically if streaming fails, short recorded clips are used as before (without interruption).
- The browser talks to our server (`POST /api/stt-stream`, events returned on the same response); only the server holds the key and the Sarvam socket. A session ends after 180 s, or 10 s without audio. A hosting proxy must not buffer that response.
- Without a Sarvam key, interruption works through the browser's own recogniser. Local Whisper cannot be interrupted.
- **Echo:** the microphone asks for `echoCancellation`. Server voices play through an ordinary `<audio>` element, which desktop Chrome and Edge are expected to cancel; the browser `speechSynthesis` fallback is rendered by the operating system and may not be cancelled at all. This has not been measured on real devices, so Saathi also cuts its own words out of what it hears. A TV or another person talking can still interrupt it during a conversation.

---

## Phone calls

Off unless Plivo is set up (`PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN`, `PLIVO_FROM_NUMBER`) and the server has a public https address (`PUBLIC_URL`, or `RENDER_EXTERNAL_URL` on Render): Plivo fetches the words to speak from the server. Every call goes out from the server. Saathi also takes incoming calls: when the number's Answer URL in Plivo is set to `/voice/incoming`, a caller is greeted (by name if their medicine list is saved for that number), heard, and answered by the AI one short turn at a time, in English unless `INCOMING_CALL_LANG=hi`. General talk is answered by Saathi; medicine and health decisions are left to the family or doctor; emergency words get "call 112 now" and the family number is rung. No dose is recorded on an incoming call. Without the AI the caller hears one fixed line. On 13 December a real call to the number was heard and answered: the caller heard Saathi, and the server log shows four heard turns and the family number rung on emergency words. When an answer is not heard she says she is listening and tries again; the phone service's running transcript is used when its final one never arrives.

| Call | When | What happens on the call |
|---|---|---|
| Emergency (`server/calls.ts`, `server/callTalk.ts`) | Code finds an emergency | The server rings the numbers set on it: family (`CALL_FAMILY_NUMBER`, unless the family turned this off), guardian (`CALL_GUARDIAN_NUMBER`) and, only if the family turned on "Also contact emergency services", a helpline (`CALL_HELPLINE_NUMBER`). Saathi speaks the emergency report, then answers the listener's questions with the AI for up to 10 turns, and hangs up on "bye" or after two silences. The AI is told to give no medical advice; unlike its replies in the app, its words on the call are not checked by the code guardrails |
| Fast-track registration (`server/fastTrack.ts`) | The family types an Indian mobile number on the welcome page | Saathi asks the registration questions. The answers come back as a filled-in form; Saathi does not start until the family has ticked all three terms and signed with a full name |
| Medicine time (`server/dailyCalls.ts`) | Times set in the Family dashboard under **Phone call at medicine time** (default 08:00, 14:00, 20:00 India time) | A one-way message asking her to open Sehat Saathi. It never tells her to take a medicine, and it does not listen |

- **Limits:** emergency calls: one per role every 2 minutes, 10 a day (`DAILY_LIMIT_CALLS`). Fast-track: 3 tries a minute per visitor, the same number once per 10 minutes, 5 calls a day (`DAILY_LIMIT_REGISTER_CALLS`); `FASTTRACK_CALLS=off` switches it off. Medicine time: up to 6 times a day, 20 calls a day (`DAILY_LIMIT_DAILY_CALLS`); `DAILY_CALLS=off` switches it off.
- **108 and 112:** the server refuses to dial 100, 101, 102, 108, 112 and 14416.
- **Twilio** (`TWILIO_*`) is used only when Plivo is not set up, and only for a short emergency alert with no conversation.
- **Status on 13 December 2026:** the 09:25 medicine-time call was placed and answered according to the server log. Nobody has yet confirmed hearing Saathi speak on it.
- `server/progressCalls.ts` is a tool for the team, not part of the product: it phones a developer when a note file changes, and is off unless `PROGRESS_CALLS_URL` is set.

---

## Deploy (free)

`render.yaml` describes one free Docker web service on [Render](https://render.com) built from the existing `Dockerfile` (HTTPS, which the microphone needs).

1. Open **https://render.com/deploy?repo=https://github.com/SIMRA99/sehat-saathi**, sign in and press **Deploy Blueprint**. It builds the `master` branch and needs no keys. Unlike `docker compose up`, the blueprint also creates a free Postgres database (`DATABASE_URL`), which turns on the encrypted family copy and photo memory, and sets `KEEP_AWAKE=1`.
2. Optional: on the service's **Environment** page, add `LLM_PROVIDER`, `LLM_MODEL`, `LLM_REASONING_EFFORT`, `LLM_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_VERSION`, `SARVAM_API_KEY`, for phone calls the `PLIVO_*` and `CALL_*_NUMBER` variables, and, if you want one, `DEMO_PASSCODE`. Keys live only in the dashboard, never in the file.
3. `HOST=0.0.0.0`, `TRUST_PROXY=1`, `KEEP_AWAKE=1` and the blueprint's own daily caps (AI chat 1,500, voice out 3,000, voice in 1,500, photo reading 40, safety checker 1,500, realtime speech 5,400 seconds) are set by the blueprint; Render supplies `PORT`, and the health check is `/api/health`.

The server has no login, so anyone with the link could spend your AI and Sarvam credit. The daily caps above (adjust with `DAILY_LIMIT_*`) and the optional `DEMO_PASSCODE` limit that. Render's free plan puts an idle service to sleep; with `KEEP_AWAKE=1` the server visits its own `/api/health` every 10 minutes to stay awake. The free database expires 30 days after it is created unless upgraded.

---

## Trying the demo

The app opens on a welcome page. **Register a parent** walks through four steps (about them, medicines, trusted people, and a short voice conversation where Saathi checks the details with them), and the progress is saved at every step. With Plivo set up, **fast-track registration** asks the same questions on a phone call instead (see [Phone calls](#phone-calls)). Once someone is registered, the app opens straight on the voice agent.

**Try the demo** loads sample data instead: **Amma, 72**, Hindi speaker, with diabetes, BP and a heart stent, two medicines (Amlodipine 5 mg for BP at 9:00 am, and Clopidogrel 75 mg, a heart tablet, at 9:00 pm) and two months of made-up history. The simulated clock starts at **8:45 am**. The menu (☰) opens the family dashboard and the monthly report.

How Saathi decides about doses: "theek hai" or "abhi leti hoon" means she will take it, so Saathi checks back 10 minutes later and reminds her again on "no", up to three times. "Bhool gayi" is logged and reported. Whenever she is unsure about a risky medicine, or a dose is past the doctor's window, Saathi gives no instruction and asks the family, then passes on their answer in their name. Health questions ("kya main paracetamol le sakti hoon?") go to the family: if the AI answers one itself, code drops its words. The check that spots a health question is pattern-based.

1. Press **Tap to start** to turn on voice. In the **Demo panel**, press **+15 min** (or **Trigger dose now**) so the 9:00 call rings.
2. Press **Answer** and reply by voice, for example "haan, le li" then "haan". Try "baad mein", "yaad nahi" or "BP wali kaunsi hai?".
3. Outside a call, say "Saathi, BP wali kaunsi hai?".
4. Say "chakkar aa raha hai" (no wake word needed), answer the sugar question with a number such as "110", then press **+15 min** for the check-back. Reply "abhi bhi waisa hi" to reach Watch, and press **+15 min** again without acknowledging to call the guardian. A low reading such as "65", or a second complaint within 6 hours, goes to Watch straight away.
5. Say "seene mein dard" to see the Emergency flow. Saathi says it is phoning the family, or, with no calling service set up, that it is sending them her details. The tap-to-call buttons (the family's number, 112, 108) are on the family's screen. End it with **Mark resolved** in the **Family dashboard**.
6. In the Demo panel, log **breakfast at 10:00** (reminder moves) and **dinner at 22:00** (the heart tablet needs approval). Try the two **Safety rules** buttons.
7. Open the **Family dashboard** button to see the dose table, alerts, approvals, decision log, the daily summary (**Generate now**, then share via a WhatsApp link) and WhatsApp share buttons.
8. Press **Run nightly consolidation** to update what Saathi has learned. **Reset data** starts again.

Tip: headphones, or a moderate speaker volume, stop Saathi's own voice reaching the microphone.

---

## How it works

```
mic → speech-to-text (+ confidence)
        ↓
  Code first (no LLM): emergency alert level, distress, overheard or mixed speech, fixed honest lines, answers to Saathi's care questions
  Plain dose answer on a medicine call (5 words or fewer: yes/no, later, forgot, unsure, a tablet count) → dose rules, scripted line, no LLM
  AI agent (when a key is set): everything else → native tool loop (19 tools, ≤4 steps, ≤9s); lines code starts → phrasing (≤3s)
  Code minimums: extra dose → family alerted; health question the AI answered itself → words dropped, family asked; doubt about a dose → recorded
  Scripted fallback: used if no key, low-confidence speech, error, timeout, invalid output, missing required content, or guardrail rejection
        ↓
  Guardrail, medical-answer, and dose-policy checks (code); high-risk AI wording also goes to the second AI → spoken reply / alert / callback
        ↓
  Saved to memory (localStorage, including unfinished call state) + decision log (records AI vs fallback)
```

**Memory tables** (browser localStorage, versioned: each change keeps the previous version):
- `protected_item`: medicines, allergies, avoid list, allowed foods, BP machine status, photo references (medical proof, prescription, tablet photos), combinations, comfort plan, contacts. Written by the family, read-only for Saathi.
- `episode`: append-only events. Distress events are never deleted.
- `belief`: what Saathi has learned about her routine, her names for medicines, and health memory details (with source and date).
- `decision`: the decision tree behind each action.
- `dose`, `stock`, `task`, `reminder`, `approval`, `alert`, `summary`, `photo`, `consult`, `image`, `state`: the day-to-day records. Changes to health details heard from the elder or suggested by AI photo reading stay pending in `approval` until family approves, and family edits in **Edit details** require an inline confirmation (old value → new value) before saving.
- `transcript`: only conversations with Saathi, deleted after 30 days. Other speech is not stored.

**Rules worth knowing**
- Saathi uses only family-approved values: tablet photos appear on the elder screen at dose time, "what foods can I eat?" repeats only the family-approved `allowed` list, and BP readings can be logged without interpretation only when `hasBpMachine` is approved.
- A dose counts as taken only after Amma confirms the repeat-back. Unclear or low-confidence replies never count.
- A dose that is "unsure" or "taken" is never prompted again. If the box check is inconclusive, it stays unsure.
- At most two callbacks per dose; a third "later" logs it as missed and tells the family. Unanswered calls ring twice, 10 minutes apart.
- A dose more than 3 hours overdue that never rang is logged as missed, so morning and night doses are never stacked into one call.
- Logging a routine time moves **today's** reminder. Consolidation moves it for **every day** once 3 of the last 5 days agree (1 day during the first week). Both respect the flex window.
- If she reports something unwell and then doesn't answer the check-in, Saathi escalates to Emergency.
- Guardrails never block an emergency or a message to the family.
- In-app reminders run only while the app is open in the browser. The optional phone call at medicine time is placed by the server and only asks her to open Sehat Saathi.

---

## Tech stack

| Part | Tool |
|---|---|
| Frontend | React (Vite). Type is Baloo 2 (SIL Open Font License), bundled so Devanagari and Latin look the same on every machine |
| Backend | Node.js + Express (serves the app and `/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`, plus the safety-checker, photo, family-copy and phone-call routes) |
| Speech-to-text and text-to-speech | Sarvam AI (`saaras:v4` / `bulbul:v3`, optional) with free fallbacks: Web Speech API (`hi-IN`, `en-IN`) and optional local Whisper |
| Tests | Vitest |
| AI chat (optional) | OpenAI / Azure OpenAI / Anthropic API, via the backend |
| Storage | Browser localStorage. Optional Postgres (`DATABASE_URL`) for the encrypted family copy, original photos and the medicine-time call list |
| Phone calls (optional) | Plivo. Twilio as a fallback for a short emergency alert |
| Deployment | Docker Compose, port 3000. Render blueprint (`render.yaml`) |

### Dependencies and fallbacks

- **Sarvam AI (optional):** provides Indian-language TTS (`hi-IN`, `en-IN`) and STT when `SARVAM_API_KEY` is configured. Speech audio and spoken text are sent to Sarvam AI's servers. On any error or timeout (6s, or 3s for urgent speech), TTS automatically falls back to browser `speechSynthesis` (preferring Microsoft Edge natural voices Swara, Neerja, and Sapna, then other female and Google voices).
- **Web Speech API & local Whisper:** free fallbacks when `SARVAM_API_KEY` is not set. Chrome's Web Speech API sends microphone audio to Google's speech service; for offline on-device STT where audio stays on your machine, start the optional `whisper` Docker profile.
- **LLM:** optional. The core flows run on rules, so the app keeps working if the LLM is unavailable or too expensive, and the provider can be swapped.
- **WhatsApp:** uses share links, so there are no API costs.
- **Phone calls (optional):** real outbound calls through Plivo when it is set up (see [Phone calls](#phone-calls)). Without it, calls are shown and spoken on screen only.

---

## Project structure

```
sehat-saathi/
├── docker-compose.yml
├── Dockerfile
├── .env.example
├── server/              # Express server, .env loader, native tool-calling LLM relay, phone calls (Plivo)
└── client/src/
    ├── voice/           # speech recognition, speech synthesis, listening loop
    ├── logic/           # agent loop, intents, distress, dose call, escalation, guardrails, scheduler, learning
    ├── store/           # versioned localStorage tables and sample data
    ├── agent/           # main voice screen (Tap to start, Family dashboard button)
    ├── home/            # landing page (Register a parent / Try the demo)
    ├── register/        # four-step registration, fast-track registration and the check-back conversation
    ├── elder/  family/  demo/
    └── __tests__/
```

---

## Limits

- Phone calls to the family are real only when a calling service is set up (see [Phone calls](#phone-calls)); otherwise they are shown and spoken on screen. Dose calls to her always ring inside the app. WhatsApp is never sent automatically: it opens a prefilled share link that someone has to send.
- Distress and safety checks are pattern-based. They are not clinically validated.
- Sehat Saathi is not a medical device.
- In-app reminders run only while the app is open in the browser.
- Data lives in the browser's localStorage, and there is no account or login. With `DATABASE_URL` set, the family can keep an encrypted copy on the server and open it on another device with the family code. The medicine-time call list (phone numbers and times) is kept there without encryption.
- Kannada has not been reviewed by a native speaker.

## Future plans

- **Kannada support**, after a native speaker has reviewed every scripted line.

---

## Safety note

Sehat Saathi is a prototype. It does not give medical advice, change doses or replace a doctor.

**108 and 112: the one rule.** Saathi never dials 108 or 112 itself: the server refuses those numbers. In an emergency found by code, it phones the family, the guardian and, only if the family turned that on, the helpline number set on the server. With no calling service set up, or if the call fails, it raises an alert with her details on the family dashboard and tells her so. Its fixed emergency lines do not ask her to dial. 112 and 108 are tap-to-call buttons on the family's screen only. Tele-MANAS (14416) is offered for thoughts of self-harm. One fixed line outside an emergency still names 108: after an extra dose she is told to call 108 if she feels unwell.

WhatsApp messages are sent only when someone presses the button.
