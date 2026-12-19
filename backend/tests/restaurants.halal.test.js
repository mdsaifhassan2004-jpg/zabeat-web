import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestHarness, TINY_PDF_BASE64 } from './helpers.js';

test('restaurants: halal verification is never auto-claimed and requires admin approval', async () => {
  const h = await createTestHarness();
  try {
    const adminCreds = await h.createAdminAccount();
    const adminToken = await h.loginToken(adminCreds.email, adminCreds.password);
    const owner = await h.registerAndToken({
      fullName: 'Tariq Owner',
      email: 'tariq@kitchen.test',
      role: 'restaurant_owner',
    });

    // Owner registers restaurant
    const created = await h.req('POST', '/api/partner/restaurants', {
      token: owner.token,
      body: {
        name: 'Crescent Grill',
        description: 'Charcoal grilled delicacies',
        phone: '+919800000001',
        addressLine1: '12 Crescent Rd',
        city: 'Hyderabad',
        state: 'TS',
        postalCode: '500001',
        cuisineTypes: ['Grill', 'Biryani'],
        latitude: 17.385,
        longitude: 78.4867,
      },
    });
    assert.equal(created.status, 201);
    const restId = created.data.restaurant.id;
    assert.equal(created.data.restaurant.approval_status, 'pending');
    assert.equal(created.data.restaurant.halal_status, 'unverified');

    // Pending restaurant must NOT appear in public discovery
    const publicListBefore = await h.req('GET', '/api/restaurants');
    assert.equal(publicListBefore.data.restaurants.length, 0);

    // Owner cannot self-approve or self-verify halal
    const selfVerify = await h.req('PATCH', `/api/partner/restaurants/${restId}`, {
      token: owner.token,
      body: { approvalStatus: 'approved', halalStatus: 'verified' },
    });
    assert.equal(selfVerify.status, 403);

    // Owner uploads halal PDF doc & submits verification request -> pending_review ONLY
    const upload = await h.req('POST', '/api/uploads', {
      token: owner.token,
      body: {
        purpose: 'halal_doc',
        mimeType: 'application/pdf',
        fileName: 'halal-cert.pdf',
        dataBase64: TINY_PDF_BASE64,
      },
    });
    assert.equal(upload.status, 201);
    assert.equal(upload.data.file.visibility, 'private');

    const attach = await h.req('POST', `/api/partner/restaurants/${restId}/documents`, {
      token: owner.token,
      body: { fileId: upload.data.file.id, docType: 'halal_certificate', documentNumber: 'HC-991' },
    });
    assert.equal(attach.status, 201);

    const reqVerify = await h.req('POST', `/api/partner/restaurants/${restId}/halal-verification`, {
      token: owner.token,
      body: { certifyingBody: 'Example Halal Board', certificateNumber: 'HC-991' },
    });
    assert.equal(reqVerify.status, 201);
    assert.equal(reqVerify.data.verification.status, 'pending_review');

    // Owner adds category & item — cannot mark item verified halal directly
    const cat = await h.req('POST', `/api/partner/restaurants/${restId}/categories`, {
      token: owner.token,
      body: { name: 'Signature Grill' },
    });
    const badItem = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: { categoryId: cat.data.category.id, name: 'Kebab Platter', price: 320, halalStatus: 'verified' },
    });
    assert.equal(badItem.status, 422);

    const item = await h.req('POST', `/api/partner/restaurants/${restId}/items`, {
      token: owner.token,
      body: {
        categoryId: cat.data.category.id,
        name: 'Kebab Platter',
        price: 320,
        customizations: [{ groupName: 'Size', optionName: 'Large', priceDelta: 80 }],
      },
    });
    assert.equal(item.status, 201);
    assert.equal(item.data.item.halal_status, 'pending_review');

    // Admin approves restaurant & explicitly verifies halal
    const approve = await h.req('POST', `/api/admin/restaurants/${restId}/approval`, {
      token: adminToken,
      body: { decision: 'approved', isFeatured: true },
    });
    assert.equal(approve.status, 200);

    const verify = await h.req('POST', `/api/admin/restaurants/${restId}/halal-verify`, {
      token: adminToken,
      body: {
        status: 'verified',
        authority: 'Example Halal Board',
        certificateNumber: 'HC-991',
        expiresAt: '2028-12-31T00:00:00.000Z',
        verifyFoodItemIds: [item.data.item.id],
      },
    });
    assert.equal(verify.status, 200);
    assert.equal(verify.data.restaurant.halal_status, 'verified');

    // Now discoverable via halalVerified filter
    const discovered = await h.req('GET', '/api/restaurants?halalVerified=true&cuisine=Biryani');
    assert.equal(discovered.data.restaurants.length, 1);
    assert.equal(discovered.data.restaurants[0].halalVerification.authority, 'Example Halal Board');

    const detail = await h.req('GET', `/api/restaurants/${restId}`);
    assert.equal(detail.data.menu[0].items[0].halalStatus, 'verified');

    // Profile update, reports periods, item delete & unauthorized owner isolation
    const profPatch = await h.req('PATCH', `/api/partner/restaurants/${restId}`, {
      token: owner.token,
      body: { description: 'Updated authentic grill', openingHours: { schedule: '10 AM - 11 PM' } },
    });
    assert.equal(profPatch.status, 200);
    assert.equal(profPatch.data.restaurant.description, 'Updated authentic grill');

    const reports = await h.req('GET', `/api/partner/restaurants/${restId}/reports`, { token: owner.token });
    assert.equal(reports.status, 200);
    assert.ok(reports.data.periods && 'today_orders' in reports.data.periods);

    const delItem = await h.req('DELETE', `/api/partner/restaurants/${restId}/items/${item.data.item.id}`, { token: owner.token });
    assert.equal(delItem.status, 200);

    const otherOwner = await h.registerAndToken({ fullName: 'Other Owner', email: 'other@kitchen.test', role: 'restaurant_owner' });
    const unauthReports = await h.req('GET', `/api/partner/restaurants/${restId}/reports`, { token: otherOwner.token });
    assert.equal(unauthReports.status, 403);
  } finally {
    await h.close();
  }
});
