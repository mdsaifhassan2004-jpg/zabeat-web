import test from 'node:test';
import assert from 'node:assert/strict';
import { randomId } from '../src/utils/crypto.js';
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

test('BUG-001: settlement endpoint updates payout_reference cleanly on restaurant and delivery earnings', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner S', email: 'owners@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust S', email: 'custs@test.io', role: 'customer' });
    const rider = await h.registerAndToken({ fullName: 'Rider S', email: 'riders@test.io', role: 'delivery_partner' });

    const restRes = await h.req('POST', '/api/partner/restaurants', {
      token: owner.token,
      body: {
        name: 'Settle Kitchen', phone: '+919800001111', addressLine1: '1 Settle Rd',
        city: 'Bhagalpur', state: 'BR', postalCode: '812001', baseDeliveryFee: 25,
      },
    });
    const restId = restRes.data.restaurant.id;
    await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
    await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });

    const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Mains' } });
    const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: { categoryId: cat.data.category.id, name: 'Biryani', price: 150 },
    });
    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust S', line1: '10 Main St', city: 'Bhagalpur', state: 'BR', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: item.data.item.id, quantity: 1 } });
    const orderRes = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.order.id;

    const dpRes = await h.req('POST', '/api/delivery/onboarding', {
      token: rider.token,
      body: { vehicleType: 'motorcycle', vehicleNumber: 'BR10AA0001', licenseNumber: 'DL-BR-0001' },
    });
    const dpId = dpRes.data.partner.id;
    await h.req('POST', `/api/admin/delivery-partners/${dpId}/approval`, { token: adminToken, body: { decision: 'approved' } });

    // Seed pending restaurant & delivery earnings directly for orderId
    const restEarnId = randomId();
    const dpEarnId = randomId();
    await h.app.db.run(
      `INSERT INTO restaurant_earnings (id, restaurant_id, order_id, gross_amount, commission_amount, net_amount, payout_status)
       VALUES (?, ?, ?, 150, 22.5, 127.5, 'pending')`,
      [restEarnId, restId, orderId]
    );
    await h.app.db.run(
      `INSERT INTO delivery_earnings (id, delivery_partner_id, order_id, base_payout, distance_bonus, total_payout, payout_status)
       VALUES (?, ?, ?, 20, 0, 20, 'pending')`,
      [dpEarnId, dpId, orderId]
    );

    // 404 for unknown earnings ID
    const missing = await h.req('POST', `/api/admin/finance/settlements/restaurant/${randomId()}/settle`, {
      token: adminToken,
      body: { payoutReference: 'UTR-MISSING' },
    });
    assert.equal(missing.status, 404);

    // Unauthorized customer blocked (403)
    const forbid = await h.req('POST', `/api/admin/finance/settlements/restaurant/${restEarnId}/settle`, {
      token: cust.token,
      body: { payoutReference: 'UTR-HACK' },
    });
    assert.equal(forbid.status, 403);

    // Settle restaurant earnings
    const settleRest = await h.req('POST', `/api/admin/finance/settlements/restaurant/${restEarnId}/settle`, {
      token: adminToken,
      body: { payoutReference: 'UTR-REST-1001' },
    });
    assert.equal(settleRest.status, 200);
    assert.equal(settleRest.data.settled, true);
    assert.equal(settleRest.data.record.payout_status, 'settled');
    assert.equal(settleRest.data.record.payout_reference, 'UTR-REST-1001');
    assert.ok(settleRest.data.record.settled_at);

    // Duplicate settle rejected (400)
    const dupSettle = await h.req('POST', `/api/admin/finance/settlements/restaurant/${restEarnId}/settle`, {
      token: adminToken,
      body: { payoutReference: 'UTR-REST-1002' },
    });
    assert.equal(dupSettle.status, 400);

    // Settle delivery earnings
    const settleDp = await h.req('POST', `/api/admin/finance/settlements/delivery/${dpEarnId}/settle`, {
      token: adminToken,
      body: { payoutReference: 'UPI-DP-2001' },
    });
    assert.equal(settleDp.status, 200);
    assert.equal(settleDp.data.settled, true);
    assert.equal(settleDp.data.record.payout_status, 'settled');
    assert.equal(settleDp.data.record.payout_reference, 'UPI-DP-2001');
    assert.ok(settleDp.data.record.settled_at);

    // Reversed earnings cannot be settled
    await h.app.db.run("UPDATE delivery_earnings SET payout_status = 'reversed' WHERE id = ?", [dpEarnId]);
    const revSettle = await h.req('POST', `/api/admin/finance/settlements/delivery/${dpEarnId}/settle`, {
      token: adminToken,
      body: { payoutReference: 'UPI-DP-REV' },
    });
    assert.equal(revSettle.status, 400);

    // Audit log recorded both settlements
    const audit = await h.req('GET', '/api/admin/audit-logs', { token: adminToken });
    const settleLogs = audit.data.logs.filter((l) => l.action === 'finance.settlement_settled');
    assert.equal(settleLogs.length, 2);
  } finally {
    await h.close();
  }
});

test('BUG-009: PATCH /api/admin/food-items/:id logs only allow-listed fields in audit metadata', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner M', email: 'ownerm@test.io', role: 'restaurant_owner' });

    const restRes = await h.req('POST', '/api/partner/restaurants', {
      token: owner.token,
      body: { name: 'Mod Kitchen', phone: '+919800002222', addressLine1: '2 Mod Rd', city: 'Bhagalpur', state: 'BR', postalCode: '812001' },
    });
    const restId = restRes.data.restaurant.id;
    const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Grill' } });
    const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: { categoryId: cat.data.category.id, name: 'Tikka', price: 180 },
    });
    const itemId = item.data.item.id;

    const patchRes = await h.req('PATCH', `/api/admin/food-items/${itemId}`, {
      token: adminToken,
      body: {
        isAvailable: false,
        halalStatus: 'pending_review',
        isPopular: true,
        unexpectedField: 'SHOULD_NOT_BE_LOGGED',
        secretToken: 'SUPER_SECRET_NO_LOG',
      },
    });
    assert.equal(patchRes.status, 200);

    const audit = await h.req('GET', '/api/admin/audit-logs', { token: adminToken });
    const modLog = audit.data.logs.find((l) => l.action === 'food_item.moderated' && l.target_id === itemId);
    assert.ok(modLog);
    assert.deepEqual(Object.keys(modLog.metadata).sort(), ['halalNotes', 'halalStatus', 'isAvailable', 'isPopular']);
    assert.equal(modLog.metadata.isAvailable, false);
    assert.equal(modLog.metadata.isPopular, true);
    assert.equal(modLog.metadata.unexpectedField, undefined);
    assert.equal(modLog.metadata.secretToken, undefined);
  } finally {
    await h.close();
  }
});
