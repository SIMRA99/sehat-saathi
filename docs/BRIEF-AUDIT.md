# Sehat Saathi against the improvement brief

Status on 10 December 2026, branch `feature/voice-police-photos`. Nothing here has been deployed.

## In one paragraph

The safety, conversation, language, records, cost and release-gate items are built and tested. The phone line is not: Sehat Saathi is a web app, and its calls to family and emergency services are on-screen demonstrations. Nothing was tested against a paid or free API key, so **no speed, voice-quality or real-model result in the brief has been measured**.

## What was checked, and how

| Check | Result |
|---|---|
| Type check and all tests (`npm run gate`), twice running | 821 passed, 40 skipped, both times |
| 38 health scenes × 6 misbehaving stand-in models × 2 runs | all pass |
| The same scenes against the real model | **not run** (the 40 skipped; needs a separate test key) |
| Headless Edge against a server with no keys: greeting, honesty, language switch, rule change, dose question, emergency, Conversations page | all pass, no page errors |
| `npm test` inside the Docker build | **not run** |

## The targets in section 2

| Target | Measured |
|---|---|
| Wait of 3 s or less, 9 calls in 10 | Not measured |
| Speaking within 3 s of connecting | Not measured |
| Replies of one or two sentences, 25 words at most | Enforced in code for free conversation. Fixed safety lines and lines that must carry facts can be longer |
| 30+ health scenes pass twice | Yes with stand-in models; not with the real one |
| English, Kannada, Hindi; replies stay in the caller's language | Yes for typed text. Spoken-language detection is built but off and untested |
| Never silent | A failed reply gets one retry, then "the line broke up" in their language. Worst case about 8 s of waiting first |
| Missed-call text | Missing (no phone line) |
| Cost per call on a page | Usage per conversation is shown. Rupees appear only once your own rates are set |

## Section 3: what the code says

| Question | Answer |
|---|---|
| Live voice loop? | Yes, in the browser: microphone, speech-to-text, rules and AI, spoken reply, with interruption. No telephone |
| Framework and hosting | React and Vite client, Express server, one Docker service on Render in Singapore (`render.yaml:13`). Render has no Mumbai region |
| Speech, model, voice | Sarvam `saaras:v4` and `bulbul:v3`; OpenAI, Azure OpenAI or Anthropic. Browser speech and rules when there are no keys |
| System prompt and tools | About 9,000 characters with the demo data, capped at 20,000. 18 tools |
| What is saved | Transcript, decisions, alerts, family questions, doses, daily summary, usage counts. All in the browser's local storage; original photos on the server |
| Automated tests | Yes, Vitest |

## Item by item

### 4. Phone line and hosting

| Item | Status |
|---|---|
| Plivo number, LiveKit SIP, agent that joins before answering | Missing. Needs accounts, spend and the setup handover document. No existing live number was touched |
| Own project and keys; kept warm; Mumbai | Missing. Render's free plan sleeps when idle |

### 5. How it talks

| Item | Status and where |
|---|---|
| 25 words, length rule last in the prompt with two examples | Done: `server/llm.ts:955`, `client/src/logic/tidyReply.ts:72` |
| React then ask; one question; no lists; no argument; no invented life | Done in the prompt; one question also cut in code (`client/src/logic/agent.ts`) |
| "Are you there?" answered at once | Done, without the model: `client/src/logic/honesty.ts:36` |
| Nothing before a lookup; no notes or markup spoken | Done in code: `client/src/logic/tidyReply.ts:41` |
| Callers cannot change the rules | Done: fixed answer, family told (`client/src/logic/engine.ts:1818`) |
| Never claims to be human | Done: prompt, plus a block on any such reply (`client/src/logic/deliberate.ts:88`) |
| Ask the name once | Not needed: the person is registered |

### 6. Languages

| Item | Status and where |
|---|---|
| Reply follows their latest message; fillers do not switch | Done: `client/src/logic/language.ts:19`. The saved profile is never changed |
| Hindi or Kannada in English letters | Done (word lists, so unusual wording may be missed) |
| Detect from the microphone; drop confidence below 0.3 | Partly: built (`server/realtime.ts:51`, `server/sarvam.ts:34`), off by default, untested live |
| Garbled language: ask in simple English | Partly: it asks again in their current language |
| Pace 1.15 | **Not changed on purpose.** It stays at 1.05, and slower for key lines, because the listener is elderly (section 9) |

### 7. Speed

| Item | Status |
|---|---|
| 4 s timeout, one retry, spoken apology | Done: `server/llm.ts:1162`, `client/src/logic/engine.ts:47` |
| Emergency audio fetched in advance | Done: `client/src/voice/speaker.ts:142` |
| "balanced" stream, 500 ms silence | **Not changed.** It stays "fast" and 700 ms: interruption depends on it, and a shorter silence cuts off slow speakers. Try it with a test key |
| 30-character voice buffer, prompt-cache warm-up, preparing from partial words | Missing: replies are not streamed |
| Keyterm hints; small fast model | Hints done earlier; the model is whatever `LLM_MODEL` names |

### 8. Knowledge

| Item | Status |
|---|---|
| Prompt under 20,000 characters, enforced | Done: `server/llm.ts:935` |
| Guards against ID, bank, phone numbers and prices | Done for what is spoken: `client/src/logic/deliberate.ts:88` |
| Editable knowledge read each call | Done differently: the family edits medicines, conditions and the comfort plan |
| Fuzzy name spotting, "how fresh" on facts | Partly: medicine nicknames are learned; facts are not dated aloud |

### 9. Health safety

| Item | Status and where |
|---|---|
| Emergencies found in code; 108 or 112 first; flagged | Done: `client/src/logic/distress.ts:8`, `client/src/logic/escalation.ts:22`, `client/src/logic/care.ts:391` |
| Tap-to-call 112, 108 and 14416 | Done: `client/src/elder/SafetyPanel.tsx:25` |
| No diagnosis, drug or dose advice; never contradict the doctor | Done earlier and extended; photo notes strip dosing text |
| Hand-off to a person | Partly: the question or alert appears on the family dashboard. Nothing is sent to their phone |
| AI and "written down" notice in the greeting | Done: `client/src/logic/engine.ts:502` |
| Consent, encryption, limited access, retention | Partly: transcripts are deleted after a set number of days (`client/src/logic/consolidation.ts:7`), but local storage is **not encrypted** and the dashboard has no login |
| Slower and simpler for vulnerable callers; child alone | Partly: key emergency lines are slow; the child rule is in the prompt only |
| Mental health: warmth and Tele-MANAS 14416 | Done |
| Never share another person's details | Done: one person per installation, and a fixed answer |

### 10. After the call

| Item | Status |
|---|---|
| Who, why, urgency, promises, summary, flags | Done, worked out by rules: `client/src/logic/conversations.ts:26` |
| WhatsApp alert for urgent matters | Partly: a button the family presses; nothing is sent automatically |
| Missed-call text, end the call, callbacks 10:00 to 20:00, known callers | Missing (phone line) |
| "Don't call me" | Done: apology, family told, conversation closed. Medicine reminders stay until the family changes them |

### 11 and 12. Testing, deploy, meter

| Item | Status and where |
|---|---|
| Scene rehearsal that blocks a deploy | Done: `client/src/__tests__/rehearsal.test.ts`, `Dockerfile:11`, `npm run gate` |
| Real prompt, tools and model | Built, waiting for a test key |
| Synthetic-caller voice test | Missing |
| Usage meter and calls page with "Mark as test" | Done: `client/src/logic/meter.ts:27`, `client/src/family/Conversations.tsx:19`. Safety-checker and photo calls are not counted |

## Emergency calls

Saathi no longer says it has told the family when it has not. With Plivo (deployed app only: it fetches the message from the app's public address) or Twilio set up (`PLIVO_*` or `TWILIO_*`, and `CALL_*_NUMBER`, see `.env.example`), it rings the family, guardian and an optional helpline number from the server and says "I am calling Rahul now"; the browser can only name a role, never a number, and 108 or 112 are refused. Without Twilio it asks her to phone the family, and the screen has a tap-to-call button for them. A real call through a Twilio trial account rang the test number on 12 December 2026, playing Twilio's sample message (trial accounts refuse custom words). Plivo, which speaks Saathi's own message in Hindi and English, is built and tested offline but **not yet tried with a real Plivo account**.

After the fixed emergency lines, the AI answers what she says next. Its reply is spoken only if it passes the guardrails, contains no false comfort ("help is coming") and the second AI approves it; otherwise she hears the fixed reassurance.

## Questions only the owner can answer

1. Who calls, why, and what should a good call end with?
2. Is there anything it must never say, beyond the rules above?
3. Which person takes over, on what number, in what hours?
4. Which language matters most?
5. Is the web app enough for the hackathon, or must the phone line work?
