import {
  randomId,
  randomToken,
  sha256Hex,
  hashPassword,
  verifyPassword,
  signJwt,
  generateNumericOtp,
  constantTimeEqualString,
} from '../../utils/crypto.js';
import { badRequest, unauthorized, conflict, notFound, tooManyRequests } from '../../utils/errors.js';
import {
  cleanString,
  validateEmail,
  validatePhone,
  validatePassword,
  validateEnum,
  optionalString,
} from '../../utils/validator.js';
import { sendJson, getClientIp } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { recordAudit } from '../../services/auditService.js';
import { notifyUser } from '../../services/notificationService.js';

const SELF_REGISTER_ROLES = {
  customer: 'role_customer',
  restaurant_owner: 'role_restaurant_owner',
  delivery_partner: 'role_delivery_partner',
};

async function issueTokenPair(db, config, user, req, fixedExpiresAtIso = null) {
  const nowMs = Date.now();
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  const maxAccessTtl = isAdmin ? config.adminAccessTokenTtlSeconds : config.accessTokenTtlSeconds;
  const maxRefreshTtl = isAdmin ? config.adminRefreshTokenTtlSeconds : config.refreshTokenTtlSeconds;
  const hardExpiryMs = fixedExpiresAtIso
    ? new Date(fixedExpiresAtIso).getTime()
    : nowMs + maxRefreshTtl * 1000;
  const remainingSec = Math.max(1, Math.floor((hardExpiryMs - nowMs) / 1000));
  const accessTtl = Math.min(maxAccessTtl, remainingSec);
  const expiresAt = new Date(hardExpiryMs).toISOString();

  const accessToken = signJwt(
    { sub: user.id, role: user.role, typ: 'access' },
    config.jwtSecret,
    { issuer: config.jwtIssuer, expiresInSeconds: accessTtl }
  );
  const rawRefresh = randomToken(48);
  const refreshHash = sha256Hex(rawRefresh);

  await db.run(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [randomId(), user.id, refreshHash, String(req.headers['user-agent'] || '').slice(0, 250), getClientIp(req, config?.trustProxyHops ?? 0), expiresAt]
  );

  return {
    accessToken,
    refreshToken: rawRefresh,
    tokenType: 'Bearer',
    expiresIn: accessTtl,
    sessionExpiresAt: expiresAt,
  };
}

async function serializeUser(db, userId) {
  const u = await db.get(
    `SELECT u.id, u.full_name, u.email, u.phone, u.avatar_url, u.is_active,
            u.email_verified_at, u.phone_verified_at, u.last_login_at, u.created_at,
            u.role_id, r.name AS role
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = ?`,
    [userId]
  );
  if (!u) return null;
  const permissions = (await db.all(
    `SELECT p.code FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = ?`,
    [u.role_id]
  )).map((p) => p.code);
  return {
    id: u.id,
    fullName: u.full_name,
    email: u.email,
    phone: u.phone,
    role: u.role,
    permissions,
    avatarUrl: u.avatar_url,
    isActive: Boolean(u.is_active),
    emailVerified: Boolean(u.email_verified_at),
    phoneVerified: Boolean(u.phone_verified_at),
    lastLoginAt: u.last_login_at,
    createdAt: u.created_at,
  };
}

export function registerAuthRoutes(router, { authLimiter, otpLimiter }) {
  // POST /api/auth/register
  router.post('/api/auth/register', authLimiter, async (ctx) => {
    const { body, db, config, providers, req, res } = ctx;
    const fullName = cleanString(body.fullName, { min: 2, max: 120, field: 'fullName' });
    const email = validateEmail(body.email, { required: false });
    const phone = validatePhone(body.phone, { required: true });
    const password = validatePassword(body.password);
    // Explicitly prevent privilege escalation: self-registration cannot assign admin/super_admin.
    const roleName = validateEnum(body.role || 'customer', Object.keys(SELF_REGISTER_ROLES), 'role');
    const roleId = SELF_REGISTER_ROLES[roleName];

    if (email && await db.get('SELECT id FROM users WHERE email = ?', [email])) {
      throw conflict('An account with this email already exists', 'EMAIL_EXISTS');
    }
    if (phone && await db.get('SELECT id FROM users WHERE phone = ?', [phone])) {
      throw conflict('An account with this phone number already exists', 'PHONE_EXISTS');
    }

    const userId = randomId();
    const passwordHash = hashPassword(password, config.scryptCost);

    await db.transaction(async () => {
      await db.run(
        `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [userId, fullName, email, phone, passwordHash, roleId]
      );
      if (roleName === 'customer') {
        await db.run('INSERT INTO customer_profiles (user_id) VALUES (?)', [userId]);
        await db.run('INSERT INTO carts (id, user_id) VALUES (?, ?)', [randomId(), userId]);
      }
      // Part 46: Lightweight acquisition attribution capture (optional fields only)
      const utmSource = optionalString(body.utmSource, { max: 80 });
      const utmMedium = optionalString(body.utmMedium, { max: 80 });
      const utmCampaign = optionalString(body.utmCampaign, { max: 120 });
      const referralCode = optionalString(body.referralCode, { max: 60 });
      const channel = utmSource || (referralCode ? 'referral' : 'direct');
      await db.run(
        `INSERT INTO acquisition_events (id, user_id, channel, utm_source, utm_medium, utm_campaign, referral_code)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [randomId(), userId, channel, utmSource, utmMedium, utmCampaign, referralCode]
      );
      await recordAudit(db, { req, config, requestId: ctx.requestId, user: { id: userId, role: roleName } }, {
        action: 'auth.registered',
        targetType: 'user',
        targetId: userId,
        metadata: { role: roleName, channel },
      });
    });

    await notifyUser(db, providers, {
      userId,
      title: 'Welcome to Zabeat',
      body: roleName === 'customer'
        ? 'Your account is ready. Browse verified restaurants and enjoy great halal meals.'
        : roleName === 'restaurant_owner'
          ? 'Your restaurant owner account is created. Submit your restaurant and halal verification documents for admin review.'
          : 'Your delivery partner account is created. Submit your vehicle and license details for approval.',
      eventType: 'registration',
      referenceType: 'user',
      referenceId: userId,
    });

    const user = await serializeUser(db, userId);
    const tokens = await issueTokenPair(db, config, user, req);
    sendJson(res, 201, { user, tokens });
  });

  // POST /api/auth/login (supports email or phone)
  router.post('/api/auth/login', authLimiter, async (ctx) => {
    const { body, db, config, req, res } = ctx;
    const identifier = cleanString(body.identifier || body.email || body.phone, { min: 3, max: 254, field: 'identifier' });
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password) throw badRequest('Password is required');

    const normalizedEmail = identifier.includes('@') ? identifier.toLowerCase() : null;
    const normalizedPhone = !normalizedEmail ? identifier.replace(/[\s()-]/g, '') : null;

    const row = normalizedEmail
      ? await db.get('SELECT * FROM users WHERE email = ?', [normalizedEmail])
      : await db.get('SELECT * FROM users WHERE phone = ?', [normalizedPhone]);

    const nowMs = Date.now();
    if (row && row.locked_until && new Date(row.locked_until).getTime() > nowMs) {
      const retryMinutes = Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - nowMs) / 60_000));
      throw tooManyRequests(`Account temporarily locked due to repeated failed logins. Try again in ${retryMinutes} minute(s).`);
    }

    if (!row || !verifyPassword(password, row.password_hash)) {
      if (row) {
        const nextAttempts = Number(row.failed_login_attempts || 0) + 1;
        const maxAttempts = config.loginLockoutMaxAttempts || 5;
        const lockMinutes = config.loginLockoutMinutes || 15;
        const lockedUntil = nextAttempts >= maxAttempts
          ? new Date(nowMs + lockMinutes * 60_000).toISOString()
          : null;
        await db.run(
          'UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?',
          [nextAttempts, lockedUntil, new Date(nowMs).toISOString(), row.id]
        );
        await recordAudit(db, { req, config, requestId: ctx.requestId, user: { id: row.id, role: 'unknown' } }, {
          action: lockedUntil ? 'auth.account_locked' : 'auth.login_failed',
          targetType: 'user',
          targetId: row.id,
          metadata: { attempts: nextAttempts, locked: Boolean(lockedUntil) },
        });
      }
      throw unauthorized('Invalid credentials', 'INVALID_CREDENTIALS');
    }
    if (!row.is_active) {
      throw unauthorized('This account has been deactivated. Contact support.', 'ACCOUNT_DEACTIVATED');
    }

    const now = new Date(nowMs).toISOString();
    await db.run(
      'UPDATE users SET last_login_at = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
      [now, now, row.id]
    );

    const user = await serializeUser(db, row.id);
    const tokens = await issueTokenPair(db, config, user, req);
    sendJson(res, 200, { user, tokens });
  });

  // POST /api/auth/otp/request
  router.post('/api/auth/otp/request', otpLimiter, async (ctx) => {
    const { body, db, config, providers, res } = ctx;
    const purpose = validateEnum(body.purpose, ['phone_verify', 'email_verify', 'login', 'password_reset'], 'purpose');
    const rawDest = cleanString(body.destination, { min: 5, max: 254, field: 'destination' });
    const destination = rawDest.includes('@') ? validateEmail(rawDest, { required: true }) : validatePhone(rawDest, { required: true });

    const user = destination.includes('@')
      ? await db.get('SELECT id FROM users WHERE email = ?', [destination])
      : await db.get('SELECT id FROM users WHERE phone = ?', [destination]);

    const otpTtl = purpose === 'password_reset'
      ? config.sms.passwordResetOtpTtlSeconds
      : config.sms.otpTtlSeconds;

    // Never reveal whether account exists for password_reset/login.
    if (user || purpose === 'phone_verify' || purpose === 'email_verify') {
      const code = generateNumericOtp(6);
      const codeHash = sha256Hex(`${destination}:${purpose}:${code}:${config.jwtSecret}`);
      const expiresAt = new Date(Date.now() + otpTtl * 1000).toISOString();

      await db.run(
        `INSERT INTO otp_codes (id, user_id, destination, purpose, code_hash, max_attempts, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [randomId(), user?.id || null, destination, purpose, codeHash, config.sms.otpMaxAttempts, expiresAt]
      );

      if (destination.includes('@') && providers.email) {
        await providers.email.sendOtp({ destination, code, purpose });
      } else {
        await providers.sms.sendOtp({ destination, code, purpose });
      }
    }

    sendJson(res, 200, {
      message: 'If the destination is eligible, a verification code has been dispatched.',
      expiresInSeconds: otpTtl,
      smsProviderConfigured: providers.sms.isConfigured ? providers.sms.isConfigured() : config.sms.provider !== 'unconfigured',
      emailProviderConfigured: providers.email?.isConfigured ? providers.email.isConfigured() : false,
    });
  });

  // POST /api/auth/otp/verify
  router.post('/api/auth/otp/verify', otpLimiter, async (ctx) => {
    const { body, db, config, req, res } = ctx;
    const purpose = validateEnum(body.purpose, ['phone_verify', 'email_verify', 'login'], 'purpose');
    const rawDest = cleanString(body.destination, { min: 5, max: 254, field: 'destination' });
    const destination = rawDest.includes('@') ? validateEmail(rawDest, { required: true }) : validatePhone(rawDest, { required: true });
    const code = cleanString(body.code, { min: 6, max: 6, field: 'code' });

    const otpRow = await db.get(
      `SELECT * FROM otp_codes
       WHERE destination = ? AND purpose = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [destination, purpose]
    );
    if (!otpRow) throw badRequest('No active OTP found for this destination', 'OTP_NOT_FOUND');
    if (otpRow.attempts >= otpRow.max_attempts) throw tooManyRequests('Maximum OTP verification attempts exceeded.');
    if (new Date(otpRow.expires_at).getTime() <= Date.now()) throw badRequest('OTP has expired', 'OTP_EXPIRED');

    const candidateHash = sha256Hex(`${destination}:${purpose}:${code}:${config.jwtSecret}`);
    if (!constantTimeEqualString(candidateHash, otpRow.code_hash)) {
      await db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', [otpRow.id]);
      throw badRequest('Invalid OTP code', 'OTP_INVALID');
    }

    const now = new Date().toISOString();
    await db.run('UPDATE otp_codes SET consumed_at = ? WHERE id = ?', [now, otpRow.id]);

    if (purpose === 'phone_verify' && otpRow.user_id) {
      await db.run('UPDATE users SET phone_verified_at = ?, updated_at = ? WHERE id = ?', [now, now, otpRow.user_id]);
    } else if (purpose === 'email_verify' && otpRow.user_id) {
      await db.run('UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?', [now, now, otpRow.user_id]);
    }

    if (purpose === 'login') {
      if (!otpRow.user_id) throw unauthorized('Account not found');
      const user = await serializeUser(db, otpRow.user_id);
      if (!user || !user.isActive) throw unauthorized('Account inactive');
      const tokens = await issueTokenPair(db, config, user, req);
      sendJson(res, 200, { verified: true, user, tokens });
      return;
    }

    sendJson(res, 200, { verified: true });
  });

  // POST /api/auth/password/forgot
  router.post('/api/auth/password/forgot', otpLimiter, async (ctx) => {
    const { body, db, config, providers, res } = ctx;
    const rawDest = cleanString(body.destination || body.email || body.phone, { min: 5, max: 254, field: 'destination' });
    const destination = rawDest.includes('@') ? validateEmail(rawDest, { required: true }) : validatePhone(rawDest, { required: true });
    const user = destination.includes('@')
      ? await db.get('SELECT id FROM users WHERE email = ?', [destination])
      : await db.get('SELECT id FROM users WHERE phone = ?', [destination]);

    const resetTtlSeconds = config.sms.passwordResetOtpTtlSeconds;
    if (user) {
      const code = generateNumericOtp(6);
      const codeHash = sha256Hex(`${destination}:password_reset:${code}:${config.jwtSecret}`);
      const expiresAt = new Date(Date.now() + resetTtlSeconds * 1000).toISOString();
      await db.run(
        `INSERT INTO otp_codes (id, user_id, destination, purpose, code_hash, max_attempts, expires_at)
         VALUES (?, ?, ?, 'password_reset', ?, ?, ?)`,
        [randomId(), user.id, destination, codeHash, config.sms.otpMaxAttempts, expiresAt]
      );
      if (destination.includes('@') && providers.email) {
        await providers.email.sendOtp({ destination, code, purpose: 'password_reset' });
      } else {
        await providers.sms.sendOtp({ destination, code, purpose: 'password_reset' });
      }
    }

    sendJson(res, 200, {
      message: 'If an account matches that contact, a password reset code has been sent.',
      expiresInSeconds: resetTtlSeconds,
    });
  });

  // POST /api/auth/password/reset
  router.post('/api/auth/password/reset', otpLimiter, async (ctx) => {
    const { body, db, config, res } = ctx;
    const rawDest = cleanString(body.destination || body.email || body.phone, { min: 5, max: 254, field: 'destination' });
    const destination = rawDest.includes('@') ? validateEmail(rawDest, { required: true }) : validatePhone(rawDest, { required: true });
    const code = cleanString(body.code, { min: 6, max: 6, field: 'code' });
    const newPassword = validatePassword(body.newPassword, 'newPassword');

    const otpRow = await db.get(
      `SELECT * FROM otp_codes
       WHERE destination = ? AND purpose = 'password_reset' AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [destination]
    );
    if (!otpRow || !otpRow.user_id) throw badRequest('Invalid or expired reset code', 'OTP_INVALID');
    if (otpRow.attempts >= otpRow.max_attempts) throw tooManyRequests('Too many invalid attempts.');
    if (new Date(otpRow.expires_at).getTime() <= Date.now()) throw badRequest('Reset code expired', 'OTP_EXPIRED');

    const candidateHash = sha256Hex(`${destination}:password_reset:${code}:${config.jwtSecret}`);
    if (!constantTimeEqualString(candidateHash, otpRow.code_hash)) {
      await db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', [otpRow.id]);
      throw badRequest('Invalid reset code', 'OTP_INVALID');
    }

    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.run('UPDATE otp_codes SET consumed_at = ? WHERE id = ?', [now, otpRow.id]);
      await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        hashPassword(newPassword, config.scryptCost),
        now,
        otpRow.user_id,
      ]);
      // Revoke all existing sessions on password reset.
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, otpRow.user_id]);
    });

    sendJson(res, 200, { message: 'Password updated. Please sign in with your new password.' });
  });

  // POST /api/auth/password/change — requires current password + email/phone OTP verification
  router.post('/api/auth/password/change', requireAuth, authLimiter, async (ctx) => {
    const { body, db, config, req, res, user } = ctx;
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    if (!currentPassword) throw badRequest('Current password is required');
    const newPassword = validatePassword(body.newPassword, 'newPassword');
    if (currentPassword === newPassword) {
      throw badRequest('New password must be different from current password', 'PASSWORD_UNCHANGED');
    }

    const rawDest = cleanString(body.destination || body.email || body.phone, { min: 5, max: 254, field: 'destination' });
    const destination = rawDest.includes('@')
      ? validateEmail(rawDest, { required: true })
      : validatePhone(rawDest, { required: true });
    const otpCode = cleanString(body.otpCode || body.code, { min: 6, max: 6, field: 'otpCode' });

    const row = await db.get('SELECT id, email, phone, password_hash FROM users WHERE id = ?', [user.id]);
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      throw unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
    }

    const matchesEmail = destination.includes('@') && row.email && row.email.toLowerCase() === destination.toLowerCase();
    const matchesPhone = !destination.includes('@') && row.phone && row.phone === destination;
    if (!matchesEmail && !matchesPhone) {
      throw badRequest('OTP destination must match your registered email or phone number', 'OTP_DESTINATION_MISMATCH');
    }

    const otpRow = await db.get(
      `SELECT * FROM otp_codes
       WHERE user_id = ? AND destination = ? AND purpose = 'password_reset' AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [user.id, destination]
    );
    if (!otpRow) throw badRequest('Please request an email or phone OTP first', 'OTP_REQUIRED');
    if (otpRow.attempts >= otpRow.max_attempts) throw tooManyRequests('Maximum OTP verification attempts exceeded.');
    if (new Date(otpRow.expires_at).getTime() <= Date.now()) throw badRequest('OTP has expired', 'OTP_EXPIRED');

    const candidateHash = sha256Hex(`${destination}:password_reset:${otpCode}:${config.jwtSecret}`);
    if (!constantTimeEqualString(candidateHash, otpRow.code_hash)) {
      await db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', [otpRow.id]);
      throw badRequest('Invalid OTP code', 'OTP_INVALID');
    }

    const now = new Date().toISOString();
    await db.transaction(async () => {
      await db.run('UPDATE otp_codes SET consumed_at = ? WHERE id = ?', [now, otpRow.id]);
      await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
        hashPassword(newPassword, config.scryptCost),
        now,
        user.id,
      ]);
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, user.id]);
      await recordAudit(db, ctx, {
        action: 'auth.password_changed',
        targetType: 'user',
        targetId: user.id,
        metadata: { viaOtpChannel: destination.includes('@') ? 'email' : 'phone' },
      });
    });

    const freshUser = await serializeUser(db, user.id);
    const tokens = await issueTokenPair(db, config, freshUser, req);
    sendJson(res, 200, { message: 'Password changed successfully.', user: freshUser, tokens });
  });

  // POST /api/auth/refresh
  router.post('/api/auth/refresh', authLimiter, async (ctx) => {
    const { body, db, config, req, res } = ctx;
    const rawRefresh = cleanString(body.refreshToken, { min: 16, max: 256, field: 'refreshToken' });
    const hash = sha256Hex(rawRefresh);
    const tokenRow = await db.get('SELECT * FROM refresh_tokens WHERE token_hash = ?', [hash]);
    if (!tokenRow || tokenRow.revoked_at || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      throw unauthorized('Refresh token invalid or expired', 'REFRESH_INVALID');
    }

    const user = await serializeUser(db, tokenRow.user_id);
    if (!user || !user.isActive) throw unauthorized('Account inactive');

    // Rotate refresh token without extending past the original 10-minute session cap.
    await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), tokenRow.id]);
    const tokens = await issueTokenPair(db, config, user, req, tokenRow.expires_at);
    sendJson(res, 200, { user, tokens });
  });

  // POST /api/auth/logout
  router.post('/api/auth/logout', requireAuth, async (ctx) => {
    const { body, db, user, res } = ctx;
    const now = new Date().toISOString();
    if (body.refreshToken) {
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND user_id = ?', [
        now,
        sha256Hex(String(body.refreshToken)),
        user.id,
      ]);
    } else if (body.allDevices) {
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, user.id]);
    }
    sendJson(res, 200, { message: 'Logged out successfully.' });
  });

  // GET /api/auth/me
  router.get('/api/auth/me', requireAuth, async (ctx) => {
    const user = await serializeUser(ctx.db, ctx.user.id);
    if (!user) throw notFound('User not found');
    const profile = await ctx.db.get('SELECT * FROM customer_profiles WHERE user_id = ?', [ctx.user.id]);
    const deliveryPartner = await ctx.db.get(
      'SELECT id, approval_status, is_online, vehicle_type, vehicle_number, total_deliveries, rating_avg FROM delivery_partners WHERE user_id = ?',
      [ctx.user.id]
    );
    const ownedRestaurants = await ctx.db.all(
      'SELECT id, name, slug, approval_status, halal_status, is_accepting_orders FROM restaurants WHERE owner_user_id = ?',
      [ctx.user.id]
    );
    sendJson(ctx.res, 200, {
      user,
      customerProfile: profile || null,
      deliveryPartner: deliveryPartner || null,
      restaurants: ownedRestaurants,
    });
  });

  // PATCH /api/auth/me
  router.patch('/api/auth/me', requireAuth, async (ctx) => {
    const { body, db, user, res } = ctx;
    const updates = [];
    const params = [];

    const currentRow = (body.fullName !== undefined || body.email !== undefined || body.phone !== undefined)
      ? await db.get('SELECT full_name, email, phone FROM users WHERE id = ?', [user.id])
      : null;
    const historyEntries = [];

    if (body.fullName !== undefined) {
      const nextName = cleanString(body.fullName, { min: 2, max: 120, field: 'fullName' });
      if (nextName !== currentRow.full_name) historyEntries.push(['full_name', currentRow.full_name, nextName]);
      updates.push('full_name = ?');
      params.push(nextName);
    }
    if (body.avatarUrl !== undefined) {
      updates.push('avatar_url = ?');
      params.push(optionalString(body.avatarUrl, { max: 500, field: 'avatarUrl' }));
    }

    if (body.email !== undefined) {
      const email = validateEmail(body.email);
      if (email) {
        const dup = await db.get('SELECT id FROM users WHERE email = ? AND id != ?', [email, user.id]);
        if (dup) throw conflict('Email already in use');
      }
      updates.push('email = ?');
      params.push(email);
      if (email !== currentRow.email) {
        updates.push('email_verified_at = NULL');
        historyEntries.push(['email', currentRow.email, email]);
      }
    }
    if (body.phone !== undefined) {
      const phone = validatePhone(body.phone);
      if (phone) {
        const dup = await db.get('SELECT id FROM users WHERE phone = ? AND id != ?', [phone, user.id]);
        if (dup) throw conflict('Phone already in use');
      }
      updates.push('phone = ?');
      params.push(phone);
      if (phone !== currentRow.phone) {
        updates.push('phone_verified_at = NULL');
        historyEntries.push(['phone', currentRow.phone, phone]);
      }
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(new Date().toISOString(), user.id);
      await db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
      for (const [fieldName, oldVal, newVal] of historyEntries) {
        await db.run(
          'INSERT INTO profile_change_history (id, user_id, field_name, old_value, new_value) VALUES (?, ?, ?, ?, ?)',
          [randomId(), user.id, fieldName, oldVal, newVal]
        );
      }
    }

    if (body.preferredCuisine !== undefined || body.dietaryNotes !== undefined || body.marketingOptIn !== undefined) {
      await db.run('INSERT INTO customer_profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [user.id]);
      await db.run(
        `UPDATE customer_profiles
         SET preferred_cuisine = COALESCE(?, preferred_cuisine),
             dietary_notes = COALESCE(?, dietary_notes),
             marketing_opt_in = COALESCE(?, marketing_opt_in),
             updated_at = ?
         WHERE user_id = ?`,
        [
          body.preferredCuisine !== undefined ? optionalString(body.preferredCuisine, { max: 120 }) : null,
          body.dietaryNotes !== undefined ? optionalString(body.dietaryNotes, { max: 300 }) : null,
          body.marketingOptIn !== undefined ? (body.marketingOptIn ? 1 : 0) : null,
          new Date().toISOString(),
          user.id,
        ]
      );
    }

    sendJson(res, 200, { user: await serializeUser(db, user.id) });
  });
}
