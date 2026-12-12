import { useEffect, useState } from 'react';
import { CameraIcon } from '../icons';
import { photoAck } from '../logic/photoMemory';
import { getPhotoStatus, givePhotoConsent, hasPhotoConsent, processPhoto, type ImagePrep, type PhotoStatus } from '../logic/photoApi';
import type { ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';
import { readImage } from './image';
import WebcamCapture from './WebcamCapture';

const PROVIDER_NAME = { openai: 'OpenAI', anthropic: 'Anthropic', azure: 'Azure OpenAI' } as const;

const browserPrep: ImagePrep = {
  preview: (file) => readImage(file, 1400),
  original: async (file, maxBytes) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= maxBytes) return file;
    // Another format, or too big: keep a large JPEG copy instead.
    const [, base64] = (await readImage(file, 3000)).split(',');
    return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' });
  },
};

export function usePhotoStatus(): PhotoStatus | null {
  const [status, setStatus] = useState<PhotoStatus | null>(null);
  useEffect(() => {
    let live = true;
    void getPhotoStatus().then((s) => { if (live) setStatus(s); });
    return () => { live = false; };
  }, []);
  return status;
}

const text = (language: ProtectedItem['elder']['language'], hi: string, en: string, kn: string) => (language === 'en-IN' ? en : language === 'kn-IN' ? kn : hi);

/** Says where the picture is kept and which AI company sees it, before the first one is sent. */
function consentNotice(status: PhotoStatus, language: ProtectedItem['elder']['language']): string {
  const who = status.ai === 'on' && status.provider ? PROVIDER_NAME[status.provider] : null;
  return text(
    language,
    `आपकी चुनी हुई फ़ोटो इस ऐप के सर्वर पर संभालकर रखी जाएगी, जब तक घरवाले उसे मिटा न दें। ${who ? `उसे पढ़ने के लिए ${who} (AI कंपनी) को भेजा जाएगा।` : 'कोई AI उसे नहीं पढ़ेगा।'} क्या ठीक है?`,
    `The photo you choose is kept on this app's server until the family deletes it. ${who ? `A copy is sent to ${who} (an AI company) to read it.` : 'No AI will read it.'} Is that all right?`,
    `ನೀವು ಆಯ್ಕೆ ಮಾಡಿದ ಫೋಟೋ ಈ ಆ್ಯಪ್‌ನ ಸರ್ವರ್‌ನಲ್ಲಿ, ಮನೆಯವರು ಅಳಿಸುವವರೆಗೆ ಇರುತ್ತದೆ. ${who ? `ಓದಲು ಅದನ್ನು ${who} (AI ಕಂಪನಿ) ಗೆ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.` : 'ಯಾವ AI ಕೂಡ ಅದನ್ನು ಓದುವುದಿಲ್ಲ.'} ಸರಿಯೇ?`,
  );
}

/**
 * One button to add a photo (on a phone it offers the camera too). Hidden unless the server has
 * photo storage. With `medicineId` the photo becomes the new proof photo for that medicine.
 */
export default function AddPhoto({ app, camera = false, hidden = false, medicineId, label = 'Upload photo' }: { app: App; camera?: boolean; hidden?: boolean; medicineId?: string; label?: string }) {
  const status = usePhotoStatus();
  const [waiting, setWaiting] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [live, setLive] = useState(false);
  // A call or an emergency covers this: the camera must not stay on out of sight.
  useEffect(() => { if (hidden) setLive(false); }, [hidden]);
  const { saathi } = app;
  const language = saathi.p.elder.language;
  if (!status || status.storage !== 'on') return null;

  const send = async (file: File) => {
    setBusy(true);
    setResult('');
    const { outcome, kind, record } = await processPhoto(saathi.rec, file, status, browserPrep, { medicineId, p: saathi.p });
    setBusy(false);
    const med = record?.medicineId ? saathi.p.medicines.find((m) => m.id === record.medicineId) : undefined;
    const line = photoAck(outcome, language, kind);
    setResult(med && !camera ? `${line} Saved as proof for ${med.name}.` : line);
    // Spoken only on the elder's screen, not when the family adds one from their dashboard.
    if (camera) saathi.announce(line);
  };

  /** A chosen or captured picture: sent only once she has agreed. */
  const chosen = (file: File) => {
    setResult('');
    if (hasPhotoConsent(status)) void send(file);
    else setWaiting(file);
  };

  return (
    <div className="add-photo">
      {waiting ? (
        <div className="card photo-consent" role="alertdialog" aria-label="Photo consent">
          <p>{consentNotice(status, language)}</p>
          <div className="row">
            <button type="button" className="primary big" onClick={() => { givePhotoConsent(status); const f = waiting; setWaiting(null); void send(f); }}>
              {text(language, 'हाँ, भेजिए', 'Yes, send it', 'ಹೌದು, ಕಳುಹಿಸಿ')}
            </button>
            <button type="button" className="big" onClick={() => setWaiting(null)}>{text(language, 'नहीं', 'No', 'ಬೇಡ')}</button>
          </div>
        </div>
      ) : live && !hidden ? (
        <WebcamCapture
          labels={{
            capture: text(language, 'फ़ोटो खींचिए', 'Capture', 'ಫೋಟೋ ತೆಗೆಯಿರಿ'),
            cancel: text(language, 'रहने दीजिए', 'Cancel', 'ಬೇಡ'),
            opening: text(language, 'कैमरा खुल रहा है…', 'Opening the camera…', 'ಕ್ಯಾಮೆರಾ ತೆರೆಯುತ್ತಿದೆ…'),
          }}
          onPhoto={(file) => { setLive(false); chosen(file); }}
          onFail={() => {
            setLive(false);
            setResult(text(language, 'कैमरा नहीं खुला। फ़ोटो की फ़ाइल चुन लीजिए।', 'The camera did not open. Please choose a photo file instead.', 'ಕ್ಯಾಮೆರಾ ತೆರೆಯಲಿಲ್ಲ. ಬದಲಿಗೆ ಫೋಟೋ ಫೈಲ್ ಆಯ್ಕೆ ಮಾಡಿ.'));
          }}
          onCancel={() => setLive(false)}
        />
      ) : (
        <div className="row photo-choices">
          {/*
            One button, in English. On her screen it opens the phone's camera straight away (newer
            Android shows only the gallery without `capture`); a laptop ignores it and opens the file
            chooser. The family's screens keep the gallery, for photos they already have.
          */}
          <label className="photo-ask">
            <CameraIcon />
            {busy ? 'Reading the photo…' : label}
            <input
              className="sr-only"
              type="file"
              accept="image/*"
              capture={camera ? 'environment' : undefined}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) chosen(file);
              }}
            />
          </label>
        </div>
      )}
      {result && !busy && <p className="muted" role="status">{result}</p>}
    </div>
  );
}
