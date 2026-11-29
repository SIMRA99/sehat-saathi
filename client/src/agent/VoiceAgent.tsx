import { useState } from 'react';
import { readImage } from '../elder/image';
import SafetyPanel from '../elder/SafetyPanel';
import { BrandMark, CameraIcon, ClockIcon, CloseIcon, KeyboardIcon, MenuIcon, MicIcon, PhoneIcon } from '../icons';
import { FINAL_STATES } from '../logic/doseCall';
import { clockText, MINUTE } from '../logic/time';
import type { Decision } from '../store/types';
import type { App } from '../useSaathi';

export type OrbState = 'idle' | 'listening' | 'speaking' | 'thinking' | 'ringing' | 'emergency';
type View = 'family' | 'report' | 'new';

const LABEL: Record<OrbState, [string, string, string]> = {
  idle: ['Aaram', 'Resting', 'ವಿಶ್ರಾಂತಿ'],
  listening: ['Sun rahi hoon…', 'Listening…', 'ಕೇಳಿಸಿಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…'],
  speaking: ['Bol rahi hoon', 'Speaking', 'ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ'],
  thinking: ['Soch rahi hoon…', 'Thinking…', 'ಯೋಚಿಸುತ್ತಿದ್ದೇನೆ…'],
  ringing: ['Dawai ka samay', 'Medicine time', 'ಮಾತ್ರೆಯ ಸಮಯ'],
  emergency: ['Madad aa rahi hai', 'Help is coming', 'ಸಹಾಯ ಬರುತ್ತಿದೆ'],
};

/** The parts of Saathi's brain, lit by the decision it made last. */
const BRAIN = [
  { key: 'reflex', label: 'Reflex', hint: 'Distress, instantly, no AI' },
  { key: 'habit', label: 'Habit', hint: 'Dose replies, by rules' },
  { key: 'memory', label: 'Memory', hint: 'Her routine and her names for medicines' },
  { key: 'safety', label: 'Safety', hint: 'Guardrail checks before anything is said' },
  { key: 'deliberate', label: 'Reasoning', hint: 'AI agent with tool calling (when key is set)' },
  { key: 'family', label: 'Family', hint: 'Asks the family whenever unsure' },
] as const;
const MEMORY_INTENTS = new Set(['REMINDER', 'ROUTINE_SHIFT', 'BELIEF_CHECK', 'CONSOLIDATION', 'CORRECTION', 'MEDICINE_NAME', 'ALLOWED_FOODS', 'BP_READING', 'FAMILY_HEALTH_EDIT', 'HEALTH_CHANGE_PROPOSED', 'AI_PHOTO_SUGGESTION']);

function activeParts(d: Decision | undefined, thinking: boolean): Set<string> {
  const on = new Set<string>(thinking ? ['deliberate'] : []);
  if (!d) return on;
  on.add(d.route);
  if (d.guardrails.length) on.add('safety');
  if (MEMORY_INTENTS.has(d.intent)) on.add('memory');
  if (d.contacted.length || d.intent.startsWith('CONSULT') || d.intent === 'ASK_FAMILY' || d.intent === 'FAMILY_ANSWER') on.add('family');
  return on;
}

export default function VoiceAgent({ app, onNavigate }: { app: App; onNavigate(view: View): void }) {
  const { saathi, speaker, loop, db } = app;
  const [menu, setMenu] = useState(false);
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const [photoError, setPhotoError] = useState('');
  const p = saathi.p;
  const en = p.elder.language === 'en-IN';
  const kn = p.elder.language === 'kn-IN';
  const labelIndex = en ? 1 : kn ? 2 : 0;
  const level = saathi.alertLevel;
  const orb: OrbState = level === 'emergency' ? 'emergency' : saathi.ringing ? 'ringing' : speaker.speaking ? 'speaking'
    : saathi.thinking ? 'thinking' : app.voiceOn && (loop.micStatus === 'listening' || saathi.awaiting()) ? 'listening' : 'idle';
  const busy = !!saathi.call || !!saathi.question || !!saathi.care.phase;
  const asking = saathi.call?.state === 'STOCK_ASK' && p.elder.canTakePhotos;
  const photos = db.get('photo');
  const activeDoses = saathi.call && !FINAL_STATES.includes(saathi.call.state)
    ? (saathi.ringing ? saathi.call.doses : [saathi.call.doses[saathi.call.index]].filter(Boolean))
    : [];
  const dosePhotos = activeDoses
    .map((d) => {
      const med = p.medicines.find((m) => m.id === d.medicineId);
      const photo = med?.photoId ? photos.find((ph) => ph.id === med.photoId) : undefined;
      return med && photo ? { doseId: d.doseId, name: med.name, description: d.name, dataUrl: photo.dataUrl } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const open = db.get('consult').filter((c) => c.status === 'open').length;
  const last = db.get('decision').at(-1);
  const recent = last && saathi.now() - last.ts < 3 * MINUTE ? last : undefined;
  const lit = activeParts(recent, saathi.thinking);
  const line = saathi.ringing
    ? (en ? `Medicine time, ${p.elder.addressAs}.` : kn ? `ಮಾತ್ರೆಯ ಸಮಯ, ${p.elder.addressAs}.` : `Dawai ka samay, ${p.elder.addressAs}.`)
    : saathi.lastLine || (kn ? `ನಮಸ್ಕಾರ ${p.elder.addressAs}.` : `Namaste ${p.elder.addressAs}.`);
  const orbClickable = !app.voiceOn || saathi.ringing;
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    saathi.hear({ text: text.trim(), confidence: 1, alternatives: [text.trim()], source: 'typed' });
    setText('');
    loop.hold(false);
  };

  return (
    <div className={`agent level-${level}`}>
      <header className="agent-top">
        <span className="brand"><BrandMark className="icon" /> Sehat Saathi</span>
        <span className="clock"><ClockIcon /> {clockText(saathi.now())}</span>
        <button className="family-nav-btn" onClick={() => onNavigate('family')}>
          <span>Family dashboard</span>
          {open > 0 && <span className="badge inline">{open}</span>}
        </button>
        <button className="icon-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <MenuIcon />{open > 0 && <span className="badge">{open}</span>}
        </button>
        {menu && (
          <nav className="menu" aria-label="Navigation" onClick={() => setMenu(false)}>
            <button onClick={() => onNavigate('family')}>
              <span>Family dashboard</span>
              {open > 0 && <span className="badge inline">{open} to answer</span>}
            </button>
            <button onClick={() => onNavigate('report')}><span>Monthly report</span></button>
            <button onClick={() => onNavigate('new')}><span>Register someone new</span></button>
          </nav>
        )}
      </header>

      <div className="agent-alerts"><SafetyPanel app={app} family={false} /></div>

      <main className="agent-center">
        <button
          className={`orb ${orb} ${orbClickable ? 'clickable' : ''}`}
          aria-label={app.voiceOn ? LABEL[orb][1] : 'Start Saathi'}
          onClick={() => { if (!app.voiceOn) app.enableVoice(); else if (saathi.ringing) saathi.answer(); }}
        >
          <i /><i /><i /><span className="ripple" /><span className="ripple two" />
        </button>
        <p className={`orb-state ${orb}`}>
          <span className="state-dot" aria-hidden="true" />
          {app.voiceOn || orb === 'ringing' || orb === 'emergency' ? LABEL[orb][labelIndex] : en ? 'Tap to start' : kn ? 'ಪ್ರಾರಂಭಿಸಲು ಒತ್ತಿರಿ' : 'Shuru karne ke liye dabaiye'}
        </p>
        <div className="caption-box">
          <p className={`caption ${line.length > 140 ? 'long' : ''}`} aria-live="polite">{line}</p>
          <p className="heard">{loop.interim ? `“${loop.interim}”` : saathi.note}</p>
        </div>

        {dosePhotos.length > 0 && (
          <div className="dose-photos" aria-label="Medicine photo">
            {dosePhotos.map((dp) => (
              <figure key={dp.doseId} className="dose-photo">
                <img src={dp.dataUrl} alt={`${dp.name}: ${dp.description}`} />
                <figcaption>{dp.name} · {dp.description}</figcaption>
              </figure>
            ))}
          </div>
        )}

        {asking && (
          <>
            <label className="photo-ask">
              <CameraIcon /> {en ? 'Photo of the strip' : kn ? 'ಮಾತ್ರೆ ಪಟ್ಟಿಯ ಫೋಟೋ' : 'Strip ki photo'}
              <input
                className="sr-only"
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  setPhotoError('');
                  if (f) readImage(f).then((d) => saathi.stripPhoto(d)).catch(() => setPhotoError(en ? 'Could not read that photo. Please try again.' : kn ? 'ಫೋಟೋ ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.' : 'Photo padha nahi gaya. Dobara koshish karein.'));
                }}
              />
            </label>
            {photoError && <p className="pill warn" role="alert">{photoError}</p>}
          </>
        )}

        <footer className="controls">
          {saathi.ringing ? (
            <>
              <button className="action-primary answer" aria-label="Answer" onClick={() => { app.enableVoice(); saathi.answer(); }}>
                <PhoneIcon /><span>{en ? 'Answer' : kn ? 'ಉತ್ತರಿಸಿ' : 'Uthaiye'}</span>
              </button>
              <div className="controls-secondary">
                <button className="action-secondary end" aria-label="End" onClick={() => saathi.end()}>
                  <CloseIcon /><span>{en ? 'Later' : kn ? 'ಆಮೇಲೆ' : 'Baad mein'}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className={`action-primary ${app.voiceOn && loop.micStatus === 'listening' ? 'live' : ''}`}
                aria-label="Talk to Saathi"
                onClick={() => { if (!app.voiceOn || loop.micStatus === 'blocked') app.enableVoice(); else saathi.answer(); }}
              >
                <MicIcon /><span>{app.voiceOn ? (en ? 'Talk' : kn ? 'ಮಾತನಾಡಿ' : 'Baat karein') : (en ? 'Start' : kn ? 'ಪ್ರಾರಂಭಿಸಿ' : 'Shuru')}</span>
              </button>
              <div className="controls-secondary">
                <button className="action-secondary" aria-label="Type instead" aria-pressed={typing} onClick={() => setTyping(!typing)}>
                  <KeyboardIcon /><span>{en ? 'Type' : kn ? 'ಟೈಪ್ ಮಾಡಿ' : 'Likhein'}</span>
                </button>
                <button className="action-secondary end" aria-label="End" disabled={!busy && !saathi.lastLine} onClick={() => saathi.end()}>
                  <CloseIcon /><span>{en ? 'End' : kn ? 'ಮುಗಿಸಿ' : 'Band'}</span>
                </button>
              </div>
            </>
          )}
        </footer>

        {typing && (
          <form className="type-bar" onSubmit={send}>
            <input
              autoFocus
              value={text}
              aria-label="Type what they say"
              placeholder={en ? 'e.g. yes, I took it' : kn ? 'ಉದಾ: ಹೌದು, ತೆಗೆದುಕೊಂಡೆ' : 'jaise: haan le li'}
              onChange={(e) => { setText(e.target.value); loop.hold(!!e.target.value); }}
              onBlur={() => loop.hold(false)}
            />
            <button className="primary" type="submit">{en ? 'Send' : kn ? 'ಕಳುಹಿಸಿ' : 'Bhejiye'}</button>
          </form>
        )}

        <section className="brain" aria-label="How Saathi decided">
          <div className="brain-nodes">
            {BRAIN.map((b) => <span key={b.key} className={`node ${lit.has(b.key) ? 'on' : ''} ${b.key}`} title={b.hint}><i />{b.label}</span>)}
          </div>
          <p className="brain-why">{recent ? `${recent.intent.replace(/_/g, ' ').toLowerCase()} · ${recent.chosen}` : 'Waiting. Say “Saathi” or “beta” to talk.'}</p>
        </section>

        <div className="agent-hints">
          {loop.micStatus === 'blocked' && <p className="pill warn">Microphone blocked: allow it in the address bar, then tap Talk.</p>}
          {loop.micStatus === 'network' && (
            <p className="pill warn">
              {loop.recognizer.engine === 'sarvam'
                ? 'Can’t reach the server speech service.'
                : loop.recognizer.engine === 'whisper'
                  ? 'Can’t reach the local Whisper service. Is it running?'
                  : 'Voice can’t reach the browser’s speech service.'} Typing still works.
            </p>
          )}
          {!loop.recognizer.supported && <p className="pill warn">This browser can’t use the microphone. Typing works here.</p>}
          <p className="pill">
            {loop.recognizer.engine === 'sarvam'
              ? `Voice: Sarvam AI (${loop.recognizer.model || 'saaras:v4'})`
              : loop.recognizer.engine === 'whisper'
                ? `Voice: Whisper ${loop.recognizer.model} on this computer`
                : 'Voice: browser speech service (start local Whisper or add Sarvam key for any browser)'}
          </p>
          {saathi.aiStatus === 'key_not_set' && <p className="pill">Conversation and dose replies use scripted rules (no AI key set).</p>}
        </div>
      </main>
    </div>
  );
}
