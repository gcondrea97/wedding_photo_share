import type { RequestHandler } from 'express';

// Separate counters for invitation requests, submissions and ordinary session traffic.
export function rateLimit(limit: number, clock: () => Date): RequestHandler {
  const counts = new Map<string, number>();
  let until = 0;
  return (req, res, next) => {
    const now = clock().getTime();
    if (now >= until) {
      counts.clear();
      until = now + 60_000;
    }
    const key = res.locals.guestSessionId ?? req.ip ?? 'unknown';
    const used = counts.get(key) ?? 0;
    if (used >= limit) {
      res.set('Retry-After', String(Math.ceil((until - now) / 1000))).status(429).json({ error: 'rate_limited' });
      return;
    }
    counts.set(key, used + 1);
    next();
  };
}
