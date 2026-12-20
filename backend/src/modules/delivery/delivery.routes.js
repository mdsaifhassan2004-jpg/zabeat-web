import { randomId, sha256Hex, constantTimeEqualString } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden, conflict, tooManyRequests } from '../../utils/errors.js';
import { cleanString, validateEnum, validateNumber, validateBoolean, parseJsonSafe } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireRoles } from '../../middleware/auth.js';
import { issueDeliveryOtp, transitionOrderStatus } from '../orders/orders.routes.js';
import { notifyUser } from '../../services/notificationService.js';

async function getPartnerForUser(db, userId) {
  return db.get('SELECT * FROM delivery_partners WHERE user_id = ?', [userId]);
}

async function requireApprovedPartner(db, userId) {
  const partner = await getPartnerForUser(db, userId);
  if (!partner) throw notFound('Complete your delivery partner onboarding profile first');
  if (partner.approval_status !== 'approved') {
    throw forbidden(`Delivery partner account status is '${partner.approval_status}'. Admin approval required.`);
  }
  return partner;
}

export function registerDeliveryRoutes(router) {
  // POST /api/delivery/onboarding — submit vehicle/license/docs/payout info
  router.post('/api/delivery/onboarding', requireRoles('delivery_partner'), async (ctx) => {
    const { body, db, user, res } = ctx;
    const vehicleType = validateEnum(body.vehicleType, ['bicycle', 'scooter', 'motorcycle', 'car'], 'vehicleType');
    const vehicleNumber = cleanString(body.vehicleNumber, { min: 3, max: 30, field: 'vehicleNumber' }).toUpperCase();
    const licenseNumber = cleanString(body.licenseNumber, { min: 4, max: 50, field: 'licenseNumber' }).toUpperCase();
    const documents = Array.isArray(body.documentFileIds) ? body.documentFileIds.slice(0, 10) : [];
    const residentialAddress = body.residentialAddress ? cleanString(body.residentialAddress, { max: 250 }) : null;
    const payoutAccount = body.payoutAccount ? cleanString(body.payoutAccount, { max: 120 }) : null;
    const metaPayload = {
      files: documents,
      ...(residentialAddress ? { residentialAddress } : {}),
      ...(payoutAccount ? { payoutAccountMasked: payoutAccount.length > 4 ? `****${payoutAccount.slice(-4)}` : '****' } : {}),
    };

    const existing = await getPartnerForUser(db, user.id);
    if (existing) {
      await db.run(
        `UPDATE delivery_partners
         SET vehicle_type = ?, vehicle_number = ?, license_number = ?, documents_json = ?, updated_at = ?
         WHERE id = ?`,
        [vehicleType, vehicleNumber, licenseNumber, JSON.stringify(metaPayload), new Date().toISOString(), existing.id]
      );
      sendJson(res, 200, { partner: await getPartnerForUser(db, user.id) });
      return;
    }

    const id = randomId();
    await db.run(
      `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, documents_json, approval_status, is_online)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0)`,
      [id, user.id, vehicleType, vehicleNumber, licenseNumber, JSON.stringify(metaPayload)]
    );
    sendJson(res, 201, {
      partner: await getPartnerForUser(db, user.id),
      notice: 'Application submitted. An administrator must approve your account before accepting deliveries.',
    });
  });

  // GET /api/delivery/profile
  router.get('/api/delivery/profile', requireRoles('delivery_partner'), async (ctx) => {
    const partner = await getPartnerForUser(ctx.db, ctx.user.id);
    sendJson(ctx.res, 200, { partner: partner ? { ...partner, documents: parseJsonSafe(partner.documents_json, []) } : null });
  });

  // PATCH /api/delivery/availability
  router.patch('/api/delivery/availability', requireRoles('delivery_partner'), async (ctx) => {
    const partner = await requireApprovedPartner(ctx.db, ctx.user.id);
    const isOnline = validateBoolean(ctx.body.isOnline, false);
    const lat = validateNumber(ctx.body.latitude, { min: -90, max: 90, required: false });
    const lng = validateNumber(ctx.body.longitude, { min: -180, max: 180, required: false });
    const now = new Date().toISOString();
    await ctx.db.run(
      `UPDATE delivery_partners
       SET is_online = ?, current_latitude = COALESCE(?, current_latitude),
           current_longitude = COALESCE(?, current_longitude), last_location_at = CASE WHEN ? <> 0 THEN ? ELSE last_location_at END,
           updated_at = ?
       WHERE id = ?`,
      [isOnline ? 1 : 0, lat, lng, lat !== null ? 1 : 0, now, now, partner.id]
    );
    sendJson(ctx.res, 200, { partner: await getPartnerForUser(ctx.db, ctx.user.id) });
  });

  // GET /api/delivery/assignments — available ready_for_pickup + partner's assigned/active requests
  router.get('/api/delivery/assignments', requireRoles('delivery_partner'), async (ctx) => {
    const partner = await requireApprovedPartner(ctx.db, ctx.user.id);
    // Expire stale offered assignments older than 5 minutes so orders can be reassigned
    const expiryCutoff = new Date(Date.now() - 5 * 60_000).toISOString();
    await ctx.db.run(
      "UPDATE delivery_assignments SET status = 'expired', updated_at = ? WHERE status = 'offered' AND created_at < ?",
      [new Date().toISOString(), expiryCutoff]
    );

    const assigned = (await ctx.db.all(
      `SELECT da.id AS assignment_id, da.status AS assignment_status, da.created_at AS assigned_at,
              o.id, o.order_number, o.status, o.total_amount, o.payment_method, o.address_snapshot_json,
              o.distance_km, o.estimated_delivery_min,
              r.name AS restaurant_name, r.address_line1 AS restaurant_address, r.city AS restaurant_city,
              r.latitude AS restaurant_lat, r.longitude AS restaurant_lng, r.phone AS restaurant_phone
       FROM delivery_assignments da
       JOIN orders o ON o.id = da.order_id
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE da.delivery_partner_id = ? AND da.status IN ('offered', 'accepted', 'picked_up', 'out_for_delivery')
       ORDER BY da.created_at DESC`,
      [partner.id]
    )).map((r) => ({ ...r, addressSnapshot: parseJsonSafe(r.address_snapshot_json, {}) }));

    const available = partner.is_online
      ? (await ctx.db.all(
          `SELECT o.id, o.order_number, o.status, o.delivery_fee, o.distance_km, o.address_snapshot_json,
                  r.name AS restaurant_name, r.address_line1 AS restaurant_address, r.city AS restaurant_city
           FROM orders o
           JOIN restaurants r ON r.id = o.restaurant_id
           WHERE o.status = 'ready_for_pickup' AND o.delivery_partner_id IS NULL
           ORDER BY o.updated_at ASC LIMIT 20`
        )).map((r) => ({ ...r, addressSnapshot: parseJsonSafe(r.address_snapshot_json, {}) }))
      : [];

    sendJson(ctx.res, 200, { assigned, available });
  });

  // POST /api/delivery/orders/:orderId/accept
  router.post('/api/delivery/orders/:orderId/accept', requireRoles('delivery_partner'), async (ctx) => {
    const { db, config, providers, params, user, res } = ctx;
    const partner = await requireApprovedPartner(db, user.id);
    if (!partner.is_online) throw badRequest('Switch availability to online before accepting deliveries');

    const activeOther = await db.get(
      "SELECT id FROM delivery_assignments WHERE delivery_partner_id = ? AND order_id != ? AND status IN ('accepted', 'picked_up', 'out_for_delivery')",
      [partner.id, params.orderId]
    );
    if (activeOther) {
      throw conflict('Complete your active delivery before accepting another order');
    }

    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order) throw notFound('Order not found');
    if (order.delivery_partner_id && order.delivery_partner_id !== partner.id) {
      throw conflict('Order has already been assigned to another delivery partner');
    }
    if (order.status !== 'ready_for_pickup' && order.status !== 'assigned_to_delivery_partner') {
      throw conflict(`Order cannot be accepted in status '${order.status}'`);
    }

    const now = new Date().toISOString();
    let assignmentId;
    await db.transaction(async () => {
      const existing = await db.get(
        "SELECT id FROM delivery_assignments WHERE order_id = ? AND delivery_partner_id = ? AND status IN ('offered', 'accepted')",
        [order.id, partner.id]
      );
      if (existing) {
        assignmentId = existing.id;
        await db.run("UPDATE delivery_assignments SET status = 'accepted', updated_at = ? WHERE id = ?", [now, assignmentId]);
      } else {
        assignmentId = randomId();
        await db.run(
          `INSERT INTO delivery_assignments (id, order_id, delivery_partner_id, status, assigned_by)
           VALUES (?, ?, ?, 'accepted', ?)`,
          [assignmentId, order.id, partner.id, user.id]
        );
      }

      await db.run('UPDATE orders SET delivery_partner_id = ?, updated_at = ? WHERE id = ?', [partner.id, now, order.id]);
      if (order.status === 'ready_for_pickup') {
        await db.run("UPDATE orders SET status = 'assigned_to_delivery_partner', updated_at = ? WHERE id = ?", [now, order.id]);
        await db.run(
          `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
           VALUES (?, ?, 'ready_for_pickup', 'assigned_to_delivery_partner', ?, 'delivery_partner', 'Accepted by delivery partner')`,
          [randomId(), order.id, user.id]
        );
      }
      await issueDeliveryOtp(db, config, order.id, order.customer_user_id, assignmentId);
    });

    await notifyUser(db, providers, {
      userId: order.customer_user_id,
      title: `Delivery partner assigned — ${order.order_number}`,
      body: `${user.fullName} will pick up your order soon. Share your delivery OTP only upon arrival.`,
      eventType: 'delivery_assigned',
      referenceType: 'order',
      referenceId: order.id,
    });

    sendJson(res, 200, {
      assignmentId,
      order: await db.get('SELECT * FROM orders WHERE id = ?', [order.id]),
    });
  });

  // POST /api/delivery/orders/:orderId/reject
  router.post('/api/delivery/orders/:orderId/reject', requireRoles('delivery_partner'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    const partner = await requireApprovedPartner(db, user.id);
    const reason = cleanString(body.reason || 'Rejected by partner', { max: 200 });
    const now = new Date().toISOString();

    await db.transaction(async () => {
      await db.run(
        `UPDATE delivery_assignments SET status = 'rejected', rejection_reason = ?, updated_at = ?
         WHERE order_id = ? AND delivery_partner_id = ? AND status IN ('offered', 'accepted')`,
        [reason, now, params.orderId, partner.id]
      );
      const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
      if (order && order.delivery_partner_id === partner.id && order.status === 'assigned_to_delivery_partner') {
        await db.run("UPDATE orders SET delivery_partner_id = NULL, status = 'ready_for_pickup', updated_at = ? WHERE id = ?", [now, order.id]);
        await db.run(
          `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
           VALUES (?, ?, 'assigned_to_delivery_partner', 'ready_for_pickup', ?, 'delivery_partner', ?)`,
          [randomId(), order.id, user.id, `Partner rejected: ${reason}`]
        );
      }
    });
    sendJson(res, 200, { rejected: true });
  });

  // POST /api/delivery/orders/:orderId/pickup
  router.post('/api/delivery/orders/:orderId/pickup', requireRoles('delivery_partner'), async (ctx) => {
    const { db, config, providers, params, user, res } = ctx;
    const partner = await requireApprovedPartner(db, user.id);
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order || order.delivery_partner_id !== partner.id) {
      throw forbidden('Not assigned to this order');
    }
    if (!['assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(order.status)) {
      throw conflict(`Pickup confirmation is only permitted during an active delivery (current: ${order.status})`);
    }
    const updated = await transitionOrderStatus(db, config, providers, ctx, {
      orderId: order.id,
      toStatus: 'picked_up',
      note: 'Order picked up from restaurant',
    });
    const now = new Date().toISOString();
    await db.run(
      "UPDATE delivery_assignments SET status = 'picked_up', pickup_confirmed_at = ?, updated_at = ? WHERE order_id = ? AND delivery_partner_id = ? AND status IN ('accepted', 'offered')",
      [now, now, order.id, partner.id]
    );
    sendJson(res, 200, { order: updated });
  });

  // POST /api/delivery/orders/:orderId/location — live tracking update
  router.post('/api/delivery/orders/:orderId/location', requireRoles('delivery_partner'), async (ctx) => {
    const { body, db, params, user, res } = ctx;
    const partner = await requireApprovedPartner(db, user.id);
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order || order.delivery_partner_id !== partner.id) {
      throw forbidden('Not assigned to this order');
    }
    if (!['assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(order.status)) {
      throw conflict(`Location updates are only permitted during an active delivery (current: ${order.status})`);
    }
    const latitude = validateNumber(body.latitude, { min: -90, max: 90, field: 'latitude' });
    const longitude = validateNumber(body.longitude, { min: -180, max: 180, field: 'longitude' });
    const heading = validateNumber(body.heading, { min: 0, max: 360, required: false });
    const speedKmh = validateNumber(body.speedKmh, { min: 0, max: 200, required: false });
    const now = new Date().toISOString();

    await db.transaction(async () => {
      await db.run(
        'INSERT INTO delivery_locations (id, order_id, delivery_partner_id, latitude, longitude, heading, speed_kmh, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [randomId(), order.id, partner.id, latitude, longitude, heading, speedKmh, now]
      );
      await db.run('UPDATE delivery_partners SET current_latitude = ?, current_longitude = ?, last_location_at = ?, updated_at = ? WHERE id = ?', [
        latitude, longitude, now, now, partner.id,
      ]);
      if (order.status === 'picked_up') {
        await db.run("UPDATE orders SET status = 'out_for_delivery', updated_at = ? WHERE id = ?", [now, order.id]);
        await db.run("UPDATE delivery_assignments SET status = 'out_for_delivery', updated_at = ? WHERE order_id = ? AND delivery_partner_id = ?", [
          now, order.id, partner.id,
        ]);
        await db.run(
          `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
           VALUES (?, ?, 'picked_up', 'out_for_delivery', ?, 'delivery_partner', 'Courier en route')`,
          [randomId(), order.id, user.id]
        );
      }
    });

    sendJson(res, 200, { recorded: true, recordedAt: now });
  });

  // POST /api/delivery/orders/:orderId/complete — OTP-verified delivery completion
  router.post('/api/delivery/orders/:orderId/complete', requireRoles('delivery_partner'), async (ctx) => {
    const { body, db, config, providers, params, user, res } = ctx;
    const partner = await requireApprovedPartner(db, user.id);
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order || order.delivery_partner_id !== partner.id) {
      throw forbidden('Not assigned to this order');
    }
    if (!['assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(order.status)) {
      throw conflict(`Delivery completion is only permitted during an active delivery (current: ${order.status})`);
    }
    if (!['picked_up', 'out_for_delivery'].includes(order.status)) {
      throw conflict(`Order must be picked_up or out_for_delivery before completion (current: ${order.status})`);
    }

    const assignment = await db.get(
      "SELECT * FROM delivery_assignments WHERE order_id = ? AND delivery_partner_id = ? AND status IN ('accepted', 'picked_up', 'out_for_delivery') ORDER BY created_at DESC LIMIT 1",
      [order.id, partner.id]
    );
    if (!assignment || !assignment.delivery_otp_hash) {
      throw badRequest('Delivery OTP is not initialized for this assignment');
    }
    if (assignment.delivery_otp_attempts >= assignment.delivery_otp_max_attempts) {
      throw tooManyRequests('Maximum delivery OTP attempts exceeded. Contact admin support.');
    }

    const otp = cleanString(body.deliveryOtp, { min: 6, max: 6, field: 'deliveryOtp' });
    const candidateHash = sha256Hex(`delivery_otp:${order.id}:${otp}:${config.jwtSecret}`);
    if (!constantTimeEqualString(candidateHash, assignment.delivery_otp_hash)) {
      await db.run('UPDATE delivery_assignments SET delivery_otp_attempts = delivery_otp_attempts + 1 WHERE id = ?', [assignment.id]);
      throw badRequest('Invalid delivery OTP', 'DELIVERY_OTP_INVALID');
    }

    const updated = await transitionOrderStatus(db, config, providers, ctx, {
      orderId: order.id,
      toStatus: 'delivered',
      note: 'Delivery confirmed via customer OTP',
      skipOtpCheck: true,
    });
    sendJson(res, 200, { delivered: true, order: updated });
  });

  // GET /api/delivery/history
  router.get('/api/delivery/history', requireRoles('delivery_partner'), async (ctx) => {
    const partner = await requireApprovedPartner(ctx.db, ctx.user.id);
    const rows = await ctx.db.all(
      `SELECT da.id AS assignment_id, da.status AS assignment_status, da.pickup_confirmed_at, da.delivered_at,
              o.id AS order_id, o.order_number, o.status AS order_status, o.delivery_fee, o.distance_km,
              r.name AS restaurant_name, de.total_payout
       FROM delivery_assignments da
       JOIN orders o ON o.id = da.order_id
       JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN delivery_earnings de ON de.order_id = o.id
       WHERE da.delivery_partner_id = ?
       ORDER BY da.created_at DESC LIMIT 100`,
      [partner.id]
    );
    sendJson(ctx.res, 200, { history: rows });
  });

  // GET /api/delivery/earnings
  router.get('/api/delivery/earnings', requireRoles('delivery_partner'), async (ctx) => {
    const partner = await requireApprovedPartner(ctx.db, ctx.user.id);
    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
    const startOfWeek = new Date(now.getTime() - 7 * 86_400_000).toISOString();

    const summary = await ctx.db.get(
      `SELECT COUNT(*) AS deliveries_count,
              COALESCE(SUM(base_payout), 0) AS base_total,
              COALESCE(SUM(distance_bonus), 0) AS bonus_total,
              COALESCE(SUM(total_payout), 0) AS total_earnings,
              COALESCE(SUM(CASE WHEN created_at >= ? THEN total_payout ELSE 0 END), 0) AS today_earnings,
              COALESCE(SUM(CASE WHEN created_at >= ? THEN total_payout ELSE 0 END), 0) AS weekly_earnings,
              COALESCE(SUM(CASE WHEN payout_status = 'pending' THEN total_payout ELSE 0 END), 0) AS pending_payout,
              COALESCE(SUM(CASE WHEN payout_status = 'settled' THEN total_payout ELSE 0 END), 0) AS settled_payout
       FROM delivery_earnings
       WHERE delivery_partner_id = ? AND payout_status != 'reversed'`,
      [startOfToday, startOfWeek, partner.id]
    );
    const ledger = await ctx.db.all(
      `SELECT de.*, o.order_number, o.delivered_at
       FROM delivery_earnings de JOIN orders o ON o.id = de.order_id
       WHERE de.delivery_partner_id = ? ORDER BY de.created_at DESC LIMIT 100`,
      [partner.id]
    );
    sendJson(ctx.res, 200, { summary, ledger });
  });
}
