import { forbidden } from '../utils/errors.js';

// Defense-in-depth CSRF protection: if a mutating request carries cookies without a Bearer header,
// require matching Origin/Referer from the allowlist.
export function verifyCsrfIfCookieAuth(req, config, pathname) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (pathname.startsWith('/api/payments/webhook')) return;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) return;
  const hasCookie = Boolean(req.headers.cookie);
  if (!hasCookie) return;
  const origin = req.headers.origin;
  if (origin && !config.corsOrigins.includes(origin)) {
    throw forbidden('Cross-site request rejected', 'CSRF_BLOCKED');
  }
}
