import { randomId } from '../utils/crypto.js';
import { getClientIp } from '../utils/http.js';

export async function recordAudit(db, ctx, { action, targetType, targetId = null, metadata = {} }) {
  const actorUserId = ctx?.user?.id || null;
  const actorRole = ctx?.user?.role || 'system';
  const ipAddress = ctx?.req ? getClientIp(ctx.req) : null;
  await db.run(
    `INSERT INTO admin_audit_logs (id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [randomId(), actorUserId, actorRole, action, targetType, targetId, JSON.stringify(metadata), ipAddress]
  );
}
