# Sehat Saathi

**A voice-first medication companion for elderly Indians, in Hindi and Hinglish.**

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

**Requirements:** Docker, and **Google Chrome** (needed for speech recognition).

```bash
git clone https://github.com/SIMRA99/sehat-saathi.git
cd sehat-saathi
docker compose up --build
```

Open **http://localhost:3000** in Chrome, press **Turn on voice** on the Elder screen and allow microphone access.

- **No API keys are needed** to start the app or use the main voice flow.
- The optional AI chat feature needs an LLM key. Without one, the app shows "AI key not set" and uses scripted replies instead.
- If the microphone isn't available, or you are not using Chrome, open **Type instead** on the Elder screen. Typed text goes through the same logic as speech.

### Optional: enable the AI chat route

```bash
cp .env.example .env
# edit .env: set LLM_PROVIDER, LLM_API_KEY and (optionally) LLM_MODEL
docker compose up --build
```

| Variable | Values |
|---|---|
| `LLM_PROVIDER` | `openai`, `anthropic` or `none` (default) |
| `LLM_API_KEY` | your key. Never commit it |
| `LLM_MODEL` | required for Anthropic. Optional for OpenAI (default `gpt-4o-mini`) |

The AI route is used only when the rules don't understand something. It receives the elder's form of address, the medicine names and descriptions, routine times, the last few lines of conversation and the new sentence, never the address, contacts or conditions. Every reply is checked by the guardrails before it is spoken or acted on, and the app waits at most 8 seconds.

### Run without Docker

Needs Node.js 20 or newer.

```bash
npm ci
npm test
npm run build && npm start      # http://localhost:3000
```

---

## Trying the demo

The app opens with sample data: **Amma, 72**, Hindi speaker, with diabetes, BP and a heart stent, three medicines and six days of made-up history. The simulated clock starts at **8:45 am**.

1. On the **Elder** tab, press **Turn on voice**. In the **Demo panel**, press **+15 min** (or **Trigger dose now**) so the 9:00 call rings.
2. Press **Answer** and reply by voice, for example "haan, le li" then "haan". Both 9:00 medicines are asked one after the other. Try "baad mein", "yaad nahi" or "sugar wali kaunsi hai?".
3. Outside a call, say "Saathi, sugar wali kaunsi hai?".
4. Say "chakkar aa raha hai" (no wake word needed), answer the sugar question with a number such as "65", then press **+15 min** for the check-back. Reply "abhi bhi waisa hi" to reach Watch, and press **+15 min** again without acknowledging to call the guardian.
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
  Reflex (no LLM): distress phrases → Comfort / Watch / Emergency
  Habit (no LLM): dose replies → intent matching → log + scripted reply
  Deliberate (LLM, optional): open chat and unusual replies → structured action
        ↓
  Guardrail check (code) → spoken reply / alert / callback
        ↓
  Saved to memory (localStorage) + decision log
```

**Memory tables** (browser localStorage, versioned: each change keeps the previous version):
- `protected_item`: medicines, allergies, avoid list, combinations, comfort plan, contacts. Written by the family, read-only for Saathi.
- `episode`: append-only events. Distress events are never deleted.
- `belief`: what Saathi has learned about her routine and her names for medicines, with confidence.
- `decision`: the decision tree behind each action.
- `dose`, `stock`, `task`, `reminder`, `approval`, `alert`, `summary`, `photo`, `state`: the day-to-day records.
- `transcript`: only conversations with Saathi, deleted after 30 days. Other speech is not stored.

**Rules worth knowing**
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
| Backend | Node.js + Express (serves the app and the optional LLM route) |
| Speech-to-text and text-to-speech | Web Speech API (`hi-IN`, `en-IN`) in Chrome |
| Tests | Vitest |
| AI chat (optional) | LLM API, via the backend |
| Storage | Browser localStorage |
| Deployment | Docker Compose, port 3000 |

### Dependencies and fallbacks

- **Web Speech API:** free, but works only in Chrome and needs internet. Chrome sends microphone audio to its online speech service while listening, including in home listening mode, even though Saathi discards what isn't meant for it. In production we would switch to Indian-language speech services such as Sarvam AI or Azure Speech.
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
├── .env.example
├── server/              # Express server and optional LLM route
└── client/src/
    ├── voice/           # speech recognition, speech synthesis, listening loop
    ├── logic/           # intents, distress, dose call, escalation, guardrails, scheduler, learning
    ├── store/           # versioned localStorage tables and sample data
    ├── elder/  family/  demo/
    └── __tests__/
```

---

## Safety note

Sehat Saathi is a prototype. It does not give medical advice, change doses or replace a doctor. In an emergency, it alerts the family, guardian and emergency number (112) and keeps reassuring the elder. **In this prototype no real call or message is sent automatically:** calls are shown and spoken on screen, and WhatsApp messages are sent only when someone presses the button.
