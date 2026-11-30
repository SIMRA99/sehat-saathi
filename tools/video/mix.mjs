/**
 * Builds the finished video from one recording.
 *
 * Reads  out/raw.mp4 (picture only) and out/events.json (every sound with its start time),
 * places each clip at its moment, mixes them, and writes out/<name>.mp4 with H.264 + AAC.
 *
 * Usage:  node mix.mjs [name] [--out out] [--offset 0] [--max 180]
 *   --offset ms   shift ALL audio later (+) or earlier (-) against the picture
 *                 (default: the picture lag the recorder measured, events.screencastLagMs)
 *   --max s       fail if the result is longer than this many seconds (YouTube rule: 180)
 */
import ffmpegPath from 'ffmpeg-static';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const flagValues = new Set(['out', 'offset', 'max'].flatMap((n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? [i, i + 1] : []; }));
const name = args.find((a, i) => !flagValues.has(i) && !a.startsWith('--')) || 'final';
const outDir = path.resolve(HERE, flag('out', 'out'));
const maxSeconds = Number(flag('max', '180'));

const rawPath = path.join(outDir, 'raw.mp4');
const events = JSON.parse(fs.readFileSync(path.join(outDir, 'events.json'), 'utf8'));
// By default the sound is delayed by the lag the recorder measured between the page drawing a
// picture and that picture reaching the video, so the two line up.
const offsetMs = Number(flag('offset', String(events.screencastLagMs ?? 0)));
const videoSeconds = events.videoMs / 1000;
const clips = events.audio.filter((c) => c.tMs + offsetMs >= 0 && c.tMs < events.videoMs && fs.existsSync(path.resolve(HERE, c.file)));
const skipped = events.audio.length - clips.length;

const inputs = ['-i', rawPath];
const filters = [];
clips.forEach((c, i) => {
  inputs.push('-i', path.resolve(HERE, c.file));
  const cut = c.playMs ? `atrim=0:${(c.playMs / 1000).toFixed(3)},afade=t=out:st=${Math.max(0, c.playMs / 1000 - 0.06).toFixed(3)}:d=0.06,` : '';
  filters.push(`[${i + 1}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,${cut}volume=${Number(c.gain ?? 1).toFixed(3)},adelay=${Math.round(c.tMs + offsetMs)}:all=1[a${i}]`);
});
if (clips.length) {
  filters.push(`${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,alimiter=limit=0.95,apad=whole_dur=${videoSeconds.toFixed(3)}[mix]`);
} else {
  filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${videoSeconds.toFixed(3)}[mix]`);
}

const outPath = path.join(outDir, `${name}.mp4`);
const run = spawnSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...inputs,
  '-filter_complex', filters.join(';'), '-map', '0:v', '-map', '[mix]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(events.fps),
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', videoSeconds.toFixed(3), outPath], { encoding: 'utf8' });
if (run.status !== 0) {
  console.error(run.stderr);
  console.error('MIX FAILED');
  process.exit(1);
}

const info = spawnSync(ffmpegPath, ['-hide_banner', '-i', outPath], { encoding: 'utf8' }).stderr;
const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(info);
const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
const streams = info.split('\n').filter((l) => /Stream #/.test(l)).map((l) => l.trim());
console.log(`wrote ${path.relative(HERE, outPath).replace(/\\/g, '/')}  (${(fs.statSync(outPath).size / 1e6).toFixed(1)} MB)`);
console.log(`duration ${seconds.toFixed(2)}s, ${clips.length} audio clips mixed${skipped ? `, ${skipped} skipped` : ''}, audio offset ${offsetMs} ms`);
streams.forEach((s) => console.log('  ' + s));
if (!streams.some((s) => /Audio:/.test(s))) { console.error('NO AUDIO STREAM in the output'); process.exit(1); }
if (!(seconds <= maxSeconds)) { console.error(`TOO LONG: ${seconds.toFixed(2)}s is over the ${maxSeconds}s limit`); process.exit(1); }
