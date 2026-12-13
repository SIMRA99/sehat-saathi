# Sehat Saathi: what is done and what is left

Last updated: 13 December 2026.
Live link: https://sehat-saathi-oxxr.onrender.com

---

## Done

### Talking with Amma
- [x] Voice-first screen: tap to start, wake word "Saathi" / "beta", typing as a fallback.
- [x] Hindi, Hinglish and English understood, including English words written in Devanagari ("इमरजेंसी", "बाय") and filler words ("haan ji", "achha", "arre", "na").
- [x] Kannada scripted lines (waiting for a native speaker's review, see below).
- [x] Dose calls at medicine time: repeat-back before a dose counts as taken, check-backs, missed doses reported, no stacked doses.
- [x] Her questions about her own medicines (names, times) are answered by the AI from what the family entered.
- [x] Health questions and dose changes are never answered: they go to the family, whose answer is passed on in their name.
- [x] "Tell Rahul I have a doctor's appointment tomorrow" is passed on to the family as a message.

### AI and safety
- [x] **The AI decides first, except for a plain dose answer.** On a medicine call, a short clear answer ("haan le li", "baad mein", "yaad nahi", a tablet count) is handled by the dose rules at once, with no wait for the AI. Everything else Amma says that is not an emergency goes to the AI, which decides what to do (with its tools) and answers every part of it. When the AI only passes something to the family or notes it down, its reply is spoken from that same answer, without a second round trip. Code checks the decision and enforces the minimums: an extra dose always alerts the family, a health or medicine question always goes to the family (if the AI tries to answer one itself, its words are dropped), and a doubt about a dose is always recorded. Fixed honest lines are kept only for "who/what are you", "are you there", other people, attempts to change Saathi's rules, and "stop calling me".
- [x] **"I don't remember if I took it":** she is always told not to take another one because taking it twice can be dangerous, and that the family is being told. The AI must say this; if it does not, the scripted line is used.
- [x] Complete answers: AI replies are no longer cut to two sentences, and the AI has a bigger token budget (reasoning models were running out before finishing).
- [x] Interruptions: Saathi stops when she talks over it, waits about a second after she stops (a pause mid-sentence is not the end), and answers everything she said together. An answer to her earlier words that arrives while she is talking is held, and dropped if her new words replace it.
- [x] AI agent (Azure OpenAI `gpt-5.4`) with tools, plus scripted replies whenever the AI is off, slow or blocked.
- [x] Safety rules in code on every line (no dose amounts, no medical advice, no false comfort).
- [x] Second safety AI ("police") checks risky wording before it is spoken.
- [x] Risk rating on every reply: Low, Medium, High, Critical.
- [x] **Agent brain page** (Family dashboard → Agent brain): each reply with its risk, whether the AI's words were spoken or blocked (the blocked draft is shown struck through) and each stage it passed through, with timing.
- [x] Safety rehearsal: over 1,000 automated tests, including misbehaving stand-in AI models. All pass.

### Emergency
- [x] Saathi never asks Amma to make a call herself.
- [x] It rings Rahul and the neighbour. If calling is not set up, or the call fails, it sends her details instead and tells her so.
- [x] Option at registration: "Also contact emergency services" (rings the helpline number set up for Saathi). Off by default, **on in the demo**.
- [x] The full details sent are shown on screen: patient, symptoms and her words, conditions, allergies, medicines, today's doses, missed doses in the last 3 days, last dose taken, contacts.
- [x] After the first lines, the AI keeps her company and listens. Every reply is still checked.
- [x] Thoughts of self-harm: gentle offer of Tele-MANAS (14416).

### Learning and memory
- [x] What she says goes straight into **What Saathi has learned**, with her words: routine times ("my prayer time is 7am", "pooja 7 baje") and lasting facts ("goes to the temple on Tuesdays").
- [x] The family can edit or forget each item. A value the family set is kept when she repeats it.
- [x] Nightly consolidation still firms up routines over several days.
- [x] **What Saathi knows** page: her routine, medicine times and her own names for medicines.

### Photos
- [x] One English "Upload photo" button on Amma's screen (on a phone it offers the camera too).
- [x] Photos are read by the AI. The family confirms or rejects what was read.
- [x] Each photo is linked to its medicine as proof, by the name on the label. The family can change the link.
- [x] "Update photo" on a medicine adds a new version. Older versions are kept and can be deleted.

### Family side
- [x] Family dashboard: doses, alerts, approvals, decision log, daily summary, WhatsApp share links.
- [x] Monthly report.
- [x] Registration in four steps, with a short voice check-back conversation.
- [x] **Fast-track registration** (welcome page): type a mobile number, Saathi phones it and asks the must-have questions (who you are, the patient's full name, then what Saathi should call them, age and language, address, each medicine with its look and time, illness and allergies). The AI fills in the form from the answers; the family checks it, ticks all three terms and signs with their full name. Saathi will not start before that.
- [x] Encrypted family copy in the cloud (encrypted on the phone with the family code).

### Server and deployment
- [x] Docker image deployed on Render (free plan, Singapore) from `master`.
- [x] Keep-awake so the free server does not sleep.
- [x] Real phone calls through Twilio or Plivo. The server refuses to dial 108, 112 and other emergency short codes.
- [x] **Saathi talks on the phone (Plivo):** in an emergency it phones the family (option at registration, on by default) and the emergency helpline (if turned on). It tells them what happened with all the details, then answers their questions with the AI, knowing it is talking to the family or the helpline, not to Amma. No medical advice; it hangs up on "bye" or after two silences.
- [x] Plivo account (SouthSide's, Professional plan) with its 080 number as the caller ID; numbers set on Render.
- [x] Postgres connection from `DATABASE_URL` (driver installed). Tables are created on first use.

---

## Left to do

### Before the next demo (Render, by whoever deploys)
- [ ] Deploy `master` on Render.
- [ ] In the web service's **Environment**, set:
  - [ ] `DATABASE_URL`: the database's full **Internal Database URL** (starts with `postgres://`).
  - [ ] `LLM_PROVIDER=azure` and `LLM_MODEL=gpt-5.4` (`gpt-4o-mini` does not exist on our Azure resource).
  - [ ] The Azure endpoint and key.
- [ ] After deploying, check the log says "Database: on", and that `/api/health` shows the AI key as set.
- [ ] Open the live site and press **Reload sample data**, so the demo gets the new settings.
- [ ] Walk through it once on the live site: emergency card, Agent brain page, "my prayer time is 7am", a photo upload.

### Security
- [ ] Change the Azure OpenAI key (it was shared in a chat).
- [ ] Change the Render database password (shared in a chat).
- [ ] Change the Twilio auth token (shared in a chat).
- [ ] Consider setting `DEMO_PASSCODE`: the server has no login, so anyone with the link can use our AI credit.

### Not yet checked
- [ ] The AI-first replies with the real AI (Azure `gpt-5.4`): try "yaad nahi subah ki goli li ya nahi", a health question, "galti se do goli le li", small talk. Short dose answers like "haan le li" no longer wait for the AI.
- [ ] Interruptions on a real phone: talk over Saathi, pause mid-sentence, and check it answers only what you said last.
- [ ] The new screens in a real browser: emergency details card, Agent brain page, learned facts, medicine proof photos.
- [ ] Postgres against the real Render database (the internal address only works inside Render).
- [ ] The emergency wording against the real AI after the latest change.
- [ ] A real phone call end to end.
- [ ] Echo and interruptions on real phones and laptops.

### Phone calls
- [ ] **Calls cut with nothing spoken** (emergency and fast-track). Our request to Plivo matches its docs (the phone rings), so the call drops when it is answered. Removed `speechModel="phone_call"` (Plivo's docs do not say it works with Hindi), and the Render log now shows Plivo's reason when a call ends: look for "Emergency call ended (…)" / "Registration call ended (…)" and "… answered (…)". If the reason mentions XML or the language, switch call listening from `hi-IN` to `en-IN`.
- [ ] Emergency call was silent on the first live test. Fixed by speaking the message before listening starts (commit `60d58cd`); retest after deploying, and check the Render log lines "Emergency call answered: …".
- [ ] One paid test call to a team member's phone: check the Hindi voice, that Hindi/Hinglish questions are understood, and whether speaking over Saathi interrupts it (Plivo's docs do not say).
- [ ] Change the Plivo Auth Token after the demo (it was shown in a chat screenshot).
- [ ] Resume Kavya on the 080 number when the demo is over.
- [ ] One fast-track registration call to a team member's phone: check the questions are heard (addresses and medicine names are the hard part), and that the form fills in afterwards.
- [ ] Fast-track rings any Indian mobile typed on the public page. Limits: 3 tries a minute per visitor, the same number once per 10 minutes, 5 calls a day (`DAILY_LIMIT_REGISTER_CALLS`). Set `FASTTRACK_CALLS=off` on Render to switch it off after the demo.

### Decisions for the team
- [ ] The extra-dose warning still says "if you feel unwell, call 108". It is not an emergency, so it was left as is. Keep it?
- [ ] The neighbour is rung in every emergency. Keep it?
- [ ] The free Render database is deleted 30 days after it was created unless upgraded. Upgrade, or accept losing the data?

### Later
- [ ] Kannada: a native speaker reviews every scripted line (see `docs/KANNADA_REVIEW.md`).
- [ ] Reminders only run while the app is open in the browser.
- [ ] Update the README's **Limits** section: real calls and the cloud copy now exist.
- [ ] Distress detection is pattern-based and not clinically validated.
