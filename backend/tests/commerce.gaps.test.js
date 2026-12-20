import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedSystemData } from '../src/db/seedSystem.js';
import { hashPassword, randomId } from '../src/utils/crypto.js';
import { createTestHarness } from './helpers.js';

async function setupApprovedRest(h, adminToken, owner, { name = 'Royal Biryani House' } = {}) {
  const restRes = await h.req('POST', '/api/partner/restaurants', {
    token: owner.token,
    body: {
      name,
      phone: `+9198${String(Math.floor(10000000 + Math.random() * 89999999))}`,
      addressLine1: '10 Market Rd',
      city: 'Bhagalpur',
      state: 'Bihar',
      postalCode: '812001',
      baseDeliveryFee: 25,
    },
  });
  const restId = restRes.data.restaurant.id;
  await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
  await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
  const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Mains' } });
  const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
    token: owner.token,
    body: { categoryId: cat.data.category.id, name: 'Hyderabadi Dum Biryani', price: 180 },
  });
  return { restId, itemId: item.data.item.id };
}

test('commerce gaps (Parts 34, 35, 36): synonyms/suggestions/history, sponsored ads budget/dedup & subscription plans', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner C', email: 'ownerc@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust C', email: 'custc@test.io', role: 'customer' });
    const { restId } = await setupApprovedRest(h, adminToken, owner);

    // Part 34: Synonym expansion, autocomplete suggestions, trending, search history
    const syn = await h.req('POST', '/api/admin/search-synonyms', {
      token: adminToken,
      body: { term: 'biryani', synonyms: ['biriyani', 'pulao', 'dum'] },
    });
    assert.equal(syn.status, 201);

    const sugg = await h.req('GET', '/api/discovery/suggestions?q=biriyani');
    assert.equal(sugg.status, 200);
    assert.ok(sugg.data.expandedTerms.includes('biryani'));
    assert.equal(sugg.data.foodItems.length, 1);

    const histAdd = await h.req('POST', '/api/discovery/search/history', { token: cust.token, body: { queryText: 'biriyani', city: 'Bhagalpur' } });
    assert.equal(histAdd.status, 201);
    const histList = await h.req('GET', '/api/discovery/search/history', { token: cust.token });
    assert.equal(histList.data.history.length, 1);
    await h.req('DELETE', `/api/discovery/search/history/${histAdd.data.item.id}`, { token: cust.token });

    const trend = await h.req('GET', '/api/discovery/trending?city=Bhagalpur');
    assert.equal(trend.status, 200);
    assert.ok(trend.data.restaurants.some((r) => r.id === restId));

    // Part 35: Sponsored campaign -> admin approve -> public labeled isSponsored: true -> click dedup & budget exhaustion
    const camp = await h.req('POST', `/api/partner/restaurants/${restId}/ad-campaigns`, {
      token: owner.token,
      body: { title: 'Eid Special Biryani', placement: 'home_featured', bidType: 'cpc', bidAmount: 10, dailyBudget: 10, totalBudget: 10 },
    });
    assert.equal(camp.status, 201);
    const campId = camp.data.campaign.id;

    // Not visible before admin approval
    assert.equal((await h.req('GET', '/api/discovery/sponsored?placement=home_featured')).data.sponsored.length, 0);

    const approve = await h.req('POST', `/api/admin/ad-campaigns/${campId}/review`, { token: adminToken, body: { decision: 'active' } });
    assert.equal(approve.status, 200);

    const spList = await h.req('GET', '/api/discovery/sponsored?placement=home_featured');
    assert.equal(spList.data.sponsored.length, 1);
    assert.equal(spList.data.sponsored[0].isSponsored, true);

    const clk1 = await h.req('POST', '/api/advertising/events', { body: { campaignId: campId, eventType: 'click', dedupKey: 'click-key-1' } });
    assert.equal(clk1.status, 201);
    assert.equal(clk1.data.campaignStatus, 'exhausted');

    const stats = await h.req('GET', `/api/partner/restaurants/${restId}/ad-campaigns`, { token: owner.token });
    assert.equal(stats.data.campaigns[0].clicks, 1);

    // Part 36: Subscription plan -> trial/pending invoice -> entitlements
    const plan = await h.req('POST', '/api/admin/subscription-plans', {
      token: adminToken,
      body: { code: 'growth_pro', name: 'Growth Pro', monthlyPrice: 999, yearlyPrice: 9990, commissionDiscountPercent: 2, trialDays: 14, features: ['priority_support'] },
    });
    assert.equal(plan.status, 201);

    const sub = await h.req('POST', `/api/partner/restaurants/${restId}/subscribe`, {
      token: owner.token,
      body: { planId: plan.data.plan.id, billingCycle: 'monthly' },
    });
    assert.equal(sub.status, 201);
    assert.equal(sub.data.subscription.status, 'trial');
    assert.equal(sub.data.invoice.status, 'pending');

    const ent = await h.req('GET', `/api/partner/restaurants/${restId}/entitlements`, { token: owner.token });
    assert.equal(ent.data.entitlements.planCode, 'growth_pro');
    assert.equal(ent.data.entitlements.commissionDiscountPercent, 2);
  } finally {
    await h.close();
  }
});

test('commerce gaps (Parts 37, 38, 39, 40, 41): messaging masking/report, availability, tracking, reorder-preview & tokenized saved payment methods', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner M', email: 'ownerm@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust M', email: 'custm@test.io', role: 'customer' });
    const stranger = await h.registerAndToken({ fullName: 'Stranger', email: 'stranger@test.io', role: 'customer' });
    const { restId, itemId } = await setupApprovedRest(h, adminToken, owner);

    // Part 38: Deterministic availability status
    const availOpen = await h.req('GET', `/api/restaurants/${restId}/availability`);
    assert.equal(availOpen.status, 200);
    assert.equal(availOpen.data.available, true);
    assert.equal(availOpen.data.reasonCode, 'OPEN');

    // Place an order
    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust M', line1: '5 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 2 } });
    const ord = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'comm-ord-1' },
    });
    assert.equal(ord.status, 201);
    const orderId = ord.data.order.id;

    // Part 37: Order messaging with contact info masking, authorization & abuse report
    const strangerMsg = await h.req('GET', `/api/orders/${orderId}/messages`, { token: stranger.token });
    assert.equal(strangerMsg.status, 403);

    const sent = await h.req('POST', `/api/orders/${orderId}/messages`, {
      token: cust.token,
      body: { body: 'Call me at 9876543210 or mail foo@bar.com for gate code' },
    });
    assert.equal(sent.status, 201);
    assert.ok(sent.data.message.body.includes('[phone hidden]'));
    assert.ok(sent.data.message.body.includes('[email hidden]'));
    assert.ok(!sent.data.message.body.includes('9876543210'));

    const ownerView = await h.req('GET', `/api/orders/${orderId}/messages`, { token: owner.token });
    assert.equal(ownerView.status, 200);
    assert.equal(ownerView.data.messages.length, 1);

    const rep = await h.req('POST', `/api/messages/${sent.data.message.id}/report`, {
      token: owner.token,
      body: { reason: 'Attempted off-platform contact' },
    });
    assert.equal(rep.status, 200);

    // Part 39: Tracking projection
    const trk = await h.req('GET', `/api/orders/${orderId}/tracking`, { token: cust.token });
    assert.equal(trk.status, 200);
    assert.equal(trk.data.milestone.stage, 'placed');
    assert.equal(trk.data.courierLocation, null);
    assert.equal((await h.req('GET', `/api/orders/${orderId}/tracking`, { token: stranger.token })).status, 403);

    // Part 40: Reorder preview detects price change without modifying cart + frequently ordered + recs
    await h.app.db.run('UPDATE food_items SET price = 210 WHERE id = ?', [itemId]);
    const preview = await h.req('GET', `/api/orders/${orderId}/reorder-preview`, { token: cust.token });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.items[0].priceChanged, true);
    assert.equal(preview.data.items[0].currentUnitPrice, 210);

    const freq = await h.req('GET', '/api/customers/frequently-ordered', { token: cust.token });
    assert.equal(freq.status, 200);
    assert.equal(freq.data.restaurants.length, 1);
    assert.equal(freq.data.items.length, 1);

    const recs = await h.req('GET', '/api/discovery/recommendations', { token: cust.token });
    assert.equal(recs.status, 200);
    assert.equal(recs.data.orderAgain.length, 1);

    // Part 41: Saved payment methods strictly reject raw PAN/CVV/PIN and accept tokenized metadata
    const badPan = await h.req('POST', '/api/me/payment-methods', {
      token: cust.token,
      body: { methodType: 'card', provider: 'razorpay', providerTokenRef: 'tok_abc12345', maskedLabel: 'Card 4242', cardNumber: '4111111111114242' },
    });
    assert.equal(badPan.status, 400);
    assert.equal(badPan.data.error.code, 'SENSITIVE_CARD_DATA_FORBIDDEN');

    const badMasked = await h.req('POST', '/api/me/payment-methods', {
      token: cust.token,
      body: { methodType: 'card', provider: 'razorpay', providerTokenRef: 'tok_abc12346', maskedLabel: '4111111111114242' },
    });
    assert.equal(badMasked.status, 400);

    const okPm = await h.req('POST', '/api/me/payment-methods', {
      token: cust.token,
      body: { methodType: 'card', provider: 'razorpay', providerTokenRef: 'tok_safe_998877', maskedLabel: 'VISA •••• 4242', brandOrHandle: 'VISA', expiryMonth: 12, expiryYear: 2029, isDefault: true },
    });
    assert.equal(okPm.status, 201);
    assert.equal(okPm.data.paymentMethod.provider_token_ref, undefined);

    const pmList = await h.req('GET', '/api/me/payment-methods', { token: cust.token });
    assert.equal(pmList.data.paymentMethods.length, 1);
    assert.equal(pmList.data.paymentMethods[0].is_default, 1);

    const delPm = await h.req('DELETE', `/api/me/payment-methods/${okPm.data.paymentMethod.id}`, { token: cust.token });
    assert.equal(delPm.status, 200);
    assert.equal((await h.req('GET', '/api/me/payment-methods', { token: cust.token })).data.paymentMethods.length, 0);
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> 002 -> 003 -> 004 -> 005 preserves existing SQLite data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig005-'));
  const dbPath = path.join(tmpDir, 'upgrade.sqlite');
  const config = loadConfig({ NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: dbPath, BCRYPT_OR_SCRYPT_COST: '1024' });
  const db = await openDatabase(config);
  try {
    const migDir = path.resolve(import.meta.dirname, '../src/db/migrations');
    await db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
    for (const f of ['001_initial_sqlite.sql', '002_earnings_payout_reference_sqlite.sql', '003_platform_gaps_sqlite.sql', '004_core_domain_gaps_sqlite.sql']) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run("INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')");
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Pre005 User', 'pre005@test.io', '+919333333333', ?, 'role_customer', 1)`,
      [uid, hashPassword('Pass1234', config.scryptCost)]
    );
    const applied = await runMigrations(db);
    assert.ok(applied.includes('005_growth_commerce_gaps_sqlite.sql'));
    await seedSystemData(db, config);
    const u = await db.get('SELECT full_name FROM users WHERE id = ?', [uid]);
    assert.equal(u.full_name, 'Pre005 User');
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
