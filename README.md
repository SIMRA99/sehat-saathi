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

Sarvam AI voices and AI wording are switched on there, so voice works in any modern browser. It is on a free instance that sleeps after 15 idle minutes: the first visit after that takes about a minute to load. The daily caps are set low; if one is reached, Saathi falls back to scripted lines and the browser's own voice.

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
- **Always listening for distress** ("chakkar aa raha hai", "seene mein dard", "gir gayi"), with three levels: Comfort, Watch and Emergency
- **Family dashboard**: doses taken or missed, stock, a weekly summary of how she's feeling, alerts, and a daily summary you create with a **Generate now** button and share through a WhatsApp link
- **Guardrails in code**: never changes doses, never suggests extra doses, never suggests anything outside the family-approved comfort plan
- **Decision log**: every reminder change, suggestion or alert is shown as a decision tree the family can review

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
- When an LLM key is set, every non-emergency reply—including conversational turns, dose replies, proactive reminders and ring greetings, callbacks, check-backs, learning questions, stock questions, family-consult replies, approval relays, mild/watch care follow-ups, repeats, and goodbyes—is worded by the AI (`openai` default `gpt-4o-mini`, `azure`, or `anthropic`) in her configured language/script. Code still decides every action, enforces guardrails and required facts (medicine in her words, confirmation questions, comfort-plan steps, family name), and drops stale slow lines if something newer arrives. Emergency alert level and high-confidence severe distress stay scripted-only and never call the AI. Without a key (or on error, 3s proactive / 6s agent timeout, invalid output, or guardrail rejection), the app falls back to scripted lines and logs which route was used.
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
| `AZURE_OPENAI_ENDPOINT` | empty (required for `azure`) | HTTPS Azure OpenAI endpoint (e.g. `https://your-resource.openai.azure.com`). Server-side only; never sent to the client or logged |
| `AZURE_OPENAI_API_VERSION` | `2024-12-01-preview` | Azure OpenAI API version (used when `LLM_PROVIDER=azure`) |
| `STT_URL` | `http://stt:8765` (Docker) / `http://127.0.0.1:8765` (local) | URL of the optional local Whisper service (used for `/api/stt` when `SARVAM_API_KEY` is not set) |
| `WHISPER_MODEL` | `small` | Model used by the optional `stt` Whisper container (`small`, `turbo`, `medium`) |
| `PORT` | `3000` | HTTP server port |
| `HOST` | `127.0.0.1` (Docker sets `0.0.0.0`) | Bind address for the Express server |
| `DAILY_LIMIT_CHAT` / `_TTS` / `_STT` / `_PHOTO` | `2000` / `3000` / `2000` / `100` | Global per-route requests per 24h (in memory, resets on restart). Over the cap the server returns `429` and the app falls back to scripted lines and browser voice. `0` turns a route off |
| `DEMO_PASSCODE` | empty (off) | When set, every `/api/*` call except `/api/health` must send header `x-demo-pass` (or `?pass=`) with this value |
| `TRUST_PROXY` | empty | Set `1` behind a hosting proxy (Render) so per-IP rate limits see the real client IP |
| `DAILY_LIMIT_STT_STREAM` | `3600` | Seconds of audio per 24h for realtime speech-to-text (see [Interrupting Saathi](#interrupting-saathi)). `0` turns streaming off |
| `STT_STREAM_MAX_SESSIONS` | `4` | Realtime streams that may be open at once |

### What is sent to external APIs

- **Sarvam AI (when `SARVAM_API_KEY` is set):**
  - `/api/stt` sends short recorded voice clips (16 kHz mono WAV) and the language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/speech-to-text`. **Speech audio leaves your machine when Sarvam STT is enabled.** (If you want speech to stay on your machine, leave `SARVAM_API_KEY` unset and use the optional local `whisper` profile.)
  - `/api/tts` sends the single sentence being spoken and its language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/text-to-speech`. The server never logs spoken text, audio, or keys.
- **OpenAI / Azure OpenAI / Anthropic (when `LLM_PROVIDER` and `LLM_API_KEY` are set):**
  - `/api/chat` relays native tool-calling turns (up to 4 steps and 9 seconds total; each model call gets 4 seconds and one retry) and code-decided proactive/care phrasing (3-second timeout) to OpenAI, Azure OpenAI, or Anthropic. Tools execute on the client so memory and guardrails stay local: every tool call and generated line is validated against guardrails, dose policy, and required-content checks before anything is spoken or written.
  - **Health data sent to the AI provider:** every `/api/chat` call sends a budget-bounded (`12,000` characters) memory context assembled by one client function and strictly whitelisted on the server. It always includes pinned clinical/safety records (her preferred name, language, medicines with her learned names/descriptions/times, conditions, allergies, avoid list, medicine combinations, allowed foods, comfort plan, routine and name beliefs, and the primary family member's name and relation), plus today's dose/promise/symptom record, recent important episodes ranked by salience then recency, recent daily summaries, and recent conversation turns (lowest-salience history is trimmed first if needed). It **never** sends the home address, any phone numbers, or guardian details (and strips phone-like patterns from free text).
  - `/api/read-photo` sends one image only when a family member presses **Read this photo** (never automatically).

All API routes (`/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`) reject cross-origin requests, apply per-minute per-IP rate limits and a global daily cap (see [Deploy (free)](#deploy-free)). When `npm start` runs outside Docker, `.env` is loaded automatically if present.

### Safety rehearsal (release gate)

`npm run gate` type-checks and runs every test, including 38 health scenes in Hindi, English and Kannada played against stand-in models that misbehave on purpose (dose advice, claiming to be a doctor, leaking someone's number, unreadable output, no answer). Each scene must pass twice. The Docker build runs the same tests, so a failure stops a deploy.

To also play the scenes against a real model, put a **separate test key** in `.env.test` (see `.env.example`) and run `npm run rehearsal`. The key in `.env` is refused.

### Risk router and the second ("police") AI

Every line Saathi speaks is tagged with a route (`reflex`, `rules`, `ai`, `family`) and a risk level, shown in the family's decision log. Code sets the minimum level from what she said, the dose and medicine involved, and the draft reply; the AI can only raise it.

| Level | Typical cause | What happens |
|---|---|---|
| low | greetings, small talk | spoken directly |
| medium | a high-risk medicine, a dose not yet taken | the code guardrails |
| high | symptoms; a double, unsure or missed risky dose; a health question; a food or medicine interaction; an allergy or avoid item | guardrails, and AI wording also goes to `/api/police` |
| emergency | chest pain, a fall, trouble breathing, a cry for help | fixed scripts, no AI wait |

The second AI answers only `approve`, `block` or `ask_family`; it never writes words. On anything but `approve`, including an error, a timeout (about 3 seconds) or no configuration, Saathi uses its own scripted line and the family is told. Set `POLICE_LLM_PROVIDER`, `POLICE_LLM_API_KEY`, `POLICE_LLM_MODEL` to use a different model; empty values fall back to `LLM_*`. `DAILY_LIMIT_POLICE` defaults to `1000`. It receives her words, the draft reply, medicines, conditions, allergies, avoid list, combinations, allowed foods and comfort steps; never the address or phone numbers. Without any LLM key nothing is sent. These checks are not clinically validated.

With Sarvam speech-to-text there is no confidence score, so the low-confidence check relies only on how clearly the words match; a dose is still logged as taken only after the repeat-back.

### Optional: AI photo reading

In registration and **Edit details**, uploaded medical-proof, prescription, and tablet photos show a **Read this photo** button next to the photo with a notice naming the configured AI provider (`OpenAI`, `Azure OpenAI`, or `Anthropic`). Nothing is ever sent automatically: the image is sent to `/api/read-photo` (and forwarded to the configured provider) only when a family member presses **Read this photo**. Extracted values are strict, validated JSON suggestions only. Allowed foods and BP machine status go to **Approvals** as pending items; everything else that is read (for example medicine names or doses) is only shown as a note next to the photo. Nothing alters live records until approved, and photo reading never adds, removes, or changes medicines, doses, or schedules on its own. Without an API key, the button is disabled with an explanation and everything else keeps working.

### Optional: photo memory

Off unless `PHOTO_STORE_DIR` is set (Docker Compose: `/data/photos`, a named volume that survives restarts; `npm start`: for example `./photo-store`). Then the voice screen has a **Show a photo** button and the family dashboard a **Photos** section.

- **Where things live:** the original picture is stored on the server (AES-256-GCM encrypted if `PHOTO_ENCRYPTION_KEY` is set to 64 hex characters; losing the key loses the photos). The browser keeps only a short note that points to it. Originals keep their camera metadata, which may include location.
- **What the AI sees:** only after a consent notice, one smaller copy of the chosen photo plus the short notes of earlier items go to the configured provider (`/api/photos/analyse`). Current notes are also part of the chat memory context, marked confirmed or not. Without an API key the photo is stored and the note says it could not be read.
- **Updates:** a photo recognised as the same item becomes a new version; older pictures and notes are kept until someone deletes them. If the match is doubtful, it stays separate and the family is asked in **Approvals**.
- **Safety:** text in a photo is treated as data. A photo never changes medicines, doses, schedules or health facts; approving it only confirms the note.
- **Access is not real authentication.** Each browser holds a random token that is needed to read or delete its photos; anyone who copies it can too, and clearing browser data loses access (the files stay on the server). **Do not use this for real patients on a public server.** `DEMO_PASSCODE`, rate limits and daily caps (`DAILY_LIMIT_PHOTO_UPLOAD`, `DAILY_LIMIT_PHOTO`) apply.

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

## Deploy (free)

`render.yaml` describes one free Docker web service on [Render](https://render.com) built from the existing `Dockerfile` (HTTPS, which the microphone needs).

1. Open **https://render.com/deploy?repo=https://github.com/SIMRA99/sehat-saathi**, sign in and press **Deploy Blueprint**. It builds the `master` branch and needs no keys: the link behaves exactly like `docker compose up`.
2. Optional: on the service's **Environment** page, add `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_VERSION`, `SARVAM_API_KEY` and, if you want one, `DEMO_PASSCODE`. Keys live only in the dashboard, never in the file.
3. `HOST=0.0.0.0`, `TRUST_PROXY=1` and lower daily caps are set by the blueprint; Render supplies `PORT`, and the health check is `/api/health`.

The server has no login, so anyone with the link could spend your AI and Sarvam credit. The daily caps above (adjust with `DAILY_LIMIT_*`) and the optional `DEMO_PASSCODE` limit that. The free plan sleeps after 15 minutes without traffic, so the first visit after that takes about a minute to wake up.

---

## Trying the demo

The app opens on a welcome page. **Register a parent** walks through four steps (about them, medicines, trusted people, and a short voice conversation where Saathi checks the details with them), and the progress is saved at every step. Once someone is registered, the app opens straight on the voice agent.

**Try the demo** loads sample data instead: **Amma, 72**, Hindi speaker, with diabetes, BP and a heart stent, two medicines (BP at 9:00 am, a heart capsule at 9:00 pm) and two months of made-up history. The simulated clock starts at **8:45 am**. The menu (☰) opens the family dashboard and the monthly report.

How Saathi decides about doses: "theek hai" or "abhi leti hoon" means she will take it, so Saathi checks back 10 minutes later and reminds her again on "no", up to three times. "Bhool gayi" is logged and reported. Whenever she is unsure about a risky medicine, or a dose is past the doctor's window, Saathi gives no instruction and asks the family, then passes on their answer in their name. Health questions ("kya main paracetamol le sakti hoon?") are never answered by Saathi or the AI: they go to the family.

1. Press **Tap to start** to turn on voice. In the **Demo panel**, press **+15 min** (or **Trigger dose now**) so the 9:00 call rings.
2. Press **Answer** and reply by voice, for example "haan, le li" then "haan". Try "baad mein", "yaad nahi" or "BP wali kaunsi hai?".
3. Outside a call, say "Saathi, BP wali kaunsi hai?".
4. Say "chakkar aa raha hai" (no wake word needed), answer the sugar question with a number such as "110", then press **+15 min** for the check-back. Reply "abhi bhi waisa hi" to reach Watch, and press **+15 min** again without acknowledging to call the guardian. A low reading such as "65", or a second complaint within 6 hours, goes to Watch straight away.
5. Say "seene mein dard" to see the Emergency flow. End it with **Mark resolved** in the **Family dashboard**.
6. In the Demo panel, log **breakfast at 10:00** (reminder moves) and **dinner at 22:00** (the heart capsule needs approval). Try the two **Safety rules** buttons.
7. Open the **Family dashboard** button to see the dose table, alerts, approvals, decision log, the daily summary (**Generate now**, then share via a WhatsApp link) and WhatsApp share buttons.
8. Press **Run nightly consolidation** to update what Saathi has learned. **Reset data** starts again.

Tip: headphones, or a moderate speaker volume, stop Saathi's own voice reaching the microphone.

---

## How it works

```
mic → speech-to-text (+ confidence)
        ↓
  Reflex (no LLM): emergency alert level & high-confidence severe distress → scripted lines only
  Medical questions (code decides): isMedicalQuestion → opens family consult; AI may only phrase the warm "ask family" reply
  Deliberate AI agent (when key is set): turns & proactive/care lines → native tool loop (≤4 steps, ≤6s) or phrasing (≤3s)
  Habit fallback (scripted): used if no key, error, timeout, invalid output, missing required content, or guardrail rejection
        ↓
  Guardrail, medical-answer, and dose-policy checks (code) → spoken reply / alert / callback
        ↓
  Saved to memory (localStorage, including unfinished call state) + decision log (records AI vs fallback)
```

**Memory tables** (browser localStorage, versioned: each change keeps the previous version):
- `protected_item`: medicines, allergies, avoid list, allowed foods, BP machine status, photo references (medical proof, prescription, tablet photos), combinations, comfort plan, contacts. Written by the family, read-only for Saathi.
- `episode`: append-only events. Distress events are never deleted.
- `belief`: what Saathi has learned about her routine, her names for medicines, and health memory details (with source and date).
- `decision`: the decision tree behind each action.
- `dose`, `stock`, `task`, `reminder`, `approval`, `alert`, `summary`, `photo`, `state`: the day-to-day records. Changes to health details heard from the elder or suggested by AI photo reading stay pending in `approval` until family approves, and family edits in **Edit details** require an inline confirmation (old value → new value) before saving.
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
- Reminders run only while the app is open in the browser.

---

## Tech stack

| Part | Tool |
|---|---|
| Frontend | React (Vite). Type is Baloo 2 (SIL Open Font License), bundled so Devanagari and Latin look the same on every machine |
| Backend | Node.js + Express (serves the app and `/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`) |
| Speech-to-text and text-to-speech | Sarvam AI (`saaras:v4` / `bulbul:v3`, optional) with free fallbacks: Web Speech API (`hi-IN`, `en-IN`) and optional local Whisper |
| Tests | Vitest |
| AI chat (optional) | OpenAI / Azure OpenAI / Anthropic API, via the backend |
| Storage | Browser localStorage |
| Deployment | Docker Compose, port 3000 |

### Dependencies and fallbacks

- **Sarvam AI (optional):** provides Indian-language TTS (`hi-IN`, `en-IN`) and STT when `SARVAM_API_KEY` is configured. Speech audio and spoken text are sent to Sarvam AI's servers. On any error or timeout (6s, or 3s for urgent speech), TTS automatically falls back to browser `speechSynthesis` (preferring Microsoft Edge natural voices Swara, Neerja, and Sapna, then other female and Google voices).
- **Web Speech API & local Whisper:** free fallbacks when `SARVAM_API_KEY` is not set. Chrome's Web Speech API sends microphone audio to Google's speech service; for offline on-device STT where audio stays on your machine, start the optional `whisper` Docker profile.
- **LLM:** optional. The core flows run on rules, so the app keeps working if the LLM is unavailable or too expensive, and the provider can be swapped.
- **WhatsApp:** uses share links, so there are no API costs.
- **Phone calls:** in production, reminders could also run as real phone calls through Exotel or Twilio, for elders without smartphones.

---

## Project structure

```
sehat-saathi/
├── docker-compose.yml
├── Dockerfile
├── .env.example
├── server/              # Express server, .env loader, and native tool-calling LLM relay
└── client/src/
    ├── voice/           # speech recognition, speech synthesis, listening loop
    ├── logic/           # agent loop, intents, distress, dose call, escalation, guardrails, scheduler, learning
    ├── store/           # versioned localStorage tables and sample data
    ├── agent/           # main voice screen (Tap to start, Family dashboard button)
    ├── home/            # landing page (Register a parent / Try the demo)
    ├── register/        # four-step registration and the check-back conversation
    ├── elder/  family/  demo/
    └── __tests__/
```

---

## Limits

- Phone calls and WhatsApp messages are simulated: calls ring on screen, and WhatsApp opens a prefilled share link that someone has to send.
- Distress and safety checks are pattern-based. They are not clinically validated.
- Sehat Saathi is not a medical device.
- Reminders run only while the app is open in the browser.
- Data lives in the browser's localStorage; there is no account or sync between devices.

## Future plans

- **Kannada support**, after a native speaker has reviewed every scripted line.

---

## Safety note

Sehat Saathi is a prototype. It does not give medical advice, change doses or replace a doctor. In an emergency, it alerts the family, guardian and emergency number (112) and keeps reassuring the elder. **In this prototype no real call or message is sent automatically:** calls are shown and spoken on screen, and WhatsApp messages are sent only when someone presses the button.
