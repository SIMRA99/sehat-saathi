import { describe, expect, it, vi } from 'vitest';
import { keepAwakeUrl, startKeepAwake } from '../../../server/keepAwake';
import { doseStats, photosFor } from '../family/MemoryMap';
import { demoPhotoUrl, demoTables } from '../store/seed';
import { atTime } from '../logic/time';

describe('the demo data behind "What Saathi knows"', () => {
  const t = demoTables(atTime('2026-11-27', '12:00'));
  const med = (id: string) => t.protected_item.medicines.find((m) => m.id === id)!;

  it('has real medicine names and three confirmed photos', () => {
    expect(t.protected_item.medicines.map((m) => m.name)).toEqual(['Amlodipine 5 mg', 'Clopidogrel 75 mg']);
    expect(t.image).toHaveLength(3);
    expect(t.image.every((r) => r.status === 'approved' && demoPhotoUrl(r.blobId))).toBe(true);
  });
  it('links each photo to its medicine by the name read off the pack', () => {
    expect(photosFor(med('bp'), t.image).map((r) => r.id)).toEqual(['demo-img-amlo']);
    expect(photosFor(med('heart'), t.image).map((r) => r.id)).toEqual(['demo-img-clop-2', 'demo-img-clop-1']);
  });
  it('counts the last 30 days of dose calls for each medicine', () => {
    const s = doseStats(t.dose, 'bp', '2026-11-27');
    expect(s.total).toBe(30);
    expect(s.taken + s.missed + s.unsure).toBe(30);
    expect(s.typicalDelay).toBeGreaterThan(0);
  });
  it('serves only plain demo photo names', () => {
    expect(demoPhotoUrl('demo:amlodipine')).toBe('/demo-photos/amlodipine.jpg');
    expect(demoPhotoUrl('demo:../../etc')).toBeNull();
    expect(demoPhotoUrl('abc123')).toBeNull();
  });
});

describe('keep-awake', () => {
  it('is on only when asked for and there is a public https address', () => {
    expect(keepAwakeUrl({ KEEP_AWAKE: '1', RENDER_EXTERNAL_URL: 'https://x.onrender.com/' })).toBe('https://x.onrender.com/api/health');
    expect(keepAwakeUrl({ RENDER_EXTERNAL_URL: 'https://x.onrender.com' })).toBeNull();
    expect(keepAwakeUrl({ KEEP_AWAKE: '1', PUBLIC_URL: 'http://localhost:3000' })).toBeNull();
  });
  it('visits the health page on a timer and ignores failures', () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (_url: string) => { throw new Error('offline'); });
    const stop = startKeepAwake({ KEEP_AWAKE: 'true', PUBLIC_URL: 'https://demo.example' }, fetcher as unknown as typeof fetch, 1000)!;
    vi.advanceTimersByTime(3500);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[0][0]).toBe('https://demo.example/api/health');
    stop();
    vi.useRealTimers();
  });
});
