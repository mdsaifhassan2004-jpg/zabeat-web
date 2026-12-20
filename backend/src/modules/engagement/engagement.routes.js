import crypto from 'node:crypto';
import { randomId } from '../../utils/crypto.js';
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
import { requireAuth, requireRoles, requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { getSetting } from '../../services/earningsService.js';

async function resolveTier(db, lifetimePoints) {
  const tier = await db.get(
    'SELECT code FROM loyalty_tiers WHERE min_lifetime_points <= ? ORDER BY min_lifetime_points DESC LIMIT 1',
    [Math.max(0, lifetimePoints)]
  );
  return tier?.code || 'bronze';
}

export async function applyLoyaltyDelta(db, { userId, entryType, pointsDelta, referenceType = null, referenceId = null, reason = '' }) {
  const delta = Math.trunc(Number(pointsDelta));
  if (!Number.isFinite(delta) || delta === 0) throw badRequest('pointsDelta must be a non-zero integer');
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO loyalty_accounts (user_id, available_points, pending_points, lifetime_points, tier_code, updated_at)
     VALUES (?, 0, 0, 0, 'bronze', ?) ON CONFLICT (user_id) DO NOTHING`,
    [userId, now]
  );

  let nextBalance = 0;
  if (delta < 0) {
    const abs = Math.abs(delta);
    const deb = await db.run(
      'UPDATE loyalty_accounts SET available_points = available_points - ?, updated_at = ? WHERE user_id = ? AND available_points >= ?',
      [abs, now, userId, abs]
    );
    if (deb.changes === 0) throw conflict('Insufficient loyalty points balance', 'INSUFFICIENT_POINTS');
    const row = await db.get('SELECT available_points FROM loyalty_accounts WHERE user_id = ?', [userId]);
    nextBalance = Number(row.available_points);
  } else {
    const incLifetime = ['earn', 'referral_bonus', 'adjust_credit'].includes(entryType) ? delta : 0;
    await db.run(
      'UPDATE loyalty_accounts SET available_points = available_points + ?, lifetime_points = lifetime_points + ?, updated_at = ? WHERE user_id = ?',
      [delta, incLifetime, now, userId]
    );
    const row = await db.get('SELECT available_points, lifetime_points FROM loyalty_accounts WHERE user_id = ?', [userId]);
    nextBalance = Number(row.available_points);
    const nextTier = await resolveTier(db, Number(row.lifetime_points));
    await db.run('UPDATE loyalty_accounts SET tier_code = ? WHERE user_id = ?', [nextTier, userId]);
  }

  const entryId = randomId();
  await db.run(
    `INSERT INTO loyalty_ledger (id, user_id, entry_type, points_delta, balance_after, reference_type, reference_id, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [entryId, userId, entryType, delta, nextBalance, referenceType, referenceId, reason]
  );
  return { entryId, balanceAfter: nextBalance };
}

export function registerEngagementRoutes(router) {
  // =========================================================
  // Part 28: Support Ticket Threads, Assignment, CSAT & Disputes
  // =========================================================
  async function assertTicketAccess(db, ticketId, user) {
    const t = await db.get('SELECT * FROM support_tickets WHERE id = ?', [ticketId]);
    if (!t) throw notFound('Support ticket not found');
    const isStaff = user.role === 'super_admin' || user.role === 'admin' || user.role === 'support_admin';
    if (!isStaff && t.user_id !== user.id) throw forbidden('Not authorized for this ticket');
    return { ticket: t, isStaff };
  }

  router.get('/api/support/tickets/:id/messages', requireAuth, async (ctx) => {
    const { isStaff } = await assertTicketAccess(ctx.db, ctx.params.id, ctx.user);
    const sql = isStaff
      ? 'SELECT * FROM support_ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC'
      : 'SELECT * FROM support_ticket_messages WHERE ticket_id = ? AND is_internal = 0 ORDER BY created_at ASC';
    sendJson(ctx.res, 200, { messages: await ctx.db.all(sql, [ctx.params.id]) });
  });

  router.post('/api/support/tickets/:id/messages', requireAuth, async (ctx) => {
    const { isStaff } = await assertTicketAccess(ctx.db, ctx.params.id, ctx.user);
    const body = cleanString(ctx.body.body, { min: 1, max: 2000, field: 'body' });
    const isInternal = isStaff && validateBoolean(ctx.body.isInternal, false) ? 1 : 0;
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO support_ticket_messages (id, ticket_id, sender_user_id, sender_role, body, is_internal) VALUES (?, ?, ?, ?, ?, ?)',
      [id, ctx.params.id, ctx.user.id, ctx.user.role, body, isInternal]
    );
    sendJson(ctx.res, 201, { message: await ctx.db.get('SELECT * FROM support_ticket_messages WHERE id = ?', [id]) });
  });

  router.post('/api/support/tickets/:id/csat', requireAuth, async (ctx) => {
    const { ticket } = await assertTicketAccess(ctx.db, ctx.params.id, ctx.user);
    if (ticket.user_id !== ctx.user.id) throw forbidden('Only the ticket owner can rate support');
    const rating = validateNumber(ctx.body.rating, { min: 1, max: 5, integer: true, field: 'rating' });
    await ctx.db.run('UPDATE support_tickets SET csat_rating = ? WHERE id = ?', [rating, ticket.id]);
    sendJson(ctx.res, 200, { ticketId: ticket.id, csatRating: rating });
  });

  router.patch('/api/admin/support/tickets/:id/assign', requirePermission('support.manage'), async (ctx) => {
    const t = await ctx.db.get('SELECT id FROM support_tickets WHERE id = ?', [ctx.params.id]);
    if (!t) throw notFound('Support ticket not found');
    const assignedTo = optionalString(ctx.body.assignedToUserId, { max: 100 });
    const escalated = ctx.body.escalated !== undefined ? (validateBoolean(ctx.body.escalated) ? 1 : 0) : 0;
    const slaHours = ctx.body.slaHours !== undefined ? validateNumber(ctx.body.slaHours, { min: 1, max: 168, integer: true }) : null;
    const slaDueAt = slaHours ? new Date(Date.now() + slaHours * 3600_000).toISOString() : null;
    await ctx.db.run(
      'UPDATE support_tickets SET assigned_to_user_id = ?, escalated = ?, sla_due_at = COALESCE(?, sla_due_at) WHERE id = ?',
      [assignedTo, escalated, slaDueAt, t.id]
    );
    sendJson(ctx.res, 200, { ticket: await ctx.db.get('SELECT * FROM support_tickets WHERE id = ?', [t.id]) });
  });

  router.post('/api/disputes', requireAuth, async (ctx) => {
    const orderId = cleanString(ctx.body.orderId, { min: 1, max: 100, field: 'orderId' });
    const order = await ctx.db.get('SELECT id, customer_user_id, restaurant_id FROM orders WHERE id = ?', [orderId]);
    if (!order) throw notFound('Order not found');
    if (order.customer_user_id !== ctx.user.id && ctx.user.role !== 'admin' && ctx.user.role !== 'super_admin') {
      throw forbidden('Not authorized to dispute this order');
    }
    const counterpartyType = validateEnum(ctx.body.counterpartyType || 'restaurant', ['restaurant', 'delivery_partner', 'platform'], 'counterpartyType');
    const disputeType = validateEnum(ctx.body.disputeType, ['missing_item', 'wrong_item', 'food_quality', 'damaged', 'late_delivery', 'payment', 'other'], 'disputeType');
    const description = cleanString(ctx.body.description, { min: 5, max: 1500, field: 'description' });
    const id = randomId();
    await ctx.db.run(
      'INSERT INTO support_disputes (id, order_id, raised_by_user_id, counterparty_type, dispute_type, description, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, order.id, ctx.user.id, counterpartyType, disputeType, description, 'open']
    );
    sendJson(ctx.res, 201, { dispute: await ctx.db.get('SELECT * FROM support_disputes WHERE id = ?', [id]) });
  });

  router.get('/api/me/disputes', requireAuth, async (ctx) => {
    sendJson(ctx.res, 200, { disputes: await ctx.db.all('SELECT * FROM support_disputes WHERE raised_by_user_id = ? ORDER BY created_at DESC', [ctx.user.id]) });
  });

  router.get('/api/admin/disputes', requirePermission('support.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { disputes: await ctx.db.all('SELECT * FROM support_disputes ORDER BY created_at DESC LIMIT 100') });
  });

  router.patch('/api/admin/disputes/:id', requirePermission('support.manage'), async (ctx) => {
    const d = await ctx.db.get('SELECT * FROM support_disputes WHERE id = ?', [ctx.params.id]);
    if (!d) throw notFound('Dispute not found');
    const status = validateEnum(ctx.body.status, ['under_review', 'resolved_refund', 'resolved_credit', 'dismissed'], 'status');
    const notes = cleanString(ctx.body.resolutionNotes || '', { max: 500 });
    const isResolved = status.startsWith('resolved') || status === 'dismissed';
    await ctx.db.run(
      'UPDATE support_disputes SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = ? WHERE id = ?',
      [status, notes, ctx.user.id, isResolved ? new Date().toISOString() : null, d.id]
    );
    await recordAudit(ctx.db, ctx, { action: 'dispute.updated', targetType: 'dispute', targetId: d.id, metadata: { status } });
    sendJson(ctx.res, 200, { dispute: await ctx.db.get('SELECT * FROM support_disputes WHERE id = ?', [d.id]) });
  });

  // =========================================================
  // Part 29: Restaurant Reviews (public), Replies, Helpfulness Votes & Reports
  // =========================================================
  router.get('/api/restaurants/:id/reviews', async (ctx) => {
    const rows = await ctx.db.all(
      `SELECT rv.id, rv.restaurant_rating, rv.delivery_rating, rv.comment, rv.created_at, u.full_name AS customer_name,
              rr.body AS restaurant_reply, rr.created_at AS reply_created_at
       FROM reviews rv
       JOIN users u ON u.id = rv.customer_user_id
       LEFT JOIN review_replies rr ON rr.review_id = rv.id
       WHERE rv.restaurant_id = ? AND rv.is_visible = 1
       ORDER BY rv.created_at DESC LIMIT 50`,
      [ctx.params.id]
    );
    for (const r of rows) {
      const votes = await ctx.db.get('SELECT SUM(CASE WHEN is_helpful = 1 THEN 1 ELSE 0 END) AS helpful_count FROM review_votes WHERE review_id = ?', [r.id]);
      r.helpfulCount = Number(votes?.helpful_count || 0);
    }
    sendJson(ctx.res, 200, { reviews: rows });
  });

  router.post('/api/reviews/:id/reply', requireRoles('restaurant_owner', 'admin', 'super_admin'), async (ctx) => {
    const rv = await ctx.db.get('SELECT id, restaurant_id FROM reviews WHERE id = ?', [ctx.params.id]);
    if (!rv) throw notFound('Review not found');
    const rest = await ctx.db.get('SELECT owner_user_id FROM restaurants WHERE id = ?', [rv.restaurant_id]);
    if (ctx.user.role === 'restaurant_owner' && rest?.owner_user_id !== ctx.user.id) {
      throw forbidden('Not authorized to reply for this restaurant');
    }
    const body = cleanString(ctx.body.body, { min: 2, max: 1000, field: 'body' });
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO review_replies (id, review_id, restaurant_id, author_user_id, body, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(review_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
      [randomId(), rv.id, rv.restaurant_id, ctx.user.id, body, now]
    );
    sendJson(ctx.res, 201, { reply: await ctx.db.get('SELECT * FROM review_replies WHERE review_id = ?', [rv.id]) });
  });

  router.post('/api/reviews/:id/vote', requireAuth, async (ctx) => {
    const rv = await ctx.db.get('SELECT id FROM reviews WHERE id = ?', [ctx.params.id]);
    if (!rv) throw notFound('Review not found');
    const isHelpful = validateBoolean(ctx.body.isHelpful, true) ? 1 : 0;
    await ctx.db.run(
      `INSERT INTO review_votes (review_id, user_id, is_helpful) VALUES (?, ?, ?)
       ON CONFLICT(review_id, user_id) DO UPDATE SET is_helpful = excluded.is_helpful`,
      [rv.id, ctx.user.id, isHelpful]
    );
    const votes = await ctx.db.get('SELECT SUM(CASE WHEN is_helpful = 1 THEN 1 ELSE 0 END) AS helpful_count FROM review_votes WHERE review_id = ?', [rv.id]);
    sendJson(ctx.res, 200, { reviewId: rv.id, helpfulCount: Number(votes?.helpful_count || 0) });
  });

  router.post('/api/reviews/:id/report', requireAuth, async (ctx) => {
    const rv = await ctx.db.get('SELECT id FROM reviews WHERE id = ?', [ctx.params.id]);
    if (!rv) throw notFound('Review not found');
    const reason = cleanString(ctx.body.reason, { min: 3, max: 400, field: 'reason' });
    const id = randomId();
    await ctx.db.run(
      "INSERT INTO review_reports (id, review_id, reported_by_user_id, reason, status) VALUES (?, ?, ?, ?, 'pending')",
      [id, rv.id, ctx.user.id, reason]
    );
    sendJson(ctx.res, 201, { report: await ctx.db.get('SELECT * FROM review_reports WHERE id = ?', [id]) });
  });

  router.get('/api/admin/reviews/reports', requirePermission('support.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { reports: await ctx.db.all('SELECT * FROM review_reports ORDER BY created_at DESC LIMIT 100') });
  });

  // =========================================================
  // Part 30: Loyalty Points, Tiers & Immutable Ledger
  // =========================================================
  router.get('/api/loyalty/tiers', async (ctx) => {
    const tiers = (await ctx.db.all('SELECT * FROM loyalty_tiers ORDER BY min_lifetime_points ASC')).map((t) => ({
      ...t,
      benefits: parseJsonSafe(t.benefits_json, []),
    }));
    sendJson(ctx.res, 200, { tiers });
  });

  router.get('/api/me/loyalty', requireAuth, async (ctx) => {
    const account = await ctx.db.get('SELECT * FROM loyalty_accounts WHERE user_id = ?', [ctx.user.id]) || {
      user_id: ctx.user.id, available_points: 0, pending_points: 0, lifetime_points: 0, tier_code: 'bronze',
    };
    const ledger = await ctx.db.all('SELECT * FROM loyalty_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [ctx.user.id]);
    sendJson(ctx.res, 200, { account, ledger });
  });

  router.post('/api/me/loyalty/redeem', requireAuth, async (ctx) => {
    const points = validateNumber(ctx.body.points, { min: 1, max: 100000, integer: true, field: 'points' });
    const reason = cleanString(ctx.body.reason || 'Points redemption', { max: 200 });
    const result = await ctx.db.transaction(() =>
      applyLoyaltyDelta(ctx.db, {
        userId: ctx.user.id,
        entryType: 'redeem',
        pointsDelta: -points,
        referenceType: 'redemption',
        reason,
      })
    );
    sendJson(ctx.res, 200, { redeemed: points, balanceAfter: result.balanceAfter, entryId: result.entryId });
  });

  router.post('/api/admin/loyalty/adjust', requirePermission('finance.manage'), async (ctx) => {
    const userId = cleanString(ctx.body.userId, { min: 1, max: 100, field: 'userId' });
    if (!await ctx.db.get('SELECT id FROM users WHERE id = ?', [userId])) throw notFound('User not found');
    const pointsDelta = validateNumber(ctx.body.pointsDelta, { min: -100000, max: 100000, integer: true, field: 'pointsDelta' });
    if (pointsDelta === 0) throw badRequest('pointsDelta cannot be zero');
    const reason = cleanString(ctx.body.reason, { min: 3, max: 300, field: 'reason' });
    const entryType = pointsDelta > 0 ? 'adjust_credit' : 'adjust_debit';
    const result = await ctx.db.transaction(() =>
      applyLoyaltyDelta(ctx.db, { userId, entryType, pointsDelta, referenceType: 'admin_adjustment', referenceId: ctx.user.id, reason })
    );
    await recordAudit(ctx.db, ctx, { action: 'loyalty.adjusted', targetType: 'user', targetId: userId, metadata: { pointsDelta, reason } });
    sendJson(ctx.res, 200, { ...result, userId });
  });

  // =========================================================
  // Part 31: Referral Codes & Reward Lifecycle
  // =========================================================
  router.get('/api/me/referrals', requireAuth, async (ctx) => {
    let codeRow = await ctx.db.get('SELECT * FROM referral_codes WHERE user_id = ?', [ctx.user.id]);
    if (!codeRow) {
      const code = `ZB${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      await ctx.db.run('INSERT INTO referral_codes (user_id, code) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING', [ctx.user.id, code]);
      codeRow = await ctx.db.get('SELECT * FROM referral_codes WHERE user_id = ?', [ctx.user.id]);
    }
    const referrals = await ctx.db.all('SELECT id, status, reward_points_referrer, created_at, rewarded_at FROM referrals WHERE referrer_user_id = ? ORDER BY created_at DESC', [ctx.user.id]);
    sendJson(ctx.res, 200, { code: codeRow.code, referrals });
  });

  router.post('/api/referrals/apply', requireAuth, async (ctx) => {
    const code = cleanString(ctx.body.code, { min: 4, max: 32, field: 'code' }).toUpperCase();
    const owner = await ctx.db.get('SELECT user_id FROM referral_codes WHERE code = ?', [code]);
    if (!owner) throw notFound('Invalid referral code');
    if (owner.user_id === ctx.user.id) throw badRequest('You cannot apply your own referral code', 'SELF_REFERRAL_FORBIDDEN');
    const existing = await ctx.db.get('SELECT id FROM referrals WHERE referee_user_id = ?', [ctx.user.id]);
    if (existing) throw conflict('A referral code has already been applied to your account');
    const id = randomId();
    await ctx.db.run(
      "INSERT INTO referrals (id, referrer_user_id, referee_user_id, code_used, status) VALUES (?, ?, ?, ?, 'pending')",
      [id, owner.user_id, ctx.user.id, code]
    );
    sendJson(ctx.res, 201, { referral: await ctx.db.get('SELECT * FROM referrals WHERE id = ?', [id]) });
  });

  router.get('/api/admin/referrals', requirePermission('marketing.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { referrals: await ctx.db.all('SELECT * FROM referrals ORDER BY created_at DESC LIMIT 100') });
  });

  router.post('/api/admin/referrals/:id/qualify', requirePermission('marketing.manage'), async (ctx) => {
    const ref = await ctx.db.get('SELECT * FROM referrals WHERE id = ?', [ctx.params.id]);
    if (!ref) throw notFound('Referral not found');
    if (ref.status === 'rewarded') throw conflict('Referral is already rewarded');
    const bonusReferrer = Number(await getSetting(ctx.db, 'referral_bonus_referrer', 100));
    const bonusReferee = Number(await getSetting(ctx.db, 'referral_bonus_referee', 50));
    const now = new Date().toISOString();

    await ctx.db.transaction(async () => {
      if (bonusReferrer > 0) {
        await applyLoyaltyDelta(ctx.db, {
          userId: ref.referrer_user_id, entryType: 'referral_bonus', pointsDelta: bonusReferrer,
          referenceType: 'referral', referenceId: ref.id, reason: 'Referral reward',
        });
      }
      if (bonusReferee > 0) {
        await applyLoyaltyDelta(ctx.db, {
          userId: ref.referee_user_id, entryType: 'referral_bonus', pointsDelta: bonusReferee,
          referenceType: 'referral', referenceId: ref.id, reason: 'Welcome referral bonus',
        });
      }
      await ctx.db.run(
        "UPDATE referrals SET status = 'rewarded', reward_points_referrer = ?, reward_points_referee = ?, qualified_at = ?, rewarded_at = ? WHERE id = ?",
        [bonusReferrer, bonusReferee, now, now, ref.id]
      );
    });
    sendJson(ctx.res, 200, { referral: await ctx.db.get('SELECT * FROM referrals WHERE id = ?', [ref.id]) });
  });

  // =========================================================
  // Part 32: Customer Profile Preferences, History & Completion
  // =========================================================
  router.get('/api/me/preferences', requireAuth, async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM customer_preferences WHERE user_id = ?', [ctx.user.id]);
    sendJson(ctx.res, 200, {
      preferences: row
        ? {
            preferredLanguage: row.preferred_language,
            dietaryPrefs: parseJsonSafe(row.dietary_prefs_json, []),
            allergies: parseJsonSafe(row.allergies_json, []),
            cuisinePrefs: parseJsonSafe(row.cuisine_prefs_json, []),
            personalizationEnabled: Boolean(row.personalization_enabled),
          }
        : { preferredLanguage: 'en', dietaryPrefs: [], allergies: [], cuisinePrefs: [], personalizationEnabled: true },
    });
  });

  router.put('/api/me/preferences', requireAuth, async (ctx) => {
    const lang = validateEnum(ctx.body.preferredLanguage || 'en', ['en', 'hi', 'ur'], 'preferredLanguage');
    const dietary = Array.isArray(ctx.body.dietaryPrefs) ? ctx.body.dietaryPrefs.map((s) => String(s).slice(0, 40)).slice(0, 20) : [];
    const allergies = Array.isArray(ctx.body.allergies) ? ctx.body.allergies.map((s) => String(s).slice(0, 40)).slice(0, 20) : [];
    const cuisines = Array.isArray(ctx.body.cuisinePrefs) ? ctx.body.cuisinePrefs.map((s) => String(s).slice(0, 40)).slice(0, 20) : [];
    const pers = validateBoolean(ctx.body.personalizationEnabled, true) ? 1 : 0;
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO customer_preferences (user_id, preferred_language, dietary_prefs_json, allergies_json, cuisine_prefs_json, personalization_enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET preferred_language = excluded.preferred_language,
         dietary_prefs_json = excluded.dietary_prefs_json, allergies_json = excluded.allergies_json,
         cuisine_prefs_json = excluded.cuisine_prefs_json, personalization_enabled = excluded.personalization_enabled, updated_at = excluded.updated_at`,
      [ctx.user.id, lang, JSON.stringify(dietary), JSON.stringify(allergies), JSON.stringify(cuisines), pers, now]
    );
    sendJson(ctx.res, 200, { saved: true, preferredLanguage: lang, dietaryPrefs: dietary, allergies, cuisinePrefs: cuisines, personalizationEnabled: Boolean(pers) });
  });

  router.get('/api/me/profile-completion', requireAuth, async (ctx) => {
    const u = await ctx.db.get('SELECT full_name, email, phone, avatar_url, email_verified_at, phone_verified_at FROM users WHERE id = ?', [ctx.user.id]);
    const addrCount = (await ctx.db.get('SELECT COUNT(*) AS c FROM addresses WHERE user_id = ?', [ctx.user.id])).c;
    const prefRow = await ctx.db.get('SELECT user_id FROM customer_preferences WHERE user_id = ?', [ctx.user.id]);
    const checks = [
      { key: 'fullName', done: Boolean(u?.full_name) },
      { key: 'email', done: Boolean(u?.email) },
      { key: 'phone', done: Boolean(u?.phone) },
      { key: 'avatar', done: Boolean(u?.avatar_url) },
      { key: 'verifiedContact', done: Boolean(u?.email_verified_at || u?.phone_verified_at) },
      { key: 'address', done: Number(addrCount) > 0 },
      { key: 'preferences', done: Boolean(prefRow) },
    ];
    const doneCount = checks.filter((c) => c.done).length;
    sendJson(ctx.res, 200, {
      percent: Math.round((doneCount / checks.length) * 100),
      completed: checks.filter((c) => c.done).map((c) => c.key),
      missing: checks.filter((c) => !c.done).map((c) => c.key),
    });
  });

  router.get('/api/me/profile-history', requireAuth, async (ctx) => {
    sendJson(ctx.res, 200, { history: await ctx.db.all('SELECT * FROM profile_change_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', [ctx.user.id]) });
  });

  // =========================================================
  // Part 33: Custom Wishlist Collections & Recently Viewed
  // =========================================================
  router.get('/api/favorites/collections', requireAuth, async (ctx) => {
    const cols = await ctx.db.all('SELECT * FROM favorite_collections WHERE user_id = ? ORDER BY created_at DESC', [ctx.user.id]);
    for (const c of cols) {
      c.items = await ctx.db.all('SELECT target_type, target_id, added_at FROM favorite_collection_items WHERE collection_id = ?', [c.id]);
    }
    sendJson(ctx.res, 200, { collections: cols });
  });

  router.post('/api/favorites/collections', requireAuth, async (ctx) => {
    const name = cleanString(ctx.body.name, { min: 2, max: 60, field: 'name' });
    const id = randomId();
    try {
      await ctx.db.run('INSERT INTO favorite_collections (id, user_id, name) VALUES (?, ?, ?)', [id, ctx.user.id, name]);
    } catch {
      throw conflict(`Collection '${name}' already exists`);
    }
    sendJson(ctx.res, 201, { collection: await ctx.db.get('SELECT * FROM favorite_collections WHERE id = ?', [id]) });
  });

  router.post('/api/favorites/collections/:collectionId/items', requireAuth, async (ctx) => {
    const col = await ctx.db.get('SELECT id FROM favorite_collections WHERE id = ? AND user_id = ?', [ctx.params.collectionId, ctx.user.id]);
    if (!col) throw notFound('Collection not found');
    const targetType = validateEnum(ctx.body.targetType, ['restaurant', 'food_item'], 'targetType');
    const targetId = cleanString(ctx.body.targetId, { min: 1, max: 100, field: 'targetId' });
    await ctx.db.run(
      'INSERT INTO favorite_collection_items (collection_id, target_type, target_id) VALUES (?, ?, ?) ON CONFLICT (collection_id, target_type, target_id) DO NOTHING',
      [col.id, targetType, targetId]
    );
    sendJson(ctx.res, 201, { added: true, collectionId: col.id, targetType, targetId });
  });

  router.delete('/api/favorites/collections/:collectionId', requireAuth, async (ctx) => {
    await ctx.db.run('DELETE FROM favorite_collections WHERE id = ? AND user_id = ?', [ctx.params.collectionId, ctx.user.id]);
    sendJson(ctx.res, 200, { deleted: true });
  });

  router.get('/api/me/recently-viewed', requireAuth, async (ctx) => {
    const items = await ctx.db.all('SELECT target_type, target_id, viewed_at FROM recently_viewed_items WHERE user_id = ? ORDER BY viewed_at DESC LIMIT 30', [ctx.user.id]);
    sendJson(ctx.res, 200, { items });
  });

  router.post('/api/me/recently-viewed', requireAuth, async (ctx) => {
    const targetType = validateEnum(ctx.body.targetType, ['restaurant', 'food_item'], 'targetType');
    const targetId = cleanString(ctx.body.targetId, { min: 1, max: 100, field: 'targetId' });
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO recently_viewed_items (id, user_id, target_type, target_id, viewed_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, target_type, target_id) DO UPDATE SET viewed_at = excluded.viewed_at`,
      [randomId(), ctx.user.id, targetType, targetId, now]
    );
    sendJson(ctx.res, 201, { recorded: true });
  });
}
