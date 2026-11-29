import { useState } from 'react';
import { readPhotoWithAi, type PhotoKind } from '../logic/photoRead';
import type { Approval, ProtectedItem } from '../store/types';
import type { App } from '../useSaathi';

const PROVIDER_NAME: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  azure: 'Azure OpenAI',
};

const FIELD_LABEL: Record<string, string> = {
  allowed: 'Allowed foods',
  hasBpMachine: 'Has a BP machine',
};

interface Props {
  app: App;
  kind: PhotoKind;
  photoId: string;
  dataUrl: string;
  draft: ProtectedItem;
  onApproved?: (approval: Approval) => void;
}

/** Explicit opt-in button to send one photo to the configured AI provider, with pending suggestions shown next to the photo. */
export default function PhotoReader({ app, kind, photoId, dataUrl, draft, onApproved }: Props) {
  const { saathi, db } = app;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keySet = saathi.aiStatus === 'key_set';
  const providerLabel = (saathi.aiProvider && PROVIDER_NAME[saathi.aiProvider]) || 'the configured AI provider';
  const approvals = db.get('approval').filter((a) => a.kind === 'health' && a.photoId === photoId);
  const suggestion = saathi.photoSuggestions[photoId];

  const read = async () => {
    setError('');
    setBusy(true);
    const res = await readPhotoWithAi(kind, dataUrl);
    setBusy(false);
    if (res.status === 'key_not_set') {
      saathi.aiStatus = 'key_not_set';
      setError('No AI API key is set on the server. Everything else keeps working.');
      return;
    }
    if (res.status !== 'ok' || !res.extracted) {
      setError('Could not read suggestions from this photo. You can still enter details yourself.');
      return;
    }
    saathi.proposeAiPhotoChanges(photoId, res.extracted, draft);
  };

  const hasInfo = suggestion && (
    suggestion.medicineSuggestions.length > 0 ||
    suggestion.conditions.length > 0 ||
    suggestion.allergies.length > 0 ||
    suggestion.avoidFoods.length > 0 ||
    Boolean(suggestion.notes)
  );

  return (
    <div className="photo-reader">
      <div className="row">
        <button type="button" onClick={read} disabled={!keySet || busy}>
          {busy ? 'Reading photo…' : 'Read this photo'}
        </button>
        <span className="muted">
          {keySet
            ? `Sends this photo to ${providerLabel} when pressed. Suggestions wait for your approval.`
            : 'AI photo reading is disabled (no API key set). Everything else keeps working.'}
        </span>
      </div>
      {error && <p className="banner warn" role="alert">{error}</p>}
      {(approvals.length > 0 || hasInfo) && (
        <div className="suggestion-box">
          {approvals.map((a) => (
            <div key={a.id} className="suggestion-item">
              <div>
                <strong>{FIELD_LABEL[a.field ?? ''] ?? a.field}:</strong>{' '}
                <span className="muted">{a.fromValue}</span> → <strong>{a.toValue}</strong>
              </div>
              {a.status === 'pending' ? (
                <div className="row">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      saathi.decideApproval(a.id, true);
                      onApproved?.(a);
                    }}
                  >
                    Approve
                  </button>
                  <button type="button" onClick={() => saathi.decideApproval(a.id, false)}>
                    Reject
                  </button>
                </div>
              ) : (
                <span className={`status ${a.status === 'approved' ? 'taken' : 'missed'}`}>{a.status}</span>
              )}
            </div>
          ))}
          {hasInfo && suggestion && (
            <div className="suggestion-notes">
              <div className="muted">Suggestions from photo (for your review only — AI never adds or changes medicines, doses or schedules):</div>
              {suggestion.conditions.length > 0 && <div><strong>Conditions:</strong> {suggestion.conditions.join(', ')}</div>}
              {suggestion.allergies.length > 0 && <div><strong>Allergies:</strong> {suggestion.allergies.join(', ')}</div>}
              {suggestion.avoidFoods.length > 0 && <div><strong>Avoid:</strong> {suggestion.avoidFoods.join(', ')}</div>}
              {suggestion.medicineSuggestions.length > 0 && (
                <ul>
                  {suggestion.medicineSuggestions.map((m, i) => (
                    <li key={i}>
                      <strong>{m.name || 'Medicine'}</strong>
                      {m.description ? ` · ${m.description}` : ''}
                      {m.scheduleNote ? ` (${m.scheduleNote})` : ''}
                    </li>
                  ))}
                </ul>
              )}
              {suggestion.notes && <div><strong>Note:</strong> {suggestion.notes}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
