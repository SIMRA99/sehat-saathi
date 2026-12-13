# Sehat Saathi: prompt for the next chat

Paste everything below the line into a new chat opened in this repository.

---

You are taking over Sehat Saathi during the Scaler × Wispr finale "India Runs on Voice" (Sunday 13 December 2026). It is a voice-first medicine companion for elderly Indians (Hindi, Hinglish, English): it reminds, confirms each dose by repeat-back, never gives medical advice, tells the family when unsure, and makes and takes real phone calls through Plivo. Read `docs/FINALE_HANDOFF_PROMPT.md`, `docs/DEMO_RUNBOOK.md` and `.scratch/LIVE_PROGRESS.md` first; the last one is the file I read to see what to do next, so keep it current.

## How I want you to work

- You orchestrate. GitHub Copilot does the coding jobs on its credits so i can save on claude credits; you plan, write the brief, review its diff, run the gate, deploy, and measure. Command: `copilot -p "…" -s --no-ask-user --allow-tool write --deny-tool shell`. It cannot run anything, so every brief names the files it may touch and you run the tests. Run it in the background and do your own checks meanwhile, but do not run the gate while it is still writing files.
- Your own time goes to what Copilot cannot do: testing the conversations end to end, measuring latency, reading the server and Plivo logs, and deciding what to fix next from that evidence.
- `master` is what Render builds. Deploys are manual: Render dashboard → the service's Events page → "Manual Deploy" → "Deploy latest commit". After each deploy fetch `/sw.js` (line 1 is the build id) and `/api/health`. Live link: https://sehat-saathi-oxxr.onrender.com
- `npm run gate` must pass before every push. Small commits. `git pull --rebase origin master` before pushing. Commit attribution: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Keep replies short. Verify before you claim. Work without asking unless something is mine alone to decide.

## Rules that are not negotiable (pass them to every sub-agent)

- No screen capture of my desktop or windows, no clipboard, no keyboard or mouse hooks. Look at pages through the DOM.
- No suspicious PowerShell (`-ExecutionPolicy Bypass`, `-EncodedCommand`, `iex`, hidden windows). No scripts run from temp or AppData folders.
- Ask before installing anything.
- Never print, copy, move or commit keys or tokens. Never read `.env` beyond checking that a variable is set. Keys live only on the Render Environment page.
- No real phone numbers in code, tests, commits or documents. Saathi's own number is the `PLIVO_FROM_NUMBER` row on Render; read it from there when I ask for it and say it only in chat.
- Don't overclaim. Safety checks are pattern-based, not clinically validated; this is not a medical device. Say a call type is "real" only if it was heard on a real phone today.

## Where things stand (13 December, about 1 PM)

Live and checked:
- AI is Anthropic Claude Haiku 5.5 (`LLM_PROVIDER=anthropic`, thinking off, effort low; `server/llm.ts` `anthropicQuick`). Switching back to Azure gpt-5.4 is the one setting `LLM_PROVIDER=azure`.
- App speed, live link, 12 scripted sentences per language: first words after a median 1.55 s (English) and 1.66 s (Hindi); 9 and 7 of 12 within 2 s. Rule-answered dose replies take under 0.1 s. Measure with `LIVE_AI=1 LIVE_URL=https://sehat-saathi-oxxr.onrender.com NO_COLOR=1 npx vitest run src/__tests__/live/liveReplies.test.ts`.
- Incoming call: a normal call to Saathi's number is a conversation (`server/calls.ts` `/voice/incoming`, `server/callTalk.ts`). Heard and answered on a real phone today; the server log showed four heard turns and the family number rung on emergency words. An unheard answer gets "I am listening" and another try; Plivo's running transcript (`interimSpeechResultsCallback`) is used when its final one never arrives.
- Family or guardian phones Saathi: when the caller's number is the saved family or guardian number she answers "has Amma taken her medicines today" from the record the app sends to `/api/family-brief` (`client/src/logic/familyBrief.ts`). Tested by automated tests only; not yet heard on a real phone.
- General questions are answered by Saathi; only medicine questions and ones where a wrong answer could harm her health go to the family ("I will ask Rahul").
- Microphone: only the near voice goes to the live speech-to-text (`client/src/voice/nearVoiceGate.ts`).
- Fast-track registration call: saved people under "Quick add", "skip" moves on, "use default values" opens the demo, an unheard answer moves on. Not yet tried on a real phone after these changes.
- Tests: 1,456 pass, 42 skipped. Deck: `docs/deck/sehat-saathi-deck.html` → `python tools/deck/build_pptx.py` → `docs/deck/Sehat-Saathi-Pitch-Deck.pptx`.

Things changed outside the repo that you must know:
- Plivo: the number used to ring my other agent, Kavya (application type "SIP Trunk", inbound trunk "kavya-phone"). It now uses a Plivo application "sehat-saathi" whose Answer URL is `/voice/incoming`. After the finale put Kavya back: Phone Numbers → Edit → SIP Trunk → kavya-phone → Save. Ask me before doing it.
- Render environment: `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` (I added it; I will revoke it after the finale because it appeared in a screenshot), `LLM_REASONING_EFFORT=none`, `PROGRESS_CALLS_URL`.
- The public repo has a `progress` branch used for progress phone calls.

Shipped just before this was written: a woman/man voice choice in the app's settings (Settings `voice`; Sarvam speakers `ritu` and `shubh`; `server/sarvam.ts` `ttsSpeakerFor`, env overrides `SARVAM_TTS_SPEAKER_FEMALE` / `SARVAM_TTS_SPEAKER_MALE`). The live server returns different audio for the two. Nobody has listened to `shubh` yet, so whether it is the kindest man's voice is unchecked, and the Hindi lines still use the feminine form with either voice. Phone calls do not use this choice yet.

## What I want next, in this order

1. **A kinder voice on phone calls, in both a woman's and a man's voice.** Calls speak with Plivo's `Polly.Raveena` / `Polly.Aditi`, and it does not sound good. The app's Sarvam Bulbul voice does. Make calls speak with Bulbul: the server makes the audio (`callSarvamTts`, bulbul:v3, 8000 Hz, a codec Plivo's `<Play>` accepts such as mp3 or wav), serves it from a short-lived, unguessable URL, and the call XML uses `<Play>` inside `<GetInput>` with `<Speak>` as the fallback when Sarvam fails or is slow. Cache the fixed lines so they cost nothing the second time. The woman/man choice made in the app must reach the calls too. Bulbul v3 speakers are lowercase names (37 of them, default `shubh`; the docs do not say which are women or men, so listen and choose the two kindest). In Hindi Saathi speaks of herself in the feminine ("मैं पूछ लूँगी"); with the man's voice every scripted Hindi line and the AI prompt need the masculine form, so do that or keep the man's voice English-only and say so on the screen.
2. **Latency.** Waiting for her to answer is still too long, in the app and more so on calls. Measure first, then cut the biggest piece. Ideas already scoped: stream Sarvam TTS or play the first sentence while the rest is made; server-side cache of fixed lines; shorter end-of-speech wait; on calls keep AI replies to one sentence and pre-make the audio while the caller is still being transcribed. Report numbers before and after; keep nothing that does not measure faster.
3. **More interactive.** She should be able to interrupt, and Saathi should end most turns with a short question. On calls check in Plivo's Call Insights (Logs → Voice calls → the call → Debug Logs) whether speech during the prompt is heard. Hindi listening on calls is unproven: calls listen with `en-IN`; `INCOMING_CALL_LANG=hi` and `DAILY_CALL_LISTEN_HI` exist to try `hi-IN`.
4. **Demo story.** Build the demo around one household: a mother who takes medicine three times a day. One tablet on an empty stomach after waking; one tablet before lunch every day; one after food at dinner; and a multivitamin every other day in the afternoon. The demo profile, the "use default values" path, the scripted demo scenes, the runbook and the deck should all tell this same story, including the alternate-day multivitamin (check whether the schedule model supports "every other day"; if not, add it with tests). Then walk it end to end: app reminder → she confirms by repeat-back → she asks a general question → she asks a medicine question (goes to Rahul) → Rahul phones Saathi and hears today's record → emergency words ring the family.
5. Keep the deck, README, CHECKLIST and `docs/BRIEF-AUDIT.md` true to the code after each change.

## Known open items

- Seven known bugs are marked `it.fails` in `client/src/__tests__/reviewFindings.test.ts`.
- `/api/family-brief` keeps one record per server (last app open wins) and accepts it from any browser on the site; fine for the demo, not for real use.
- Emergency call to the family: placed today, nobody has confirmed hearing it.
- Kannada has not been reviewed by a native speaker.
- "chest pain" on the live link or on a call places real calls.
