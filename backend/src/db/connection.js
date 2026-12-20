import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';

let pgTypesConfigured = false;

function configurePgTypes(pg) {
  if (pgTypesConfigured) return;
  pgTypesConfigured = true;
  const { types } = pg.default || pg;
  // Return JS numbers for BIGINT (COUNT(*), size_bytes) and NUMERIC (money, ratings)
  types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
  types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
  // Return ISO-8601 UTC strings for TIMESTAMPTZ / TIMESTAMP so string comparisons match SQLite
  types.setTypeParser(1184, (v) => (v === null ? null : new Date(v).toISOString()));
  types.setTypeParser(1114, (v) => (v === null ? null : new Date(`${v.replace(' ', 'T')}Z`).toISOString()));
}

/**
 * Converts SQLite-style `?` placeholders outside single-quoted literals
 * into PostgreSQL `$1, $2, ...` placeholders.
 */
export function toPostgresSql(sql) {
  let out = '';
  let idx = 1;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === "'" && !inDouble) {
      out += ch;
      if (inSingle && next === "'") {
        out += next;
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }

    if (ch === '"' && !inSingle) {
      out += ch;
      if (inDouble && next === '"') {
        out += next;
        i += 1;
        continue;
      }
      inDouble = !inDouble;
      continue;
    }

    if (ch === '?' && !inSingle && !inDouble) {
      out += `$${idx}`;
      idx += 1;
      continue;
    }

    out += ch;
  }

  // Fallback translation for any INSERT OR IGNORE statement
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO\s+/i.test(out)) {
    out = out.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO\s+/i, 'INSERT INTO ');
    if (!/\bON\s+CONFLICT\b/i.test(out)) {
      out = `${out.replace(/;\s*$/, '')} ON CONFLICT DO NOTHING`;
    }
  }

  return out;
}

function shouldUseSsl(config) {
  if (config.dbSsl === false) return false;
  const url = String(config.databaseUrl || '').toLowerCase();
  const wantsSsl =
    config.dbSsl === true ||
    url.includes('supabase.co') ||
    url.includes('supabase.com') ||
    url.includes('sslmode=require') ||
    url.includes('sslmode=verify-full');
  if (!wantsSsl) return false;

  // SEC-005: Support pinned CA certificate & strict TLS verification in production.
  if (config.dbSslCa) {
    const caValue = fs.existsSync(config.dbSslCa) ? fs.readFileSync(config.dbSslCa, 'utf8') : config.dbSslCa;
    return { rejectUnauthorized: true, ca: caValue };
  }
  const rejectUnauthorized = config.dbSslStrict !== null ? Boolean(config.dbSslStrict) : false;
  return { rejectUnauthorized };
}

async function openPostgresDatabase(config) {
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL must be set in backend/.env when DB_CLIENT=postgres.');
  }

  let pgModule;
  try {
    pgModule = await import('pg');
  } catch {
    throw new Error('PostgreSQL driver `pg` is not installed. Run `npm install pg` in backend/.');
  }

  const pg = pgModule.default || pgModule;
  configurePgTypes(pg);

  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    ssl: shouldUseSsl(config),
    max: config.dbPoolMax || 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    query_timeout: 15_000,
  });

  pool.on('connect', (client) => {
    client.query("SET TIME ZONE 'UTC'").catch(() => {});
  });

  // Fail fast with a clear message if credentials/network are misconfigured
  const checkClient = await pool.connect();
  try {
    await checkClient.query("SET TIME ZONE 'UTC'");
    await checkClient.query('SELECT 1');
  } finally {
    checkClient.release();
  }

  const txStore = new AsyncLocalStorage();

  async function queryWithContext(sql, params = []) {
    const store = txStore.getStore();
    const executor = store ? store.client : pool;
    return executor.query(toPostgresSql(sql), params);
  }

  return {
    raw: pool,
    dialect: 'postgres',
    async get(sql, params = []) {
      const res = await queryWithContext(sql, params);
      return res.rows[0] ? { ...res.rows[0] } : null;
    },
    async all(sql, params = []) {
      const res = await queryWithContext(sql, params);
      return res.rows.map((r) => ({ ...r }));
    },
    async run(sql, params = []) {
      const res = await queryWithContext(sql, params);
      return { changes: res.rowCount ?? 0, lastInsertRowid: null };
    },
    async exec(sql) {
      const store = txStore.getStore();
      const executor = store ? store.client : pool;
      await executor.query(sql);
    },
    async transaction(fn) {
      const existing = txStore.getStore();
      if (existing) {
        const savepoint = `sp_${existing.depth}`;
        existing.depth += 1;
        await existing.client.query(`SAVEPOINT ${savepoint}`);
        try {
          const result = await fn();
          existing.depth -= 1;
          await existing.client.query(`RELEASE SAVEPOINT ${savepoint}`);
          return result;
        } catch (err) {
          existing.depth -= 1;
          try {
            await existing.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            await existing.client.query(`RELEASE SAVEPOINT ${savepoint}`);
          } catch { /* noop */ }
          throw err;
        }
      }

      const client = await pool.connect();
      try {
        await client.query("SET TIME ZONE 'UTC'");
        await client.query('BEGIN');
        const store = { client, depth: 1 };
        const result = await txStore.run(store, () => fn());
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* noop */ }
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

function openSqliteDatabase(config) {
  if (config.sqlitePath !== ':memory:') {
    fs.mkdirSync(path.dirname(config.sqlitePath), { recursive: true });
  }

  const raw = new DatabaseSync(config.sqlitePath);
  raw.exec('PRAGMA foreign_keys = ON;');
  if (config.sqlitePath !== ':memory:') {
    raw.exec('PRAGMA journal_mode = WAL;');
    raw.exec('PRAGMA busy_timeout = 5000;');
  }

  let txDepth = 0;

  return {
    raw,
    dialect: 'sqlite',
    async get(sql, params = []) {
      const row = raw.prepare(sql).get(...params);
      return row ? { ...row } : null;
    },
    async all(sql, params = []) {
      return raw.prepare(sql).all(...params).map((r) => ({ ...r }));
    },
    async run(sql, params = []) {
      return raw.prepare(sql).run(...params);
    },
    async exec(sql) {
      return raw.exec(sql);
    },
    async transaction(fn) {
      const outer = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      if (outer) {
        raw.exec('BEGIN IMMEDIATE');
      } else {
        raw.exec(`SAVEPOINT ${savepoint}`);
      }
      txDepth += 1;
      try {
        const result = await fn();
        txDepth -= 1;
        if (outer) {
          raw.exec('COMMIT');
        } else {
          raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
        }
        return result;
      } catch (err) {
        txDepth -= 1;
        if (outer) {
          try { raw.exec('ROLLBACK'); } catch { /* noop */ }
        } else {
          try {
            raw.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            raw.exec(`RELEASE SAVEPOINT ${savepoint}`);
          } catch { /* noop */ }
        }
        throw err;
      }
    },
    async close() {
      raw.close();
    },
  };
}

export async function openDatabase(config) {
  if (config.dbClient === 'postgres' || config.dbClient === 'postgresql') {
    return openPostgresDatabase(config);
  }
  return openSqliteDatabase(config);
}
