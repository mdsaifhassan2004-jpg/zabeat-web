import { randomId, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, conflict } from '../../utils/errors.js';
import { cleanString, validateNumber, parseJsonSafe } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { getSetting } from '../../services/earningsService.js';
import { computeDeliveryFee } from '../../services/pricingService.js';

export async function evaluateCoupon(db, { code, userId, restaurantId, subtotal }) {
  if (!code) return { coupon: null, discount: 0 };
  const normalized = String(code).trim().toUpperCase();
  const coupon = await db.get('SELECT * FROM coupons WHERE code = ? AND is_active = 1', [normalized]);
  if (!coupon) throw badRequest(`Coupon '${normalized}' is invalid or inactive`, 'COUPON_INVALID');

  const now = new Date().toISOString();
  if (coupon.starts_at && coupon.starts_at > now) throw badRequest('Coupon is not active yet', 'COUPON_NOT_STARTED');
  if (coupon.ends_at && coupon.ends_at < now) throw badRequest('Coupon has expired', 'COUPON_EXPIRED');
  if (coupon.restaurant_id && coupon.restaurant_id !== restaurantId) {
    throw badRequest('Coupon is not valid for this restaurant', 'COUPON_WRONG_RESTAURANT');
  }
  if (subtotal < Number(coupon.min_order_amount)) {
    throw badRequest(`Minimum order amount of ${coupon.min_order_amount} required for coupon ${normalized}`, 'COUPON_MIN_NOT_MET');
  }
  if (coupon.usage_limit_total !== null && coupon.used_count >= coupon.usage_limit_total) {
    throw badRequest('Coupon usage limit has been reached', 'COUPON_EXHAUSTED');
  }
  const userUses = (await db.get(
    'SELECT COUNT(*) AS cnt FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?',
    [coupon.id, userId]
  )).cnt;
  if (userUses >= coupon.usage_limit_per_user) {
    throw badRequest('You have already reached the usage limit for this coupon', 'COUPON_USER_LIMIT');
  }
  if (coupon.first_order_only) {
    const priorOrders = (await db.get(
      "SELECT COUNT(*) AS cnt FROM orders WHERE customer_user_id = ? AND status != 'cancelled'",
      [userId]
    )).cnt;
    if (priorOrders > 0) {
      throw badRequest('This coupon is valid only for your first order', 'COUPON_FIRST_ORDER_ONLY');
    }
  }

  let discount = coupon.discount_type === 'percent'
    ? subtotal * (Number(coupon.discount_value) / 100)
    : Number(coupon.discount_value);
  if (coupon.max_discount_amount !== null) {
    discount = Math.min(discount, Number(coupon.max_discount_amount));
  }
  discount = roundMoney(Math.min(discount, subtotal));
  if (coupon.budget_limit !== null && roundMoney(Number(coupon.budget_used || 0) + discount) > Number(coupon.budget_limit)) {
    throw badRequest('This promotion budget has been exhausted', 'COUPON_BUDGET_EXHAUSTED');
  }
  return { coupon, discount };
}

export async function buildCartSummary(db, config, providers, userId, addressId = null) {
  let cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [userId]);
  if (!cart) {
    const id = randomId();
    await db.run('INSERT INTO carts (id, user_id) VALUES (?, ?)', [id, userId]);
    cart = await db.get('SELECT * FROM carts WHERE id = ?', [id]);
  }

  const rawItems = await db.all(
    `SELECT ci.*, fi.name AS item_name, fi.price AS unit_price, fi.image_url, fi.is_veg,
            fi.is_available, fi.halal_status, fi.restaurant_id AS item_restaurant_id
     FROM cart_items ci
     JOIN food_items fi ON fi.id = ci.food_item_id
     WHERE ci.cart_id = ?
     ORDER BY ci.created_at ASC`,
    [cart.id]
  );

  let subtotal = 0;
  const items = [];
  for (const row of rawItems) {
    const selectedIds = parseJsonSafe(row.selected_customizations_json, []);
    let customizationTotal = 0;
    const resolvedCustomizations = [];
    for (const entry of selectedIds) {
      const id = typeof entry === 'string' ? entry : entry?.id;
      if (!id) continue;
      const c = await db.get(
        'SELECT id, group_name, option_name, price_delta FROM food_customizations WHERE id = ? AND food_item_id = ? AND is_available = 1',
        [id, row.food_item_id]
      );
      if (c) {
        customizationTotal += Number(c.price_delta);
        resolvedCustomizations.push({
          id: c.id,
          groupName: c.group_name,
          optionName: c.option_name,
          priceDelta: Number(c.price_delta),
        });
      }
    }
    const unitEffective = roundMoney(Number(row.unit_price) + customizationTotal);
    const lineTotal = roundMoney(unitEffective * row.quantity);
    subtotal += lineTotal;

    items.push({
      id: row.id,
      foodItemId: row.food_item_id,
      name: row.item_name,
      unitPrice: Number(row.unit_price),
      snapshotUnitPrice: row.unit_price_snapshot !== null && row.unit_price_snapshot !== undefined ? Number(row.unit_price_snapshot) : Number(row.unit_price),
      priceChanged: row.unit_price_snapshot !== null && row.unit_price_snapshot !== undefined
        ? Math.abs(Number(row.unit_price_snapshot) - Number(row.unit_price)) > 0.01
        : false,
      customizationTotal: roundMoney(customizationTotal),
      lineTotal,
      quantity: row.quantity,
      imageUrl: row.image_url,
      isVeg: Boolean(row.is_veg),
      isAvailable: Boolean(row.is_available),
      halalStatus: row.halal_status,
      customizations: resolvedCustomizations,
      specialInstructions: row.special_instructions,
    });
  }

  subtotal = roundMoney(subtotal);
  const restaurant = cart.restaurant_id
    ? await db.get('SELECT id, name, slug, city, latitude, longitude, base_delivery_fee, min_order_amount, avg_prep_time_min, halal_status, approval_status, is_accepting_orders FROM restaurants WHERE id = ?', [cart.restaurant_id])
    : null;

  let distanceKm = null;
  let estimatedDeliveryMin = restaurant ? restaurant.avg_prep_time_min + 20 : null;
  const perKmFee = Number(await getSetting(db, 'per_km_delivery_fee', config.defaults.perKmDeliveryFee));
  const avgSpeedKmh = Number(await getSetting(db, 'avg_delivery_speed_kmh', config.defaults.avgSpeedKmh));
  const taxPercent = Number(await getSetting(db, 'tax_percent', config.defaults.taxPercent));

  if (restaurant && addressId) {
    const addr = await db.get('SELECT latitude, longitude FROM addresses WHERE id = ? AND user_id = ?', [addressId, userId]);
    if (addr) {
      const eta = providers.maps.estimateDistanceAndEta({
        originLat: restaurant.latitude,
        originLng: restaurant.longitude,
        destLat: addr.latitude,
        destLng: addr.longitude,
        prepTimeMin: restaurant.avg_prep_time_min,
        avgSpeedKmh,
      });
      distanceKm = eta.distanceKm;
      estimatedDeliveryMin = eta.totalEtaMin;
    }
  }

  let couponResult = { coupon: null, discount: 0 };
  let couponError = null;
  let couponErrorCode = null;
  if (cart.coupon_code && restaurant && subtotal > 0) {
    try {
      couponResult = await evaluateCoupon(db, {
        code: cart.coupon_code,
        userId,
        restaurantId: restaurant.id,
        subtotal,
      });
    } catch (err) {
      couponError = err.message;
      couponErrorCode = err.code || 'COUPON_INVALID';
    }
  }

  const baseFee = restaurant ? Number(restaurant.base_delivery_fee) : 0;
  const feeBreakdown = items.length === 0
    ? { deliveryFee: 0, appliedRule: 'empty_cart', surchargeComponent: 0, appliedSurcharges: [] }
    : await computeDeliveryFee(db, { baseFee, perKmFee, distanceKm, subtotal });
  const deliveryFee = feeBreakdown.deliveryFee;
  const taxableAmount = Math.max(0, subtotal - couponResult.discount);
  const taxAmount = roundMoney(taxableAmount * (taxPercent / 100));
  const totalAmount = roundMoney(Math.max(0, taxableAmount + taxAmount + deliveryFee));

  return {
    id: cart.id,
    restaurant,
    items,
    couponCode: couponResult.coupon ? couponResult.coupon.code : cart.coupon_code,
    couponError,
    couponErrorCode,
    pricing: {
      currency: await getSetting(db, 'currency', config.payment.currency),
      subtotal,
      discountAmount: couponResult.discount,
      taxPercent,
      taxAmount,
      deliveryFee,
      deliveryFeeRule: feeBreakdown.appliedRule,
      deliverySurcharge: feeBreakdown.surchargeComponent || 0,
      totalAmount,
      distanceKm,
      estimatedDeliveryMin,
    },
  };
}

export function registerCartRoutes(router) {
  router.get('/api/cart', requireAuth, async (ctx) => {
    const summary = await buildCartSummary(ctx.db, ctx.config, ctx.providers, ctx.user.id, ctx.query.addressId || null);
    sendJson(ctx.res, 200, { cart: summary });
  });

  router.post('/api/cart/items', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, res } = ctx;
    const foodItemId = cleanString(body.foodItemId, { min: 1, max: 100, field: 'foodItemId' });
    const quantity = validateNumber(body.quantity ?? 1, { min: 1, max: 50, integer: true, field: 'quantity' });
    const specialInstructions = cleanString(body.specialInstructions || '', { max: 300, field: 'specialInstructions' });
    const customizationIds = Array.isArray(body.customizationIds)
      ? body.customizationIds.map((id) => cleanString(String(id), { min: 1, max: 100 })).slice(0, 20)
      : [];

    const item = await db.get(
      `SELECT fi.*, r.approval_status, r.is_active AS restaurant_active, r.is_accepting_orders
       FROM food_items fi
       JOIN restaurants r ON r.id = fi.restaurant_id
       WHERE fi.id = ?`,
      [foodItemId]
    );
    if (!item || !item.restaurant_active || item.approval_status !== 'approved') {
      throw notFound('Menu item not found or unavailable');
    }
    if (!item.is_available) throw badRequest('This item is currently out of stock', 'ITEM_UNAVAILABLE');

    await db.transaction(async () => {
      let cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
      if (!cart) {
        const cid = randomId();
        await db.run('INSERT INTO carts (id, user_id) VALUES (?, ?)', [cid, user.id]);
        cart = await db.get('SELECT * FROM carts WHERE id = ?', [cid]);
      }

      if (cart.restaurant_id && cart.restaurant_id !== item.restaurant_id) {
        if (!body.replaceCart) {
          throw conflict(
            'Your cart contains items from another restaurant. Pass replaceCart: true to start a new cart.',
            'CART_DIFFERENT_RESTAURANT',
            { currentRestaurantId: cart.restaurant_id, newRestaurantId: item.restaurant_id }
          );
        }
        await db.run('DELETE FROM cart_items WHERE cart_id = ?', [cart.id]);
        await db.run('UPDATE carts SET restaurant_id = ?, coupon_code = NULL, updated_at = ? WHERE id = ?', [
          item.restaurant_id, new Date().toISOString(), cart.id,
        ]);
      } else if (!cart.restaurant_id) {
        await db.run('UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE id = ?', [
          item.restaurant_id, new Date().toISOString(), cart.id,
        ]);
      }

      await db.run(
        `INSERT INTO cart_items (id, cart_id, food_item_id, quantity, selected_customizations_json, special_instructions, unit_price_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [randomId(), cart.id, foodItemId, quantity, JSON.stringify(customizationIds), specialInstructions, Number(item.price)]
      );
    });

    sendJson(res, 201, { cart: await buildCartSummary(db, config, providers, user.id) });
  });

  router.patch('/api/cart/items/:id', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, params, res } = ctx;
    const cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
    if (!cart) throw notFound('Cart not found');
    const row = await db.get('SELECT * FROM cart_items WHERE id = ? AND cart_id = ?', [params.id, cart.id]);
    if (!row) throw notFound('Cart item not found');

    const quantity = body.quantity !== undefined ? validateNumber(body.quantity, { min: 0, max: 50, integer: true }) : row.quantity;
    if (quantity === 0) {
      await db.run('DELETE FROM cart_items WHERE id = ?', [row.id]);
      const left = (await db.get('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?', [cart.id])).cnt;
      if (left === 0) {
        await db.run('UPDATE carts SET restaurant_id = NULL, coupon_code = NULL WHERE id = ?', [cart.id]);
      }
    } else {
      await db.run(
        'UPDATE cart_items SET quantity = ?, special_instructions = ?, updated_at = ? WHERE id = ?',
        [
          quantity,
          body.specialInstructions !== undefined ? cleanString(body.specialInstructions, { max: 300 }) : row.special_instructions,
          new Date().toISOString(),
          row.id,
        ]
      );
    }

    sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id) });
  });

  router.delete('/api/cart/items/:id', requireAuth, async (ctx) => {
    const { db, config, providers, user, params, res } = ctx;
    const cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
    if (!cart) throw notFound('Cart not found');
    await db.run('DELETE FROM cart_items WHERE id = ? AND cart_id = ?', [params.id, cart.id]);
    const left = (await db.get('SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?', [cart.id])).cnt;
    if (left === 0) {
      await db.run('UPDATE carts SET restaurant_id = NULL, coupon_code = NULL WHERE id = ?', [cart.id]);
    }
    sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id) });
  });

  router.delete('/api/cart', requireAuth, async (ctx) => {
    const { db, config, providers, user, res } = ctx;
    const cart = await db.get('SELECT id FROM carts WHERE user_id = ?', [user.id]);
    if (cart) {
      await db.run('DELETE FROM cart_items WHERE cart_id = ?', [cart.id]);
      await db.run('UPDATE carts SET restaurant_id = NULL, coupon_code = NULL, updated_at = ? WHERE id = ?', [new Date().toISOString(), cart.id]);
    }
    sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id) });
  });

  router.post('/api/cart/coupon', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, res } = ctx;
    const cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
    if (!cart || !cart.restaurant_id) throw badRequest('Add items to your cart before applying a coupon');

    if (body.code === null || body.code === '') {
      await db.run('UPDATE carts SET coupon_code = NULL WHERE id = ?', [cart.id]);
      sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id) });
      return;
    }

    const code = cleanString(body.code, { min: 2, max: 40, field: 'code' }).toUpperCase();
    const summary = await buildCartSummary(db, config, providers, user.id);
    await evaluateCoupon(db, {
      code,
      userId: user.id,
      restaurantId: cart.restaurant_id,
      subtotal: summary.pricing.subtotal,
    });
    await db.run('UPDATE carts SET coupon_code = ?, updated_at = ? WHERE id = ?', [code, new Date().toISOString(), cart.id]);
    sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id) });
  });

  // Part 22: Guest cart merge after login
  router.post('/api/cart/merge', requireAuth, async (ctx) => {
    const { body, db, config, providers, user, res } = ctx;
    const guestItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    if (guestItems.length === 0) {
      sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id), mergedCount: 0, skipped: [] });
      return;
    }

    let mergedCount = 0;
    const skipped = [];
    await db.transaction(async () => {
      let cart = await db.get('SELECT * FROM carts WHERE user_id = ?', [user.id]);
      if (!cart) {
        const cid = randomId();
        await db.run('INSERT INTO carts (id, user_id) VALUES (?, ?)', [cid, user.id]);
        cart = await db.get('SELECT * FROM carts WHERE id = ?', [cid]);
      }
      for (const entry of guestItems) {
        const foodItemId = String(entry?.foodItemId || '').trim();
        const qty = Math.min(50, Math.max(1, Number.parseInt(entry?.quantity, 10) || 1));
        if (!foodItemId) { skipped.push({ foodItemId, reason: 'INVALID_ID' }); continue; }
        const item = await db.get(
          `SELECT fi.id, fi.restaurant_id, fi.price, fi.is_available, r.approval_status, r.is_active
           FROM food_items fi JOIN restaurants r ON r.id = fi.restaurant_id WHERE fi.id = ?`,
          [foodItemId]
        );
        if (!item || !item.is_active || item.approval_status !== 'approved' || !item.is_available) {
          skipped.push({ foodItemId, reason: 'UNAVAILABLE' });
          continue;
        }
        if (cart.restaurant_id && cart.restaurant_id !== item.restaurant_id) {
          skipped.push({ foodItemId, reason: 'DIFFERENT_RESTAURANT' });
          continue;
        }
        if (!cart.restaurant_id) {
          await db.run('UPDATE carts SET restaurant_id = ?, updated_at = ? WHERE id = ?', [item.restaurant_id, new Date().toISOString(), cart.id]);
          cart.restaurant_id = item.restaurant_id;
        }
        const customIds = Array.isArray(entry?.customizationIds) ? entry.customizationIds.map(String).slice(0, 20) : [];
        const instructions = cleanString(entry?.specialInstructions || '', { max: 300 });
        await db.run(
          `INSERT INTO cart_items (id, cart_id, food_item_id, quantity, selected_customizations_json, special_instructions, unit_price_snapshot)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [randomId(), cart.id, item.id, qty, JSON.stringify(customIds), instructions, Number(item.price)]
        );
        mergedCount++;
      }
    });

    sendJson(res, 200, { cart: await buildCartSummary(db, config, providers, user.id), mergedCount, skipped });
  });
}
