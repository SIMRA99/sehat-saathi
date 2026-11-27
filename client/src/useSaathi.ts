import { useEffect, useMemo, useReducer, useState } from 'react';
import type { LlmCall, LlmResponse } from './logic/deliberate';
import { Saathi } from './logic/engine';
import { Db } from './store/db';
import { seedTables } from './store/seed';
import { ListeningLoop } from './voice/listeningLoop';
import { Speaker } from './voice/speaker';
import { playRing } from './voice/tone';

const askAi: LlmCall = async (request) => {
  const res = await fetch('/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(9000),
  });
  return res.ok ? ((await res.json()) as LlmResponse) : { status: 'error' };
};

function create(onChange: () => void) {
  const db = new Db(window.localStorage, seedTables);
  const speaker = new Speaker();
  const saathi = new Saathi(db, { say: (t, o) => speaker.say(t, o), stop: () => speaker.cancel(true) }, Date.now, askAi);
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
      .then((r) => r.json() as Promise<{ llm: 'key_set' | 'key_not_set' }>)
      .then((h) => { app.saathi.aiStatus = h.llm; bump(); })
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
    if (!voiceOn && !app.saathi.call) app.speaker.say(`Namaste ${app.saathi.p.elder.addressAs}.`);
    setVoiceOn(true);
  };
  return { ...app, voiceOn, enableVoice, version };
}
export type App = ReturnType<typeof useSaathi>;
