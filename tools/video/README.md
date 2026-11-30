# Demo video kit

Everything used to make the demo video (https://youtu.be/ylxEWmPDweI). It is not part of the product and is
left out of the Docker image.

`sehat-saathi-demo-v2.mp4` in this folder is the finished video at full quality (2 min 46 s, 1920x1080, 30 fps).

## What is here

| File | What it does |
| --- | --- |
| `record.mjs` | Films one take. It drives the app in headless Chrome and records only that automated page. The real microphone is never opened: Amma's lines are audio clips played into a fake microphone inside the page, so the app's own speech recognition, decisions and replies do the work. |
| `stage.html` | The 1920x1080 page that is filmed: the app on the left, captions on the right, and the title cards. |
| `timeline-final.mjs` | The shot list for the main video (the dose call, the health question, feeling unwell, the emergency, the dashboard). |
| `timeline-v2.mjs` | The shot list for the registration section, plus two stills used to replace on-screen text. |
| `mix.mjs` | Puts the narration, Amma's clips and Saathi's recorded replies on a take's picture. |
| `splice-v2.mjs` | Built version 2 from version 1: added the registration section at 0:19 and removed two lines. |
| `audio/narration/` | The narrator's clips, n1 to n10 (ElevenLabs voice "Sumit"). |
| `audio/amma/` | Amma's lines (ElevenLabs voice "Dulari Didi"). |
| `fonts/` | Baloo 2, for the captions and title cards. |

## What is not here

The raw takes (`out-take3/`, `out-v2/`, about 170 MB) are too large for the repository. They are on Nithin's
laptop. `splice-v2.mjs` needs them, so to change version 2 without filming again, ask Nithin for those two folders
and put them in this folder.

## Filming again

You need Google Chrome, Node 20 or later, and the app running with keys (Sarvam and an LLM), because the video
shows the Sarvam voice and AI-worded replies.

```
# in the repo root: build and start the app on port 3100
npm install
npm run build
PORT=3100 npm start          # PowerShell: $env:PORT=3100; npm start

# in tools/video
npm install
node record.mjs timeline-final.mjs --out out-final
node mix.mjs final --out out-final      # writes out-final/final.mp4 and fails if it is over 3 minutes
```

`SHOTS=1` in front of the record command also saves still images of each step, for checking a take.
AI-worded lines vary a little from take to take, so watch each take before using it.

Two narration clips still contain sentences that version 2 cut out: `n7.mp3` ("Fixed scripts take over, with no AI
involved.") and `n9.mp3` ("The app starts with one docker compose command, and needs no keys."). `splice-v2.mjs`
removed them from the finished video. If you film again, make new clips for those two lines first. The captions in
`timeline-final.mjs` already match version 2.

## What the video does and does not show

- Amma's lines are clips played into the app's microphone input. The recognition, the decisions and Saathi's
  replies are the live build.
- In the registration section the form filling is played at 1.5x and step 3 (trusted people and the declaration)
  is cut out. Step 4 runs in real time.
- Calls and WhatsApp messages are simulated in the prototype, and the video says so.
