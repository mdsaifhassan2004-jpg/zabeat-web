import { randomId, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden, conflict } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validateEnum,
  validateNumber,
  validateBoolean,
  parseJsonSafe,
} from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth, requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { getSetting } from '../../services/earningsService.js';
import { buildCartSummary } from '../cart/cart.routes.js';
import { assertRestaurantOrderable } from '../restaurants/restaurants.routes.js';

function inferTag(pattern) {
  const segs = pattern.split('/').filter(Boolean);
  if (segs[1] === 'admin' && segs[2]) return `admin:${segs[2]}`;
  if (segs[1] === 'partner' && segs[2]) return `partner:${segs[2]}`;
  return segs[1] || 'core';
}

export function registerFoundationRoutes(router) {
  // =========================================================
  // Part 4: Live OpenAPI 3.1 Specification
  // =========================================================
  router.get('/api/openapi.json', (ctx) => {
    const paths = {};
    for (const route of router.routes) {
      const openApiPath = route.pattern.replace(/:([a-zA-Z0-9_]+)/g, '{$1}');
      const method = route.method.toLowerCase();
      if (!paths[openApiPath]) paths[openApiPath] = {};
      const parameters = route.paramNames.map((name) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }));
      paths[openApiPath][method] = {
        tags: [inferTag(route.pattern)],
        summary: `${route.method} ${route.pattern}`,
        parameters,
        responses: {
          200: { description: 'Success' },
          400: { description: 'Bad Request / Validation Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          401: { description: 'Unauthorized' },
          403: { description: 'Forbidden' },
        },
      };
    }

    sendJson(ctx.res, 200, {
      openapi: '3.1.0',
      info: {
        title: 'Zabeat Backend API',
        version: '1.0.0',
        description: 'Live OpenAPI specification generated directly from registered Zabeat routes. Also accessible under /api/v1/*.',
      },
      servers: [{ url: '/', description: 'Current server' }],
      paths,
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
        schemas: {
          ErrorResponse: {
            type: 'object',
            properties: {
              error: {
                type: 'object',
                properties: {
                  code: { type: 'string' },
                  message: { type: 'string' },
                  requestId: { type: 'string' },
                },
              },
            },
          },
        },
      },
    });
  });

  // =========================================================
  // Part 5: Active Session Listing, Single Revoke & Logout-All
  // =========================================================
  router.get('/api/auth/sessions', requireAuth, async (ctx) => {
    const nowIso = new Date().toISOString();
    const sessions = await ctx.db.all(
      `SELECT id, user_agent, ip_address, created_at, expires_at
       FROM refresh_tokens
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC LIMIT 50`,
      [ctx.user.id, nowIso]
    );
    sendJson(ctx.res, 200, { sessions });
  });

  router.delete('/api/auth/sessions/:id', requireAuth, async (ctx) => {
    const now = new Date().toISOString();
    const res = await ctx.db.run(
      'UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      [now, ctx.params.id, ctx.user.id]
    );
    if (res.changes === 0) throw notFound('Active session not found');
    sendJson(ctx.res, 200, { revoked: true, sessionId: ctx.params.id });
  });

  router.post('/api/auth/logout-all', requireAuth, async (ctx) => {
    const now = new Date().toISOString();
    const res = await ctx.db.run(
      'UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
      [now, ctx.user.id]
    );
    await recordAudit(ctx.db, ctx, { action: 'auth.logout_all', targetType: 'user', targetId: ctx.user.id, metadata: { revokedCount: res.changes || 0 } });
    sendJson(ctx.res, 200, { revokedCount: res.changes || 0 });
  });

  // =========================================================
  // Part 11: Pricing & Tax Rules Engine
  // =========================================================
  router.get('/api/pricing/rules', async (ctx) => {
    const rules = await ctx.db.all('SELECT id, code, name, applies_to, rate_percent, hsn_sac_code, effective_from FROM tax_rules WHERE is_active = 1 ORDER BY applies_to ASC, code ASC');
    sendJson(ctx.res, 200, {
      platformFeeFlat: Number(await getSetting(ctx.db, 'platform_fee_flat', 0)),
      defaultPackagingFee: Number(await getSetting(ctx.db, 'default_packaging_fee', 0)),
      defaultFoodTaxPercent: Number(await getSetting(ctx.db, 'tax_percent', ctx.config.defaults.taxPercent)),
      taxRules: rules,
    });
  });

  router.get('/api/admin/tax-rules', requirePermission('finance.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { taxRules: await ctx.db.all('SELECT * FROM tax_rules ORDER BY applies_to ASC, code ASC') });
  });

  router.post('/api/admin/tax-rules', requirePermission('finance.manage'), async (ctx) => {
    const code = cleanString(ctx.body.code, { min: 2, max: 40, field: 'code' }).toUpperCase();
    const name = cleanString(ctx.body.name, { min: 2, max: 120, field: 'name' });
    const appliesTo = validateEnum(ctx.body.appliesTo, ['food', 'delivery', 'packaging', 'platform'], 'appliesTo');
    const ratePercent = validateNumber(ctx.body.ratePercent, { min: 0, max: 40, field: 'ratePercent' });
    const hsnSacCode = optionalString(ctx.body.hsnSacCode, { max: 20 });
    const id = randomId();
    try {
      await ctx.db.run(
        'INSERT INTO tax_rules (id, code, name, applies_to, rate_percent, hsn_sac_code, is_active, effective_from) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
        [id, code, name, appliesTo, ratePercent, hsnSacCode, optionalString(ctx.body.effectiveFrom, { max: 40 })]
      );
    } catch {
      throw conflict(`Tax rule '${code}' already exists`);
    }
    await recordAudit(ctx.db, ctx, { action: 'tax_rule.created', targetType: 'tax_rule', targetId: id, metadata: { code, appliesTo, ratePercent } });
    sendJson(ctx.res, 201, { taxRule: await ctx.db.get('SELECT * FROM tax_rules WHERE id = ?', [id]) });
  });

  router.patch('/api/admin/tax-rules/:id', requirePermission('finance.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM tax_rules WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Tax rule not found');
    const ratePercent = ctx.body.ratePercent !== undefined ? validateNumber(ctx.body.ratePercent, { min: 0, max: 40 }) : row.rate_percent;
    const isActive = ctx.body.isActive !== undefined ? (validateBoolean(ctx.body.isActive) ? 1 : 0) : row.is_active;
    await ctx.db.run('UPDATE tax_rules SET rate_percent = ?, is_active = ? WHERE id = ?', [ratePercent, isActive, row.id]);
    sendJson(ctx.res, 200, { taxRule: await ctx.db.get('SELECT * FROM tax_rules WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Part 13: Checkout Sessions with Expiring Server-Side Price Lock
  // =========================================================
  router.post('/api/checkout/sessions', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, res } = ctx;
    const addressId = cleanString(body.addressId, { min: 1, max: 100, field: 'addressId' });
    const paymentMethod = validateEnum(body.paymentMethod || 'cod', ['cod', 'upi', 'online', 'card'], 'paymentMethod');
    const address = await db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [addressId, user.id]);
    if (!address) throw notFound('Delivery address not found');

    const summary = await buildCartSummary(db, config, providers, user.id, addressId);
    if (!summary.restaurant || summary.items.length === 0) {
      throw badRequest('Your cart is empty', 'EMPTY_CART');
    }
    await assertRestaurantOrderable(db, summary.restaurant.id);
    if (summary.couponCode && summary.couponError) {
      throw conflict(summary.couponError, summary.couponErrorCode || 'COUPON_INVALID');
    }

    const platformFee = roundMoney(Number(await getSetting(db, 'platform_fee_flat', 0)));
    const defaultPkg = Number(await getSetting(db, 'default_packaging_fee', 0));
    let itemPkg = 0;
    for (const ci of summary.items) {
      const fi = await db.get('SELECT packaging_fee FROM food_items WHERE id = ?', [ci.foodItemId]);
      itemPkg += Number(fi?.packaging_fee || 0) * ci.quantity;
    }
    const packagingFee = roundMoney(Math.max(defaultPkg, itemPkg));
    const totalAmount = roundMoney(summary.pricing.totalAmount + packagingFee + platformFee);

    const snapshot = {
      ...summary.pricing,
      packagingFee,
      platformFee,
      totalAmount,
      itemCount: summary.items.reduce((sum, i) => sum + i.quantity, 0),
    };

    const id = randomId();
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    await db.run(
      `INSERT INTO checkout_sessions (id, user_id, cart_id, restaurant_id, address_id, payment_method, status, pricing_snapshot_json, currency, total_amount, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
      [id, user.id, summary.id, summary.restaurant.id, addressId, paymentMethod, JSON.stringify(snapshot), snapshot.currency, totalAmount, expiresAt]
    );
    sendJson(res, 201, {
      session: {
        id,
        status: 'open',
        restaurantId: summary.restaurant.id,
        addressId,
        paymentMethod,
        pricing: snapshot,
        expiresAt,
      },
    });
  });

  router.get('/api/checkout/sessions/:id', requireAuth, async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM checkout_sessions WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Checkout session not found');
    if (row.user_id !== ctx.user.id && ctx.user.role !== 'admin' && ctx.user.role !== 'super_admin') {
      throw forbidden('Not authorized');
    }
    let status = row.status;
    if (status === 'open' && new Date(row.expires_at).getTime() <= Date.now()) {
      status = 'expired';
      await ctx.db.run("UPDATE checkout_sessions SET status = 'expired' WHERE id = ?", [row.id]);
    }
    sendJson(ctx.res, 200, {
      session: {
        id: row.id,
        status,
        restaurantId: row.restaurant_id,
        addressId: row.address_id,
        paymentMethod: row.payment_method,
        pricing: parseJsonSafe(row.pricing_snapshot_json, {}),
        totalAmount: Number(row.total_amount),
        currency: row.currency,
        expiresAt: row.expires_at,
        orderId: row.order_id,
      },
    });
  });

  router.post('/api/checkout/sessions/:id/cancel', requireAuth, async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM checkout_sessions WHERE id = ? AND user_id = ?', [ctx.params.id, ctx.user.id]);
    if (!row) throw notFound('Checkout session not found');
    if (row.status !== 'open') throw conflict(`Session is already ${row.status}`);
    await ctx.db.run("UPDATE checkout_sessions SET status = 'cancelled' WHERE id = ?", [row.id]);
    sendJson(ctx.res, 200, { cancelled: true, sessionId: row.id });
  });
}
