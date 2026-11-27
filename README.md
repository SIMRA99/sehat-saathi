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
> **Saathi:** "Toh le li, sahi?" → logs the dose as taken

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
git clone https://github.com/<your-username>/sehat-saathi.git
cd sehat-saathi
docker compose up --build
```

Open **http://localhost:3000** in Chrome and allow microphone access.

- **No API keys are needed** to start the app or use the main voice flow.
- The optional AI chat feature needs an LLM key. Without one, the app shows "AI key not set" and uses scripted replies instead.
- If the microphone isn't available, use the text box on the Elder screen to type replies.

### Optional: enable the AI chat route

```bash
cp .env.example .env
# edit .env and add your key
docker compose up --build
```

---

## Trying the demo

The app opens with sample data: **Amma, 72**, Hindi speaker, with diabetes, BP and a heart stent, and three medicines.

1. Open the **Elder** tab and use the **Demo panel** to trigger the 9:00 dose.
2. Press **Answer** and reply by voice, for example "haan, le li", "baad mein" or "sugar wali kaunsi hai?".
3. Say "chakkar aa raha hai" to see the Comfort flow, or "seene mein dard" to see the Emergency flow.
4. Open the **Family** tab to see the dose table, alerts, decision log and the WhatsApp summary.
5. Use **Reset data** to start again.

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

**Memory tables** (browser localStorage):
- `protected_item`: medicines, allergies, avoid list, comfort plan, contacts. Written by the family, read-only for Saathi.
- `episode`: append-only events. Distress events are never deleted.
- `belief`: what Saathi has learned about her routine and her names for medicines, with confidence.
- `decision`: the decision tree behind each action.

---

## Tech stack

| Part | Tool |
|---|---|
| Frontend | React (Vite) |
| Backend | Node.js + Express (serves the app and the optional LLM route) |
| Speech-to-text and text-to-speech | Web Speech API (`hi-IN`, `en-IN`) in Chrome |
| AI chat (optional) | LLM API, via the backend |
| Storage | Browser localStorage |
| Deployment | Docker Compose, port 3000 |

### Dependencies and fallbacks

- **Web Speech API:** free, but works only in Chrome and needs internet. In production we would switch to Indian-language speech services such as Sarvam AI or Azure Speech.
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
├── server/          # Express server and optional LLM route
└── client/          # React app: Elder and Family tabs, voice loop, dashboard
```

---

## Safety note

Sehat Saathi is a prototype. It does not give medical advice, change doses or replace a doctor. In an emergency, it alerts the family and the emergency number (112) and stays on the line with the elder.
