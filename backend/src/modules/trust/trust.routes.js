import { randomId } from '../../utils/crypto.js';
import { notFound } from '../../utils/errors.js';
import {
  cleanString,
  validateEnum,
  validateNumber,
  validateBoolean,
  parseJsonSafe,
} from '../../utils/validator.js';
import { sendJson, getClientIp } from '../../utils/http.js';
import { requireAuth, requirePermission } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { notifyUser } from '../../services/notificationService.js';

const RETENTION_TABLE_MAP = {
  search_events: { table: 'search_events', col: 'created_at' },
  delivery_locations: { table: 'delivery_locations', col: 'recorded_at' },
  security_events: { table: 'security_events', col: 'created_at' },
  outbox_events: { table: 'outbox_events', col: 'created_at' },
};

async function computeSegmentUserIds(db, segmentKey) {
  const nowMs = Date.now();
  const d30 = new Date(nowMs - 30 * 86_400_000).toISOString();
  const d60 = new Date(nowMs - 60 * 86_400_000).toISOString();

  const customers = await db.all(
    `SELECT u.id, u.created_at,
            COUNT(CASE WHEN o.status != 'cancelled' THEN 1 END) AS order_count,
            MAX(CASE WHEN o.status != 'cancelled' THEN o.created_at END) AS last_order_at
     FROM users u
     JOIN roles r ON r.id = u.role_id
     LEFT JOIN orders o ON o.customer_user_id = u.id
     WHERE r.name = 'customer' AND u.is_active = 1
     GROUP BY u.id, u.created_at`
  );

  const ids = [];
  for (const c of customers) {
    const cnt = Number(c.order_count || 0);
    const last = c.last_order_at ? String(c.last_order_at) : null;
    if (segmentKey === 'no_order_yet' && cnt === 0) ids.push(c.id);
    else if (segmentKey === 'new_users' && String(c.created_at) >= d30) ids.push(c.id);
    else if (segmentKey === 'repeat_customers' && cnt >= 2) ids.push(c.id);
    else if (segmentKey === 'at_risk_30d' && last && last < d30 && last >= d60) ids.push(c.id);
    else if (segmentKey === 'churned_60d' && last && last < d60) ids.push(c.id);
  }
  return ids;
}

export function registerTrustRoutes(router) {
  // =========================================================
  // Part 42: Customer Devices & Security Event Log
  // =========================================================
  router.get('/api/me/devices', requireAuth, async (ctx) => {
    const devices = await ctx.db.all(
      'SELECT id, device_fingerprint, device_name, platform, is_trusted, last_ip, last_seen_at, revoked_at, created_at FROM customer_devices WHERE user_id = ? ORDER BY last_seen_at DESC',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, { devices });
  });

  router.post('/api/me/devices', requireAuth, async (ctx) => {
    const fp = cleanString(ctx.body.deviceFingerprint, { min: 6, max: 160, field: 'deviceFingerprint' });
    const name = cleanString(ctx.body.deviceName || 'Unnamed Device', { min: 1, max: 120 });
    const platform = validateEnum(ctx.body.platform || 'android', ['android', 'ios', 'web', 'windows', 'other'], 'platform');
    const now = new Date().toISOString();
    const ip = getClientIp(ctx.req, ctx.config?.trustProxyHops ?? 0);
    await ctx.db.run(
      `INSERT INTO customer_devices (id, user_id, device_fingerprint, device_name, platform, is_trusted, last_ip, last_seen_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL)
       ON CONFLICT(user_id, device_fingerprint) DO UPDATE SET device_name = excluded.device_name, platform = excluded.platform,
         last_ip = excluded.last_ip, last_seen_at = excluded.last_seen_at, revoked_at = NULL`,
      [randomId(), ctx.user.id, fp, name, platform, ip, now]
    );
    await ctx.db.run(
      'INSERT INTO security_events (id, user_id, event_type, ip_address, user_agent, details_json) VALUES (?, ?, ?, ?, ?, ?)',
      [randomId(), ctx.user.id, 'device.registered', ip, String(ctx.req.headers['user-agent'] || '').slice(0, 200), JSON.stringify({ platform, deviceName: name })]
    );
    const device = await ctx.db.get('SELECT * FROM customer_devices WHERE user_id = ? AND device_fingerprint = ?', [ctx.user.id, fp]);
    sendJson(ctx.res, 201, { device });
  });

  router.patch('/api/me/devices/:id/trust', requireAuth, async (ctx) => {
    const dev = await ctx.db.get('SELECT id FROM customer_devices WHERE id = ? AND user_id = ?', [ctx.params.id, ctx.user.id]);
    if (!dev) throw notFound('Device not found');
    const trusted = validateBoolean(ctx.body.isTrusted, true) ? 1 : 0;
    await ctx.db.run('UPDATE customer_devices SET is_trusted = ? WHERE id = ?', [trusted, dev.id]);
    sendJson(ctx.res, 200, { deviceId: dev.id, isTrusted: Boolean(trusted) });
  });

  router.delete('/api/me/devices/:id', requireAuth, async (ctx) => {
    const now = new Date().toISOString();
    const res = await ctx.db.run(
      'UPDATE customer_devices SET revoked_at = ?, is_trusted = 0 WHERE id = ? AND user_id = ?',
      [now, ctx.params.id, ctx.user.id]
    );
    if (res.changes === 0) throw notFound('Device not found');
    await ctx.db.run(
      'INSERT INTO security_events (id, user_id, event_type, ip_address, details_json) VALUES (?, ?, ?, ?, ?)',
      [randomId(), ctx.user.id, 'device.revoked', getClientIp(ctx.req, ctx.config?.trustProxyHops ?? 0), JSON.stringify({ deviceId: ctx.params.id })]
    );
    sendJson(ctx.res, 200, { revoked: true });
  });

  router.get('/api/me/security-events', requireAuth, async (ctx) => {
    const events = (await ctx.db.all(
      'SELECT id, event_type, ip_address, user_agent, details_json, created_at FROM security_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [ctx.user.id]
    )).map((e) => ({ ...e, details: parseJsonSafe(e.details_json, {}) }));
    sendJson(ctx.res, 200, { events });
  });

  // =========================================================
  // Part 43: Data Retention Policies & Dry-Run Preview
  // =========================================================
  router.get('/api/admin/privacy/retention-policies', requirePermission('settings.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { policies: await ctx.db.all('SELECT * FROM data_retention_policies ORDER BY domain_key ASC') });
  });

  router.put('/api/admin/privacy/retention-policies/:domainKey', requirePermission('settings.manage'), async (ctx) => {
    const existing = await ctx.db.get('SELECT * FROM data_retention_policies WHERE domain_key = ?', [ctx.params.domainKey]);
    if (!existing) throw notFound('Retention policy not found');
    const days = validateNumber(ctx.body.retentionDays, { min: 7, max: 3650, integer: true, field: 'retentionDays' });
    const mode = ctx.body.actionMode
      ? validateEnum(ctx.body.actionMode, ['archive_or_purge', 'anonymize', 'retain_legal'], 'actionMode')
      : existing.action_mode;
    const now = new Date().toISOString();
    await ctx.db.run(
      'UPDATE data_retention_policies SET retention_days = ?, action_mode = ?, updated_by = ?, updated_at = ? WHERE domain_key = ?',
      [days, mode, ctx.user.id, now, existing.domain_key]
    );
    await recordAudit(ctx.db, ctx, { action: 'privacy.retention_updated', targetType: 'retention_policy', targetId: existing.domain_key, metadata: { retentionDays: days, actionMode: mode } });
    sendJson(ctx.res, 200, { policy: await ctx.db.get('SELECT * FROM data_retention_policies WHERE domain_key = ?', [existing.domain_key]) });
  });

  router.get('/api/admin/privacy/retention/preview', requirePermission('settings.manage'), async (ctx) => {
    const policies = await ctx.db.all('SELECT * FROM data_retention_policies ORDER BY domain_key ASC');
    const preview = [];
    for (const p of policies) {
      const target = RETENTION_TABLE_MAP[p.domain_key];
      if (!target || p.action_mode === 'retain_legal') {
        preview.push({ domainKey: p.domain_key, actionMode: p.action_mode, retentionDays: p.retention_days, eligibleRows: 0 });
        continue;
      }
      const cutoff = new Date(Date.now() - Number(p.retention_days) * 86_400_000).toISOString();
      const cnt = (await ctx.db.get(`SELECT COUNT(*) AS c FROM ${target.table} WHERE ${target.col} < ?`, [cutoff])).c;
      preview.push({ domainKey: p.domain_key, actionMode: p.action_mode, retentionDays: p.retention_days, cutoff, eligibleRows: Number(cnt || 0) });
    }
    sendJson(ctx.res, 200, { preview });
  });

  // =========================================================
  // Part 44: Fraud Risk Evaluation & Alerts
  // =========================================================
  router.post('/api/admin/trust/evaluate/:userId', requirePermission('customers.manage'), async (ctx) => {
    const u = await ctx.db.get('SELECT id, failed_login_attempts, locked_until FROM users WHERE id = ?', [ctx.params.userId]);
    if (!u) throw notFound('User not found');

    const cancelled = (await ctx.db.get("SELECT COUNT(*) AS c FROM orders WHERE customer_user_id = ? AND status = 'cancelled'", [u.id])).c;
    const disputes = (await ctx.db.get('SELECT COUNT(*) AS c FROM support_disputes WHERE raised_by_user_id = ?', [u.id])).c;
    const failedPayments = (await ctx.db.get("SELECT COUNT(*) AS c FROM payments WHERE customer_user_id = ? AND status = 'failed'", [u.id])).c;

    let score = 0;
    const flags = [];
    if (Number(u.failed_login_attempts || 0) >= 3) { score += 20; flags.push('REPEATED_FAILED_LOGINS'); }
    if (u.locked_until && new Date(u.locked_until).getTime() > Date.now()) { score += 25; flags.push('ACCOUNT_LOCKED'); }
    if (Number(cancelled) >= 3) { score += 25; flags.push('HIGH_CANCELLATION_COUNT'); }
    if (Number(disputes) >= 2) { score += 20; flags.push('MULTIPLE_DISPUTES'); }
    if (Number(failedPayments) >= 3) { score += 20; flags.push('REPEATED_PAYMENT_FAILURES'); }
    score = Math.min(100, score);

    const riskLevel = score >= 80 ? 'blocked' : score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
    const now = new Date().toISOString();
    await ctx.db.run(
      `INSERT INTO risk_profiles (user_id, risk_score, risk_level, flags_json, evaluated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET risk_score = excluded.risk_score, risk_level = excluded.risk_level,
         flags_json = excluded.flags_json, evaluated_at = excluded.evaluated_at`,
      [u.id, score, riskLevel, JSON.stringify(flags), now]
    );

    let alert = null;
    if (score >= 40) {
      const aid = randomId();
      const sev = score >= 80 ? 'critical' : score >= 50 ? 'high' : 'medium';
      await ctx.db.run(
        `INSERT INTO fraud_alerts (id, user_id, entity_type, entity_id, rule_code, severity, details_json, status)
         VALUES (?, ?, 'user', ?, 'RISK_SCORE_THRESHOLD', ?, ?, 'open')`,
        [aid, u.id, u.id, sev, JSON.stringify({ score, flags })]
      );
      alert = await ctx.db.get('SELECT * FROM fraud_alerts WHERE id = ?', [aid]);
    }
    sendJson(ctx.res, 200, { riskProfile: { userId: u.id, riskScore: score, riskLevel, flags, evaluatedAt: now }, alert });
  });

  router.get('/api/admin/trust/risk-profiles', requirePermission('customers.manage'), async (ctx) => {
    const profiles = (await ctx.db.all('SELECT * FROM risk_profiles ORDER BY risk_score DESC LIMIT 100')).map((p) => ({
      ...p,
      flags: parseJsonSafe(p.flags_json, []),
    }));
    sendJson(ctx.res, 200, { profiles });
  });

  router.get('/api/admin/trust/alerts', requirePermission('customers.manage'), async (ctx) => {
    const where = ['1=1'];
    const params = [];
    if (ctx.query.status) { where.push('status = ?'); params.push(String(ctx.query.status)); }
    const alerts = (await ctx.db.all(`SELECT * FROM fraud_alerts WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 100`, params))
      .map((a) => ({ ...a, details: parseJsonSafe(a.details_json, {}) }));
    sendJson(ctx.res, 200, { alerts });
  });

  router.patch('/api/admin/trust/alerts/:id', requirePermission('customers.manage'), async (ctx) => {
    const row = await ctx.db.get('SELECT * FROM fraud_alerts WHERE id = ?', [ctx.params.id]);
    if (!row) throw notFound('Fraud alert not found');
    const status = validateEnum(ctx.body.status, ['reviewing', 'confirmed_fraud', 'dismissed'], 'status');
    const notes = cleanString(ctx.body.resolutionNotes || '', { max: 500 });
    const resolved = status === 'confirmed_fraud' || status === 'dismissed';
    await ctx.db.run(
      'UPDATE fraud_alerts SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = ? WHERE id = ?',
      [status, notes, ctx.user.id, resolved ? new Date().toISOString() : null, row.id]
    );
    await recordAudit(ctx.db, ctx, { action: `fraud_alert.${status}`, targetType: 'fraud_alert', targetId: row.id, metadata: { userId: row.user_id } });
    sendJson(ctx.res, 200, { alert: await ctx.db.get('SELECT * FROM fraud_alerts WHERE id = ?', [row.id]) });
  });

  // =========================================================
  // Part 45: Lifecycle Segments & Retention Campaigns
  // =========================================================
  router.get('/api/admin/lifecycle/segments', requirePermission('marketing.manage'), async (ctx) => {
    const keys = ['no_order_yet', 'new_users', 'repeat_customers', 'at_risk_30d', 'churned_60d'];
    const segments = [];
    for (const k of keys) {
      const ids = await computeSegmentUserIds(ctx.db, k);
      segments.push({ segmentKey: k, count: ids.length });
    }
    sendJson(ctx.res, 200, { segments });
  });

  router.get('/api/admin/lifecycle/campaigns', requirePermission('marketing.manage'), async (ctx) => {
    sendJson(ctx.res, 200, { campaigns: await ctx.db.all('SELECT * FROM lifecycle_campaigns ORDER BY created_at DESC LIMIT 100') });
  });

  router.post('/api/admin/lifecycle/campaigns', requirePermission('marketing.manage'), async (ctx) => {
    const name = cleanString(ctx.body.name, { min: 2, max: 120, field: 'name' });
    const segmentKey = validateEnum(ctx.body.segmentKey, ['no_order_yet', 'new_users', 'repeat_customers', 'at_risk_30d', 'churned_60d'], 'segmentKey');
    const title = cleanString(ctx.body.title, { min: 2, max: 120, field: 'title' });
    const messageBody = cleanString(ctx.body.messageBody, { min: 5, max: 600, field: 'messageBody' });
    const id = randomId();
    await ctx.db.run(
      `INSERT INTO lifecycle_campaigns (id, name, segment_key, title, message_body, status, created_by)
       VALUES (?, ?, ?, ?, ?, 'draft', ?)`,
      [id, name, segmentKey, title, messageBody, ctx.user.id]
    );
    sendJson(ctx.res, 201, { campaign: await ctx.db.get('SELECT * FROM lifecycle_campaigns WHERE id = ?', [id]) });
  });

  router.post('/api/admin/lifecycle/campaigns/:id/run', requirePermission('marketing.manage'), async (ctx) => {
    const camp = await ctx.db.get('SELECT * FROM lifecycle_campaigns WHERE id = ?', [ctx.params.id]);
    if (!camp) throw notFound('Lifecycle campaign not found');
    const userIds = await computeSegmentUserIds(ctx.db, camp.segment_key);
    let sent = 0;
    for (const uid of userIds) {
      const r = await notifyUser(ctx.db, ctx.providers, {
        userId: uid,
        title: camp.title,
        body: camp.message_body,
        eventType: 'promotion_lifecycle',
        referenceType: 'lifecycle_campaign',
        referenceId: camp.id,
      });
      if (r.id) sent++;
    }
    const now = new Date().toISOString();
    await ctx.db.run(
      "UPDATE lifecycle_campaigns SET status = 'completed', last_sent_count = ?, last_run_at = ? WHERE id = ?",
      [sent, now, camp.id]
    );
    sendJson(ctx.res, 200, { sent, audienceSize: userIds.length, completedAt: now });
  });
}
