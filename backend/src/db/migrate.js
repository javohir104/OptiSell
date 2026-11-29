/**
 * SQL migrations: src/db/migrations/NNN_name.sql, applied in order, each in its own transaction.
 *
 * Applied versions are recorded in schema_migrations (with a checksum of the file). A Postgres
 * advisory lock makes sure two servers starting at the same time never run a migration twice.
 *
 * Rules: never edit a migration that has already run on a real database — add a new file instead.
 * (An edited file is reported as a warning on startup.)
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const LOCK_ID = 727_100_001; // any constant: identifies "OptiSell migrations" for pg_advisory_lock

export function migrationFiles(dir = MIGRATIONS_DIR) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3,}_[\w-]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      return {
        version: Number(file.split('_')[0]),
        name: file.replace(/\.sql$/, ''),
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    });
}

/**
 * The first version of the project (backend/src/database/migrator.js) created its own
 * schema_migrations table (version TEXT, checksum, no `name`). Databases set up back then still
 * have it, and `CREATE TABLE IF NOT EXISTS` keeps it, so reading `name` fails. Rename it out of
 * the way (nothing is deleted) and let this runner create its own table.
 */
async function moveAsideLegacyMigrationsTable(client, log) {
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'schema_migrations'`,
  );
  if (!rows.length || rows.some((r) => r.column_name === 'name')) return;
  const { rows: taken } = await client.query(`SELECT to_regclass('schema_migrations_legacy') AS t`);
  const target = taken[0].t ? `schema_migrations_legacy_${Date.now()}` : 'schema_migrations_legacy';
  await client.query(`ALTER TABLE schema_migrations RENAME TO ${target}`);
  log(`Old schema_migrations table (from the first migrator) renamed to ${target}.`);
}

/**
 * Apply every migration that has not run yet. Returns the names of the ones applied now.
 * `client` is a connected pg client (not a pool) so the advisory lock stays on one session.
 */
export async function migrate(client, { dir = MIGRATIONS_DIR, log = console.log } = {}) {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  try {
    await moveAsideLegacyMigrationsTable(client, log);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations');
    const done = new Map(rows.map((r) => [r.version, r]));
    const applied = [];

    for (const m of migrationFiles(dir)) {
      const prev = done.get(m.version);
      if (prev) {
        if (prev.checksum !== m.checksum) {
          log(`!!! Migration ${m.name} was changed after it was applied. Add a new migration instead of editing old ones.`);
        }
        continue;
      }
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [m.version, m.name, m.checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Migration ${m.name} failed: ${err.message}`);
      }
      applied.push(m.name);
      log(`Migration applied: ${m.name}`);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
  }
}
