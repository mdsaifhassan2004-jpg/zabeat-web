import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { badRequest, unprocessable } from '../utils/errors.js';

const ALLOWED_TYPES = {
  'image/png': { ext: '.png', magic: (buf) => buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { ext: '.jpg', magic: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff },
  'image/webp': { ext: '.webp', magic: (buf) => buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP' },
  'application/pdf': { ext: '.pdf', magic: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-' },
};

const PRIVATE_PURPOSES = new Set(['restaurant_doc', 'halal_doc', 'delivery_doc']);

export function createStorageProvider(config) {
  const publicDir = path.join(config.uploadDir, 'public');
  const privateDir = path.join(config.uploadDir, 'private');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.mkdirSync(privateDir, { recursive: true });

  return {
    name: config.storageProvider,

    validateAndSave({ buffer, mimeType, originalName, purpose }) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw badRequest('Uploaded file is empty');
      }
      if (buffer.length > config.maxUploadSizeBytes) {
        throw unprocessable(`File exceeds maximum size of ${config.maxUploadSizeBytes} bytes`, 'FILE_TOO_LARGE');
      }
      const normalizedMime = String(mimeType || '').toLowerCase().trim();
      const spec = ALLOWED_TYPES[normalizedMime];
      if (!spec) {
        throw unprocessable('Unsupported file type. Allowed: PNG, JPEG, WEBP, PDF', 'INVALID_FILE_TYPE');
      }
      if (!spec.magic(buffer)) {
        throw unprocessable('File content does not match declared MIME type', 'INVALID_FILE_SIGNATURE');
      }

      const isPrivate = PRIVATE_PURPOSES.has(purpose);
      if (!isPrivate && normalizedMime === 'application/pdf') {
        throw unprocessable('PDF files are only allowed for verification documents', 'INVALID_FILE_TYPE');
      }

      const visibility = isPrivate ? 'private' : 'public';
      const storageKey = `${crypto.randomUUID()}${spec.ext}`;
      const targetDir = isPrivate ? privateDir : publicDir;
      const targetPath = path.resolve(targetDir, storageKey);
      if (!targetPath.startsWith(targetDir + path.sep)) {
        throw badRequest('Invalid storage path');
      }

      fs.writeFileSync(targetPath, buffer, { mode: 0o600 });
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const safeOriginal = path.basename(String(originalName || `upload${spec.ext}`)).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);

      return {
        visibility,
        storageKey,
        mimeType: normalizedMime,
        sizeBytes: buffer.length,
        sha256,
        originalName: safeOriginal,
        publicUrl: isPrivate ? null : `/api/uploads/public/${storageKey}`,
      };
    },

    readFile({ visibility, storageKey }) {
      if (!/^[a-zA-Z0-9._-]+$/.test(storageKey) || storageKey.includes('..')) {
        throw badRequest('Invalid file identifier');
      }
      const baseDir = visibility === 'private' ? privateDir : publicDir;
      const resolved = path.resolve(baseDir, storageKey);
      if (!resolved.startsWith(baseDir + path.sep)) {
        throw badRequest('Invalid file path');
      }
      if (!fs.existsSync(resolved)) return null;
      return fs.readFileSync(resolved);
    },
  };
}
