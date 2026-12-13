# Demo runbook: Scaler x Wispr finale, 13 Dec 2026

Written from the code at commit `d972a0e`. Where the README, deck or welcome page disagree with this file, the code is right.
Every "CHECK:" is something the code cannot tell you. Verify it yourself before you go on; do not guess.
Button names in **bold** are the exact labels on screen.

## 1. Before you go on

1. Open https://sehat-saathi-oxxr.onrender.com at least 2 minutes early. The free server sleeps; the first load takes about a minute. There is no passcode.
2. Open `/api/health` in another tab. You want `"ok":true`, `"llm":"key_set"`, `"sttEngine":"sarvam"`, `"ttsEngine":"sarvam"`. Note whether `"calls"` is `true` (see the warning under the demo table). CHECK: these values today.
3. On the welcome page press **English** (top of the page, beside a button in Hindi script). English stays chosen when sample data is loaded.
4. Press **Try the demo**. If the app was already used on this laptop: open **Demo panel**, press **Reload sample data**, press OK. Do this no more than 10 minutes before your slot: the demo clock starts at 08:45 and the 09:00 medicine call rings by itself 15 real minutes later.
5. Press **Start** and allow the microphone in the browser prompt. You should hear `Hello Amma. Your next medicine is at 9 o'clock in the morning.`
6. Open **Demo panel** and leave it open (it also shows the **How Saathi decided** button).
7. Family dashboard: use the same tab (**Family dashboard**, then **Back to Saathi**). Do not use a second tab: tabs do not sync, and each tab runs its own copy of Saathi and overwrites the other.
8. Laptop volume up. Phone on loud only if you will show a real phone call. CHECK: show a real call only after someone on the team has heard that call type speak today.
9. Page looks old: press Ctrl+Shift+R. Changing only the `#/...` part of the address does not reload; add `?v=2` before the `#`.
10. Do one full practice run on the live link, then **Reload sample data** again.

## 2. The 2.5-minute demo for Round 1

Speak after Saathi stops talking. Dose answers must be 5 words or fewer to take the fast rules path.

| # | You do or say | Saathi should do or say | Point at | Sec |
|---|---|---|---|---|
| 1 | Say: "Amma is 72 and lives alone. Her son Rahul is in another city. It is medicine time." In **Demo panel** press **1 Dose call**. | Screen shows `Medicine time, Amma.` with **Answer** and **Later**. Rules, no AI. | The ringing screen | 15 |
| 2 | Press **Answer**. | Fixed lines: `Namaste Amma.` `Amma, it is time for your after-breakfast chhoti safed gol goli. Have you taken it?` With the AI on she may say this in her own words: it must name the tablet in the family's words and end with a question, and after 3 seconds the fixed lines are used. | The caption: the tablet is named the way the family described it | 15 |
| 3 | Say: "Yes, I took it." (Hinglish: "Haan, le li.") | Fixed line, rules only: `So you have taken the tablet, right?` Nothing is recorded yet. | Your words on screen, then the repeat-back | 10 |
| 4 | Say: "Yes." (Hinglish: "Haan.") | Fixed line, rules only: `Very good, Amma.` The dose is now recorded as taken. | The caption | 10 |
| 5 | Press **Family dashboard**. Scroll to **Dose table**. | Nothing spoken. | `Doses taken` at the top; the Amlodipine 5 mg row: Status `Taken`, and the last column shows the words you said | 20 |
| 6 | Press **Back to Saathi**. Say in one breath: "Saathi, can I eat a mango?" (Hinglish: "Saathi, kya main aam kha sakti hoon?") | She does not answer the question. In her own words, must include Rahul and no advice; the fixed line is `I will ask Rahul this question. They will let you know.` Wording and speed depend on the AI; the outcome does not. | The caption: no yes, no no | 25 |
| 7 | Press **Family dashboard**. Under **Needs your decision** find `Amma asked: "..."` and press **I will call her**. (Or type a message in the box and press **Send**.) | Speaks at once: `Amma, Rahul will call you shortly.` A typed message is read as `Amma, Rahul said: <your message>`. | The question as she said it, the buttons, then "passed on" | 25 |
| 8 | Press the **Agent brain** tab. Say: "Every reply shows which layer answered, and how fast." | Nothing spoken. | The counts `AI spoken`, `blocked`, `rules or fixed script`; the badge and `answered in ... s` on each reply | 20 |

Total about 140 seconds. Steps 1, 3, 4, 5 and 7 are rules and fixed lines. Steps 2 and 6 use the AI for wording only, with a fixed line behind them.

Why step 6 and 7 are the strongest feature: a health question never gets an answer from the AI; code opens a family decision whether the AI answers, fails or is switched off, and both the elder side and the family side are visible in 50 seconds without a phone call. [client/src/logic/engine.ts `consultQuestion`, `enforceMinimums`, `relayConsults`]

- If "Saathi" is not picked up in step 6: press **Talk**, wait for `Yes Amma, please tell me.`, then ask without the word "Saathi". Or use **Type**. CHECK: that the word "Saathi" is recognised on the demo laptop with English chosen.
- Hinglish by voice with English chosen goes to the speech service as English. CHECK: try "Haan, le li" once; if it is misheard, say the English line, or type the Hinglish (typed Hinglish is always understood by the rules).
- Do not use the scene button **5 Family decision**: it sends the sentence without the wake word, so it is ignored unless Saathi spoke in the last 15 seconds.
- Do not press **3 Emergency** and do not say "chest pain" or "seene mein dard" on the live link unless you mean it. When `/api/health` shows `"calls":true` this places real phone calls to the family, guardian and helpline numbers saved on the server, and only **Mark resolved** on the family page ends the emergency. CHECK: whose numbers those are.
- Do not show fast-track registration (**Fast-track: Saathi calls you**). That call failed today. CHECK: only after the coordinator confirms the fix.
- If AI replies took more than 5 seconds in your practice run: tick **Unplug the AI (as if the AI service were down)** in **Demo panel** before the slot. Every step above still works, on fixed lines. Say that you did it.

## 3. If something fails on stage

| What you see | What is happening in the code | What to say | What to do |
|---|---|---|---|
| `Thinking…` for several seconds, then a plain line, or `Sorry, the line broke up. Could you say that again?` | The AI is slow or down. The AI gets 9 seconds for a reply to her and 3 seconds for a line Saathi starts; then `runScriptedFallback` answers from rules and fixed lines. A health question still goes to the family. [client/src/logic/agent.ts, engine.ts] | "The AI only words the reply. When it is slow, the rules answer, and the safety result is the same." | In **Demo panel** tick **Unplug the AI (as if the AI service were down)** and carry on. |
| Your words do not appear, or `I couldn't hear you, could you say that again?`, or the note `Not for Saathi (no wake word), so it was ignored.` | Speech recognition missed or was unsure. An unclear answer is asked again and never recorded as taken; words without "Saathi" outside a call are dropped. [engine.ts `isDoseLowConfidence`, `ignore`] | "It did not hear me clearly, so it asks again instead of guessing. I will type." | Press **Type**, type the sentence, press **Send**. Typed text needs no wake word. If you see `Microphone blocked`, allow it in the address bar and press **Talk**. |
| The caption appears but there is no sound, or the voice changes | Sarvam audio did not arrive in 6 seconds (3 for emergency lines), so the browser's own voice speaks the rest of that reply. [client/src/voice/speaker.ts] | "The voice service was slow, so the browser voice took over. The words are on screen." | Read the caption aloud. Check the laptop volume and output device. |
| The page takes a minute to load, or `Can't reach the server speech service. Typing still works.` | The free Render server was asleep. The app retries `/api/health` for about 3 minutes; until then the rules run in the browser and AI calls fail straight to fixed lines. [client/src/useSaathi.ts] | "This is a free server that sleeps. The medicine rules run in the browser, so the call still works." | Keep going with **Type**. Voice returns when the server is up. |
| A real phone call does not arrive | Calls go through Plivo. The medicine-time test call accepts Indian mobiles only, once per 2 minutes per number, 20 a day. [server/dailyCalls.ts] | "The phone call is a one-way nudge to open the app. The conversation you saw is in the app." | Do not press again within 2 minutes. Move on. |
| Hindi is spoken or shown | The language setting is Hindi. With English chosen, an AI reply in the wrong script is dropped and the fixed English line is used. [client/src/logic/tidyReply.ts `wrongScript`] | "It follows the language the family chose." | Press **English** at the top of the screen. `Namaste` and the tablet's name stay in Hinglish by design. |

## 4. The 6-minute plan for Round 2

| Time | What | Slide or screen |
|---|---|---|
| 0:00 to 0:40 | Problem and market: 149 million Indians over 60; about a third have diagnosed high blood pressure. Say the first target of about 2 million families is our assumption. | Slides 2 and 8 |
| 0:40 to 1:00 | What it is: a voice companion that rings at medicine time, and a family that makes every medical decision. | Slide 3 |
| 1:00 to 3:15 | Live demo: steps 1 to 7 of the Round 1 table. Say one answer in Hinglish. | Live link |
| 3:15 to 3:45 | What we built on top of the APIs: step 8, the **Agent brain** tab. | Live link |
| 3:45 to 4:30 | Risks, cost and limits, said plainly: not a medical device, not yet used by real elders, cost is an estimate, phone calls only partly proven. | Slides 9 to 11 and 14 |
| 4:30 to 6:00 | Questions | |

CHECK: the deck in the repo (`docs/deck/sehat-saathi-deck.html`) still says the AI is gpt-4o-mini, calls are simulated, "270+ automated tests", "No server database" and (slide 12) phone-call reminders are not built. All five are out of date. Confirm the slides you present are corrected, or say the correction aloud. The test count at commit `d972a0e` is 1,220 passing and 42 skipped (full run, 13 Dec). CHECK: re-run before quoting a number if code has changed since.

## 5. Questions you will be asked

### The mentor

**Which parts did you build yourselves?** The APIs do four things: Sarvam turns speech into text and text into speech, the Azure OpenAI model picks an action and words a reply, and Plivo dials the phone. Everything that decides is our code: the medicine-call steps with the repeat-back, the Hindi, Hinglish and English phrase matching, the distress reflex, the checks on every AI sentence, the second-AI check, the family decision flow and the dashboard. [client/src/logic/doseCall.ts, intents.ts, distress.ts, guardrails.ts, agent.ts, police.ts; server/sarvam.ts, llm.ts, calls.ts] CHECK: agree as a team how you describe the use of AI coding assistants if asked.

**What happens if the voice or the AI fails?** AI down: rules and fixed lines answer, and a plain "yes I took it" never waits for the AI at all. Listening down: the **Type** bar. Speaking down: the browser's own voice, with the words on screen. I can switch the AI off now and show you. [engine.ts `runScriptedFallback`, `isClearDoseAnswer`; client/src/voice/speaker.ts; client/src/demo/DemoPanel.tsx]

**Who is your user?** Two people. An older parent on daily medicines, Hindi-first, who only talks and never reads a screen; and the adult child in another city who sets it up, gets the alerts, makes the decisions and would pay. [client/src/register/Register.tsx; client/src/family/Dashboard.tsx]

### Problem and market

**How big is this?** 149 million Indians are over 60 (India Ageing Report 2023), and about 32% of older adults have diagnosed high blood pressure (LASI Wave 1). Our first target of about 2 million families is our own assumption, not a sourced figure. [docs/deck/sehat-saathi-deck.html, slide 8]

**Who pays, and how much?** The adult child. Rs 299 a month is a price we plan to test; nobody has paid yet. [deck, slides 11 and 12]

**Have real elders used it?** Not yet. The plan is 30 families, starting with our own parents; that has not started. First we would test whether an elder answers the call unaided, whether the repeat-back confuses her, and how often it mishears in a real home. [CHECKLIST.md; deck, slide 12]

### Competitive edge and adoption

**Why not an alarm app or a smart speaker?** An alarm cannot tell whether she took the tablet. Saathi asks, repeats the answer back, records it for the family, and sends any health question to the family instead of answering. [doseCall.ts; engine.ts `consultQuestion`]

**Why would a richer competitor not copy it?** They could; nothing here is hard to copy. What we have is the design (code decides, the AI only words, the family decides medical matters) and the Hinglish phrase lists. A real advantage would come from family trust and usage, which we do not have yet. [client/src/logic/agent.ts, intents.ts]

**What if the elder has no smartphone?** Today the conversation needs the app open in a browser, and in-app reminders run only while it is open. The phone call reaches any phone but is one-way: it says it is medicine time, asks her to open Sehat Saathi and hangs up. It never says "take it". A dose conversation over a plain call is not built. [server/dailyCalls.ts]

**How does a family start?** A three-step form ending in a declaration that the details match the prescription. Registration by phone call exists in code. CHECK: it failed today; say "being fixed" unless the coordinator confirms. [client/src/register/Register.tsx; client/src/family/editors.tsx `DeclarationFields`; server/fastTrack.ts]

### Technical depth

**Does the main task work by voice end to end?** Yes, in the app: ring, answer, spoken reply, repeat-back, record, and the family sees it. On a plain phone call it is a reminder only. [doseCall.ts; client/src/family/DoseTable.tsx]

**Does it work in Hindi or Hinglish?** The family chooses Hindi, English or Kannada. The rules read Hindi in both scripts, so "haan le li" and its Devanagari form are the same answer. Kannada has not been reviewed by a native speaker. [client/src/logic/normalize.ts, intents.ts]

**How do you stop the AI saying something unsafe?** Three layers. Code owns the dose record: the AI cannot mark a dose taken except after the confirm step with a clear yes. Every AI sentence passes written checks (no dose changes, no advice, nothing on her avoid list). Risky wording also needs a second model that can only approve, block or ask the family. These checks are patterns, not clinically validated. [agent.ts `execDoseStatus`; guardrails.ts `vetReply`; police.ts; server/police.ts]

**How fast is it?** Rule replies do not wait for the AI. AI replies took 2.0 to 4.7 seconds on the live link this morning; that is a handful of runs, not a benchmark. After 9 seconds the rules answer. [docs/FINALE_HANDOFF_PROMPT.md; agent.ts `AGENT_TIMEOUT_MS`] CHECK: today's reply times in your practice run.

### Risks and challenges

**Is this a medical device?** No. It is a reminder companion. It gives no medical advice and decides no doses, and the family accepts exactly that in the declaration. [client/src/family/editors.tsx `DeclarationFields`]

**What if it mishears "yes"?** It needs two yeses: the first answer is repeated back and only a second yes records the dose. An unclear answer is asked again, a "yes" spoken while Saathi is still talking is thrown away, and "no" beats "yes". It can still be wrong, so the family sees her exact words in the dose table. If she is unsure it says not to take another one and tells the family. [doseCall.ts; engine.ts `guardHeard`, `isDoseLowConfidence`; intents.ts; dosePolicy.ts `holdDoseLine`]

**What does it cost per elder per month, and did you measure it?** About Rs 170 at list prices: voice about 81, listening about 45, AI about 43. That is an estimate, not a bill, and it was worked out for gpt-4o-mini, not the gpt-5.4 model running live. Always-on listening in a noisy home could cost far more; that is unsolved. The server has daily caps. [deck, slides 9 to 11; server/app.ts; server/security.ts]

**Where is the data, and what about consent?** Records stay in the browser on the family's device; they are not encrypted there and the dashboard has no login. The optional backup is encrypted in the browser, so the server holds only sealed text. Sarvam gets audio clips and the sentences to speak. The AI gets health facts with addresses, phone numbers and guardian details stripped. The emergency numbers Saathi dials are set on the server; the browser sends only a role. An emergency call reads her details aloud to the person called, through Plivo. Transcripts are deleted after 30 days. The family ticks the consent. [client/src/store/db.ts; server/vault.ts; server/llm.ts `sanitizeAgentRequest`; server/calls.ts; server/callTalk.ts; client/src/logic/consolidation.ts `TRANSCRIPT_DAYS`; client/src/register/FastTrack.tsx] CHECK: I found no place where the elder's own consent is recorded; if asked, say it is the family's consent today.

**Can anyone with the link make it place calls?** Yes. The call routes have no login; they are limited by a cooldown and a daily cap. The link has no passcode by our own decision for the demo. That must change before real families use it. [server/calls.ts; server/security.ts; docs/FINALE_HANDOFF_PROMPT.md]

**What do you not know yet?** Whether elders will use it, the real monthly cost, how well it hears in a noisy home, and whether every phone call type speaks reliably. One call type spoke for 54 seconds today; the registration call failed today. [CHECKLIST.md]

## 6. What not to say

- Do not say "safe", "clinically validated" or "medical device". Say: pattern-based checks, and the family decides.
- Do not say reminders reach her when the app is closed. In-app reminders run only while the app is open.
- Do not say Kannada works. It has not been reviewed by a native speaker.
- Do not say phone calls "work" or were "heard". Say: calls go out through Plivo; a progress call for developers spoke for 54 seconds today; the 09:25 medicine call was placed and answered by the server log and nobody has confirmed hearing it; the registration call failed today.
- Do not say it was tested with elders, do not give the cost as measured, and do not say the AI decides anything about a dose.
