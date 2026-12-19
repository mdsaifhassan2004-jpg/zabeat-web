import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { seedSystemData } from './db/seedSystem.js';
import { Router } from './utils/router.js';
import { createLogger } from './utils/logger.js';
import { parseJsonBody, parseQuery, sendJson } from './utils/http.js';
import { AppError, notFound } from './utils/errors.js';
import { applySecurityHeaders } from './middleware/securityHeaders.js';
import { handleCors } from './middleware/cors.js';
import { createRateLimiter } from './middleware/rateLimiter.js';
import { verifyCsrfIfCookieAuth } from './middleware/csrf.js';
import { createPaymentProvider } from './providers/paymentProvider.js';
import { createSmsOtpProvider } from './providers/smsOtpProvider.js';
import { createPushNotificationProvider } from './providers/pushNotificationProvider.js';
import { createMapsProvider } from './providers/mapsProvider.js';
import { createStorageProvider } from './providers/storageProvider.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerCustomerRoutes } from './modules/customers/customers.routes.js';
import { registerUploadRoutes } from './modules/uploads/uploads.routes.js';
import { registerRestaurantRoutes } from './modules/restaurants/restaurants.routes.js';
import { registerCartRoutes } from './modules/cart/cart.routes.js';
import { registerOrderRoutes } from './modules/orders/orders.routes.js';
import { registerPaymentRoutes } from './modules/payments/payments.routes.js';
import { registerDeliveryRoutes } from './modules/delivery/delivery.routes.js';
import { registerSupportAndPublicRoutes } from './modules/support/support.routes.js';
import { registerAdminRoutes } from './modules/admin/admin.routes.js';

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function tryServeAdminPanel(res, adminPanelDir, pathname) {
  const safeBase = path.resolve(adminPanelDir);
  if (!fs.existsSync(safeBase)) return false;

  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let target = path.resolve(safeBase, rel);
  if (!target.startsWith(safeBase + path.sep) && target !== safeBase) {
    return false;
  }
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // SPA fallback only for extension-less paths
    if (path.extname(rel)) return false;
    target = path.join(safeBase, 'index.html');
    if (!fs.existsSync(target)) return false;
  }
  const ext = path.extname(target).toLowerCase();
  const mime = STATIC_MIME[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': buf.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  res.end(buf);
  return true;
}

export async function createZabeatApp(config) {
  const logger = createLogger(config.nodeEnv);
  const db = await openDatabase(config);
  await runMigrations(db);
  await seedSystemData(db, config);

  const providers = {
    payment: createPaymentProvider(config),
    sms: createSmsOtpProvider(config, logger),
    push: createPushNotificationProvider(config, logger),
    maps: createMapsProvider(config),
    storage: createStorageProvider(config),
  };

  const router = new Router();
  const globalLimiter = createRateLimiter({ maxRequests: config.rateLimitGlobalPerMin, windowMs: 60_000, keyPrefix: 'global' });
  const authLimiter = createRateLimiter({ maxRequests: config.rateLimitAuthPerMin, windowMs: 60_000, keyPrefix: 'auth' });
  const otpLimiter = createRateLimiter({ maxRequests: config.rateLimitOtpPer10Min, windowMs: 600_000, keyPrefix: 'otp' });

  registerSupportAndPublicRoutes(router);
  registerAuthRoutes(router, { authLimiter, otpLimiter });
  registerCustomerRoutes(router);
  registerUploadRoutes(router);
  registerRestaurantRoutes(router);
  registerCartRoutes(router);
  registerOrderRoutes(router);
  registerPaymentRoutes(router);
  registerDeliveryRoutes(router);
  registerAdminRoutes(router);

  const server = http.createServer(async (req, res) => {
    const start = Date.now();
    try {
      applySecurityHeaders(req, res, config);
      if (handleCors(req, res, config)) return;

      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = parsedUrl.pathname;

      if (!pathname.startsWith('/api/')) {
        if (config.serveAdminPanel && (req.method === 'GET' || req.method === 'HEAD')) {
          if (tryServeAdminPanel(res, config.adminPanelDir, pathname)) return;
        }
        throw notFound('Endpoint not found');
      }

      verifyCsrfIfCookieAuth(req, config, pathname);

      const maxBody = (pathname === '/api/uploads' || pathname === '/api/uploads/') ? 12 * 1024 * 1024 : 1 * 1024 * 1024;
      const { body, rawBody } = await parseJsonBody(req, maxBody);
      const query = parseQuery(parsedUrl.searchParams);

      const match = router.match(req.method || 'GET', pathname);
      if (!match) {
        throw notFound(`Route ${req.method} ${pathname} not found`);
      }

      const ctx = { req, res, db, config, logger, providers, body, rawBody, query, params: match.params, user: null };
      globalLimiter(ctx);

      for (const handler of match.handlers) {
        await handler(ctx);
        if (res.writableEnded) break;
      }
      if (!res.writableEnded) {
        sendJson(res, 200, { ok: true });
      }
    } catch (err) {
      if (err instanceof AppError) {
        sendJson(res, err.statusCode, {
          error: {
            code: err.code,
            message: err.message,
            ...(err.details ? { details: err.details } : {}),
          },
        });
      } else {
        logger.error('http.unhandled_error', {
          method: req.method,
          url: req.url,
          message: err?.message,
          stack: config.isProd ? undefined : err?.stack,
        });
        sendJson(res, 500, {
          error: {
            code: 'INTERNAL_ERROR',
            message: config.isProd ? 'An unexpected server error occurred.' : (err?.message || 'Internal error'),
          },
        });
      }
    } finally {
      logger.debug('http.request', { method: req.method, url: req.url, status: res.statusCode, ms: Date.now() - start });
    }
  });

  return {
    server,
    db,
    config,
    providers,
    logger,
    close() {
      return new Promise((resolve, reject) => {
        server.close(async () => {
          try {
            await db.close();
            resolve();
          } catch (err) {
            reject(err);
          }
        });
      });
    },
  };
}
