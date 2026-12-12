import { AlertIcon, PhoneIcon } from '../icons';
import { SELF_HARM } from '../logic/distress';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';

const LEVEL_TEXT = {
  'en-IN': { watch: 'Watch: Saathi has asked the family to check in.', emergency: 'EMERGENCY: call 108 or 112 now.', call: 'Call' },
  'hi-IN': { watch: 'ध्यान दें: साथी ने परिवार से हाल पूछने को कहा है।', emergency: 'आपातकाल: अभी 108 या 112 पर फ़ोन कीजिए।', call: 'फ़ोन करें' },
  'kn-IN': { watch: 'ಎಚ್ಚರಿಕೆ: ಕುಟುಂಬದವರನ್ನು ವಿಚಾರಿಸಲು ಕೇಳಲಾಗಿದೆ.', emergency: 'ತುರ್ತು ಪರಿಸ್ಥಿತಿ: ಈಗಲೇ 108 ಅಥವಾ 112 ಗೆ ಕರೆ ಮಾಡಿ.', call: 'ಕರೆ ಮಾಡಿ' },
} as const;

const CALL_STATE = { ok: 'call placed', error: 'call failed', already_calling: 'already being called' } as const;

/** Alert level and on-screen call cards, shown on both tabs. The red buttons open the phone's dialler. */
export default function SafetyPanel({ app, family }: { app: App; family: boolean }) {
  const { alertLevel, callCards } = app.db.get('state');
  const text = LEVEL_TEXT[family ? 'en-IN' : app.saathi.lang];
  // Thoughts of self-harm get the mental health line as well.
  const latest = app.db.get('alert').filter((a) => a.severity === 'emergency').at(-1);
  const numbers = latest?.title.includes(SELF_HARM) ? ['112', '14416', '108'] : ['112', '108'];
  const contact = app.saathi.p.contacts.family;
  const familyPhone = contact.phone.replace(/[^\d+]/g, '');
  return (
    <div aria-live="assertive">
      {alertLevel !== 'calm' && (
        <div className={`banner level ${alertLevel === 'emergency' ? 'danger' : 'warn'}`}>
          <span className="level-msg"><AlertIcon /> <span>{text[alertLevel]}</span></span>
          {alertLevel === 'emergency' && (
            <span className="dial no-print">
              {familyPhone && <a href={`tel:${familyPhone}`}>{text.call} {contact.name}</a>}
              {numbers.map((n) => <a key={n} href={`tel:${n}`}>{text.call} {n}</a>)}
            </span>
          )}
          {family && <button className="no-print" onClick={() => app.saathi.resolveEmergency()}>Mark resolved</button>}
        </div>
      )}
      {callCards.map((c) => (
        <details key={c.id} className="call-card">
          <summary>
            <PhoneIcon className="icon" />
            <strong>{c.name}</strong>
            <span className="muted">{c.result ? CALL_STATE[c.result] : 'on screen only'}</span>
          </summary>
          <p className="muted">{c.relation} · {c.phone} · {clockText(c.ts)}</p>
          <p className="call-script">{c.script}</p>
        </details>
      ))}
    </div>
  );
}
