import { EventEmitter } from 'node:events';
import {
  randomId,
  generateOrderNumber,
  generateNumericOtp,
  sha256Hex,
  encryptSmallSecret,
  decryptSmallSecret,
  roundMoney,
} from '../../utils/crypto.js';
import { AppError, badRequest, notFound, forbidden, conflict } from '../../utils/errors.js';
import { cleanString, validateEnum, validateNumber, parseJsonSafe, parsePagination } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { canTransitionOrder } from '../../utils/orderStateMachine.js';
import { buildCartSummary, evaluateCoupon } from '../cart/cart.routes.js';
import { assertRestaurantOrderable } from '../restaurants/restaurants.routes.js';
import {
  getEffectiveCommissionPercent,
  getSetting,
  recordDeliveredEarnings,
  reverseOrderEarnings,
} from '../../services/earningsService.js';
import { notifyUser } from '../../services/notificationService.js';
import { recordAudit } from '../../services/auditService.js';
import { enqueueOutboxEvent } from '../../services/outboxService.js';
import { evaluateServiceability } from '../../services/pricingService.js';
import { postBalancedJournal } from '../../services/ledgerService.js';
import { applyLoyaltyDelta } from '../engagement/engagement.routes.js';

export const orderEventBus = new EventEmitter();
orderEventBus.setMaxListeners(200);

export async function issueDeliveryOtp(db, config, orderId, customerUserId, deliveryAssignmentId) {
  const otp = generateNumericOtp(6);
  const hash = sha256Hex(`delivery_otp:${orderId}:${otp}:${config.jwtSecret}`);
  const encrypted = encryptSmallSecret(otp, config.otpEncKey);
  const expiresAt = new Date(Date.now() + 6 * 3600_000).toISOString();

  await db.run('UPDATE delivery_assignments SET delivery_otp_hash = ?, delivery_otp_attempts = 0 WHERE id = ?', [
    hash,
    deliveryAssignmentId,
  ]);
  await db.run(
    `INSERT INTO delivery_otp_handoffs (order_id, customer_user_id, encrypted_otp, expires_at, consumed_at)
     VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(order_id) DO UPDATE SET encrypted_otp = excluded.encrypted_otp, expires_at = excluded.expires_at, consumed_at = NULL`,
    [orderId, customerUserId, encrypted, expiresAt]
  );
  return otp;
}

export async function transitionOrderStatus(db, config, providers, ctx, { orderId, toStatus, note = '', skipOtpCheck = false }) {
  const order = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) throw notFound('Order not found');

  const role = ctx.user?.role || 'system';
  const check = canTransitionOrder(order.status, toStatus, role);
  if (!check.allowed) throw conflict(check.reason, 'INVALID_ORDER_TRANSITION');

  // Ownership checks
  if (role === 'customer' && order.customer_user_id !== ctx.user.id) {
    throw forbidden('You can only update your own orders');
  }
  if (role === 'restaurant_owner') {
    const rest = await db.get('SELECT owner_user_id FROM restaurants WHERE id = ?', [order.restaurant_id]);
    if (!rest || rest.owner_user_id !== ctx.user.id) throw forbidden('You do not own this restaurant');
  }
  if (role === 'delivery_partner') {
    const partner = await db.get('SELECT id FROM delivery_partners WHERE user_id = ?', [ctx.user.id]);
    if (!partner || order.delivery_partner_id !== partner.id) {
      throw forbidden('You are not assigned to this delivery');
    }
  }

  // Enforce OTP requirement for delivered transition unless explicitly overridden by admin.
  if (toStatus === 'delivered' && role === 'delivery_partner' && !skipOtpCheck) {
    throw badRequest('Use POST /api/delivery/orders/:orderId/complete with deliveryOtp to confirm delivery', 'OTP_REQUIRED');
  }

  const now = new Date().toISOString();
  await db.transaction(async () => {
    const updates = ['status = ?', 'updated_at = ?'];
    const params = [toStatus, now];

    if (toStatus === 'cancelled') {
      updates.push('cancel_reason = ?', 'cancelled_by = ?');
      params.push(note || 'Cancelled', ctx.user?.id || null);
      await reverseOrderEarnings(db, order.id);
    }
    if (toStatus === 'delivered') {
      updates.push('delivered_at = ?');
      params.push(now);
      if (order.payment_method === 'cod' && order.payment_status === 'cod_pending') {
        updates.push("payment_status = 'paid'");
        await db.run("UPDATE payments SET status = 'succeeded', verified_server_side = 1, paid_at = ?, updated_at = ? WHERE order_id = ?", [
          now, now, order.id,
        ]);
        const codPay = await db.get('SELECT id FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
        await db.run(
          `INSERT INTO cod_collections (id, order_id, payment_id, delivery_partner_id, expected_amount, collected_amount, status, collected_at)
           VALUES (?, ?, ?, ?, ?, ?, 'collected', ?)
           ON CONFLICT (order_id) DO NOTHING`,
          [randomId(), order.id, codPay?.id || null, order.delivery_partner_id || null, order.total_amount, order.total_amount, now]
        );
        const total = roundMoney(Number(order.total_amount));
        const tax = roundMoney(Math.max(0, Number(order.tax_amount || 0)));
        const comm = roundMoney(Math.max(0, Number(order.commission_amount || 0)));
        const deliv = roundMoney(Math.max(0, Number(order.delivery_fee || 0)));
        const restPayable = roundMoney(Math.max(0, total - tax - comm - deliv));
        if (total > 0) {
          const entries = [{ accountCode: '1020', debit: total, credit: 0, counterpartyType: 'delivery_partner', counterpartyId: order.delivery_partner_id || null }];
          if (restPayable > 0) entries.push({ accountCode: '2010', debit: 0, credit: restPayable, counterpartyType: 'restaurant', counterpartyId: order.restaurant_id });
          if (tax > 0) entries.push({ accountCode: '2030', debit: 0, credit: tax });
          if (comm > 0) entries.push({ accountCode: '4010', debit: 0, credit: comm });
          if (deliv > 0) entries.push({ accountCode: '4020', debit: 0, credit: deliv });
          await postBalancedJournal(db, {
            sourceModule: 'cod_delivery',
            sourceReferenceId: order.id,
            journalType: 'cod_payment_collected',
            description: `COD collected on delivery of ${order.order_number}`,
            currency: order.currency || 'INR',
            entries,
          });
        }
      }
      await db.run("UPDATE delivery_assignments SET status = 'delivered', delivered_at = ?, updated_at = ? WHERE order_id = ? AND status IN ('accepted', 'picked_up', 'out_for_delivery')", [
        now, now, order.id,
      ]);
      await db.run('UPDATE delivery_otp_handoffs SET consumed_at = ? WHERE order_id = ?', [now, order.id]);
    }
    if (toStatus === 'refunded') {
      updates.push("payment_status = 'refunded'");
      await reverseOrderEarnings(db, order.id);
    }

    params.push(order.id);
    await db.run(`UPDATE orders SET ${updates.join(', ')} WHERE id = ?`, params);

    await db.run(
      `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomId(), order.id, order.status, toStatus, ctx.user?.id || null, role, note]
    );

    if (toStatus === 'delivered') {
      const updatedOrder = await db.get('SELECT * FROM orders WHERE id = ?', [order.id]);
      await recordDeliveredEarnings(db, updatedOrder);
      const ptsPer100 = Number(await getSetting(db, 'loyalty_points_per_100', 10));
      const earnPts = Math.floor((Number(updatedOrder.total_amount || 0) / 100) * ptsPer100);
      if (earnPts > 0) {
        await applyLoyaltyDelta(db, {
          userId: updatedOrder.customer_user_id,
          entryType: 'earn',
          pointsDelta: earnPts,
          referenceType: 'order',
          referenceId: updatedOrder.id,
          reason: `Points earned on delivered order ${updatedOrder.order_number}`,
        });
      }
    }

    if (role === 'admin' || role === 'super_admin') {
      await recordAudit(db, ctx, {
        action: 'order.status_updated',
        targetType: 'order',
        targetId: order.id,
        metadata: { from: order.status, to: toStatus, note },
      });
    }
  });

  // Async notifications (best effort)
  const label = toStatus.replace(/_/g, ' ');
  notifyUser(db, providers, {
    userId: order.customer_user_id,
    title: `Order ${order.order_number}: ${label}`,
    body: note || `Your order status is now ${label}.`,
    eventType: `order_${toStatus}`,
    referenceType: 'order',
    referenceId: order.id,
  }).catch(() => {});

  orderEventBus.emit(`order:${order.id}`, {
    orderId: order.id,
    orderNumber: order.order_number,
    status: toStatus,
    note,
    updatedAt: new Date().toISOString(),
  });

  return db.get('SELECT * FROM orders WHERE id = ?', [order.id]);
}

async function serializeOrderDetail(db, config, order, requestingUser) {
  const items = (await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id])).map((i) => ({
    ...i,
    selectedCustomizations: parseJsonSafe(i.selected_customizations_json, []),
  }));
  const history = await db.all(
    'SELECT from_status, to_status, changed_by_role, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC',
    [order.id]
  );
  const payments = await db.all(
    'SELECT id, provider, method, amount, currency, status, provider_order_id, provider_payment_id, verified_server_side, paid_at, created_at FROM payments WHERE order_id = ? ORDER BY created_at DESC',
    [order.id]
  );
  const refunds = await db.all('SELECT * FROM refunds WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
  const restaurant = await db.get(
    'SELECT id, name, slug, phone, address_line1, city, latitude, longitude, logo_url, halal_status FROM restaurants WHERE id = ?',
    [order.restaurant_id]
  );

  let deliveryPartner = null;
  if (order.delivery_partner_id) {
    deliveryPartner = await db.get(
      `SELECT dp.id, dp.vehicle_type, dp.vehicle_number, dp.current_latitude, dp.current_longitude, dp.last_location_at, dp.rating_avg,
              u.full_name, u.phone
       FROM delivery_partners dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.id = ?`,
      [order.delivery_partner_id]
    );
  }

  const latestLocations = await db.all(
    'SELECT latitude, longitude, heading, speed_kmh, recorded_at FROM delivery_locations WHERE order_id = ? ORDER BY recorded_at DESC LIMIT 20',
    [order.id]
  );

  // Only the owning customer may see their unconsumed delivery OTP.
  let deliveryOtp = null;
  if (requestingUser && requestingUser.id === order.customer_user_id && !['delivered', 'cancelled', 'refunded'].includes(order.status)) {
    const handoff = await db.get('SELECT encrypted_otp, consumed_at, expires_at FROM delivery_otp_handoffs WHERE order_id = ?', [order.id]);
    if (handoff && !handoff.consumed_at && new Date(handoff.expires_at).getTime() > Date.now()) {
      deliveryOtp = decryptSmallSecret(handoff.encrypted_otp, config.otpEncKey);
    }
  }

  const review = await db.get('SELECT * FROM reviews WHERE order_id = ?', [order.id]);

  return {
    ...order,
    addressSnapshot: parseJsonSafe(order.address_snapshot_json, {}),
    restaurant,
    deliveryPartner,
    deliveryOtp,
    latestLocations,
    items,
    statusHistory: history,
    payments,
    refunds,
    review: review || null,
  };
}

export function registerOrderRoutes(router) {
  // POST /api/orders — transactional server-calculated checkout
  router.post('/api/orders', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, req, res } = ctx;
    const addressId = cleanString(body.addressId, { min: 1, max: 100, field: 'addressId' });
    const paymentMethod = validateEnum(body.paymentMethod, ['cod', 'upi', 'online', 'card'], 'paymentMethod');
    const specialInstructions = cleanString(body.specialInstructions || '', { max: 500 });
    const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim() || null;

    const enabledMethods = await getSetting(db, 'enabled_payment_methods', config.payment.enabledMethods);
    if (Array.isArray(enabledMethods) && !enabledMethods.includes(paymentMethod)) {
      throw badRequest(`Payment method '${paymentMethod}' is currently disabled`, 'PAYMENT_METHOD_DISABLED');
    }

    // Prevent duplicate order submission on retries.
    if (idempotencyKey) {
      const existing = await db.get('SELECT * FROM orders WHERE idempotency_key = ? AND customer_user_id = ?', [idempotencyKey, user.id]);
      if (existing) {
        sendJson(res, 200, {
          order: await serializeOrderDetail(db, config, existing, user),
          deduplicated: true,
        });
        return;
      }
    }

    const address = await db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [addressId, user.id]);
    if (!address) throw notFound('Selected delivery address not found');

    const cartSummary = await buildCartSummary(db, config, providers, user.id, addressId);
    if (!cartSummary.restaurant || cartSummary.items.length === 0) {
      throw badRequest('Your cart is empty', 'EMPTY_CART');
    }

    const restaurant = await assertRestaurantOrderable(db, cartSummary.restaurant.id);
    if (!restaurant.is_delivery_available) {
      throw badRequest('Delivery is currently unavailable for this restaurant', 'DELIVERY_UNAVAILABLE');
    }

    // Part 24: Optional strict serviceability check (controlled by enforce_service_areas setting)
    const enforceServiceAreas = Boolean(await getSetting(db, 'enforce_service_areas', false));
    if (enforceServiceAreas) {
      const svc = await evaluateServiceability(db, {
        userId: user.id,
        restaurantId: restaurant.id,
        city: address.city,
        state: address.state,
        postalCode: address.postal_code,
        distanceKm: cartSummary.pricing.distanceKm,
        strictMode: true,
      });
      if (!svc.serviceable) {
        throw badRequest(svc.message, svc.reasonCode);
      }
    }

    const unavailableItems = cartSummary.items.filter((i) => !i.isAvailable);
    if (unavailableItems.length > 0) {
      throw badRequest(`Some items are no longer available: ${unavailableItems.map((i) => i.name).join(', ')}`, 'ITEMS_UNAVAILABLE');
    }

    if (cartSummary.pricing.subtotal < Number(restaurant.min_order_amount)) {
      throw badRequest(`Minimum order amount is ${restaurant.min_order_amount}`, 'MIN_ORDER_NOT_MET');
    }

    // Never silently drop an applied coupon and charge full price without consent.
    if (cartSummary.couponCode && cartSummary.couponError) {
      throw conflict(cartSummary.couponError, cartSummary.couponErrorCode || 'COUPON_INVALID');
    }

    // Check online payment provider BEFORE committing order so cart isn't cleared on unconfigured gateway.
    const orderId = randomId();
    const orderNumber = generateOrderNumber();
    const paymentIntent = await providers.payment.createPaymentIntent({
      orderId,
      orderNumber,
      amount: cartSummary.pricing.totalAmount,
      method: paymentMethod,
      customer: user,
    });

    const commissionRate = await getEffectiveCommissionPercent(db, restaurant);
    let couponCheck = { coupon: null, discount: 0 };
    if (cartSummary.couponCode) {
      try {
        couponCheck = await evaluateCoupon(db, {
          code: cartSummary.couponCode,
          userId: user.id,
          restaurantId: restaurant.id,
          subtotal: cartSummary.pricing.subtotal,
        });
      } catch (error) {
        if (error instanceof AppError && error.code.startsWith('COUPON_')) {
          throw conflict(error.message, error.code);
        }
        throw error;
      }
    }

    const taxPercent = Number(await getSetting(db, 'tax_percent', config.defaults.taxPercent));
    const taxable = Math.max(0, cartSummary.pricing.subtotal - couponCheck.discount);
    const taxAmount = roundMoney(taxable * (taxPercent / 100));
    const deliveryFee = cartSummary.pricing.deliveryFee;
    const totalAmount = roundMoney(taxable + taxAmount + deliveryFee);
    const commissionAmount = roundMoney(taxable * (commissionRate / 100));
    const estimatedDeliveryMin = cartSummary.pricing.estimatedDeliveryMin || restaurant.avg_prep_time_min + 20;
    const estimatedArrivalAt = new Date(Date.now() + estimatedDeliveryMin * 60_000).toISOString();

    const addressSnapshot = {
      label: address.label,
      recipientName: address.recipient_name,
      recipientPhone: address.recipient_phone,
      line1: address.line1,
      line2: address.line2,
      landmark: address.landmark,
      city: address.city,
      state: address.state,
      postalCode: address.postal_code,
      country: address.country,
      latitude: address.latitude,
      longitude: address.longitude,
    };

    const paymentId = randomId();
    const initialPaymentStatus = paymentMethod === 'cod' ? 'cod_pending' : 'pending';

    await db.transaction(async () => {
      await db.run(
        `INSERT INTO orders (
          id, order_number, customer_user_id, restaurant_id, address_snapshot_json,
          status, payment_method, payment_status, currency,
          subtotal_amount, tax_amount, delivery_fee, discount_amount, total_amount,
          commission_rate, commission_amount, coupon_id, coupon_code, discount_funding_source,
          special_instructions, estimated_delivery_min, estimated_arrival_at, distance_km, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId, orderNumber, user.id, restaurant.id, JSON.stringify(addressSnapshot),
          paymentMethod, initialPaymentStatus, cartSummary.pricing.currency,
          cartSummary.pricing.subtotal, taxAmount, deliveryFee, couponCheck.discount, totalAmount,
          commissionRate, commissionAmount, couponCheck.coupon?.id || null, couponCheck.coupon?.code || null,
          couponCheck.coupon?.funding_source || null,
          specialInstructions, estimatedDeliveryMin, estimatedArrivalAt, cartSummary.pricing.distanceKm, idempotencyKey,
        ]
      );

      for (const item of cartSummary.items) {
        await db.run(
          `INSERT INTO order_items (
            id, order_id, food_item_id, item_name, unit_price, quantity,
            selected_customizations_json, customization_total, line_total, special_instructions,
            is_veg, halal_status_snapshot
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            randomId(), orderId, item.foodItemId, item.name, item.unitPrice, item.quantity,
            JSON.stringify(item.customizations), item.customizationTotal, item.lineTotal,
            item.specialInstructions || '', item.isVeg ? 1 : 0, item.halalStatus,
          ]
        );
      }

      await db.run(
        `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
         VALUES (?, ?, NULL, 'pending', ?, ?, 'Order placed')`,
        [randomId(), orderId, user.id, user.role]
      );

      if (couponCheck.coupon) {
        // BUG-003: Atomically increment used_count first to serialize concurrent redemptions
        // (acquires row lock on PostgreSQL and runs under BEGIN IMMEDIATE on SQLite).
        const nowIso = new Date().toISOString();
        const claim = await db.run(
          `UPDATE coupons
           SET used_count = used_count + 1, budget_used = budget_used + ?
           WHERE id = ?
             AND is_active = 1
             AND (starts_at IS NULL OR starts_at <= ?)
             AND (ends_at IS NULL OR ends_at >= ?)
             AND (usage_limit_total IS NULL OR used_count < usage_limit_total)
             AND (budget_limit IS NULL OR budget_used + ? <= budget_limit)`,
          [couponCheck.discount, couponCheck.coupon.id, nowIso, nowIso, couponCheck.discount]
        );
        if (claim.changes === 0) {
          throw conflict('Coupon usage limit has been reached or coupon is no longer active', 'COUPON_EXHAUSTED');
        }
        const userUses = (await db.get(
          'SELECT COUNT(*) AS cnt FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
          [couponCheck.coupon.id, user.id]
        )).cnt;
        if (userUses >= couponCheck.coupon.usage_limit_per_user) {
          throw conflict('You have already reached the usage limit for this coupon', 'COUPON_USER_LIMIT');
        }
        await db.run(
          'INSERT INTO coupon_redemptions (id, coupon_id, user_id, order_id, discount_amount) VALUES (?, ?, ?, ?, ?)',
          [randomId(), couponCheck.coupon.id, user.id, orderId, couponCheck.discount]
        );
      }

      await db.run(
        `INSERT INTO payments (
          id, order_id, customer_user_id, provider, method, amount, currency,
          status, provider_order_id, idempotency_key, verified_server_side
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          paymentId, orderId, user.id, paymentIntent.provider, paymentMethod, totalAmount,
          cartSummary.pricing.currency, paymentIntent.status, paymentIntent.providerOrderId,
          idempotencyKey ? `pay_${idempotencyKey}` : null,
        ]
      );

      // Clear cart atomically inside same transaction.
      await db.run('DELETE FROM cart_items WHERE cart_id = ?', [cartSummary.id]);
      await db.run('UPDATE carts SET restaurant_id = NULL, coupon_code = NULL, updated_at = ? WHERE id = ?', [
        new Date().toISOString(), cartSummary.id,
      ]);

      // Part 62: Transactional outbox event for async workers / n8n webhooks.
      await enqueueOutboxEvent(db, {
        eventType: 'order.placed',
        aggregateType: 'order',
        aggregateId: orderId,
        payload: {
          orderId,
          orderNumber,
          restaurantId: restaurant.id,
          totalAmount,
          currency: cartSummary.pricing.currency,
          paymentMethod,
        },
      });
    });

    // BUG-007: Post-commit notifications are non-fatal so committed orders always return 201.
    try {
      await notifyUser(db, providers, {
        userId: user.id,
        title: `Order ${orderNumber} placed`,
        body: `We sent your order to ${restaurant.name}. Total: ${cartSummary.pricing.currency} ${totalAmount.toFixed(2)}.`,
        eventType: 'order_placed',
        referenceType: 'order',
        referenceId: orderId,
      });
    } catch (err) {
      ctx.logger?.warn('order.notify_failed', { orderId, eventType: 'order_placed', message: err?.message });
    }
    try {
      await notifyUser(db, providers, {
        userId: restaurant.owner_user_id,
        title: `New order ${orderNumber}`,
        body: `${cartSummary.items.length} item(s) — ${cartSummary.pricing.currency} ${totalAmount.toFixed(2)}`,
        eventType: 'order_received',
        referenceType: 'order',
        referenceId: orderId,
      });
    } catch (err) {
      ctx.logger?.warn('order.notify_failed', { orderId, eventType: 'order_received', message: err?.message });
    }

    const created = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    sendJson(res, 201, {
      order: await serializeOrderDetail(db, config, created, user),
      payment: {
        id: paymentId,
        provider: paymentIntent.provider,
        status: paymentIntent.status,
        providerOrderId: paymentIntent.providerOrderId,
        clientPayload: paymentIntent.clientPayload,
      },
    });
  });

  // GET /api/orders (customer's orders)
  router.get('/api/orders', requireAuth, async (ctx) => {
    const { db, query, user, res } = ctx;
    const { page, limit, offset } = parsePagination(query);
    const where = ['o.customer_user_id = ?'];
    const params = [user.id];
    if (query.status) {
      where.push('o.status = ?');
      params.push(query.status);
    }
    const total = (await db.get(`SELECT COUNT(*) AS cnt FROM orders o WHERE ${where.join(' AND ')}`, params)).cnt;
    const rawRows = await db.all(
      `SELECT o.*, r.name AS restaurant_name, r.logo_url AS restaurant_logo_url, r.halal_status AS restaurant_halal_status
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE ${where.join(' AND ')}
       ORDER BY o.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const rows = [];
    for (const o of rawRows) {
      rows.push({
        ...o,
        addressSnapshot: parseJsonSafe(o.address_snapshot_json, {}),
        items: await db.all('SELECT * FROM order_items WHERE order_id = ?', [o.id]),
      });
    }
    sendJson(res, 200, { orders: rows, pagination: { page, limit, total } });
  });

  // GET /api/orders/:id
  router.get('/api/orders/:id', requireAuth, async (ctx) => {
    const { db, config, params, user, res } = ctx;
    const order = await db.get('SELECT * FROM orders WHERE id = ? OR order_number = ?', [params.id, params.id]);
    if (!order) throw notFound('Order not found');

    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const isCustomer = order.customer_user_id === user.id;
    const rest = await db.get('SELECT owner_user_id FROM restaurants WHERE id = ?', [order.restaurant_id]);
    const isOwner = rest && rest.owner_user_id === user.id;
    const dp = await db.get('SELECT id FROM delivery_partners WHERE user_id = ?', [user.id]);
    const isAssignedDriver = dp && order.delivery_partner_id === dp.id;

    if (!isAdmin && !isCustomer && !isOwner && !isAssignedDriver) {
      throw forbidden('Not authorized to view this order');
    }

    sendJson(res, 200, { order: await serializeOrderDetail(db, config, order, user) });
  });

  // GET /api/orders/:id/events — Server-Sent Events (SSE) live order stream
  router.get('/api/orders/:id/events', requireAuth, async (ctx) => {
    const { db, params, user, req, res } = ctx;
    const order = await db.get('SELECT id, order_number, customer_user_id, restaurant_id, delivery_partner_id, status FROM orders WHERE id = ? OR order_number = ?', [params.id, params.id]);
    if (!order) throw notFound('Order not found');

    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const isCustomer = order.customer_user_id === user.id;
    const rest = await db.get('SELECT owner_user_id FROM restaurants WHERE id = ?', [order.restaurant_id]);
    const isOwner = rest && rest.owner_user_id === user.id;
    const dp = await db.get('SELECT id FROM delivery_partners WHERE user_id = ?', [user.id]);
    const isAssignedDriver = dp && order.delivery_partner_id === dp.id;

    if (!isAdmin && !isCustomer && !isOwner && !isAssignedDriver) {
      throw forbidden('Not authorized to subscribe to this order');
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ orderId: order.id, status: order.status })}\n\n`);

    const onUpdate = (payload) => {
      res.write(`event: order_updated\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const channel = `order:${order.id}`;
    orderEventBus.on(channel, onUpdate);
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    await new Promise((resolve) => {
      req.on('close', () => {
        clearInterval(keepAlive);
        orderEventBus.off(channel, onUpdate);
        if (!res.writableEnded) res.end();
        resolve();
      });
    });
  });

  // PATCH /api/orders/:id/status — role-aware transition endpoint
  router.patch('/api/orders/:id/status', requireAuth, async (ctx) => {
    const toStatus = validateEnum(
      ctx.body.status,
      ['confirmed', 'preparing', 'ready_for_pickup', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled', 'refunded'],
      'status'
    );
    const note = cleanString(ctx.body.note || '', { max: 300 });
    const updated = await transitionOrderStatus(ctx.db, ctx.config, ctx.providers, ctx, {
      orderId: ctx.params.id,
      toStatus,
      note,
    });
    sendJson(ctx.res, 200, { order: await serializeOrderDetail(ctx.db, ctx.config, updated, ctx.user) });
  });

  // POST /api/orders/:id/cancel
  router.post('/api/orders/:id/cancel', requireAuth, async (ctx) => {
    const reason = cleanString(ctx.body.reason || 'Cancelled by user', { max: 300 });
    const updated = await transitionOrderStatus(ctx.db, ctx.config, ctx.providers, ctx, {
      orderId: ctx.params.id,
      toStatus: 'cancelled',
      note: reason,
    });
    sendJson(ctx.res, 200, { order: await serializeOrderDetail(ctx.db, ctx.config, updated, ctx.user) });
  });

  // POST /api/orders/:id/reorder — clones still-available items into cart
  router.post('/api/orders/:id/reorder', requireAuth, async (ctx) => {
    const { db, config, providers, params, user, res } = ctx;
    const order = await db.get('SELECT * FROM orders WHERE id = ? AND customer_user_id = ?', [params.id, user.id]);
    if (!order) throw notFound('Order not found');
    const items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);

    const added = [];
    const skipped = [];
    await db.transaction(async () => {
      let cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
      if (!cart) {
        const cid = randomId();
        await db.run('INSERT INTO carts (id, user_id) VALUES (?, ?)', [cid, user.id]);
        cart = await db.get('SELECT * FROM carts WHERE id = ?', [cid]);
      }
      await db.run('DELETE FROM cart_items WHERE cart_id = ?', [cart.id]);
      await db.run('UPDATE carts SET restaurant_id = ?, coupon_code = NULL, updated_at = ? WHERE id = ?', [
        order.restaurant_id, new Date().toISOString(), cart.id,
      ]);

      for (const item of items) {
        const live = item.food_item_id
          ? await db.get('SELECT id, is_available FROM food_items WHERE id = ? AND restaurant_id = ?', [item.food_item_id, order.restaurant_id])
          : null;
        if (!live || !live.is_available) {
          skipped.push(item.item_name);
          continue;
        }
        const customIds = parseJsonSafe(item.selected_customizations_json, []).map((c) => c.id).filter(Boolean);
        await db.run(
          `INSERT INTO cart_items (id, cart_id, food_item_id, quantity, selected_customizations_json, special_instructions)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [randomId(), cart.id, live.id, item.quantity, JSON.stringify(customIds), item.special_instructions || '']
        );
        added.push(item.item_name);
      }
    });

    sendJson(res, 200, { added, skipped, cart: await buildCartSummary(db, config, providers, user.id) });
  });

  // POST /api/orders/:id/review
  router.post('/api/orders/:id/review', requireAuth, async (ctx) => {
    const { body, db, params, user, res } = ctx;
    const order = await db.get('SELECT * FROM orders WHERE id = ? AND customer_user_id = ?', [params.id, user.id]);
    if (!order) throw notFound('Order not found');
    if (order.status !== 'delivered') throw badRequest('You can only review delivered orders');
    if (await db.get('SELECT id FROM reviews WHERE order_id = ?', [order.id])) {
      throw conflict('You have already reviewed this order');
    }

    const restaurantRating = validateNumber(body.restaurantRating, { min: 1, max: 5, integer: true, field: 'restaurantRating' });
    const deliveryRating = validateNumber(body.deliveryRating, { min: 1, max: 5, integer: true, required: false, field: 'deliveryRating' });
    const comment = cleanString(body.comment || '', { max: 1000 });
    const id = randomId();

    await db.transaction(async () => {
      await db.run(
        `INSERT INTO reviews (id, order_id, customer_user_id, restaurant_id, delivery_partner_id, restaurant_rating, delivery_rating, comment, is_visible)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [id, order.id, user.id, order.restaurant_id, order.delivery_partner_id, restaurantRating, deliveryRating, comment]
      );

      const restAgg = await db.get(
        'SELECT AVG(restaurant_rating) AS avg_r, COUNT(*) AS cnt FROM reviews WHERE restaurant_id = ? AND is_visible = 1',
        [order.restaurant_id]
      );
      await db.run('UPDATE restaurants SET rating_avg = ?, rating_count = ? WHERE id = ?', [
        roundMoney(restAgg.avg_r || 0), restAgg.cnt, order.restaurant_id,
      ]);

      if (order.delivery_partner_id && deliveryRating !== null) {
        const dpAgg = await db.get(
          'SELECT AVG(delivery_rating) AS avg_r, COUNT(*) AS cnt FROM reviews WHERE delivery_partner_id = ? AND delivery_rating IS NOT NULL AND is_visible = 1',
          [order.delivery_partner_id]
        );
        await db.run('UPDATE delivery_partners SET rating_avg = ?, rating_count = ? WHERE id = ?', [
          roundMoney(dpAgg.avg_r || 0), dpAgg.cnt, order.delivery_partner_id,
        ]);
      }
    });

    sendJson(res, 201, { review: await db.get('SELECT * FROM reviews WHERE id = ?', [id]) });
  });
}
