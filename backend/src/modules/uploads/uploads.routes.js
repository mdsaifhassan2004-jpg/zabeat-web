import { randomId } from '../../utils/crypto.js';
import { badRequest, notFound, forbidden } from '../../utils/errors.js';
import { validateEnum, cleanString } from '../../utils/validator.js';
import { sendJson } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';

const UPLOAD_PURPOSES = [
  'avatar',
  'restaurant_image',
  'food_image',
  'banner',
  'restaurant_doc',
  'halal_doc',
  'delivery_doc',
];

export function registerUploadRoutes(router) {
  // POST /api/uploads — authenticated base64 JSON upload with MIME + magic-byte inspection
  router.post('/api/uploads', requireAuth, async (ctx) => {
    const { body, db, providers, user, res } = ctx;
    const purpose = validateEnum(body.purpose, UPLOAD_PURPOSES, 'purpose');
    const mimeType = cleanString(body.mimeType, { min: 5, max: 80, field: 'mimeType' });
    const originalName = cleanString(body.fileName || 'upload', { min: 1, max: 120, field: 'fileName' });
    const dataBase64 = cleanString(body.dataBase64, { min: 4, max: 10_000_000, field: 'dataBase64' });

    const stripped = dataBase64.includes(',') ? dataBase64.split(',').pop() : dataBase64;
    let buffer;
    try {
      buffer = Buffer.from(stripped, 'base64');
    } catch {
      throw badRequest('Invalid base64 encoding');
    }

    const saved = providers.storage.validateAndSave({ buffer, mimeType, originalName, purpose });
    const fileId = randomId();

    await db.run(
      `INSERT INTO uploaded_files (id, owner_user_id, visibility, purpose, original_name, storage_key, mime_type, size_bytes, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [fileId, user.id, saved.visibility, purpose, saved.originalName, saved.storageKey, saved.mimeType, saved.sizeBytes, saved.sha256]
    );

    sendJson(res, 201, {
      file: {
        id: fileId,
        visibility: saved.visibility,
        purpose,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        url: saved.publicUrl || `/api/uploads/private/${fileId}`,
      },
    });
  });

  // GET /api/uploads/public/:storageKey — serve public images safely
  router.get('/api/uploads/public/:storageKey', async (ctx) => {
    const { db, providers, params, res } = ctx;
    const row = await db.get(
      "SELECT storage_key, mime_type, visibility FROM uploaded_files WHERE storage_key = ? AND visibility = 'public'",
      [params.storageKey]
    );
    if (!row) throw notFound('File not found');
    const data = providers.storage.readFile({ visibility: 'public', storageKey: row.storage_key });
    if (!data) throw notFound('File content missing');
    res.writeHead(200, {
      'Content-Type': row.mime_type,
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });

  // GET /api/uploads/private/:id — authorized KYC/halal verification document serving
  router.get('/api/uploads/private/:id', requireAuth, async (ctx) => {
    const { db, providers, params, user, res } = ctx;
    const row = await db.get('SELECT * FROM uploaded_files WHERE id = ?', [params.id]);
    if (!row) throw notFound('Document not found');

    const isAdmin =
      user.role === 'super_admin' ||
      user.permissions.includes('restaurants.manage') ||
      user.permissions.includes('restaurants.verify_halal') ||
      user.permissions.includes('delivery.manage');

    if (row.owner_user_id !== user.id && !isAdmin) {
      throw forbidden('Not authorized to access this private document');
    }

    const data = providers.storage.readFile({ visibility: row.visibility, storageKey: row.storage_key });
    if (!data) throw notFound('Document content missing');
    res.writeHead(200, {
      'Content-Type': row.mime_type,
      'Content-Length': data.length,
      'Content-Disposition': `inline; filename="${row.original_name}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}
