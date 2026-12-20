import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedSystemData } from '../src/db/seedSystem.js';
import { hashPassword, randomId } from '../src/utils/crypto.js';
import { postBalancedJournal } from '../src/services/ledgerService.js';
import { createTestHarness } from './helpers.js';

async function setupRest(h, adminToken, owner, { name = 'Domain Kitchen', lat = 25.2425, lng = 86.9842, baseDeliveryFee = 30 } = {}) {
  const restRes = await h.req('POST', '/api/partner/restaurants', {
    token: owner.token,
    body: {
      name,
      phone: `+9198${String(Math.floor(10000000 + Math.random() * 89999999))}`,
      addressLine1: '1 Main Rd',
      city: 'Bhagalpur',
      state: 'Bihar',
      postalCode: '812001',
      latitude: lat,
      longitude: lng,
      baseDeliveryFee,
    },
  });
  const restId = restRes.data.restaurant.id;
  await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
  await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
  const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Biryani' } });
  const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
    token: owner.token,
    body: { categoryId: cat.data.category.id, name: 'Royal Biryani', price: 200 },
  });
  return { restId, catId: cat.data.category.id, itemId: item.data.item.id };
}

test('domain gaps (Parts 15 & 16): webhook audit/dedup, payment_attempts, balanced ledger, trial balance & COD reconciliation', async () => {
  const h = await createTestHarness({
    PAYMENT_PROVIDER: 'sandbox_hmac',
    PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-12345',
    ENABLED_PAYMENT_METHODS: 'cod,upi,online,card',
  });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner L', email: 'ownerl@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust L', email: 'custl@test.io', role: 'customer' });
    const rider = await h.registerAndToken({ fullName: 'Rider L', email: 'riderl@test.io', role: 'delivery_partner' });

    const { restId, itemId } = await setupRest(h, adminToken, owner);
    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust L', line1: '2 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });

    // Reject unbalanced manual ledger journal
    await assert.rejects(() => postBalancedJournal(h.app.db, {
      sourceModule: 'test',
      journalType: 'bad',
      entries: [
        { accountCode: '1010', debit: 100, credit: 0 },
        { accountCode: '2010', debit: 0, credit: 90 },
      ],
    }));

    // Online order + retry + invalid signature webhook audit + valid webhook + dedup
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 1 } });
    const ord = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'upi', idempotencyKey: 'dom-upi-1' },
    });
    assert.equal(ord.status, 201);
    const orderId = ord.data.order.id;

    const retry = await h.req('POST', '/api/payments/retry', { token: cust.token, body: { orderId, paymentMethod: 'upi' } });
    assert.equal(retry.status, 201);
    const providerOrderId = retry.data.payment.providerOrderId;

    const payload = JSON.stringify({
      eventId: 'evt_domain_001',
      event: 'payment.succeeded',
      providerOrderId,
      providerPaymentId: 'pay_dom_001',
      amount: ord.data.order.total_amount,
    });
    const badWh = await h.req('POST', '/api/payments/webhook', { rawBody: payload, headers: { 'X-Payment-Signature': 'bad-sig' } });
    assert.equal(badWh.status, 401);

    const goodSig = createHmac('sha256', 'test-webhook-secret-12345').update(payload).digest('hex');
    const goodWh = await h.req('POST', '/api/payments/webhook', { rawBody: payload, headers: { 'X-Payment-Signature': goodSig } });
    assert.equal(goodWh.status, 200);
    assert.equal(goodWh.data.status, 'succeeded');

    const dupWh = await h.req('POST', '/api/payments/webhook', { rawBody: payload, headers: { 'X-Payment-Signature': goodSig } });
    assert.equal(dupWh.status, 200);
    assert.equal(dupWh.data.deduplicated, true);

    const hooks = await h.req('GET', '/api/admin/payments/webhooks', { token: adminToken });
    assert.equal(hooks.status, 200);
    assert.ok(hooks.data.events.some((e) => e.signature_valid === 0));
    assert.ok(hooks.data.events.some((e) => e.processing_status === 'processed'));

    const recon = await h.req('GET', '/api/admin/payments/reconciliation', { token: adminToken });
    assert.equal(recon.status, 200);
    assert.equal(recon.data.mismatches.length, 0);
    assert.ok(recon.data.totalAttempts >= 1);

    // COD order delivery -> cod_collections + deposit reconciliation -> balanced trial balance
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 1 } });
    const codOrd = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'dom-cod-1' },
    });
    assert.equal(codOrd.status, 201);
    const codOrderId = codOrd.data.order.id;

    const dpId = randomId();
    await h.app.db.run(
      `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, approval_status, is_online)
       VALUES (?, ?, 'motorcycle', 'BR10CC1111', 'DL-COD-1', 'approved', 1)`,
      [dpId, rider.user.id]
    );
    await h.req('PATCH', `/api/orders/${codOrderId}/status`, { token: adminToken, body: { status: 'confirmed' } });
    await h.req('PATCH', `/api/orders/${codOrderId}/status`, { token: adminToken, body: { status: 'preparing' } });
    await h.req('PATCH', `/api/orders/${codOrderId}/status`, { token: adminToken, body: { status: 'ready_for_pickup' } });
    await h.req('POST', `/api/admin/orders/${codOrderId}/assign-delivery`, { token: adminToken, body: { deliveryPartnerId: dpId } });
    await h.req('PATCH', `/api/orders/${codOrderId}/status`, { token: adminToken, body: { status: 'picked_up' } });
    await h.req('PATCH', `/api/admin/orders/${codOrderId}/status`, { token: adminToken, body: { status: 'delivered' } });

    const codList = await h.req('GET', '/api/admin/finance/cod-collections?status=collected', { token: adminToken });
    assert.equal(codList.status, 200);
    assert.equal(codList.data.collections.length, 1);

    const dep = await h.req('POST', `/api/admin/finance/cod-collections/${codList.data.collections[0].id}/reconcile`, {
      token: adminToken,
      body: { status: 'deposited', notes: 'Bank deposit verified' },
    });
    assert.equal(dep.status, 200);
    assert.equal(dep.data.codCollection.status, 'deposited');

    const tb = await h.req('GET', '/api/admin/finance/trial-balance', { token: adminToken });
    assert.equal(tb.status, 200);
    assert.equal(tb.data.balanced, true);
    assert.ok(tb.data.totalDebits > 0);
    assert.equal(tb.data.totalDebits, tb.data.totalCredits);

    const ledger = await h.req('GET', '/api/admin/finance/ledger', { token: adminToken });
    assert.equal(ledger.status, 200);
    assert.ok(ledger.data.journals.length >= 3);
  } finally {
    await h.close();
  }
});

test('domain gaps (Parts 17, 19, 20, 21): failed delivery return, special hours, capacity, staff KDS, groups & menu schedules', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner Ops', email: 'ownerops@test.io', role: 'restaurant_owner' });
    const staffUser = await h.registerAndToken({ fullName: 'Chef Ali', email: 'chef@test.io', role: 'customer' });
    const cust = await h.registerAndToken({ fullName: 'Cust Ops', email: 'custops@test.io', role: 'customer' });
    const rider = await h.registerAndToken({ fullName: 'Rider Ops', email: 'riderops@test.io', role: 'delivery_partner' });

    const { restId, catId, itemId } = await setupRest(h, adminToken, owner);

    // Multi-branch group
    const grp = await h.req('POST', '/api/partner/restaurant-groups', { token: owner.token, body: { name: 'Zabeat Royal Group' } });
    assert.equal(grp.status, 201);
    const link = await h.req('POST', `/api/partner/restaurant-groups/${grp.data.group.id}/branches/${restId}`, {
      token: owner.token,
      body: { branchLabel: 'Station Road Branch' },
    });
    assert.equal(link.status, 200);

    // Menu schedule
    const sched = await h.req('POST', `/api/partner/restaurants/${restId}/menu-schedules`, {
      token: owner.token,
      body: { categoryId: catId, name: 'Lunch Window', startTime: '11:00', endTime: '16:00' },
    });
    assert.equal(sched.status, 201);

    // Staff sub-account accesses KDS board
    const addStaff = await h.req('POST', `/api/partner/restaurants/${restId}/staff`, {
      token: owner.token,
      body: { userId: staffUser.user.id, staffRole: 'kitchen' },
    });
    assert.equal(addStaff.status, 201);
    const kdsEmpty = await h.req('GET', `/api/partner/restaurants/${restId}/kitchen/orders`, { token: staffUser.token });
    assert.equal(kdsEmpty.status, 200);

    // Special hours (holiday closure overrides open restaurant)
    const today = new Date().toISOString().slice(0, 10);
    await h.req('PUT', `/api/partner/restaurants/${restId}/special-hours`, {
      token: owner.token,
      body: { specialDate: today, label: 'Eid Holiday', isClosed: true },
    });
    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust Ops', line1: '3 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 1 } });
    const holidayOrd = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'hol-1' },
    });
    assert.equal(holidayOrd.status, 400);
    assert.equal(holidayOrd.data.error.code, 'RESTAURANT_CLOSED_SPECIAL_HOURS');
    await h.req('DELETE', `/api/partner/restaurants/${restId}/special-hours/${today}`, { token: owner.token });

    // Place 1 order, set capacity = 1, second order blocked by capacity limit
    const ord1 = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'cap-1' },
    });
    assert.equal(ord1.status, 201);
    await h.req('PATCH', `/api/partner/restaurants/${restId}/capacity`, { token: owner.token, body: { maxConcurrentOrders: 1 } });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 1 } });
    const capBlocked = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'cap-2' },
    });
    assert.equal(capBlocked.status, 400);
    assert.equal(capBlocked.data.error.code, 'RESTAURANT_AT_CAPACITY');

    // KDS now sees order 1
    const kds = await h.req('GET', `/api/partner/restaurants/${restId}/kitchen/orders`, { token: staffUser.token });
    assert.equal(kds.data.orders.length, 1);

    // Failed delivery + return-to-restaurant confirmation
    const dpId = randomId();
    await h.app.db.run(
      `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, approval_status, is_online)
       VALUES (?, ?, 'motorcycle', 'BR10DD2222', 'DL-FAIL-1', 'approved', 1)`,
      [dpId, rider.user.id]
    );
    await h.req('PATCH', `/api/orders/${ord1.data.order.id}/status`, { token: adminToken, body: { status: 'confirmed' } });
    await h.req('PATCH', `/api/orders/${ord1.data.order.id}/status`, { token: adminToken, body: { status: 'preparing' } });
    await h.req('PATCH', `/api/orders/${ord1.data.order.id}/status`, { token: adminToken, body: { status: 'ready_for_pickup' } });
    await h.req('POST', `/api/admin/orders/${ord1.data.order.id}/assign-delivery`, { token: adminToken, body: { deliveryPartnerId: dpId } });
    await h.req('PATCH', `/api/orders/${ord1.data.order.id}/status`, { token: adminToken, body: { status: 'picked_up' } });

    const failEvt = await h.req('POST', `/api/delivery/orders/${ord1.data.order.id}/fail`, {
      token: rider.token,
      body: { reasonCode: 'customer_unreachable', notes: 'Called 3 times', initiateReturn: true },
    });
    assert.equal(failEvt.status, 201);
    assert.equal(failEvt.data.failureEvent.return_status, 'return_initiated');

    const ret = await h.req('POST', `/api/delivery/orders/${ord1.data.order.id}/return-confirm`, { token: owner.token });
    assert.equal(ret.status, 200);
    assert.equal(ret.data.failureEvent.return_status, 'returned_to_restaurant');

    const sweep = await h.req('POST', '/api/admin/delivery/expire-offers', { token: adminToken, body: { olderThanMinutes: 5 } });
    assert.equal(sweep.status, 200);
  } finally {
    await h.close();
  }
});

test('domain gaps (Parts 22, 23, 24, 25, 26, 27): cart merge/snapshot, geocode 503, serviceability, slabs/free-delivery, promo budget/first-order & notification prefs/devices/outbox', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner D', email: 'ownerd@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust D', email: 'custd@test.io', role: 'customer' });
    const { restId, itemId } = await setupRest(h, adminToken, owner);

    // Part 22: Guest cart merge & priceChanged detection
    const merge = await h.req('POST', '/api/cart/merge', {
      token: cust.token,
      body: { items: [{ foodItemId: itemId, quantity: 2 }] },
    });
    assert.equal(merge.status, 200);
    assert.equal(merge.data.mergedCount, 1);
    assert.equal(merge.data.cart.items[0].priceChanged, false);

    await h.app.db.run('UPDATE food_items SET price = 250 WHERE id = ?', [itemId]);
    const cartAfterPrice = await h.req('GET', '/api/cart', { token: cust.token });
    assert.equal(cartAfterPrice.data.cart.items[0].priceChanged, true);

    // Part 23: Honest 503 when external Maps key absent
    const geo = await h.req('POST', '/api/location/geocode', { token: cust.token, body: { address: 'Bhagalpur Station Rd' } });
    assert.equal(geo.status, 503);
    assert.equal(geo.data.error.code, 'MAPS_PROVIDER_UNCONFIGURED');

    // Part 24: Serviceability check + exclusion zone + strict enforcement on POST /api/orders
    await h.req('POST', '/api/admin/service-areas', {
      token: adminToken,
      body: { state: 'Bihar', city: 'Bhagalpur', postalCode: '812001', launchStage: 'active' },
    });
    const okSvc = await h.req('POST', '/api/serviceability/check', { body: { city: 'Bhagalpur', postalCode: '812001' } });
    assert.equal(okSvc.status, 200);
    assert.equal(okSvc.data.serviceable, true);

    const outSvc = await h.req('POST', '/api/serviceability/check', { body: { city: 'UnknownCity', postalCode: '999999' } });
    assert.equal(outSvc.data.serviceable, false);

    const excl = await h.req('POST', '/api/admin/delivery-exclusion-zones', {
      token: adminToken,
      body: { city: 'Bhagalpur', postalCode: '812002', reason: 'Waterlogging' },
    });
    assert.equal(excl.status, 201);
    const exSvc = await h.req('POST', '/api/serviceability/check', { body: { city: 'Bhagalpur', postalCode: '812002' } });
    assert.equal(exSvc.data.reasonCode, 'EXCLUSION_ZONE');

    await h.req('PUT', '/api/admin/settings', { token: adminToken, body: { settings: { enforce_service_areas: true } } });
    const badAddr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Out', recipientName: 'Cust D', line1: '99 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812002' },
    });
    const blockedOrd = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: badAddr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'svc-block-1' },
    });
    assert.equal(blockedOrd.status, 400);
    assert.equal(blockedOrd.data.error.code, 'EXCLUSION_ZONE');
    await h.req('PUT', '/api/admin/settings', { token: adminToken, body: { settings: { enforce_service_areas: false } } });

    // Part 25: Distance slabs + free delivery threshold quote
    await h.req('POST', '/api/admin/delivery-pricing/slabs', { token: adminToken, body: { minKm: 0, maxKm: 5, fee: 35 } });
    const slabQuote = await h.req('POST', '/api/delivery-pricing/quote', { body: { distanceKm: 3, subtotal: 100 } });
    assert.equal(slabQuote.data.quote.deliveryFee, 35);
    assert.ok(slabQuote.data.quote.appliedRule.startsWith('distance_slab'));

    await h.req('PUT', '/api/admin/settings', { token: adminToken, body: { settings: { free_delivery_threshold: 400 } } });
    const freeQuote = await h.req('POST', '/api/delivery-pricing/quote', { body: { distanceKm: 3, subtotal: 500 } });
    assert.equal(freeQuote.data.quote.deliveryFee, 0);
    assert.equal(freeQuote.data.quote.appliedRule, 'free_delivery_threshold');

    // Part 26: Coupon funding source, firstOrderOnly & budgetLimit
    const cpn = await h.req('POST', '/api/admin/coupons', {
      token: adminToken,
      body: {
        code: 'FIRST50',
        title: 'First Order 50 Off',
        discountType: 'fixed',
        discountValue: 50,
        minOrderAmount: 100,
        fundingSource: 'platform',
        firstOrderOnly: true,
        budgetLimit: 60,
      },
    });
    assert.equal(cpn.status, 201);
    const avail = await h.req('GET', '/api/promotions/available', { token: cust.token });
    assert.ok(avail.data.promotions.some((p) => p.code === 'FIRST50' && p.firstOrderOnly === true));

    const applyCpn = await h.req('POST', '/api/cart/coupon', { token: cust.token, body: { code: 'FIRST50' } });
    assert.equal(applyCpn.status, 200);
    const okAddr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust D', line1: '1 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });
    const firstOrd = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: okAddr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'first-cpn-1' },
    });
    assert.equal(firstOrd.status, 201);
    assert.equal(firstOrd.data.order.discount_funding_source, 'platform');

    const availAfter = await h.req('GET', '/api/promotions/available', { token: cust.token });
    assert.ok(!availAfter.data.promotions.some((p) => p.code === 'FIRST50'), 'First-order coupon should hide after first order');

    // Part 27: Device tokens, preferences, templates & outbox dispatcher
    const dev = await h.req('POST', '/api/notifications/devices', {
      token: cust.token,
      body: { platform: 'android', pushToken: 'fcm_test_token_1234567890', appVersion: '1.0.0' },
    });
    assert.equal(dev.status, 201);

    const pref = await h.req('PUT', '/api/notifications/preferences', {
      token: cust.token,
      body: { eventCategory: 'promotions', inAppEnabled: true, pushEnabled: false, languageCode: 'hi' },
    });
    assert.equal(pref.status, 200);

    const tmpl = await h.req('POST', '/api/admin/notifications/templates', {
      token: adminToken,
      body: { templateCode: 'order_placed', eventType: 'order_placed', languageCode: 'hi', channel: 'in_app', titleTemplate: 'Order!', bodyTemplate: 'Aapka order confirm hua.' },
    });
    assert.equal(tmpl.status, 201);

    const outboxRun = await h.req('POST', '/api/admin/outbox/process', { token: adminToken, body: { limit: 10 } });
    assert.equal(outboxRun.status, 200);
    assert.ok(outboxRun.data.processed >= 1);
    assert.equal(outboxRun.data.remaining, 0);
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> 002 -> 003 -> 004 preserves existing SQLite data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig004-'));
  const dbPath = path.join(tmpDir, 'upgrade.sqlite');
  const config = loadConfig({ NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: dbPath, BCRYPT_OR_SCRYPT_COST: '1024' });
  const db = await openDatabase(config);
  try {
    const migDir = path.resolve(import.meta.dirname, '../src/db/migrations');
    await db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
    for (const f of ['001_initial_sqlite.sql', '002_earnings_payout_reference_sqlite.sql', '003_platform_gaps_sqlite.sql']) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run(
      "INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')"
    );
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Pre004 User', 'pre004@test.io', '+919222222222', ?, 'role_customer', 1)`,
      [uid, hashPassword('Pass1234', config.scryptCost)]
    );
    const applied = await runMigrations(db);
    assert.ok(applied.includes('004_core_domain_gaps_sqlite.sql'));
    await seedSystemData(db, config);
    const u = await db.get('SELECT full_name FROM users WHERE id = ?', [uid]);
    assert.equal(u.full_name, 'Pre004 User');
    const accCount = (await db.get('SELECT COUNT(*) AS c FROM financial_ledger_accounts')).c;
    assert.equal(accCount, 10);
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
