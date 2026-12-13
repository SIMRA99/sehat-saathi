/** The text in client/public/sw.js that the build replaces with the build id. */
export const BUILD_PLACEHOLDER = '__BUILD_ID__';

const IST_OFFSET_MINUTES = 330;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Build id: the build time in India (UTC+5:30, no daylight saving) as YYYYMMDD-HHMMSS. */
export function buildId(at: Date): string {
  const t = new Date(at.getTime() + IST_OFFSET_MINUTES * 60_000);
  const date = pad(t.getUTCFullYear(), 4) + pad(t.getUTCMonth() + 1) + pad(t.getUTCDate());
  const time = pad(t.getUTCHours()) + pad(t.getUTCMinutes()) + pad(t.getUTCSeconds());
  return `${date}-${time}`;
}

/** Returns the worker source with every placeholder replaced. Throws if there is none, so an unstamped worker never ships. */
export function stampServiceWorker(source: string, id: string): string {
  if (!/^[0-9A-Za-z-]+$/.test(id)) {
    throw new Error('build id must be non-empty and contain only letters, digits and dashes');
  }
  if (!source.includes(BUILD_PLACEHOLDER)) {
    throw new Error('sw.js has no __BUILD_ID__ placeholder');
  }
  return source.split(BUILD_PLACEHOLDER).join(id);
}
