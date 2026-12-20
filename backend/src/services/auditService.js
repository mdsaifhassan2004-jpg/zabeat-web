import { randomId, sha256Hex } from '../utils/crypto.js';
import { getClientIp } from '../utils/http.js';

export function computeAuditHash({ id, prevHash, actorUserId, actorRole, action, targetType, targetId, metadataJson, ipAddress, requestId }) {
  return sha256Hex(JSON.stringify({
    id,
    prevHash: prevHash || null,
    actorUserId: actorUserId || null,
    actorRole,
    action,
    targetType,
    targetId: targetId || null,
    metadataJson,
    ipAddress: ipAddress || null,
    requestId: requestId || null,
  }));
}

export async function recordAudit(db, ctx, { action, targetType, targetId = null, metadata = {} }) {
  const id = randomId();
  const actorUserId = ctx?.user?.id || null;
  const actorRole = ctx?.user?.role || 'system';
  const ipAddress = ctx?.req ? getClientIp(ctx.req, ctx?.config?.trustProxyHops ?? 0) : null;
  const requestId = ctx?.requestId || null;
  const metadataJson = JSON.stringify(metadata);

  const prevSql = db.dialect === 'postgres'
    ? 'SELECT entry_hash FROM admin_audit_logs WHERE entry_hash IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1'
    : 'SELECT entry_hash FROM admin_audit_logs WHERE entry_hash IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1';
  const prev = await db.get(prevSql);
  const prevHash = prev?.entry_hash || null;

  const entryHash = computeAuditHash({
    id,
    prevHash,
    actorUserId,
    actorRole,
    action,
    targetType,
    targetId,
    metadataJson,
    ipAddress,
    requestId,
  });

  await db.run(
    `INSERT INTO admin_audit_logs (id, actor_user_id, actor_role, action, target_type, target_id, metadata_json, ip_address, request_id, prev_hash, entry_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, actorUserId, actorRole, action, targetType, targetId, metadataJson, ipAddress, requestId, prevHash, entryHash]
  );
  return { id, entryHash };
}
