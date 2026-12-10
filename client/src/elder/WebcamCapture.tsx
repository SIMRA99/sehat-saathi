import { useEffect, useRef, useState } from 'react';

/** Phones already open their camera from the file button; a computer needs a live preview. */
export const hasWebcamButton = (): boolean =>
  Boolean(navigator.mediaDevices?.getUserMedia) && window.matchMedia('(pointer: fine)').matches;

export interface WebcamLabels { capture: string; cancel: string; opening: string }

/** A live preview with one button to take the picture. The camera is on only while this is shown. */
export default function WebcamCapture({ labels, onPhoto, onFail, onCancel }: {
  labels: WebcamLabels; onPhoto: (file: File) => void; onFail: () => void; onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } })
      .then((s) => {
        stream = s;
        // Closed while the browser was still asking for permission.
        if (closed || !video.current) return stop();
        video.current.srcObject = s;
        return video.current.play();
      })
      .catch(() => { if (!closed) fail.current(); });
    return () => { closed = true; stop(); };
  }, []);

  const take = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')!.drawImage(v, 0, 0);
    canvas.toBlob((blob) => { if (blob) onPhoto(new File([blob], 'camera.jpg', { type: 'image/jpeg' })); }, 'image/jpeg', 0.92);
  };

  return (
    <div className="card webcam">
      {/* Not mirrored, so printed words stay readable. */}
      <video ref={video} muted playsInline onPlaying={() => setReady(true)} aria-label="Camera preview" />
      {!ready && <p className="muted" role="status">{labels.opening}</p>}
      <div className="row">
        <button type="button" className="primary big" disabled={!ready} onClick={take}>{labels.capture}</button>
        <button type="button" className="big" onClick={onCancel}>{labels.cancel}</button>
      </div>
    </div>
  );
}
