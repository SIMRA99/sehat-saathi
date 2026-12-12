/**
 * Render's free plan puts a service to sleep after 15 minutes without visitors, and the next visitor
 * waits about a minute. With KEEP_AWAKE=1 the server visits its own public health page every 10 minutes.
 * It needs a public https address (Render sets RENDER_EXTERNAL_URL; elsewhere set PUBLIC_URL).
 */
export const KEEP_AWAKE_EVERY_MS = 10 * 60_000;

type Env = Record<string, string | undefined>;

export function keepAwakeUrl(env: Env): string | null {
  if (!/^(1|true|yes|on)$/i.test(env.KEEP_AWAKE?.trim() ?? '')) return null;
  const base = (env.PUBLIC_URL?.trim() || env.RENDER_EXTERNAL_URL?.trim() || '').replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+/.test(base) ? `${base}/api/health` : null;
}

/** Starts the visits. Returns a stop function, or null when it is off. A failed visit is ignored. */
export function startKeepAwake(env: Env, fetcher: typeof fetch = fetch, every = KEEP_AWAKE_EVERY_MS): (() => void) | null {
  const url = keepAwakeUrl(env);
  if (!url) return null;
  const visit = () => { void fetcher(url, { signal: AbortSignal.timeout(30_000) }).then((r) => r.body?.cancel(), () => {}); };
  const timer = setInterval(visit, every);
  timer.unref?.();
  return () => clearInterval(timer);
}
