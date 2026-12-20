import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { dotenvKeys, loadConfig } from '../src/config/env.js';
import { createZabeatApp } from '../src/app.js';
import { seedSystemData } from '../src/db/seedSystem.js';
import { hashPassword, randomId } from '../src/utils/crypto.js';

export async function createTestHarness(envOverrides = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zabeat-test-'));
  // Never let backend/.env accidentally point automated tests at a live database or external provider.
  const explicitDbClient = envOverrides.DB_CLIENT || (dotenvKeys.has('DB_CLIENT') ? undefined : process.env.DB_CLIENT);
  const isPostgres = (explicitDbClient || 'sqlite').toLowerCase().startsWith('postgres');
  const config = loadConfig({
    NODE_ENV: 'test',
    DB_CLIENT: isPostgres ? 'postgres' : 'sqlite',
    DATABASE_URL: isPostgres ? (envOverrides.DATABASE_URL ?? process.env.DATABASE_URL ?? '') : '',
    SMS_PROVIDER: 'unconfigured',
    EMAIL_PROVIDER: 'unconfigured',
    SQLITE_PATH: path.join(tmpDir, 'test.sqlite'),
    UPLOAD_DIR: path.join(tmpDir, 'uploads'),
    JWT_SECRET: crypto.randomBytes(32).toString('base64url'),
    SERVE_ADMIN_PANEL: 'false',
    RATE_LIMIT_GLOBAL_PER_MIN: '5000',
    RATE_LIMIT_AUTH_PER_MIN: '5000',
    RATE_LIMIT_OTP_PER_10MIN: '5000',
    BCRYPT_OR_SCRYPT_COST: '1024',
    ...envOverrides,
  });

  const app = await createZabeatApp(config);
  if (app.db.dialect === 'postgres') {
    // Isolate each test run cleanly when executing sequentially against CI PostgreSQL 16.
    const tables = await app.db.all(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename != 'schema_migrations'"
    );
    if (tables.length > 0) {
      const quoted = tables.map((t) => `"public"."${t.tablename.replace(/"/g, '')}"`).join(', ');
      await app.db.exec(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
      await seedSystemData(app.db, config);
    }
  }
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, urlPath, { body, token, headers = {}, rawBody } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
      h['Content-Type'] = h['Content-Type'] || 'application/json';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      h['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { method, headers: h, body: payload });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  }

  async function createAdminAccount(email = 'admin@zabeat.test', password = 'AdminPassword123') {
    const id = randomId();
    await app.db.run(
      `INSERT INTO users (id, full_name, email, password_hash, role_id, is_active, email_verified_at)
       VALUES (?, 'Test Super Admin', ?, ?, 'role_super_admin', 1, ?)`,
      [id, email, hashPassword(password, config.scryptCost), new Date().toISOString()]
    );
    return { id, email, password };
  }

  let nextPhone = 9000000001;
  async function registerAndToken({ fullName, email, phone, password = 'Password123', role = 'customer' }) {
    const resolvedPhone = phone ?? `+91${nextPhone++}`;
    const res = await req('POST', '/api/auth/register', { body: { fullName, email, phone: resolvedPhone, password, role } });
    if (res.status !== 201) throw new Error(`register failed (${res.status}): ${JSON.stringify(res.data)}`);
    return { user: res.data.user, token: res.data.tokens.accessToken, refreshToken: res.data.tokens.refreshToken };
  }

  async function loginToken(identifier, password) {
    const res = await req('POST', '/api/auth/login', { body: { identifier, password } });
    if (res.status !== 200) throw new Error(`login failed (${res.status}): ${JSON.stringify(res.data)}`);
    return res.data.tokens.accessToken;
  }

  async function close() {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { app, config, baseUrl, req, createAdminAccount, registerAndToken, loginToken, close };
}

// Minimal valid 1x1 PNG buffer
export const TINY_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]).toString('base64');

export const TINY_PDF_BASE64 = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
