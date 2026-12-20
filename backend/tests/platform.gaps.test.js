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

async function setupApprovedRestaurantWithItem(h, adminToken, owner, { name = 'Zone Kitchen', city = 'Bhagalpur', lat = 25.2425, lng = 86.9842 } = {}) {
  const restRes = await h.req('POST', '/api/partner/restaurants', {
    token: owner.token,
    body: {
      name,
      phone: `+9198${String(Math.floor(10000000 + Math.random() * 89999999))}`,
      addressLine1: '10 Station Rd',
      city,
      state: 'Bihar',
      postalCode: '812001',
      latitude: lat,
      longitude: lng,
      baseDeliveryFee: 25,
    },
  });
  assert.equal(restRes.status, 201);
  const restId = restRes.data.restaurant.id;
  await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
  await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
  const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Mains' } });
  const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
    token: owner.token,
    body: { categoryId: cat.data.category.id, name: 'Dum Biryani', price: 160 },
  });
  return { restId, itemId: item.data.item.id };
}

test('platform gaps: X-Request-Id, /api/v1 alias, metrics, audit hash-chain, filters, CSV & append-only', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);

    // X-Request-Id echoed when valid, generated when omitted, and /api/v1 alias works
    const v1 = await h.req('GET', '/api/v1/health', { headers: { 'X-Request-Id': 'req-test-123456' } });
    assert.equal(v1.status, 200);
    assert.equal(v1.headers.get('x-request-id'), 'req-test-123456');
    assert.equal(v1.headers.get('x-api-version'), 'v1');

    const autoReq = await h.req('GET', '/api/health');
    assert.ok(autoReq.headers.get('x-request-id'));

    // Register a customer so auth.registered logs proper actor id & role
    const cust = await h.registerAndToken({ fullName: 'Chain User', email: 'chain@test.io', role: 'customer' });

    const metricsRes = await h.req('GET', '/api/admin/metrics', { token: adminToken });
    assert.equal(metricsRes.status, 200);
    assert.equal(metricsRes.data.service, 'zabeat-backend');
    assert.ok(metricsRes.data.metrics.totalRequests >= 2);

    const logsRes = await h.req('GET', `/api/admin/audit-logs?action=auth.registered&targetId=${cust.user.id}`, { token: adminToken });
    assert.equal(logsRes.status, 200);
    assert.equal(logsRes.data.logs.length, 1);
    assert.equal(logsRes.data.logs[0].actor_user_id, cust.user.id);
    assert.equal(logsRes.data.logs[0].actor_role, 'customer');

    const verifyRes = await h.req('GET', '/api/admin/audit-logs/verify', { token: adminToken });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.valid, true);
    assert.ok(verifyRes.data.checked >= 1);
    assert.ok(verifyRes.data.latestHash);

    const csvRes = await h.req('GET', '/api/admin/audit-logs/export.csv?action=auth.registered', { token: adminToken });
    assert.equal(csvRes.status, 200);
    assert.ok(String(csvRes.headers.get('content-disposition') || '').includes('zabeat-audit-logs.csv'));
    assert.ok(csvRes.data.includes('auth.registered'));

    if (h.app.db.dialect === 'sqlite') {
      const logId = logsRes.data.logs[0].id;
      await assert.rejects(() => h.app.db.run("UPDATE admin_audit_logs SET action = 'tampered' WHERE id = ?", [logId]));
      await assert.rejects(() => h.app.db.run('DELETE FROM admin_audit_logs WHERE id = ?', [logId]));
    }
  } finally {
    await h.close();
  }
});

test('platform gaps: per-account login lockout and reset on unlock', async () => {
  const h = await createTestHarness({ LOGIN_LOCKOUT_MAX_ATTEMPTS: '5', LOGIN_LOCKOUT_MINUTES: '15' });
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const cust = await h.registerAndToken({ fullName: 'Lock User', email: 'lock@test.io', password: 'RightPassword1', role: 'customer' });

    for (let i = 0; i < 5; i++) {
      const bad = await h.req('POST', '/api/auth/login', { body: { identifier: cust.user.email, password: 'WrongPassword1' } });
      assert.equal(bad.status, 401);
    }

    // Even with the right password, locked account returns 429
    const locked = await h.req('POST', '/api/auth/login', { body: { identifier: cust.user.email, password: 'RightPassword1' } });
    assert.equal(locked.status, 429);

    const audit = await h.req('GET', `/api/admin/audit-logs?action=auth.account_locked&targetId=${cust.user.id}`, { token: adminToken });
    assert.equal(audit.data.logs.length, 1);

    // Clearing lock restores normal login and resets failed_login_attempts
    await h.app.db.run('UPDATE users SET locked_until = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), cust.user.id]);
    const ok = await h.req('POST', '/api/auth/login', { body: { identifier: cust.user.email, password: 'RightPassword1' } });
    assert.equal(ok.status, 200);
    const row = await h.app.db.get('SELECT failed_login_attempts, locked_until FROM users WHERE id = ?', [cust.user.id]);
    assert.equal(row.failed_login_attempts, 0);
    assert.equal(row.locked_until, null);
  } finally {
    await h.close();
  }
});

test('platform gaps: feature flags (city scope), maintenance mode, granular roles & maker-checker approvals', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount('super1@zabeat.test');
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const admin2Creds = await h.createAdminAccount('super2@zabeat.test');
    const admin2Token = await h.loginToken(admin2Creds.email, admin2Creds.password);

    // City-scoped feature flag
    const flagRes = await h.req('POST', '/api/admin/feature-flags', {
      token: adminToken,
      body: { key: 'pilot_express', description: 'Express delivery', isEnabled: true, scope: 'city', allowedCities: ['Bhagalpur'] },
    });
    assert.equal(flagRes.status, 201);

    const cfgNoCity = await h.req('GET', '/api/config/public');
    assert.equal(cfgNoCity.data.featureFlags.pilot_express, false);

    const cfgBgp = await h.req('GET', '/api/config/public?city=bhagalpur');
    assert.equal(cfgBgp.data.featureFlags.pilot_express, true);

    const cfgDel = await h.req('GET', '/api/config/public?city=delhi');
    assert.equal(cfgDel.data.featureFlags.pilot_express, false);

    // Granular roles seeded & assignable + self-demotion prevented
    const rolesRes = await h.req('GET', '/api/admin/roles', { token: adminToken });
    const roleNames = rolesRes.data.roles.map((r) => r.name);
    for (const r of ['finance_admin', 'support_admin', 'halal_verifier']) {
      assert.ok(roleNames.includes(r), `Expected seeded role ${r}`);
    }

    const staff = await h.registerAndToken({ fullName: 'Staff Fin', email: 'fin@test.io', role: 'customer' });
    const promote = await h.req('PATCH', `/api/admin/users/${staff.user.id}/role`, { token: adminToken, body: { role: 'finance_admin' } });
    assert.equal(promote.status, 200);
    assert.equal(promote.data.role, 'finance_admin');

    const selfDemote = await h.req('PATCH', `/api/admin/users/${adminCreds.id}/role`, { token: adminToken, body: { role: 'customer' } });
    assert.equal(selfDemote.status, 400);

    // Maker-checker approval workflow
    const reqApproval = await h.req('POST', '/api/admin/approvals', {
      token: adminToken,
      body: { requestType: 'refund', targetType: 'order', targetId: 'ord-1', reason: 'Customer goodwill refund' },
    });
    assert.equal(reqApproval.status, 201);
    const approvalId = reqApproval.data.approval.id;

    const selfApprove = await h.req('POST', `/api/admin/approvals/${approvalId}/review`, {
      token: adminToken,
      body: { decision: 'approved' },
    });
    assert.equal(selfApprove.status, 403);

    const peerApprove = await h.req('POST', `/api/admin/approvals/${approvalId}/review`, {
      token: admin2Token,
      body: { decision: 'approved', reviewNotes: 'Verified receipt.' },
    });
    assert.equal(peerApprove.status, 200);
    assert.equal(peerApprove.data.approval.status, 'approved');

    // Maintenance mode blocks public customer endpoints while exempting health/config/admin/login
    const setMaint = await h.req('PUT', '/api/admin/settings', { token: adminToken, body: { settings: { maintenance_mode: true } } });
    assert.equal(setMaint.status, 200);
    const blocked = await h.req('GET', '/api/restaurants');
    assert.equal(blocked.status, 503);
    assert.equal(blocked.data.error.code, 'MAINTENANCE_MODE');
    assert.equal((await h.req('GET', '/api/health')).status, 200);
    assert.equal((await h.req('GET', '/api/config/public')).data.maintenanceMode, true);
    assert.equal((await h.req('GET', '/api/admin/metrics', { token: adminToken })).status, 200);
  } finally {
    await h.close();
  }
});

test('platform gaps: service areas, operating hours/closures, favorites, auto-assign, analytics, outbox & privacy', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner P', email: 'ownerp@test.io', role: 'restaurant_owner' });

    // Attribution capture on register
    const custReg = await h.req('POST', '/api/auth/register', {
      body: {
        fullName: 'Attr Customer',
        email: 'attr@test.io',
        phone: '+919900001122',
        password: 'Password123',
        utmSource: 'instagram',
        utmMedium: 'social',
        utmCampaign: 'bgp_launch',
      },
    });
    assert.equal(custReg.status, 201);
    const cust = { user: custReg.data.user, token: custReg.data.tokens.accessToken };

    // Service areas
    const sa = await h.req('POST', '/api/admin/service-areas', {
      token: adminToken,
      body: { state: 'Bihar', district: 'Bhagalpur', city: 'Bhagalpur', postalCode: '812001', launchStage: 'pilot' },
    });
    assert.equal(sa.status, 201);
    const pubSa = await h.req('GET', '/api/service-areas?city=Bhagalpur');
    assert.equal(pubSa.status, 200);
    assert.equal(pubSa.data.serviceAreas.length, 1);

    const { restId, itemId } = await setupApprovedRestaurantWithItem(h, adminToken, owner);

    // Search analytics logs both hits and zero-result queries
    await h.req('GET', '/api/restaurants?q=Zone');
    await h.req('GET', '/api/restaurants?q=zzznomatchzzz');

    const growth = await h.req('GET', '/api/admin/analytics/growth', { token: adminToken });
    assert.equal(growth.status, 200);
    assert.ok(growth.data.byChannel.some((c) => c.channel === 'instagram'));

    const searchAn = await h.req('GET', '/api/admin/analytics/search', { token: adminToken });
    assert.equal(searchAn.status, 200);
    assert.ok(searchAn.data.zeroResultQueries.some((z) => z.query === 'zzznomatchzzz'));

    // Favorites
    const favAdd = await h.req('POST', '/api/favorites', { token: cust.token, body: { targetType: 'restaurant', targetId: restId } });
    assert.equal(favAdd.status, 201);
    const favItemAdd = await h.req('POST', '/api/favorites', { token: cust.token, body: { targetType: 'food_item', targetId: itemId } });
    assert.equal(favItemAdd.status, 201);
    const favList = await h.req('GET', '/api/favorites', { token: cust.token });
    assert.equal(favList.data.restaurants.length, 1);
    assert.equal(favList.data.foodItems.length, 1);
    await h.req('DELETE', `/api/favorites/food_item/${itemId}`, { token: cust.token });

    // Operating hours & closure validation
    const badClosure = await h.req('POST', `/api/partner/restaurants/${restId}/closures`, {
      token: owner.token,
      body: { startsAt: 'not-a-valid-ts', endsAt: 'also-invalid-ts' },
    });
    assert.equal(badClosure.status, 400);

    const hoursRes = await h.req('PUT', `/api/partner/restaurants/${restId}/hours`, {
      token: owner.token,
      body: {
        hours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, openTime: '00:00', closeTime: '23:59', isClosed: false })),
      },
    });
    assert.equal(hoursRes.status, 200);

    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Attr Customer', line1: '5 Main Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: itemId, quantity: 1 } });

    const closure = await h.req('POST', `/api/partner/restaurants/${restId}/closures`, {
      token: owner.token,
      body: {
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 3600_000).toISOString(),
        reason: 'Maintenance',
      },
    });
    assert.equal(closure.status, 201);

    const closedOrder = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'closed-test-1' },
    });
    assert.equal(closedOrder.status, 400);
    assert.equal(closedOrder.data.error.code, 'RESTAURANT_TEMP_CLOSED');

    await h.req('DELETE', `/api/partner/restaurants/${restId}/closures/${closure.data.closure.id}`, { token: owner.token });

    // Order placement enqueues transactional outbox event
    const placed = await h.req('POST', '/api/orders', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod', idempotencyKey: 'open-test-1' },
    });
    assert.equal(placed.status, 201);
    const orderId = placed.data.order.id;

    const outbox = await h.req('GET', '/api/admin/outbox?status=pending', { token: adminToken });
    assert.equal(outbox.status, 200);
    assert.ok(outbox.data.events.some((e) => e.event_type === 'order.placed' && e.aggregate_id === orderId));

    // Move order to ready_for_pickup & test auto-assign nearest online approved delivery partner
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'confirmed' } })).status, 200);
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'preparing' } })).status, 200);
    assert.equal((await h.req('PATCH', `/api/orders/${orderId}/status`, { token: owner.token, body: { status: 'ready_for_pickup' } })).status, 200);

    const farRider = await h.registerAndToken({ fullName: 'Far Rider', email: 'far@test.io', role: 'delivery_partner' });
    const nearRider = await h.registerAndToken({ fullName: 'Near Rider', email: 'near@test.io', role: 'delivery_partner' });
    const farId = randomId();
    const nearId = randomId();
    await h.app.db.run(
      `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, approval_status, is_online, current_latitude, current_longitude)
       VALUES (?, ?, 'motorcycle', 'BR10AB1001', 'DL-FAR-001', 'approved', 1, 25.5000, 87.3000)`,
      [farId, farRider.user.id]
    );
    await h.app.db.run(
      `INSERT INTO delivery_partners (id, user_id, vehicle_type, vehicle_number, license_number, approval_status, is_online, current_latitude, current_longitude)
       VALUES (?, ?, 'motorcycle', 'BR10AB1002', 'DL-NEAR-002', 'approved', 1, 25.2430, 86.9850)`,
      [nearId, nearRider.user.id]
    );

    const autoAssign = await h.req('POST', `/api/admin/orders/${orderId}/auto-assign-delivery`, { token: adminToken });
    assert.equal(autoAssign.status, 200);
    assert.equal(autoAssign.data.assignedPartner.id, nearId);
    assert.equal(autoAssign.data.order.status, 'assigned_to_delivery_partner');

    // Privacy: consents, DSAR export (no password_hash) & account anonymization keeping order record
    const cons = await h.req('POST', '/api/me/consents', {
      token: cust.token,
      body: { consentType: 'marketing_push', granted: true, policyVersion: '1.1' },
    });
    assert.equal(cons.status, 201);
    const exp = await h.req('GET', '/api/me/export', { token: cust.token });
    assert.equal(exp.status, 200);
    assert.equal(exp.data.profile.password_hash, undefined);
    assert.equal(exp.data.orders.length, 1);

    const delReq = await h.req('POST', '/api/me/delete-request', { token: cust.token, body: { reason: 'Privacy request' } });
    assert.equal(delReq.status, 201);
    const proc = await h.req('POST', `/api/admin/privacy/deletion-requests/${delReq.data.request.id}/process`, {
      token: adminToken,
      body: { decision: 'completed' },
    });
    assert.equal(proc.status, 200);
    assert.equal(proc.data.request.status, 'completed');

    const anonUser = await h.app.db.get('SELECT full_name, email, phone, is_active FROM users WHERE id = ?', [cust.user.id]);
    assert.ok(anonUser.full_name.startsWith('Deleted User '));
    assert.equal(anonUser.phone, null);
    assert.equal(anonUser.is_active, 0);
    assert.ok(await h.app.db.get('SELECT id FROM orders WHERE id = ?', [orderId]), 'Order record must be preserved for tax/audit');
    assert.equal((await h.req('GET', '/api/auth/me', { token: cust.token })).status, 401);
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> 002 -> 003 preserves pre-existing SQLite users & audit logs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig003-'));
  const dbPath = path.join(tmpDir, 'upgrade.sqlite');
  const config = loadConfig({ NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: dbPath, BCRYPT_OR_SCRYPT_COST: '1024' });
  const db = await openDatabase(config);
  try {
    const migDir = path.resolve(import.meta.dirname, '../src/db/migrations');
    await db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
    for (const f of ['001_initial_sqlite.sql', '002_earnings_payout_reference_sqlite.sql']) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run(
      "INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')"
    );
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Legacy Customer', 'legacy@test.io', '+919111111111', ?, 'role_customer', 1)`,
      [uid, hashPassword('LegacyPass1', config.scryptCost)]
    );
    const aid = randomId();
    await db.run(
      `INSERT INTO admin_audit_logs (id, actor_user_id, actor_role, action, target_type, target_id, metadata_json)
       VALUES (?, ?, 'customer', 'legacy.action', 'user', ?, '{}')`,
      [aid, uid, uid]
    );

    const applied = await runMigrations(db);
    assert.ok(applied.includes('003_platform_gaps_sqlite.sql'));
    await seedSystemData(db, config);

    const user = await db.get('SELECT full_name, failed_login_attempts, locked_until FROM users WHERE id = ?', [uid]);
    assert.equal(user.full_name, 'Legacy Customer');
    assert.equal(user.failed_login_attempts, 0);
    assert.equal(user.locked_until, null);

    const audit = await db.get('SELECT action, entry_hash FROM admin_audit_logs WHERE id = ?', [aid]);
    assert.equal(audit.action, 'legacy.action');
    assert.equal(audit.entry_hash, null);
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
