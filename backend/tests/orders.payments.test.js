import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createTestHarness } from './helpers.js';

async function setupOrderableRestaurant(h, adminToken, ownerToken) {
  const rest = await h.req('POST', '/api/partner/restaurants', {
    token: ownerToken,
    body: {
      name: 'Nizam Kitchen', phone: '+919800000002', addressLine1: '5 King St',
      city: 'Hyderabad', state: 'TS', postalCode: '500002', baseDeliveryFee: 30,
      latitude: 17.4, longitude: 78.48,
    },
  });
  const restId = rest.data.restaurant.id;
  await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
  await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: ownerToken, body: { isAcceptingOrders: true } });
  const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: ownerToken, body: { name: 'Mains' } });
  const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
    token: ownerToken,
    body: {
      categoryId: cat.data.category.id, name: 'Chicken Biryani', price: 200,
      customizations: [{ groupName: 'Addon', optionName: 'Extra Raita', priceDelta: 20 }],
    },
  });
  return { restId, itemId: item.data.item.id, customId: item.data.customizations[0].id };
}

test('orders & payments: server-side math, idempotency, unconfigured online guard & signed webhook verification', async () => {
  const webhookSecret = 'whsec_test_secret_1234567890';
  const h = await createTestHarness({
    PAYMENT_PROVIDER: 'sandbox_hmac',
    PAYMENT_WEBHOOK_SECRET: webhookSecret,
  });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner', email: 'owner@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Zara', email: 'zara@test.io', role: 'customer' });

    const { itemId, customId } = await setupOrderableRestaurant(h, adminToken, owner.token);

    // Create coupon
    await h.req('POST', '/api/admin/coupons', {
      token: adminToken,
      body: { code: 'SAVE10', title: '10% off', discountType: 'percent', discountValue: 10, minOrderAmount: 100 },
    });

    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Zara', line1: '42 Lake View', city: 'Hyderabad', state: 'TS', postalCode: '500003', latitude: 17.41, longitude: 78.49 },
    });

    // Add 2x Biryani (200 + 20 customization = 220 each -> 440 subtotal)
    await h.req('POST', '/api/cart/items', {
      token: customer.token,
      body: { foodItemId: itemId, quantity: 2, customizationIds: [customId] },
    });
    const couponRes = await h.req('POST', '/api/cart/coupon', { token: customer.token, body: { code: 'SAVE10' } });
    assert.equal(couponRes.data.cart.pricing.subtotal, 440);
    assert.equal(couponRes.data.cart.pricing.discountAmount, 44);

    // Place online order with idempotency key
    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      headers: { 'Idempotency-Key': 'idem-order-1' },
      body: { addressId: addr.data.address.id, paymentMethod: 'upi' },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.order.id;
    const providerOrderId = orderRes.data.payment.providerOrderId;
    assert.equal(orderRes.data.order.payment_status, 'pending');

    // Duplicate retry returns same order
    const dupRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      headers: { 'Idempotency-Key': 'idem-order-1' },
      body: { addressId: addr.data.address.id, paymentMethod: 'upi' },
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.data.order.id, orderId);
    assert.equal(dupRes.data.deduplicated, true);

    // Client claiming success via verify must NOT mark paid
    const clientVerify = await h.req('POST', '/api/payments/verify', {
      token: customer.token,
      body: { orderId, providerOrderId, providerPaymentId: 'fake_pay_1' },
    });
    assert.equal(clientVerify.data.verified, false);
    assert.equal(clientVerify.data.status, 'pending');

    // Bad webhook signature rejected
    const payload = JSON.stringify({
      event: 'payment.succeeded',
      providerOrderId,
      providerPaymentId: 'pay_real_123',
      amount: orderRes.data.order.total_amount,
    });
    const badHook = await h.req('POST', '/api/payments/webhook', {
      rawBody: payload,
      headers: { 'X-Payment-Signature': 'deadbeef' },
    });
    assert.equal(badHook.status, 401);

    // Valid HMAC webhook confirms payment
    const validSig = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');
    const goodHook = await h.req('POST', '/api/payments/webhook', {
      rawBody: payload,
      headers: { 'X-Payment-Signature': `sha256=${validSig}` },
    });
    assert.equal(goodHook.status, 200);
    assert.equal(goodHook.data.status, 'succeeded');

    // Duplicate webhook is deduplicated
    const dupHook = await h.req('POST', '/api/payments/webhook', {
      rawBody: payload,
      headers: { 'X-Payment-Signature': validSig },
    });
    assert.equal(dupHook.status, 200);
    assert.equal(dupHook.data.deduplicated, true);

    const checkOrder = await h.req('GET', `/api/orders/${orderId}`, { token: customer.token });
    assert.equal(checkOrder.data.order.payment_status, 'paid');

    // Invalid state transition (pending -> delivered directly) rejected
    const badTransition = await h.req('PATCH', `/api/orders/${orderId}/status`, {
      token: owner.token,
      body: { status: 'delivered' },
    });
    assert.equal(badTransition.status, 409);

    // Refund order via admin
    const refund = await h.req('POST', `/api/admin/orders/${orderId}/refund`, {
      token: adminToken,
      body: { reason: 'Customer requested cancellation' },
    });
    assert.equal(refund.status, 201);
    assert.equal(refund.data.refund.status, 'processed');

    const afterRefund = await h.req('GET', `/api/orders/${orderId}`, { token: customer.token });
    assert.equal(afterRefund.data.order.status, 'refunded');
  } finally {
    await h.close();
  }
});

test('payments: unconfigured gateway rejects online checkout cleanly instead of faking success', async () => {
  const h = await createTestHarness({ PAYMENT_PROVIDER: 'unconfigured' });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner', email: 'o2@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Ali', email: 'ali@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Ali', line1: '1 Main', city: 'Hyderabad', state: 'TS', postalCode: '500001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });

    const onlineTry = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'card' },
    });
    assert.equal(onlineTry.status, 503);
    assert.equal(onlineTry.data.error.code, 'PAYMENT_GATEWAY_NOT_CONFIGURED');

    // Cart was preserved, so COD still succeeds
    const codOrder = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    assert.equal(codOrder.status, 201);
    assert.equal(codOrder.data.order.payment_status, 'cod_pending');
  } finally {
    await h.close();
  }
});

test('payments: amount mismatch, failed/cancelled payment, and retry payment flow', async () => {
  const webhookSecret = 'whsec_test_retry_123456';
  const h = await createTestHarness({
    PAYMENT_PROVIDER: 'sandbox_hmac',
    PAYMENT_WEBHOOK_SECRET: webhookSecret,
  });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner3', email: 'o3@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Sara', email: 'sara@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Sara', line1: '9 Park Rd', city: 'Hyderabad', state: 'TS', postalCode: '500001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });

    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'upi' },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.data.order.id;
    const providerOrderId = orderRes.data.payment.providerOrderId;

    // 1. Incorrect payment amount rejected
    const badAmountPayload = JSON.stringify({
      event: 'payment.succeeded',
      providerOrderId,
      providerPaymentId: 'pay_bad_amt',
      amount: 1.0,
    });
    const badAmountSig = crypto.createHmac('sha256', webhookSecret).update(badAmountPayload).digest('hex');
    const badAmountRes = await h.req('POST', '/api/payments/webhook', {
      rawBody: badAmountPayload,
      headers: { 'X-Payment-Signature': badAmountSig },
    });
    assert.equal(badAmountRes.status, 400);
    assert.equal(badAmountRes.data.error.code, 'AMOUNT_MISMATCH');

    // 2. Customer cancels pending payment
    const cancelRes = await h.req('POST', '/api/payments/cancel', {
      token: customer.token,
      body: { orderId, reason: 'User backed out' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.status, 'failed');

    // 3. Customer retries payment -> gets fresh intent -> webhook marks paid
    const retryRes = await h.req('POST', '/api/payments/retry', {
      token: customer.token,
      body: { orderId, paymentMethod: 'card' },
    });
    assert.equal(retryRes.status, 201);
    const retryProviderOrderId = retryRes.data.payment.providerOrderId;
    assert.notEqual(retryProviderOrderId, providerOrderId);

    const okPayload = JSON.stringify({
      event: 'payment.succeeded',
      providerOrderId: retryProviderOrderId,
      providerPaymentId: 'pay_retry_ok',
      amount: orderRes.data.order.total_amount,
    });
    const okSig = crypto.createHmac('sha256', webhookSecret).update(okPayload).digest('hex');
    const okHook = await h.req('POST', '/api/payments/webhook', {
      rawBody: okPayload,
      headers: { 'X-Payment-Signature': okSig },
    });
    assert.equal(okHook.status, 200);
    assert.equal(okHook.data.status, 'succeeded');
  } finally {
    await h.close();
  }
});

test('orders: restaurant accept/reject, status transitions, unauthorized access, cancel eligibility & SSE events', async () => {
  const h = await createTestHarness({ PAYMENT_PROVIDER: 'unconfigured' });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner4', email: 'o4@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Cust1', email: 'c1@test.io', role: 'customer' });
    const otherCustomer = await h.registerAndToken({ fullName: 'Cust2', email: 'c2@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);

    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Cust1', line1: '10 Main St', city: 'Hyderabad', state: 'TS', postalCode: '500001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });

    const order1 = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    assert.equal(order1.status, 201);
    const orderId = order1.data.order.id;

    // Unauthorized customer cannot view or subscribe to order
    const unauthView = await h.req('GET', `/api/orders/${orderId}`, { token: otherCustomer.token });
    assert.equal(unauthView.status, 403);
    const unauthSse = await h.req('GET', `/api/orders/${orderId}/events`, { token: otherCustomer.token });
    assert.equal(unauthSse.status, 403);

    // Connect SSE stream and verify live event arrives on restaurant acceptance
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${h.baseUrl}/api/orders/${orderId}/events`, {
      headers: { Authorization: `Bearer ${customer.token}`, Accept: 'text/event-stream' },
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const firstChunk = await reader.read();
    assert.ok(new TextDecoder().decode(firstChunk.value).includes('event: connected'));

    // Restaurant accepts -> preparing -> customer cancel rejected once preparing
    const acceptRes = await h.req('PATCH', `/api/orders/${orderId}/status`, {
      token: owner.token,
      body: { status: 'confirmed', note: 'Accepted by kitchen' },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.order.status, 'confirmed');

    const secondChunk = await reader.read();
    const sseText = new TextDecoder().decode(secondChunk.value);
    assert.ok(sseText.includes('order_updated'));
    assert.ok(sseText.includes('confirmed'));
    sseAbort.abort();

    const prepRes = await h.req('PATCH', `/api/orders/${orderId}/status`, {
      token: owner.token,
      body: { status: 'preparing' },
    });
    assert.equal(prepRes.status, 200);

    const lateCancel = await h.req('POST', `/api/orders/${orderId}/cancel`, {
      token: customer.token,
      body: { reason: 'Too late' },
    });
    assert.equal(lateCancel.status, 409);

    // Second order: restaurant rejects with reason
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });
    const order2 = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    const rejectRes = await h.req('PATCH', `/api/orders/${order2.data.order.id}/status`, {
      token: owner.token,
      body: { status: 'cancelled', note: 'Out of stock' },
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.data.order.status, 'cancelled');
    assert.ok(rejectRes.data.order.statusHistory.some((s) => s.note === 'Out of stock'));
  } finally {
    await h.close();
  }
});

test('BUG-003: concurrent checkout respects coupon usage_limit_total and usage_limit_per_user atomically', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner C', email: 'ownerc@test.io', role: 'restaurant_owner' });
    const c1 = await h.registerAndToken({ fullName: 'C1', email: 'c1@test.io', role: 'customer' });
    const c2 = await h.registerAndToken({ fullName: 'C2', email: 'c2@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);

    // Single-use total coupon
    const couponRes = await h.req('POST', '/api/admin/coupons', {
      token: adminToken,
      body: { code: 'ONCEONLY', title: 'Once', discountType: 'fixed', discountValue: 50, minOrderAmount: 100, usageLimitTotal: 1, usageLimitPerUser: 1 },
    });
    assert.equal(couponRes.status, 201);

    const a1 = await h.req('POST', '/api/addresses', {
      token: c1.token,
      body: { label: 'Home', recipientName: 'C1', line1: '1 Main', city: 'Hyderabad', state: 'TS', postalCode: '500001' },
    });
    const a2 = await h.req('POST', '/api/addresses', {
      token: c2.token,
      body: { label: 'Home', recipientName: 'C2', line1: '2 Main', city: 'Hyderabad', state: 'TS', postalCode: '500001' },
    });

    await h.req('POST', '/api/cart/items', { token: c1.token, body: { foodItemId: itemId, quantity: 1 } });
    await h.req('POST', '/api/cart/items', { token: c2.token, body: { foodItemId: itemId, quantity: 1 } });
    assert.equal((await h.req('POST', '/api/cart/coupon', { token: c1.token, body: { code: 'ONCEONLY' } })).status, 200);
    assert.equal((await h.req('POST', '/api/cart/coupon', { token: c2.token, body: { code: 'ONCEONLY' } })).status, 200);

    // Fire both checkouts concurrently
    const [r1, r2] = await Promise.all([
      h.req('POST', '/api/orders', { token: c1.token, body: { addressId: a1.data.address.id, paymentMethod: 'cod' } }),
      h.req('POST', '/api/orders', { token: c2.token, body: { addressId: a2.data.address.id, paymentMethod: 'cod' } }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}: ${JSON.stringify([r1.data, r2.data])}`);
    const loser = r1.status === 409 ? r1 : r2;
    assert.equal(loser.data.error.code, 'COUPON_EXHAUSTED');

    const dbCoupon = await h.app.db.get("SELECT used_count FROM coupons WHERE code = 'ONCEONLY'");
    assert.equal(dbCoupon.used_count, 1);
    const redemptions = await h.app.db.all("SELECT * FROM coupon_redemptions");
    assert.equal(redemptions.length, 1);

    // Verify usage_limit_per_user also holds when coupon still has remaining global quota
    const perUser = await h.req('POST', '/api/admin/coupons', {
      token: adminToken,
      body: { code: 'ONEPERUSER', title: 'One Per User', discountType: 'fixed', discountValue: 25, minOrderAmount: 100, usageLimitTotal: 10, usageLimitPerUser: 1 },
    });
    assert.equal(perUser.status, 201);
    const winner = r1.status === 201 ? c1 : c2;
    const winnerAddr = r1.status === 201 ? a1.data.address.id : a2.data.address.id;
    await h.req('POST', '/api/cart/items', { token: winner.token, body: { foodItemId: itemId, quantity: 1 } });
    assert.equal((await h.req('POST', '/api/cart/coupon', { token: winner.token, body: { code: 'ONEPERUSER' } })).status, 200);
    const u1 = await h.req('POST', '/api/orders', { token: winner.token, body: { addressId: winnerAddr, paymentMethod: 'cod' } });
    assert.equal(u1.status, 201);
    // Simulate stale coupon already applied before limit reached, verify in-transaction check blocks it
    await h.req('POST', '/api/cart/items', { token: winner.token, body: { foodItemId: itemId, quantity: 1 } });
    await h.app.db.run("UPDATE carts SET coupon_code = 'ONEPERUSER' WHERE user_id = ?", [winner.user.id]);
    const u2 = await h.req('POST', '/api/orders', { token: winner.token, body: { addressId: winnerAddr, paymentMethod: 'cod' } });
    assert.equal(u2.status, 409);
    assert.equal(u2.data.error.code, 'COUPON_USER_LIMIT');
  } finally {
    await h.close();
  }
});

test('BUG-005: webhook ignores unsupported stripe-signature header and accepts razorpay/payment signatures', async () => {
  const webhookSecret = 'whsec_test_sig_headers_123';
  const h = await createTestHarness({
    PAYMENT_PROVIDER: 'sandbox_hmac',
    PAYMENT_WEBHOOK_SECRET: webhookSecret,
  });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner5', email: 'o5@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Cust5', email: 'c5@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Cust5', line1: '5 Main', city: 'Bhagalpur', state: 'BR', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });
    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'upi' },
    });
    const payload = JSON.stringify({
      event: 'payment.succeeded',
      providerOrderId: orderRes.data.payment.providerOrderId,
      providerPaymentId: 'pay_rp_sig_test',
      amount: orderRes.data.order.total_amount,
    });
    const validSig = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');

    // Unsupported stripe-signature header must be rejected even if it carries the hex digest
    const stripeTry = await h.req('POST', '/api/payments/webhook', {
      rawBody: payload,
      headers: { 'Stripe-Signature': validSig },
    });
    assert.equal(stripeTry.status, 401);
    assert.equal(stripeTry.data.error.code, 'INVALID_WEBHOOK_SIGNATURE');

    // Supported x-razorpay-signature header succeeds
    const rpOk = await h.req('POST', '/api/payments/webhook', {
      rawBody: payload,
      headers: { 'X-Razorpay-Signature': validSig },
    });
    assert.equal(rpOk.status, 200);
    assert.equal(rpOk.data.status, 'succeeded');
  } finally {
    await h.close();
  }
});

test('BUG-006: failed or timed-out Razorpay refund returns 503 RAZORPAY_REFUND_FAILED without mutating DB', async () => {
  const h = await createTestHarness({
    PAYMENT_PROVIDER: 'razorpay',
    PAYMENT_API_KEY: 'rzp_test_dummy_key',
    PAYMENT_API_SECRET: 'rzp_test_dummy_secret',
  });
  const origFetch = globalThis.fetch;
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner6', email: 'o6@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Cust6', email: 'c6@test.io', role: 'customer' });
    const { restId, itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Cust6', line1: '6 Main', city: 'Bhagalpur', state: 'BR', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });

    // Create order & seed paid Razorpay payment + restaurant earnings directly (never hits live Razorpay)
    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    const orderId = orderRes.data.order.id;
    await h.app.db.run(
      "UPDATE orders SET status = 'delivered', payment_method = 'upi', payment_status = 'paid' WHERE id = ?",
      [orderId]
    );
    await h.app.db.run(
      "UPDATE payments SET provider = 'razorpay', method = 'upi', status = 'succeeded', provider_payment_id = 'pay_rp_mock_6', verified_server_side = 1 WHERE order_id = ?",
      [orderId]
    );
    await h.app.db.run(
      `INSERT INTO restaurant_earnings (id, restaurant_id, order_id, gross_amount, commission_amount, net_amount, payout_status)
       VALUES (?, ?, ?, 200, 30, 170, 'pending')`,
      [crypto.randomUUID(), restId, orderId]
    );

    // 1. Mock Razorpay HTTP 400 error on /refund only (pass local test server calls through)
    let seenSignal = false;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith('https://api.razorpay.com/')) {
        seenSignal = Boolean(opts?.signal);
        return new Response(JSON.stringify({ error: { description: 'Insufficient balance in merchant account' } }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(url, opts);
    };

    const failRefund = await h.req('POST', `/api/admin/orders/${orderId}/refund`, {
      token: adminToken,
      body: { reason: 'Customer complaint' },
    });
    assert.equal(seenSignal, true);
    assert.equal(failRefund.status, 503);
    assert.equal(failRefund.data.error.code, 'RAZORPAY_REFUND_FAILED');
    assert.match(failRefund.data.error.message, /Insufficient balance/i);

    // Confirm zero DB mutations occurred
    assert.equal((await h.app.db.all('SELECT * FROM refunds WHERE order_id = ?', [orderId])).length, 0);
    assert.equal((await h.app.db.get('SELECT status, payment_status FROM orders WHERE id = ?', [orderId])).status, 'delivered');
    assert.equal((await h.app.db.get('SELECT status, payment_status FROM orders WHERE id = ?', [orderId])).payment_status, 'paid');
    assert.equal((await h.app.db.get('SELECT status FROM payments WHERE order_id = ?', [orderId])).status, 'succeeded');
    assert.equal((await h.app.db.get('SELECT payout_status FROM restaurant_earnings WHERE order_id = ?', [orderId])).payout_status, 'pending');

    // 2. Mock timeout error -> still 503 RAZORPAY_REFUND_FAILED and untouched DB
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith('https://api.razorpay.com/')) {
        const err = new Error('The operation timed out');
        err.name = 'TimeoutError';
        throw err;
      }
      return origFetch(url, opts);
    };

    const timeoutRefund = await h.req('POST', `/api/admin/orders/${orderId}/refund`, {
      token: adminToken,
      body: { reason: 'Timeout retry' },
    });
    assert.equal(timeoutRefund.status, 503);
    assert.equal(timeoutRefund.data.error.code, 'RAZORPAY_REFUND_FAILED');
    assert.match(timeoutRefund.data.error.message, /timed out/i);
    assert.equal((await h.app.db.all('SELECT * FROM refunds WHERE order_id = ?', [orderId])).length, 0);

    // 3. Mock Razorpay HTTP 200 success -> creates processed refund
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith('https://api.razorpay.com/')) {
        return new Response(JSON.stringify({ id: 'rfnd_mock_ok_6', status: 'processed' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(url, opts);
    };

    const okRefund = await h.req('POST', `/api/admin/orders/${orderId}/refund`, {
      token: adminToken,
      body: { reason: 'Approved refund' },
    });
    assert.equal(okRefund.status, 201);
    assert.equal(okRefund.data.refund.provider_refund_id, 'rfnd_mock_ok_6');
    assert.equal(okRefund.data.refund.status, 'processed');
  } finally {
    globalThis.fetch = origFetch;
    await h.close();
  }
});

test('BUG-007: post-commit notification failure does not fail POST /api/orders', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner7', email: 'o7@test.io', role: 'restaurant_owner' });
    const customer = await h.registerAndToken({ fullName: 'Cust7', email: 'c7@test.io', role: 'customer' });
    const { itemId } = await setupOrderableRestaurant(h, adminToken, owner.token);
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Cust7', line1: '7 Main', city: 'Bhagalpur', state: 'BR', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: itemId, quantity: 1 } });

    // Force notifications INSERT to fail after order transaction commits
    const origRun = h.app.db.run.bind(h.app.db);
    h.app.db.run = async (sql, params) => {
      if (String(sql).includes('INSERT INTO notifications')) {
        throw new Error('Simulated notification DB failure');
      }
      return origRun(sql, params);
    };

    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    h.app.db.run = origRun;

    assert.equal(orderRes.status, 201);
    assert.ok(orderRes.data.order.id);
    const persisted = await h.app.db.get('SELECT id FROM orders WHERE id = ?', [orderRes.data.order.id]);
    assert.ok(persisted);
  } finally {
    await h.close();
  }
});
