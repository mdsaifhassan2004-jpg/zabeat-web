import { randomId } from '../../utils/crypto.js';
import { notFound } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validatePhone,
  validateNumber,
  validateBoolean,
} from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';

export function registerCustomerRoutes(router) {
  // Addresses CRUD
  router.get('/api/addresses', requireAuth, async (ctx) => {
    const rows = await ctx.db.all(
      'SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { addresses: rows });
  });

  router.post('/api/addresses', requireAuth, async (ctx) => {
    const { body, db, user, res } = ctx;
    const label = cleanString(body.label || 'Home', { min: 1, max: 40, field: 'label' });
    const recipientName = cleanString(body.recipientName || user.fullName, { min: 2, max: 120, field: 'recipientName' });
    const recipientPhone = body.recipientPhone ? validatePhone(body.recipientPhone) : user.phone;
    const line1 = cleanString(body.line1, { min: 3, max: 200, field: 'line1' });
    const line2 = optionalString(body.line2, { max: 200, field: 'line2' });
    const landmark = optionalString(body.landmark, { max: 120, field: 'landmark' });
    const city = cleanString(body.city, { min: 2, max: 100, field: 'city' });
    const state = cleanString(body.state, { min: 2, max: 100, field: 'state' });
    const postalCode = cleanString(body.postalCode, { min: 3, max: 20, field: 'postalCode' });
    const country = cleanString(body.country || 'IN', { min: 2, max: 4, field: 'country' }).toUpperCase();
    const latitude = validateNumber(body.latitude, { min: -90, max: 90, required: false, field: 'latitude' });
    const longitude = validateNumber(body.longitude, { min: -180, max: 180, required: false, field: 'longitude' });
    const isDefault = validateBoolean(body.isDefault, false);

    const id = randomId();
    await db.transaction(async () => {
      const existingCount = (await db.get('SELECT COUNT(*) AS cnt FROM addresses WHERE user_id = ?', [user.id])).cnt;
      const shouldDefault = isDefault || existingCount === 0;
      if (shouldDefault) {
        await db.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [user.id]);
      }
      await db.run(
        `INSERT INTO addresses (id, user_id, label, recipient_name, recipient_phone, line1, line2, landmark, city, state, postal_code, country, latitude, longitude, is_default)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, user.id, label, recipientName, recipientPhone, line1, line2, landmark, city, state, postalCode, country, latitude, longitude, shouldDefault ? 1 : 0]
      );
      if (shouldDefault) {
        await db.run('INSERT INTO customer_profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [user.id]);
        await db.run('UPDATE customer_profiles SET default_address_id = ? WHERE user_id = ?', [id, user.id]);
      }
    });

    sendJson(res, 201, { address: await db.get('SELECT * FROM addresses WHERE id = ?', [id]) });
  });

  router.patch('/api/addresses/:id', requireAuth, async (ctx) => {
    const { body, db, user, params, res } = ctx;
    const addr = await db.get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', [params.id, user.id]);
    if (!addr) throw notFound('Address not found');

    const isDefault = body.isDefault !== undefined ? validateBoolean(body.isDefault) : Boolean(addr.is_default);
    await db.transaction(async () => {
      if (isDefault) {
        await db.run('UPDATE addresses SET is_default = 0 WHERE user_id = ?', [user.id]);
        await db.run('INSERT INTO customer_profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [user.id]);
        await db.run('UPDATE customer_profiles SET default_address_id = ? WHERE user_id = ?', [params.id, user.id]);
      }
      await db.run(
        `UPDATE addresses
         SET label = ?, recipient_name = ?, recipient_phone = ?, line1 = ?, line2 = ?, landmark = ?,
             city = ?, state = ?, postal_code = ?, country = ?, latitude = ?, longitude = ?, is_default = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [
          body.label !== undefined ? cleanString(body.label, { min: 1, max: 40 }) : addr.label,
          body.recipientName !== undefined ? cleanString(body.recipientName, { min: 2, max: 120 }) : addr.recipient_name,
          body.recipientPhone !== undefined ? validatePhone(body.recipientPhone) : addr.recipient_phone,
          body.line1 !== undefined ? cleanString(body.line1, { min: 3, max: 200 }) : addr.line1,
          body.line2 !== undefined ? optionalString(body.line2, { max: 200 }) : addr.line2,
          body.landmark !== undefined ? optionalString(body.landmark, { max: 120 }) : addr.landmark,
          body.city !== undefined ? cleanString(body.city, { min: 2, max: 100 }) : addr.city,
          body.state !== undefined ? cleanString(body.state, { min: 2, max: 100 }) : addr.state,
          body.postalCode !== undefined ? cleanString(body.postalCode, { min: 3, max: 20 }) : addr.postal_code,
          body.country !== undefined ? cleanString(body.country, { min: 2, max: 4 }).toUpperCase() : addr.country,
          body.latitude !== undefined ? validateNumber(body.latitude, { min: -90, max: 90, required: false }) : addr.latitude,
          body.longitude !== undefined ? validateNumber(body.longitude, { min: -180, max: 180, required: false }) : addr.longitude,
          isDefault ? 1 : 0,
          new Date().toISOString(),
          params.id,
          user.id,
        ]
      );
    });
    sendJson(res, 200, { address: await db.get('SELECT * FROM addresses WHERE id = ?', [params.id]) });
  });

  router.delete('/api/addresses/:id', requireAuth, async (ctx) => {
    const { db, user, params, res } = ctx;
    const addr = await db.get('SELECT id FROM addresses WHERE id = ? AND user_id = ?', [params.id, user.id]);
    if (!addr) throw notFound('Address not found');
    await db.run('DELETE FROM addresses WHERE id = ? AND user_id = ?', [params.id, user.id]);
    sendJson(res, 200, { deleted: true });
  });

  // Notifications
  router.get('/api/notifications', requireAuth, async (ctx) => {
    const rows = await ctx.db.all(
      `SELECT id, title, body, event_type, reference_type, reference_id, push_status, is_read, created_at
       FROM notifications WHERE user_id = ?
       ORDER BY created_at DESC LIMIT 100`,
      [ctx.user.id]
    );
    const unreadCount = (await ctx.db.get(
      'SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0',
      [ctx.user.id]
    )).cnt;
    sendJson(ctx.res, 200, { notifications: rows, unreadCount });
  });

  router.post('/api/notifications/:id/read', requireAuth, async (ctx) => {
    await ctx.db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [ctx.params.id, ctx.user.id]);
    sendJson(ctx.res, 200, { updated: true });
  });

  router.post('/api/notifications/read-all', requireAuth, async (ctx) => {
    await ctx.db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [ctx.user.id]);
    sendJson(ctx.res, 200, { updated: true });
  });

  // Recently ordered items
  router.get('/api/customers/recently-ordered', requireAuth, async (ctx) => {
    const items = await ctx.db.all(
      `SELECT oi.food_item_id, oi.item_name, oi.unit_price, oi.is_veg, oi.halal_status_snapshot,
              o.restaurant_id, r.name AS restaurant_name, fi.image_url, fi.is_available,
              MAX(o.created_at) AS last_ordered_at, COUNT(*) AS order_count
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN food_items fi ON fi.id = oi.food_item_id
       WHERE o.customer_user_id = ? AND o.status != 'cancelled'
       GROUP BY oi.food_item_id, oi.item_name, oi.unit_price, oi.is_veg, oi.halal_status_snapshot,
                o.restaurant_id, r.name, fi.image_url, fi.is_available
       ORDER BY last_ordered_at DESC
       LIMIT 12`,
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { items });
  });
}
