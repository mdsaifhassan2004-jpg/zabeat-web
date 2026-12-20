import { randomId } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden, conflict } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validateBoolean,
  validateEnum,
  validateNumber,
  sanitizeCsvCell,
  parseJsonSafe,
  parsePagination,
} from '../../utils/validator.js';
import { sendJson, sendText, getClientIp } from '../../utils/http.js';
import { requireAuth, requireRoles, requirePermission } from '../../middleware/auth.js';
import { recordAudit, computeAuditHash } from '../../services/auditService.js';
import { notifyUser } from '../../services/notificationService.js';
import { haversineKm } from '../../providers/mapsProvider.js';
import { issueDeliveryOtp } from '../orders/orders.routes.js';

async function assertRestaurantOwnerOrAdmin(db, restaurantId, user) {
  const rest = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
  if (!rest) throw notFound('Restaurant not found');
  if (user.role !== 'super_admin' && user.role !== 'admin' && rest.owner_user_id !== user.id) {
    throw forbidden('You do not own this restaurant');
  }
  return rest;
}

export function registerPlatformRoutes(router) {
  // =========================================================
  // Part 56: Runtime Observability Metrics
  // =========================================================
  router.get('/api/admin/metrics', requirePermission('dashboard.view'), (ctx) => {
    sendJson(ctx.res, 200, {
      service: 'zabeat-backend',
      dbDialect: ctx.db.dialect,
      metrics: ctx.metrics ? ctx.metrics.snapshot() : {},
      timestamp: new Date().toISOString(),
    });
  });

  // =========================================================
  // Part 54: Audit Log Hash-Chain Verifier & CSV Export
  // =========================================================
  router.get('/api/admin/audit-logs/verify', requirePermission('audit.view'), async (ctx) => {
    const orderSql = ctx.db.dialect === 'postgres'
      ? 'ORDER BY created_at ASC, id ASC'
      : 'ORDER BY created_at ASC, rowid ASC';
    const rows = await ctx.db.all(`SELECT * FROM admin_audit_logs WHERE entry_hash IS NOT NULL ${orderSql}`);
    let expectedPrev = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if ((r.prev_hash || null) !== expectedPrev) {
        sendJson(ctx.res, 200, { valid: false, checked: i + 1, brokenAtId: r.id, reason: 'PREV_HASH_MISMATCH' });
        return;
      }
      const recomputed = computeAuditHash({
        id: r.id,
        prevHash: r.prev_hash,
        actorUserId: r.actor_user_id,
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        metadataJson: r.metadata_json,
        ipAddress: r.ip_address,
        requestId: r.request_id,
      });
      if (recomputed !== r.entry_hash) {
        sendJson(ctx.res, 200, { valid: false, checked: i + 1, brokenAtId: r.id, reason: 'ENTRY_HASH_MISMATCH' });
        return;
      }
      expectedPrev = r.entry_hash;
    }
    sendJson(ctx.res, 200, { valid: true, checked: rows.length, latestHash: expectedPrev });
  });

  router.get('/api/admin/audit-logs/export.csv', requirePermission('audit.view'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.action) { where.push('action = ?'); params.push(String(ctx.query.action)); }
    if (ctx.query.actorRole) { where.push('actor_role = ?'); params.push(String(ctx.query.actorRole)); }
    if (ctx.query.targetType) { where.push('target_type = ?'); params.push(String(ctx.query.targetType)); }
    if (ctx.query.from) { where.push('created_at >= ?'); params.push(String(ctx.query.from)); }
    if (ctx.query.to) { where.push('created_at <= ?'); params.push(String(ctx.query.to)); }

    const rows = await ctx.db.all(
      `SELECT id, created_at, actor_user_id, actor_role, action, target_type, target_id, ip_address, request_id, entry_hash
       FROM admin_audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 2000`,
      params
    );
    const header = ['ID', 'Timestamp', 'Actor User ID', 'Actor Role', 'Action', 'Target Type', 'Target ID', 'IP', 'Request ID', 'Entry Hash'];
    const lines = [
      header.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => [
        r.id, r.created_at, r.actor_user_id, r.actor_role, r.action, r.target_type, r.target_id, r.ip_address, r.request_id, r.entry_hash,
      ].map(sanitizeCsvCell).join(',')),
    ];
    sendText(ctx.res, 200, lines.join('\n'), 'text/csv; charset=utf-8', {
      'Content-Disposition': 'attachment; filename="zabeat-audit-logs.csv"',
    });
  });

  // =========================================================
  // Part 52: Feature Flags
  // =========================================================
  router.get('/api/admin/feature-flags', requirePermission('settings.manage'), async (ctx) => {
    const flags = (await ctx.db.all('SELECT * FROM feature_flags ORDER BY key ASC')).map((f) => ({
      key: f.key,
      description: f.description,
      isEnabled: Boolean(f.is_enabled),
      scope: f.scope,
      allowedCities: parseJsonSafe(f.allowed_cities_json, []),
      updatedBy: f.updated_by,
      updatedAt: f.updated_at,
    }));
    sendJson(ctx.res, 200, { flags });
  });

  router.post('/api/admin/feature-flags', requirePermission('settings.manage'), async (ctx) => {
    const key = cleanString(ctx.body.key, { min: 2, max: 80, field: 'key' }).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (key.length < 2 || !/[a-z0-9]/.test(key)) throw badRequest('Feature flag key must contain letters or numbers');
    const description = cleanString(ctx.body.description || '', { max: 300 });
    const isEnabled = validateBoolean(ctx.body.isEnabled, false);
    const scope = validateEnum(ctx.body.scope || 'global', ['global', 'city'], 'scope');
    const allowedCities = Array.isArray(ctx.body.allowedCities)
      ? ctx.body.allowedCities.map((c) => cleanString(String(c), { min: 1, max: 80 })).slice(0, 100)
      : [];
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO feature_flags (key, description, is_enabled, scope, allowed_cities_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET description = excluded.description, is_enabled = excluded.is_enabled,
         scope = excluded.scope, allowed_cities_json = excluded.allowed_cities_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      [key, description, isEnabled ? 1 : 0, scope, JSON.stringify(allowedCities), ctx.user.id, now]
    );
    await recordAudit(ctx.db, ctx, { action: 'feature_flag.upserted', targetType: 'feature_flag', targetId: key, metadata: { isEnabled, scope, allowedCities } });
    sendJson(ctx.res, 201, { flag: { key, description, isEnabled, scope, allowedCities, updatedAt: now } });
  });

  router.patch('/api/admin/feature-flags/:key', requirePermission('settings.manage'), async (ctx) => {
    const existing = await ctx.db.get('SELECT * FROM feature_flags WHERE key = ?', [ctx.params.key]);
    if (!existing) throw notFound('Feature flag not found');
    const isEnabled = ctx.body.isEnabled !== undefined ? validateBoolean(ctx.body.isEnabled) : Boolean(existing.is_enabled);
    const scope = ctx.body.scope !== undefined ? validateEnum(ctx.body.scope, ['global', 'city'], 'scope') : existing.scope;
    const allowedCities = Array.isArray(ctx.body.allowedCities)
      ? ctx.body.allowedCities.map((c) => cleanString(String(c), { min: 1, max: 80 })).slice(0, 100)
      : parseJsonSafe(existing.allowed_cities_json, []);
    const now = new Date().toISOString();
    await ctx.db.run(
      'UPDATE feature_flags SET is_enabled = ?, scope = ?, allowed_cities_json = ?, updated_by = ?, updated_at = ? WHERE key = ?',
      [isEnabled ? 1 : 0, scope, JSON.stringify(allowedCities), ctx.user.id, now, ctx.params.key]
    );
    await recordAudit(ctx.db, ctx, { action: 'feature_flag.updated', targetType: 'feature_flag', targetId: ctx.params.key, metadata: { isEnabled, scope } });
    sendJson(ctx.res, 200, { flag: { key: ctx.params.key, isEnabled, scope, allowedCities, updatedAt: now } });
  });

  // =========================================================
  // Part 53: Admin User Directory, Role Assignment & Maker-Checker Approvals
  // =========================================================
  router.get('/api/admin/users', requirePermission('roles.manage'), async (ctx) => {
    const { page, limit, offset } = parsePagination(ctx.query);
    const where = ['1=1'];
    const params = [];
    if (ctx.query.role) { where.push('r.name = ?'); params.push(String(ctx.query.role)); }
    if (ctx.query.q) {
      const like = `%${String(ctx.query.q).trim().toLowerCase()}%`;
      where.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.phone) LIKE ?)');
      params.push(like, like, like);
    }
    const total = (await ctx.db.get(`SELECT COUNT(*) AS cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE ${where.join(' AND ')}`, params)).cnt;
    const users = await ctx.db.all(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.last_login_at, u.created_at, r.id AS role_id, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE ${where.join(' AND ')} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    sendJson(ctx.res, 200, { users, pagination: { page, limit, total } });
  });

  router.patch('/api/admin/users/:id/role', requirePermission('roles.manage'), async (ctx) => {
    const target = await ctx.db.get(
      'SELECT u.id, u.role_id, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?',
      [ctx.params.id]
    );
    if (!target) throw notFound('User not found');
    const roleName = cleanString(ctx.body.role, { min: 2, max: 60, field: 'role' });
    const nextRole = await ctx.db.get('SELECT id, name FROM roles WHERE name = ?', [roleName]);
    if (!nextRole) throw badRequest(`Unknown role: ${roleName}`);
    if (target.id === ctx.user.id && target.role_name === 'super_admin' && nextRole.name !== 'super_admin') {
      throw badRequest('You cannot remove your own super_admin role');
    }
    await ctx.db.run('UPDATE users SET role_id = ?, updated_at = ? WHERE id = ?', [nextRole.id, new Date().toISOString(), target.id]);
    await recordAudit(ctx.db, ctx, {
      action: 'user.role_updated',
      targetType: 'user',
      targetId: target.id,
      metadata: { fromRole: target.role_name, toRole: nextRole.name },
    });
    sendJson(ctx.res, 200, { updated: true, userId: target.id, role: nextRole.name });
  });

  router.get('/api/admin/approvals', requirePermission('audit.view'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.status) { where.push('ar.status = ?'); params.push(String(ctx.query.status)); }
    const approvals = (await ctx.db.all(
      `SELECT ar.*, req_u.full_name AS requested_by_name, rev_u.full_name AS reviewed_by_name
       FROM approval_requests ar
       JOIN users req_u ON req_u.id = ar.requested_by
       LEFT JOIN users rev_u ON rev_u.id = ar.reviewed_by
       WHERE ${where.join(' AND ')} ORDER BY ar.created_at DESC LIMIT 100`,
      params
    )).map((a) => ({ ...a, payload: parseJsonSafe(a.payload_json, {}) }));
    sendJson(ctx.res, 200, { approvals });
  });

  router.post('/api/admin/approvals', requirePermission('dashboard.view'), async (ctx) => {
    const requestType = validateEnum(ctx.body.requestType, ['refund', 'settlement', 'setting_change', 'role_change', 'data_deletion'], 'requestType');
    const targetType = cleanString(ctx.body.targetType, { min: 2, max: 60, field: 'targetType' });
    const targetId = optionalString(ctx.body.targetId, { max: 100 });
    const reason = cleanString(ctx.body.reason || '', { min: 3, max: 500, field: 'reason' });
    const payload = ctx.body.payload && typeof ctx.body.payload === 'object' ? ctx.body.payload : {};
    const id = randomId();
    await ctx.db.run(
      `INSERT INTO approval_requests (id, request_type, target_type, target_id, payload_json, reason, status, requested_by)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [id, requestType, targetType, targetId, JSON.stringify(payload), reason, ctx.user.id]
    );
    await recordAudit(ctx.db, ctx, { action: 'approval.requested', targetType: 'approval_request', targetId: id, metadata: { requestType, targetType, targetId } });
    sendJson(ctx.res, 201, { approval: await ctx.db.get('SELECT * FROM approval_requests WHERE id = ?', [id]) });
  });

  router.post('/api/admin/approvals/:id/review', requirePermission('roles.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM approval_requests WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Approval request not found');
    if (row.status !== 'pending') throw conflict(`Approval request is already ${row.status}`);
    // Maker-Checker rule (Part 53): creator cannot self-approve sensitive requests.
    if (row.requested_by === ctx.user.id) {
      throw forbidden('Maker-checker violation: you cannot review your own approval request');
    }
    const decision = validateEnum(ctx.body.decision, ['approved', 'rejected'], 'decision');
    const reviewNotes = optionalString(ctx.body.reviewNotes, { max: 500 });
    const now = new Date().toISOString();
    await ctx.db.run(
      'UPDATE approval_requests SET status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ? WHERE id = ?',
      [decision, ctx.user.id, reviewNotes, now, row.id]
    );
    await recordAudit(ctx.db, ctx, { action: `approval.${decision}`, targetType: 'approval_request', targetId: row.id, metadata: { requestType: row.request_type, reviewNotes } });
    sendJson(ctx.res, 200, { approval: await ctx.db.get('SELECT * FROM approval_requests WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Parts 50/60/61/63 & Matrix: Service Areas / Delivery Zones
  // =========================================================
  router.get('/api/service-areas', async (ctx) => {
    const where = ['is_active = 1'];
    const params = [];
    if (ctx.query.state) { where.push('LOWER(state) = LOWER(?)'); params.push(String(ctx.query.state).trim()); }
    if (ctx.query.city) { where.push('LOWER(city) = LOWER(?)'); params.push(String(ctx.query.city).trim()); }
    const areas = await ctx.db.all(`SELECT * FROM service_areas WHERE ${where.join(' AND ')} ORDER BY state ASC, city ASC`, params);
    sendJson(ctx.res, 200, { serviceAreas: areas });
  });

  router.get('/api/admin/service-areas', requirePermission('settings.manage'), async (ctx) => {
    const areas = await ctx.db.all('SELECT * FROM service_areas ORDER BY state ASC, city ASC, postal_code ASC');
    sendJson(ctx.res, 200, { serviceAreas: areas });
  });

  router.post('/api/admin/service-areas', requirePermission('settings.manage'), async (ctx) => {
    const country = cleanString(ctx.body.country || 'IN', { min: 2, max: 4, field: 'country' }).toUpperCase();
    const state = cleanString(ctx.body.state, { min: 2, max: 100, field: 'state' });
    const district = optionalString(ctx.body.district, { max: 100 });
    const city = cleanString(ctx.body.city, { min: 2, max: 100, field: 'city' });
    const postalCode = optionalString(ctx.body.postalCode, { max: 20 });
    const launchStage = validateEnum(ctx.body.launchStage || 'pilot', ['planned', 'pilot', 'active', 'paused'], 'launchStage');
    const isActive = validateBoolean(ctx.body.isActive, true);
    const deliveryFeeOverride = validateNumber(ctx.body.deliveryFeeOverride, { min: 0, max: 1000, required: false });
    const minOrderOverride = validateNumber(ctx.body.minOrderOverride, { min: 0, max: 10000, required: false });
    const id = randomId();
    await ctx.db.run(
      `INSERT INTO service_areas (id, country, state, district, city, postal_code, launch_stage, is_active, delivery_fee_override, min_order_override)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, country, state, district, city, postalCode, launchStage, isActive ? 1 : 0, deliveryFeeOverride, minOrderOverride]
    );
    await recordAudit(ctx.db, ctx, { action: 'service_area.created', targetType: 'service_area', targetId: id, metadata: { state, city, launchStage } });
    sendJson(ctx.res, 201, { serviceArea: await ctx.db.get('SELECT * FROM service_areas WHERE id = ?', [id]) });
  });

  router.patch('/api/admin/service-areas/:id', requirePermission('settings.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM service_areas WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Service area not found');
    const launchStage = ctx.body.launchStage !== undefined ? validateEnum(ctx.body.launchStage, ['planned', 'pilot', 'active', 'paused'], 'launchStage') : row.launch_stage;
    const isActive = ctx.body.isActive !== undefined ? (validateBoolean(ctx.body.isActive) ? 1 : 0) : row.is_active;
    const fee = ctx.body.deliveryFeeOverride !== undefined ? validateNumber(ctx.body.deliveryFeeOverride, { min: 0, max: 1000, required: false }) : row.delivery_fee_override;
    const minOrd = ctx.body.minOrderOverride !== undefined ? validateNumber(ctx.body.minOrderOverride, { min: 0, max: 10000, required: false }) : row.min_order_override;
    await ctx.db.run(
      'UPDATE service_areas SET launch_stage = ?, is_active = ?, delivery_fee_override = ?, min_order_override = ?, updated_at = ? WHERE id = ?',
      [launchStage, isActive, fee, minOrd, new Date().toISOString(), row.id]
    );
    await recordAudit(ctx.db, ctx, { action: 'service_area.updated', targetType: 'service_area', targetId: row.id, metadata: { launchStage, isActive: Boolean(isActive) } });
    sendJson(ctx.res, 200, { serviceArea: await ctx.db.get('SELECT * FROM service_areas WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Matrix: Restaurant Operating Hours & Temporary Closures
  // =========================================================
  router.get('/api/partner/restaurants/:id/hours', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestaurantOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const hours = await ctx.db.all('SELECT * FROM restaurant_operating_hours WHERE restaurant_id = ? ORDER BY day_of_week ASC', [ctx.params.id]);
    const closures = await ctx.db.all('SELECT * FROM restaurant_closures WHERE restaurant_id = ? ORDER BY starts_at DESC LIMIT 50', [ctx.params.id]);
    sendJson(ctx.res, 200, { hours, closures });
  });

  router.put('/api/partner/restaurants/:id/hours', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestaurantOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const schedule = Array.isArray(ctx.body.hours) ? ctx.body.hours : null;
    if (!schedule) throw badRequest('Provide hours array');
    const hhmmRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    await ctx.db.transaction(async () => {
      await ctx.db.run('DELETE FROM restaurant_operating_hours WHERE restaurant_id = ?', [ctx.params.id]);
      for (const entry of schedule.slice(0, 7)) {
        const dow = validateNumber(entry.dayOfWeek, { min: 0, max: 6, integer: true, field: 'dayOfWeek' });
        const openTime = cleanString(entry.openTime || '09:00', { min: 5, max: 5, field: 'openTime' });
        const closeTime = cleanString(entry.closeTime || '23:00', { min: 5, max: 5, field: 'closeTime' });
        if (!hhmmRe.test(openTime) || !hhmmRe.test(closeTime)) throw badRequest('openTime/closeTime must be HH:MM');
        const isClosed = validateBoolean(entry.isClosed, false) ? 1 : 0;
        await ctx.db.run(
          `INSERT INTO restaurant_operating_hours (id, restaurant_id, day_of_week, open_time, close_time, is_closed)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [randomId(), ctx.params.id, dow, openTime, closeTime, isClosed]
        );
      }
    });
    const hours = await ctx.db.all('SELECT * FROM restaurant_operating_hours WHERE restaurant_id = ? ORDER BY day_of_week ASC', [ctx.params.id]);
    sendJson(ctx.res, 200, { hours });
  });

  router.post('/api/partner/restaurants/:id/closures', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestaurantOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const startsAt = cleanString(ctx.body.startsAt, { min: 10, max: 40, field: 'startsAt' });
    const endsAt = cleanString(ctx.body.endsAt, { min: 10, max: 40, field: 'endsAt' });
    const startMs = new Date(startsAt).getTime();
    const endMs = new Date(endsAt).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) throw badRequest('startsAt and endsAt must be valid ISO timestamps');
    if (endMs <= startMs) throw badRequest('endsAt must be after startsAt');
    const reason = cleanString(ctx.body.reason || '', { max: 300 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO restaurant_closures (id, restaurant_id, starts_at, ends_at, reason) VALUES (?, ?, ?, ?, ?)',
      [id, ctx.params.id, startsAt, endsAt, reason]
    );
    sendJson(ctx.res, 201, { closure: await ctx.db.get('SELECT * FROM restaurant_closures WHERE id = ?', [id]) });
  });

  router.delete('/api/partner/restaurants/:id/closures/:closureId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestaurantOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    await ctx.db.run('DELETE FROM restaurant_closures WHERE id = ? AND restaurant_id = ?', [ctx.params.closureId, ctx.params.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  // =========================================================
  // Matrix: Customer Favorites / Wishlist
  // =========================================================
  router.get('/api/favorites', requireAuth, async (ctx) => {
    const rows = await ctx.db.all('SELECT * FROM favorites WHERE user_id = ? ORDER BY created_at DESC', [ctx.user.id]);
    const restaurantIds = rows.filter((r) => r.target_type === 'restaurant').map((r) => r.target_id);
    const foodIds = rows.filter((r) => r.target_type === 'food_item').map((r) => r.target_id);
    const restaurants = [];
    for (const rid of restaurantIds) {
      const rest = await ctx.db.get('SELECT id, name, slug, city, logo_url, rating_avg, halal_status FROM restaurants WHERE id = ?', [rid]);
      if (rest) restaurants.push(rest);
    }
    const foodItems = [];
    for (const fid of foodIds) {
      const fi = await ctx.db.get('SELECT id, restaurant_id, name, price, image_url, is_veg, is_available, halal_status FROM food_items WHERE id = ?', [fid]);
      if (fi) foodItems.push(fi);
    }
    sendJson(ctx.res, 200, { favorites: rows, restaurants, foodItems });
  });

  router.post('/api/favorites', requireAuth, async (ctx) => {
    const targetType = validateEnum(ctx.body.targetType, ['restaurant', 'food_item'], 'targetType');
    const targetId = cleanString(ctx.body.targetId, { min: 1, max: 100, field: 'targetId' });
    const table = targetType === 'restaurant' ? 'restaurants' : 'food_items';
    if (!await ctx.db.get(`SELECT id FROM ${table} WHERE id = ?`, [targetId])) {
      throw notFound(`${targetType} not found`);
    }
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO favorites (id, user_id, target_type, target_id) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, target_type, target_id) DO NOTHING',
      [id, ctx.user.id, targetType, targetId]
    );
    sendJson(ctx.res, 201, { saved: true, targetType, targetId });
  });

  router.delete('/api/favorites/:targetType/:targetId', requireAuth, async (ctx) => {
    const targetType = validateEnum(ctx.params.targetType, ['restaurant', 'food_item'], 'targetType');
    await ctx.db.run(
      'DELETE FROM favorites WHERE user_id = ? AND target_type = ? AND target_id = ?',
      [ctx.user.id, targetType, ctx.params.targetId]
    );
    sendJson(ctx.res, 200, { removed: true });
  });

  // =========================================================
  // Matrix: Automatic Delivery Partner Assignment (nearest free approved online rider)
  // =========================================================
  router.post('/api/admin/orders/:orderId/auto-assign-delivery', requirePermission('delivery.manage'), async (ctx) => {
    const { db, config, providers, params, user, res } = ctx;
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order) throw notFound('Order not found');
    if (!['ready_for_pickup', 'confirmed', 'preparing'].includes(order.status)) {
      throw conflict(`Order cannot be auto-assigned in status '${order.status}'`);
    }
    if (order.delivery_partner_id) {
      throw conflict('Order already has an assigned delivery partner');
    }
    const rest = await db.get('SELECT latitude, longitude, name FROM restaurants WHERE id = ?', [order.restaurant_id]);
    const candidates = await db.all(
      `SELECT dp.*, u.full_name
       FROM delivery_partners dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.approval_status = 'approved'
         AND dp.is_online = 1
         AND u.is_active = 1
         AND NOT EXISTS (
           SELECT 1 FROM delivery_assignments da
           WHERE da.delivery_partner_id = dp.id AND da.status IN ('accepted', 'picked_up', 'out_for_delivery')
         )`
    );
    if (candidates.length === 0) {
      throw conflict('No eligible online delivery partner is currently available', 'NO_DELIVERY_PARTNER_AVAILABLE');
    }

    const ranked = candidates
      .map((c) => {
        const dist = haversineKm(rest?.latitude, rest?.longitude, c.current_latitude, c.current_longitude);
        return { ...c, distanceKm: dist === null ? Number.MAX_SAFE_INTEGER : dist };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm || (a.total_deliveries - b.total_deliveries));
    const chosen = ranked[0];

    const now = new Date().toISOString();
    const assignmentId = randomId();
    await db.transaction(async () => {
      await db.run(
        "INSERT INTO delivery_assignments (id, order_id, delivery_partner_id, status, assigned_by) VALUES (?, ?, ?, 'accepted', ?)",
        [assignmentId, order.id, chosen.id, user.id]
      );
      await db.run(
        "UPDATE orders SET delivery_partner_id = ?, status = CASE WHEN status = 'ready_for_pickup' THEN 'assigned_to_delivery_partner' ELSE status END, updated_at = ? WHERE id = ?",
        [chosen.id, now, order.id]
      );
      await db.run(
        `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
         VALUES (?, ?, ?, ?, ?, ?, 'Auto-assigned to nearest available partner')`,
        [randomId(), order.id, order.status, order.status === 'ready_for_pickup' ? 'assigned_to_delivery_partner' : order.status, user.id, user.role]
      );
      await issueDeliveryOtp(db, config, order.id, order.customer_user_id, assignmentId);
      await recordAudit(db, ctx, { action: 'delivery.auto_assign', targetType: 'order', targetId: order.id, metadata: { partnerId: chosen.id, distanceKm: chosen.distanceKm === Number.MAX_SAFE_INTEGER ? null : chosen.distanceKm } });
    });

    await notifyUser(db, providers, {
      userId: chosen.user_id,
      title: `Delivery assigned: ${order.order_number}`,
      body: `Pick up from ${rest?.name || 'restaurant'}.`,
      eventType: 'delivery_assigned',
      referenceType: 'order',
      referenceId: order.id,
    }).catch(() => {});

    sendJson(res, 200, {
      assignmentId,
      assignedPartner: {
        id: chosen.id,
        fullName: chosen.full_name,
        distanceKm: chosen.distanceKm === Number.MAX_SAFE_INTEGER ? null : chosen.distanceKm,
      },
      order: await db.get('SELECT * FROM orders WHERE id = ?', [order.id]),
    });
  });

  // =========================================================
  // Parts 46/47/49: Growth, Onboarding Funnel & Search Analytics
  // =========================================================
  router.get('/api/admin/analytics/growth', requirePermission('dashboard.view'), async (ctx) => {
    const byChannel = await ctx.db.all(
      'SELECT channel, COUNT(*) AS signups FROM acquisition_events GROUP BY channel ORDER BY signups DESC LIMIT 20'
    );
    const onboardingFunnel = await ctx.db.all(
      'SELECT approval_status, COUNT(*) AS count FROM restaurants GROUP BY approval_status'
    );
    const halalFunnel = await ctx.db.all(
      'SELECT halal_status, COUNT(*) AS count FROM restaurants GROUP BY halal_status'
    );
    const byCity = await ctx.db.all(
      'SELECT city, state, COUNT(*) AS restaurants_count FROM restaurants GROUP BY city, state ORDER BY restaurants_count DESC LIMIT 20'
    );
    sendJson(ctx.res, 200, { byChannel, onboardingFunnel, halalFunnel, byCity });
  });

  router.get('/api/admin/analytics/search', requirePermission('dashboard.view'), async (ctx) => {
    const topQueries = await ctx.db.all(
      `SELECT LOWER(query_text) AS query, COUNT(*) AS searches, AVG(results_count) AS avg_results
       FROM search_events GROUP BY LOWER(query_text) ORDER BY searches DESC LIMIT 25`
    );
    const zeroResultQueries = await ctx.db.all(
      `SELECT LOWER(query_text) AS query, COUNT(*) AS searches
       FROM search_events WHERE results_count = 0 GROUP BY LOWER(query_text) ORDER BY searches DESC LIMIT 25`
    );
    sendJson(ctx.res, 200, { topQueries, zeroResultQueries });
  });

  // =========================================================
  // Part 62: Outbox Event Inspection
  // =========================================================
  router.get('/api/admin/outbox', requirePermission('audit.view'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.status) { where.push('status = ?'); params.push(String(ctx.query.status)); }
    const events = (await ctx.db.all(
      `SELECT * FROM outbox_events WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 100`,
      params
    )).map((e) => ({ ...e, payload: parseJsonSafe(e.payload_json, {}) }));
    sendJson(ctx.res, 200, { events });
  });

  // =========================================================
  // Part 43/63: Privacy, Consents, DSAR Export & Account Deletion Requests
  // =========================================================
  router.get('/api/me/consents', requireAuth, async (ctx) => {
    const consents = await ctx.db.all(
      'SELECT id, consent_type, granted, policy_version, created_at FROM user_consents WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { consents });
  });

  router.post('/api/me/consents', requireAuth, async (ctx) => {
    const consentType = validateEnum(ctx.body.consentType, ['terms', 'privacy', 'marketing_sms', 'marketing_push', 'marketing_email', 'location'], 'consentType');
    const granted = validateBoolean(ctx.body.granted, true) ? 1 : 0;
    const policyVersion = cleanString(ctx.body.policyVersion || '1.0', { min: 1, max: 20 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO user_consents (id, user_id, consent_type, granted, policy_version, ip_address) VALUES (?, ?, ?, ?, ?, ?)',
      [id, ctx.user.id, consentType, granted, policyVersion, getClientIp(ctx.req, ctx.config?.trustProxyHops ?? 0)]
    );
    sendJson(ctx.res, 201, { consent: { id, consentType, granted: Boolean(granted), policyVersion } });
  });

  router.get('/api/me/export', requireAuth, async (ctx) => {
    const profile = await ctx.db.get(
      'SELECT id, full_name, email, phone, avatar_url, email_verified_at, phone_verified_at, created_at FROM users WHERE id = ?',
      [ctx.user.id]
    );
    const addresses = await ctx.db.all('SELECT * FROM addresses WHERE user_id = ?', [ctx.user.id]);
    const orders = await ctx.db.all('SELECT id, order_number, status, payment_method, payment_status, total_amount, currency, created_at FROM orders WHERE customer_user_id = ?', [ctx.user.id]);
    const reviews = await ctx.db.all('SELECT id, order_id, restaurant_rating, delivery_rating, comment, created_at FROM reviews WHERE customer_user_id = ?', [ctx.user.id]);
    const consents = await ctx.db.all('SELECT consent_type, granted, policy_version, created_at FROM user_consents WHERE user_id = ?', [ctx.user.id]);
    const favorites = await ctx.db.all('SELECT target_type, target_id, created_at FROM favorites WHERE user_id = ?', [ctx.user.id]);
    sendJson(ctx.res, 200, {
      exportedAt: new Date().toISOString(),
      profile,
      addresses,
      orders,
      reviews,
      consents,
      favorites,
    });
  });

  router.post('/api/me/delete-request', requireAuth, async (ctx) => {
    const existing = await ctx.db.get("SELECT id FROM data_deletion_requests WHERE user_id = ? AND status = 'pending'", [ctx.user.id]);
    if (existing) throw conflict('You already have a pending deletion request');
    const reason = cleanString(ctx.body.reason || 'User requested account deletion', { max: 500 });
    const id = randomId();
    await ctx.db.run(
      "INSERT INTO data_deletion_requests (id, user_id, reason, status) VALUES (?, ?, ?, 'pending')",
      [id, ctx.user.id, reason]
    );
    await recordAudit(ctx.db, ctx, { action: 'privacy.deletion_requested', targetType: 'user', targetId: ctx.user.id, metadata: { requestId: id } });
    sendJson(ctx.res, 201, { request: await ctx.db.get('SELECT * FROM data_deletion_requests WHERE id = ?', [id]) });
  });

  router.get('/api/admin/privacy/deletion-requests', requirePermission('customers.manage'), async (ctx) => {
    const requests = await ctx.db.all(
      `SELECT dr.*, u.full_name, u.email, u.phone
       FROM data_deletion_requests dr JOIN users u ON u.id = dr.user_id
       ORDER BY dr.created_at DESC LIMIT 100`
    );
    sendJson(ctx.res, 200, { requests });
  });

  router.post('/api/admin/privacy/deletion-requests/:id/process', requirePermission('customers.manage'), async (ctx) => {
    const reqRow = await ctx.db.get('SELECT * FROM data_deletion_requests WHERE id = ?', [ctx.params.id]);
    if (!reqRow) throw notFound('Deletion request not found');
    if (reqRow.status !== 'pending') throw conflict(`Request already ${reqRow.status}`);
    const decision = validateEnum(ctx.body.decision, ['completed', 'rejected'], 'decision');
    const now = new Date().toISOString();

    await ctx.db.transaction(async () => {
      if (decision === 'completed') {
        // Anonymize PII while preserving immutable order/tax/audit records (Part 43/59/63).
        const anonTag = reqRow.user_id.slice(0, 8);
        await ctx.db.run(
          `UPDATE users
           SET full_name = ?, email = ?, phone = NULL, avatar_url = NULL, is_active = 0,
               email_verified_at = NULL, phone_verified_at = NULL, updated_at = ?
           WHERE id = ?`,
          [`Deleted User ${anonTag}`, `deleted-${anonTag}@anonymized.local`, now, reqRow.user_id]
        );
        await ctx.db.run('DELETE FROM addresses WHERE user_id = ?', [reqRow.user_id]);
        await ctx.db.run('DELETE FROM favorites WHERE user_id = ?', [reqRow.user_id]);
        await ctx.db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, reqRow.user_id]);
      }
      await ctx.db.run(
        'UPDATE data_deletion_requests SET status = ?, reviewed_by = ?, completed_at = ? WHERE id = ?',
        [decision, ctx.user.id, now, reqRow.id]
      );
      await recordAudit(ctx.db, ctx, { action: `privacy.deletion_${decision}`, targetType: 'user', targetId: reqRow.user_id, metadata: { deletionRequestId: reqRow.id } });
    });

    sendJson(ctx.res, 200, { request: await ctx.db.get('SELECT * FROM data_deletion_requests WHERE id = ?', [reqRow.id]) });
  });
}
