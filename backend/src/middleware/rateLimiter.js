import { tooManyRequests } from '../utils/errors.js';
import { getClientIp } from '../utils/http.js';

export function createRateLimiter({ maxRequests, windowMs, keyPrefix = 'global' }) {
  const buckets = new Map();

  // Periodic cleanup to keep memory bounded.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now - entry.windowStart >= windowMs) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 30_000));
  if (typeof timer.unref === 'function') timer.unref();

  return (ctx) => {
    const key = `${keyPrefix}:${getClientIp(ctx.req, ctx.config?.trustProxyHops ?? 0)}`;
    const now = Date.now();
    let entry = buckets.get(key);
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { count: 0, windowStart: now };
      buckets.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, maxRequests - entry.count);
    const resetSec = Math.ceil((entry.windowStart + windowMs - now) / 1000);
    ctx.res.setHeader('X-RateLimit-Limit', String(maxRequests));
    ctx.res.setHeader('X-RateLimit-Remaining', String(remaining));
    ctx.res.setHeader('X-RateLimit-Reset', String(resetSec));
    if (entry.count > maxRequests) {
      throw tooManyRequests(`Rate limit exceeded. Retry in ${resetSec}s.`);
    }
  };
}
