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
      const retryAfter = Math.max(1, Math.ceil((existing.resetAt - ts) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ status: 'rate_limited' });
      return;
    }
    existing.count++;
    next();
  };
}
