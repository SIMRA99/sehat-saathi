import type { NextFunction, Request, Response } from 'express';

function headerFirst(val: string | string[] | undefined): string {
  const s = Array.isArray(val) ? val[0] : val;
  return s?.split(',')[0]?.trim() ?? '';
}

function hostMatches(urlHeader: string, hostHeader: string): boolean {
  if (!hostHeader || !urlHeader || urlHeader === 'null') return false;
  try {
    const u = new URL(urlHeader);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

/** Reject requests that carry cross-origin browser headers (Origin, Referer, or Sec-Fetch-Site). */
export function isSameOriginRequest(req: Pick<Request, 'headers'>): boolean {
  const fetchSite = headerFirst(req.headers['sec-fetch-site']).toLowerCase();
  if (fetchSite === 'cross-site') return false;

  const host = headerFirst(req.headers['x-forwarded-host']) || headerFirst(req.headers.host);
  const origin = headerFirst(req.headers.origin);
  if (origin) return hostMatches(origin, host);

  const referer = headerFirst(req.headers.referer);
  if (referer) return hostMatches(referer, host);

  return true;
}

export function sameOriginOnly(req: Request, res: Response, next: NextFunction): void {
  if (!isSameOriginRequest(req)) {
    res.status(403).json({ status: 'forbidden' });
    return;
  }
  next();
}

/**
 * True only with positive proof that the app's own page sent the request. A browser always sends
 * `Origin` on a POST from the page, so the app's own `fetch` calls pass. This refuses a bare request
 * (plain curl); a script can still forge the header, so it is not authentication.
 */
export function hasSameOriginProof(req: Pick<Request, 'headers'>): boolean {
  if (!isSameOriginRequest(req)) return false;
  if (headerFirst(req.headers.origin)) return true;
  if (headerFirst(req.headers['sec-fetch-site']).toLowerCase() === 'same-origin') return true;
  return Boolean(headerFirst(req.headers.referer));
}

export function provenSameOriginOnly(req: Request, res: Response, next: NextFunction): void {
  if (!hasSameOriginProof(req)) {
    res.status(403).json({ status: 'forbidden' });
    return;
  }
  next();
}

export interface RateLimiterOptions {
  windowMs?: number;
  max: number;
  now?: () => number;
}

/** Simple in-memory fixed-window rate limiter keyed by client IP and route path. */
export function createRateLimiter({ windowMs = 60_000, max, now = Date.now }: RateLimiterOptions) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ts = now();
    if (buckets.size > 500) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= ts) buckets.delete(k);
      }
    }
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${ip}:${req.baseUrl}${req.path}`;
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= ts) {
      buckets.set(key, { count: 1, resetAt: ts + windowMs });
      next();
      return;
    }
    if (existing.count >= max) {
      if (existing.count === max) {
        existing.count++;
        console.warn(`Per-minute limit reached on ${req.baseUrl}${req.path.replace(/[^\w/-]/g, '').slice(0, 40)} (${max} a minute)`);
      }
      const retryAfter = Math.max(1, Math.ceil((existing.resetAt - ts) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ status: 'rate_limited' });
      return;
    }
    existing.count++;
    next();
  };
}

export interface DailyCapOptions {
  max: number;
  now?: () => number;
  windowMs?: number;
  /** Requests let through per window whether or not they succeed. Default: the larger of 3 * max and max + 20. */
  maxAttempts?: number;
}

// A handler that never answered may still have spent money, so after this long its outcome counts as used.
const PENDING_MS = 2 * 60 * 1000;

/**
 * Global (not per-IP) daily cap for one paid API route. It counts actions the provider accepted, as far
 * as the route's answer shows (status under 400 and no non-'ok' `status` in a JSON body). A separate
 * attempt limit stops failures being used to hammer the provider: the worst case of provider requests
 * per window is `maxAttempts`. In-memory, resets every 24 hours. When reached, returns
 * 429 { status: 'daily_limit' } so the client falls back to scripted lines and browser voice.
 * max <= 0 disables the route entirely.
 */
export function createDailyCap({
  max,
  now = Date.now,
  windowMs = 24 * 60 * 60 * 1000,
  maxAttempts = Math.max(3 * max, max + 20),
}: DailyCapOptions) {
  let used = 0;
  let attempts = 0;
  let resetAt = now() + windowMs;
  const pending = new Map<object, number>();

  return (_req: Request, res: Response, next: NextFunction): void => {
    const ts = now();
    if (ts >= resetAt) {
      used = 0;
      attempts = 0;
      resetAt = ts + windowMs;
    }
    for (const [key, startedAt] of pending) {
      if (ts - startedAt > PENDING_MS) {
        pending.delete(key);
        used++;
      }
    }
    if (max <= 0 || used + pending.size >= max || attempts >= maxAttempts) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - ts) / 1000))));
      res.status(429).json({ status: 'daily_limit' });
      return;
    }
    attempts++;
    const token = {};
    pending.set(token, ts);

    const settle = (paid: boolean) => {
      if (!pending.delete(token)) return;
      if (paid) used++;
    };
    const origJson = res.json.bind(res);
    const origSend = res.send.bind(res);
    res.json = ((body?: unknown) => {
      const status = body && typeof body === 'object' ? (body as { status?: unknown }).status : undefined;
      settle(res.statusCode < 400 && !(typeof status === 'string' && status !== 'ok'));
      return origJson(body);
    }) as typeof res.json;
    res.send = ((body?: unknown) => {
      settle(res.statusCode < 400);
      return origSend(body);
    }) as typeof res.send;
    // Not 'close': a dropped client must not make a real call go uncounted.
    res.once('finish', () => settle(res.statusCode < 400));
    next();
  };
}

/** Parse a non-negative integer env value, falling back to the default when unset or invalid. */
export function readLimit(raw: string | undefined, fallback: number): number {
  const s = raw?.trim();
  if (!s) return fallback;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Optional demo passcode. When `passcode` is empty, every request passes (no behaviour change).
 * Otherwise /api/* (except /api/health) needs header `x-demo-pass` or query `?pass=` to match.
 */
export function createDemoPasscodeGate(passcode: string | undefined) {
  const expected = passcode?.trim() ?? '';
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!expected || req.path === '/health') return next();
    const rawHeader = req.headers['x-demo-pass'];
    const header = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim() ?? '';
    const query = typeof req.query.pass === 'string' ? req.query.pass.trim() : '';
    if (safeEqual(header, expected) || safeEqual(query, expected)) return next();
    res.status(401).json({ status: 'passcode_required' });
  };
}
