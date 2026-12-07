import { useEffect, useState } from 'react';
import { fetchPhoto } from '../logic/photoApi';

/** A picture read from server storage (an <img src> cannot send the owner header, so it is fetched first). */
export default function StoredPhoto({ blobId, alt, className, link = false }: { blobId: string; alt: string; className?: string; link?: boolean }) {
  const [url, setUrl] = useState('');
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    let made = '';
    setUrl('');
    setMissing(false);
    void fetchPhoto(blobId).then((blob) => {
      if (!live) return;
      if (!blob) return setMissing(true);
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [blobId]);
  if (!url) return <span className="muted">{missing ? 'Original not available' : 'Loading photo…'}</span>;
  const img = <img src={url} alt={alt} className={className} />;
  return link ? <a href={url} target="_blank" rel="noreferrer" aria-label={`Open original: ${alt}`}>{img}</a> : img;
}
