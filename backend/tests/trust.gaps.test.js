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

test('trust gaps (Parts 42, 43, 44, 45): devices/security log, retention preview, risk evaluation/alerts & lifecycle campaigns', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const cust = await h.registerAndToken({ fullName: 'Cust T', email: 'custt@test.io', role: 'customer' });

    // Part 42: Device register, trust toggle, security event feed, revoke
    const dev = await h.req('POST', '/api/me/devices', {
      token: cust.token,
      body: { deviceFingerprint: 'fp-android-123456', deviceName: 'Pixel 8', platform: 'android' },
    });
    assert.equal(dev.status, 201);
    const devId = dev.data.device.id;

    assert.equal((await h.req('PATCH', `/api/me/devices/${devId}/trust`, { token: cust.token, body: { isTrusted: true } })).status, 200);
    assert.equal((await h.req('DELETE', `/api/me/devices/${devId}`, { token: cust.token })).status, 200);

    const secEvts = await h.req('GET', '/api/me/security-events', { token: cust.token });
    assert.equal(secEvts.status, 200);
    assert.ok(secEvts.data.events.some((e) => e.event_type === 'device.registered'));
    assert.ok(secEvts.data.events.some((e) => e.event_type === 'device.revoked'));

    // Part 43: Retention policies & dry-run preview
    const policies = await h.req('GET', '/api/admin/privacy/retention-policies', { token: adminToken });
    assert.equal(policies.status, 200);
    assert.ok(policies.data.policies.some((p) => p.domain_key === 'orders_tax_records' && p.action_mode === 'retain_legal'));

    const updPol = await h.req('PUT', '/api/admin/privacy/retention-policies/search_events', {
      token: adminToken, body: { retentionDays: 60 },
    });
    assert.equal(updPol.status, 200);
    assert.equal(updPol.data.policy.retention_days, 60);

    const prev = await h.req('GET', '/api/admin/privacy/retention/preview', { token: adminToken });
    assert.equal(prev.status, 200);
    assert.ok(prev.data.preview.length >= 4);

    // Part 44: Fraud risk evaluation & alert resolution
    await h.app.db.run(
      'UPDATE users SET failed_login_attempts = 4, locked_until = ? WHERE id = ?',
      [new Date(Date.now() + 3600_000).toISOString(), cust.user.id]
    );
    const evalRes = await h.req('POST', `/api/admin/trust/evaluate/${cust.user.id}`, { token: adminToken });
    assert.equal(evalRes.status, 200);
    assert.ok(evalRes.data.riskProfile.riskScore >= 45);
    assert.ok(evalRes.data.alert);

    const alerts = await h.req('GET', '/api/admin/trust/alerts?status=open', { token: adminToken });
    assert.equal(alerts.data.alerts.length, 1);

    const resolve = await h.req('PATCH', `/api/admin/trust/alerts/${evalRes.data.alert.id}`, {
      token: adminToken, body: { status: 'dismissed', resolutionNotes: 'Verified owner.' },
    });
    assert.equal(resolve.status, 200);
    assert.equal(resolve.data.alert.status, 'dismissed');

    // Part 45: Lifecycle segments & campaign execution (in-app notifications respecting preferences)
    const segs = await h.req('GET', '/api/admin/lifecycle/segments', { token: adminToken });
    assert.equal(segs.status, 200);
    assert.ok(segs.data.segments.find((s) => s.segmentKey === 'no_order_yet').count >= 1);

    const camp = await h.req('POST', '/api/admin/lifecycle/campaigns', {
      token: adminToken,
      body: { name: 'Welcome First Order', segmentKey: 'no_order_yet', title: 'Hungry?', messageBody: 'Place your first halal meal order today!' },
    });
    assert.equal(camp.status, 201);

    const run = await h.req('POST', `/api/admin/lifecycle/campaigns/${camp.data.campaign.id}/run`, { token: adminToken });
    assert.equal(run.status, 200);
    assert.equal(run.data.sent, 1);
  } finally {
    await h.close();
  }
});

test('migration upgrade: 001 -> ... -> 008 preserves existing SQLite data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-mig008-'));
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
      '007_foundations_checkout_tax_sqlite.sql',
    ]) {
      await db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
      await db.run('INSERT INTO schema_migrations (version) VALUES (?)', [f]);
    }
    await db.run("INSERT INTO roles (id, name, description) VALUES ('role_customer', 'customer', 'Customer account')");
    const uid = randomId();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active)
       VALUES (?, 'Pre008 User', 'pre008@test.io', '+919666666666', ?, 'role_customer', 1)`,
      [uid, hashPassword('Pass1234', config.scryptCost)]
    );
    const applied = await runMigrations(db);
    assert.deepEqual(applied, ['008_trust_privacy_lifecycle_sqlite.sql']);
    await seedSystemData(db, config);
    assert.equal((await db.get('SELECT full_name FROM users WHERE id = ?', [uid])).full_name, 'Pre008 User');
    assert.equal((await db.get('SELECT COUNT(*) AS c FROM data_retention_policies')).c, 5);
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
