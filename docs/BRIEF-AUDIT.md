# Sehat Saathi against the improvement brief

Status on 13 December 2026, checked against the code on `master` at commit `92553c5`. Whether the live link runs this commit was not checked.

## In one paragraph

The safety, conversation, language, records, cost and release-gate items are built and covered by automated tests. Outbound phone calls through Plivo are built (emergency, fast-track registration, medicine time); there is no inbound phone line, and Amma's own conversation with Saathi happens in the browser. The 09:25 medicine-time call on 13 December was placed and answered according to the server log; nobody has yet confirmed hearing Saathi speak on it. The real AI was measured once, on the live link on the morning of 13 December, before that day's fixes (numbers below). **No voice-quality result has been measured, and the 3-second targets in the brief have not been measured.**

## What was checked, and how

| Check | Result |
|---|---|
| Type check (`tsc --noEmit`) and all tests (`vitest run`), the two steps of `npm run gate`, run once on 13 December | type check clean; 1,435 passed, 42 skipped |
| 39 health scenes × 6 misbehaving stand-in models × 2 runs | all pass |
| The same scenes against the real model | **not run** (40 of the skipped tests; needs a separate test key) |
| Live check of real AI replies (`client/src/__tests__/live/liveReplies.test.ts`, the other 2 skipped tests; runs only with `LIVE_AI=1`) | Run on the live link on the morning of 13 December, before that day's fixes: English 9 of 12 sentences answered in the AI's own words, Hindi 6 of 12; 2 of 12 replies started within 2 seconds. **Not run since** |
| `npm test` inside the Docker build | **not run** |

## The targets in section 2

| Target | Measured |
|---|---|
| Wait of 3 s or less, 9 calls in 10 | Not measured at 3 s. The live check counts replies that start within 2 seconds: 2 of 12 on the morning of 13 December, before that day's fixes |
| Speaking within 3 s of connecting | Not measured |
| Replies of one or two sentences, 25 words at most | Not enforced. The prompt now asks for 1 to 3 sentences (about 15 to 45 words) and replies are not trimmed; code only cuts a second question. The rehearsal still checks 25 words or fewer in its calm scenes |
| 30+ health scenes pass twice | Yes with stand-in models (39 scenes); not with the real one |
| English, Kannada, Hindi; replies stay in the caller's language | Yes for typed text. With English chosen on the language switch, replies stay in English whatever is spoken. Spoken-language detection is built but off and untested. Kannada has not been reviewed by a native speaker |
| Never silent | If the AI's reply does not arrive she hears "the line broke up" in her language, or a scripted line. A model call gets 4 s and one retry; a whole turn is given up after 9 s |
| Missed-call text | Missing |
| Cost per call on a page | Usage per conversation is shown. Rupees appear only once your own rates are set |

## Section 3: what the code says

| Question | Answer |
|---|---|
| Live voice loop? | Yes, in the browser: microphone, speech-to-text, rules and AI, spoken reply, with interruption. On the telephone there are only outbound calls: an emergency call answers the listener's questions, a fast-track call asks the registration questions, a medicine-time call is a one-way message |
| Framework and hosting | React and Vite client, Express server, one Docker service and a free Postgres database on Render in Singapore (`render.yaml`) |
| Speech, model, voice | Sarvam `saaras:v4` and `bulbul:v3`; OpenAI, Azure OpenAI or Anthropic, with the model named by `LLM_MODEL` (the live link is set to Azure OpenAI `gpt-5.4`). Browser speech and rules when there are no keys |
| System prompt and tools | Capped at 20,000 characters (`MAX_PROMPT_CHARS` in `server/llm.ts`). 19 tools |
| What is saved | Transcript, decisions, alerts, family questions, doses, daily summary, usage counts, all in the browser's local storage. Original photos on the server (a folder or Postgres). With `DATABASE_URL`: an encrypted family copy, and the medicine-time call list (phone numbers and times, not encrypted) |
| Automated tests | Yes, Vitest |

## Item by item

### 4. Phone line and hosting

| Item | Status |
|---|---|
| Plivo number, LiveKit SIP, agent that joins before answering | Partly. Outbound calls through Plivo are built: emergency (`server/calls.ts`, `server/callTalk.ts`), fast-track registration (`server/fastTrack.ts`) and medicine time (`server/dailyCalls.ts`). No LiveKit and no inbound line: a caller hears one fixed line and the call ends |
| Own project and keys; kept warm; Mumbai | Partly. `KEEP_AWAKE=1` in `render.yaml` makes the server visit its own health check every 10 minutes. The region is Singapore, not Mumbai |

### 5. How it talks

| Item | Status and where |
|---|---|
| 25 words, length rule last in the prompt with two examples | Changed. The length rule is still last in the prompt (`lengthBlock` in `server/llm.ts`), with one Hindi and one English example, but it now asks for 1 to 3 sentences (about 15 to 45 words). The 25-word trim in `client/src/logic/tidyReply.ts` is no longer called by the app |
| React then ask; one question; no lists; no argument; no invented life | Done in the prompt; one question also cut in code (`finalizeReply` in `client/src/logic/agent.ts`) |
| "Are you there?" answered at once | Done, without the model: `directAsk` in `client/src/logic/honesty.ts` |
| Nothing before a lookup; no notes or markup spoken | Done in code: `stripJunk` in `client/src/logic/tidyReply.ts` |
| Callers cannot change the rules | Done: fixed answer, family told (`answerDirect` in `client/src/logic/engine.ts`) |
| Never claims to be human | Done: prompt, plus a block on any such reply (`CLAIMS_PERSON` in `client/src/logic/deliberate.ts`) |
| Ask the name once | Not needed: the person is registered |

### 6. Languages

| Item | Status and where |
|---|---|
| Reply follows their latest message; fillers do not switch | Done: `detectLanguage` in `client/src/logic/language.ts`. With English chosen on the language switch, following is turned off and replies stay in English |
| Hindi or Kannada in English letters | Done (word lists, so unusual wording may be missed) |
| Detect from the microphone; drop confidence below 0.3 | Partly: built (`MIN_LANGUAGE_CONFIDENCE` in `server/sarvam.ts`, `server/realtime.ts`), off by default (a setting in **Edit details**), untested live |
| Garbled language: ask in simple English | Partly: it asks again in their current language |
| Pace 1.15 | **Not changed on purpose.** It stays at 1.05, and slower for key lines, because the listener is elderly (section 9) |

### 7. Speed

| Item | Status |
|---|---|
| 4 s timeout, one retry, spoken apology | Done: `TURN_ATTEMPT_MS` in `server/llm.ts`, `LINE_BROKE` in `client/src/logic/engine.ts` |
| Emergency audio fetched in advance | Done: `prime` in `client/src/voice/speaker.ts` |
| "balanced" stream, 500 ms silence | **Not changed.** It stays "fast" and 700 ms: interruption depends on it, and a shorter silence cuts off slow speakers. Try it with a test key |
| 30-character voice buffer, prompt-cache warm-up, preparing from partial words | Missing: replies are not streamed |
| Keyterm hints; small fast model | Hints done earlier; the model is whatever `LLM_MODEL` names, and `LLM_REASONING_EFFORT` sets how much a reasoning model thinks |

### 8. Knowledge

| Item | Status |
|---|---|
| Prompt under 20,000 characters, enforced | Done for the turn prompt: `MAX_PROMPT_CHARS` and `withinLimit` in `server/llm.ts` |
| Guards against ID, bank, phone numbers and prices | Done for what is spoken: `PRIVATE_NUMBERS` in `client/src/logic/deliberate.ts` (any run of eight or more digits, and rupee amounts) |
| Editable knowledge read each call | Done differently: the family edits medicines, conditions and the comfort plan |
| Fuzzy name spotting, "how fresh" on facts | Partly: medicine nicknames are learned; facts are not dated aloud |

### 9. Health safety

| Item | Status and where |
|---|---|
| Emergencies found in code; 108 or 112 first; flagged | Found in code and flagged: `client/src/logic/distress.ts`, `client/src/logic/escalation.ts`, `client/src/logic/care.ts`. **108 or 112 is no longer said first.** The first line says Saathi is phoning the family (`callingFamily`) or, with no calling service, sending them her details (`sendingDetails`) |
| Tap-to-call 112, 108 and 14416 | Done on the family's screen only (`client/src/elder/SafetyPanel.tsx`): the family's number, 112 and 108, and 14416 for thoughts of self-harm. Her own screen has no dial buttons |
| No diagnosis, drug or dose advice; never contradict the doctor | Done earlier and extended; photo notes strip dosing text |
| Hand-off to a person | Partly: in an emergency the family is phoned if Plivo is set up. Questions and other alerts appear on the family dashboard only; nothing is sent to their phone |
| AI and "written down" notice in the greeting | Missing. The greeting is now her name and the next medicine due today (`greetOnVoiceEnable` and `nextDoseLine` in `client/src/logic/engine.ts`); the notice was removed |
| Consent, encryption, limited access, retention | Partly: transcripts are deleted after 30 days (`TRANSCRIPT_DAYS` in `client/src/logic/consolidation.ts`), but local storage is **not encrypted** and the dashboard has no login. The optional cloud copy is encrypted in the browser with the family code |
| Slower and simpler for vulnerable callers; child alone | Partly: key emergency lines are slow; the child rule is in the prompt only |
| Mental health: warmth and Tele-MANAS 14416 | Done |
| Never share another person's details | Done: one person per installation, and a fixed answer |

### 10. After the call

| Item | Status |
|---|---|
| Who, why, urgency, promises, summary, flags | Done, worked out by rules: `client/src/logic/conversations.ts` |
| WhatsApp alert for urgent matters | Partly: a button the family presses; nothing is sent automatically |
| Missed-call text, end the call, callbacks 10:00 to 20:00, known callers | Missing, except that an emergency call ends itself on "bye", after two silences or after 10 turns |
| "Don't call me" | Done: apology, family told, conversation closed. Medicine reminders stay until the family changes them |

### 11 and 12. Testing, deploy, meter

| Item | Status and where |
|---|---|
| Scene rehearsal that blocks a deploy | Done: `client/src/__tests__/rehearsal.test.ts`, `RUN npm test` in the `Dockerfile`, `npm run gate` |
| Real prompt, tools and model | Built. The rehearsal against the real model waits for a test key; the live check (`LIVE_AI=1`) was run once, see above |
| Synthetic-caller voice test | Missing |
| Usage meter and calls page with "Mark as test" | Done: `client/src/logic/meter.ts`, `client/src/family/Conversations.tsx`. Safety-checker and photo calls are not counted |

## Emergency calls

With Plivo set up (`PLIVO_*`, `CALL_*_NUMBER` and a public https address, see `.env.example`; Plivo fetches the message from the app's public address), the server rings the family, the guardian and, only if the family turned that on, a helpline number, and Saathi says "I am phoning Rahul right now". The browser can only name a role, never a number, and the server refuses 100, 101, 102, 108, 112 and 14416. On the call Saathi speaks the emergency report and then answers the listener's questions with the AI (`server/callTalk.ts`), for up to 10 turns. With only Twilio set up (`TWILIO_*`), a short alert is spoken with no conversation. With no calling service, Saathi says it is sending her details to the family and the alert appears on the family dashboard; if a call fails, it says so and that it has sent her details. The fixed emergency lines do not ask her to phone anyone. The tap-to-call buttons (the family's number, 112, 108) are on the family's screen.

Status of real calls on 13 December 2026: the 09:25 medicine-time call was placed and answered according to the server log; nobody has yet confirmed hearing Saathi speak on it.

After the fixed emergency lines, the AI answers what she says next. Its reply is spoken only if it passes the guardrails, is in the right script, contains no false comfort ("help is coming") and the second AI approves it; otherwise she hears the fixed reassurance.

## Questions only the owner can answer

1. Who calls, why, and what should a good call end with?
2. Is there anything it must never say, beyond the rules above?
3. Which person takes over, on what number, in what hours?
4. Which language matters most?
5. Is the web app enough for the hackathon, or must the phone line work?
