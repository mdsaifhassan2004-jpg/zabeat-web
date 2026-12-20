import { randomId, slugify, roundMoney } from '../../utils/crypto.js';
import { badRequest, notFound, conflict } from '../../utils/errors.js';
import {
  cleanString,
  optionalString,
  validateNumber,
  validateBoolean,
  validateEnum,
  validateUrlOrRelative,
  sanitizeCsvCell,
  parseJsonSafe,
  parsePagination,
} from '../../utils/validator.js';
import { sendJson, sendText } from '../../utils/http.js';
import { requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { notifyUser } from '../../services/notificationService.js';
import { issueDeliveryOtp, transitionOrderStatus } from '../orders/orders.routes.js';
import { processOrderRefund } from '../payments/payments.routes.js';

export function registerAdminRoutes(router) {
  // =========================================================
  // Dashboard KPIs
  // =========================================================
  router.get('/api/admin/dashboard', requirePermission('dashboard.view'), async (ctx) => {
    const { db } = ctx;
    const todayPrefix = new Date().toISOString().slice(0, 10);

    const kpis = {
      totalCustomers: (await db.get("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'customer'")).c,
      totalRestaurants: (await db.get('SELECT COUNT(*) AS c FROM restaurants')).c,
      totalDeliveryPartners: (await db.get('SELECT COUNT(*) AS c FROM delivery_partners')).c,
      totalOrders: (await db.get('SELECT COUNT(*) AS c FROM orders')).c,
      todaysOrders: (await db.get('SELECT COUNT(*) AS c FROM orders WHERE substr(CAST(created_at AS TEXT), 1, 10) = ?', [todayPrefix])).c,
      totalRevenue: roundMoney((await db.get("SELECT COALESCE(SUM(total_amount), 0) AS s FROM orders WHERE status NOT IN ('cancelled', 'refunded')")).s),
      pendingOrders: (await db.get("SELECT COUNT(*) AS c FROM orders WHERE status IN ('pending', 'confirmed', 'preparing', 'ready_for_pickup', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery')")).c,
      cancelledOrders: (await db.get("SELECT COUNT(*) AS c FROM orders WHERE status = 'cancelled'")).c,
      restaurantApprovalRequests: (await db.get("SELECT COUNT(*) AS c FROM restaurants WHERE approval_status = 'pending' OR halal_status = 'pending_review'")).c,
      deliveryApprovalRequests: (await db.get("SELECT COUNT(*) AS c FROM delivery_partners WHERE approval_status = 'pending'")).c,
      openSupportTickets: (await db.get("SELECT COUNT(*) AS c FROM support_tickets WHERE status IN ('open', 'in_progress')")).c,
    };

    const revenueSeries = (await db.all(
      `SELECT substr(CAST(created_at AS TEXT), 1, 10) AS day, COUNT(*) AS orders, COALESCE(SUM(total_amount), 0) AS revenue
       FROM orders
       WHERE status NOT IN ('cancelled', 'refunded')
       GROUP BY day ORDER BY day DESC LIMIT 14`
    )).reverse();

    const recentOrders = await db.all(
      `SELECT o.id, o.order_number, o.status, o.payment_status, o.total_amount, o.currency, o.created_at,
              u.full_name AS customer_name, r.name AS restaurant_name
       FROM orders o
       JOIN users u ON u.id = o.customer_user_id
       JOIN restaurants r ON r.id = o.restaurant_id
       ORDER BY o.created_at DESC LIMIT 10`
    );

    const statusBreakdown = await db.all('SELECT status, COUNT(*) AS count FROM orders GROUP BY status');

    sendJson(ctx.res, 200, { kpis, revenueSeries, recentOrders, statusBreakdown });
  });

  // =========================================================
  // Customer Management
  // =========================================================
  router.get('/api/admin/customers', requirePermission('customers.manage'), async (ctx) => {
    const { db, query } = ctx;
    const { page, limit, offset } = parsePagination(query);
    const where = ["r.name = 'customer'"];
    const params = [];
    if (query.q) {
      const like = `%${String(query.q).trim().toLowerCase()}%`;
      where.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.phone) LIKE ?)');
      params.push(like, like, like);
    }
    if (query.isActive !== undefined) {
      where.push('u.is_active = ?');
      params.push(validateBoolean(query.isActive) ? 1 : 0);
    }
    const total = (await db.get(`SELECT COUNT(*) AS cnt FROM users u JOIN roles r ON r.id = u.role_id WHERE ${where.join(' AND ')}`, params)).cnt;
    const customers = await db.all(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.email_verified_at, u.phone_verified_at, u.last_login_at, u.created_at,
              (SELECT COUNT(*) FROM orders o WHERE o.customer_user_id = u.id) AS orders_count,
              (SELECT COALESCE(SUM(total_amount), 0) FROM orders o WHERE o.customer_user_id = u.id AND o.status NOT IN ('cancelled', 'refunded')) AS total_spent
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE ${where.join(' AND ')}
       ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    sendJson(ctx.res, 200, { customers, pagination: { page, limit, total } });
  });

  router.get('/api/admin/customers/:id', requirePermission('customers.manage'), async (ctx) => {
    const customer = await ctx.db.get(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.created_at, u.last_login_at, r.name AS role
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
      [ctx.params.id]
    );
    if (!customer) throw notFound('Customer not found');
    const orders = await ctx.db.all(
      `SELECT o.id, o.order_number, o.status, o.payment_status, o.total_amount, o.created_at, r.name AS restaurant_name
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.customer_user_id = ? ORDER BY o.created_at DESC LIMIT 50`,
      [ctx.params.id]
    );
    const addresses = await ctx.db.all('SELECT * FROM addresses WHERE user_id = ?', [ctx.params.id]);
    sendJson(ctx.res, 200, { customer, orders, addresses });
  });

  router.patch('/api/admin/customers/:id/status', requirePermission('customers.manage'), async (ctx) => {
    const isActive = validateBoolean(ctx.body.isActive, true);
    const user = await ctx.db.get('SELECT id, role_id FROM users WHERE id = ?', [ctx.params.id]);
    if (!user) throw notFound('User not found');
    if (user.role_id === 'role_super_admin') throw badRequest('Cannot deactivate a super admin from customer management');
    const now = new Date().toISOString();
    await ctx.db.run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [isActive ? 1 : 0, now, ctx.params.id]);
    if (!isActive) {
      await ctx.db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, ctx.params.id]);
    }
    await recordAudit(ctx.db, ctx, {
      action: isActive ? 'customer.activated' : 'customer.deactivated',
      targetType: 'user',
      targetId: ctx.params.id,
    });
    sendJson(ctx.res, 200, { updated: true, isActive });
  });

  // =========================================================
  // Restaurant Management & Halal Verification
  // =========================================================
  router.get('/api/admin/restaurants', requirePermission('restaurants.manage'), async (ctx) => {
    const { db, query } = ctx;
    const where = ['1=1'];
    const params = [];
    if (query.approvalStatus) {
      where.push('r.approval_status = ?');
      params.push(query.approvalStatus);
    }
    if (query.halalStatus) {
      where.push('r.halal_status = ?');
      params.push(query.halalStatus);
    }
    if (query.q) {
      const like = `%${String(query.q).trim().toLowerCase()}%`;
      where.push('(LOWER(r.name) LIKE ? OR LOWER(r.city) LIKE ? OR LOWER(u.full_name) LIKE ?)');
      params.push(like, like, like);
    }
    const restaurants = await db.all(
      `SELECT r.*, u.full_name AS owner_name, u.email AS owner_email, u.phone AS owner_phone,
              (SELECT COUNT(*) FROM orders o WHERE o.restaurant_id = r.id) AS orders_count,
              (SELECT COALESCE(SUM(total_amount), 0) FROM orders o WHERE o.restaurant_id = r.id AND o.status NOT IN ('cancelled', 'refunded')) AS revenue_total,
              (SELECT COUNT(*) FROM restaurant_documents rd WHERE rd.restaurant_id = r.id) AS docs_count
       FROM restaurants r
       JOIN users u ON u.id = r.owner_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY r.created_at DESC`,
      params
    );
    sendJson(ctx.res, 200, { restaurants });
  });

  router.get('/api/admin/restaurants/:id', requirePermission('restaurants.manage'), async (ctx) => {
    const restaurant = await ctx.db.get('SELECT * FROM restaurants WHERE id = ?', [ctx.params.id]);
    if (!restaurant) throw notFound('Restaurant not found');
    const documents = await ctx.db.all(
      `SELECT rd.*, uf.original_name, uf.mime_type, uf.size_bytes
       FROM restaurant_documents rd JOIN uploaded_files uf ON uf.id = rd.file_id
       WHERE rd.restaurant_id = ? ORDER BY rd.created_at DESC`,
      [ctx.params.id]
    );
    const verifications = await ctx.db.all(
      'SELECT * FROM restaurant_verifications WHERE restaurant_id = ? ORDER BY created_at DESC',
      [ctx.params.id]
    );
    const menuItems = await ctx.db.all('SELECT * FROM food_items WHERE restaurant_id = ? ORDER BY created_at DESC', [ctx.params.id]);
    sendJson(ctx.res, 200, { restaurant, documents, verifications, menuItems });
  });

  router.post('/api/admin/restaurants/:id/approval', requirePermission('restaurants.manage'), async (ctx) => {
    const { body, db, providers, params, user, res } = ctx;
    const restaurant = await db.get('SELECT * FROM restaurants WHERE id = ?', [params.id]);
    if (!restaurant) throw notFound('Restaurant not found');
    const decision = validateEnum(body.decision, ['approved', 'rejected', 'suspended'], 'decision');
    const reason = optionalString(body.reason, { max: 500 });
    const now = new Date().toISOString();

    await db.run(
      `UPDATE restaurants
       SET approval_status = ?, rejection_reason = ?, approved_by = ?, approved_at = ?,
           is_accepting_orders = CASE WHEN ? = 'approved' THEN is_accepting_orders ELSE 0 END,
           is_featured = COALESCE(?, is_featured),
           updated_at = ?
       WHERE id = ?`,
      [
        decision, reason, user.id, decision === 'approved' ? now : restaurant.approved_at,
        decision,
        body.isFeatured !== undefined ? (validateBoolean(body.isFeatured) ? 1 : 0) : null,
        now, params.id,
      ]
    );

    await recordAudit(db, ctx, {
      action: `restaurant.${decision}`,
      targetType: 'restaurant',
      targetId: params.id,
      metadata: { reason },
    });

    await notifyUser(db, providers, {
      userId: restaurant.owner_user_id,
      title: `Restaurant ${decision}: ${restaurant.name}`,
      body: reason || `Your restaurant onboarding status is now ${decision}.`,
      eventType: `restaurant_${decision}`,
      referenceType: 'restaurant',
      referenceId: restaurant.id,
    });

    sendJson(res, 200, { restaurant: await db.get('SELECT * FROM restaurants WHERE id = ?', [params.id]) });
  });

  // Explicit Admin Halal Verification endpoint (requires restaurants.verify_halal permission)
  router.post('/api/admin/restaurants/:id/halal-verify', requirePermission('restaurants.verify_halal'), async (ctx) => {
    const { body, db, providers, params, user, res } = ctx;
    const restaurant = await db.get('SELECT * FROM restaurants WHERE id = ?', [params.id]);
    if (!restaurant) throw notFound('Restaurant not found');

    const status = validateEnum(body.status, ['verified', 'rejected', 'expired', 'unverified'], 'status');
    const authority = optionalString(body.authority, { max: 160 });
    const certificateNumber = optionalString(body.certificateNumber, { max: 120 });
    const expiresAt = optionalString(body.expiresAt, { max: 40 });
    const reviewNotes = cleanString(body.reviewNotes || '', { max: 1000 });
    if (status === 'verified' && (!authority || !certificateNumber)) {
      throw badRequest('Certifying authority and certificateNumber are required to verify halal status.');
    }

    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.run(
        `UPDATE restaurants
         SET halal_status = ?, halal_authority = ?, halal_certificate_number = ?,
             halal_verified_by = ?, halal_verified_at = ?, halal_expires_at = ?, updated_at = ?
         WHERE id = ?`,
        [
          status,
          status === 'verified' ? authority : null,
          status === 'verified' ? certificateNumber : null,
          user.id,
          status === 'verified' ? now : null,
          status === 'verified' ? expiresAt : null,
          now,
          params.id,
        ]
      );
      await db.run(
        `INSERT INTO restaurant_verifications (id, restaurant_id, verification_type, status, certifying_body, certificate_number, certificate_expires_at, submitted_by, reviewed_by, review_notes, reviewed_at)
         VALUES (?, ?, 'halal', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomId(), params.id, status === 'unverified' ? 'rejected' : status, authority, certificateNumber, expiresAt, restaurant.owner_user_id, user.id, reviewNotes, now]
      );
      if (Array.isArray(body.verifyFoodItemIds) && status === 'verified') {
        for (const itemId of body.verifyFoodItemIds) {
          await db.run("UPDATE food_items SET halal_status = 'verified', updated_at = ? WHERE id = ? AND restaurant_id = ?", [now, itemId, params.id]);
        }
      }
      await recordAudit(db, ctx, {
        action: `restaurant.halal_${status}`,
        targetType: 'restaurant',
        targetId: params.id,
        metadata: { authority, certificateNumber, expiresAt, reviewNotes },
      });
    });

    await notifyUser(db, providers, {
      userId: restaurant.owner_user_id,
      title: `Halal verification update: ${restaurant.name}`,
      body: `Status updated to ${status}.${reviewNotes ? ' ' + reviewNotes : ''}`,
      eventType: 'halal_verification',
      referenceType: 'restaurant',
      referenceId: restaurant.id,
    });

    sendJson(res, 200, { restaurant: await db.get('SELECT * FROM restaurants WHERE id = ?', [params.id]) });
  });

  // Review individual restaurant document
  router.patch('/api/admin/restaurant-documents/:docId', requirePermission('restaurants.manage'), async (ctx) => {
    const status = validateEnum(ctx.body.reviewStatus, ['approved', 'rejected', 'pending'], 'reviewStatus');
    const notes = cleanString(ctx.body.reviewNotes || '', { max: 500 });
    const doc = await ctx.db.get('SELECT id FROM restaurant_documents WHERE id = ?', [ctx.params.docId]);
    if (!doc) throw notFound('Document not found');
    await ctx.db.run(
      'UPDATE restaurant_documents SET review_status = ?, review_notes = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?',
      [status, notes, ctx.user.id, new Date().toISOString(), ctx.params.docId]
    );
    await recordAudit(ctx.db, ctx, {
      action: 'restaurant_document.reviewed',
      targetType: 'restaurant_document',
      targetId: ctx.params.docId,
      metadata: { status, notes },
    });
    sendJson(ctx.res, 200, { document: await ctx.db.get('SELECT * FROM restaurant_documents WHERE id = ?', [ctx.params.docId]) });
  });

  // =========================================================
  // Delivery Management
  // =========================================================
  router.get('/api/admin/delivery-partners', requirePermission('delivery.manage'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.approvalStatus) {
      where.push('dp.approval_status = ?');
      params.push(ctx.query.approvalStatus);
    }
    const partners = await ctx.db.all(
      `SELECT dp.*, u.full_name, u.email, u.phone, u.is_active
       FROM delivery_partners dp JOIN users u ON u.id = dp.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY dp.created_at DESC`,
      params
    );
    const activeDeliveries = await ctx.db.all(
      `SELECT o.id, o.order_number, o.status, o.delivery_partner_id, o.estimated_arrival_at,
              r.name AS restaurant_name, u.full_name AS partner_name,
              dp.current_latitude, dp.current_longitude, dp.last_location_at
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       LEFT JOIN delivery_partners dp ON dp.id = o.delivery_partner_id
       LEFT JOIN users u ON u.id = dp.user_id
       WHERE o.status IN ('ready_for_pickup', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery')
       ORDER BY o.updated_at DESC`
    );
    sendJson(ctx.res, 200, { partners, activeDeliveries });
  });

  router.post('/api/admin/delivery-partners/:id/approval', requirePermission('delivery.manage'), async (ctx) => {
    const { body, db, providers, params, user, res } = ctx;
    const partner = await db.get('SELECT * FROM delivery_partners WHERE id = ?', [params.id]);
    if (!partner) throw notFound('Delivery partner not found');
    const decision = validateEnum(body.decision, ['approved', 'rejected', 'suspended'], 'decision');
    const reason = optionalString(body.reason, { max: 500 });
    const now = new Date().toISOString();

    await db.run(
      `UPDATE delivery_partners
       SET approval_status = ?, rejection_reason = ?, approved_by = ?, approved_at = ?,
           is_online = CASE WHEN ? = 'approved' THEN is_online ELSE 0 END, updated_at = ?
       WHERE id = ?`,
      [decision, reason, user.id, decision === 'approved' ? now : partner.approved_at, decision, now, params.id]
    );
    await recordAudit(db, ctx, {
      action: `delivery_partner.${decision}`,
      targetType: 'delivery_partner',
      targetId: params.id,
      metadata: { reason },
    });
    await notifyUser(db, providers, {
      userId: partner.user_id,
      title: `Delivery Partner Status: ${decision}`,
      body: reason || `Your delivery partner account has been ${decision}.`,
      eventType: `delivery_${decision}`,
      referenceType: 'delivery_partner',
      referenceId: params.id,
    });
    sendJson(res, 200, { partner: await db.get('SELECT * FROM delivery_partners WHERE id = ?', [params.id]) });
  });

  router.post('/api/admin/orders/:orderId/assign-delivery', requirePermission('delivery.manage'), async (ctx) => {
    const { body, db, config, providers, params, user, res } = ctx;
    const partnerId = cleanString(body.deliveryPartnerId, { min: 1, max: 100, field: 'deliveryPartnerId' });
    const order = await db.get('SELECT * FROM orders WHERE id = ?', [params.orderId]);
    if (!order) throw notFound('Order not found');
    const partner = await db.get('SELECT * FROM delivery_partners WHERE id = ?', [partnerId]);
    if (!partner || partner.approval_status !== 'approved') {
      throw badRequest('Selected delivery partner is not approved');
    }

    const now = new Date().toISOString();
    const assignmentId = randomId();
    await db.transaction(async () => {
      await db.run("UPDATE delivery_assignments SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status IN ('offered', 'accepted')", [now, order.id]);
      await db.run(
        "INSERT INTO delivery_assignments (id, order_id, delivery_partner_id, status, assigned_by) VALUES (?, ?, ?, 'accepted', ?)",
        [assignmentId, order.id, partnerId, user.id]
      );
      await db.run(
        "UPDATE orders SET delivery_partner_id = ?, status = CASE WHEN status = 'ready_for_pickup' THEN 'assigned_to_delivery_partner' ELSE status END, updated_at = ? WHERE id = ?",
        [partnerId, now, order.id]
      );
      await db.run(
        `INSERT INTO order_status_history (id, order_id, from_status, to_status, changed_by_user_id, changed_by_role, note)
         VALUES (?, ?, ?, ?, ?, ?, 'Manually assigned by admin')`,
        [randomId(), order.id, order.status, order.status === 'ready_for_pickup' ? 'assigned_to_delivery_partner' : order.status, user.id, user.role]
      );
      await issueDeliveryOtp(db, config, order.id, order.customer_user_id, assignmentId);
      await recordAudit(db, ctx, {
        action: 'delivery.manual_assign',
        targetType: 'order',
        targetId: order.id,
        metadata: { partnerId },
      });
    });

    await notifyUser(db, providers, {
      userId: partner.user_id,
      title: `New delivery assigned: ${order.order_number}`,
      body: 'Open your delivery console to confirm pickup.',
      eventType: 'delivery_assigned',
      referenceType: 'order',
      referenceId: order.id,
    });
    sendJson(res, 200, { assignmentId, order: await db.get('SELECT * FROM orders WHERE id = ?', [order.id]) });
  });

  // =========================================================
  // Order & Refund Management
  // =========================================================
  router.get('/api/admin/orders', requirePermission('orders.manage'), async (ctx) => {
    const { db, query } = ctx;
    const { page, limit, offset } = parsePagination(query);
    const where = ['1=1'];
    const params = [];
    if (query.status) {
      where.push('o.status = ?');
      params.push(query.status);
    }
    if (query.paymentStatus) {
      where.push('o.payment_status = ?');
      params.push(query.paymentStatus);
    }
    if (query.q) {
      const like = `%${String(query.q).trim().toLowerCase()}%`;
      where.push('(LOWER(o.order_number) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(r.name) LIKE ?)');
      params.push(like, like, like);
    }
    const total = (await db.get(
      `SELECT COUNT(*) AS cnt FROM orders o JOIN users u ON u.id = o.customer_user_id JOIN restaurants r ON r.id = o.restaurant_id WHERE ${where.join(' AND ')}`,
      params
    )).cnt;
    const orders = (await db.all(
      `SELECT o.*, u.full_name AS customer_name, u.phone AS customer_phone, r.name AS restaurant_name
       FROM orders o
       JOIN users u ON u.id = o.customer_user_id
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE ${where.join(' AND ')}
       ORDER BY o.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )).map((o) => ({ ...o, addressSnapshot: parseJsonSafe(o.address_snapshot_json, {}) }));
    sendJson(ctx.res, 200, { orders, pagination: { page, limit, total } });
  });

  router.patch('/api/admin/orders/:id/status', requirePermission('orders.manage'), async (ctx) => {
    const toStatus = validateEnum(
      ctx.body.status,
      ['confirmed', 'preparing', 'ready_for_pickup', 'assigned_to_delivery_partner', 'picked_up', 'out_for_delivery', 'delivered', 'cancelled', 'refunded'],
      'status'
    );
    const updated = await transitionOrderStatus(ctx.db, ctx.config, ctx.providers, ctx, {
      orderId: ctx.params.id,
      toStatus,
      note: cleanString(ctx.body.note || 'Updated by admin', { max: 300 }),
      skipOtpCheck: true,
    });
    sendJson(ctx.res, 200, { order: updated });
  });

  router.post('/api/admin/orders/:id/refund', requirePermission('payments.refund'), async (ctx) => {
    const amount = ctx.body.amount !== undefined && ctx.body.amount !== null
      ? validateNumber(ctx.body.amount, { min: 0.01, max: 1000000, field: 'amount' })
      : null;
    const reason = cleanString(ctx.body.reason || 'Admin refund', { min: 3, max: 500, field: 'reason' });
    const refund = await processOrderRefund(ctx.db, ctx.providers, ctx, {
      orderId: ctx.params.id,
      amount,
      reason,
    });
    sendJson(ctx.res, 201, { refund });
  });

  // =========================================================
  // Food & Category Catalog Management
  // =========================================================
  router.get('/api/admin/categories', requirePermission('catalog.manage'), async (ctx) => {
    const categories = await ctx.db.all(
      `SELECT fc.*, r.name AS restaurant_name
       FROM food_categories fc
       LEFT JOIN restaurants r ON r.id = fc.restaurant_id
       ORDER BY (fc.restaurant_id IS NOT NULL), fc.sort_order ASC, fc.name ASC`
    );
    sendJson(ctx.res, 200, { categories });
  });

  router.post('/api/admin/categories', requirePermission('catalog.manage'), async (ctx) => {
    const { body, db, res } = ctx;
    const name = cleanString(body.name, { min: 2, max: 80, field: 'name' });
    const slug = slugify(body.slug || name);
    const restaurantId = optionalString(body.restaurantId, { max: 100 });
    const id = randomId();
    await db.run(
      `INSERT INTO food_categories (id, restaurant_id, name, slug, description, image_url, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, restaurantId, name, slug,
        cleanString(body.description || '', { max: 300 }),
        validateUrlOrRelative(body.imageUrl, 'imageUrl'),
        validateNumber(body.sortOrder ?? 0, { min: 0, max: 9999, integer: true }),
        validateBoolean(body.isActive, true) ? 1 : 0,
      ]
    );
    await recordAudit(db, ctx, { action: 'category.created', targetType: 'food_category', targetId: id, metadata: { name } });
    sendJson(res, 201, { category: await db.get('SELECT * FROM food_categories WHERE id = ?', [id]) });
  });

  router.patch('/api/admin/categories/:id', requirePermission('catalog.manage'), async (ctx) => {
    const cat = await ctx.db.get('SELECT * FROM food_categories WHERE id = ?', [ctx.params.id]);
    if (!cat) throw notFound('Category not found');
    await ctx.db.run(
      `UPDATE food_categories SET name = ?, description = ?, image_url = ?, sort_order = ?, is_active = ?, updated_at = ? WHERE id = ?`,
      [
        ctx.body.name !== undefined ? cleanString(ctx.body.name, { min: 2, max: 80 }) : cat.name,
        ctx.body.description !== undefined ? cleanString(ctx.body.description, { max: 300 }) : cat.description,
        ctx.body.imageUrl !== undefined ? validateUrlOrRelative(ctx.body.imageUrl) : cat.image_url,
        ctx.body.sortOrder !== undefined ? validateNumber(ctx.body.sortOrder, { min: 0, max: 9999, integer: true }) : cat.sort_order,
        ctx.body.isActive !== undefined ? (validateBoolean(ctx.body.isActive) ? 1 : 0) : cat.is_active,
        new Date().toISOString(),
        ctx.params.id,
      ]
    );
    sendJson(ctx.res, 200, { category: await ctx.db.get('SELECT * FROM food_categories WHERE id = ?', [ctx.params.id]) });
  });

  router.get('/api/admin/food-items', requirePermission('catalog.manage'), async (ctx) => {
    const items = await ctx.db.all(
      `SELECT fi.*, r.name AS restaurant_name, r.halal_status AS restaurant_halal_status, fc.name AS category_name
       FROM food_items fi
       JOIN restaurants r ON r.id = fi.restaurant_id
       JOIN food_categories fc ON fc.id = fi.category_id
       ORDER BY fi.created_at DESC LIMIT 200`
    );
    sendJson(ctx.res, 200, { items });
  });

  router.patch('/api/admin/food-items/:id', requirePermission('catalog.manage'), async (ctx) => {
    const item = await ctx.db.get('SELECT * FROM food_items WHERE id = ?', [ctx.params.id]);
    if (!item) throw notFound('Food item not found');
    const nextIsAvailable = ctx.body.isAvailable !== undefined ? (validateBoolean(ctx.body.isAvailable) ? 1 : 0) : item.is_available;
    const nextHalalStatus = ctx.body.halalStatus !== undefined ? validateEnum(ctx.body.halalStatus, ['unverified', 'pending_review', 'verified', 'not_applicable', 'rejected'], 'halalStatus') : item.halal_status;
    const nextHalalNotes = ctx.body.halalNotes !== undefined ? optionalString(ctx.body.halalNotes, { max: 300 }) : item.halal_notes;
    const nextIsPopular = ctx.body.isPopular !== undefined ? (validateBoolean(ctx.body.isPopular) ? 1 : 0) : item.is_popular;
    await ctx.db.run(
      'UPDATE food_items SET is_available = ?, halal_status = ?, halal_notes = ?, is_popular = ?, updated_at = ? WHERE id = ?',
      [nextIsAvailable, nextHalalStatus, nextHalalNotes, nextIsPopular, new Date().toISOString(), ctx.params.id]
    );
    // BUG-009: Log only allow-listed validated fields instead of raw ctx.body.
    await recordAudit(ctx.db, ctx, {
      action: 'food_item.moderated',
      targetType: 'food_item',
      targetId: ctx.params.id,
      metadata: {
        isAvailable: Boolean(nextIsAvailable),
        halalStatus: nextHalalStatus,
        halalNotes: nextHalalNotes,
        isPopular: Boolean(nextIsPopular),
      },
    });
    sendJson(ctx.res, 200, { item: await ctx.db.get('SELECT * FROM food_items WHERE id = ?', [ctx.params.id]) });
  });

  // =========================================================
  // Financial Management & Reports
  // =========================================================
  router.get('/api/admin/finance/overview', requirePermission('finance.manage'), async (ctx) => {
    const { db } = ctx;
    const summary = {
      gmv: roundMoney((await db.get("SELECT COALESCE(SUM(total_amount), 0) AS s FROM orders WHERE status NOT IN ('cancelled', 'refunded')")).s),
      platformCommissions: roundMoney((await db.get("SELECT COALESCE(SUM(commission_amount), 0) AS s FROM restaurant_earnings WHERE payout_status != 'reversed'")).s),
      restaurantPayables: roundMoney((await db.get("SELECT COALESCE(SUM(net_amount), 0) AS s FROM restaurant_earnings WHERE payout_status = 'pending'")).s),
      deliveryPayables: roundMoney((await db.get("SELECT COALESCE(SUM(total_payout), 0) AS s FROM delivery_earnings WHERE payout_status = 'pending'")).s),
      totalRefunds: roundMoney((await db.get("SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE status IN ('processed', 'pending')")).s),
    };
    const transactions = await db.all(
      `SELECT p.*, o.order_number, u.full_name AS customer_name
       FROM payments p JOIN orders o ON o.id = p.order_id JOIN users u ON u.id = p.customer_user_id
       ORDER BY p.created_at DESC LIMIT 100`
    );
    const restaurantEarnings = await db.all(
      `SELECT re.*, r.name AS restaurant_name, o.order_number
       FROM restaurant_earnings re JOIN restaurants r ON r.id = re.restaurant_id JOIN orders o ON o.id = re.order_id
       ORDER BY re.created_at DESC LIMIT 100`
    );
    const deliveryEarnings = await db.all(
      `SELECT de.*, u.full_name AS partner_name, o.order_number
       FROM delivery_earnings de
       JOIN delivery_partners dp ON dp.id = de.delivery_partner_id
       JOIN users u ON u.id = dp.user_id
       JOIN orders o ON o.id = de.order_id
       ORDER BY de.created_at DESC LIMIT 100`
    );
    const commissions = await db.all(
      `SELECT pc.*, r.name AS restaurant_name
       FROM platform_commissions pc LEFT JOIN restaurants r ON r.id = pc.restaurant_id
       ORDER BY pc.created_at DESC`
    );
    const refunds = await db.all(
      `SELECT rf.*, o.order_number FROM refunds rf JOIN orders o ON o.id = rf.order_id ORDER BY rf.created_at DESC LIMIT 50`
    );
    sendJson(ctx.res, 200, { summary, transactions, restaurantEarnings, deliveryEarnings, commissions, refunds });
  });

  router.post('/api/admin/finance/commissions', requirePermission('finance.manage'), async (ctx) => {
    const scope = validateEnum(ctx.body.scope, ['global', 'restaurant'], 'scope');
    const restaurantId = scope === 'restaurant' ? cleanString(ctx.body.restaurantId, { min: 1, max: 100, field: 'restaurantId' }) : null;
    const commissionPercent = validateNumber(ctx.body.commissionPercent, { min: 0, max: 60, field: 'commissionPercent' });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO platform_commissions (id, scope, restaurant_id, commission_percent, created_by) VALUES (?, ?, ?, ?, ?)',
      [id, scope, restaurantId, commissionPercent, ctx.user.id]
    );
    if (scope === 'global') {
      await ctx.db.run(
        "UPDATE platform_settings SET value_json = ?, updated_by = ?, updated_at = ? WHERE key = 'default_commission_percent'",
        [JSON.stringify(commissionPercent), ctx.user.id, new Date().toISOString()]
      );
    }
    await recordAudit(ctx.db, ctx, { action: 'commission.updated', targetType: 'platform_commission', targetId: id, metadata: { scope, restaurantId, commissionPercent } });
    sendJson(ctx.res, 201, { commission: await ctx.db.get('SELECT * FROM platform_commissions WHERE id = ?', [id]) });
  });

  router.post('/api/admin/finance/settlements/:type/:id/settle', requirePermission('finance.manage'), async (ctx) => {
    const type = validateEnum(ctx.params.type, ['restaurant', 'delivery'], 'type');
    const table = type === 'restaurant' ? 'restaurant_earnings' : 'delivery_earnings';
    const row = await ctx.db.get(`SELECT * FROM ${table} WHERE id = ?`, [ctx.params.id]);
    if (!row) throw notFound('Earnings record not found');
    if (row.payout_status === 'settled') throw badRequest('Already settled');
    if (row.payout_status === 'reversed') throw badRequest('Cannot settle a reversed payout');

    const payoutRef = cleanString(ctx.body.payoutReference || `MANUAL-${Date.now()}`, { min: 2, max: 120, field: 'payoutReference' });
    const now = new Date().toISOString();
    await ctx.db.run(
      `UPDATE ${table} SET payout_status = 'settled', payout_reference = ?, settled_at = ? WHERE id = ?`,
      [payoutRef, now, ctx.params.id]
    );
    await recordAudit(ctx.db, ctx, {
      action: 'finance.settlement_settled',
      targetType: table,
      targetId: ctx.params.id,
      metadata: { payoutRef, orderId: row.order_id },
    });
    sendJson(ctx.res, 200, { settled: true, record: await ctx.db.get(`SELECT * FROM ${table} WHERE id = ?`, [ctx.params.id]) });
  });

  router.get('/api/admin/finance/export.csv', requirePermission('finance.manage'), async (ctx) => {
    const rows = await ctx.db.all(
      `SELECT o.order_number, o.created_at, o.status, o.payment_method, o.payment_status,
              o.subtotal_amount, o.discount_amount, o.tax_amount, o.delivery_fee, o.total_amount, o.commission_amount,
              r.name AS restaurant_name
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       ORDER BY o.created_at DESC`
    );
    const header = ['Order Number', 'Created At', 'Status', 'Payment Method', 'Payment Status', 'Subtotal', 'Discount', 'Tax', 'Delivery Fee', 'Total', 'Commission', 'Restaurant'];
    const lines = [
      header.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => [
        r.order_number, r.created_at, r.status, r.payment_method, r.payment_status,
        r.subtotal_amount, r.discount_amount, r.tax_amount, r.delivery_fee, r.total_amount, r.commission_amount, r.restaurant_name,
      ].map(sanitizeCsvCell).join(',')),
    ];
    sendText(ctx.res, 200, lines.join('\n'), 'text/csv; charset=utf-8', {
      'Content-Disposition': 'attachment; filename="zabeat-financial-report.csv"',
    });
  });

  // =========================================================
  // Coupons, Banners & Push Broadcasts
  // =========================================================
  router.get('/api/admin/coupons', requirePermission('marketing.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { coupons: await ctx.db.all('SELECT * FROM coupons ORDER BY created_at DESC') });
  });

  router.post('/api/admin/coupons', requirePermission('marketing.manage'), async (ctx) => {
    const { body, db, res } = ctx;
    const code = cleanString(body.code, { min: 2, max: 40, field: 'code' }).toUpperCase().replace(/\s+/g, '');
    if (await db.get('SELECT id FROM coupons WHERE code = ?', [code])) throw conflict('Coupon code already exists');
    const discountType = validateEnum(body.discountType, ['percent', 'fixed'], 'discountType');
    const id = randomId();
    const fundingSource = validateEnum(body.fundingSource || 'platform', ['platform', 'restaurant', 'shared'], 'fundingSource');
    const firstOrderOnly = validateBoolean(body.firstOrderOnly, false) ? 1 : 0;
    const budgetLimit = body.budgetLimit !== undefined && body.budgetLimit !== null
      ? validateNumber(body.budgetLimit, { min: 1, max: 10000000 })
      : null;
    await db.run(
      `INSERT INTO coupons (id, code, title, description, discount_type, discount_value, min_order_amount, max_discount_amount, usage_limit_total, usage_limit_per_user, restaurant_id, starts_at, ends_at, is_active, funding_source, first_order_only, budget_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, code,
        cleanString(body.title, { min: 2, max: 120, field: 'title' }),
        cleanString(body.description || '', { max: 400 }),
        discountType,
        validateNumber(body.discountValue, { min: 1, max: discountType === 'percent' ? 95 : 50000 }),
        validateNumber(body.minOrderAmount ?? 0, { min: 0, max: 50000 }),
        body.maxDiscountAmount !== undefined && body.maxDiscountAmount !== null ? validateNumber(body.maxDiscountAmount, { min: 0, max: 50000 }) : null,
        body.usageLimitTotal !== undefined && body.usageLimitTotal !== null ? validateNumber(body.usageLimitTotal, { min: 1, max: 1000000, integer: true }) : null,
        validateNumber(body.usageLimitPerUser ?? 1, { min: 1, max: 100, integer: true }),
        optionalString(body.restaurantId, { max: 100 }),
        optionalString(body.startsAt, { max: 40 }),
        optionalString(body.endsAt, { max: 40 }),
        validateBoolean(body.isActive, true) ? 1 : 0,
        fundingSource,
        firstOrderOnly,
        budgetLimit,
      ]
    );
    await recordAudit(db, ctx, { action: 'coupon.created', targetType: 'coupon', targetId: id, metadata: { code } });
    sendJson(res, 201, { coupon: await db.get('SELECT * FROM coupons WHERE id = ?', [id]) });
  });

  router.patch('/api/admin/coupons/:id', requirePermission('marketing.manage'), async (ctx) => {
    const c = await ctx.db.get('SELECT id FROM coupons WHERE id = ?', [ctx.params.id]);
    if (!c) throw notFound('Coupon not found');
    const isActive = validateBoolean(ctx.body.isActive, true);
    await ctx.db.run('UPDATE coupons SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, ctx.params.id]);
    sendJson(ctx.res, 200, { coupon: await ctx.db.get('SELECT * FROM coupons WHERE id = ?', [ctx.params.id]) });
  });

  router.get('/api/admin/banners', requirePermission('marketing.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { banners: await ctx.db.all('SELECT * FROM promotional_banners ORDER BY sort_order ASC, created_at DESC') });
  });

  router.post('/api/admin/banners', requirePermission('marketing.manage'), async (ctx) => {
    const { body, db, res } = ctx;
    const id = randomId();
    await db.run(
      `INSERT INTO promotional_banners (id, title, subtitle, image_url, cta_type, cta_value, sort_order, starts_at, ends_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        cleanString(body.title, { min: 2, max: 120, field: 'title' }),
        cleanString(body.subtitle || '', { max: 250 }),
        validateUrlOrRelative(body.imageUrl, 'imageUrl'),
        validateEnum(body.ctaType || 'none', ['restaurant', 'category', 'coupon', 'url', 'none'], 'ctaType'),
        optionalString(body.ctaValue, { max: 250 }),
        validateNumber(body.sortOrder ?? 0, { min: 0, max: 9999, integer: true }),
        optionalString(body.startsAt, { max: 40 }),
        optionalString(body.endsAt, { max: 40 }),
        validateBoolean(body.isActive, true) ? 1 : 0,
      ]
    );
    sendJson(res, 201, { banner: await db.get('SELECT * FROM promotional_banners WHERE id = ?', [id]) });
  });

  router.post('/api/admin/notifications/broadcast', requirePermission('marketing.manage'), async (ctx) => {
    const { body, db, providers, res } = ctx;
    const title = cleanString(body.title, { min: 2, max: 120, field: 'title' });
    const message = cleanString(body.body, { min: 2, max: 500, field: 'body' });
    const targetRole = validateEnum(body.targetRole || 'customer', ['customer', 'restaurant_owner', 'delivery_partner', 'all'], 'targetRole');

    const users = targetRole === 'all'
      ? await db.all('SELECT id FROM users WHERE is_active = 1')
      : await db.all('SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = ? AND u.is_active = 1', [targetRole]);

    let sent = 0;
    for (const u of users) {
      await notifyUser(db, providers, {
        userId: u.id,
        title,
        body: message,
        eventType: 'promotional_offer',
      });
      sent += 1;
    }
    await recordAudit(db, ctx, { action: 'notification.broadcast', targetType: 'notification', metadata: { targetRole, recipients: sent, title } });
    sendJson(res, 200, { sent });
  });

  // =========================================================
  // Reviews, Support Tickets, RBAC Roles, Audit Logs, Settings
  // =========================================================
  router.get('/api/admin/reviews', requirePermission('support.manage'), async (ctx) => {
    const reviews = await ctx.db.all(
      `SELECT rv.*, u.full_name AS customer_name, r.name AS restaurant_name, o.order_number
       FROM reviews rv
       JOIN users u ON u.id = rv.customer_user_id
       JOIN restaurants r ON r.id = rv.restaurant_id
       JOIN orders o ON o.id = rv.order_id
       ORDER BY rv.created_at DESC LIMIT 100`
    );
    sendJson(ctx.res, 200, { reviews });
  });

  router.patch('/api/admin/reviews/:id', requirePermission('support.manage'), async (ctx) => {
    const isVisible = validateBoolean(ctx.body.isVisible, true);
    const rv = await ctx.db.get('SELECT id, restaurant_id FROM reviews WHERE id = ?', [ctx.params.id]);
    if (!rv) throw notFound('Review not found');
    await ctx.db.run('UPDATE reviews SET is_visible = ? WHERE id = ?', [isVisible ? 1 : 0, ctx.params.id]);
    const agg = await ctx.db.get('SELECT AVG(restaurant_rating) AS avg_r, COUNT(*) AS cnt FROM reviews WHERE restaurant_id = ? AND is_visible = 1', [rv.restaurant_id]);
    await ctx.db.run('UPDATE restaurants SET rating_avg = ?, rating_count = ? WHERE id = ?', [roundMoney(agg.avg_r || 0), agg.cnt, rv.restaurant_id]);
    sendJson(ctx.res, 200, { updated: true, isVisible });
  });

  router.get('/api/admin/support/tickets', requirePermission('support.manage'), async (ctx) => {
    const tickets = await ctx.db.all(
      `SELECT st.*, u.full_name AS user_name, u.email AS user_email
       FROM support_tickets st JOIN users u ON u.id = st.user_id
       ORDER BY st.created_at DESC LIMIT 100`
    );
    sendJson(ctx.res, 200, { tickets });
  });

  router.patch('/api/admin/support/tickets/:id', requirePermission('support.manage'), async (ctx) => {
    const ticket = await ctx.db.get('SELECT * FROM support_tickets WHERE id = ?', [ctx.params.id]);
    if (!ticket) throw notFound('Support ticket not found');
    await ctx.db.run(
      'UPDATE support_tickets SET status = ?, priority = ?, admin_response = ?, assigned_to = ?, updated_at = ? WHERE id = ?',
      [
        ctx.body.status !== undefined ? validateEnum(ctx.body.status, ['open', 'in_progress', 'resolved', 'closed'], 'status') : ticket.status,
        ctx.body.priority !== undefined ? validateEnum(ctx.body.priority, ['low', 'normal', 'high', 'urgent'], 'priority') : ticket.priority,
        ctx.body.adminResponse !== undefined ? optionalString(ctx.body.adminResponse, { max: 2000 }) : ticket.admin_response,
        ctx.user.id,
        new Date().toISOString(),
        ctx.params.id,
      ]
    );
    sendJson(ctx.res, 200, { ticket: await ctx.db.get('SELECT * FROM support_tickets WHERE id = ?', [ctx.params.id]) });
  });

  router.get('/api/admin/roles', requirePermission('roles.manage'), async (ctx) => {
    const rawRoles = await ctx.db.all('SELECT * FROM roles ORDER BY is_system DESC, name ASC');
    const roles = [];
    for (const r of rawRoles) {
      const perms = (await ctx.db.all(
        'SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?',
        [r.id]
      )).map((p) => p.code);
      roles.push({ ...r, permissions: perms });
    }
    const permissions = await ctx.db.all('SELECT * FROM permissions ORDER BY module ASC, code ASC');
    sendJson(ctx.res, 200, { roles, permissions });
  });

  router.put('/api/admin/roles/:roleId/permissions', requirePermission('roles.manage'), async (ctx) => {
    const role = await ctx.db.get('SELECT * FROM roles WHERE id = ?', [ctx.params.roleId]);
    if (!role) throw notFound('Role not found');
    if (role.name === 'super_admin') throw badRequest('Super Admin always retains all permissions');
    const codes = Array.isArray(ctx.body.permissionCodes) ? ctx.body.permissionCodes : [];

    await ctx.db.transaction(async () => {
      await ctx.db.run('DELETE FROM role_permissions WHERE role_id = ?', [role.id]);
      for (const code of codes) {
        const perm = await ctx.db.get('SELECT id FROM permissions WHERE code = ?', [String(code)]);
        if (perm) {
          await ctx.db.run(
            'INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT (role_id, permission_id) DO NOTHING',
            [role.id, perm.id]
          );
        }
      }
      await recordAudit(ctx.db, ctx, { action: 'role.permissions_updated', targetType: 'role', targetId: role.id, metadata: { codes } });
    });
    sendJson(ctx.res, 200, { updated: true });
  });

  router.get('/api/admin/audit-logs', requirePermission('audit.view'), async (ctx) => {
    const { page, limit, offset } = parsePagination(ctx.query, { maxLimit: 200, defaultLimit: 50 });
    const where = ['1=1'];
    const params = [];
    if (ctx.query.actorUserId) { where.push('al.actor_user_id = ?'); params.push(String(ctx.query.actorUserId)); }
    if (ctx.query.actorRole) { where.push('al.actor_role = ?'); params.push(String(ctx.query.actorRole)); }
    if (ctx.query.action) { where.push('al.action = ?'); params.push(String(ctx.query.action)); }
    if (ctx.query.targetType) { where.push('al.target_type = ?'); params.push(String(ctx.query.targetType)); }
    if (ctx.query.targetId) { where.push('al.target_id = ?'); params.push(String(ctx.query.targetId)); }
    if (ctx.query.from) { where.push('al.created_at >= ?'); params.push(String(ctx.query.from)); }
    if (ctx.query.to) { where.push('al.created_at <= ?'); params.push(String(ctx.query.to)); }
    if (ctx.query.q) {
      const like = `%${String(ctx.query.q).trim().toLowerCase()}%`;
      where.push('(LOWER(al.action) LIKE ? OR LOWER(al.target_type) LIKE ? OR LOWER(al.metadata_json) LIKE ?)');
      params.push(like, like, like);
    }
    const whereSql = where.join(' AND ');
    const total = (await ctx.db.get(`SELECT COUNT(*) AS cnt FROM admin_audit_logs al WHERE ${whereSql}`, params)).cnt;
    const logs = (await ctx.db.all(
      `SELECT al.*, u.full_name AS actor_name, u.email AS actor_email
       FROM admin_audit_logs al LEFT JOIN users u ON u.id = al.actor_user_id
       WHERE ${whereSql}
       ORDER BY al.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )).map((l) => ({ ...l, metadata: parseJsonSafe(l.metadata_json, {}) }));
    sendJson(ctx.res, 200, { logs, pagination: { page, limit, total } });
  });

  router.get('/api/admin/settings', requirePermission('settings.manage'), async (ctx) => {
    const settings = (await ctx.db.all('SELECT * FROM platform_settings ORDER BY key ASC')).map((s) => ({
      key: s.key,
      value: parseJsonSafe(s.value_json, s.value_json),
      description: s.description,
      updatedAt: s.updated_at,
    }));
    sendJson(ctx.res, 200, { settings });
  });

  router.put('/api/admin/settings', requirePermission('settings.manage'), async (ctx) => {
    const updates = ctx.body.settings;
    if (!updates || typeof updates !== 'object') throw badRequest('Provide a settings object');
    const now = new Date().toISOString();
    await ctx.db.transaction(async () => {
      for (const [key, value] of Object.entries(updates)) {
        const cleanKey = cleanString(key, { min: 1, max: 80, field: 'key' }).replace(/[^a-z0-9_]/gi, '_');
        await ctx.db.run(
          `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          [cleanKey, JSON.stringify(value), ctx.user.id, now]
        );
      }
      await recordAudit(ctx.db, ctx, { action: 'settings.updated', targetType: 'platform_settings', metadata: { keys: Object.keys(updates) } });
    });
    sendJson(ctx.res, 200, { updated: true });
  });
}
