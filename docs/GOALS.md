# Sehat Saathi: goals for the finale

Written 13 December 2026, the day of the Scaler × Wispr finale ("India Runs on Voice").
This file says what we are trying to build and in what order. [CHECKLIST.md](../CHECKLIST.md) says what is done.

## The goal

Build something good, not something that only demos well: an elderly person in India can keep to
their medicines by talking, in their own language, and their family is told the moment Saathi is
not sure. Every improvement below is judged against that sentence.

## What "good" means here

1. **It works by voice, first time, on a phone.** A judge taps once, speaks Hindi, Hinglish or English, and is understood.
2. **It is never unsafe.** No dose advice, no "take it now" when unsure, no false comfort. When in doubt, the family decides.
3. **It does real things.** A real phone rings: in an emergency, at medicine time, and for fast-track registration.
4. **It is honest.** Saathi never says it did something it did not do. The README claims only what the code does.
5. **A stranger can follow it.** Anyone on the team can run the demo, in English or Hindi, without help.

## Finale facts we are building to

- Round 3 continues Round 2: same prototype, 5 hours to build at the venue.
- A hosted product or a local prototype are both accepted. We use the live link, with the laptop as backup.
- The final deliverables are announced in the opening keynote. **Re-read this file after the keynote and reorder it.**
- We do not yet know the judging criteria. Until we do, we assume: working voice, real-world usefulness, safety, and polish.

## Order of work

### 1. The demo must not break (do first)
- [ ] **One real phone call that speaks.** Calls have been cutting with nothing spoken. The daily medicine-time call is the simplest call we have (it only speaks), so test it first with "Call me now" and read the Render log.
- [ ] Emergency call and fast-track call retested on a team phone after that.
- [ ] Slow start: the app must keep trying to reach the server instead of giving up after one try.
- [ ] No false emergencies from ordinary sentences ("meri sugar gir gayi", "mera phone gir gaya", "can you help me with my medicine").
- [ ] A double dose said in everyday words ("fir se le li", "dobaara kha li") always alerts the family.
- [ ] A deploy during the day must not leave phones on a broken cached page.

### 2. Easy to present
- [x] Language switch on the main screen: हिंदी or English.
- [x] Phone call at medicine time set up in the app: number, times, and "Call me now".
- [ ] A demo script of about three minutes that every team member has run once on the live link.
- [ ] "Reload sample data" pressed on the demo phone after each deploy.
- [ ] A visible sign on the screen that voice, AI and calls are ready.

### 3. Honest and consistent
- [ ] Saathi says "I am phoning Rahul" only when the call was placed; otherwise "I am trying to reach Rahul".
- [ ] One rule for 108/112 wording, stated once in the README.
- [ ] README, CHECKLIST and docs/BRIEF-AUDIT.md agree with each other and with the code (test count, calls, Kannada).

### 4. Safe on a public link
- [ ] Decide on `DEMO_PASSCODE` for the finale: without it, anyone with the link can use up our daily AI and call limits.
- [ ] Rotate the keys that were shared in chats (Azure, Render database, Twilio, Plivo) after the event.

### 5. After the finale
- [ ] Reminders that work when the app is closed (today only the phone call does).
- [ ] Kannada reviewed by a native speaker.
- [ ] A login for families, so limits are per family and not shared by everyone.

## How we work today

- `master` is what Render builds. Deploys are manual: push, then **Manual Deploy → Deploy latest commit**.
- Run `npm run gate` before every push. Nothing goes live with a failing test.
- Small commits, one change each, so a bad one can be rolled back in the Render dashboard.
- When a choice is between a new feature and making an existing one reliable, reliability wins.
