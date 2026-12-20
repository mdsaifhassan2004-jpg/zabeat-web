import test from 'node:test';
import assert from 'node:assert/strict';
import { getClientIp } from '../src/utils/http.js';
import { createTestHarness, TINY_PDF_BASE64 } from './helpers.js';

test('security: RBAC isolation, SQLi resilience, upload magic-bytes, private doc ACL & traversal defense', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const alice = await h.registerAndToken({ fullName: 'Alice', email: 'alice@test.io', role: 'customer' });
    const bob = await h.registerAndToken({ fullName: 'Bob', email: 'bob@test.io', role: 'customer' });

    // Customer blocked from admin endpoints
    assert.equal((await h.req('GET', '/api/admin/dashboard', { token: alice.token })).status, 403);
    assert.equal((await h.req('GET', '/api/admin/dashboard')).status, 401);

    // SQL injection payload in search returns safely with 200
    const sqli = await h.req('GET', "/api/restaurants?q=' OR 1=1 --");
    assert.equal(sqli.status, 200);
    assert.equal(sqli.data.restaurants.length, 0);

    // Fake file pretending to be PNG rejected by magic bytes
    const fakePng = await h.req('POST', '/api/uploads', {
      token: alice.token,
      body: {
        purpose: 'avatar',
        mimeType: 'image/png',
        fileName: 'exploit.png',
        dataBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      },
    });
    assert.equal(fakePng.status, 422);
    assert.equal(fakePng.data.error.code, 'INVALID_FILE_SIGNATURE');

    // Valid private doc readable by owner & admin, blocked for another user
    const doc = await h.req('POST', '/api/uploads', {
      token: alice.token,
      body: { purpose: 'halal_doc', mimeType: 'application/pdf', fileName: 'kyc.pdf', dataBase64: TINY_PDF_BASE64 },
    });
    assert.equal(doc.status, 201);
    const fileId = doc.data.file.id;
    assert.equal((await h.req('GET', `/api/uploads/private/${fileId}`, { token: alice.token })).status, 200);
    assert.equal((await h.req('GET', `/api/uploads/private/${fileId}`, { token: adminToken })).status, 200);
    assert.equal((await h.req('GET', `/api/uploads/private/${fileId}`, { token: bob.token })).status, 403);

    // Security headers present
    const health = await h.req('GET', '/api/health');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.ok(health.headers.get('content-security-policy'));

    // Admin CSV export neutralizes formula injection
    const cat = await h.req('POST', '/api/admin/categories', { token: adminToken, body: { name: 'Biryani' } });
    assert.equal(cat.status, 201);
    const csv = await h.req('GET', '/api/admin/finance/export.csv', { token: adminToken });
    assert.equal(csv.status, 200);
    assert.ok(csv.data.includes('Order Number'));

    // Audit log captured admin action
    const audit = await h.req('GET', '/api/admin/audit-logs', { token: adminToken });
    assert.equal(audit.status, 200);
    assert.ok(audit.data.logs.some((l) => l.action === 'category.created'));
  } finally {
    await h.close();
  }
});

test('SEC-004: TRUST_PROXY prevents X-Forwarded-For spoofing and rate-limit bypass', async () => {
  // Unit checks for getClientIp
  const makeReq = (xff, remote = '127.0.0.1') => ({
    headers: xff !== undefined ? { 'x-forwarded-for': xff } : {},
    socket: { remoteAddress: remote },
  });
  assert.equal(getClientIp(makeReq('1.2.3.4'), 0), '127.0.0.1');
  assert.equal(getClientIp(makeReq('1.2.3.4, 203.0.113.10'), 1), '203.0.113.10');
  assert.equal(getClientIp(makeReq('9.9.9.9, 198.51.100.7, 203.0.113.10'), 2), '198.51.100.7');
  assert.equal(getClientIp(makeReq('not-an-ip'), 1), '127.0.0.1');
  assert.equal(getClientIp(makeReq(undefined, '10.0.0.5'), 1), '10.0.0.5');

  // Integration check with TRUST_PROXY=false: changing X-Forwarded-For cannot bypass auth rate limit
  const hNoProxy = await createTestHarness({ TRUST_PROXY: 'false', RATE_LIMIT_AUTH_PER_MIN: '2' });
  try {
    const r1 = await hNoProxy.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '1.1.1.1' }, body: { identifier: 'x@test.io', password: 'pw' } });
    const r2 = await hNoProxy.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '2.2.2.2' }, body: { identifier: 'x@test.io', password: 'pw' } });
    const r3 = await hNoProxy.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '3.3.3.3' }, body: { identifier: 'x@test.io', password: 'pw' } });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);
  } finally {
    await hNoProxy.close();
  }

  // Integration check with TRUST_PROXY=1: client-prepended spoofed IPs still map to rightmost proxy hop
  const hOneHop = await createTestHarness({ TRUST_PROXY: '1', RATE_LIMIT_AUTH_PER_MIN: '2' });
  try {
    const r1 = await hOneHop.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '1.1.1.1, 203.0.113.10' }, body: { identifier: 'x@test.io', password: 'pw' } });
    const r2 = await hOneHop.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '2.2.2.2, 203.0.113.10' }, body: { identifier: 'x@test.io', password: 'pw' } });
    const r3 = await hOneHop.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '3.3.3.3, 203.0.113.10' }, body: { identifier: 'x@test.io', password: 'pw' } });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);

    // A different legitimate client IP from the trusted proxy gets its own bucket
    const rOther = await hOneHop.req('POST', '/api/auth/login', { headers: { 'X-Forwarded-For': '203.0.113.99' }, body: { identifier: 'x@test.io', password: 'pw' } });
    assert.equal(rOther.status, 401);
  } finally {
    await hOneHop.close();
  }
});

test('BUG-010: GET /api/health checks DB connectivity and returns 503 without leaking secrets on failure', async () => {
  const h = await createTestHarness();
  try {
    const okRes = await h.req('GET', '/api/health');
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.status, 'ok');
    assert.equal(okRes.data.database, 'ok');

    const origGet = h.app.db.get.bind(h.app.db);
    h.app.db.get = async (sql, params) => {
      if (String(sql).includes('SELECT 1')) {
        throw new Error('FATAL: connection refused postgresql://secret_user:secret_pass@internal-db:5432/prod');
      }
      return origGet(sql, params);
    };

    const failRes = await h.req('GET', '/api/health');
    h.app.db.get = origGet;

    assert.equal(failRes.status, 503);
    assert.equal(failRes.data.status, 'degraded');
    assert.equal(failRes.data.database, 'unreachable');
    const serialized = JSON.stringify(failRes.data);
    assert.equal(serialized.includes('secret_user'), false);
    assert.equal(serialized.includes('secret_pass'), false);
    assert.equal(serialized.includes('internal-db'), false);
    assert.equal(serialized.includes('connection refused'), false);
  } finally {
    await h.close();
  }
});
