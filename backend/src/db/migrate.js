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

// Tables created by the first version of the project (backend/database/migrations/001_init.sql,
// run by backend/src/database/migrator.js). Several share names with tables in 001_initial_schema.
const FIRST_MIGRATOR_TABLES = ['users', 'products', 'inventory', 'sales', 'sale_items', 'inventory_movements', 'expenses'];
const LEGACY_SCHEMA = 'legacy_v0';

/**
 * Databases set up by the first migrator still have its schema_migrations table (version TEXT,
 * checksum, no `name`) and its tables (users, products, ... with a different layout and no
 * `extra` column). `CREATE TABLE IF NOT EXISTS` keeps the old schema_migrations, so reading `name`
 * fails, and 001_initial_schema fails with `relation "users" already exists`.
 *
 * Move those objects into the separate schema legacy_v0. Nothing is deleted: the data stays
 * readable as legacy_v0.users etc. Indexes, constraints and owned sequences move with each table,
 * so their names no longer clash with the new schema either.
 */
async function moveAsideFirstMigratorObjects(client, log) {
  const { rows } = await client.query(
    `SELECT table_name, bool_or(column_name = 'extra') AS has_extra, bool_or(column_name = 'name') AS has_name
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = ANY($1)
      GROUP BY table_name`,
    [[...FIRST_MIGRATOR_TABLES, 'schema_migrations', 'schema_migrations_legacy']],
  );
  const toMove = rows
    .filter((r) => {
      if (r.table_name === 'schema_migrations') return !r.has_name;
      if (r.table_name === 'schema_migrations_legacy') return true; // renamed by an earlier version of this fix
      return !r.has_extra;
    })
    .map((r) => r.table_name);
  if (!toMove.length) return;

  await client.query('BEGIN');
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${LEGACY_SCHEMA}`);
    for (const table of toMove) {
      const { rows: taken } = await client.query('SELECT to_regclass($1) AS t', [`${LEGACY_SCHEMA}.${table}`]);
      let name = table;
      if (taken[0].t) {
        // Same name already in legacy_v0: give the incoming one a unique name first.
        name = `${table}_${Date.now()}`;
        await client.query(`ALTER TABLE "${table}" RENAME TO "${name}"`);
      }
      await client.query(`ALTER TABLE "${name}" SET SCHEMA ${LEGACY_SCHEMA}`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw new Error(`Could not move the first migrator's tables to ${LEGACY_SCHEMA}: ${err.message}`);
  }
  log(`Tables from the first migrator moved to schema ${LEGACY_SCHEMA} (nothing deleted): ${toMove.join(', ')}`);
}

/**
 * Apply every migration that has not run yet. Returns the names of the ones applied now.
 * `client` is a connected pg client (not a pool) so the advisory lock stays on one session.
 */
export async function migrate(client, { dir = MIGRATIONS_DIR, log = console.log } = {}) {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  try {
    await moveAsideFirstMigratorObjects(client, log);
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
