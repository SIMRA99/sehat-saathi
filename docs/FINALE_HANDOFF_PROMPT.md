You are taking over Sehat Saathi during the Scaler × Wispr finale ("India Runs on Voice"), Sunday 13 December 2026, at the venue. The build window is 5 hours. I may be away from the keyboard: work autonomously, verify everything yourself, and keep replies short (what you did, what you verified, what you need from me).

## What we are building

Sehat Saathi is a voice-first medicine companion for elderly Indians. She talks to it in Hindi, Hinglish or English; it reminds her of her medicines, confirms each dose by repeating it back, never gives medical advice, and tells her family the moment it is not sure. Real phone calls go out through Plivo: to the family in an emergency, for fast-track registration, and now at medicine time.

Read these first: `docs/GOALS.md` (what "good" means and the order of work), `CHECKLIST.md` (done and not done), `README.md`.

## How it is judged

Round 3 continues Round 2. The final deliverables are announced in the opening keynote; **ask me what was announced before you plan**. Round 2 was scored on:

1. **The idea**: how many people it affects, how pressing it is, how we reach them.
2. **Truly voice-first**: the main task is done by speaking.
3. **The working build and the code we wrote.**
4. **Consistency**: the deck, code, video and app must describe the same product. Judges check claims against the code.

A focused flow that works end to end beats a bigger one that exists only in the deck.

## Where we stand against each criterion (reviewed 13 December, morning)

| Criterion | State | Biggest gap |
|---|---|---|
| Idea | Strong and specific: medicines, elders, family in the loop | Nothing to build; keep the deck numbers honest |
| Voice-first | The main flow is by voice, with interruption and a wake word | **Reply quality and speed** (see below). Phone-only use does not exist yet |
| Working build | Live on Render, 1,177 tests pass, installable on Android | **Real phone calls have never been heard to speak end to end**; most AI replies were being thrown away on the live site |
| Consistency | README and CHECKLIST are detailed | README, CHECKLIST and docs/BRIEF-AUDIT.md disagree (test count, whether calls are real, Kannada); Saathi sometimes says it did something it did not |

## What I measured on the live site this morning

- Typed six everyday sentences into the live app. **Replies took 2.0 to 4.7 seconds.**
- The Agent brain page showed **0 AI replies spoken, 3 blocked, 14 "AI failed, rules answered"**. The reason shown was "AI reply held nothing that could be spoken". So judges were hearing scripted fallback lines ("I didn't quite catch that. Are you asking about your medicine?") for ordinary questions such as "what medicines do I take in the morning".
- One cause found and fixed: in English mode the AI was not told to answer only in English, so it answered in Hindi and the reply was discarded as the wrong script. **Other causes are likely and not yet found.** The reply is emptied in `finalizeReply` in `client/src/logic/agent.ts` (three ways: `stripJunk` returns nothing, `wrongScript`, or a required-content check fails). Find which one fires, for Hindi as well as English.
- "I do not remember if I took my morning tablet" failed with "Dose not found" (the AI passed a dose id that does not exist; see `client/src/logic/agent.ts` lines 377 and 568), then fell back to "I will pass this on to Rahul" **without** telling her not to take another one. The fallback now says it; the AI's wrong dose id is not fixed.

After the English fix and `LLM_REASONING_EFFORT=low` were deployed, three typed sentences on the live site gave:

| She said | Result | Time |
|---|---|---|
| "how are you today, my grandson visited me" | AI reply spoken, in English, warm and on topic | 4.6 s |
| "Saathi, what medicines do I take in the morning" | "I am letting Rahul know." The checklist says the AI answers this from the family's data; it did not | not read |
| "I do not remember if I took my morning tablet" | AI failed ("Dose not found"), weak scripted line (fixed after this test, not retested) | 3.9 s |

So the AI works again in English, but **4 to 5 seconds a reply is too slow for a voice demo**, and two of three everyday medicine sentences still do not get a good answer. Hindi was not retested.

Two things that will mislead you when testing in a browser:
- Text typed in the box was ignored unless a conversation was open or it began with "Saathi". Fixed today (`hearTyped`), deployed, not retested.
- Changing only the `#/…` part of the address does not reload the page. Add a query string to force a fresh load.

## Done today (all on `master`, all deployed unless marked)

- Phone call at medicine time: `server/dailyCalls.ts`. The family types an Indian mobile number and up to six times on the family dashboard ("Phone call at medicine time" card), and can press **Call me now**. Schedules are kept in Postgres. One daily cap covers these calls (`DAILY_LIMIT_DAILY_CALLS`, default 20).
- Language switch on the main screen: हिंदी or English. English stays English whatever is spoken.
- Fewer false emergencies ("mera phone gir gaya", "meri sugar gir gayi", "can you help me with my medicine").
- More double-dose phrasings alert the family ("fir se le li", "dobaara kha li", "dono goli kha li").
- The app retries the server for three minutes on a slow start instead of giving up after one try.
- A missing built file returns 404 and is not cached as the page.
- `LLM_REASONING_EFFORT` setting for faster replies from reasoning models; set to `low` on Render.
- On a phone the header no longer pushes the menu button off screen.

## Work to do, in this order

### 1. AI replies must actually be spoken (highest value)
Reproduce on the live site in both languages, find every reason a reply is emptied, and fix them. Target: of ten ordinary sentences, at least eight are answered by the AI's own words. Measure before and after on the Agent brain page and report the numbers.

### 2. Speed
Target: a reply starts within 2 seconds, nine times in ten. Ideas, cheapest first:
- Confirm `LLM_REASONING_EFFORT=low` did not break calls to Azure, then try `minimal` or `none` if the model accepts it.
- Simple dose answers ("haan le li", "baad mein") should not wait for the AI at all; rules answered these in 0.1 seconds before "the AI decides first" was added.
- Start speaking the first sentence while the rest is being prepared.
- The second "police" AI has a 3-second budget; make sure it runs only on high-risk replies.

### 3. One real phone call that speaks
The checklist says calls were cutting with nothing spoken. The medicine-time call only speaks (no listening), so it is the simplest test. A scheduled one went out at 09:25 today: the Render log shows "Daily call for 09:25: placed" and "Daily call answered: 09:25" (twice), so Plivo rang my phone and fetched the words. **Ask me whether I heard Saathi speak.** If I did, the fault in the other calls is in the listening step (`GetInput`), not in placing the call. Then retest the emergency call and the fast-track call. The same log has "Registration call answered (unknown or expired)" and "LLM call failed: TimeoutError" from the last hour; look at both.

My number is set on Render as `DAILY_CALL_NUMBER`, with `DAILY_CALL_TIMES` of 08:00, 09:25, 14:00 and 20:00 (09:25 was the test). A number set there cannot be changed in the app; remove both variables on Render if I want to manage my own number from the app instead. I am willing to spend about ₹500 today on calls and AI.

### 4. Phone-only use (new, wanted)
Saathi must also work for someone with no app, only a phone. Build the medicine-time call into a conversation, reusing the pattern in `server/callTalk.ts` and `server/fastTrack.ts` (Plivo `GetInput` with speech):
- Saathi rings, says which medicine it is time for, and asks if she has taken it.
- "Yes": repeat it back, record the dose, tell her it is noted.
- "Later": ask when, and ring again then.
- "I don't remember" or any health question: never advise; tell the family.
- Distress words: start the emergency flow.
The hard part is that medicines live in the browser, encrypted. Simplest honest version for today: the family dashboard sends the medicine names and times for the phone schedule to the server when they save the phone call settings, and says so on the screen.

### 5. Mobile, because we will demo on our own phones
The app is installed on my phone as an app. Check every screen at 360 and 390 pixels wide: main screen, emergency card, family dashboard and its tabs, registration, fast-track. Nothing may scroll sideways, every button at least 44 pixels tall, text readable without zooming. After each deploy, confirm the installed app picks up the new build (the service worker in `client/public/sw.js` has a fixed version name).

### 6. Everything on screen in English when English is chosen
I cannot read Hindi. With English chosen, no screen may show Devanagari except the language switch itself. Known leak: the opening greeting came out as "Namaste Amma, मैं Saathi बोल रही हूँ" in English mode. Also add the language choice to the family dashboard and the welcome page, not only the main screen.

### 7. Honest and consistent
- Saathi says "I am phoning Rahul" only after the call was placed; otherwise "I am trying to reach Rahul". Never "I have sent your details" unless something was sent.
- One rule for 108/112 wording, the same in the app and the README.
- Make README, CHECKLIST and docs/BRIEF-AUDIT.md agree with the code. Update the deck only if a claim is now false.

### 8. Safe on a public link
- `/api/call`, `/api/fasttrack` and `/api/daily-calls/test` can be reached by anyone with the link. Requests with no browser headers pass the same-origin check (`server/security.ts`), and the daily caps are shared by everyone, so one script can switch off AI and voice for the judges. Ask me whether to set `DEMO_PASSCODE` for the finale.
- Daily caps are used up even when a call fails; count them only on success.

## How to work here

- `master` is what Render builds. Deploys are manual: push, then in the Render dashboard **Manual Deploy → Deploy latest commit**. Changing an environment variable there with "Save, rebuild, and deploy" also deploys the latest commit.
- Live link: https://sehat-saathi-oxxr.onrender.com. Check `/api/health` after each deploy.
- `npm run gate` (type check and all tests) must pass before every push. Small commits, one change each.
- Teammates push to this repo too: always `git pull --rebase origin master` before pushing.
- GitHub Copilot CLI is installed (`copilot -p "…" -s --no-ask-user --allow-tool write --deny-tool shell`). I prefer Copilot to do the bulk coding and you to plan, review its diff, run the gate and deploy. It cannot run tests, so you must.
- Commits use my personal noreply identity, already set in this repo's git config.

## Rules that are not negotiable (corporate laptop; pass them to every sub-agent)

- No screen capture of my desktop or windows, no clipboard, no keyboard or mouse hooks. Look at pages through the DOM.
- No suspicious PowerShell (`-ExecutionPolicy Bypass`, `-EncodedCommand`, `iex`, hidden windows). No scripts run from temp or AppData folders.
- Ask before installing anything.
- Never print, copy, move or commit keys or tokens. Never read `.env` beyond checking that a variable is set. Keys live only on the Render Environment page.
- No real phone numbers in code, tests, commits or documents.

## Don't overclaim

- Safety checks are pattern-based, not clinically validated. It is not a medical device.
- In-app reminders run only while the app is open; the phone call is what works when it is closed.
- Kannada has not been reviewed by a native speaker.
- Say calls are "real" only for the call types that have been heard to speak on a real phone today.
