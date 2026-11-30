/**
 * Builds version 2 of the demo video. The original files are only read, never changed.
 *
 *   original  out-take3/raw.mp4 (picture) and out-take3/final.mp4 (its finished soundtrack; this is the 2:42 video)
 *   new       out-v2/raw.mp4 + out-v2/events.json (registration footage and two stills, from timeline-v2.mjs)
 *             audio/narration/n10-register.mp3 (the new voiceover)
 *   result    sehat-saathi-demo-v2.mp4, in this folder   (1920x1080, 30 fps, H.264 + AAC, same settings as the original)
 *
 * What it does:
 *   - puts the registration section in at 0:19.27, the last moment of the home page (a pause in the narration)
 *   - --cut emergency  removes "Fixed scripts take over, with no AI involved." and the caption's "No AI."
 *   - --cut end        removes "The app starts with one docker compose command, and needs no keys."
 *                      from the narration and from the end card
 *   - --cut both       does both;  --cut none  only adds the registration section
 *
 * Usage:  node splice-v2.mjs --cut end|emergency|both|none [--name sehat-saathi-demo-v2] [--intro-clips 3]
 */
import ffmpegPath from 'ffmpeg-static';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const cut = flag('cut', '');
if (!['end', 'emergency', 'both', 'none'].includes(cut)) { console.error('Usage: node splice-v2.mjs --cut end|emergency|both|none'); process.exit(2); }
const cutEmergency = cut === 'emergency' || cut === 'both';
const cutEnd = cut === 'end' || cut === 'both';

const FPS = 30;
const fr = (seconds) => Math.round(seconds * FPS);          // seconds -> whole frames
const sec = (frames) => frames / FPS;
const s3 = (x) => x.toFixed(3);
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

const ORIG_V = path.join(HERE, 'out-take3', 'raw.mp4');
const ORIG_A = path.join(HERE, 'out-take3', 'final.mp4');
const NEW_V = path.join(HERE, 'out-v2', 'raw.mp4');
const VO = path.join(HERE, 'audio', 'narration', 'n10-register.mp3');
const OUT = path.resolve(HERE, `${flag('name', 'sehat-saathi-demo-v2')}.mp4`);
for (const f of [ORIG_V, ORIG_A, NEW_V, VO]) if (!fs.existsSync(f)) { console.error(`Missing ${f}`); process.exit(1); }
if ([ORIG_V, ORIG_A, NEW_V, path.resolve(HERE, '..', 'Sehat-Saathi-Demo.mp4')].some((f) => path.resolve(f).toLowerCase() === OUT.toLowerCase())) { console.error('Refusing to write over an input file'); process.exit(1); }

// ---- The original, in frames (measured from the 2:42 video) ----
const ORIG_FRAMES = 4867;                 // 2:42.23
const HOME_END = 578;                     // 0:19.27  first frame of the demo screen; the narrator is between sentences
const EMERG_CUT = [3773, 3877];           // 2:05.77 - 2:09.23  "Fixed scripts take over, with no AI involved."
const EMERG_CAPTION = [110.30, 124.51];   // 1:50.3 - 2:04.5   every frame on which the caption "... No AI." can be seen
const NOTE_BOX = { w: 460, h: 140, x: 1436, y: 146 };   // the caption's place in the side panel
const END_CARD_AT = 4446;                 // 2:28.20  last frame of the dashboard before the end card fades in
const END_CUT = [4596, 4756];             // 2:33.20 - 2:38.53  "The app starts with one docker compose command, and needs no keys."
const VO_GAIN = 1.28;                     // the other narration clips were mixed at 1.4; this clip is 0.8 dB louder
const VO_THIRD_SENTENCE = 5.86;           // "Saathi remembers them, ..." starts here in the clip
const DUCK = 0.22;                        // the app's voice while the voiceover is speaking

// ---- The new take ----
const ev = JSON.parse(fs.readFileSync(path.join(HERE, 'out-v2', 'events.json'), 'utf8'));
const lag = (ev.screencastLagMs ?? 0) / 1000;   // the picture reaches the recorder this much after the page draws it
const marks = Object.fromEntries(ev.log.map((l) => /^\[\s*([\d.]+)s\] MARK (\S+)/.exec(l)).filter(Boolean).map((m) => [m[2], Number(m[1]) + lag]));
for (const m of ['home', 'step2-end', 'step4', 'start-click', 'saathi-speaks', 'still-emergency-caption', 'still-end-card']) if (!(m in marks)) { console.error(`out-v2/events.json has no MARK ${m}`); process.exit(1); }

const spoken = ev.audio.filter((c) => c.kind === 'saathi' && c.tMs / 1000 + lag >= marks['start-click'] - 0.05).sort((a, b) => a.tMs - b.tMs);
const intro = spoken.slice(0, Number(flag('intro-clips', '2')));   // "Namaste! Main Saathi hoon."  (the third sentence and the name question are left out)
if (!intro.length) { console.error('Saathi did not speak in the new take'); process.exit(1); }
const introStart = intro[0].tMs / 1000 + lag;
const introEnd = (intro.at(-1).tMs + intro.at(-1).lengthMs) / 1000 + lag;

// Pieces of the new take that make up the section, as [first frame, end frame). Step 3 is left out.
// Step 4 runs in real time: the wait between pressing "Start the conversation" and Saathi's first word is not shortened.
const LEAD = Number(flag('lead', '0.45'));   // seconds of the home page before the first caption changes
const pieces = [[fr(marks.home - LEAD), fr(marks['step2-end'])], [fr(marks.step4), fr(introEnd + 0.3)]];
// The form-filling piece (the first one) is played faster, to keep the section short. Nothing is spoken in it.
const SPEED = Number(flag('speed', '1.5'));
const shown = pieces.map(([a, b], i) => (i === 0 ? Math.floor((b - a) / SPEED) - 1 : b - a));   // frames each piece takes in the video
const pieceStart = [];                    // where each piece begins inside the section, in frames
let sectionFrames = 0;
for (const n of shown) { pieceStart.push(sectionFrames); sectionFrames += n; }
const sectionLen = sec(sectionFrames);
/** A moment of the new take, after the form-filling -> seconds from the start of the section (null if it was cut out). */
const inSection = (t) => { for (let i = 1; i < pieces.length; i++) { const [a, b] = pieces[i]; if (t >= sec(a) - 1e-6 && t < sec(b)) return sec(pieceStart[i]) + t - sec(a); } return null; };

// The voiceover finishes just before Saathi's first word, so the two do not talk over each other.
// (If it cannot start that early, Saathi's voice is lowered while the two overlap.)
const step4At = sec(pieceStart[1]);
const voMs = Number(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(spawnSync(ffmpegPath, ['-hide_banner', '-i', VO], { encoding: 'utf8' }).stderr).slice(1).reduce((t, x) => t * 60 + Number(x), 0)) * 1000;
const voStart = Math.max(0.25, inSection(introStart) - 0.12 - voMs / 1000);
const voEnd = voStart + voMs / 1000;

// ---- Inputs and filters ----
const inputs = [];
const filters = [];
const addInput = (...a) => { inputs.push(...a); return inputs.filter((x) => x === '-i').length - 1; };
const video = [];   // labels of the picture pieces, in order
const audio = [];   // labels of the sound pieces, in order
const report = [];

/** A stretch of one file's picture, exact to the frame: [from, to) in frames. `fast` plays it at SPEED and keeps `fast` frames. */
const clip = (file, from, to, label, fast = 0) => {
  const i = addInput('-ss', s3(Math.max(0, sec(from) - 0.5 / FPS)), '-t', s3(sec(to - from) + 1), '-i', file);
  const pace = fast ? `setpts=(PTS-STARTPTS)/${SPEED},fps=${FPS},trim=end_frame=${fast},setpts=PTS-STARTPTS` : `setpts=PTS-STARTPTS,fps=${FPS}`;
  filters.push(`[${i}:v]trim=end_frame=${to - from},${pace},format=yuv420p,setsar=1[${label}]`);
  return label;
};
/** One frame of a file held still for `frames` frames. */
const still = (file, frame, frames, label, extra = '') => {
  const i = addInput('-ss', s3(Math.max(0, sec(frame) - 0.5 / FPS)), '-t', '0.5', '-i', file);
  filters.push(`[${i}:v]trim=end_frame=1,loop=loop=${frames < 0 ? -1 : frames - 1}:size=1:start=0,setpts=N/(${FPS}*TB),fps=${FPS},format=yuv420p,setsar=1${extra}[${label}]`);
  return label;
};

const origA = addInput('-i', ORIG_A);
let soundPieces = 0;
/** A stretch of the original soundtrack, with a few milliseconds of fade at each join so nothing clicks. */
const sound = (from, to) => {
  const label = `oa${soundPieces++}`;
  const len = sec(to - from);
  filters.push(`[oasrc${soundPieces - 1}]atrim=start=${s3(sec(from))}:end=${s3(sec(to))},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.008,afade=t=out:st=${s3(len - 0.008)}:d=0.008[${label}]`);
  audio.push(label);
};

// 1. The original up to the end of the home page.
video.push(clip(ORIG_V, 0, HOME_END, 'v_open'));
sound(0, HOME_END);

// 2. The registration section.
pieces.forEach(([a, b], i) => video.push(clip(NEW_V, a, b, `v_reg${i}`, i === 0 && SPEED !== 1 ? shown[0] : 0)));
{
  const mixIn = [];
  const vo = addInput('-i', VO);
  filters.push(`[${vo}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${VO_GAIN},adelay=${Math.round(voStart * 1000)}:all=1[r_vo]`);
  mixIn.push('[r_vo]');
  intro.forEach((c, k) => {
    const at = inSection(c.tMs / 1000 + lag);
    if (at === null) { console.error(`Saathi's clip ${c.file} falls in a part that was cut out`); process.exit(1); }
    const i = addInput('-i', path.resolve(HERE, c.file));
    // Quiet while the voiceover speaks, back to full over 0.2 s once it has finished.
    const up = voEnd + 0.1 - at;
    const level = up <= 0 ? '1' : `'${DUCK}+${(1 - DUCK).toFixed(2)}*clip((t-${s3(up)})/0.2,0,1)':eval=frame`;
    filters.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${level},adelay=${Math.round(at * 1000)}:all=1[r_s${k}]`);
    mixIn.push(`[r_s${k}]`);
  });
  filters.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:normalize=0:dropout_transition=0,alimiter=limit=0.95,apad=whole_dur=${s3(sectionLen)},atrim=0:${s3(sectionLen)},asetpts=PTS-STARTPTS[a_reg]`);
  audio.push('a_reg');
}
const sectionAt = sec(HOME_END);
report.push(`registration section added at ${clock(sectionAt)}, ${sectionLen.toFixed(2)} s long (ends ${clock(sectionAt + sectionLen)})`);
report.push(`  form filling played at ${SPEED}x; step 1 at ${clock(sectionAt + (marks.step1 - sec(pieces[0][0])) / SPEED)}, step 2 at ${clock(sectionAt + (marks.step2 - sec(pieces[0][0])) / SPEED)}, step 4 at ${clock(sectionAt + step4At)} (third voiceover sentence at ${clock(sectionAt + voStart + VO_THIRD_SENTENCE)})`);
report.push(`  voiceover ${clock(sectionAt + voStart)} - ${clock(sectionAt + voEnd)}; Saathi speaks ${clock(sectionAt + inSection(introStart))} - ${clock(sectionAt + inSection(introEnd - 0.001))}${inSection(introStart) < voEnd ? ', lowered until the voiceover ends' : ', after the voiceover has finished'}`);

// 3. The rest of the original, with the chosen line removed.
const bodyEnd = cutEnd ? END_CARD_AT : ORIG_FRAMES;
const shift = sectionLen;                                   // everything after the section moves later by this much
if (cutEmergency) {
  clip(ORIG_V, HOME_END, EMERG_CUT[0], 'v_mid_src');
  // The caption without "No AI.", laid over its place for exactly as long as the old one was shown.
  still(NEW_V, fr(marks['still-emergency-caption']), -1, 'v_patch', `,crop=${NOTE_BOX.w}:${NOTE_BOX.h}:${NOTE_BOX.x}:${NOTE_BOX.y}`);
  const [on, off] = EMERG_CAPTION.map((t) => t - sec(HOME_END));
  filters.push(`[v_mid_src][v_patch]overlay=${NOTE_BOX.x}:${NOTE_BOX.y}:enable='between(t,${s3(on)},${s3(off)})':shortest=1,format=yuv420p[v_mid]`);
  video.push('v_mid', clip(ORIG_V, EMERG_CUT[1], bodyEnd, 'v_late'));
  sound(HOME_END, EMERG_CUT[0]);
  sound(EMERG_CUT[1], bodyEnd);
  report.push(`caption "... No AI." replaced by "Chest pain: fixed scripts take over." at ${clock(EMERG_CAPTION[0] + shift)} - ${clock(EMERG_CAPTION[1] + shift)} (was ${clock(EMERG_CAPTION[0])} - ${clock(EMERG_CAPTION[1])})`);
  report.push(`"Fixed scripts take over, with no AI involved." removed: ${sec(EMERG_CUT[1] - EMERG_CUT[0]).toFixed(2)} s cut at ${clock(sec(EMERG_CUT[0]) + shift)} (was ${clock(sec(EMERG_CUT[0]))} - ${clock(sec(EMERG_CUT[1]))})`);
} else {
  video.push(clip(ORIG_V, HOME_END, bodyEnd, 'v_mid'));
  sound(HOME_END, bodyEnd);
}
if (cutEnd) {
  const gone = cutEmergency ? sec(EMERG_CUT[1] - EMERG_CUT[0]) : 0;
  const cardFrames = ORIG_FRAMES - END_CARD_AT - (END_CUT[1] - END_CUT[0]);
  const FADE = 0.4;
  still(ORIG_V, END_CARD_AT - 1, 15, 'v_dash');                                         // the dashboard, held for 0.5 s
  still(NEW_V, fr(marks['still-end-card']), cardFrames - 3, 'v_card');                  // the new end card
  filters.push(`[v_dash][v_card]xfade=transition=fade:duration=${FADE}:offset=0.1,fps=${FPS},format=yuv420p,setsar=1[v_end]`);
  video.push('v_end');
  sound(END_CARD_AT, END_CUT[0]);
  sound(END_CUT[1], ORIG_FRAMES);
  report.push(`end card shown without "Runs with one command, docker compose up, and needs no keys." from ${clock(sec(END_CARD_AT) + shift - gone)} (was ${clock(sec(END_CARD_AT))})`);
  report.push(`"The app starts with one docker compose command, and needs no keys." removed: ${sec(END_CUT[1] - END_CUT[0]).toFixed(2)} s cut at ${clock(sec(END_CUT[0]) + shift - gone)} (was ${clock(sec(END_CUT[0]))} - ${clock(sec(END_CUT[1]))})`);
}

filters.unshift(`[${origA}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=${soundPieces}${Array.from({ length: soundPieces }, (_, i) => `[oasrc${i}]`).join('')}`);
filters.push(`${video.map((l) => `[${l}]`).join('')}concat=n=${video.length}:v=1:a=0[vout]`);
filters.push(`${audio.map((l) => `[${l}]`).join('')}concat=n=${audio.length}:v=0:a=1[aout]`);

const run = spawnSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...inputs,
  '-filter_complex', filters.join(';'), '-map', '[vout]', '-map', '[aout]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS),
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-shortest', OUT], { encoding: 'utf8', maxBuffer: 1 << 26 });
if (run.status !== 0) { console.error(run.stderr); console.error('SPLICE FAILED'); process.exit(1); }

const info = spawnSync(ffmpegPath, ['-hide_banner', '-i', OUT], { encoding: 'utf8' }).stderr;
const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info);
const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
console.log(`wrote ${OUT}  (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
console.log(`length ${clock(seconds)} (${seconds.toFixed(2)} s); the original is ${clock(sec(ORIG_FRAMES))}`);
info.split('\n').filter((l) => /Stream #/.test(l)).forEach((l) => console.log('  ' + l.trim()));
report.forEach((l) => console.log(l));
if (!(seconds < 180)) { console.error(`TOO LONG: ${seconds.toFixed(2)} s is not under 3:00`); process.exit(1); }
