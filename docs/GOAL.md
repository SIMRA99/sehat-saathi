# Sehat Saathi: submission goal and progress

**Deadline:** Sun 30 Nov, 11:59 PM IST. Only one submission is allowed. Aim to submit by **10:30 PM**.
**Repo:** https://github.com/SIMRA99/sehat-saathi (owner: Simra). Working branch: `build`.
**Last updated:** 30 Nov, about 6:00 PM

---

## Goal

Submit a working, honest prototype that judges can start with one command and that feels premium:

1. **Code on GitHub:**
   - The repo is public.
   - `docker compose up` starts the app on port 3000 from a fresh clone of the **default branch**.
   - The app starts with no `.env` and no keys (features that need a key show "key not set").
   - `.env.example` has placeholders.
2. **Demo video:** on YouTube, public or unlisted, 3 minutes or less.
3. **Pitch deck (PDF):** key points written as text. It covers:
   - problem and solution;
   - who it is for and how many people;
   - what it depends on and what happens if those services get costly or stop working;
   - launch plan.
4. **Live link (optional bonus):** free HTTPS hosting, with usage caps so nobody can drain the keys.

**Don't overclaim** (the deck is checked against the code):
- Calls and WhatsApp are simulated.
- Safety checks are pattern-based, not clinically validated.
- It is not a medical device.
- Reminders only run while the app is open.
- Kannada is experimental.

---

## Blockers only you or the team can clear

| # | What | Who | Status |
|---|---|---|---|
| B1 | **Default branch.** Judges clone the default branch, which today has only a README. Either set `build` as the default branch (GitHub: Settings → General → Default branch), or merge `build` into `main`. | Simra (owner), or you if you have admin rights | ☐ Not done |
| B2 | **Make the repo public** (Settings → Danger zone → Change visibility) | Simra | ☐ Not done |
| B3 | **Listen to the voice for 2 minutes** and say whether the Hindi sounds warm and natural. I can't hear audio. | You | ☐ Not done |
| B4 | **Free hosting account** (Render.com): sign up with GitHub, connect the repo, paste keys into Render's dashboard | You | ☐ Not done (optional) |
| B5 | **Record and upload the video** (script below) | You or the team | ☐ Not done |
| B6 | **Submit** the GitHub link, video link, deck PDF and optional live link | You or the team | ☐ Not done |

---

## Plan and progress

Legend: ✅ done · 🔄 in progress · ☐ not started · ⚠️ needs your attention

### 1. Understand and set up
- ✅ Cloned the `build` branch (latest commit `2d76220`) with your personal GitHub account
- ✅ Reviewed the whole codebase (conversation/voice and UI/dashboard reviews)
- ✅ Wrote the upgrade plan: [PREMIUM_UPGRADE_PROMPT.md](PREMIUM_UPGRADE_PROMPT.md)
- ✅ Keys added to `.env` (Azure OpenAI `gpt-4o-mini` and Sarvam). `.env` is git-ignored.
- ✅ Installed packages. Baseline: 267 tests passing.

### 2. Correctness and safety fixes (P0)
- ✅ "haan na" / "le li na" was read as **not taken**, so Saathi told her to take the dose again. Fixed, with tests.
- ✅ Hindi verbs follow the elder's gender ("लेंगी"/"लेंगे")
- ✅ Emergency: she now hears only calm Hindi, not the English dispatcher script with phone numbers
- ✅ No more "medicine is low" nag after every dose when no stock count is recorded
- ✅ Anthropic path fixed for current Claude models (token room and low effort)

### 3. Voice feels fast and human (P1)
- ✅ Clear replies like "haan" are answered instantly by the rules. **Measured: about 0.1s, was up to about 10s.**
- ✅ Sentence audio is fetched in parallel and cached, so there are no gaps between sentences
- ✅ Silence wait raised from 8s to 12s, which suits elders who pause before answering
- ✅ Hindi lines rewritten:
  - the name is no longer said twice;
  - "है ना?" replaces "सही?";
  - "अभी थोड़ा रुकिए" replaces "रुक जाइए";
  - "शायद आस-पास थोड़ा शोर है" replaces the TV line;
  - gentler fallback lines.
- ✅ AI style rules added: an everyday-Hindi "nurse-didi" voice, never scolding, no lists or emojis
- ✅ If she shares sadness and the AI reply is blocked by the safety check, Saathi now says "मैं आपकी बात समझ रही हूँ… मैं राहुल को बता दूँगी" instead of "I'll ask this question"
- ☐ Optional "thinking" chime while the AI answers (skipped for time)

### 4. Looks premium for judges (P2)
- ✅ Landing page:
  - "Try the demo" is the main button;
  - Hindi sample conversation;
  - "How it works" in 3 steps;
  - trust strip;
  - Kannada marked experimental;
  - honest footer.
- ✅ Elder screen is calm: the developer "brain" panel is behind a "How Saathi decided" toggle
- ✅ Family dashboard:
  - "Amma today" summary card;
  - section chips;
  - collapsible sections;
  - toasts after actions;
  - 12-hour times.
- ✅ Decision log in plain English with Reflex / Rules / AI / Family badges and "Safety checks passed ✓"
- ✅ Demo panel has a 5-step **Judge script**: 1 dose call · 2 dizziness · 3 emergency · 4 routine shift · 5 family decision
- ✅ Pronouns follow the elder's gender in the family screens
- ☐ Dark mode (skipped: risk of contrast problems)

### 5. Tested end to end with real keys (localhost, Chrome, typed input)
- ✅ Sarvam Hindi voice works: one sentence in about 1.2s
- ✅ Dose call → "haan na, le li" → "तो आपने गोली ले ली है ना?" → "haan" → "बहुत अच्छा, अम्मा।" (logged as taken)
- ✅ "Kya main aam kha sakti hoon?" goes to the family: "जी अम्मा, मैं राहुल से यह सवाल पूछ लूँगी…" (AI, about 1.5s)
- ✅ "Aaj mausam kaisa hai?" gets a warm AI reply that turns the conversation back to how she feels
- ✅ "Chakkar aa raha hai" starts the care flow: "घबराइए मत, अम्मा… शुगर कितनी आई?"
- ✅ "Seene mein dard": the elder hears only calm Hindi ("मदद आ रही है… मैंने Rahul और Mrs. Sharma को खबर कर दी है"). Call cards show 112 marked as a simulated call.
- ✅ Family dashboard works: "Amma today" card, the mango question waiting for the family, the dose logged with her own words
- ✅ Sadness: "मैं आपकी बात समझ रही हूँ, अम्मा। मैं Rahul को बता दूँगी…"
- ⚠️ Not tested: a real microphone (needs you), and photo reading with a real image

### 6. Repo, README and Docker
- ✅ README fixed:
  - correct button names;
  - clone with `-b build`;
  - honest photo-reading and WhatsApp wording;
  - "Limits" section;
  - free deploy section.
- ✅ Typecheck, build and all **275 tests** pass
- ✅ Committed and pushed to `build` (`f13da1d`, `de16026`, `a5d5b7d`). Commits use your personal GitHub noreply address.
- ✅ With **no keys**: the server starts, reports `key_not_set`, the landing page loads, and the whole demo runs on scripted replies
- ⚠️ `docker compose up --build` on a fresh clone: **waiting for you to start Docker Desktop**
- ⚠️ Default branch and public repo (see B1 and B2)

### 7. Live link (optional bonus)
- ✅ Server protections:
  - daily caps per API;
  - optional passcode (`DEMO_PASSCODE`, shared as `…/?pass=CODE`);
  - real-IP rate limits behind a proxy.
- ✅ `render.yaml` ready (free plan, Docker, HTTPS, keys only in the dashboard)
- ☐ Deploy on Render (needs B4), then smoke test, then put the link in the README
- Note: the free plan sleeps after 15 minutes idle, so the first visit takes about 1 minute. Open it before the judges do.

### 8. Pitch deck (PDF)
- ✅ 10-slide deck drafted: [deck/sehat-saathi-deck.html](deck/sehat-saathi-deck.html). Claims checked against the code; all text fits on every slide.
- ⚠️ Please check: market numbers (~150M aged 60+, ~1 in 5 by 2050, UNFPA India Ageing Report 2023) come from memory and are labelled "approx."
- ✅ PDF: [deck/Sehat-Saathi-Pitch-Deck.pdf](deck/Sehat-Saathi-Pitch-Deck.pdf) (10 pages, real text). Re-export after the live link is added to slide 10.

### 9. Demo video (3 minutes or less)
- ☐ Script (draft): 0:00 the problem in one line → 0:20 Amma's dose call with voice → 1:00 "Kya main aam kha sakti hoon?" goes to the family → 1:30 dizziness care flow → 2:00 family dashboard and decision log → 2:40 safety design and limits
- ☐ Record (you), upload to YouTube as unlisted or public

### 10. Submit
- ☐ Final check: a friend clones the default branch and runs `docker compose up`
- ☐ Submit all links before 11:59 PM (target 10:30 PM)

---

## Your feedback

Write notes here and tell me "check GOAL.md". I'll read this section and act on it.

-
