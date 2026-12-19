import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(config) {
  if (config.dbClient === 'postgres') {
    throw new Error(
      'DB_CLIENT=postgres is prepared with schema backend/src/db/migrations/001_initial_postgres.sql. ' +
      'Install the `pg` package and supply DATABASE_URL in .env to enable PostgreSQL runtime.'
    );
  }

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
    get(sql, params = []) {
      const row = raw.prepare(sql).get(...params);
      return row ? { ...row } : null;
    },
    all(sql, params = []) {
      return raw.prepare(sql).all(...params).map((r) => ({ ...r }));
    },
    run(sql, params = []) {
      return raw.prepare(sql).run(...params);
    },
    exec(sql) {
      return raw.exec(sql);
    },
    transaction(fn) {
      const outer = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      if (outer) {
        raw.exec('BEGIN IMMEDIATE');
      } else {
        raw.exec(`SAVEPOINT ${savepoint}`);
      }
      txDepth += 1;
      try {
        const result = fn();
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
    close() {
      raw.close();
    },
  };
}
