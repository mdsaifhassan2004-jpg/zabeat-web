import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness } from './helpers.js';

test('delivery: onboarding, approval, assignment, GPS ping, OTP-verified delivery, earnings & review', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner', email: 'rest@test.io', role: 'restaurant_owner' });
    const rider = await h.registerAndToken({ fullName: 'Yusuf Rider', email: 'rider@test.io', role: 'delivery_partner' });
    const customer = await h.registerAndToken({ fullName: 'Sara', email: 'sara@test.io', role: 'customer' });

    // Setup restaurant + item + order
    const rest = await h.req('POST', '/api/partner/restaurants', {
      token: owner.token,
      body: { name: 'Al-Noor', phone: '+919800000005', addressLine1: '8 Park', city: 'Mumbai', state: 'MH', postalCode: '400001', baseDeliveryFee: 40 },
    });
    const restId = rest.data.restaurant.id;
    await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
    await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
    const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Kebabs' } });
    const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: { categoryId: cat.data.category.id, name: 'Seekh Kebab', price: 300 },
    });
    const addr = await h.req('POST', '/api/addresses', {
      token: customer.token,
      body: { label: 'Home', recipientName: 'Sara', line1: '22 Marine Dr', city: 'Mumbai', state: 'MH', postalCode: '400002' },
    });
    await h.req('POST', '/api/cart/items', { token: customer.token, body: { foodItemId: item.data.item.id, quantity: 1 } });
    const orderRes = await h.req('POST', '/api/orders', {
      token: customer.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    const orderId = orderRes.data.order.id;

    // Rider submits onboarding & cannot go online before admin approval
    const onboard = await h.req('POST', '/api/delivery/onboarding', {
      token: rider.token,
      body: { vehicleType: 'motorcycle', vehicleNumber: 'MH01AB1234', licenseNumber: 'DL-998877' },
    });
    assert.equal(onboard.status, 201);
    const partnerId = onboard.data.partner.id;

    const prematureOnline = await h.req('PATCH', '/api/delivery/availability', { token: rider.token, body: { isOnline: true } });
    assert.equal(prematureOnline.status, 403);

    // Admin approves rider
    await h.req('POST', `/api/admin/delivery-partners/${partnerId}/approval`, { token: adminToken, body: { decision: 'approved' } });
    await h.req('PATCH', '/api/delivery/availability', { token: rider.token, body: { isOnline: true } });

    // Restaurant advances order to ready_for_pickup
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'confirmed' } })).status, 200);
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'preparing' } })).status, 200);
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'ready_for_pickup' } })).status, 200);

    // Rider sees & accepts delivery
    const avail = await h.req('GET', '/api/delivery/assignments', { token: rider.token });
    assert.equal(avail.data.available.length, 1);

    const accept = await h.req('POST', `/api/delivery/orders/${orderId}/accept`, { token: rider.token });
    assert.equal(accept.status, 200);

    // Rider confirms pickup & sends live GPS location
    assert.equal((await h.req('POST', `/api/delivery/orders/${orderId}/pickup`, { token: rider.token })).status, 200);
    const gps = await h.req('POST', `/api/delivery/orders/${orderId}/location`, {
      token: rider.token,
      body: { latitude: 18.928, longitude: 72.825, speedKmh: 28 },
    });
    assert.equal(gps.status, 200);

    // Customer sees OTP + live location; rider cannot see OTP
    const custView = await h.req('GET', `/api/orders/${orderId}`, { token: customer.token });
    assert.match(custView.data.order.deliveryOtp, /^\d{6}$/);
    assert.equal(custView.data.order.status, 'out_for_delivery');
    assert.equal(custView.data.order.latestLocations.length, 1);

    const riderView = await h.req('GET', `/api/orders/${orderId}`, { token: rider.token });
    assert.equal(riderView.data.order.deliveryOtp, null);

    // Wrong OTP rejected
    const badOtp = await h.req('POST', `/api/delivery/orders/${orderId}/complete`, {
      token: rider.token,
      body: { deliveryOtp: '000000' === custView.data.order.deliveryOtp ? '111111' : '000000' },
    });
    assert.equal(badOtp.status, 400);

    // Valid OTP completes delivery & generates restaurant + delivery earnings
    const goodOtp = await h.req('POST', `/api/delivery/orders/${orderId}/complete`, {
      token: rider.token,
      body: { deliveryOtp: custView.data.order.deliveryOtp },
    });
    assert.equal(goodOtp.status, 200);
    assert.equal(goodOtp.data.order.status, 'delivered');
    assert.equal(goodOtp.data.order.payment_status, 'paid');

    const restEarn = await h.req('GET', `/api/partner/restaurants/${restId}/earnings`, { token: owner.token });
    assert.equal(restEarn.data.summary.gross_total, 300);
    assert.equal(restEarn.data.summary.net_total, 255); // 15% default commission

    const riderEarn = await h.req('GET', '/api/delivery/earnings', { token: rider.token });
    assert.equal(riderEarn.data.summary.deliveries_count, 1);
    assert.ok(riderEarn.data.summary.total_earnings > 0);
    assert.equal(riderEarn.data.summary.today_earnings, riderEarn.data.summary.total_earnings);
    assert.equal(riderEarn.data.summary.weekly_earnings, riderEarn.data.summary.total_earnings);

    // Location updates rejected once order is delivered
    const postDeliveryGps = await h.req('POST', `/api/delivery/orders/${orderId}/location`, {
      token: rider.token,
      body: { latitude: 12.976, longitude: 77.602 },
    });
    assert.equal(postDeliveryGps.status, 409);

    // BUG-008: Pickup and completion return accurate error messages (not "Location updates")
    const postDeliveryPickup = await h.req('POST', `/api/delivery/orders/${orderId}/pickup`, {
      token: rider.token,
    });
    assert.equal(postDeliveryPickup.status, 409);
    assert.match(postDeliveryPickup.data.error.message, /^Pickup confirmation is only permitted during an active delivery/);

    const postDeliveryComplete = await h.req('POST', `/api/delivery/orders/${orderId}/complete`, {
      token: rider.token,
      body: { deliveryOtp: '123456' },
    });
    assert.equal(postDeliveryComplete.status, 409);
    assert.match(postDeliveryComplete.data.error.message, /^Delivery completion is only permitted during an active delivery/);

    // Customer leaves review
    const review = await h.req('POST', `/api/orders/${orderId}/review`, {
      token: customer.token,
      body: { restaurantRating: 5, deliveryRating: 5, comment: 'Fresh and hot!' },
    });
    assert.equal(review.status, 201);
  } finally {
    await h.close();
  }
});
