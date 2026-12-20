import { randomId } from '../../utils/crypto.js';
import { cleanString, optionalString, validateEnum } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { getSetting } from '../../services/earningsService.js';

export function registerSupportAndPublicRoutes(router) {
  router.get('/api/health', async (ctx) => {
    let dbOk = false;
    try {
      await ctx.db.get('SELECT 1 AS ok');
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const statusCode = dbOk ? 200 : 503;
    sendJson(ctx.res, statusCode, {
      status: dbOk ? 'ok' : 'degraded',
      service: 'zabeat-backend',
      database: dbOk ? 'ok' : 'unreachable',
      timestamp: new Date().toISOString(),
      dbDialect: ctx.db.dialect,
      integrations: {
        payment: ctx.config.payment.provider,
        sms: ctx.config.sms.provider,
        push: ctx.config.push.provider,
        maps: ctx.config.maps.provider,
        storage: ctx.config.storageProvider,
      },
    });
  });

  router.get('/api/config/public', async (ctx) => {
    const { db, config, query } = ctx;
    const city = String(query.city || '').trim().toLowerCase();
    const rawFlags = await db.all('SELECT key, is_enabled, scope, allowed_cities_json FROM feature_flags');
    const featureFlags = {};
    for (const f of rawFlags) {
      let active = Boolean(f.is_enabled);
      if (active && f.scope === 'city') {
        if (!city) {
          active = false;
        } else {
          try {
            const allowed = JSON.parse(f.allowed_cities_json || '[]').map((c) => String(c).toLowerCase());
            active = allowed.includes(city);
          } catch {
            active = false;
          }
        }
      }
      featureFlags[f.key] = active;
    }
    sendJson(ctx.res, 200, {
      platformName: await getSetting(db, 'platform_name', config.appName),
      currency: await getSetting(db, 'currency', config.payment.currency),
      taxPercent: await getSetting(db, 'tax_percent', config.defaults.taxPercent),
      enabledPaymentMethods: await getSetting(db, 'enabled_payment_methods', config.payment.enabledMethods),
      onlinePaymentsConfigured: ctx.providers.payment.isOnlineConfigured(),
      deliveryOtpRequired: await getSetting(db, 'delivery_otp_required', true),
      supportEmail: await getSetting(db, 'support_email', ''),
      supportPhone: await getSetting(db, 'support_phone', ''),
      maintenanceMode: Boolean(await getSetting(db, 'maintenance_mode', false)),
      featureFlags,
    });
  });

  router.get('/api/banners', async (ctx) => {
    const now = new Date().toISOString();
    const banners = await ctx.db.all(
      `SELECT id, title, subtitle, image_url, cta_type, cta_value
       FROM promotional_banners
       WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY sort_order ASC`,
      [now, now]
    );
    sendJson(ctx.res, 200, { banners });
  });

  router.get('/api/coupons', async (ctx) => {
    const now = new Date().toISOString();
    const coupons = await ctx.db.all(
      `SELECT id, code, title, description, discount_type, discount_value, min_order_amount, max_discount_amount, restaurant_id, ends_at
       FROM coupons
       WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at >= ?)
       ORDER BY created_at DESC`,
      [now, now]
    );
    sendJson(ctx.res, 200, { coupons });
  });

  // Customer support tickets
  router.get('/api/support/tickets', requireAuth, async (ctx) => {
    const tickets = await ctx.db.all(
      'SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { tickets });
  });

  router.post('/api/support/tickets', requireAuth, async (ctx) => {
    const { body, db, user, res } = ctx;
    const id = randomId();
    await db.run(
      `INSERT INTO support_tickets (id, user_id, order_id, subject, message, status, priority)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      [
        id,
        user.id,
        optionalString(body.orderId, { max: 100 }),
        cleanString(body.subject, { min: 3, max: 150, field: 'subject' }),
        cleanString(body.message, { min: 5, max: 2000, field: 'message' }),
        validateEnum(body.priority || 'normal', ['low', 'normal', 'high', 'urgent'], 'priority'),
      ]
    );
    sendJson(res, 201, { ticket: await db.get('SELECT * FROM support_tickets WHERE id = ?', [id]) });
  });
}
