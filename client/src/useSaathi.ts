import { useEffect, useMemo, useReducer, useState } from 'react';
import { AGENT_TIMEOUT_MS, type LlmCall, type LlmResponse } from './logic/deliberate';
import { Saathi } from './logic/engine';
import type { PoliceCall, PoliceResponse } from './logic/police';
import { Db } from './store/db';
import { blankTables, demoTables } from './store/seed';
import { ListeningLoop } from './voice/listeningLoop';
import { Speaker } from './voice/speaker';
import { playRing } from './voice/tone';

const askAi: LlmCall = async (request, opts) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  opts?.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: controller.signal,
    });
    return res.ok ? ((await res.json()) as LlmResponse) : { status: 'error' };
  } finally {
    clearTimeout(timer);
    opts?.signal?.removeEventListener('abort', onAbort);
  }
};

/** The second AI that checks risky wording. The engine applies its own short timeout. */
const policeAi: PoliceCall = async (request, opts) => {
  const res = await fetch('/api/police', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: opts?.signal,
  });
  return res.ok ? ((await res.json()) as PoliceResponse) : { status: 'error' };
};

function create(onChange: () => void) {
  // A first visit starts with nothing registered; the demo loads the sample data on request.
  const db = new Db(window.localStorage, blankTables);
  const speaker = new Speaker();
  const saathi = new Saathi(db, { say: (t, o) => speaker.say(t, o), stop: () => speaker.cancel(true) }, Date.now, askAi, { police: policeAi });
  const loop = new ListeningLoop(speaker, saathi, onChange);
  return { db, speaker, saathi, loop };
}

/** Builds the app once, ticks the clock and re-renders when anything changes. */
export function useSaathi() {
  const [version, bump] = useReducer((n: number) => n + 1, 0);
  const app = useMemo(() => create(bump), []);
  const [voiceOn, setVoiceOn] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<{
        llm: 'key_set' | 'key_not_set';
        llmProvider?: 'openai' | 'anthropic' | 'azure' | null;
        stt?: 'ok' | 'off';
        sttModel?: string;
        sttEngine?: 'sarvam' | 'whisper' | 'browser';
        tts?: 'sarvam' | 'browser';
        ttsEngine?: 'sarvam' | 'browser';
      }>)
      .then((h) => {
        app.saathi.aiStatus = h.llm;
        app.saathi.aiProvider = h.llmProvider ?? null;
        app.speaker.setServerTts(h.ttsEngine === 'sarvam' || h.tts === 'sarvam');
        // Sarvam or local Whisper if available; otherwise the browser's own speech recognition.
        if (h.stt === 'ok') {
          app.loop.recognizer.model = h.sttModel ?? '';
          app.loop.recognizer.setEngine(h.sttEngine === 'sarvam' ? 'sarvam' : 'whisper');
        }
        bump();
      })
      .catch(() => {});
  }, [app]);

  useEffect(() => {
    const unsubscribe = [app.db.subscribe(bump), app.saathi.subscribe(bump)];
    const timer = setInterval(() => {
      app.saathi.tick();
      app.loop.recognizer.lang = app.saathi.p.elder.language;
      bump();
    }, 1000);
    return () => { unsubscribe.forEach((u) => u()); clearInterval(timer); };
  }, [app]);

  // After every render the mic and the silence timer follow the brain's state.
  useEffect(() => { app.loop.refresh(); }, [app, version, voiceOn]);

  const ringing = app.saathi.ringing;
  useEffect(() => {
    if (!ringing) return;
    playRing();
    const timer = setInterval(playRing, 2000);
    return () => clearInterval(timer);
  }, [ringing]);

  const enableVoice = () => {
    app.loop.enable();
    if (!voiceOn && !app.saathi.call) {
      app.saathi.greetOnVoiceEnable();
    }
    setVoiceOn(true);
  };
  const replaceData = (tables: ReturnType<typeof demoTables>) => {
    app.saathi.forget();
    app.db.replaceAll(tables);
    bump();
  };
  const loadDemo = () => replaceData(demoTables());
  const startFresh = () => replaceData(blankTables());
  return { ...app, voiceOn, enableVoice, version, loadDemo, startFresh };
}
export type App = ReturnType<typeof useSaathi>;
