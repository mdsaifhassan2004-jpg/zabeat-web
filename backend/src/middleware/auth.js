import { unauthorized, forbidden } from '../utils/errors.js';
import { verifyJwt } from '../utils/crypto.js';

async function loadUserAuth(db, userId) {
  const user = await db.get(
    `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.role_id, r.name AS role_name,
            u.avatar_url, u.email_verified_at, u.phone_verified_at
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?`,
    [userId]
  );
  if (!user || !user.is_active) return null;
  const perms = (await db.all(
    `SELECT p.code
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = ?`,
    [user.role_id]
  )).map((p) => p.code);

  return {
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    phone: user.phone,
    roleId: user.role_id,
    role: user.role_name,
    permissions: perms,
    avatarUrl: user.avatar_url,
    emailVerified: Boolean(user.email_verified_at),
    phoneVerified: Boolean(user.phone_verified_at),
  };
}

function extractBearer(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  return token.trim();
}

export async function optionalAuth(ctx) {
  const token = extractBearer(ctx.req);
  if (!token) {
    ctx.user = null;
    return;
  }
  const payload = verifyJwt(token, ctx.config.jwtSecret, { issuer: ctx.config.jwtIssuer });
  if (!payload || payload.typ !== 'access' || !payload.sub) {
    ctx.user = null;
    return;
  }
  ctx.user = await loadUserAuth(ctx.db, payload.sub);
}

export async function requireAuth(ctx) {
  const token = extractBearer(ctx.req);
  if (!token) throw unauthorized('Missing Bearer authorization token');
  const payload = verifyJwt(token, ctx.config.jwtSecret, { issuer: ctx.config.jwtIssuer });
  if (!payload || payload.typ !== 'access' || !payload.sub) {
    throw unauthorized('Invalid or expired access token', 'TOKEN_INVALID');
  }
  const user = await loadUserAuth(ctx.db, payload.sub);
  if (!user) throw unauthorized('Account inactive or no longer exists', 'ACCOUNT_INACTIVE');
  ctx.user = user;
}

export function requireRoles(...allowedRoles) {
  return async (ctx) => {
    await requireAuth(ctx);
    if (!allowedRoles.includes(ctx.user.role)) {
      throw forbidden(`This endpoint requires one of roles: ${allowedRoles.join(', ')}`);
    }
  };
}

export function requirePermission(permissionCode) {
  return async (ctx) => {
    await requireAuth(ctx);
    if (ctx.user.role === 'super_admin') return;
    if (!ctx.user.permissions.includes(permissionCode)) {
      throw forbidden(`Missing required permission: ${permissionCode}`);
    }
  };
}
