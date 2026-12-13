import { meter, type Rates } from './logic/meter';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { AGENT_TIMEOUT_MS, type LlmCall, type LlmResponse } from './logic/deliberate';
import { CloudSync } from './logic/cloudSync';
import { Saathi } from './logic/engine';
import { familyBrief, FamilyBriefSender } from './logic/familyBrief';
import { forgetStoredPhotos } from './logic/photoApi';
import type { PoliceCall, PoliceResponse } from './logic/police';
import type { PhoneCall, PhoneResult } from './logic/phone';
import { Db } from './store/db';
import { blankTables, demoTables } from './store/seed';
import { ListeningLoop } from './voice/listeningLoop';
import { Speaker } from './voice/speaker';
import { playRing } from './voice/tone';

/**
 * The demo panel's "unplug the AI" switch: every AI call fails at once, as if the provider were down,
 * so anyone can see that Saathi keeps working on its rules and fixed lines.
 */
const plug = { aiOff: false };
/** The voice setting, sent with each AI request so the server can make the first sentences' audio ahead. */
let currentVoice: 'female' | 'male' = 'female';
const rememberVoice = (voice: 'female' | 'male' | undefined) => { currentVoice = voice === 'male' ? 'male' : 'female'; };

const askAi: LlmCall = async (request, opts) => {
  if (plug.aiOff) return { status: 'error' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts?.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...request, tts: { voice: currentVoice } }), signal: controller.signal,
    });
    if (!res.ok) return { status: 'error' };
    const body = (await res.json()) as LlmResponse;
    if (body.usage) meter.record(body.usage);
    return body;
  } finally {
    clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onAbort);
  }
};

/** The second AI that checks risky wording. The engine applies its own short timeout. */
const policeAi: PoliceCall = async (request, opts) => {
  if (plug.aiOff) return { status: 'error' };
  const res = await fetch('/api/police', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: opts?.signal,
  });
  return res.ok ? ((await res.json()) as PoliceResponse) : { status: 'error' };
};

/**
 * Asks the server to ring someone. It holds the numbers; the browser sends the role, her name and,
 * in an emergency, the details Saathi tells them on the call.
 */
const phoneVia = (voice: () => 'female' | 'male' | undefined): PhoneCall => async (role, name, brief) => {
  const res = await fetch('/api/call', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role, name, voice: voice() === 'male' ? 'male' : 'female', ...(brief ? { brief } : {}) }),
  });
  return res.ok ? ((await res.json()) as { status: PhoneResult }).status : 'error';
};

function create(onChange: () => void) {
  // A first visit starts with nothing registered; the demo loads the sample data on request.
  const db = new Db(window.localStorage, blankTables);
  const speaker = new Speaker({ onSpoken: (chars) => meter.record({ spokenChars: chars }) });
  const phone = phoneVia(() => saathi.p.settings.voice);
  const saathi = new Saathi(db, { say: (t, o) => speaker.say(t, o), stop: () => speaker.cancel(true) }, Date.now, askAi, { police: policeAi, phone, fastClearAnswers: false });
  const loop = new ListeningLoop(speaker, saathi, onChange);
  // The family's encrypted copy on the server (only when the server has a database).
  const cloud = new CloudSync({ db, storage: window.localStorage, onChange, onReplaced: () => { saathi.forget(); meter.clear(); onChange(); } });
  return { db, speaker, saathi, loop, cloud };
}

/** Builds the app once, ticks the clock and re-renders when anything changes. */
/** How long the AI may be silent before she hears that Saathi is still with her. Most replies arrive in 1 to 2 seconds, so this is heard only when one is slow. */
const WAITING_AFTER_MS = 2500;
/** A short line that promises nothing and answers nothing. No Kannada line: that wording is not reviewed. */
export function waitingLine(lang: string): { text: string; lang: 'hi-IN' | 'en-IN' } | null {
  if (lang === 'hi-IN') return { text: 'एक पल।', lang: 'hi-IN' };
  if (lang === 'en-IN') return { text: 'One moment.', lang: 'en-IN' };
  return null;
}

export function useSaathi() {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const app = useMemo(() => create(bump), []);
  const [voiceOn, setVoiceOn] = useState(false);
  const [rates, setRates] = useState<Rates | null>(null);
  const [aiOff, setAiOff] = useState(plug.aiOff);
  const unplugAi = (off: boolean) => { plug.aiOff = off; setAiOff(off); };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const started = Date.now();
    const DELAYS = [2000, 4000, 8000];
    // The first words wait a moment for this answer, so they are not spoken in the browser's voice.
    app.speaker.awaitServer();
    const load = (attempt: number) => fetch('/api/health')
      .then((r) => r.json() as Promise<{
        llm: 'key_set' | 'key_not_set';
        llmProvider?: 'openai' | 'anthropic' | 'azure' | null;
        stt?: 'ok' | 'off';
        sttModel?: string;
        sttEngine?: 'sarvam' | 'whisper' | 'browser';
        sttStream?: boolean;
        tts?: 'sarvam' | 'browser';
        ttsEngine?: 'sarvam' | 'browser';
        rates?: Rates | null;
        calls?: boolean;
        cloud?: boolean;
      }>)
      .then((h) => {
        if (stopped) return;
        app.saathi.aiStatus = h.llm;
        setRates(h.rates ?? null);
        app.saathi.callsReady = h.calls === true;
        app.cloud.available = h.cloud === true;
        app.cloud.start();
        app.saathi.aiProvider = h.llmProvider ?? null;
        app.speaker.setServerTts(h.ttsEngine === 'sarvam' || h.tts === 'sarvam');
        // Sarvam or local Whisper if available; otherwise the browser's own speech recognition.
        if (h.stt === 'ok') {
          app.loop.recognizer.model = h.sttModel ?? '';
          app.loop.recognizer.setEngine(h.sttEngine === 'sarvam' ? 'sarvam' : 'whisper');
          app.loop.recognizer.streaming = h.sttEngine === 'sarvam' && Boolean(h.sttStream);
        }
        bump();
      })
      .catch(() => {
        // A cold server may still be starting: try again with a growing pause, for about three minutes.
        if (stopped || Date.now() - started > 180000) return;
        timer = setTimeout(() => load(attempt + 1), DELAYS[attempt] ?? 15000);
      });
    load(0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [app]);

  useEffect(() => {
    const unsubscribe = [app.db.subscribe(bump), app.saathi.subscribe(bump)];
    const timer = setInterval(() => {
      app.saathi.tick();
      app.loop.recognizer.lang = app.saathi.p.elder.language;
      app.loop.recognizer.detect = app.saathi.p.settings.detectSpokenLanguage === true;
      app.speaker.setVoice(app.saathi.p.settings.voice);
      rememberVoice(app.saathi.p.settings.voice);
      bump();
    }, 1000);
    return () => { unsubscribe.forEach((u) => u()); clearInterval(timer); app.cloud.dispose(); };
  }, [app]);

  // Today's dose record goes to the server when it changes, so a family member who phones Saathi can be told.
  const briefSender = useMemo(() => new FamilyBriefSender((b) => {
    void fetch('/api/family-brief', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).catch(() => undefined);
  }), []);
  useEffect(() => {
    if (!app.saathi.callsReady) return;
    briefSender.offer({ ...familyBrief(app.saathi.p, app.db.get('dose'), app.saathi.now()), voice: app.saathi.p.settings.voice === 'male' ? 'male' : 'female' }, Date.now());
  }, [app, version, briefSender]);

  // After every render the mic and the silence timer follow the brain's state.
  useEffect(() => { app.loop.refresh(); }, [app, version, voiceOn]);

  // While the AI is still working on a reply she hears "one moment" and is not left in silence.
  // It is a sound of attention, never an answer, and it is not said in an emergency or in Kannada.
  const thinking = app.saathi.thinking;
  useEffect(() => {
    if (!thinking || !voiceOn) return;
    const timer = setTimeout(() => {
      const line = waitingLine(app.saathi.p.elder.language);
      if (line && app.saathi.thinking && !app.speaker.speaking && app.saathi.alertLevel !== 'emergency' && !app.saathi.care.phase) app.speaker.say(line.text, { lang: line.lang });
    }, WAITING_AFTER_MS);
    return () => clearTimeout(timer);
  }, [app, thinking, voiceOn]);

  const ringing = app.saathi.ringing;
  useEffect(() => {
    if (!ringing) return;
    playRing();
    const timer = setInterval(playRing, 2000);
    return () => clearInterval(timer);
  }, [ringing]);

  const enableVoice = () => {
    app.loop.enable();
    app.speaker.setVoice(app.saathi.p.settings.voice);
    rememberVoice(app.saathi.p.settings.voice);
    const waiting = waitingLine(app.saathi.p.elder.language);
    app.speaker.prime([...app.saathi.urgentLines(), ...(waiting ? [waiting] : [])]);
    if (!voiceOn && !app.saathi.call) {
      app.saathi.greetOnVoiceEnable();
    }
    setVoiceOn(true);
  };
  const replaceData = (tables: ReturnType<typeof demoTables>) => {
    // Sample data or a new registration must never overwrite the family's saved copy.
    if (app.cloud.on) void app.cloud.turnOff(false);
    // English chosen on the switch survives the new data (Hindi is already the default).
    const english = app.saathi.p.elder.language === 'en-IN';
    app.saathi.forget();
    meter.clear();
    if (english) {
      const { elder, settings } = tables.protected_item;
      tables.protected_item = { ...tables.protected_item, elder: { ...elder, language: 'en-IN' }, settings: { ...settings, followLanguage: false } };
    }
    app.db.replaceAll(tables);
    bump();
  };
  const loadDemo = () => replaceData(demoTables(Date.now(), app.saathi.p.elder.language === 'en-IN' ? 'en-IN' : 'hi-IN'));
  const startFresh = () => {
    // Clearing everything includes the original pictures kept on the server.
    void forgetStoredPhotos(app.db.get('image').length > 0);
    replaceData(blankTables());
  };
  return { ...app, voiceOn, enableVoice, version, loadDemo, startFresh, rates, aiOff, unplugAi };
}
export type App = ReturnType<typeof useSaathi>;
