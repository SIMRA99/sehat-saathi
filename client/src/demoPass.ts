/**
 * Optional demo passcode for a public deploy (server env DEMO_PASSCODE).
 * Share the link as https://<host>/?pass=CODE: the code is kept for this tab only
 * and sent as the x-demo-pass header on same-origin /api calls. Without a code nothing changes.
 */
const KEY = 'saathi-demo-pass';

export function installDemoPass(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  try {
    const url = new URL(window.location.href);
    const pass = url.searchParams.get('pass');
    if (pass) {
      sessionStorage.setItem(KEY, pass);
      url.searchParams.delete('pass');
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    /* ignore */
  }
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let code: string | null = null;
    try { code = sessionStorage.getItem(KEY); } catch { code = null; }
    const sameOriginApi = href.startsWith('/api/') || href.startsWith(`${window.location.origin}/api/`);
    if (!code || !sameOriginApi) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('x-demo-pass', code);
    return original(input, { ...init, headers });
  };
}
