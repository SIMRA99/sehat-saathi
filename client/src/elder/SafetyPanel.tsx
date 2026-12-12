import { AlertIcon, PhoneIcon } from '../icons';
import { SELF_HARM } from '../logic/distress';
import { clockText } from '../logic/time';
import type { App } from '../useSaathi';
import EmergencyReportCard from './EmergencyReportCard';

const LEVEL_TEXT = {
  'en-IN': { watch: 'Watch: Saathi has asked the family to check in.', emergency: (f: string) => `EMERGENCY: Saathi has sent the details to ${f}.`, call: 'Call' },
  'hi-IN': { watch: 'ध्यान दें: साथी ने परिवार से हाल पूछने को कहा है।', emergency: (f: string) => `आपातकाल: साथी ने ${f} को आपकी जानकारी भेज दी है।`, call: 'फ़ोन करें' },
  'kn-IN': { watch: 'ಎಚ್ಚರಿಕೆ: ಕುಟುಂಬದವರನ್ನು ವಿಚಾರಿಸಲು ಕೇಳಲಾಗಿದೆ.', emergency: (f: string) => `ತುರ್ತು ಪರಿಸ್ಥಿತಿ: ಸಾಥಿ ನಿಮ್ಮ ವಿವರಗಳನ್ನು ${f} ಅವರಿಗೆ ಕಳುಹಿಸಿದೆ.`, call: 'ಕರೆ ಮಾಡಿ' },
} as const;
/** On the family's screen the emergency line tells them what to do. */
const FAMILY_EMERGENCY = 'EMERGENCY: please call her now, or 108 / 112.';

const CALL_STATE = { ok: 'call placed', error: 'call failed', already_calling: 'already being called' } as const;

/** Alert level and on-screen call cards, shown on both tabs. The red buttons open the phone's dialler. */
export default function SafetyPanel({ app, family }: { app: App; family: boolean }) {
  const { alertLevel, callCards, emergencyReport } = app.db.get('state');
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
          <span className="level-msg"><AlertIcon /> <span>{alertLevel === 'emergency' ? (family ? FAMILY_EMERGENCY : text.emergency(contact.name)) : text.watch}</span></span>
          {/* Her screen does not ask her to dial: Saathi has already sent her details. The family gets the buttons. */}
          {alertLevel === 'emergency' && family && (
            <span className="dial no-print">
              {familyPhone && <a href={`tel:${familyPhone}`}>{text.call} {contact.name}</a>}
              {numbers.map((n) => <a key={n} href={`tel:${n}`}>{text.call} {n}</a>)}
            </span>
          )}
          {family && <button className="no-print" onClick={() => app.saathi.resolveEmergency()}>Mark resolved</button>}
        </div>
      )}
      {alertLevel === 'emergency' && emergencyReport && <EmergencyReportCard report={emergencyReport} />}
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
