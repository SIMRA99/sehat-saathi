# Sehat Saathi

**A voice-first medication companion for elderly Indians, in Hindi, Hinglish, English, and experimental Kannada.**

> **Note on Kannada (`kn-IN`):** Kannada voice/text support is **experimental** and has **not yet been reviewed by a native speaker**. Please review the phrases in [docs/KANNADA_REVIEW.md](docs/KANNADA_REVIEW.md) before using Kannada with an elder.

Built by **Team Hack Like Houdini** for the Scaler × Wispr "India Runs on Voice" hackathon.

Team member:
Simra Nazim
Divya Baragi
Nithin G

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
- **Always listening for distress** ("chakkar aa raha hai", "seene mein dard", "gir gayi"), with three levels: Comfort, Watch and Emergency
- **Family dashboard**: doses taken or missed, stock, a weekly summary of how she's feeling, alerts, and a daily WhatsApp summary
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

Open **http://localhost:3000**, press **Turn on voice** on the Elder screen and allow microphone access.

- **No API keys or downloads are needed** to start the app from a fresh clone or use the main voice flow (browser speech recognition and synthesis work out of the box in Chrome, and Edge/other browsers work with Sarvam AI or optional local Whisper).
- When `SARVAM_API_KEY` is set, Saathi uses Sarvam AI for speech-to-text (`/api/stt`) and warm Indian-language text-to-speech (`/api/tts`), automatically falling back to browser speech on error or a ~3s timeout so reminders and emergencies are never silent.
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

### What is sent to external APIs

- **Sarvam AI (when `SARVAM_API_KEY` is set):**
  - `/api/stt` sends short recorded voice clips (16 kHz mono WAV) and the language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/speech-to-text`. **Speech audio leaves your machine when Sarvam STT is enabled.** (If you want speech to stay on your machine, leave `SARVAM_API_KEY` unset and use the optional local `whisper` profile.)
  - `/api/tts` sends the single sentence being spoken and its language code (`hi-IN`, `en-IN`, or `kn-IN`) to `api.sarvam.ai/text-to-speech`. The server never logs spoken text, audio, or keys.
- **OpenAI / Azure OpenAI / Anthropic (when `LLM_PROVIDER` and `LLM_API_KEY` are set):**
  - `/api/chat` relays native tool-calling turns (up to 4 steps and 6 seconds total) and code-decided proactive/care phrasing (3-second timeout) to OpenAI, Azure OpenAI, or Anthropic. Tools execute on the client so memory and guardrails stay local: every tool call and generated line is validated against guardrails, dose policy, and required-content checks before anything is spoken or written.
  - **Health data sent to the AI provider:** every `/api/chat` call sends a budget-bounded (`12,000` characters) memory context assembled by one client function and strictly whitelisted on the server. It always includes pinned clinical/safety records (her preferred name, language, medicines with her learned names/descriptions/times, conditions, allergies, avoid list, medicine combinations, allowed foods, comfort plan, routine and name beliefs, and the primary family member's name and relation), plus today's dose/promise/symptom record, recent important episodes ranked by salience then recency, recent daily summaries, and recent conversation turns (lowest-salience history is trimmed first if needed). It **never** sends the home address, any phone numbers, or guardian details (and strips phone-like patterns from free text).
  - `/api/read-photo` sends one image only when a family member presses **Read this photo** (never automatically).

All API routes (`/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`) reject cross-origin requests and apply per-minute rate limits. When `npm start` runs outside Docker, `.env` is loaded automatically if present.

### Optional: AI photo reading

In registration and **Edit details**, uploaded medical-proof, prescription, and tablet photos show a **Read this photo** button next to the photo with a notice naming the configured AI provider (`OpenAI`, `Azure OpenAI`, or `Anthropic`). Nothing is ever sent automatically: the image is sent to `/api/read-photo` (and forwarded to the configured provider) only when a family member presses **Read this photo**. Extracted values are strict, validated JSON suggestions only — they appear next to the photo and in **Approvals** as pending items, never alter live records until approved, and never add, remove, or change medicines, doses, or schedules by themselves. Without an API key, the button is disabled with an explanation and everything else keeps working.

### Run without Docker

Needs Node.js 20 or newer.

```bash
npm ci
npm test
npm run build && npm start      # http://localhost:3000
```

---

## Trying the demo

The app opens on a welcome page. **Register a parent** walks through four steps (about them, medicines, trusted people, and a short voice conversation where Saathi checks the details with them), and the progress is saved at every step. Once someone is registered, the app opens straight on the voice agent.

**Try the demo** loads sample data instead: **Amma, 72**, Hindi speaker, with diabetes, BP and a heart stent, three medicines and two months of made-up history. The simulated clock starts at **8:45 am**. The menu (☰) opens the family dashboard and the monthly report.

How Saathi decides about doses: "theek hai" or "abhi leti hoon" means she will take it, so Saathi checks back 10 minutes later and reminds her again on "no", up to three times. "Bhool gayi" is logged and reported. Whenever she is unsure about a risky medicine, or a dose is past the doctor's window, Saathi gives no instruction and asks the family, then passes on their answer in their name. Health questions ("kya main paracetamol le sakti hoon?") are never answered by Saathi or the AI: they go to the family.

1. Press the microphone to turn on voice. In the **Demo panel**, press **+15 min** (or **Trigger dose now**) so the 9:00 call rings.
2. Press **Answer** and reply by voice, for example "haan, le li" then "haan". Both 9:00 medicines are asked one after the other. Try "baad mein", "yaad nahi" or "sugar wali kaunsi hai?".
3. Outside a call, say "Saathi, sugar wali kaunsi hai?".
4. Say "chakkar aa raha hai" (no wake word needed), answer the sugar question with a number such as "110", then press **+15 min** for the check-back. Reply "abhi bhi waisa hi" to reach Watch, and press **+15 min** again without acknowledging to call the guardian. A low reading such as "65", or a second complaint within 6 hours, goes to Watch straight away.
5. Say "seene mein dard" to see the Emergency flow. End it with **Mark resolved** on the Family tab.
6. In the Demo panel, log **breakfast at 10:00** (reminder moves) and **dinner at 22:00** (the heart capsule needs approval). Try the two **Safety rules** buttons.
7. Open the **Family** tab to see the dose table, alerts, approvals, decision log and WhatsApp buttons.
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
| Frontend | React (Vite) |
| Backend | Node.js + Express (serves the app and `/api/tts`, `/api/stt`, `/api/chat`, `/api/read-photo`) |
| Speech-to-text and text-to-speech | Sarvam AI (`saaras:v4` / `bulbul:v3`, optional) with free fallbacks: Web Speech API (`hi-IN`, `en-IN`, `kn-IN`) and optional local Whisper |
| Tests | Vitest |
| AI chat (optional) | OpenAI / Azure OpenAI / Anthropic API, via the backend |
| Storage | Browser localStorage |
| Deployment | Docker Compose, port 3000 |

### Dependencies and fallbacks

- **Sarvam AI (optional):** provides Indian-language TTS (`hi-IN`, `en-IN`, `kn-IN`) and STT when `SARVAM_API_KEY` is configured. Speech audio and spoken text are sent to Sarvam AI's servers. On any error or ~3s timeout, TTS automatically falls back to browser `speechSynthesis` (preferring Microsoft Edge natural voices Swara, Neerja, and Sapna, then other female and Google voices).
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
    ├── elder/  family/  demo/
    └── __tests__/
```

---

## Safety note

Sehat Saathi is a prototype. It does not give medical advice, change doses or replace a doctor. In an emergency, it alerts the family, guardian and emergency number (112) and keeps reassuring the elder. **In this prototype no real call or message is sent automatically:** calls are shown and spoken on screen, and WhatsApp messages are sent only when someone presses the button.
