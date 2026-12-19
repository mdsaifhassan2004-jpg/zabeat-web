import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { openDatabase } from './connection.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(db) {
  const isPostgres = db.dialect === 'postgres';
  if (isPostgres) {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
      );
    `);
  } else {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
  }

  const suffix = isPostgres ? '_postgres.sql' : '_sqlite.sql';
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir)
    .filter((f) => f.endsWith(suffix))
    .sort();

  const rows = await db.all('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.version));
  const newlyApplied = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await db.transaction(async () => {
      await db.exec(sql);
      await db.run(
        'INSERT INTO schema_migrations (version) VALUES (?) ON CONFLICT (version) DO NOTHING',
        [file]
      );
    });
    newlyApplied.push(file);
  }

  return newlyApplied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const config = loadConfig();
  const db = await openDatabase(config);
  try {
    const applied = await runMigrations(db);
    console.log(applied.length ? `Applied migrations: ${applied.join(', ')}` : 'Database already up to date.');
  } finally {
    await db.close();
  }
}
