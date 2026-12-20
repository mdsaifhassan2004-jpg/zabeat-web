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

test('foundation gaps (Parts 4, 5, 11, 13): live OpenAPI 3.1, session listing/logout-all, tax rules & checkout session price lock', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({ fullName: 'Owner F', email: 'ownerf@test.io', role: 'restaurant_owner' });
    const cust = await h.registerAndToken({ fullName: 'Cust F', email: 'custf@test.io', password: 'Password123', role: 'customer' });

    // Part 4: Live OpenAPI 3.1 generated from router
    const spec = await h.req('GET', '/api/openapi.json');
    assert.equal(spec.status, 200);
    assert.equal(spec.data.openapi, '3.1.0');
    assert.ok(Object.keys(spec.data.paths).length >= 200);
    assert.ok(spec.data.paths['/api/checkout/sessions']);
    assert.ok(spec.data.paths['/api/auth/logout-all']);

    // Part 5: Active sessions listing, single revoke & logout-all (never exposes token_hash)
    await h.req('POST', '/api/auth/login', { body: { identifier: cust.user.email, password: 'Password123' } });
    const sessList = await h.req('GET', '/api/auth/sessions', { token: cust.token });
    assert.equal(sessList.status, 200);
    assert.equal(sessList.data.sessions.length, 2);
    assert.equal(sessList.data.sessions[0].token_hash, undefined);

    const rev1 = await h.req('DELETE', `/api/auth/sessions/${sessList.data.sessions[0].id}`, { token: cust.token });
    assert.equal(rev1.status, 200);
    assert.equal((await h.req('GET', '/api/auth/sessions', { token: cust.token })).data.sessions.length, 1);

    const outAll = await h.req('POST', '/api/auth/logout-all', { token: cust.token });
    assert.equal(outAll.status, 200);
    assert.equal(outAll.data.revokedCount, 1);
    assert.equal((await h.req('GET', '/api/auth/sessions', { token: cust.token })).data.sessions.length, 0);

    // Part 11: Tax rules & public pricing rules
    const rule = await h.req('POST', '/api/admin/tax-rules', {
      token: adminToken,
      body: { code: 'GST_FOOD_5', name: 'GST Food 5%', appliesTo: 'food', ratePercent: 5, hsnSacCode: '996331' },
    });
    assert.equal(rule.status, 201);
    const patchRule = await h.req('PATCH', `/api/admin/tax-rules/${rule.data.taxRule.id}`, { token: adminToken, body: { ratePercent: 5 } });
    assert.equal(patchRule.status, 200);

    await h.req('PUT', '/api/admin/settings', { token: adminToken, body: { settings: { platform_fee_flat: 5 } } });
    const rules = await h.req('GET', '/api/pricing/rules');
    assert.equal(rules.status, 200);
    assert.equal(rules.data.platformFeeFlat, 5);
    assert.equal(rules.data.taxRules.length, 1);

    // Part 13: Checkout session with expiring server-side price lock
    const restRes = await h.req('POST', '/api/partner/restaurants', {
      token: owner.token,
      body: {
        name: 'Lock Kitchen', phone: '+919800009999', addressLine1: '1 Main Rd',
        city: 'Bhagalpur', state: 'Bihar', postalCode: '812001', baseDeliveryFee: 20,
      },
    });
    const restId = restRes.data.restaurant.id;
    await h.req('POST', `/api/admin/restaurants/${restId}/approval`, { token: adminToken, body: { decision: 'approved' } });
    await h.req('PATCH', `/api/partner/restaurants/${restId}`, { token: owner.token, body: { isAcceptingOrders: true } });
    const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, { token: owner.token, body: { name: 'Mains' } });
    const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: { categoryId: cat.data.category.id, name: 'Biryani Box', price: 200 },
    });
    await h.app.db.run('UPDATE food_items SET packaging_fee = 10 WHERE id = ?', [item.data.item.id]);

    const addr = await h.req('POST', '/api/addresses', {
      token: cust.token,
      body: { label: 'Home', recipientName: 'Cust F', line1: '2 Rd', city: 'Bhagalpur', state: 'Bihar', postalCode: '812001' },
    });
    await h.req('POST', '/api/cart/items', { token: cust.token, body: { foodItemId: item.data.item.id, quantity: 2 } });

    const sess = await h.req('POST', '/api/checkout/sessions', {
      token: cust.token,
      body: { addressId: addr.data.address.id, paymentMethod: 'cod' },
    });
    assert.equal(sess.status, 201);
    assert.equal(sess.data.session.pricing.packagingFee, 20);
    assert.equal(sess.data.session.pricing.platformFee, 5);
    assert.equal(sess.data.session.status, 'open');

    const getSess = await h.req('GET', `/api/checkout/sessions/${sess.data.session.id}`, { token: cust.token });
    assert.equal(getSess.status, 200);
    assert.equal(getSess.data.session.status, 'open');

    // Simulate expiry
    await h.app.db.run('UPDATE checkout_sessions SET expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), sess.data.session.id]);
    const expSess = await h.req('GET', `/api/checkout/sessions/${sess.data.session.id}`, { token: cust.token });
    assert.equal(expSess.data.session.status, 'expired');
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> ... -> 007 preserves existing SQLite data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig007-'));
  const dbPath = path.join(tmpDir, 'upgrade.sqlite');
  const config = loadConfig({ NODE_ENV: 'test', DB_CLIENT: 'sqlite', SQLITE_PATH: dbPath, BCRYPT_OR_SCRYPT_COST: '1024' });
  const db = await openDatabase(config);
  try {
    const migDir = path.resolve(import.meta.dirname, '../src/db/migrations');
    await db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
    for (const f of [
      '001_initial_sqlite.sql', '002_earnings_payout_reference_sqlite.sql',
      '003_platform_gaps_sqlite.sql', '004_core_domain_gaps_sqlite.sql',
      '005_growth_commerce_gaps_sqlite.sql', '006_customer_experience_gaps_sqlite.sql',
    ]) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run("INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')");
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Pre007 User', 'pre007@test.io', '+919555555555', ?, 'role_customer', 1)`,
      [uid, hashPassword('Pass1234', config.scryptCost)]
    );
    const applied = await runMigrations(db);
    assert.ok(applied.includes('007_foundations_checkout_tax_sqlite.sql'));
    await seedSystemData(db, config);
    assert.equal((await db.get('SELECT full_name FROM users WHERE id = ?', [uid])).full_name, 'Pre007 User');
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
