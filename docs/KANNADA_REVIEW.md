# Kannada (`kn-IN`) Phrase Review Sheet

> **Status:** Experimental — not yet reviewed by a native Kannada speaker.
> Please check phrasing, tone (respectful, warm, clear for an elderly speaker), and regional dialect variations.

---

## 1. Spoken by Saathi & Elder Screen Labels

### 1.1 Elder Screen UI (`VoiceAgent.tsx`, `SafetyPanel.tsx`, `Meet.tsx`, `useSaathi.ts`)

| Context | Kannada Phrase | English Meaning / Notes |
|---|---|---|
| Greeting (start voice / idle) | `ನಮಸ್ಕಾರ {name}.` | Hello {name}. |
| Orb: idle | `ವಿಶ್ರಾಂತಿ` | Resting |
| Orb: listening | `ಕೇಳಿಸಿಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…` | Listening… |
| Orb: speaking | `ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ` | Speaking |
| Orb: thinking | `ಯೋಚಿಸುತ್ತಿದ್ದೇನೆ…` | Thinking… |
| Orb: ringing | `ಮಾತ್ರೆಯ ಸಮಯ` | Medicine time |
| Orb: emergency | `ಸಹಾಯ ಬರುತ್ತಿದೆ` | Help is coming |
| Tap to start | `ಪ್ರಾರಂಭಿಸಲು ಒತ್ತಿರಿ` | Tap to start |
| Ringing caption | `ಮಾತ್ರೆಯ ಸಮಯ, {name}.` | Medicine time, {name}. |
| Button: Start / Talk | `ಪ್ರಾರಂಭಿಸಿ` / `ಮಾತನಾಡಿ` | Start / Talk |
| Button: Answer / Later | `ಉತ್ತರಿಸಿ` / `ಆಮೇಲೆ` | Answer / Later |
| Button: Type / Send / End | `ಟೈಪ್ ಮಾಡಿ` / `ಕಳುಹಿಸಿ` / `ಮುಗಿಸಿ` | Type / Send / End |
| Input placeholder | `ಉದಾ: ಹೌದು, ತೆಗೆದುಕೊಂಡೆ` | e.g. yes, I took it |
| Strip photo button | `ಮಾತ್ರೆ ಪಟ್ಟಿಯ ಫೋಟೋ` | Photo of the strip |
| Photo read error | `ಫೋಟೋ ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.` | Could not read that photo. Please try again. |
| Meet buttons (Yes / No) | `ಹೌದು` / `ಇಲ್ಲ` | Yes / No |
| Safety banner (Watch) | `ಎಚ್ಚರಿಕೆ: ಕುಟುಂಬದವರನ್ನು ವಿಚಾರಿಸಲು ಕೇಳಲಾಗಿದೆ.` | Watch: Saathi has asked the family to check in. |
| Safety banner (Emergency) | `ತುರ್ತು ಪರಿಸ್ಥಿತಿ: ಸಹಾಯವನ್ನು ಕರೆಯಲಾಗುತ್ತಿದೆ.` | EMERGENCY: help is being called. |

### 1.2 Registration Confirmation Conversation (`meet.ts`)

| Step / Key | Kannada Phrase | English Meaning |
|---|---|---|
| Intro | `ನಮಸ್ಕಾರ! ನಾನು ಸಾಥಿ. ನೀವು ನನ್ನನ್ನು ಮಗು ಅಥವಾ ಸಾಥಿ ಎಂದು ಕರೆಯಬಹುದು.` | Namaste! I am Saathi. You can call me child/beta or Saathi. |
| Confirm name | `ನಿಮ್ಮ ಹೆಸರು {name} ಹೌದಾ?` | Is your name {name}? |
| Ask name | `ಕ್ಷಮಿಸಿ. ನಿಮ್ಮ ಹೆಸರು ಏನು?` | Sorry. What is your name? |
| Got name | `ಧನ್ಯವಾದಗಳು. ನಾನು ನಿಮ್ಮ ಕುಟುಂಬದವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` | Thank you. I will tell your family. |
| Confirm addressAs | `ನಾನು ನಿಮ್ಮನ್ನು {addressAs} ಎಂದು ಕರೆಯಬಹುದಾ?` | May I call you {addressAs}? |
| Ask addressAs | `ಹಾಗಾದರೆ ನಾನು ನಿಮ್ಮನ್ನು ಏನೆಂದು ಕರೆಯಲಿ?` | What should I call you? |
| Got addressAs | `ಸರಿ, ನಾನು ನಿಮ್ಮನ್ನು {a} ಎಂದು ಕರೆಯುತ್ತೇನೆ.` | All right, I will call you {a}. |
| Medicines summary | `ನೀವು {1: ಒಂದು ಮಾತ್ರೆ / N: N ಮಾತ್ರೆಗಳು} ತೆಗೆದುಕೊಳ್ಳುತ್ತೀರಿ. {schedule} ಸರಿನಾ?` | You take {N} medicine(s). {schedule} Is that right? |
| Storage summary | `ನಿಮ್ಮ ಮಾತ್ರೆಗಳನ್ನು {places} ಇಡಲಾಗಿದೆ. ಸರಿನಾ?` | Your medicines are kept {places}. Is that right? |
| Parts of day | `ಬೆಳಿಗ್ಗೆ` / `ಮಧ್ಯಾಹ್ನ` / `ಸಂಜೆ` / `ರಾತ್ರಿ` | Morning / Afternoon / Evening / Night |
| Spoken time | `{hour} ಗಂಟೆಗೆ` / `{hour} ಗಂಟೆ {m} ನಿಮಿಷಕ್ಕೆ` | At {hour} o'clock / at {hour}:{m} |
| Yes / Noted / Retry | `ಸರಿ, ಒಳ್ಳೆಯದು.` / `ಪರವಾಗಿಲ್ಲ. ನಾನು ನಿಮ್ಮ ಕುಟುಂಬದವರಿಗೆ ಹೇಳಿ ಸರಿಪಡಿಸುತ್ತೇನೆ.` / `ಕೇಳಿಸಲಿಲ್ಲ. ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ?` | Good. / No problem, I will ask family to fix it. / Didn't catch that, say yes or no. |
| Closing | `{addressAs}, ನಾನು ನಿಮ್ಮ ದಿನಚರಿಯನ್ನು ಕಲಿತು, ಸಮಯಕ್ಕೆ ಸರಿಯಾಗಿ ಮಾತ್ರೆ ತೆಗೆದುಕೊಳ್ಳಲು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ. ನಿಮಗೆ ಯಾವಾಗ ಬೇಕಾದರೂ ಸಾಥಿ ಎಂದು ಕರೆಯಿರಿ.` | Closing promise to learn routine and help on time. |

### 1.3 Dose Call Script (`doseCall.ts`)

| Event / State | Kannada Phrase | English Meaning |
|---|---|---|
| Routine anchors | `ತಿಂಡಿ ಆದ ಮೇಲಿನ`, `ಮಧ್ಯಾಹ್ನದ ಊಟ ಆದ ಮೇಲಿನ`, `ರಾತ್ರಿ ಊಟ ಆದ ಮೇಲಿನ`, `ಸ್ನಾನ ಆದ ಮೇಲಿನ`, `ಬೆಳಿಗ್ಗೆ ಎದ್ದ ಮೇಲಿನ`, `ಪೂಜೆ ಆದ ಮೇಲಿನ`, `ಮಲಗುವ ಮುಂಚಿನ` | after breakfast / lunch / dinner / bath / waking / prayer / before sleep |
| Purpose labels | `ಶುಗರ್`, `ಬಿಪಿ`, `ಹೃದಯದ` | Sugar / BP / Heart |
| Greeting | `ನಮಸ್ಕಾರ {elder}.` | Namaste {elder}. |
| Ask dose | `{elder}, {dose} ಸಮಯವಾಗಿದೆ. ತೆಗೆದುಕೊಂಡಿರಾ?` | {elder}, it is time for {dose}. Have you taken it? |
| Follow-up ask | `{elder}, ನೀವು {dose} ತೆಗೆದುಕೊಂಡಿರಾ?` | {elder}, have you taken {dose}? |
| Next medicine in call | `ಈಗ {dose} ಸಮಯ. ತೆಗೆದುಕೊಂಡಿರಾ?` | Now it is time for {dose}. Have you taken it? |
| Confirm repeat-back | `ಹಾಗಾದರೆ ನೀವು ಮಾತ್ರೆ/ಕ್ಯಾಪ್ಸೂಲ್ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ, ಹೌದಾ?` | So you took the tablet/capsule, right? |
| Marked taken | `ತುಂಬಾ ಒಳ್ಳೆಯದು, {elder}.` | Very good, {elder}. |
| Low stock (photo / count) | `ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಪಟ್ಟಿಯ ಫೋಟೋ ಕಳುಹಿಸಿ.` / `ಮಾತ್ರೆ ಕಡಿಮೆ ಇದೆ. ಎಷ್ಟು ಮಾತ್ರೆಗಳು/ಕ್ಯಾಪ್ಸೂಲ್‌ಗಳು ಉಳಿದಿವೆ?` | Stock is low. Send strip photo / How many left? |
| Stock count saved | `ಸರಿ, {n} {unit}. ನಾನು {family} ಅವರಿಗೆ ಹೇಳುತ್ತೇನೆ.` | Okay, {n} {unit}. I will tell {family}. |
| Photo received | `ಫೋಟೋ ಸಿಕ್ಕಿತು. ಧನ್ಯವಾದಗಳು.` | Got the photo. Thank you. |
| Stock out | `ಸರಿ. ನಾನು {family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` | Okay. I will inform {family}. |
| Later callback | `ಸರಿ, {ಅರ್ಧ ಗಂಟೆ / ಒಂದು ಗಂಟೆ / N ನಿಮಿಷ} ನಂತರ ನೆನಪಿಸುತ್ತೇನೆ.` | Okay, I will remind you after {duration}. |
| Max callbacks | `ಎರಡು ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ. ನಾನು {family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` | Reminded twice. I will inform {family}. |
| Remind now (taking / ok / forgot) | `ಸರಿ, ತೆಗೆದುಕೊಳ್ಳಿ.` / `ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.` / `ನಾನು 10 ನಿಮಿಷದ ನಂತರ ಕೇಳುತ್ತೇನೆ.` | Okay, please take it. / No problem, take it now. / I will check back in 10 minutes. |
| Past doctor's window | `ನಿಲ್ಲಿ. ಇದರ ಸಮಯ ಮೀರಿದೆ, ಆದ್ದರಿಂದ ನಾನು {family} ಅವರನ್ನು ಕೇಳಿ ಹೇಳುತ್ತೇನೆ.` | Wait. The time has passed, so I will ask {family} and tell you. |
| Max follow-ups | `ನಾನು {n} ಬಾರಿ ನೆನಪಿಸಿದ್ದೇನೆ. ನಾನು {family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` | Reminded {n} times. I will inform {family}. |
| Not taken prompt | `ಪರವಾಗಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೀರಾ?` | No problem. Will you take it now? |
| Unsure (hold) | `ಪರವಾಗಿಲ್ಲ. ಈಗ ನಿಲ್ಲಿ. ನಾನು {family} ಅವರನ್ನು ಕೇಳಿ ನಿಮಗೆ ಹೇಳುತ್ತೇನೆ.` | No problem. Wait for now. I will ask {family} and tell you. |
| Box check (low-risk) | `ಪರವಾಗಿಲ್ಲ. ನಿಮ್ಮ ಮಾತ್ರೆ ಪೆಟ್ಟಿಗೆ ನೋಡಿ. ಇವತ್ತಿನ {part} {unit} ಇನ್ನೂ ಇದೆಯಾ?` | Check your pill box. Is today's {part} {unit} still there? |
| Box check: still in box | `ಹಾಗಾದರೆ ಇನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ. ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.` | Then not taken yet. Take it now. |
| Describe pill | `{purpose} ಮಾತ್ರೆ/ಕ್ಯಾಪ್ಸೂಲ್ {desc} ಆಗಿದೆ.` | The {purpose} pill/capsule is {desc}. |
| Unclear (1st / 2nd / 3rd) | `ಕೇಳಿಸಲಿಲ್ಲ, ದಯವಿಟ್ಟು ಮತ್ತೆ ಹೇಳಿ?` / `ಟಿವಿ ಸ್ವಲ್ಪ ಕಡಿಮೆ ಮಾಡಿ.` / `ಪರವಾಗಿಲ್ಲ. ನಾನು {family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತೇನೆ.` | Didn't hear, repeat? / Turn TV down a bit. / I will inform {family}. |

### 1.4 Distress, Care & Escalation (`care.ts`, `escalation.ts`, `editors.tsx`)

| Context | Kannada Phrase | English Meaning |
|---|---|---|
| Low-confidence distress check | `{elder}, ನೀವು ಚೆನ್ನಾಗಿದ್ದೀರಾ?` | {elder}, are you okay? |
| Fine acknowledgement | `ಸರಿ, {elder}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.` | Okay, {elder}. I am right here. |
| Comfort intro | `ಭಯಪಡಬೇಡಿ, {elder}.` | Don't worry, {elder}. |
| Suggested comfort steps | `ಕುಳಿತುಕೊಳ್ಳಿ.`, `ಶುಗರ್ ಪರೀಕ್ಷಿಸಿ.`, `ಬೆಚ್ಚಗಿನ ನೀರು ಕುಡಿಯಿರಿ.`, `ನೆಟ್ಟಗೆ ಕುಳಿತುಕೊಳ್ಳಿ.`, `ಕಣ್ಣು ಮುಚ್ಚಿ ನಿಧಾನವಾಗಿ ಉಸಿರಾಡಿ.` | Sit down. / Check sugar. / Sip warm water. / Sit upright. / Close eyes & breathe slowly. |
| Low-sugar step (approved) | `ಒಂದು ಗ್ಲೂಕೋಸ್ ಮಾತ್ರೆ ಅಥವಾ ಸಿಹಿ ತೆಗೆದುಕೊಳ್ಳಿ.` | Take one glucose tablet or something sweet. |
| Ask sugar reading | `ಶುಗರ್ ಎಷ್ಟು ಬಂದಿದೆ?` | What is the sugar reading? |
| Sugar normal / unclear | `ಸರಿ, {elder}. ನಾನು ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಕೇಳುತ್ತೇನೆ.` | Okay, I will check back in a little while. |
| Check-back | `ಈಗ ಹೇಗನಿಸುತ್ತಿದೆ, {elder}?` | How are you feeling now, {elder}? |
| Feels better | `ತುಂಬಾ ಒಳ್ಳೆಯದು, {elder}. ವಿಶ್ರಾಂತಿ ತೆಗೆದುಕೊಳ್ಳಿ.` | Very good, {elder}. Please rest. |
| Watch escalation | `ನಾನು {family} ಅವರಿಗೆ ತಿಳಿಸುತ್ತಿದ್ದೇನೆ.` | I am informing {family}. |
| Emergency reassurance | `ಸಹಾಯ ಬರುತ್ತಿದೆ, {elder}. ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.` | Help is coming, {elder}. I am right here. |

### 1.5 Learning, Consults & General Chat (`learning.ts`, `engine.ts`, `agent.ts`)

| Context | Kannada Phrase | English Meaning |
|---|---|---|
| Routine questions | `ನೀವು ಬೆಳಿಗ್ಗೆ ಎಷ್ಟು ಗಂಟೆಗೆ ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ?` (and lunch/dinner/bath/wake/prayer/sleep) | At what time do you have breakfast / ...? |
| Medicine name question | `{purpose} ಮಾತ್ರೆ/ಕ್ಯಾಪ್ಸೂಲ್‌ಯನ್ನು ನೀವು ಏನೆಂದು ಕರೆಯುತ್ತೀರಿ?` | What do you call the {purpose} pill/capsule? |
| Belief check (routine / name) | `ನೀವು ಬೆಳಿಗ್ಗೆ {time} ತಿಂಡಿ ತಿನ್ನುತ್ತೀರಿ, ಸರಿನಾ?` / `{purpose} ಮಾತ್ರೆಯನ್ನು ನೀವು {name} ಎಂದು ಕರೆಯುತ್ತೀರಿ, ಸರಿನಾ?` | You have breakfast at {time}, right? / You call it {name}, right? |
| Acknowledgement | `ಸರಿ, ಧನ್ಯವಾದಗಳು.` / `ಪರವಾಗಿಲ್ಲ, {elder}.` / `ಸರಿ, {elder}. ನೆನಪಿಟ್ಟುಕೊಳ್ಳುತ್ತೇನೆ.` | Okay, thank you. / No problem. / Okay, I will remember. |
| Prompt after wake word | `ಹೇಳಿ {elder}.` | Yes {elder}, please speak. |
| Fallback (did not understand) | `ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನೀವು ಮಾತ್ರೆಯ ಬಗ್ಗೆ ಕೇಳುತ್ತಿದ್ದೀರಾ?` | I did not understand. Are you asking about a medicine? |
| Medical question -> family | `ಈ ಪ್ರಶ್ನೆಯನ್ನು ನಾನು {family} ಅವರನ್ನು ಕೇಳುತ್ತೇನೆ. ಅವರು ನಿಮಗೆ ಹೇಳುತ್ತಾರೆ.` | I will ask {family} this question. They will tell you. |
| Allowed foods list | `ನಿಮ್ಮ ಕುಟುಂಬದವರು ಈ ಆಹಾರಗಳನ್ನು ಅನುಮತಿಸಿದ್ದಾರೆ: {list}.` | Your family has approved these foods: {list}. |
| Pending health-field approval | `ಸರಿ, {elder}. ನಾನು {family} ಅವರನ್ನು ಕೇಳಿ ಮಾತ್ರ ಬದಲಾಯಿಸುತ್ತೇನೆ.` | Okay, I will ask {family} before updating this. |
| BP reading logged | `{elder}, ನಾನು ನಿಮ್ಮ ಬಿಪಿ ರೀಡಿಂಗ್ ಬರೆದುಕೊಂಡಿದ್ದೇನೆ.` | {elder}, I have noted your BP reading. |
| Relay family: take now | `{elder}, {family} ಅವರು ಹೇಳಿದ್ದಾರೆ: {dose} ಈಗ ತೆಗೆದುಕೊಳ್ಳಿ.` | {family} said: take {dose} now. |
| Relay family: skip | `{elder}, {family} ಅವರು ಹೇಳಿದ್ದಾರೆ: ಈ ಬಾರಿ {dose} ತೆಗೆದುಕೊಳ್ಳಬೇಡಿ. ಮುಂದಿನ ಮಾತ್ರೆ ಅದರ ಸಮಯಕ್ಕೆ.` | {family} said: skip {dose} this time. Next dose at its usual time. |
| Relay family: will call | `{elder}, {family} ಅವರು ನಿಮಗೆ ಈಗ ಫೋನ್ ಮಾಡುತ್ತಾರೆ.` | {family} will call you now. |
| Relay family: custom text | `{elder}, {family} ಅವರು ಹೇಳಿದ್ದಾರೆ: {text}` | {family} said: {text} |
| Record conflict (outside call) | `ನನ್ನ ದಾಖಲೆಯಲ್ಲಿ {dose} {time} ಕ್ಕೆ ತೆಗೆದುಕೊಂಡಿದ್ದೀರಿ.` / `ಈಗ ನಿಲ್ಲಿ.` | My record shows {dose} was taken at {time}. / Wait for now. |

---

## 2. Recognised from Elder Input (Kannada Script & Kanglish)

### 2.1 Wake Words (`listeningLoop.ts`)

| Recognised Forms | Meaning |
|---|---|
| `ಸಾಥಿ`, `ಸಾತಿ`, `sathi`, `ಬೇಟಾ`, `ಮಗು` | Wake words mapped from `saathi` / `beta` |

### 2.2 Dose Intents & Yes/No (`intents.ts`, `meet.ts`)

| Category | Recognised Kannada / Kanglish Phrases | English Meaning |
|---|---|---|
| Taken (past) | `ತೆಗೆದುಕೊಂಡೆ`, `ತೆಗೆದುಕೊಂಡಿದ್ದೇನೆ`, `ತಗೊಂಡೆ`, `ತಗೊಂಡಿದ್ದೇನೆ`, `ತಗೋಂಡೆ`, `ತೊಗೊಂಡೆ`, `ತಿಂದೆ`, `ತಿಂದಿದ್ದೇನೆ`, `ನುಂಗಿದೆ`, `ನುಂಗಿದ್ದೇನೆ`, `ಮುಗಿಯಿತು`, `ಆಗಿದೆ`, `ಹಾಕಿಕೊಂಡೆ`, `ಹಾಕೊಂಡೆ`, `tegedukonde`, `thagonde`, `tagonnde`, `tagonde`, `tinde` | I took it / swallowed it / done |
| Yes | `ಹೌದು`, `ಹೌದ್ರಿ`, `ಹೂಂ`, `ಹೂ`, `haudu`, `houdu`, `howdu` | Yes |
| Taking now | `ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ`, `ಈಗ ತಗೋತಿದ್ದೇನೆ`, `ಈಗ ತಗೊಳ್ಳುತ್ತಿದ್ದೇನೆ`, `ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ`, `ತಗೋತಿದ್ದೇನೆ`, `ತಗೊಳ್ಳುತ್ತಿದ್ದೇನೆ`, `ಈಗ ತಿನ್ನುತ್ತಿದ್ದೇನೆ`, `ಈಗಲೇ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ`, `ಈಗ ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ`, `ಈಗ ತಗೋತೀನಿ`, `ಈಗಲೇ ತಗೋತೀನಿ`, `iga tagotiddene`, `eega tagotini`, `iga tegedukolluttiddene` | Taking it right now / will take right now |
| Will take (later) | `ತೆಗೆದುಕೊಳ್ಳುತ್ತೇನೆ`, `ತಗೋತೀನಿ`, `ತಗೊಳ್ಳುತ್ತೇನೆ`, `ತಿನ್ನುತ್ತೇನೆ`, `ತೊಗೋತೀನಿ`, `tagotini`, `tegedukolluttene` | Will take it |
| Later | `ಆಮೇಲೆ`, `ನಂತರ`, `ಸ್ವಲ್ಪ ಹೊತ್ತು ಬಿಟ್ಟು`, `ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ`, `ಸ್ವಲ್ಪ ಹೊತ್ತಿನ ನಂತರ`, `ಸ್ನಾನದ ನಂತರ`, `ಸ್ನಾನ ಆದ ಮೇಲೆ`, `ಊಟ ಆದ ಮೇಲೆ`, `ತಿಂಡಿ ಆದ ಮೇಲೆ`, `ನಿಮಿಷ ಬಿಟ್ಟು`, `ನಿಮಿಷದ ನಂತರ`, `ನಿಮಿಷದಲ್ಲಿ`, `ಗಂಟೆ ಬಿಟ್ಟು`, `ಗಂಟೆ ನಂತರ`, `ತಡವಾಗಿ`, `aamele`, `amele`, `nantara`, `swalpa hottu bittu`, `nimisha bittu`, `gante bittu` | Later / after a little while / after bath or meal / in N minutes or hours |
| OK | `ಸರಿ`, `ಸರಿ ಇದೆ`, `ಆಯ್ತು`, `ಒಳ್ಳೆಯದು`, `ಹಾಗೇ ಆಗಲಿ`, `ಖಂಡಿತ`, `sari`, `aytu`, `olledu` | Okay / alright |
| Not taken | `ತೆಗೆದುಕೊಂಡಿಲ್ಲ`, `ತಗೊಂಡಿಲ್ಲ`, `ತಗೊಳ್ಳಲಿಲ್ಲ`, `ತಿಂದಿಲ್ಲ`, `ನುಂಗಿಲ್ಲ`, `ಹಾಕಿಕೊಂಡಿಲ್ಲ`, `ಇನ್ನೂ ತೆಗೆದುಕೊಂಡಿಲ್ಲ`, `ಇನ್ನೂ ತಗೊಂಡಿಲ್ಲ`, `ಇನ್ನೂ ಇಲ್ಲ`, `ಈಗ ಇಲ್ಲ`, `ಇಲ್ಲ`, `ಬೇಡ`, `tegedukondilla`, `tagondilla`, `tindilla`, `innu tagondilla`, `innu illa`, `illa`, `beda` | Have not taken / not yet / no |
| Forgot | `ಮರೆತುಹೋದೆ`, `ಮರೆತು ಹೋದೆ`, `ಮರೆತುಹೋಯಿತು`, `ಮರೆತು ಹೋಯಿತು`, `ಮರೆತೆ`, `ಮರೆತಿದ್ದೇನೆ`, `ನೆನಪೇ ಇರಲಿಲ್ಲ`, `maretu hode`, `maretuhode`, `marete`, `maretiddene` | I forgot |
| Unsure / Whether | `ನೆನಪಿಲ್ಲ`, `ನೆನಪು ಇಲ್ಲ`, `ನೆನಪಾಗುತ್ತಿಲ್ಲ`, `ಗೊತ್ತಿಲ್ಲ`, `ತಿಳಿಯದು`, `ಬಹುಶಃ`, `ಸಂಶಯ`, `ಅನುಮಾನ`, `ಗೊಂದಲ`, `ಗೊತ್ತಾಗುತ್ತಿಲ್ಲ`, `ತೆಗೆದುಕೊಂಡೆನೋ ಇಲ್ಲವೋ`, `ತಗೊಂಡೆನೋ ಇಲ್ಲವೋ`, `ತಗೊಂಡಿದ್ದೇನೋ ಇಲ್ಲವೋ`, `ಇಲ್ಲವೋ`, `ಹೌದೋ ಇಲ್ಲವೋ`, `ಅಥವಾ ಇಲ್ಲ`, `ತಿಂದೆನೋ ಇಲ್ಲವೋ`, `nenapilla`, `nenapu illa`, `gottilla`, `gothilla`, `bahusha` | Don't remember / don't know / maybe / whether I took it or not |
| Which pill | `ಯಾವುದು`, `ಯಾವ ಮಾತ್ರೆ`, `ಯಾವ ಗೋಲಿ`, `ಯಾವ ಕ್ಯಾಪ್ಸೂಲ್`, `ಯಾವ ಔಷಧಿ`, `ಯಾವ್ದು`, `yaavudu`, `yavudu`, `yaava matre`, `yava matre` | Which one / which medicine |
| Purpose words | `ಶುಗರ್`, `ಸಕ್ಕರೆ`, `ಮಧುಮೇಹ`, `sakkare` (sugar); `ಬಿಪಿ`, `ಬಿ ಪಿ`, `ರಕ್ತದೊತ್ತಡ`, `ಪ್ರೆಶರ್` (bp); `ಹೃದಯ`, `ಹೃದಯದ`, `ಹಾರ್ಟ್`, `hrudaya` (heart) | Medicine purpose |
| Repeat | `ಮತ್ತೆ ಹೇಳಿ`, `ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ`, `ಇನ್ನೊಮ್ಮೆ ಹೇಳಿ`, `ಪುನಃ ಹೇಳಿ`, `ಅರ್ಥವಾಗಲಿಲ್ಲ`, `ಅರ್ಥ ಆಗಲಿಲ್ಲ`, `ಕೇಳಿಸಲಿಲ್ಲ`, `ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ`, `ಏನು ಹೇಳಿದಿರಿ`, `ಏನು ಅಂದಿರಿ`, `ಏನು`, `ಹೌದಾ ಏನು`, `matte heli`, `innomme heli`, `kelisalilla`, `arthavagalilla`, `enu`, `yenu` | Say again / didn't hear / didn't understand / what? |
| Stock out | `ಖಾಲಿಯಾಗಿದೆ`, `ಖಾಲಿ ಆಗಿದೆ`, `ಖಾಲಿ`, `ಮುಗಿದಿದೆ`, `ಮುಗಿದುಹೋಗಿದೆ`, `ಮುಗಿದು ಹೋಗಿದೆ`, `ಒಂದೂ ಇಲ್ಲ`, `ಬಾಕಿ ಇಲ್ಲ`, `ಉಳಿದಿಲ್ಲ`, `khali agide`, `khali`, `mugidide`, `mugidu hogide`, `ondu illa`, `ulidilla` | Finished / out of stock |
| Yes/No extras (`meet.ts`, `doseCall.ts`) | Yes: `ಹೌದು`, `ಹೌದ್ರಿ`, `ಹೂಂ`, `ಹೂ`, `ಸರಿ`, `ಸರಿ ಇದೆ`, `ಖಂಡಿತ`, `ಇದೆ` (box check); No: `ಇಲ್ಲ`, `ಅಲ್ಲ`, `ಬೇಡ`, `ತಪ್ಪು`, `ಸರಿ ಇಲ್ಲ` | Confirm / reject |

### 2.3 Numbers, Time & Routines (`normalize.ts`, `learning.ts`, `routine.ts`, `consolidation.ts`)

| Category | Recognised Forms | Meaning |
|---|---|---|
| Kannada digits & suffixes | `೦`–`೯`, suffixes `ಕ್ಕೆ`, `ಗೆ`, `ನೇ`, `ರಲ್ಲಿ`, `ರಿಂದ`, `ವರೆ` | 0–9, case/time suffixes |
| Number words | `ಸೊನ್ನೆ` (0), `ಒಂದು`–`ಹತ್ತೊಂಬತ್ತು` (1–19), `ಇಪ್ಪತ್ತು` (20), `ಇಪ್ಪತ್ತೈದು` (25), `ಮೂವತ್ತು` (30), `ನಲವತ್ತು` (40), `ಐವತ್ತು` (50), `ಅರವತ್ತು` (60), `ಎಪ್ಪತ್ತು` (70), `ಎಂಬತ್ತು` (80), `ತೊಂಬತ್ತು` (90), `ನೂರು` (100) + Kanglish `sonne`, `ondu`–`nooru` | 0–100 |
| Half-hours | `ಒಂದೂವರೆ`–`ಹನ್ನೆರಡೂವರೆ`, `onduvare`–`hanneraduvare`, `ವರೆ`, `ಅರ್ಧ`, `ardha` | X:30 / half hour |
| Time markers | `ಗಂಟೆ`, `ಗಂಟೆಗೆ`, `ನಿಮಿಷ`, `ನಿಮಿಷದಲ್ಲಿ`, `ನಿಮಿಷದ`, `ನಿಮಿಷಕ್ಕೆ`, `gante`, `gantege`, `nimisha` | o'clock / minutes |
| Routine anchors | `ತಿಂಡಿ`/`ನಾಷ್ಟಾ`/`ಉಪಹಾರ` (breakfast), `ಮಧ್ಯಾಹ್ನ`+`ಊಟ` (lunch), `ಊಟ`/`ಅಡುಗೆ` (dinner), `ಸ್ನಾನ` (bath), `ಎದ್ದೆ`/`ಏಳುತ್ತೇನೆ`/`ಎಚ್ಚರ` (wake), `ಪೂಜೆ`/`ಪ್ರಾರ್ಥನೆ`/`ನಮಾಜ್` (prayer), `ಮಲಗಿದೆ`/`ಮಲಗುತ್ತೇನೆ`/`ನಿದ್ದೆ` (sleep) | Daily routine activities |
| Medicine naming fillers & colours | `ಚಿಕ್ಕ`, `ಸಣ್ಣ`, `ದೊಡ್ಡ`, `ಉದ್ದ`, `ಗುಂಡು`, `ಬಿಳಿ`, `ಗುಲಾಬಿ`, `ಹಳದಿ`, `ಕೆಂಪು`, `ನೀಲಿ`, `ಹಸಿರು` + `ಮಾತ್ರೆ`/`ಗೋಲಿ`/`ಕ್ಯಾಪ್ಸೂಲ್`/`ಔಷಧಿ` | Descriptive names for pills |

### 2.4 Distress, Emergency & Recovery (`distress.ts`)

| Severity / State | Recognised Kannada / Kanglish Phrases | English Meaning |
|---|---|---|
| Severe: chest pain | `ಎದೆ ನೋವು`, `ಎದೆಯಲ್ಲಿ ನೋವು`, `ಎದೆ ನೋಯುತ್ತಿದೆ`, `ಎದೆ ಭಾರ`, `ಎದೆಯಲ್ಲಿ ಭಾರ`, `ಹೃದಯದಲ್ಲಿ ನೋವು`, `ಛಾತಿಯಲ್ಲಿ ನೋವು`, `ede novu`, `edeyalli novu`, `chest novu` | Chest pain / heaviness |
| Severe: trouble breathing | `ಉಸಿರಾಡಲು ಕಷ್ಟ`, `ಉಸಿರು ಬರುತ್ತಿಲ್ಲ`, `ಉಸಿರು ಕಟ್ಟುತ್ತಿದೆ`, `ಉಸಿರಾಟದ ತೊಂದರೆ`, `ಉಸಿರು ನಿಂತಂತಿದೆ`, `ದಮ್ಮು ಕಟ್ಟುತ್ತಿದೆ`, `usiradalu kashta`, `usiru baruttilla`, `usiru kattuttide` | Trouble breathing |
| Severe: fall | `ಬಿದ್ದೆ`, `ಬಿದ್ದುಹೋದೆ`, `ಬಿದ್ದು ಹೋದೆ`, `ಬಿದ್ದಿದ್ದೇನೆ`, `ಕೆಳಗೆ ಬಿದ್ದೆ`, `ಜಾರಿ ಬಿದ್ದೆ`, `bidde`, `biddu hode`, `kelage bidde` | I fell down |
| Severe: call for help | `ಕಾಪಾಡಿ`, `ರಕ್ಷಿಸಿ`, `ಸಹಾಯ ಮಾಡಿ`, `ಸಹಾಯ ಬೇಕು`, `ಬೇಗ ಬನ್ನಿ`, `kaapadi`, `kapadi`, `sahaya madi` | Help / save me |
| Mild: dizzy | `ತಲೆ ಸುತ್ತು`, `ತಲೆ ಸುತ್ತುತ್ತಿದೆ`, `ತಲೆ ತಿರುಗುತ್ತಿದೆ`, `ತಲೆ ಸುತ್ತಿ ಬರುತ್ತಿದೆ`, `tale suttu`, `tale suttuttide`, `tale tiruguttide` | Dizziness |
| Mild: anxiety | `ಗಾಬರಿ`, `ಗಾಬರಿಯಾಗುತ್ತಿದೆ`, `ಭಯವಾಗುತ್ತಿದೆ`, `ಮನಸ್ಸು ಆತಂಕ`, `ಆತಂಕವಾಗುತ್ತಿದೆ`, `gaabari`, `gabari` | Anxiety / restlessness |
| Mild: acidity | `ಎಸಿಡಿಟಿ`, `ಹೊಟ್ಟೆ ಉರಿ`, `ಎದೆ ಉರಿ`, `ಗ್ಯಾಸ್`, `ಗ್ಯಾಸ್ಟ್ರಿಕ್`, `ಹೊಟ್ಟೆಯಲ್ಲಿ ಉರಿ`, `hotte uri`, `ede uri` | Acidity / burning / gas |
| Mild: sleep | `ನಿದ್ದೆ ಬರುತ್ತಿಲ್ಲ`, `ನಿದ್ರೆ ಬರುತ್ತಿಲ್ಲ`, `ನಿದ್ದೆ ಬರ್ತಿಲ್ಲ`, `ನಿದ್ರೆ ಬರ್ತಿಲ್ಲ`, `nidde baruttilla`, `nidre baruttilla` | Trouble sleeping |
| Mild: weakness | `ಸುಸ್ತು`, `ಸುಸ್ತಾಗುತ್ತಿದೆ`, `ಬಲಹೀನತೆ`, `ಆಯಾಸ`, `ಆಯಾಸವಾಗುತ್ತಿದೆ`, `ಹುಷಾರಿಲ್ಲ`, `ಆರೋಗ್ಯ ಸರಿ ಇಲ್ಲ`, `ಮೈ ಸರಿ ಇಲ್ಲ`, `sustu`, `sustaguttide`, `husharilla` | Weakness / unwell |
| Check-in: fine | `ಚೆನ್ನಾಗಿದ್ದೇನೆ`, `ಚೆನ್ನಾಗಿದೆ`, `ಸರಿ ಇದ್ದೇನೆ`, `ಸರಿ ಇದೆ`, `ಪರವಾಗಿಲ್ಲ`, `ಏನೂ ಇಲ್ಲ`, `ಆರಾಮಾಗಿದ್ದೇನೆ`, `ಹೌದು`, `ಹೌದ್ರಿ`, `chennagiddene`, `sari iddene`, `paravagilla` | I am fine |
| Check-in: unwell / worse | `ಸರಿ ಇಲ್ಲ`, `ಚೆನ್ನಾಗಿಲ್ಲ`, `ಹಾಗೇ ಇದೆ`, `ಇನ್ನೂ ಹಾಗೇ ಇದೆ`, `ಇನ್ನೂ ಇದೆ`, `ಕಡಿಮೆ ಆಗಿಲ್ಲ`, `ಜಾಸ್ತಿ ಆಗಿದೆ`, `ಹೆಚ್ಚಾಗಿದೆ`, `ಕೆಟ್ಟದಾಗಿದೆ`, `ಇಲ್ಲ`, `sari illa`, `chennagilla`, `haage ide`, `innu ide` | Not okay / still the same / worse |
| Recovery: better | `ಪರವಾಗಿಲ್ಲ`, `ಕಡಿಮೆ ಆಗಿದೆ`, `ಕಡಿಮೆಯಾಗಿದೆ`, `ಸುಧಾರಿಸಿದೆ`, `ಚೆನ್ನಾಗಿದೆ`, `ಚೆನ್ನಾಗಿದ್ದೇನೆ`, `ಆರಾಮಾಗಿದೆ`, `ಹೋಗಿದೆ`, `ಸರಿ ಇದೆ`, `ವಾಸಿಯಾಗಿದೆ`, `paravagilla`, `kadime agide`, `chennagide`, `aaramagide` | Feeling better |

### 2.5 Medical Questions, Health Memory & Safety Guardrails (`dosePolicy.ts`, `healthMemory.ts`, `guardrails.ts`)

| Rule / Category | Recognised / Blocked Kannada Terms | Purpose |
|---|---|---|
| Medical questions -> family | `ತೆಗೆದುಕೊಳ್ಳಬಹುದಾ`, `ತಗೋಬಹುದಾ`, `ತಿನ್ನಬಹುದಾ`, `ಕುಡಿಯಬಹುದಾ`, `ನಿಲ್ಲಿಸಬಹುದಾ`, `ಬಿಡಬಹುದಾ`, `ಬದಲಾಯಿಸಬಹುದಾ`, `ಅಡ್ಡಪರಿಣಾಮ`, `ಸೈಡ್ ಎಫೆಕ್ಟ್`, `ಓವರ್ಡೋಸ್`, `ಎಷ್ಟು ಮಾತ್ರೆ`, `ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ`, `ಊಟಕ್ಕೆ ಮುಂಚೆ/ನಂತರ`, `ನಾರ್ಮಲ್ ಇದೆಯಾ`, medicine names (`ಪ್ಯಾರಾಸಿಟಮಾಲ್`, `ಕ್ರೋಸಿನ್`, `ಡೋಲೋ`, `ಇಬುಪ್ರೋಫೆನ್`, `ಇನ್ಸುಲಿನ್`, etc.) | Always routed to family, never to AI |
| Allowed foods question | `ನಾನು ಏನು ತಿನ್ನಬಹುದು?`, `ಊಟದಲ್ಲಿ ಏನು ತಿನ್ನಬಹುದು?`, `ತಿನ್ನಲು ಏನು ಅನುಮತಿ ಇದೆ?` | Repeats family-approved `allowed` list |
| Avoid list: sweets | `ಸಿಹಿ`, `ಸಿಹಿತಿಂಡಿ`, `ಸಿಹಿ ತಿಂಡಿ`, `ಮಿಠಾಯಿ`, `ಸಕ್ಕರೆ`, `ಬೆಲ್ಲ`, `ಚಾಕೊಲೇಟ್`, `ಲಡ್ಡು`, `ಲಾಡು`, `ಜಿಲೇಬಿ`, `ಹಲ್ವಾ`, `ಪಾಯಸ`, `ಹೋಳಿಗೆ`, `ಒಬ್ಬಟ್ಟು`, `ಮೈಸೂರು ಪಾಕ್`, `ಮೈಸೂರ್ ಪಾಕ್`, `ಜಾಮೂನ್`, `ಗುಲಾಬ್ ಜಾಮೂನ್`, `ಕೇಸರಿಬಾತ್`, `sihi`, `sakkare`, `bella`, `payasa`, `holige`, `obbattu`, `mysore pak` | Blocked in AI replies & suggestions (except approved `lowSugarStep`) |
| Avoid list: grapefruit | `ಚಕೋತ`, `ಚಕೋತರ`, `ಚಕೋತ ಹಣ್ಣು`, `ಚಕೋತರ ಹಣ್ಣು`, `ಗ್ರೇಪ್ಫ್ರೂಟ್`, `chakota`, `chakotara` | Blocked in AI replies & suggestions |
| Allergies / combos | `ಪೆನಿಸಿಲಿನ್`, `ಅಮಾಕ್ಸಿಸಿಲಿನ್`, `ಆಂಪಿಸಿಲಿನ್`, `ಇಬುಪ್ರೋಫೆನ್`, `ಐಬುಪ್ರೋಫೆನ್`, `ಬ್ರೂಫೆನ್`, `ಪೇನ್ಕಿಲ್ಲರ್`, `ನೋವಿನ ಮಾತ್ರೆ` | Blocked in AI replies & suggestions |
| Dose changes & advice blocked | Kannada numbers + `ಮಾತ್ರೆ`/`ಕ್ಯಾಪ್ಸೂಲ್`/`ಗೋಲಿ`/`ಡೋಸ್`/`ಚಮಚ`/`ಎಂಜಿ`/`ಮಿಲಿಗ್ರಾಂ`/`ಎಂಎಲ್`; `ಡಬಲ್`/`ಎರಡರಷ್ಟು`/`ಹೆಚ್ಚುವರಿ`/`ಇನ್ನೊಂದು ಮಾತ್ರೆ`/`ಡೋಸ್ ಹೆಚ್ಚಿಸಿ`/`ಡೋಸ್ ಕಡಿಮೆ`; imperatives like `ತೆಗೆದುಕೊಳ್ಳಿ`, `ತಗೊಳ್ಳಿ`, `ಕುಡಿಯಿರಿ`, `ತಿನ್ನಿ`, `ಮಾಡಿ`, `ನಿಲ್ಲಿಸಿ`, `ಬಿಡಿ`, `ಬಳಸಿ`, `ಹಾಕಿ`, `...ಬಹುದು`, `...ಬೇಡಿ`, `...ಒಳ್ಳೆಯದು` | Unsafe AI replies are blocked and replaced by scripted lines |
