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

async function setupRestAndDeliveredOrder(h, adminToken, owner, cust, rider) {
  const restRes = await h.req('POST', '/api/partner/restaurants', {
    token: owner.token,
    body: {
      name: 'Engagement Kitchen',
      phone: `+9198${String(Math.floor(10000000 + Math.random() * 89999999))}`,
      addressLine1: '1 Main Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001', baseDeliveryFee: 20,
    },
  });
  const restId = restRes.data.restaurant.id;
  await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
  await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
  const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Mains' } });
  const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
    token: owner.token,
    body: { categoryId: cat.data.category.id, name: 'Kebab Platter', price: 300 },
  });
  const addr = await h.req('POST', '/api/addresses', {
    token: cust.token,
    body: { label: 'Home', recipientName: 'Cust E', line1: '2 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
  });
  await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: item.data.item.id, quantity: 1 } });
  const ord = await h.req('POST', '/api/orders', {
    token: cust.token,
    body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: `eng-${randomId()}` },
  });
  const orderId = ord.data.order.id;
  const dpId = randomId();
  await h.app.db.run(
    `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, approval_status, is_online)
     VALUES (?, ?, 'motorcycle', 'BR10EE5555', 'DL-ENG-1', 'approved', 1)`,
    [dpId, rider.user.id]
  );
  await h.req('PATCH', `/api/orders/${orderId}/status`, { token: adminToken, body: { status: 'confirmed' } });
  await h.req('PATCH', `/api/orders/${orderId}/status`, { token: adminToken, body: { status: 'preparing' } });
  await h.req('PATCH', `/api/orders/${orderId}/status`, { token: adminToken, body: { status: 'ready_for_pickup' } });
  await h.req('POST', `/api/admin/orders/${orderId}/assign-delivery`, { token: adminToken, body: { deliveryPartnerId: dpId } });
  await h.req('PATCH', `/api/orders/${orderId}/status`, { token: adminToken, body: { status: 'picked_up' } });
  await h.req('PATCH', `/api/orders/${orderId}/status`, { token: adminToken, body: { status: 'delivered' } });
  return { restId, itemId: item.data.item.id, orderId };
}

test('engagement gaps (Parts 28 & 29): ticket threads, internal notes, CSAT, disputes & review replies/votes/reports', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner E', email: 'ownere@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust E', email: 'custe@test.io', role: 'customer' });
    const rider = await h.registerAndToken({ fullName: 'Rider E', email: 'ridere@test.io', role: 'delivery_partner' });
    const { restId, orderId } = await setupRestAndDeliveredOrder(h, adminToken, owner, cust, rider);

    // Part 28: Ticket thread + internal note hidden from customer + assign + CSAT
    const ticket = await h.req('POST', '/api/support/tickets', {
      token: cust.token,
      body: { subject: 'Missing chutney', message: 'Please help with missing item', orderId },
    });
    const tid = ticket.data.ticket.id;
    await h.req('POST', `/api/support/tickets/${tid}/messages`, { token: adminToken, body: { body: 'Internal escalation note', isInternal: true } });
    await h.req('POST', `/api/support/tickets/${tid}/messages`, { token: adminToken, body: { body: 'We are reviewing your request.' } });

    const custMsgs = await h.req('GET', `/api/support/tickets/${tid}/messages`, { token: cust.token });
    assert.equal(custMsgs.data.messages.length, 1);
    const adminMsgs = await h.req('GET', `/api/support/tickets/${tid}/messages`, { token: adminToken });
    assert.equal(adminMsgs.data.messages.length, 2);

    assert.equal((await h.req('PATCH', `/api/admin/support/tickets/${tid}/assign`, {
      token: adminToken,
      body: { assignedToUserId: adminCreds.id, escalated: true, slaHours: 4 },
    })).status, 200);
    assert.equal((await h.req('POST', `/api/support/tickets/${tid}/csat`, { token: cust.token, body: { rating: 5 } })).status, 200);

    // Dispute workflow
    const disp = await h.req('POST', '/api/disputes', {
      token: cust.token,
      body: { orderId, counterpartyType: 'restaurant', disputeType: 'missing_item', description: 'Raita was missing from box' },
    });
    assert.equal(disp.status, 201);
    const resolve = await h.req('PATCH', `/api/admin/disputes/${disp.data.dispute.id}`, {
      token: adminToken,
      body: { status: 'resolved_credit', resolutionNotes: 'Loyalty points issued.' },
    });
    assert.equal(resolve.status, 200);
    assert.ok(resolve.data.dispute.resolved_at);

    // Part 29: Review + restaurant reply + helpful vote + report
    const rev = await h.req('POST', `/api/orders/${orderId}/review`, {
      token: cust.token,
      body: { restaurantRating: 5, deliveryRating: 5, comment: 'Amazing kebab platter!' },
    });
    assert.equal(rev.status, 201);
    const rid = rev.data.review.id;

    assert.equal((await h.req('POST', `/api/reviews/${rid}/reply`, { token: owner.token, body: { body: 'Thank you for ordering!' } })).status, 201);
    const vote = await h.req('POST', `/api/reviews/${rid}/vote`, { token: adminToken, body: { isHelpful: true } });
    assert.equal(vote.data.helpfulCount, 1);

    const pubRevs = await h.req('GET', `/api/restaurants/${restId}/reviews`);
    assert.equal(pubRevs.status, 200);
    assert.equal(pubRevs.data.reviews[0].restaurant_reply, 'Thank you for ordering!');
    assert.equal(pubRevs.data.reviews[0].helpfulCount, 1);

    assert.equal((await h.req('POST', `/api/reviews/${rid}/report`, { token: owner.token, body: { reason: 'Checking report queue' } })).status, 201);
    assert.equal((await h.req('GET', '/api/admin/reviews/reports', { token: adminToken })).data.reports.length, 1);
  } finally {
    await h.close();
  }
});

test('engagement gaps (Parts 30, 31, 32, 33): loyalty auto-earn/redeem, referrals, preferences/completion/history & wishlist collections', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner L2', email: 'ownerl2@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust L2', email: 'custl2@test.io', role: 'customer' });
    const friend = await h.registerAndToken({ fullName: 'Friend L2', email: 'friendl2@test.io', role: 'customer' });
    const rider = await h.registerAndToken({ fullName: 'Rider L2', email: 'riderl2@test.io', role: 'delivery_partner' });

    const { restId, itemId } = await setupRestAndDeliveredOrder(h, adminToken, owner, cust, rider);

    // Part 30: Loyalty points auto-earned on delivered order + atomic redeem & overdraft guard
    const loy = await h.req('GET', '/api/me/loyalty', { token: cust.token });
    assert.equal(loy.status, 200);
    assert.ok(loy.data.account.available_points >= 30);

    const over = await h.req('POST', '/api/me/loyalty/redeem', { token: cust.token, body: { points: 99999 } });
    assert.equal(over.status, 409);

    const redeem = await h.req('POST', '/api/me/loyalty/redeem', { token: cust.token, body: { points: 10, reason: 'Coupon swap' } });
    assert.equal(redeem.status, 200);

    const tiers = await h.req('GET', '/api/loyalty/tiers');
    assert.equal(tiers.data.tiers.length, 3);

    // Part 31: Referral code generation, self-referral blocked, friend applies & qualifies
    const refInfo = await h.req('GET', '/api/me/referrals', { token: cust.token });
    assert.equal(refInfo.status, 200);
    const code = refInfo.data.code;

    const selfRef = await h.req('POST', '/api/referrals/apply', { token: cust.token, body: { code } });
    assert.equal(selfRef.status, 400);

    const applyRef = await h.req('POST', '/api/referrals/apply', { token: friend.token, body: { code } });
    assert.equal(applyRef.status, 201);

    const qual = await h.req('POST', `/api/admin/referrals/${applyRef.data.referral.id}/qualify`, { token: adminToken });
    assert.equal(qual.status, 200);
    assert.equal(qual.data.referral.status, 'rewarded');
    assert.equal((await h.req('GET', '/api/me/loyalty', { token: friend.token })).data.account.available_points, 50);

    // Part 32: Preferences, profile completion & change history
    const pref = await h.req('PUT', '/api/me/preferences', {
      token: cust.token,
      body: { preferredLanguage: 'hi', dietaryPrefs: ['halal_strict'], allergies: ['peanut'], cuisinePrefs: ['biryani'] },
    });
    assert.equal(pref.status, 200);
    const comp = await h.req('GET', '/api/me/profile-completion', { token: cust.token });
    assert.equal(comp.status, 200);
    assert.ok(comp.data.percent >= 50);

    await h.req('PATCH', '/api/auth/me', { token: cust.token, body: { fullName: 'Cust Renamed' } });
    const hist = await h.req('GET', '/api/me/profile-history', { token: cust.token });
    assert.ok(hist.data.history.some((x) => x.field_name === 'full_name' && x.new_value === 'Cust Renamed'));

    // Part 33: Custom wishlist collection & recently viewed items
    const col = await h.req('POST', '/api/favorites/collections', { token: cust.token, body: { name: 'Friday Biryani' } });
    assert.equal(col.status, 201);
    assert.equal((await h.req('POST', `/api/favorites/collections/${col.data.collection.id}/items`, {
      token: cust.token, body: { targetType: 'restaurant', targetId: restId },
    })).status, 201);
    const cols = await h.req('GET', '/api/favorites/collections', { token: cust.token });
    assert.equal(cols.data.collections[0].items.length, 1);

    assert.equal((await h.req('POST', '/api/me/recently-viewed', { token: cust.token, body: { targetType: 'food_item', targetId: itemId } })).status, 201);
    assert.equal((await h.req('GET', '/api/me/recently-viewed', { token: cust.token })).data.items.length, 1);
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> 002 -> 003 -> 004 -> 005 -> 006 preserves existing SQLite data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig006-'));
  const dbPath = path.join(tmpDir, 'upgrade.sqlite');
  const config = loadConfig({ NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: dbPath, BCRYPT_OR_SCRYPT_COST: '1024' });
  const db = await openDatabase(config);
  try {
    const migDir = path.resolve(import.meta.dirname, '../src/db/migrations');
    await db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
    for (const f of [
      '001_initial_sqlite.sql', '002_earnings_payout_reference_sqlite.sql',
      '003_platform_gaps_sqlite.sql', '004_core_domain_gaps_sqlite.sql', '005_growth_commerce_gaps_sqlite.sql',
    ]) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run("INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')");
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Pre006 User', 'pre006@test.io', '+919444444444', ?, 'role_customer', 1)`,
      [uid, hashPassword('Pass1234', config.scryptCost)]
    );
    const applied = await runMigrations(db);
    assert.ok(applied.includes('006_customer_experience_gaps_sqlite.sql'));
    await seedSystemData(db, config);
    assert.equal((await db.get('SELECT full_name FROM users WHERE id = ?', [uid])).full_name, 'Pre006 User');
    assert.equal((await db.get('SELECT COUNT(*) AS c FROM loyalty_tiers')).c, 3);
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
