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
    const adminCreds = h.createAdminAccount();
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
    const adminCreds = h.createAdminAccount();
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
