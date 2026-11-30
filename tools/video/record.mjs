/**
 * Demo-video recorder for Sehat Saathi.
 *
 * What it films: ONLY the automated browser page (stage.html, which embeds the app in an
 * iframe). Frames come from that page's own DevTools screencast. Nothing on the desktop,
 * no other window, is ever captured.
 *
 * What it hears: the real microphone is never opened. Inside the app frame getUserMedia is
 * replaced by a synthetic audio stream, and "Amma's" lines are audio files played into that
 * stream, so the app's real pipeline (voice detector -> /api/stt -> rules/AI -> /api/tts)
 * does the work. Saathi's spoken replies are copied as the app plays them, with timestamps,
 * so the soundtrack can be rebuilt exactly by mix.mjs.
 *
 * Usage:  node record.mjs <timeline.mjs> [--out out]
 * Needs:  the app running at APP_URL (default http://localhost:3100/). No keys are read here.
 */
import { chromium } from 'playwright-core';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;
const APP_URL = process.env.APP_URL || 'http://localhost:3100/';
const APP_PORT = new URL(APP_URL).port;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rel = (p) => path.relative(HERE, path.resolve(HERE, p)).replace(/\\/g, '/');

/** Run ffmpeg and return what it prints. Never blocks the recorder's frame pump. */
const ffmpegText = (args) => new Promise((resolve) => {
  const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let text = '';
  p.stderr.on('data', (d) => { text += d.toString(); });
  p.on('close', () => resolve(text));
  p.on('error', () => resolve(text));
});

/** Length of an audio/video file in ms, read from ffmpeg's own header dump. Cached. */
const durations = new Map();
export function probeMs(file) {
  const abs = path.resolve(HERE, file);
  if (!durations.has(abs)) {
    durations.set(abs, ffmpegText(['-hide_banner', '-i', abs]).then((text) => {
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
      if (!m) throw new Error(`Cannot read the duration of ${file}`);
      return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000);
    }));
  }
  return durations.get(abs);
}

/**
 * How much of a clip is actually speech, measured the way the app's voice detector hears it
 * (louder than about -38 dBFS, the detector's 0.012 rms floor).
 * The app drops anything it judges shorter than 350 ms as a click or a cough
 * (client/src/voice/whisperRecognizer.ts), so a bare one-syllable "हाँ।" from a TTS voice
 * (about 0.2 s of sound) is NOT heard. Give Amma's clips 0.4 s or more of continuous speech.
 */
const speechCache = new Map();
export function speechIn(file) {
  const abs = path.resolve(HERE, file);
  if (!speechCache.has(abs)) {
    speechCache.set(abs, (async () => {
      const totalMs = await probeMs(file);
      const text = await ffmpegText(['-hide_banner', '-i', abs, '-af', 'silencedetect=noise=-38dB:d=0.03', '-f', 'null', '-']);
      const starts = [...text.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
      const ends = [...text.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
      const runs = [];
      let cursor = 0;
      starts.forEach((s, i) => { if (s > cursor + 1) runs.push([cursor, s]); cursor = ends[i] ?? totalMs; });
      if (cursor < totalMs - 1) runs.push([cursor, totalMs]);
      const spanMs = runs.length ? Math.round(runs[runs.length - 1][1] - runs[0][0]) : 0;
      const firstRunMs = runs.length ? Math.round(runs[0][1] - runs[0][0]) : 0;
      return { totalMs, spanMs, firstRunMs, likelyHeard: firstRunMs >= 170 && spanMs >= 330 };
    })());
  }
  return speechCache.get(abs);
}

/** Every audio file under audio/, so their lengths are measured before filming, not during it. */
function audioFiles(dir = path.join(HERE, 'audio')) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? audioFiles(path.join(dir, e.name)) : /\.(wav|mp3|m4a|ogg|flac)$/i.test(e.name) ? [path.join(dir, e.name)] : []));
}

/** Serves stage.html (and anything else in this folder) on 127.0.0.1 only. */
function startStageServer() {
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'stage.html';
    if (name === 'favicon.ico') { res.writeHead(204).end(); return; }
    const file = path.resolve(HERE, name);
    if (!file.startsWith(HERE + path.sep) || file.includes(`${path.sep}node_modules${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      console.log(`stage server: 404 ${name}`);
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/**
 * Runs in every frame before the page's own scripts, but only does anything inside the app.
 * (a) fake microphone, (b) copies of Saathi's spoken audio with play/stop times.
 */
function appFrameInit({ appPort }) {
  if (location.port !== appPort) return;
  const report = (ev) => { try { void window.__vidEvent?.(ev); } catch { /* recorder gone */ } };

  // The browser's own speech recogniser would need the real microphone: switch it off.
  try { window.SpeechRecognition = undefined; window.webkitSpeechRecognition = undefined; } catch { /* read-only */ }

  // ---- (a) fake microphone -------------------------------------------------------------
  let micCtx = null;
  let micOut = null;
  const mic = () => {
    if (!micCtx) {
      micCtx = new AudioContext();
      micOut = micCtx.createMediaStreamDestination();
      // A silent source keeps audio frames flowing so the app's voice detector keeps running.
      const quiet = micCtx.createConstantSource();
      const zero = micCtx.createGain();
      zero.gain.value = 0;
      quiet.connect(zero).connect(micOut);
      quiet.start();
    }
    if (micCtx.state !== 'running') void micCtx.resume().catch(() => {});
    return micOut;
  };
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = async () => { report({ type: 'mic-open', epochMs: Date.now() }); return mic().stream; };
  }
  const toBuffer = (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  };
  /** Play one clip into the fake microphone. Resolves when it has finished. */
  window.__amma = async (b64, gain = 1) => {
    const out = mic();
    const buffer = await micCtx.decodeAudioData(toBuffer(b64));
    const source = micCtx.createBufferSource();
    source.buffer = buffer;
    const level = micCtx.createGain();
    level.gain.value = gain;
    source.connect(level).connect(out);
    return new Promise((resolve) => {
      const startEpochMs = Date.now();
      source.onended = () => resolve({ startEpochMs, durationMs: Math.round(buffer.duration * 1000), micState: micCtx.state });
      source.start();
    });
  };

  // ---- (b) Saathi's spoken audio -------------------------------------------------------
  const toBase64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const doc = Math.random().toString(36).slice(2, 8);
  let seq = 0;
  window.__ttsPlaying = 0;
  // If the app page reloads or navigates away mid-sentence, the sound stops: say so.
  const stopAll = new Set();
  window.addEventListener('pagehide', () => stopAll.forEach((stop) => stop()));
  const realPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(...args) {
    const el = this;
    const id = `${doc}-${seq++}`;
    const src = el.currentSrc || el.src || '';
    report({ type: 'tts-call', id, epochMs: Date.now() });
    if (src.startsWith('blob:')) {
      fetch(src).then((r) => r.arrayBuffer()).then((buf) => report({ type: 'tts-data', id, base64: toBase64(buf) })).catch((e) => report({ type: 'tts-error', id, error: String(e) }));
    }
    let startedAt = 0;
    let done = false;
    const onPlaying = () => {
      if (startedAt) return;
      startedAt = Date.now() - Math.round((el.currentTime || 0) * 1000);
      window.__ttsPlaying++;
      report({ type: 'tts-start', id, epochMs: startedAt });
    };
    const onStop = () => {
      if (done || !startedAt) return;
      done = true;
      stopAll.delete(onStop);
      window.__ttsPlaying = Math.max(0, window.__ttsPlaying - 1);
      // On a barge-in the app clears src at once, so trust the wall clock, not currentTime.
      report({ type: 'tts-end', id, epochMs: Date.now(), ended: el.ended === true, durationMs: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : null });
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('pause', onStop);
      el.removeEventListener('ended', onStop);
      el.removeEventListener('emptied', onStop);
    };
    el.addEventListener('playing', onPlaying);
    el.addEventListener('pause', onStop);
    el.addEventListener('ended', onStop);
    el.addEventListener('emptied', onStop);
    stopAll.add(onStop);
    return realPlay.apply(el, args);
  };
}

/**
 * Record one take.
 * @param timeline  async (T) => void   the shot list
 * @param options   { out = 'out', prepare?: async (T) => void, headed?: boolean }
 */
export async function record(timeline, options = {}) {
  const outDir = path.resolve(HERE, options.out || 'out');
  const ttsDir = path.join(outDir, 'tts');
  fs.rmSync(ttsDir, { recursive: true, force: true });
  fs.mkdirSync(ttsDir, { recursive: true });
  const rawPath = path.join(outDir, 'raw.mp4');

  const server = await startStageServer();
  const stageUrl = `http://localhost:${server.address().port}/stage.html?app=${encodeURIComponent(APP_URL)}`;
  const headed = options.headed ?? Boolean(process.env.HEADED);
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: !headed,
    args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });

  const audio = [];        // soundtrack events
  const heard = [];        // what speech-to-text returned, as evidence
  const log = [];          // timeline log
  const tts = new Map();   // Saathi's clips, by id
  let t0 = 0;              // epoch ms of the first video frame; 0 = not recording yet
  const videoMs = () => (t0 ? Date.now() - t0 : 0);
  const say = (msg) => { const line = `[${(videoMs() / 1000).toFixed(2).padStart(6)}s] ${msg}`; log.push(line); console.log(line); };

  let ff = null;
  let ffLog = '';
  let ticker = null;
  try {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    await context.exposeBinding('__vidEvent', (_source, ev) => {
      if (!ev || typeof ev !== 'object') return;
      if (ev.type === 'mic-open') { say('app opened the (fake) microphone'); return; }
      if (!ev.id) return;
      const rec = tts.get(ev.id) ?? { id: ev.id };
      if (ev.type === 'tts-call') rec.callEpochMs = ev.epochMs;
      if (ev.type === 'tts-data') rec.data = Buffer.from(ev.base64, 'base64');
      if (ev.type === 'tts-start') rec.startEpochMs = ev.epochMs;
      if (ev.type === 'tts-end') { rec.endEpochMs = ev.epochMs; rec.ended = ev.ended; rec.durationMs = ev.durationMs; }
      if (ev.type === 'tts-error') rec.error = ev.error;
      tts.set(ev.id, rec);
    });
    await context.addInitScript(appFrameInit, { appPort: APP_PORT });

    const page = await context.newPage();
    page.on('pageerror', (e) => say(`page error: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') say(`console error: ${m.text().slice(0, 200)}`); });
    page.on('response', (res) => {
      if (res.status() >= 400) say(`HTTP ${res.status()} ${new URL(res.url()).pathname}`);
      if (!res.url().includes('/api/stt')) return;
      res.json().then((j) => { heard.push({ tMs: videoMs(), status: res.status(), text: j?.text ?? null }); say(`speech-to-text heard: ${JSON.stringify(j?.text ?? j)}`); }).catch(() => {});
    });
    await page.goto(stageUrl, { waitUntil: 'load' });

    const appFrame = () => {
      const f = page.frames().find((x) => x !== page.mainFrame() && x.url().startsWith(new URL(APP_URL).origin));
      if (!f) throw new Error('The app iframe is not loaded. Is the app running at ' + APP_URL + '?');
      return f;
    };
    for (let i = 0; i < 100 && !page.frames().some((x) => x !== page.mainFrame() && x.url().startsWith(new URL(APP_URL).origin)); i++) await sleep(100);
    await appFrame().waitForSelector('button', { timeout: 15000 });

    const ttsStarted = () => [...tts.values()].filter((r) => r.startEpochMs).length;

    /** Everything a timeline can use. */
    const T = {
      page,
      get app() { return appFrame(); },
      sleep,
      /** Milliseconds of video recorded so far. */
      now: videoMs,
      log: say,
      /** T.stage.card({...}), T.stage.chapter('..'), T.stage.note('..'), T.stage.line(who, text, translation), T.stage.clearLines() */
      stage: new Proxy({}, { get: (_t, fn) => (...args) => page.evaluate(([f, a]) => window.stage[f](...a), [String(fn), args]) }),

      /** Click a button in the app by its accessible name (aria-label or text), else by visible text. */
      async click(name, opts = {}) {
        const f = appFrame();
        for (const loc of [f.getByRole('button', { name, exact: true }), f.getByRole('button', { name }), f.getByText(name, { exact: true })]) {
          if (await loc.count()) { await loc.first().click({ timeout: 8000, ...opts }); say(`click: ${name}`); return; }
        }
        throw new Error(`No button or text "${name}" in the app`);
      },

      /** Put a narration clip on the soundtrack at the current moment. Waits for it to finish unless wait=false. */
      async narrate(file, { wait = true, gain = 1 } = {}) {
        const ms = await probeMs(file);
        audio.push({ kind: 'narration', tMs: videoMs(), file: rel(file), gain, playMs: null, lengthMs: ms });
        say(`narration: ${rel(file)} (${(ms / 1000).toFixed(2)}s)`);
        if (wait) await sleep(ms);
        return ms;
      },

      /** Play a clip into the app's fake microphone (the app hears it) and put it on the soundtrack. Resolves when the clip ends. */
      async amma(file, { gain = 1, micGain = 1, waitForMic = true } = {}) {
        const speech = await speechIn(file);
        if (!speech.likelyHeard) say(`WARNING ${rel(file)}: only ${speech.spanMs} ms of speech (first burst ${speech.firstRunMs} ms). The app's voice detector will probably drop it; use a longer line.`);
        if (waitForMic) await T.micReady();
        const b64 = fs.readFileSync(path.resolve(HERE, file)).toString('base64');
        const r = await appFrame().evaluate(([data, g]) => window.__amma(data, g), [b64, micGain]);
        audio.push({ kind: 'amma', tMs: r.startEpochMs - t0, file: rel(file), gain, playMs: null, lengthMs: r.durationMs });
        say(`amma spoke: ${rel(file)} (${(r.durationMs / 1000).toFixed(2)}s, mic context ${r.micState})`);
        return r.durationMs;
      },

      caption: () => appFrame().evaluate(() => document.querySelector('.caption')?.textContent ?? ''),
      orbState: () => appFrame().evaluate(() => document.querySelector('.orb-state')?.textContent ?? ''),

      /** Resolves with the new caption once it differs from `prev`, or null after the timeout. */
      async waitCaptionChange(prev, timeout = 15000) {
        const until = Date.now() + timeout;
        while (Date.now() < until) {
          const c = await T.caption();
          if (c && c !== prev) return c;
          await sleep(80);
        }
        return null;
      },

      /**
       * Resolves true once Saathi has stopped speaking and stayed quiet for settleMs.
       * Keep settleMs above 600: the app ignores the microphone for 600 ms after Saathi's last word.
       */
      async saathiIdle({ timeout = 30000, settleMs = 800 } = {}) {
        const until = Date.now() + timeout;
        let quietSince = 0;
        while (Date.now() < until) {
          const s = await appFrame().evaluate(() => ({ playing: window.__ttsPlaying || 0, orb: document.querySelector('.orb-state')?.textContent ?? '' }));
          if (s.playing === 0 && !/speaking|thinking/i.test(s.orb)) {
            quietSince ||= Date.now();
            if (Date.now() - quietSince >= settleMs) return true;
          } else quietSince = 0;
          await sleep(60);
        }
        say('saathiIdle timed out');
        return false;
      },

      /**
       * Resolves once the app will actually listen: Saathi is not speaking and her last word
       * ended at least `tailMs` ago (the app ignores the microphone for 600 ms after she stops).
       * T.amma() calls this itself.
       */
      async micReady({ timeout = 30000, tailMs = 720 } = {}) {
        const until = Date.now() + timeout;
        while (Date.now() < until) {
          const s = await appFrame().evaluate(() => ({ playing: window.__ttsPlaying || 0, orb: document.querySelector('.orb-state')?.textContent ?? '' }));
          const lastEnd = Math.max(0, ...[...tts.values()].map((r) => r.endEpochMs || 0));
          const open = [...tts.values()].some((r) => r.startEpochMs && !r.endEpochMs);
          if (s.playing === 0 && !open && !/speaking|thinking/i.test(s.orb)) {
            const wait = lastEnd + tailMs - Date.now();
            if (wait <= 0) return true;
            await sleep(Math.min(wait, 60));
          } else await sleep(60);
        }
        say('micReady timed out');
        return false;
      },

      /** Save a PNG of the stage page (Playwright page screenshot) to out/shots/<name>.png, for checking a layout. */
      async shot(name) {
        const file = path.join(outDir, 'shots', `${name}.png`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await page.screenshot({ path: file });
        say(`shot: ${rel(file)}`);
      },

      /** Take before an action; pass to T.reply() after it. */
      async snapshot() { return { caption: await T.caption(), tts: ttsStarted() }; },
      /** Waits for Saathi to start a new reply (caption changed or new speech began) and to finish it. Returns the caption. */
      async reply(snap, { timeout = 20000, settleMs = 400 } = {}) {
        const until = Date.now() + timeout;
        let began = false;
        while (Date.now() < until) {
          if (ttsStarted() > snap.tts || (await T.caption()) !== snap.caption) { began = true; break; }
          await sleep(60);
        }
        if (!began) say('reply: Saathi did not answer in time');
        await T.saathiIdle({ timeout, settleMs });
        const caption = await T.caption();
        say(`saathi: ${caption}`);
        return caption;
      },
      async ammaThenReply(file, opts = {}) { const snap = await T.snapshot(); await T.amma(file, opts); return T.reply(snap, opts); },
      async clickThenReply(name, opts = {}) { const snap = await T.snapshot(); await T.click(name); return T.reply(snap, opts); },

      /** Make a clip by asking the app's own /api/tts (same origin as the app; no keys in this script). */
      async makeClipViaAppTts(file, text, lang = 'hi-IN') {
        const abs = path.resolve(HERE, file);
        if (fs.existsSync(abs)) return;
        const b64 = await appFrame().evaluate(async ([t, l]) => {
          const res = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t, lang: l, slow: false }) });
          if (!res.ok) throw new Error('tts ' + res.status);
          const bytes = new Uint8Array(await res.arrayBuffer());
          let s = '';
          for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          return btoa(s);
        }, [text, lang]);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.from(b64, 'base64'));
        say(`made ${rel(file)}`);
      },
    };

    if (options.prepare) await options.prepare(T);
    // Measure every clip now so nothing but the timeline runs while filming.
    for (const f of audioFiles()) {
      const s = await speechIn(f);
      if (/[\\/]amma[\\/]/.test(f) && !s.likelyHeard) say(`WARNING ${rel(f)}: only ${s.spanMs} ms of speech; the app's voice detector will probably drop it`);
    }

    // ---- start filming: the page's screencast -> ffmpeg, at a steady 30 fps of wall time ----
    const cdp = await context.newCDPSession(page);
    let latest = null;
    let received = 0;
    let onFrame = null;
    cdp.on('Page.screencastFrame', (ev) => {
      latest = Buffer.from(ev.data, 'base64');
      received++;
      onFrame?.(latest);
      cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
    for (let i = 0; i < 100 && !latest; i++) await sleep(50);
    if (!latest) throw new Error('The page produced no screencast frames');

    // How late does a picture reach us after the page draws it? Flash a solid black screen (a
    // solid frame is a tiny JPEG, so its arrival is easy to spot) and time it. mix.mjs delays
    // the sound by this much so sound and picture line up.
    const normalSize = latest.length;
    const lags = [];
    for (let i = 0; i < 3; i++) {
      let seenAt = 0;
      onFrame = (buf) => { if (!seenAt && buf.length < Math.min(30_000, normalSize * 0.4)) seenAt = Date.now(); };
      const drawnAt = await page.evaluate(() => new Promise((resolve) => {
        const d = document.createElement('div');
        d.id = '__cal';
        d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000';
        document.body.append(d);
        requestAnimationFrame(() => resolve(Date.now()));
      }));
      for (let k = 0; k < 80 && !seenAt; k++) await sleep(10);
      onFrame = null;
      await page.evaluate(() => document.getElementById('__cal')?.remove());
      if (seenAt) lags.push(seenAt - drawnAt);
      await sleep(300);
    }
    lags.sort((a, b) => a - b);
    const screencastLagMs = lags.length ? Math.max(0, lags[Math.floor(lags.length / 2)]) : 0;
    say(`picture reaches the recorder ${screencastLagMs} ms after the page draws it (samples: ${lags.join(', ') || 'none'})`);

    ff = spawn(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(FPS), '-i', '-',
      '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS), rawPath], { stdio: ['pipe', 'ignore', 'pipe'] });
    ff.stderr.on('data', (d) => { ffLog += d.toString(); });
    ff.stdin.on('error', () => {});
    const ffDone = new Promise((resolve) => ff.on('close', resolve));

    let written = 0;
    let maxBacklog = 0;
    const pump = () => {
      if (!t0) t0 = Date.now();
      const due = Math.floor(((Date.now() - t0) * FPS) / 1000) + 1;
      while (written < due) { ff.stdin.write(latest); written++; }
      maxBacklog = Math.max(maxBacklog, ff.stdin.writableLength);
    };
    pump();
    ticker = setInterval(pump, 8);
    say(`recording started (${headed ? 'headed' : 'headless'} Chrome)`);

    let failure = null;
    try { await timeline(T); } catch (e) { failure = e; say(`TIMELINE FAILED: ${e.message}`); }

    await sleep(400);
    clearInterval(ticker);
    ticker = null;
    pump();
    await cdp.send('Page.stopScreencast').catch(() => {});
    ff.stdin.end();
    const code = await ffDone;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}: ${ffLog.slice(-600)}`);

    // ---- Saathi's clips and the event list for mix.mjs ----
    await sleep(300); // let the last tts-data events arrive
    let n = 0;
    for (const r of [...tts.values()].filter((x) => x.startEpochMs && x.data).sort((a, b) => a.startEpochMs - b.startEpochMs)) {
      if (r.startEpochMs < t0) continue; // spoken before filming began
      const file = path.join(ttsDir, `${String(n++).padStart(2, '0')}.wav`);
      fs.writeFileSync(file, r.data);
      const played = r.endEpochMs ? r.endEpochMs - r.startEpochMs : null;
      audio.push({ kind: 'saathi', tMs: r.startEpochMs - t0, file: rel(file), gain: 1, playMs: r.ended === false && played ? played : null, lengthMs: r.durationMs ?? played });
    }
    audio.sort((a, b) => a.tMs - b.tMs);
    const result = { fps: FPS, width: WIDTH, height: HEIGHT, frames: written, videoMs: Math.round((written * 1000) / FPS), screencastFrames: received, screencastLagMs, maxEncoderBacklogBytes: maxBacklog, headless: !headed, audio, heard, log };
    fs.writeFileSync(path.join(outDir, 'events.json'), JSON.stringify(result, null, 2));
    console.log(`\nraw video: ${rel(rawPath)}  ${(result.videoMs / 1000).toFixed(2)}s, ${written} frames (${received} distinct from the page)`);
    console.log(`events:    ${rel(path.join(outDir, 'events.json'))}  ${audio.length} audio clips, ${heard.length} speech-to-text results`);
    if (failure) throw failure;
    return result;
  } finally {
    if (ticker) clearInterval(ticker);
    if (ff && ff.exitCode === null) { try { ff.stdin.end(); } catch { /* already closed */ } }
    await browser.close().catch(() => {});
    server.close();
  }
}

// ---- command line: node record.mjs <timeline.mjs> [--out out] ----
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args[outAt + 1] : 'out';
  const file = args.find((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1));
  if (!file) { console.error('Usage: node record.mjs <timeline.mjs> [--out out]'); process.exit(2); }
  const mod = await import(pathToFileURL(path.resolve(process.cwd(), file)).href);
  try {
    await record(mod.default, { out, prepare: mod.prepare });
  } catch (e) {
    console.error(`\nRecording failed: ${e.stack || e.message}`);
    process.exit(1);
  }
}
