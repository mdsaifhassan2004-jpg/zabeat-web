import { randomId, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden, conflict, serviceUnavailable } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validateBoolean,
  validateEnum,
  validateNumber,
  parseJsonSafe,
} from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth, requireRoles, requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { getTrialBalance, postBalancedJournal } from '../../services/ledgerService.js';
import { computeDeliveryFee, evaluateServiceability } from '../../services/pricingService.js';
import { getSetting } from '../../services/earningsService.js';

async function assertOwnerStaffOrAdmin(db, restaurantId, user, { allowStaff = false } = {}) {
  const rest = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
  if (!rest) throw notFound('Restaurant not found');
  if (user.role === 'super_admin' || user.role === 'admin' || rest.owner_user_id === user.id) {
    return rest;
  }
  if (allowStaff) {
    const staff = await db.get(
      'SELECT id FROM restaurant_staff_members WHERE restaurant_id = ? AND user_id = ? AND is_active = 1',
      [restaurantId, user.id]
    );
    if (staff) return rest;
  }
  throw forbidden('You are not authorized to access this restaurant');
}

export function registerDomainRoutes(router) {
  // =========================================================
  // Part 15: Payment Webhook Audit & Reconciliation
  // =========================================================
  router.get('/api/admin/payments/webhooks', requirePermission('finance.manage'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.status) { where.push('processing_status = ?'); params.push(String(ctx.query.status)); }
    const events = await ctx.db.all(
      `SELECT id, provider, provider_event_id, event_type, signature_valid, processing_status,
              payload_sha256, failure_reason, order_id, payment_id, created_at, processed_at
       FROM payment_webhook_events
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC LIMIT 200`,
      params
    );
    sendJson(ctx.res, 200, { events });
  });

  router.get('/api/admin/payments/reconciliation', requirePermission('finance.manage'), async (ctx) => {
    const summary = await ctx.db.get(
      `SELECT COUNT(*) AS total_payments,
              COALESCE(SUM(CASE WHEN status = 'succeeded' THEN amount ELSE 0 END), 0) AS succeeded_amount,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN amount ELSE 0 END), 0) AS failed_amount,
              COALESCE(SUM(CASE WHEN status = 'pending' OR status = 'initiated' THEN amount ELSE 0 END), 0) AS pending_amount,
              COALESCE(SUM(CASE WHEN status = 'cod_pending' THEN amount ELSE 0 END), 0) AS cod_pending_amount,
              COALESCE(SUM(CASE WHEN status IN ('refunded', 'partially_refunded') THEN amount ELSE 0 END), 0) AS refunded_payments_amount
       FROM payments`
    );
    const mismatches = await ctx.db.all(
      `SELECT p.id AS payment_id, p.order_id, o.order_number, p.amount AS payment_amount, o.total_amount AS order_amount,
              p.status AS payment_status, o.payment_status AS order_payment_status
       FROM payments p
       JOIN orders o ON o.id = p.order_id
       WHERE ABS(p.amount - o.total_amount) > 0.01
       ORDER BY p.created_at DESC LIMIT 100`
    );
    const totalAttempts = (await ctx.db.get('SELECT COUNT(*) AS cnt FROM payment_attempts')).cnt;
    sendJson(ctx.res, 200, { summary, totalAttempts, mismatches });
  });

  // =========================================================
  // Part 16: Double-Entry Ledger, Trial Balance & COD Reconciliation
  // =========================================================
  router.get('/api/admin/finance/trial-balance', requirePermission('finance.manage'), async (ctx) => {
    sendJson(ctx.res, 200, await getTrialBalance(ctx.db));
  });

  router.get('/api/admin/finance/ledger', requirePermission('finance.manage'), async (ctx) => {
    const journals = await ctx.db.all(
      'SELECT * FROM financial_journals ORDER BY created_at DESC LIMIT 100'
    );
    const out = [];
    for (const j of journals) {
      const entries = await ctx.db.all(
        'SELECT account_code, debit_amount, credit_amount, counterparty_type, counterparty_id FROM financial_journal_entries WHERE journal_id = ?',
        [j.id]
      );
      out.push({ ...j, entries });
    }
    sendJson(ctx.res, 200, { journals: out });
  });

  router.post('/api/delivery/orders/:orderId/cod-collected', requireRoles('delivery_partner'), async (ctx) => {
    const { db, params, user, body, res } = ctx;
    const partner = await db.get('SELECT id FROM delivery_partners WHERE user_id = ?', [user.id]);
    if (!partner) throw forbidden('Delivery partner profile not found');
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order || order.delivery_partner_id !== partner.id) throw forbidden('Not assigned to this order');
    if (order.payment_method !== 'cod') throw badRequest('This order is not Cash on Delivery');

    const collectedAmount = roundMoney(validateNumber(body.collectedAmount ?? order.total_amount, { min: 0, max: 1000000 }));
    const notes = cleanString(body.notes || '', { max: 300 });
    const now = new Date().toISOString();
    const existing = await db.get('SELECT * FROM cod_collections WHERE order_id = ?', [order.id]);
    if (existing && existing.status === 'deposited') {
      throw conflict('COD collection is already reconciled and deposited');
    }

    await db.transaction(async () => {
      if (existing) {
        await db.run(
          "UPDATE cod_collections SET collected_amount = ?, status = 'collected', collected_at = ?, notes = ? WHERE id = ?",
          [collectedAmount, now, notes, existing.id]
        );
      } else {
        const pay = await db.get('SELECT id FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
        await db.run(
          `INSERT INTO cod_collections (id, order_id, payment_id, delivery_partner_id, expected_amount, collected_amount, status, collected_at, notes)
           VALUES (?, ?, ?, ?, ?, ?, 'collected', ?, ?)`,
          [randomId(), order.id, pay?.id || null, partner.id, order.total_amount, collectedAmount, now, notes]
        );
      }
      await db.run("UPDATE orders SET payment_status = 'paid', updated_at = ? WHERE id = ?", [now, order.id]);
    });

    sendJson(res, 200, { codCollection: await db.get('SELECT * FROM cod_collections WHERE order_id = ?', [order.id]) });
  });

  router.get('/api/admin/finance/cod-collections', requirePermission('finance.manage'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.status) { where.push('cc.status = ?'); params.push(String(ctx.query.status)); }
    const rows = await ctx.db.all(
      `SELECT cc.*, o.order_number, u.full_name AS partner_name
       FROM cod_collections cc
       JOIN orders o ON o.id = cc.order_id
       LEFT JOIN delivery_partners dp ON dp.id = cc.delivery_partner_id
       LEFT JOIN users u ON u.id = dp.user_id
       WHERE ${where.join(' AND ')} ORDER BY cc.created_at DESC LIMIT 200`,
      params
    );
    sendJson(ctx.res, 200, { collections: rows });
  });

  router.post('/api/admin/finance/cod-collections/:id/reconcile', requirePermission('finance.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM cod_collections WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('COD collection record not found');
    const decision = validateEnum(ctx.body.status, ['deposited', 'disputed'], 'status');
    const notes = optionalString(ctx.body.notes, { max: 300 });
    const now = new Date().toISOString();

    await ctx.db.transaction(async () => {
      await dbUpdateCod();
      async function dbUpdateCod() {
        await ctx.db.run(
          'UPDATE cod_collections SET status = ?, deposited_at = ?, reconciled_by = ?, notes = ? WHERE id = ?',
          [decision, decision === 'deposited' ? now : null, ctx.user.id, notes ?? row.notes, row.id]
        );
        if (decision === 'deposited' && Number(row.collected_amount) > 0 && row.status !== 'deposited') {
          await postBalancedJournal(ctx.db, {
            sourceModule: 'cod_reconciliation',
            sourceReferenceId: row.id,
            journalType: 'cod_deposit',
            description: `COD deposited for order ${row.order_id}`,
            entries: [
              { accountCode: '1030', debit: Number(row.collected_amount), credit: 0 },
              { accountCode: '1020', debit: 0, credit: Number(row.collected_amount), counterpartyType: 'delivery_partner', counterpartyId: row.delivery_partner_id },
            ],
          });
        }
        await recordAudit(ctx.db, ctx, { action: `cod.${decision}`, targetType: 'cod_collection', targetId: row.id, metadata: { collectedAmount: row.collected_amount } });
      }
    });

    sendJson(ctx.res, 200, { codCollection: await ctx.db.get('SELECT * FROM cod_collections WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Part 17: Failed Delivery, Return-to-Restaurant & Offer Expiry Sweep
  // =========================================================
  router.post('/api/delivery/orders/:orderId/fail', requireRoles('delivery_partner'), async (ctx) => {
    const { db, params, user, body, res } = ctx;
    const partner = await db.get('SELECT id FROM delivery_partners WHERE user_id = ?', [user.id]);
    if (!partner) throw forbidden('Delivery partner profile not found');
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order || order.delivery_partner_id !== partner.id) throw forbidden('Not assigned to this order');
    if (!['assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(order.status)) {
      throw conflict(`Cannot report failed delivery in status '${order.status}'`);
    }
    const reasonCode = validateEnum(body.reasonCode, [
      'customer_unreachable', 'wrong_address', 'customer_refused', 'vehicle_issue', 'restaurant_delay', 'safety_issue', 'other',
    ], 'reasonCode');
    const notes = cleanString(body.notes || '', { max: 500 });
    const initiateReturn = validateBoolean(body.initiateReturn, order.status !== 'assigned_to_delivery_partner');
    const assignment = await db.get(
      "SELECT id FROM delivery_assignments WHERE order_id = ? AND delivery_partner_id = ? ORDER BY created_at DESC LIMIT 1",
      [order.id, partner.id]
    );
    const id = randomId();
    const returnStatus = initiateReturn ? 'return_initiated' : 'none';
    await db.run(
      `INSERT INTO delivery_failure_events (id, order_id, delivery_assignment_id, delivery_partner_id, reason_code, notes, return_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, order.id, assignment?.id || null, partner.id, reasonCode, notes, returnStatus]
    );
    await db.run(
      `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomId(), order.id, order.status, order.status, user.id, user.role, `Delivery failed (${reasonCode}): ${notes}`]
    );
    sendJson(res, 201, { failureEvent: await db.get('SELECT * FROM delivery_failure_events WHERE id = ?', [id]) });
  });

  router.post('/api/delivery/orders/:orderId/return-confirm', requireRoles('delivery_partner', 'restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const evt = await ctx.db.get(
      "SELECT * FROM delivery_failure_events WHERE order_id = ? AND return_status = 'return_initiated' ORDER BY recorded_at DESC LIMIT 1",
      [ctx.params.orderId]
    );
    if (!evt) throw notFound('No pending return-to-restaurant record for this order');
    const now = new Date().toISOString();
    await ctx.db.run(
      "UPDATE delivery_failure_events SET return_status = 'returned_to_restaurant', resolved_at = ? WHERE id = ?",
      [now, evt.id]
    );
    sendJson(ctx.res, 200, { failureEvent: await ctx.db.get('SELECT * FROM delivery_failure_events WHERE id = ?', [evt.id]) });
  });

  router.post('/api/admin/delivery/expire-offers', requirePermission('delivery.manage'), async (ctx) => {
    const minutes = validateNumber(ctx.body.olderThanMinutes ?? 5, { min: 1, max: 60, integer: true });
    const cutoff = new Date(Date.now() - minutes * 60_000).toISOString();
    const res = await ctx.db.run(
      "UPDATE delivery_assignments SET status = 'expired', updated_at = ? WHERE status = 'offered' AND created_at < ?",
      [new Date().toISOString(), cutoff]
    );
    sendJson(ctx.res, 200, { expiredCount: res.changes || 0, cutoff });
  });

  // =========================================================
  // Part 19: Special Hours, Kitchen Capacity, Staff Sub-Accounts & KDS Board
  // =========================================================
  router.get('/api/partner/restaurants/:id/special-hours', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const specialHours = await ctx.db.all('SELECT * FROM restaurant_special_hours WHERE restaurant_id = ? ORDER BY special_date ASC', [ctx.params.id]);
    sendJson(ctx.res, 200, { specialHours });
  });

  router.put('/api/partner/restaurants/:id/special-hours', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const date = cleanString(ctx.body.specialDate, { min: 10, max: 10, field: 'specialDate' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('specialDate must be YYYY-MM-DD');
    const hhmmRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    const openTime = cleanString(ctx.body.openTime || '09:00', { min: 5, max: 5 });
    const closeTime = cleanString(ctx.body.closeTime || '23:00', { min: 5, max: 5 });
    if (!hhmmRe.test(openTime) || !hhmmRe.test(closeTime)) throw badRequest('openTime/closeTime must be HH:MM');
    const label = cleanString(ctx.body.label || '', { max: 120 });
    const isClosed = validateBoolean(ctx.body.isClosed, false) ? 1 : 0;
    await ctx.db.run(
      `INSERT INTO restaurant_special_hours (id, restaurant_id, special_date, label, open_time, close_time, is_closed)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(restaurant_id, special_date) DO UPDATE SET label = excluded.label, open_time = excluded.open_time,
         close_time = excluded.close_time, is_closed = excluded.is_closed`,
      [randomId(), ctx.params.id, date, label, openTime, closeTime, isClosed]
    );
    const row = await ctx.db.get('SELECT * FROM restaurant_special_hours WHERE restaurant_id = ? AND special_date = ?', [ctx.params.id, date]);
    sendJson(ctx.res, 200, { specialHour: row });
  });

  router.delete('/api/partner/restaurants/:id/special-hours/:specialDate', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    await ctx.db.run('DELETE FROM restaurant_special_hours WHERE restaurant_id = ? AND special_date = ?', [ctx.params.id, ctx.params.specialDate]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  router.patch('/api/partner/restaurants/:id/capacity', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const maxOrders = ctx.body.maxConcurrentOrders === null || ctx.body.maxConcurrentOrders === ''
      ? null
      : validateNumber(ctx.body.maxConcurrentOrders, { min: 1, max: 500, integer: true, field: 'maxConcurrentOrders' });
    await ctx.db.run('UPDATE restaurants SET max_concurrent_orders = ?, updated_at = ? WHERE id = ?', [
      maxOrders, new Date().toISOString(), ctx.params.id,
    ]);
    sendJson(ctx.res, 200, { restaurantId: ctx.params.id, maxConcurrentOrders: maxOrders });
  });

  router.get('/api/partner/restaurants/:id/staff', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const staff = await ctx.db.all(
      `SELECT sm.*, u.full_name, u.email, u.phone
       FROM restaurant_staff_members sm JOIN users u ON u.id = sm.user_id
       WHERE sm.restaurant_id = ? ORDER BY sm.created_at DESC`,
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, { staff });
  });

  router.post('/api/partner/restaurants/:id/staff', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const userId = cleanString(ctx.body.userId, { min: 1, max: 100, field: 'userId' });
    if (!await ctx.db.get('SELECT id FROM users WHERE id = ?', [userId])) throw notFound('User not found');
    const staffRole = validateEnum(ctx.body.staffRole || 'kitchen', ['manager', 'kitchen', 'cashier'], 'staffRole');
    await ctx.db.run(
      `INSERT INTO restaurant_staff_members (id, restaurant_id, user_id, staff_role, is_active)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(restaurant_id, user_id) DO UPDATE SET staff_role = excluded.staff_role, is_active = 1`,
      [randomId(), ctx.params.id, userId, staffRole]
    );
    const member = await ctx.db.get('SELECT * FROM restaurant_staff_members WHERE restaurant_id = ? AND user_id = ?', [ctx.params.id, userId]);
    sendJson(ctx.res, 201, { member });
  });

  router.delete('/api/partner/restaurants/:id/staff/:userId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    await ctx.db.run('DELETE FROM restaurant_staff_members WHERE restaurant_id = ? AND user_id = ?', [ctx.params.id, ctx.params.userId]);
    sendJson(ctx.res, 200, { removed: true });
  });

  router.get('/api/partner/restaurants/:id/kitchen/orders', requireAuth, async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user, { allowStaff: true });
    const orders = await ctx.db.all(
      `SELECT id, order_number, status, special_instructions, estimated_delivery_min, created_at, updated_at
       FROM orders
       WHERE restaurant_id = ? AND status IN ('pending', 'confirmed', 'preparing', 'ready_for_pickup')
       ORDER BY created_at ASC`,
      [ctx.params.id]
    );
    for (const o of orders) {
      o.items = await ctx.db.all('SELECT item_name, quantity, selected_customizations_json, special_instructions FROM order_items WHERE order_id = ?', [o.id]);
    }
    sendJson(ctx.res, 200, { orders });
  });

  // =========================================================
  // Part 20: Multi-Branch Restaurant Groups
  // =========================================================
  router.get('/api/partner/restaurant-groups', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const groups = ctx.user.role === 'restaurant_owner'
      ? await ctx.db.all('SELECT * FROM restaurant_groups WHERE owner_user_id = ? ORDER BY created_at DESC', [ctx.user.id])
      : await ctx.db.all('SELECT * FROM restaurant_groups ORDER BY created_at DESC');
    for (const g of groups) {
      g.branches = await ctx.db.all('SELECT id, name, branch_label, city, approval_status FROM restaurants WHERE group_id = ?', [g.id]);
    }
    sendJson(ctx.res, 200, { groups });
  });

  router.post('/api/partner/restaurant-groups', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const name = cleanString(ctx.body.name, { min: 2, max: 120, field: 'name' });
    const description = cleanString(ctx.body.description || '', { max: 400 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO restaurant_groups (id, name, owner_user_id, description) VALUES (?, ?, ?, ?)',
      [id, name, ctx.user.id, description]
    );
    sendJson(ctx.res, 201, { group: await ctx.db.get('SELECT * FROM restaurant_groups WHERE id = ?', [id]) });
  });

  router.post('/api/partner/restaurant-groups/:groupId/branches/:restaurantId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const group = await ctx.db.get('SELECT * FROM restaurant_groups WHERE id = ?', [ctx.params.groupId]);
    if (!group) throw notFound('Restaurant group not found');
    if (ctx.user.role === 'restaurant_owner' && group.owner_user_id !== ctx.user.id) {
      throw forbidden('You do not own this restaurant group');
    }
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.restaurantId, ctx.user);
    const branchLabel = optionalString(ctx.body.branchLabel, { max: 100 });
    await ctx.db.run(
      'UPDATE restaurants SET group_id = ?, branch_label = ?, updated_at = ? WHERE id = ?',
      [group.id, branchLabel, new Date().toISOString(), ctx.params.restaurantId]
    );
    sendJson(ctx.res, 200, { linked: true, groupId: group.id, restaurantId: ctx.params.restaurantId, branchLabel });
  });

  // =========================================================
  // Part 21: Menu Schedules
  // =========================================================
  router.get('/api/partner/restaurants/:id/menu-schedules', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const schedules = await ctx.db.all('SELECT * FROM menu_schedules WHERE restaurant_id = ? ORDER BY start_time ASC', [ctx.params.id]);
    sendJson(ctx.res, 200, { schedules });
  });

  router.post('/api/partner/restaurants/:id/menu-schedules', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const categoryId = cleanString(ctx.body.categoryId, { min: 1, max: 100, field: 'categoryId' });
    const name = cleanString(ctx.body.name, { min: 2, max: 80, field: 'name' });
    const hhmmRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    const startTime = cleanString(ctx.body.startTime, { min: 5, max: 5, field: 'startTime' });
    const endTime = cleanString(ctx.body.endTime, { min: 5, max: 5, field: 'endTime' });
    if (!hhmmRe.test(startTime) || !hhmmRe.test(endTime)) throw badRequest('startTime/endTime must be HH:MM');
    const dow = ctx.body.dayOfWeek !== undefined && ctx.body.dayOfWeek !== null
      ? validateNumber(ctx.body.dayOfWeek, { min: 0, max: 6, integer: true })
      : null;
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO menu_schedules (id, restaurant_id, category_id, name, day_of_week, start_time, end_time, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      [id, ctx.params.id, categoryId, name, dow, startTime, endTime]
    );
    sendJson(ctx.res, 201, { schedule: await ctx.db.get('SELECT * FROM menu_schedules WHERE id = ?', [id]) });
  });

  router.delete('/api/partner/restaurants/:id/menu-schedules/:scheduleId', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertOwnerStaffOrAdmin(ctx.db, ctx.params.id, ctx.user);
    await ctx.db.run('DELETE FROM menu_schedules WHERE id = ? AND restaurant_id = ?', [ctx.params.scheduleId, ctx.params.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  // =========================================================
  // Part 23: Geocode / Reverse-Geocode (honest guard when external Maps key is absent)
  // =========================================================
  router.post('/api/location/geocode', requireAuth, async (ctx) => {
    const query = cleanString(ctx.body.address, { min: 3, max: 300, field: 'address' });
    if (ctx.config.maps.provider === 'haversine' || !ctx.config.maps.apiKey) {
      throw serviceUnavailable('External geocoding provider is not configured (MAPS_API_KEY missing). Supply latitude/longitude directly.', 'MAPS_PROVIDER_UNCONFIGURED');
    }
    sendJson(ctx.res, 501, { message: `Provider '${ctx.config.maps.provider}' HTTP adapter not implemented yet`, query });
  });

  router.post('/api/location/reverse-geocode', requireAuth, async (ctx) => {
    const lat = validateNumber(ctx.body.latitude, { min: -90, max: 90, field: 'latitude' });
    const lng = validateNumber(ctx.body.longitude, { min: -180, max: 180, field: 'longitude' });
    if (ctx.config.maps.provider === 'haversine' || !ctx.config.maps.apiKey) {
      throw serviceUnavailable('External reverse-geocoding provider is not configured (MAPS_API_KEY missing).', 'MAPS_PROVIDER_UNCONFIGURED');
    }
    sendJson(ctx.res, 501, { message: `Provider '${ctx.config.maps.provider}' HTTP adapter not implemented yet`, lat, lng });
  });

  // =========================================================
  // Part 24: Serviceability Check & Exclusion Zones
  // =========================================================
  router.post('/api/serviceability/check', async (ctx) => {
    const city = cleanString(ctx.body.city, { min: 2, max: 100, field: 'city' });
    const state = optionalString(ctx.body.state, { max: 100 });
    const postalCode = optionalString(ctx.body.postalCode, { max: 20 });
    const restaurantId = optionalString(ctx.body.restaurantId, { max: 100 });
    let distanceKm = ctx.body.distanceKm !== undefined ? validateNumber(ctx.body.distanceKm, { min: 0, max: 500 }) : null;

    if (distanceKm === null && restaurantId && ctx.body.latitude !== undefined && ctx.body.longitude !== undefined) {
      const rest = await ctx.db.get('SELECT latitude, longitude FROM restaurants WHERE id = ?', [restaurantId]);
      if (rest) {
        const eta = ctx.providers.maps.estimateDistanceAndEta({
          originLat: rest.latitude, originLng: rest.longitude,
          destLat: Number(ctx.body.latitude), destLng: Number(ctx.body.longitude),
        });
        distanceKm = eta.distanceKm;
      }
    }
    const result = await evaluateServiceability(ctx.db, {
      userId: ctx.user?.id || null,
      restaurantId,
      city,
      state,
      postalCode,
      distanceKm,
      strictMode: true,
    });
    sendJson(ctx.res, 200, result);
  });

  router.get('/api/admin/delivery-exclusion-zones', requirePermission('settings.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { zones: await ctx.db.all('SELECT * FROM delivery_exclusion_zones ORDER BY created_at DESC') });
  });

  router.post('/api/admin/delivery-exclusion-zones', requirePermission('settings.manage'), async (ctx) => {
    const city = cleanString(ctx.body.city, { min: 2, max: 100, field: 'city' });
    const postalCode = optionalString(ctx.body.postalCode, { max: 20 });
    const reason = cleanString(ctx.body.reason || 'Temporarily restricted area', { max: 300 });
    const startsAt = optionalString(ctx.body.startsAt, { max: 40 });
    const endsAt = optionalString(ctx.body.endsAt, { max: 40 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO delivery_exclusion_zones (id, city, postal_code, reason, is_active, starts_at, ends_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
      [id, city, postalCode, reason, startsAt, endsAt]
    );
    sendJson(ctx.res, 201, { zone: await ctx.db.get('SELECT * FROM delivery_exclusion_zones WHERE id = ?', [id]) });
  });

  router.patch('/api/admin/delivery-exclusion-zones/:id', requirePermission('settings.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM delivery_exclusion_zones WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Exclusion zone not found');
    const isActive = ctx.body.isActive !== undefined ? (validateBoolean(ctx.body.isActive) ? 1 : 0) : row.is_active;
    await ctx.db.run('UPDATE delivery_exclusion_zones SET is_active = ? WHERE id = ?', [isActive, row.id]);
    sendJson(ctx.res, 200, { zone: await ctx.db.get('SELECT * FROM delivery_exclusion_zones WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Part 25: Delivery Pricing Slabs, Surcharges & Quote
  // =========================================================
  router.get('/api/admin/delivery-pricing/slabs', requirePermission('settings.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { slabs: await ctx.db.all('SELECT * FROM delivery_distance_slabs ORDER BY sort_order ASC, min_km ASC') });
  });

  router.post('/api/admin/delivery-pricing/slabs', requirePermission('settings.manage'), async (ctx) => {
    const minKm = validateNumber(ctx.body.minKm, { min: 0, max: 500, field: 'minKm' });
    const maxKm = validateNumber(ctx.body.maxKm, { min: 0.01, max: 500, field: 'maxKm' });
    if (maxKm <= minKm) throw badRequest('maxKm must be greater than minKm');
    const fee = validateNumber(ctx.body.fee, { min: 0, max: 1000, field: 'fee' });
    const sortOrder = validateNumber(ctx.body.sortOrder ?? 0, { min: 0, max: 999, integer: true });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO delivery_distance_slabs (id, min_km, max_km, fee, is_active, sort_order) VALUES (?, ?, ?, ?, 1, ?)',
      [id, minKm, maxKm, fee, sortOrder]
    );
    sendJson(ctx.res, 201, { slab: await ctx.db.get('SELECT * FROM delivery_distance_slabs WHERE id = ?', [id]) });
  });

  router.delete('/api/admin/delivery-pricing/slabs/:id', requirePermission('settings.manage'), async (ctx) => {
    await ctx.db.run('DELETE FROM delivery_distance_slabs WHERE id = ?', [ctx.params.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  router.get('/api/admin/delivery-pricing/surcharges', requirePermission('settings.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { surcharges: await ctx.db.all('SELECT * FROM delivery_pricing_surcharges ORDER BY created_at DESC') });
  });

  router.post('/api/admin/delivery-pricing/surcharges', requirePermission('settings.manage'), async (ctx) => {
    const name = cleanString(ctx.body.name, { min: 2, max: 100, field: 'name' });
    const surchargeType = validateEnum(ctx.body.surchargeType, ['peak_hour', 'weather', 'festival'], 'surchargeType');
    const flatAmount = validateNumber(ctx.body.flatAmount ?? 0, { min: 0, max: 500 });
    const multiplier = validateNumber(ctx.body.multiplier ?? 1, { min: 1, max: 5 });
    const dayOfWeek = ctx.body.dayOfWeek !== undefined && ctx.body.dayOfWeek !== null
      ? validateNumber(ctx.body.dayOfWeek, { min: 0, max: 6, integer: true })
      : null;
    const startTime = optionalString(ctx.body.startTime, { max: 5 });
    const endTime = optionalString(ctx.body.endTime, { max: 5 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO delivery_pricing_surcharges (id, name, surcharge_type, day_of_week, start_time, end_time, flat_amount, multiplier, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
      [id, name, surchargeType, dayOfWeek, startTime, endTime, flatAmount, multiplier]
    );
    sendJson(ctx.res, 201, { surcharge: await ctx.db.get('SELECT * FROM delivery_pricing_surcharges WHERE id = ?', [id]) });
  });

  router.delete('/api/admin/delivery-pricing/surcharges/:id', requirePermission('settings.manage'), async (ctx) => {
    await ctx.db.run('DELETE FROM delivery_pricing_surcharges WHERE id = ?', [ctx.params.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  router.post('/api/delivery-pricing/quote', async (ctx) => {
    const baseFee = Number(await getSetting(ctx.db, 'base_delivery_fee', ctx.config.defaults.baseDeliveryFee));
    const perKmFee = Number(await getSetting(ctx.db, 'per_km_delivery_fee', ctx.config.defaults.perKmDeliveryFee));
    const distanceKm = ctx.body.distanceKm !== undefined ? validateNumber(ctx.body.distanceKm, { min: 0, max: 500 }) : null;
    const subtotal = validateNumber(ctx.body.subtotal ?? 0, { min: 0, max: 1000000 });
    const quote = await computeDeliveryFee(ctx.db, { baseFee, perKmFee, distanceKm, subtotal });
    sendJson(ctx.res, 200, { quote });
  });

  // =========================================================
  // Part 26: Customer-Eligible Promotions Listing
  // =========================================================
  router.get('/api/promotions/available', requireAuth, async (ctx) => {
    const now = new Date().toISOString();
    const orderCount = (await ctx.db.get("SELECT COUNT(*) AS cnt FROM orders WHERE customer_user_id = ? AND status != 'cancelled'", [ctx.user.id])).cnt;
    const coupons = await ctx.db.all(
      `SELECT * FROM coupons
       WHERE is_active = 1
         AND (starts_at IS NULL OR starts_at <= ?)
         AND (ends_at IS NULL OR ends_at >= ?)
         AND (usage_limit_total IS NULL OR used_count < usage_limit_total)
       ORDER BY created_at DESC`,
      [now, now]
    );
    const eligible = [];
    for (const c of coupons) {
      if (c.first_order_only && orderCount > 0) continue;
      if (c.budget_limit !== null && Number(c.budget_used) >= Number(c.budget_limit)) continue;
      const used = (await ctx.db.get('SELECT COUNT(*) AS cnt FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?', [c.id, ctx.user.id])).cnt;
      if (used >= c.usage_limit_per_user) continue;
      eligible.push({
        id: c.id,
        code: c.code,
        title: c.title,
        description: c.description,
        discountType: c.discount_type,
        discountValue: c.discount_value,
        minOrderAmount: c.min_order_amount,
        maxDiscountAmount: c.max_discount_amount,
        fundingSource: c.funding_source,
        firstOrderOnly: Boolean(c.first_order_only),
        endsAt: c.ends_at,
      });
    }
    sendJson(ctx.res, 200, { promotions: eligible });
  });

  // =========================================================
  // Part 27: Device Push Tokens, Notification Preferences, Templates & Outbox Dispatcher
  // =========================================================
  router.post('/api/notifications/devices', requireAuth, async (ctx) => {
    const platform = validateEnum(ctx.body.platform, ['android', 'ios', 'web'], 'platform');
    const pushToken = cleanString(ctx.body.pushToken, { min: 10, max: 512, field: 'pushToken' });
    const appVersion = optionalString(ctx.body.appVersion, { max: 30 });
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO device_tokens (id, user_id, platform, push_token, app_version, is_active, last_active_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(user_id, push_token) DO UPDATE SET platform = excluded.platform, app_version = excluded.app_version,
         is_active = 1, last_active_at = excluded.last_active_at`,
      [randomId(), ctx.user.id, platform, pushToken, appVersion, now]
    );
    sendJson(ctx.res, 201, { registered: true, platform });
  });

  router.delete('/api/notifications/devices', requireAuth, async (ctx) => {
    const pushToken = cleanString(ctx.body.pushToken || ctx.query.pushToken || '', { min: 1, max: 512, field: 'pushToken' });
    await ctx.db.run('UPDATE device_tokens SET is_active = 0 WHERE user_id = ? AND push_token = ?', [ctx.user.id, pushToken]);
    sendJson(ctx.res, 200, { removed: true });
  });

  router.get('/api/notifications/preferences', requireAuth, async (ctx) => {
    const prefs = await ctx.db.all('SELECT * FROM notification_preferences WHERE user_id = ? ORDER BY event_category ASC', [ctx.user.id]);
    sendJson(ctx.res, 200, { preferences: prefs });
  });

  router.put('/api/notifications/preferences', requireAuth, async (ctx) => {
    const cat = validateEnum(ctx.body.eventCategory, ['orders', 'payments', 'delivery', 'promotions', 'account'], 'eventCategory');
    const inApp = validateBoolean(ctx.body.inAppEnabled, true) ? 1 : 0;
    const push = validateBoolean(ctx.body.pushEnabled, true) ? 1 : 0;
    const sms = validateBoolean(ctx.body.smsEnabled, true) ? 1 : 0;
    const email = validateBoolean(ctx.body.emailEnabled, true) ? 1 : 0;
    const lang = validateEnum(ctx.body.languageCode || 'en', ['en', 'hi', 'ur'], 'languageCode');
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO notification_preferences (user_id, event_category, in_app_enabled, push_enabled, sms_enabled, email_enabled, language_code, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, event_category) DO UPDATE SET in_app_enabled = excluded.in_app_enabled,
         push_enabled = excluded.push_enabled, sms_enabled = excluded.sms_enabled,
         email_enabled = excluded.email_enabled, language_code = excluded.language_code, updated_at = excluded.updated_at`,
      [ctx.user.id, cat, inApp, push, sms, email, lang, now]
    );
    sendJson(ctx.res, 200, {
      preference: await ctx.db.get('SELECT * FROM notification_preferences WHERE user_id = ? AND event_category = ?', [ctx.user.id, cat]),
    });
  });

  router.get('/api/admin/notifications/templates', requirePermission('marketing.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { templates: await ctx.db.all('SELECT * FROM notification_templates ORDER BY template_code ASC, language_code ASC') });
  });

  router.post('/api/admin/notifications/templates', requirePermission('marketing.manage'), async (ctx) => {
    const templateCode = cleanString(ctx.body.templateCode, { min: 2, max: 80, field: 'templateCode' });
    const eventType = cleanString(ctx.body.eventType, { min: 2, max: 80, field: 'eventType' });
    const languageCode = validateEnum(ctx.body.languageCode || 'en', ['en', 'hi', 'ur'], 'languageCode');
    const channel = validateEnum(ctx.body.channel || 'in_app', ['in_app', 'push', 'sms', 'email'], 'channel');
    const titleTemplate = cleanString(ctx.body.titleTemplate || '', { max: 200 });
    const bodyTemplate = cleanString(ctx.body.bodyTemplate, { min: 2, max: 1000, field: 'bodyTemplate' });
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO notification_templates (id, template_code, event_type, language_code, channel, title_template, body_template, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(template_code, language_code, channel) DO UPDATE SET title_template = excluded.title_template,
         body_template = excluded.body_template, is_active = 1, updated_at = excluded.updated_at`,
      [randomId(), templateCode, eventType, languageCode, channel, titleTemplate, bodyTemplate, now]
    );
    sendJson(ctx.res, 201, {
      template: await ctx.db.get(
        'SELECT * FROM notification_templates WHERE template_code = ? AND language_code = ? AND channel = ?',
        [templateCode, languageCode, channel]
      ),
    });
  });

  router.post('/api/admin/outbox/process', requirePermission('audit.view'), async (ctx) => {
    const limit = validateNumber(ctx.body.limit ?? 25, { min: 1, max: 100, integer: true });
    const pending = await ctx.db.all(
      "SELECT * FROM outbox_events WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?",
      [limit]
    );
    let processed = 0;
    const now = new Date().toISOString();
    for (const evt of pending) {
      const payload = parseJsonSafe(evt.payload_json, {});
      // Internal dispatch: mark processed (external webhook consumers like n8n can subscribe later).
      await ctx.db.run(
        "UPDATE outbox_events SET status = 'sent', attempts = attempts + 1, processed_at = ? WHERE id = ?",
        [now, evt.id]
      );
      processed++;
      if (ctx.logger) {
        ctx.logger.info('outbox.dispatched', { eventId: evt.id, eventType: evt.event_type, aggregateId: payload.orderId || evt.aggregate_id });
      }
    }
    sendJson(ctx.res, 200, { processed, remaining: (await ctx.db.get("SELECT COUNT(*) AS cnt FROM outbox_events WHERE status = 'pending'")).cnt });
  });
}
