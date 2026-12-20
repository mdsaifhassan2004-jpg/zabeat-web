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
import { sendJson, getClientIp } from '../../utils/http.js';
import { requireAuth, requireRoles, requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { evaluateServiceability } from '../../services/pricingService.js';

function maskContactInfo(text) {
  return String(text || '')
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[phone hidden]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email hidden]');
}

function mapTrackingStage(status) {
  switch (status) {
    case 'pending': return { stage: 'placed', step: 1, label: 'Order Placed' };
    case 'confirmed': return { stage: 'confirmed', step: 2, label: 'Restaurant Confirmed' };
    case 'preparing': return { stage: 'preparing', step: 3, label: 'Preparing Food' };
    case 'ready_for_pickup': return { stage: 'ready', step: 4, label: 'Ready for Pickup' };
    case 'assigned_to_delivery_partner': return { stage: 'assigned', step: 5, label: 'Partner Assigned' };
    case 'picked_up':
    case 'out_for_delivery': return { stage: 'on_the_way', step: 6, label: 'Out for Delivery' };
    case 'delivered': return { stage: 'delivered', step: 7, label: 'Delivered' };
    case 'cancelled': return { stage: 'cancelled', step: 0, label: 'Cancelled' };
    case 'refunded': return { stage: 'refunded', step: 0, label: 'Refunded' };
    default: return { stage: status, step: 0, label: status };
  }
}

async function assertRestOwnerOrAdmin(db, restaurantId, user, { allowStaff = false } = {}) {
  const rest = await db.get('SELECT * FROM restaurants WHERE id = ?', [restaurantId]);
  if (!rest) throw notFound('Restaurant not found');
  if (user.role === 'super_admin' || user.role === 'admin' || rest.owner_user_id === user.id) return rest;
  if (allowStaff) {
    const s = await db.get(
      'SELECT id FROM restaurant_staff_members WHERE restaurant_id = ? AND user_id = ? AND is_active = 1',
      [restaurantId, user.id]
    );
    if (s) return rest;
  }
  throw forbidden('Not authorized for this restaurant');
}

export function registerCommerceRoutes(router) {
  // =========================================================
  // Part 34: Discovery, Synonyms, Suggestions, Trending & Search History
  // =========================================================
  router.get('/api/discovery/suggestions', async (ctx) => {
    const rawQ = String(ctx.query.q || '').trim().toLowerCase();
    if (rawQ.length < 2) {
      sendJson(ctx.res, 200, { query: rawQ, expandedTerms: [], restaurants: [], foodItems: [] });
      return;
    }

    const synRows = await ctx.db.all('SELECT term, synonyms_json FROM search_synonyms WHERE is_active = 1');
    const expanded = new Set([rawQ]);
    for (const s of synRows) {
      const syns = parseJsonSafe(s.synonyms_json, []).map((x) => String(x).toLowerCase());
      const term = String(s.term).toLowerCase();
      if (term === rawQ || syns.includes(rawQ)) {
        expanded.add(term);
        syns.forEach((x) => expanded.add(x));
      }
    }
    const terms = [...expanded].slice(0, 6);
    const restMap = new Map();
    const itemMap = new Map();
    for (const t of terms) {
      const like = `%${t}%`;
      const rests = await ctx.db.all(
        `SELECT id, name, slug, city, rating_avg, halal_status, logo_url
         FROM restaurants
         WHERE is_active = 1 AND approval_status = 'approved'
           AND (LOWER(name) LIKE ? OR LOWER(cuisine_types_json) LIKE ?)
         LIMIT 6`,
        [like, like]
      );
      rests.forEach((r) => restMap.set(r.id, r));
      const items = await ctx.db.all(
        `SELECT fi.id, fi.name, fi.price, fi.restaurant_id, r.name AS restaurant_name, fi.image_url
         FROM food_items fi JOIN restaurants r ON r.id = fi.restaurant_id
         WHERE r.is_active = 1 AND r.approval_status = 'approved' AND fi.is_available = 1
           AND LOWER(fi.name) LIKE ?
         LIMIT 8`,
        [like]
      );
      items.forEach((i) => itemMap.set(i.id, i));
    }

    sendJson(ctx.res, 200, {
      query: rawQ,
      expandedTerms: terms,
      restaurants: [...restMap.values()].slice(0, 8),
      foodItems: [...itemMap.values()].slice(0, 10),
    });
  });

  router.get('/api/discovery/trending', async (ctx) => {
    const city = String(ctx.query.city || '').trim();
    const where = ["r.is_active = 1 AND r.approval_status = 'approved'"];
    const params = [];
    if (city) { where.push('LOWER(r.city) = LOWER(?)'); params.push(city); }
    const restaurants = await ctx.db.all(
      `SELECT r.id, r.name, r.slug, r.city, r.rating_avg, r.rating_count, r.halal_status, r.logo_url,
              COUNT(o.id) AS recent_orders
       FROM restaurants r
       LEFT JOIN orders o ON o.restaurant_id = r.id AND o.status != 'cancelled'
       WHERE ${where.join(' AND ')}
       GROUP BY r.id, r.name, r.slug, r.city, r.rating_avg, r.rating_count, r.halal_status, r.logo_url
       ORDER BY recent_orders DESC, r.rating_avg DESC
       LIMIT 12`,
      params
    );
    sendJson(ctx.res, 200, { restaurants });
  });

  router.get('/api/discovery/recommendations', requireAuth, async (ctx) => {
    const orderedRows = await ctx.db.all(
      `SELECT r.id, r.name, r.city, r.rating_avg, r.halal_status, r.logo_url, COUNT(o.id) AS times_ordered
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.customer_user_id = ? AND o.status != 'cancelled' AND r.is_active = 1 AND r.approval_status = 'approved'
       GROUP BY r.id, r.name, r.city, r.rating_avg, r.halal_status, r.logo_url
       ORDER BY times_ordered DESC LIMIT 5`,
      [ctx.user.id]
    );
    const excludeIds = new Set(orderedRows.map((r) => r.id));
    const topRated = await ctx.db.all(
      `SELECT id, name, city, rating_avg, halal_status, logo_url
       FROM restaurants WHERE is_active = 1 AND approval_status = 'approved'
       ORDER BY rating_avg DESC, rating_count DESC LIMIT 10`
    );
    const discover = topRated.filter((r) => !excludeIds.has(r.id)).slice(0, 5);
    sendJson(ctx.res, 200, { orderAgain: orderedRows, recommendedForYou: discover });
  });

  router.get('/api/discovery/search/history', requireAuth, async (ctx) => {
    const history = await ctx.db.all(
      'SELECT id, query_text, city, created_at FROM customer_search_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 25',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { history });
  });

  router.post('/api/discovery/search/history', requireAuth, async (ctx) => {
    const queryText = cleanString(ctx.body.queryText, { min: 1, max: 120, field: 'queryText' });
    const city = optionalString(ctx.body.city, { max: 80 });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO customer_search_history (id, user_id, query_text, city) VALUES (?, ?, ?, ?)',
      [id, ctx.user.id, queryText, city]
    );
    sendJson(ctx.res, 201, { item: await ctx.db.get('SELECT * FROM customer_search_history WHERE id = ?', [id]) });
  });

  router.delete('/api/discovery/search/history/:id', requireAuth, async (ctx) => {
    await ctx.db.run('DELETE FROM customer_search_history WHERE id = ? AND user_id = ?', [ctx.params.id, ctx.user.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  router.get('/api/admin/search-synonyms', requirePermission('catalog.manage'), async (ctx) => {
    const synonyms = (await ctx.db.all('SELECT * FROM search_synonyms ORDER BY term ASC')).map((s) => ({
      ...s,
      synonyms: parseJsonSafe(s.synonyms_json, []),
    }));
    sendJson(ctx.res, 200, { synonyms });
  });

  router.post('/api/admin/search-synonyms', requirePermission('catalog.manage'), async (ctx) => {
    const term = cleanString(ctx.body.term, { min: 2, max: 60, field: 'term' }).toLowerCase();
    const synonyms = Array.isArray(ctx.body.synonyms)
      ? ctx.body.synonyms.map((s) => cleanString(String(s), { min: 1, max: 60 }).toLowerCase()).slice(0, 20)
      : [];
    if (synonyms.length === 0) throw badRequest('Provide at least one synonym');
    await ctx.db.run(
      `INSERT INTO search_synonyms (id, term, synonyms_json, is_active) VALUES (?, ?, ?, 1)
       ON CONFLICT(term) DO UPDATE SET synonyms_json = excluded.synonyms_json, is_active = 1`,
      [randomId(), term, JSON.stringify(synonyms)]
    );
    sendJson(ctx.res, 201, { term, synonyms });
  });

  // =========================================================
  // Part 35: Restaurant Advertising & Sponsored Listings
  // =========================================================
  router.get('/api/discovery/sponsored', async (ctx) => {
    const placement = ctx.query.placement ? validateEnum(ctx.query.placement, ['home_featured', 'search_top', 'banner'], 'placement') : null;
    const nowIso = new Date().toISOString();
    const where = [
      "c.status = 'active'",
      'c.spent_amount < c.total_budget',
      'r.is_active = 1',
      "r.approval_status = 'approved'",
      '(c.starts_at IS NULL OR c.starts_at <= ?)',
      '(c.ends_at IS NULL OR c.ends_at >= ?)',
    ];
    const params = [nowIso, nowIso];
    if (placement) { where.push('c.placement = ?'); params.push(placement); }
    const listings = (await ctx.db.all(
      `SELECT c.id AS campaign_id, c.title, c.placement, c.restaurant_id,
              r.name AS restaurant_name, r.city, r.logo_url, r.rating_avg, r.halal_status
       FROM ad_campaigns c JOIN restaurants r ON r.id = c.restaurant_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.bid_amount DESC LIMIT 10`,
      params
    )).map((l) => ({ ...l, isSponsored: true }));
    sendJson(ctx.res, 200, { sponsored: listings });
  });

  router.post('/api/advertising/events', async (ctx) => {
    const campaignId = cleanString(ctx.body.campaignId, { min: 1, max: 100, field: 'campaignId' });
    const eventType = validateEnum(ctx.body.eventType, ['impression', 'click'], 'eventType');
    const dedupKey = cleanString(ctx.body.dedupKey, { min: 4, max: 120, field: 'dedupKey' });
    const camp = await ctx.db.get('SELECT * FROM ad_campaigns WHERE id = ?', [campaignId]);
    if (!camp) throw notFound('Ad campaign not found');
    if (camp.status !== 'active') throw conflict(`Campaign is not active (${camp.status})`);

    const existing = await ctx.db.get(
      'SELECT id FROM ad_events WHERE campaign_id = ? AND event_type = ? AND dedup_key = ?',
      [campaignId, eventType, dedupKey]
    );
    if (existing) {
      sendJson(ctx.res, 200, { recorded: true, deduplicated: true });
      return;
    }

    let cost = 0;
    if (camp.bid_type === 'cpc' && eventType === 'click') cost = Number(camp.bid_amount);
    if (camp.bid_type === 'cpm' && eventType === 'impression') cost = roundMoney(Number(camp.bid_amount) / 1000);
    const nextSpent = roundMoney(Number(camp.spent_amount) + cost);
    const exhausted = nextSpent >= Number(camp.total_budget);

    await ctx.db.transaction(async () => {
      await ctx.db.run(
        'INSERT INTO ad_events (id, campaign_id, event_type, user_id, dedup_key, ip_address, cost_amount) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [randomId(), campaignId, eventType, ctx.user?.id || null, dedupKey, getClientIp(ctx.req, ctx.config?.trustProxyHops ?? 0), cost]
      );
      await ctx.db.run(
        'UPDATE ad_campaigns SET spent_amount = ?, status = ?, updated_at = ? WHERE id = ?',
        [nextSpent, exhausted ? 'exhausted' : camp.status, new Date().toISOString(), campaignId]
      );
    });
    sendJson(ctx.res, 201, { recorded: true, costAmount: cost, campaignStatus: exhausted ? 'exhausted' : camp.status });
  });

  router.post('/api/partner/restaurants/:id/ad-campaigns', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const title = cleanString(ctx.body.title, { min: 3, max: 120, field: 'title' });
    const placement = validateEnum(ctx.body.placement, ['home_featured', 'search_top', 'banner'], 'placement');
    const bidType = validateEnum(ctx.body.bidType || 'cpc', ['cpm', 'cpc', 'flat'], 'bidType');
    const bidAmount = validateNumber(ctx.body.bidAmount, { min: 0.5, max: 10000, field: 'bidAmount' });
    const dailyBudget = validateNumber(ctx.body.dailyBudget, { min: 10, max: 1000000, field: 'dailyBudget' });
    const totalBudget = validateNumber(ctx.body.totalBudget, { min: dailyBudget, max: 10000000, field: 'totalBudget' });
    const id = randomId();
    await ctx.db.run(
      `INSERT INTO ad_campaigns (id, restaurant_id, title, placement, bid_type, bid_amount, daily_budget, total_budget, status, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?, ?)`,
      [id, ctx.params.id, title, placement, bidType, bidAmount, dailyBudget, totalBudget, optionalString(ctx.body.startsAt, { max: 40 }), optionalString(ctx.body.endsAt, { max: 40 })]
    );
    sendJson(ctx.res, 201, { campaign: await ctx.db.get('SELECT * FROM ad_campaigns WHERE id = ?', [id]) });
  });

  router.get('/api/partner/restaurants/:id/ad-campaigns', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const campaigns = await ctx.db.all('SELECT * FROM ad_campaigns WHERE restaurant_id = ? ORDER BY created_at DESC', [ctx.params.id]);
    for (const c of campaigns) {
      const stats = await ctx.db.get(
        `SELECT SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) AS impressions,
                SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS clicks
         FROM ad_events WHERE campaign_id = ?`,
        [c.id]
      );
      c.impressions = Number(stats?.impressions || 0);
      c.clicks = Number(stats?.clicks || 0);
    }
    sendJson(ctx.res, 200, { campaigns });
  });

  router.post('/api/admin/ad-campaigns/:id/review', requirePermission('marketing.manage'), async (ctx) => {
    const camp = await ctx.db.get('SELECT * FROM ad_campaigns WHERE id = ?', [ctx.params.id]);
    if (!camp) throw notFound('Ad campaign not found');
    const decision = validateEnum(ctx.body.decision, ['active', 'rejected', 'paused'], 'decision');
    const reviewNotes = optionalString(ctx.body.reviewNotes, { max: 400 });
    await ctx.db.run(
      'UPDATE ad_campaigns SET status = ?, review_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?',
      [decision, reviewNotes, ctx.user.id, new Date().toISOString(), camp.id]
    );
    await recordAudit(ctx.db, ctx, { action: `ad_campaign.${decision}`, targetType: 'ad_campaign', targetId: camp.id, metadata: { reviewNotes } });
    sendJson(ctx.res, 200, { campaign: await ctx.db.get('SELECT * FROM ad_campaigns WHERE id = ?', [camp.id]) });
  });

  // =========================================================
  // Part 36: Restaurant Subscription Plans, Billing & Entitlements
  // =========================================================
  router.get('/api/subscription-plans', async (ctx) => {
    const plans = (await ctx.db.all('SELECT * FROM subscription_plans WHERE is_active = 1 ORDER BY monthly_price ASC')).map((p) => ({
      ...p,
      features: parseJsonSafe(p.features_json, []),
    }));
    sendJson(ctx.res, 200, { plans });
  });

  router.post('/api/admin/subscription-plans', requirePermission('finance.manage'), async (ctx) => {
    const code = cleanString(ctx.body.code, { min: 2, max: 40, field: 'code' }).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const name = cleanString(ctx.body.name, { min: 2, max: 100, field: 'name' });
    const description = cleanString(ctx.body.description || '', { max: 400 });
    const monthlyPrice = validateNumber(ctx.body.monthlyPrice ?? 0, { min: 0, max: 500000 });
    const yearlyPrice = validateNumber(ctx.body.yearlyPrice ?? 0, { min: 0, max: 5000000 });
    const commissionDiscount = validateNumber(ctx.body.commissionDiscountPercent ?? 0, { min: 0, max: 50 });
    const trialDays = validateNumber(ctx.body.trialDays ?? 0, { min: 0, max: 90, integer: true });
    const maxMenuItems = ctx.body.maxMenuItems !== undefined && ctx.body.maxMenuItems !== null
      ? validateNumber(ctx.body.maxMenuItems, { min: 1, max: 10000, integer: true })
      : null;
    const maxBranches = ctx.body.maxBranches !== undefined && ctx.body.maxBranches !== null
      ? validateNumber(ctx.body.maxBranches, { min: 1, max: 500, integer: true })
      : null;
    const features = Array.isArray(ctx.body.features) ? ctx.body.features.map(String).slice(0, 30) : [];
    const id = randomId();
    await ctx.db.run(
      `INSERT INTO subscription_plans (id, code, name, description, monthly_price, yearly_price, commission_discount_percent, max_menu_items, max_branches, features_json, trial_days, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [id, code, name, description, monthlyPrice, yearlyPrice, commissionDiscount, maxMenuItems, maxBranches, JSON.stringify(features), trialDays]
    );
    sendJson(ctx.res, 201, { plan: await ctx.db.get('SELECT * FROM subscription_plans WHERE id = ?', [id]) });
  });

  router.post('/api/partner/restaurants/:id/subscribe', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const planId = cleanString(ctx.body.planId, { min: 1, max: 100, field: 'planId' });
    const cycle = validateEnum(ctx.body.billingCycle || 'monthly', ['monthly', 'yearly'], 'billingCycle');
    const plan = await ctx.db.get('SELECT * FROM subscription_plans WHERE id = ? AND is_active = 1', [planId]);
    if (!plan) throw notFound('Active subscription plan not found');

    const now = new Date();
    const amount = cycle === 'yearly' ? Number(plan.yearly_price) : Number(plan.monthly_price);
    const hasTrial = Number(plan.trial_days) > 0;
    // Never mark a paid subscription as active without confirmed payment.
    const status = amount === 0 ? 'active' : (hasTrial ? 'trial' : 'pending_payment');
    const trialEndsAt = hasTrial ? new Date(now.getTime() + Number(plan.trial_days) * 86_400_000).toISOString() : null;
    const endsAt = new Date(now.getTime() + (cycle === 'yearly' ? 365 : 30) * 86_400_000).toISOString();
    const subId = randomId();
    const invId = randomId();

    await ctx.db.transaction(async () => {
      await ctx.db.run(
        `INSERT INTO restaurant_subscriptions (id, restaurant_id, plan_id, billing_cycle, status, starts_at, ends_at, trial_ends_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [subId, ctx.params.id, plan.id, cycle, status, now.toISOString(), endsAt, trialEndsAt]
      );
      if (amount > 0) {
        await ctx.db.run(
          `INSERT INTO subscription_invoices (id, subscription_id, restaurant_id, amount, currency, status, due_at)
           VALUES (?, ?, ?, ?, 'INR', 'pending', ?)`,
          [invId, subId, ctx.params.id, amount, trialEndsAt || endsAt]
        );
      }
    });
    sendJson(ctx.res, 201, {
      subscription: await ctx.db.get('SELECT * FROM restaurant_subscriptions WHERE id = ?', [subId]),
      invoice: amount > 0 ? await ctx.db.get('SELECT * FROM subscription_invoices WHERE id = ?', [invId]) : null,
    });
  });

  router.get('/api/partner/restaurants/:id/entitlements', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    await assertRestOwnerOrAdmin(ctx.db, ctx.params.id, ctx.user);
    const sub = await ctx.db.get(
      `SELECT rs.*, sp.code AS plan_code, sp.name AS plan_name, sp.commission_discount_percent,
              sp.max_menu_items, sp.max_branches, sp.features_json
       FROM restaurant_subscriptions rs JOIN subscription_plans sp ON sp.id = rs.plan_id
       WHERE rs.restaurant_id = ? AND rs.status IN ('active', 'trial', 'grace_period')
       ORDER BY rs.created_at DESC LIMIT 1`,
      [ctx.params.id]
    );
    sendJson(ctx.res, 200, {
      entitlements: sub
        ? {
            planCode: sub.plan_code,
            planName: sub.plan_name,
            status: sub.status,
            commissionDiscountPercent: Number(sub.commission_discount_percent || 0),
            maxMenuItems: sub.max_menu_items,
            maxBranches: sub.max_branches,
            features: parseJsonSafe(sub.features_json, []),
            endsAt: sub.ends_at,
          }
        : { planCode: 'default', planName: 'Standard', status: 'active', commissionDiscountPercent: 0, maxMenuItems: null, maxBranches: null, features: [] },
    });
  });

  // =========================================================
  // Part 37: Customer-Restaurant Order-Scoped In-App Messaging
  // =========================================================
  async function loadAndAuthorizeConversation(db, orderId, user) {
    const order = await db.get('SELECT id, customer_user_id, restaurant_id, status FROM orders WHERE id = ?', [orderId]);
    if (!order) throw notFound('Order not found');
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const isCustomer = order.customer_user_id === user.id;
    let isRestSide = false;
    if (!isAdmin && !isCustomer) {
      const rest = await db.get('SELECT owner_user_id FROM restaurants WHERE id = ?', [order.restaurant_id]);
      const staff = await db.get('SELECT id FROM restaurant_staff_members WHERE restaurant_id = ? AND user_id = ? AND is_active = 1', [order.restaurant_id, user.id]);
      isRestSide = rest?.owner_user_id === user.id || Boolean(staff);
    }
    if (!isAdmin && !isCustomer && !isRestSide) throw forbidden('Not authorized for this order conversation');

    let conv = await db.get('SELECT * FROM order_conversations WHERE order_id = ?', [orderId]);
    if (!conv) {
      const cid = randomId();
      await db.run(
        'INSERT INTO order_conversations (id, order_id, customer_user_id, restaurant_id, status) VALUES (?, ?, ?, ?, ?)',
        [cid, order.id, order.customer_user_id, order.restaurant_id, 'open']
      );
      conv = await db.get('SELECT * FROM order_conversations WHERE id = ?', [cid]);
    }
    return { conv, order };
  }

  router.get('/api/orders/:id/messages', requireAuth, async (ctx) => {
    const { conv } = await loadAndAuthorizeConversation(ctx.db, ctx.params.id, ctx.user);
    const messages = await ctx.db.all(
      'SELECT id, sender_user_id, sender_role, body, attachment_url, is_reported, is_hidden, created_at FROM order_messages WHERE conversation_id = ? AND is_hidden = 0 ORDER BY created_at ASC LIMIT 200',
      [conv.id]
    );
    sendJson(ctx.res, 200, { conversation: conv, messages });
  });

  router.post('/api/orders/:id/messages', requireAuth, async (ctx) => {
    const { conv } = await loadAndAuthorizeConversation(ctx.db, ctx.params.id, ctx.user);
    if (conv.status === 'closed') throw conflict('This conversation is closed');
    const rawBody = cleanString(ctx.body.body, { min: 1, max: 1000, field: 'body' });
    const sanitizedBody = maskContactInfo(rawBody);
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO order_messages (id, conversation_id, sender_user_id, sender_role, body) VALUES (?, ?, ?, ?, ?)',
      [id, conv.id, ctx.user.id, ctx.user.role, sanitizedBody]
    );
    await ctx.db.run('UPDATE order_conversations SET updated_at = ? WHERE id = ?', [new Date().toISOString(), conv.id]);
    sendJson(ctx.res, 201, { message: await ctx.db.get('SELECT * FROM order_messages WHERE id = ?', [id]) });
  });

  router.post('/api/messages/:id/report', requireAuth, async (ctx) => {
    const msg = await ctx.db.get('SELECT * FROM order_messages WHERE id = ?', [ctx.params.id]);
    if (!msg) throw notFound('Message not found');
    const reason = cleanString(ctx.body.reason || 'Reported inappropriate content', { min: 3, max: 300 });
    await ctx.db.run('UPDATE order_messages SET is_reported = 1, report_reason = ? WHERE id = ?', [reason, msg.id]);
    await ctx.db.run("UPDATE order_conversations SET status = 'flagged', updated_at = ? WHERE id = ?", [new Date().toISOString(), msg.conversation_id]);
    sendJson(ctx.res, 200, { reported: true });
  });

  // =========================================================
  // Part 38: Deterministic Customer-Facing Service Availability
  // =========================================================
  router.get('/api/restaurants/:id/availability', async (ctx) => {
    const rest = await ctx.db.get('SELECT * FROM restaurants WHERE id = ?', [ctx.params.id]);
    if (!rest) throw notFound('Restaurant not found');

    let available = true;
    let reasonCode = 'OPEN';
    let message = 'Accepting orders now.';
    const now = new Date();
    const nowIso = now.toISOString();
    const todayUtc = nowIso.slice(0, 10);
    const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;

    if (!rest.is_active) {
      available = false; reasonCode = 'INACTIVE'; message = 'Restaurant is currently inactive.';
    } else if (rest.approval_status !== 'approved') {
      available = false; reasonCode = 'NOT_APPROVED'; message = 'Restaurant is awaiting approval.';
    } else {
      const closure = await ctx.db.get(
        'SELECT reason, ends_at FROM restaurant_closures WHERE restaurant_id = ? AND starts_at <= ? AND ends_at >= ? LIMIT 1',
        [rest.id, nowIso, nowIso]
      );
      if (closure) {
        available = false; reasonCode = 'CLOSED_TEMP'; message = closure.reason || 'Temporarily closed.';
      } else if (!rest.is_accepting_orders) {
        available = false; reasonCode = 'NOT_ACCEPTING'; message = 'Restaurant is paused right now.';
      } else if (rest.max_concurrent_orders && Number(rest.max_concurrent_orders) > 0) {
        const activeCnt = (await ctx.db.get("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND status IN ('pending','confirmed','preparing')", [rest.id])).c;
        if (Number(activeCnt) >= Number(rest.max_concurrent_orders)) {
          available = false; reasonCode = 'AT_CAPACITY'; message = 'Kitchen is temporarily at maximum capacity.';
        }
      }
      if (available) {
        const sp = await ctx.db.get('SELECT open_time, close_time, is_closed, label FROM restaurant_special_hours WHERE restaurant_id = ? AND special_date = ?', [rest.id, todayUtc]);
        if (sp) {
          if (sp.is_closed || (sp.open_time <= sp.close_time && (hhmm < sp.open_time || hhmm > sp.close_time))) {
            available = false; reasonCode = 'CLOSED_SPECIAL_HOURS'; message = sp.label || 'Closed for special hours.';
          }
        } else {
          const hasHours = (await ctx.db.get('SELECT COUNT(*) AS c FROM restaurant_operating_hours WHERE restaurant_id = ?', [rest.id])).c;
          if (hasHours > 0) {
            const h = await ctx.db.get('SELECT open_time, close_time, is_closed FROM restaurant_operating_hours WHERE restaurant_id = ? AND day_of_week = ?', [rest.id, now.getUTCDay()]);
            if (h && (h.is_closed || (h.open_time <= h.close_time && (hhmm < h.open_time || hhmm > h.close_time)))) {
              available = false; reasonCode = 'CLOSED_SCHEDULE'; message = 'Outside scheduled operating hours.';
            }
          }
        }
      }
      if (available && ctx.query.city) {
        const svc = await evaluateServiceability(ctx.db, {
          userId: ctx.user?.id || null,
          restaurantId: rest.id,
          city: String(ctx.query.city),
          postalCode: ctx.query.postalCode ? String(ctx.query.postalCode) : null,
          strictMode: true,
        });
        if (!svc.serviceable) {
          available = false; reasonCode = svc.reasonCode; message = svc.message;
        }
      }
    }

    sendJson(ctx.res, 200, { restaurantId: rest.id, available, reasonCode, message, evaluatedAt: nowIso });
  });

  // =========================================================
  // Part 39: Customer Order Tracking Read Projection
  // =========================================================
  router.get('/api/orders/:id/tracking', requireAuth, async (ctx) => {
    const order = await ctx.db.get('SELECT * FROM orders WHERE id = ?', [ctx.params.id]);
    if (!order) throw notFound('Order not found');
    const isAdmin = ctx.user.role === 'admin' || ctx.user.role === 'super_admin';
    if (!isAdmin && order.customer_user_id !== ctx.user.id) {
      throw forbidden('Not authorized to track this order');
    }
    const history = await ctx.db.all(
      'SELECT from_status, to_status, changed_by_role, note, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC',
      [order.id]
    );
    const exceptions = await ctx.db.all(
      'SELECT reason_code, notes, return_status, recorded_at FROM delivery_failure_events WHERE order_id = ? ORDER BY recorded_at DESC',
      [order.id]
    );
    const isActiveDelivery = ['assigned_to_delivery_partner', 'picked_up', 'out_for_delivery'].includes(order.status);
    const courierLocation = isActiveDelivery
      ? await ctx.db.get('SELECT latitude, longitude, heading, speed_kmh, recorded_at FROM delivery_locations WHERE order_id = ? ORDER BY recorded_at DESC LIMIT 1', [order.id])
      : null;

    sendJson(ctx.res, 200, {
      orderId: order.id,
      orderNumber: order.order_number,
      status: order.status,
      milestone: mapTrackingStage(order.status),
      estimatedDeliveryMin: order.estimated_delivery_min,
      estimatedArrivalAt: order.estimated_arrival_at,
      courierLocation,
      exceptions,
      timeline: history.map((h) => ({ ...h, milestone: mapTrackingStage(h.to_status) })),
    });
  });

  // =========================================================
  // Part 40: Reorder Preview & Frequently Ordered
  // =========================================================
  router.get('/api/orders/:id/reorder-preview', requireAuth, async (ctx) => {
    const order = await ctx.db.get('SELECT * FROM orders WHERE id = ?', [ctx.params.id]);
    if (!order || order.customer_user_id !== ctx.user.id) throw notFound('Order not found');
    const rest = await ctx.db.get('SELECT id, name, is_active, approval_status, is_accepting_orders FROM restaurants WHERE id = ?', [order.restaurant_id]);
    const restOrderable = Boolean(rest && rest.is_active && rest.approval_status === 'approved' && rest.is_accepting_orders);
    const pastItems = await ctx.db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    const items = [];
    for (const pi of pastItems) {
      const live = pi.food_item_id ? await ctx.db.get('SELECT id, name, price, is_available FROM food_items WHERE id = ?', [pi.food_item_id]) : null;
      items.push({
        foodItemId: pi.food_item_id,
        itemName: pi.item_name,
        quantity: pi.quantity,
        historicalUnitPrice: Number(pi.unit_price),
        currentUnitPrice: live ? Number(live.price) : null,
        priceChanged: live ? Math.abs(Number(live.price) - Number(pi.unit_price)) > 0.01 : false,
        available: Boolean(live && live.is_available && restOrderable),
      });
    }
    sendJson(ctx.res, 200, {
      orderId: order.id,
      restaurant: rest,
      restaurantOrderable: restOrderable,
      canReorderAll: restOrderable && items.length > 0 && items.every((i) => i.available),
      items,
    });
  });

  router.get('/api/customers/frequently-ordered', requireAuth, async (ctx) => {
    const restaurants = await ctx.db.all(
      `SELECT r.id, r.name, r.city, r.logo_url, r.rating_avg, r.halal_status, COUNT(o.id) AS order_count, MAX(o.created_at) AS last_ordered_at
       FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.customer_user_id = ? AND o.status != 'cancelled'
       GROUP BY r.id, r.name, r.city, r.logo_url, r.rating_avg, r.halal_status
       ORDER BY order_count DESC, last_ordered_at DESC LIMIT 10`,
      [ctx.user.id]
    );
    const items = await ctx.db.all(
      `SELECT oi.food_item_id, oi.item_name, o.restaurant_id, SUM(oi.quantity) AS total_qty, COUNT(DISTINCT o.id) AS order_count
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.customer_user_id = ? AND o.status != 'cancelled' AND oi.food_item_id IS NOT NULL
       GROUP BY oi.food_item_id, oi.item_name, o.restaurant_id
       ORDER BY order_count DESC, total_qty DESC LIMIT 15`,
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { restaurants, items });
  });

  // =========================================================
  // Part 41: Saved Payment Methods (TOKEN REF + MASKED METADATA ONLY)
  // =========================================================
  router.get('/api/me/payment-methods', requireAuth, async (ctx) => {
    const methods = await ctx.db.all(
      "SELECT id, method_type, provider, masked_label, brand_or_handle, expiry_month, expiry_year, is_default, status, created_at FROM saved_payment_methods WHERE user_id = ? AND status != 'revoked' ORDER BY is_default DESC, created_at DESC",
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { paymentMethods: methods });
  });

  router.post('/api/me/payment-methods', requireAuth, async (ctx) => {
    // Strictly forbid storing raw PAN, CVV, PIN, or UPI MPIN (PCI-DSS safety rule, Part 41 §17).
    const forbiddenKeys = ['cardNumber', 'card_number', 'pan', 'cvv', 'cvc', 'pin', 'mpin', 'upiPin', 'upi_pin'];
    for (const k of forbiddenKeys) {
      if (ctx.body[k] !== undefined && ctx.body[k] !== null && String(ctx.body[k]).trim() !== '') {
        throw badRequest(`Storing raw '${k}' is strictly forbidden. Supply only a tokenized providerTokenRef and maskedLabel.`, 'SENSITIVE_CARD_DATA_FORBIDDEN');
      }
    }
    const methodType = validateEnum(ctx.body.methodType, ['card', 'upi', 'netbanking'], 'methodType');
    const provider = cleanString(ctx.body.provider, { min: 2, max: 40, field: 'provider' });
    const providerTokenRef = cleanString(ctx.body.providerTokenRef, { min: 6, max: 160, field: 'providerTokenRef' });
    const maskedLabel = cleanString(ctx.body.maskedLabel, { min: 4, max: 60, field: 'maskedLabel' });
    // Extra safety: reject 13-19 consecutive digits in maskedLabel
    if (/\d{13,19}/.test(maskedLabel.replace(/[\s-]/g, ''))) {
      throw badRequest('maskedLabel must not contain a full card number', 'SENSITIVE_CARD_DATA_FORBIDDEN');
    }
    const brandOrHandle = optionalString(ctx.body.brandOrHandle, { max: 60 });
    const expiryMonth = ctx.body.expiryMonth !== undefined && ctx.body.expiryMonth !== null
      ? validateNumber(ctx.body.expiryMonth, { min: 1, max: 12, integer: true })
      : null;
    const expiryYear = ctx.body.expiryYear !== undefined && ctx.body.expiryYear !== null
      ? validateNumber(ctx.body.expiryYear, { min: 2024, max: 2100, integer: true })
      : null;
    const isDefault = validateBoolean(ctx.body.isDefault, false) ? 1 : 0;
    const id = randomId();

    await ctx.db.transaction(async () => {
      if (isDefault) {
        await ctx.db.run('UPDATE saved_payment_methods SET is_default = 0 WHERE user_id = ?', [ctx.user.id]);
      }
      await ctx.db.run(
        `INSERT INTO saved_payment_methods (id, user_id, method_type, provider, provider_token_ref, masked_label, brand_or_handle, expiry_month, expiry_year, is_default, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
        [id, ctx.user.id, methodType, provider, providerTokenRef, maskedLabel, brandOrHandle, expiryMonth, expiryYear, isDefault]
      );
    });
    const saved = await ctx.db.get(
      'SELECT id, method_type, provider, masked_label, brand_or_handle, expiry_month, expiry_year, is_default, status, created_at FROM saved_payment_methods WHERE id = ?',
      [id]
    );
    sendJson(ctx.res, 201, { paymentMethod: saved });
  });

  router.patch('/api/me/payment-methods/:id/default', requireAuth, async (ctx) => {
    const pm = await ctx.db.get("SELECT id FROM saved_payment_methods WHERE id = ? AND user_id = ? AND status = 'active'", [ctx.params.id, ctx.user.id]);
    if (!pm) throw notFound('Saved payment method not found');
    await ctx.db.transaction(async () => {
      await ctx.db.run('UPDATE saved_payment_methods SET is_default = 0 WHERE user_id = ?', [ctx.user.id]);
      await ctx.db.run('UPDATE saved_payment_methods SET is_default = 1, updated_at = ? WHERE id = ?', [new Date().toISOString(), pm.id]);
    });
    sendJson(ctx.res, 200, { updated: true, defaultId: pm.id });
  });

  router.delete('/api/me/payment-methods/:id', requireAuth, async (ctx) => {
    await ctx.db.run("UPDATE saved_payment_methods SET status = 'revoked', is_default = 0, updated_at = ? WHERE id = ? AND user_id = ?", [
      new Date().toISOString(), ctx.params.id, ctx.user.id,
    ]);
    sendJson(ctx.res, 200, { revoked: true });
  });
}
