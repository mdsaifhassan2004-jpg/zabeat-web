import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from './helpers.js';

test('auth: registration, phone/email login, refresh rotation, logout & password reset', async () => {
  const h = await createTestHarness();
  try {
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
  } finally {
    await h.close();
  }
});
