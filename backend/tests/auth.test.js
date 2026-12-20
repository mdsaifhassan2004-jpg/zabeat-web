import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '../src/utils/crypto.js';
import { createTestHarness } from './helpers.js';

test('auth: registration, phone/email login, refresh rotation, logout & password reset', async () => {
  const h = await createTestHarness();
  try {
    // Registration requires a phone number
    const missingPhone = await h.req('POST', '/api/auth/register', {
      body: { fullName: 'No Phone', email: 'nophone@example.com', password: 'Password123', role: 'customer' },
    });
    assert.equal(missingPhone.status, 422);

    // Self-registration cannot escalate to admin or super_admin
    const badRole = await h.req('POST', '/api/auth/register', {
      body: { fullName: 'Sneaky', email: 'sneak@example.com', password: 'Password123', role: 'super_admin' },
    });
    assert.equal(badRole.status, 422);

    // Valid customer registration
    const cust = await h.registerAndToken({
      fullName: 'Amina Khan',
      email: 'amina@example.com',
      phone: '+919876543210',
      password: 'Password123',
      role: 'customer',
    });
    assert.equal(cust.user.role, 'customer');

    // Login by phone
    const phoneLogin = await h.req('POST', '/api/auth/login', {
      body: { identifier: '+919876543210', password: 'Password123' },
    });
    assert.equal(phoneLogin.status, 200);
    assert.ok(phoneLogin.data.tokens.accessToken);

    // Refresh rotates old token
    const refreshed = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: cust.refreshToken },
    });
    assert.equal(refreshed.status, 200);
    const replay = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: cust.refreshToken },
    });
    assert.equal(replay.status, 401);

    // Logout revokes new refresh token
    const logout = await h.req('POST', '/api/auth/logout', {
      token: refreshed.data.tokens.accessToken,
      body: { refreshToken: refreshed.data.tokens.refreshToken },
    });
    assert.equal(logout.status, 200);
    const afterLogout = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: refreshed.data.tokens.refreshToken },
    });
    assert.equal(afterLogout.status, 401);

    // Bad password rejected
    const wrongPw = await h.req('POST', '/api/auth/login', {
      body: { identifier: 'amina@example.com', password: 'WrongPassword1' },
    });
    assert.equal(wrongPw.status, 401);

    // Duplicate registration rejected
    const dupPhone = await h.req('POST', '/api/auth/register', {
      body: { fullName: 'Amina Dup', email: 'other@example.com', phone: '+919876543210', password: 'Password123', role: 'customer' },
    });
    assert.equal(dupPhone.status, 409);

    // Change password requires email or phone OTP verification
    const reLogin = await h.req('POST', '/api/auth/login', {
      body: { identifier: 'amina@example.com', password: 'Password123' },
    });
    assert.equal(reLogin.status, 200);

    const noOtpChange = await h.req('POST', '/api/auth/password/change', {
      token: reLogin.data.tokens.accessToken,
      body: { currentPassword: 'Password123', newPassword: 'NewPassword123', destination: 'amina@example.com', otpCode: '000000' },
    });
    assert.equal(noOtpChange.status, 400);

    const otpReq = await h.req('POST', '/api/auth/otp/request', {
      body: { destination: 'amina@example.com', purpose: 'password_reset' },
    });
    assert.equal(otpReq.status, 200);
    const knownCode = '654321';
    const knownHash = sha256Hex(`amina@example.com:password_reset:${knownCode}:${h.config.jwtSecret}`);
    await h.app.db.run(
      "UPDATE otp_codes SET code_hash = ? WHERE destination = 'amina@example.com' AND purpose = 'password_reset' AND consumed_at IS NULL",
      [knownHash]
    );

    const badChange = await h.req('POST', '/api/auth/password/change', {
      token: reLogin.data.tokens.accessToken,
      body: { currentPassword: 'WrongPassword1', newPassword: 'NewPassword123', destination: 'amina@example.com', otpCode: knownCode },
    });
    assert.equal(badChange.status, 401);

    const goodChange = await h.req('POST', '/api/auth/password/change', {
      token: reLogin.data.tokens.accessToken,
      body: { currentPassword: 'Password123', newPassword: 'NewPassword123', destination: 'amina@example.com', otpCode: knownCode },
    });
    assert.equal(goodChange.status, 200);
    assert.ok(goodChange.data.tokens.accessToken);

    const loginNewPw = await h.req('POST', '/api/auth/login', {
      body: { identifier: 'amina@example.com', password: 'NewPassword123' },
    });
    assert.equal(loginNewPw.status, 200);
  } finally {
    await h.close();
  }
});

test('BUG-002: PATCH /api/auth/me clears email/phone verification flags only when changed', async () => {
  const h = await createTestHarness();
  try {
    const cust = await h.registerAndToken({
      fullName: 'Verified User',
      email: 'verified@example.com',
      phone: '+919876543211',
      password: 'Password123',
      role: 'customer',
    });
    const now = new Date().toISOString();
    await h.app.db.run(
      'UPDATE users SET email_verified_at = ?, phone_verified_at = ? WHERE id = ?',
      [now, now, cust.user.id]
    );

    // Submitting unchanged email/phone keeps both verified flags intact
    const sameRes = await h.req('PATCH', '/api/auth/me', {
      token: cust.token,
      body: { fullName: 'Verified User 2', email: 'VERIFIED@example.com', phone: '+91 98765-43211' },
    });
    assert.equal(sameRes.status, 200);
    assert.equal(sameRes.data.user.emailVerified, true);
    assert.equal(sameRes.data.user.phoneVerified, true);

    // Changing email clears ONLY emailVerified
    const changeEmail = await h.req('PATCH', '/api/auth/me', {
      token: cust.token,
      body: { email: 'newemail@example.com' },
    });
    assert.equal(changeEmail.status, 200);
    assert.equal(changeEmail.data.user.email, 'newemail@example.com');
    assert.equal(changeEmail.data.user.emailVerified, false);
    assert.equal(changeEmail.data.user.phoneVerified, true);

    // Changing phone clears phoneVerified
    const changePhone = await h.req('PATCH', '/api/auth/me', {
      token: cust.token,
      body: { phone: '+919876543299' },
    });
    assert.equal(changePhone.status, 200);
    assert.equal(changePhone.data.user.phone, '+919876543299');
    assert.equal(changePhone.data.user.phoneVerified, false);
  } finally {
    await h.close();
  }
});

test('auth: forgot-password token and login session both expire in 10 minutes (600s) without refresh extension', async () => {
  const h = await createTestHarness({
    ACCESS_TOKEN_TTL_SECONDS: '600',
    REFRESH_TOKEN_TTL_SECONDS: '600',
    PASSWORD_RESET_OTP_TTL_SECONDS: '600',
  });
  try {
    const cust = await h.registerAndToken({
      fullName: 'Ten Min User',
      email: 'tenmin@example.com',
      phone: '+919876543288',
      password: 'Password123',
      role: 'customer',
    });

    // 1. Login issues 10-minute access & hard session expiry
    const t0 = Date.now();
    const login = await h.req('POST', '/api/auth/login', {
      body: { identifier: 'tenmin@example.com', password: 'Password123' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.tokens.expiresIn, 600);
    const loginExpMs = new Date(login.data.tokens.sessionExpiresAt).getTime();
    assert.ok(Math.abs(loginExpMs - (t0 + 600_000)) < 10_000);

    // 2. Refresh keeps the ORIGINAL session expiry (never extends past 10 minutes)
    const refreshed = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: login.data.tokens.refreshToken },
    });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.tokens.sessionExpiresAt, login.data.tokens.sessionExpiresAt);
    assert.ok(refreshed.data.tokens.expiresIn <= 600);

    // 3. Past 10 minutes, refresh is rejected with 401 so user must log in again
    await h.app.db.run(
      'UPDATE refresh_tokens SET expires_at = ? WHERE user_id = ?',
      [new Date(Date.now() - 1000).toISOString(), cust.user.id]
    );
    const expiredRefresh = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: refreshed.data.tokens.refreshToken },
    });
    assert.equal(expiredRefresh.status, 401);

    // 4. Forgot-password OTP expires in strictly 10 minutes (600s)
    const tForgot = Date.now();
    const forgot = await h.req('POST', '/api/auth/password/forgot', {
      body: { destination: 'tenmin@example.com' },
    });
    assert.equal(forgot.status, 200);
    assert.equal(forgot.data.expiresInSeconds, 600);
    const otpRow = await h.app.db.get(
      "SELECT expires_at FROM otp_codes WHERE destination = 'tenmin@example.com' AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1"
    );
    assert.ok(otpRow);
    const otpExpMs = new Date(otpRow.expires_at).getTime();
    assert.ok(Math.abs(otpExpMs - (tForgot + 600_000)) < 10_000);

    // 5. Generic OTP endpoint with purpose=password_reset also uses 10 minutes (600s)
    const otpReq = await h.req('POST', '/api/auth/otp/request', {
      body: { destination: '+919876543288', purpose: 'password_reset' },
    });
    assert.equal(otpReq.status, 200);
    assert.equal(otpReq.data.expiresInSeconds, 600);

    // 6. Admin accounts get 24-hour sessions (86400s) without refresh extension
    const admin = await h.createAdminAccount('admin24h@zabeat.test', 'AdminPass123!');
    const tAdmin = Date.now();
    const adminLogin = await h.req('POST', '/api/auth/login', {
      body: { identifier: admin.email, password: admin.password },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.tokens.expiresIn, 86400);
    const adminExpMs = new Date(adminLogin.data.tokens.sessionExpiresAt).getTime();
    assert.ok(Math.abs(adminExpMs - (tAdmin + 86_400_000)) < 10_000);
    const adminRefresh = await h.req('POST', '/api/auth/refresh', {
      body: { refreshToken: adminLogin.data.tokens.refreshToken },
    });
    assert.equal(adminRefresh.status, 200);
    assert.equal(adminRefresh.data.tokens.sessionExpiresAt, adminLogin.data.tokens.sessionExpiresAt);
  } finally {
    await h.close();
  }
});
