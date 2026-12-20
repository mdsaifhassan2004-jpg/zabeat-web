import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrate.js';
import { seedSystemData } from './seedSystem.js';
import { hashPassword, randomId } from '../utils/crypto.js';
import { validateEmail, validatePassword, validatePhone, cleanString } from '../utils/validator.js';

const __filename = fileURLToPath(import.meta.url);

async function main() {
  const email = validateEmail(process.env.ADMIN_EMAIL, { required: true });
  const phone = process.env.ADMIN_PHONE ? validatePhone(process.env.ADMIN_PHONE) : null;
  const password = validatePassword(process.env.ADMIN_PASSWORD, 'ADMIN_PASSWORD');
  const fullName = cleanString(process.env.ADMIN_FULL_NAME || 'Zabeat Super Admin', { min: 2, max: 120, field: 'ADMIN_FULL_NAME' });

  const config = loadConfig();
  const db = await openDatabase(config);
  try {
    await runMigrations(db);
    await seedSystemData(db, config);

    const existing = await db.get('SELECT id, email FROM users WHERE email = ?', [email]);
    if (existing) {
      console.log(`Admin account already exists for ${email} (${existing.id}).`);
      return;
    }

    const userId = randomId();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO users (id, full_name, email, phone, password_hash, role_id, is_active, email_verified_at)
       VALUES (?, ?, ?, ?, ?, 'role_super_admin', 1, ?)`,
      [userId, fullName, email, phone, hashPassword(password, config.scryptCost), now]
    );

    await db.run(
      `INSERT INTO admin_audit_logs (id, actor_user_id, actor_role, action, target_type, target_id, metadata_json)
       VALUES (?, ?, 'system', 'bootstrap.super_admin_created', 'user', ?, ?)`,
      [randomId(), userId, userId, JSON.stringify({ email })]
    );

    console.log(`Created Super Admin account: ${email} (${userId}).`);
  } finally {
    await db.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}
