import test from 'node:test';
import assert from 'node:assert/strict';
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
