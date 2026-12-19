import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from './helpers.js';

test('admin: dashboard KPIs, customer deactivation revokes tokens, marketing broadcast & settings', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const cust = await h.registerAndToken({ fullName: 'Hana', email: 'hana@test.io', role: 'customer' });

    const dash = await h.req('GET', '/api/admin/dashboard', { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.kpis.totalCustomers, 1);

    // Broadcast notification delivered to customer in-app inbox
    const bc = await h.req('POST', '/api/admin/notifications/broadcast', {
      token: adminToken,
      body: { title: 'Ramadan Special', body: 'Fresh halal dishes delivered fast.', targetRole: 'customer' },
    });
    assert.equal(bc.status, 200);
    assert.equal(bc.data.sent, 1);

    const notifs = await h.req('GET', '/api/notifications', { token: cust.token });
    assert.ok(notifs.data.notifications.some((n) => n.title === 'Ramadan Special'));

    // Deactivating customer immediately blocks auth token & refresh
    const deact = await h.req('PATCH', `/api/admin/customers/${cust.user.id}/status`, {
      token: adminToken,
      body: { isActive: false },
    });
    assert.equal(deact.status, 200);
    assert.equal((await h.req('GET', '/api/auth/me', { token: cust.token })).status, 401);
    assert.equal((await h.req('POST', '/api/auth/refresh', { body: { refreshToken: cust.refreshToken } })).status, 401);

    // Platform commission update
    const comm = await h.req('POST', '/api/admin/finance/commissions', {
      token: adminToken,
      body: { scope: 'global', commissionPercent: 12.5 },
    });
    assert.equal(comm.status, 201);
    const settings = await h.req('GET', '/api/admin/settings', { token: adminToken });
    assert.equal(settings.data.settings.find((s) => s.key === 'default_commission_percent').value, 12.5);
  } finally {
    await h.close();
  }
});
