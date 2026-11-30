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

// Old tables that clash with the current schema are moved here. Nothing is ever deleted.
const LEGACY_SCHEMA = 'legacy_v0';
// Tables this app still needs where they are: the old jsonb store is imported from after migrating.
const KEEP_IN_PLACE = new Set(['optisell_rows', 'schema_migrations']);

/** Move tables into legacy_v0 (indexes, constraints and owned sequences move with them). */
async function moveToLegacy(client, tables) {
  await client.query('BEGIN');
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${LEGACY_SCHEMA}`);
    for (const table of tables) {
      const { rows: taken } = await client.query('SELECT to_regclass($1) AS t', [`${LEGACY_SCHEMA}."${table}"`]);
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
    throw new Error(`Could not move old tables to schema ${LEGACY_SCHEMA}: ${err.message}`);
  }
}

/**
 * The first version of the project (backend/src/database/migrator.js) created its own
 * schema_migrations table (version TEXT, checksum, no `name`). `CREATE TABLE IF NOT EXISTS` keeps
 * it, so reading `name` fails. Move it (and the copy an earlier fix renamed) out of the way.
 */
async function moveAsideOldMigrationsTable(client, log) {
  const { rows } = await client.query(
    `SELECT table_name, bool_or(column_name = 'name') AS has_name
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name IN ('schema_migrations', 'schema_migrations_legacy')
      GROUP BY table_name`,
  );
  const toMove = rows.filter((r) => r.table_name === 'schema_migrations_legacy' || !r.has_name).map((r) => r.table_name);
  if (!toMove.length) return;
  await moveToLegacy(client, toMove);
  log(`Old migrations table moved to schema ${LEGACY_SCHEMA} (nothing deleted): ${toMove.join(', ')}`);
}

/** Every table, index and constraint name a migration creates. */
function declaredNames(sql) {
  const names = new Set();
  for (const re of [
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi,
    /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi,
    /CONSTRAINT\s+"?(\w+)"?/gi,
  ]) {
    for (const m of sql.matchAll(re)) names.add(m[1]);
  }
  for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi)) {
    names.add(`${m[1]}_pkey`); // implicit primary key index
    names.add(`${m[1]}_seq_seq`); // implicit sequence of the identity column `seq`
  }
  return [...names];
}

/**
 * Before the first migration runs on a database, anything already there under the names it will
 * create was made by something else (the first migrator, old scripts, manual experiments): e.g.
 * `relation "users" already exists`, `relation "imports" already exists`. Move the tables that own
 * those names into legacy_v0 so 001 can create the real schema. Only runs while 001 is not applied.
 */
async function moveAsideClashingTables(client, sql, log) {
  const { rows } = await client.query(
    `SELECT DISTINCT owner.relname AS table_name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = current_schema()
       LEFT JOIN pg_index i ON c.relkind = 'i' AND i.indexrelid = c.oid
       LEFT JOIN pg_depend d ON c.relkind = 'S' AND d.objid = c.oid AND d.classid = 'pg_class'::regclass
                            AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
       JOIN pg_class owner ON owner.oid = CASE c.relkind WHEN 'i' THEN i.indrelid WHEN 'S' THEN d.refobjid ELSE c.oid END
      WHERE c.relname = ANY($1) AND owner.relkind IN ('r', 'p')`,
    [declaredNames(sql)],
  );
  const toMove = rows.map((r) => r.table_name).filter((t) => !KEEP_IN_PLACE.has(t));
  if (!toMove.length) return;
  await moveToLegacy(client, toMove);
  log(`Old tables that clash with the schema moved to ${LEGACY_SCHEMA} (nothing deleted): ${toMove.join(', ')}`);
}

/**
 * Apply every migration that has not run yet. Returns the names of the ones applied now.
 * `client` is a connected pg client (not a pool) so the advisory lock stays on one session.
 */
export async function migrate(client, { dir = MIGRATIONS_DIR, log = console.log } = {}) {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
  try {
    await moveAsideOldMigrationsTable(client, log);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations');
    const done = new Map(rows.map((r) => [r.version, r]));
    const applied = [];
    const files = migrationFiles(dir);
    if (files.length && !done.has(files[0].version)) await moveAsideClashingTables(client, files[0].sql, log);

    for (const m of files) {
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
