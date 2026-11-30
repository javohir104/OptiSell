/**
 * PostgreSQL persistence (used when DATABASE_URL is set).
 *
 * Data lives in normal relational tables (src/db/migrations/*.sql, mapping in src/db/schema.js):
 * one table per collection, child tables for sale items / returns / purchase items, foreign keys
 * and user_id indexes.
 *
 * The app keeps working on the in-memory arrays (fast, synchronous services). Postgres is the
 * durable copy and the source of truth on startup:
 *   - store.insert/update/remove call markRow / markDeleted for the exact rows that changed;
 *   - the writer collects every change made in the same tick (one request's work) and writes them
 *     in ONE transaction, so a sale, its stock change and its inventory movement are saved together
 *     or not at all;
 *   - a failed write (network) is retried with backoff until it succeeds; nothing is dropped.
 *     If Postgres rejects a row itself (constraint / data error), the batch is retried row by row
 *     so one bad row cannot block every other write; the rejected row is logged.
 *
 * Only one backend process may write to a database at a time (the in-memory copy is per process).
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { migrate } from './migrate.js';
import { FOREIGN_KEYS, TABLES, TYPES, allTables, fromColumns, keyColumnsOf, toColumns } from './schema.js';

const LEGACY_TABLE = 'optisell_rows';
const MAX_PARAMS = 30_000; // Postgres allows 65535 parameters per statement

let pool = null;
let schemaName = null;
let dropSchemaOnClose = false;
let getRows = () => [];

const queue = new Map(); // collection -> Map(id -> row | null)   (null = delete)
const fullScan = new Set(); // collections to rewrite completely (store.save(name))
let timer = null;
let writing = null;
const stats = { last_write_at: null, last_error: null, rejected_rows: 0, batches: 0 };

// Generations: every queued change gets the next number; `committed` is the newest one that is in
// Postgres. whenWritten() waits for "everything queued so far" without waiting for later changes.
let queuedGen = 0;
let committedGen = 0;
let waiters = [];

function committedUpTo(gen) {
  committedGen = Math.max(committedGen, gen);
  const ready = waiters.filter((w) => w.target <= committedGen);
  waiters = waiters.filter((w) => w.target > committedGen);
  for (const w of ready) w.resolve(true);
}

/**
 * Resolves true once every change queued before this call is committed, or false after timeoutMs.
 * The API waits for it before answering a request that changed data, so "201 Created" always means
 * the row is really in Postgres.
 */
export function whenWritten(timeoutMs = 10_000) {
  if (!pool) return Promise.resolve(true);
  const target = queuedGen;
  if (committedGen >= target) return Promise.resolve(true);
  return new Promise((resolve) => {
    const w = { target, resolve };
    waiters.push(w);
    setTimeout(() => {
      waiters = waiters.filter((x) => x !== w);
      resolve(false);
    }, timeoutMs).unref();
  });
}

export const pgEnabled = () => pool !== null;

export async function pingPg() {
  if (!pool) return { enabled: false, ok: true, latency_ms: 0 };
  const start = Date.now();
  try {
    await pool.query('SELECT 1');
    return { enabled: true, ok: true, latency_ms: Date.now() - start };
  } catch (err) {
    return { enabled: true, ok: false, latency_ms: Date.now() - start, error: err.message };
  }
}

function sslFor(url) {
  // Hosted Postgres (Neon, Supabase, Render) needs TLS; a local server usually does not.
  if (/sslmode=disable/.test(url) || /@(localhost|127\.0\.0\.1)[:/]/.test(url)) return false;
  return { rejectUnauthorized: false };
}

const DATE_OID = 1082;
const types = {
  // DATE as plain 'YYYY-MM-DD' text (the default parser makes a local-time Date object).
  getTypeParser: (oid, format) => (oid === DATE_OID ? (v) => v : pg.types.getTypeParser(oid, format)),
};

const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;

/**
 * Connect, run migrations and check that every column in schema.js exists.
 * `schema` (tests only): use a separate Postgres schema, created now and dropped on close().
 */
export async function connect(url, rowsOf, { schema = null, log = console.log } = {}) {
  getRows = rowsOf;
  // No startup `options` in production: connection poolers (Neon, Supabase) may refuse them.
  const options = [];
  if (schema) {
    const admin = new pg.Client({ connectionString: url, ssl: sslFor(url) });
    await admin.connect();
    await admin.query(`CREATE SCHEMA IF NOT EXISTS ${ident(schema)}`);
    await admin.end();
    options.push(`-c search_path=${schema}`);
    schemaName = schema;
    dropSchemaOnClose = true;
  }
  pool = new pg.Pool({
    connectionString: url,
    ssl: sslFor(url),
    max: 4,
    idleTimeoutMillis: 30_000,
    types,
    ...(options.length ? { options: options.join(' ') } : {}),
  });
  pool.on('error', (err) => console.error(`Postgres pool error: ${err.message}`));

  const client = await pool.connect();
  try {
    await migrate(client, { log });
    await checkColumns(client);
  } finally {
    client.release();
  }
}

/** Fail fast when schema.js and the migrations disagree about a column. */
async function checkColumns(client) {
  const { rows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`,
  );
  const have = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  const missing = [];
  for (const spec of allTables()) {
    const cols = [...keyColumnsOf(spec), ...(spec.parent ? ['position'] : []), ...Object.keys(spec.columns), 'extra'];
    for (const c of cols) if (!have.has(`${spec.table}.${c}`)) missing.push(`${spec.table}.${c}`);
  }
  if (missing.length) {
    throw new Error(`Database schema is missing columns (add a migration): ${missing.join(', ')}`);
  }
}

/* ------------------------------------------------------------------ reading */

/** Rows in all tables together (0 = a brand-new database). */
export async function countRows() {
  const parts = Object.values(TABLES).map((s) => `(SELECT count(*) FROM ${ident(s.table)})`);
  const { rows } = await pool.query(`SELECT ${parts.join(' + ')} AS n`);
  return Number(rows[0].n);
}

async function loadChildren(client, spec, parents) {
  for (const child of Object.values(spec.children ?? {})) {
    const keys = keyColumnsOf(child);
    const order = [...keys, 'position'].map(ident).join(', ');
    const { rows } = await client.query(`SELECT * FROM ${ident(child.table)} ORDER BY ${order}`);
    for (const p of parents.values()) if (!(child.field in p)) p[child.field] = [];
    const next = new Map();
    for (const r of rows) {
      const parent = parents.get(JSON.stringify(keys.map((k) => r[k])));
      if (!parent || !Array.isArray(parent[child.field])) continue;
      const item = fromColumns(child.columns, r);
      parent[child.field].push(item);
      next.set(JSON.stringify([...keys.map((k) => r[k]), r.position]), item);
    }
    if (child.children) await loadChildren(client, child, next);
  }
}

/** Every collection as arrays of plain objects, in the order the rows were added. */
export async function loadAll() {
  const client = await pool.connect();
  try {
    const data = {};
    let total = 0;
    for (const [name, spec] of Object.entries(TABLES)) {
      const { rows } = await client.query(`SELECT * FROM ${ident(spec.table)} ORDER BY seq`);
      const objs = rows.map((r) => fromColumns(spec.columns, r));
      if (spec.children) await loadChildren(client, spec, new Map(objs.map((o) => [JSON.stringify([o.id]), o])));
      data[name] = objs;
      total += objs.length;
    }
    return { data, total };
  } finally {
    client.release();
  }
}

/** Rows of the old single-table jsonb store (before migration 001), or null when there is none. */
export async function readLegacy() {
  const { rows: found } = await pool.query(`SELECT to_regclass($1) AS t`, [LEGACY_TABLE]);
  if (!found[0].t) return null;
  const { rows } = await pool.query(`SELECT collection, data FROM ${LEGACY_TABLE} ORDER BY seq`);
  const data = Object.fromEntries(Object.keys(TABLES).map((n) => [n, []]));
  let skipped = 0;
  for (const r of rows) {
    if (data[r.collection]) data[r.collection].push(r.data);
    else skipped += 1;
  }
  if (skipped) console.warn(`[db] ${skipped} rows of unknown collections stay in ${LEGACY_TABLE}_legacy`);
  return data;
}

/* ------------------------------------------------------------------ writing */

/** Column values of one row and of all its child rows, taken right now (a snapshot). */
function serialize(spec, obj) {
  if (!obj.id) obj.id = randomUUID();
  const childFields = Object.keys(spec.children ?? {});
  const { values, extra } = toColumns(spec.table, spec.columns, obj, childFields);
  const children = new Map(); // child table -> rows
  const extraObj = extra ? JSON.parse(extra) : {};
  collectChildren(spec, obj, [obj.id], children, extraObj);
  const extraJson = Object.keys(extraObj).length ? JSON.stringify(extraObj) : null;
  return { id: obj.id, values: [...values, extraJson], children };
}

function collectChildren(spec, obj, keyValues, acc, parentExtra) {
  for (const child of Object.values(spec.children ?? {})) {
    const list = obj[child.field];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) {
      parentExtra[child.field] = list; // not a list: keep it as it is
      continue;
    }
    if (!acc.has(child.table)) acc.set(child.table, []);
    list.forEach((item, position) => {
      const grandFields = Object.keys(child.children ?? {});
      const { values, extra } = toColumns(child.table, child.columns, item ?? {}, grandFields);
      const itemExtra = extra ? JSON.parse(extra) : {};
      collectChildren(child, item ?? {}, [...keyValues, position], acc, itemExtra);
      const extraJson = Object.keys(itemExtra).length ? JSON.stringify(itemExtra) : null;
      acc.get(child.table).push([...keyValues, position, ...values, extraJson]);
    });
  }
}

/** INSERT many rows with typed placeholders, in chunks that stay under the parameter limit. */
async function insertMany(client, table, columns, typesList, rows, suffix = '') {
  if (!rows.length) return;
  const perChunk = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
  const colSql = columns.map(ident).join(', ');
  for (let i = 0; i < rows.length; i += perChunk) {
    const chunk = rows.slice(i, i + perChunk);
    const params = [];
    const tuples = chunk.map((row) => {
      const ph = row.map((v, j) => {
        params.push(v);
        return `$${params.length}::${typesList[j]}`;
      });
      return `(${ph.join(', ')})`;
    });
    await client.query(`INSERT INTO ${ident(table)} (${colSql}) VALUES ${tuples.join(', ')} ${suffix}`, params);
  }
}

const sqlTypes = (columns) => Object.values(columns).map((t) => TYPES[t].sql);

function descendants(spec) {
  const out = [];
  for (const c of Object.values(spec.children ?? {})) out.push(c, ...descendants(c));
  return out;
}

async function upsertParents(client, spec, serialized) {
  if (!serialized.length) return;
  const cols = [...Object.keys(spec.columns), 'extra'];
  const update = cols.filter((c) => c !== 'id').map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`).join(', ');
  await insertMany(client, spec.table, cols, [...sqlTypes(spec.columns), 'JSONB'], serialized.map((s) => s.values), `ON CONFLICT (id) DO UPDATE SET ${update}`);

  const kids = descendants(spec);
  if (!kids.length) return;
  const ids = serialized.map((s) => s.id);
  // Replace the child rows of these parents (deepest tables first).
  for (const child of [...kids].reverse()) {
    await client.query(`DELETE FROM ${ident(child.table)} WHERE ${ident(keyColumnsOf(child)[0])} = ANY($1::text[])`, [ids]);
  }
  for (const child of kids) {
    const keys = keyColumnsOf(child);
    const cols2 = [...keys, 'position', ...Object.keys(child.columns), 'extra'];
    const t2 = [...keys.map((_, i) => (i === 0 ? 'TEXT' : 'INTEGER')), 'INTEGER', ...sqlTypes(child.columns), 'JSONB'];
    const rows = serialized.flatMap((s) => s.children.get(child.table) ?? []);
    await insertMany(client, child.table, cols2, t2, rows);
  }
}

/** Take everything queued so far, serialised now. */
function takeBatch() {
  const parts = [];
  for (const name of new Set([...queue.keys(), ...fullScan])) {
    const spec = TABLES[name];
    if (!spec) continue;
    const entries = queue.get(name) ?? new Map();
    const part = { name, spec, deletes: [], upserts: [], keepOnly: null, entries };
    if (fullScan.has(name)) {
      const rows = getRows(name);
      part.upserts = rows.map((r) => serialize(spec, r));
      part.keepOnly = part.upserts.map((s) => s.id);
    } else {
      for (const [id, row] of entries) {
        if (row) part.upserts.push(serialize(spec, row));
        else part.deletes.push(id);
      }
    }
    parts.push(part);
  }
  const full = new Set(fullScan);
  queue.clear();
  fullScan.clear();
  return { parts, full, gen: queuedGen };
}

/** Put a failed batch back, unless newer changes for the same rows are already queued. */
function requeue(batch) {
  for (const part of batch.parts) {
    if (batch.full.has(part.name)) fullScan.add(part.name);
    if (!queue.has(part.name)) queue.set(part.name, new Map());
    const q = queue.get(part.name);
    for (const [id, row] of part.entries) if (!q.has(id)) q.set(id, row);
  }
}

async function writeParts(client, parts) {
  for (const part of parts) {
    const t = ident(part.spec.table);
    if (part.deletes.length) await client.query(`DELETE FROM ${t} WHERE id = ANY($1::text[])`, [part.deletes]);
    if (part.keepOnly) await client.query(`DELETE FROM ${t} WHERE NOT (id = ANY($1::text[]))`, [part.keepOnly]);
    await upsertParents(client, part.spec, part.upserts);
  }
}

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Postgres refused the data itself (not a connection problem): retrying the same batch cannot help. */
const isDataError = (err) => typeof err?.code === 'string' && /^(22|23)/.test(err.code);

/** Write rows one by one so a single bad row does not block the others. */
async function writeOneByOne(parts) {
  for (const part of parts) {
    const single = [
      ...part.deletes.map((id) => ({ ...part, deletes: [id], upserts: [], keepOnly: null, label: id })),
      ...part.upserts.map((s) => ({ ...part, deletes: [], upserts: [s], keepOnly: null, label: s.id })),
    ];
    if (part.keepOnly) single.push({ ...part, deletes: [], upserts: [], label: '(cleanup)' });
    for (const p of single) {
      try {
        await inTransaction((c) => writeParts(c, [p]));
      } catch (err) {
        if (!isDataError(err)) throw err;
        stats.rejected_rows += 1;
        console.error(`!!! Postgres rejected ${part.name}/${p.label}: ${err.message} (${err.code}). The row stays in memory only until it changes again.`);
      }
    }
  }
}

async function drain() {
  let delay = 1000;
  while (queue.size || fullScan.size) {
    const batch = takeBatch();
    try {
      try {
        await inTransaction((c) => writeParts(c, batch.parts));
      } catch (err) {
        if (!isDataError(err)) throw err;
        await writeOneByOne(batch.parts);
      }
      stats.batches += 1;
      stats.last_write_at = new Date().toISOString();
      stats.last_error = null;
      delay = 1000;
      committedUpTo(batch.gen);
    } catch (err) {
      requeue(batch); // keep it: never lose a change because of a network hiccup
      stats.last_error = `${new Date().toISOString()} ${err.message}`;
      console.error(`Postgres write failed (retrying in ${delay / 1000}s): ${err.message}`);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 30_000);
    }
  }
}

function schedule() {
  if (!pool || timer || writing) return;
  // setImmediate: everything the current request changes synchronously goes into one transaction.
  timer = setImmediate(() => {
    timer = null;
    writing = drain().finally(() => {
      writing = null;
      if (queue.size || fullScan.size) schedule();
    });
  });
}

/** A row was added or changed. */
export function markRow(name, row) {
  if (!pool) return;
  if (!row.id) row.id = randomUUID();
  if (!queue.has(name)) queue.set(name, new Map());
  queue.get(name).set(row.id, row);
  queuedGen += 1;
  schedule();
}

/** A row was removed. */
export function markDeleted(name, id) {
  if (!pool || !id) return;
  if (!queue.has(name)) queue.set(name, new Map());
  queue.get(name).set(id, null);
  queuedGen += 1;
  schedule();
}

/** Rewrite a whole collection (used when code changed rows without telling which). */
export function markAll(name) {
  if (!pool) return;
  fullScan.add(name);
  queuedGen += 1;
  schedule();
}

/** Wait until every change is in Postgres (on shutdown, in scripts and tests). */
export async function flushPg(timeoutMs = 15_000) {
  if (!pool) return true;
  const deadline = Date.now() + timeoutMs;
  while ((timer || writing || queue.size || fullScan.size) && Date.now() < deadline) {
    if (!timer && !writing) schedule();
    await (writing ?? new Promise((r) => setImmediate(r)));
    await new Promise((r) => setTimeout(r, 5));
  }
  return !(timer || writing || queue.size || fullScan.size);
}

export function pgStatus() {
  let pending = fullScan.size;
  for (const m of queue.values()) pending += m.size;
  return { pending_writes: pending, writing: Boolean(writing), ...stats };
}

/* ------------------------------------------------------------------ bulk import */

/**
 * Drop rows whose parent row (FOREIGN_KEYS) is missing: Postgres would refuse them. Such rows
 * cannot be seen in the app anyway (their owner does not exist). Returns the number dropped.
 */
export function dropOrphans(data) {
  let dropped = 0;
  for (const [table, column, parent] of FOREIGN_KEYS) {
    const ids = new Set((data[parent] ?? []).map((r) => r.id));
    const before = data[table]?.length ?? 0;
    data[table] = (data[table] ?? []).filter((r) => r[column] === null || r[column] === undefined || ids.has(r[column]));
    const n = before - data[table].length;
    if (n) console.warn(`[db] skipped ${n} ${table} rows: ${column} points to a missing ${parent} row`);
    dropped += n;
  }
  return dropped;
}

/**
 * Write whole collections in one transaction. `replace` empties every table first.
 * `renameLegacy` renames the old jsonb table to optisell_rows_legacy in the same transaction
 * (kept, never deleted, so the old data can always be checked).
 */
export async function importAll(data, { replace = false, renameLegacy = false } = {}) {
  dropOrphans(data);
  await inTransaction(async (client) => {
    if (replace) {
      const tables = allTables().map((s) => ident(s.table)).join(', ');
      await client.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
    }
    const parts = Object.entries(TABLES).map(([name, spec]) => ({
      name,
      spec,
      deletes: [],
      keepOnly: null,
      upserts: (data[name] ?? []).map((r) => serialize(spec, r)),
    }));
    await writeParts(client, parts);
    if (renameLegacy) await client.query(`ALTER TABLE ${LEGACY_TABLE} RENAME TO ${LEGACY_TABLE}_legacy`);
  });
  return data;
}

export async function close() {
  await flushPg();
  if (timer) clearImmediate(timer);
  timer = null;
  if (pool && dropSchemaOnClose && schemaName) {
    await pool.query(`DROP SCHEMA IF EXISTS ${ident(schemaName)} CASCADE`).catch(() => {});
  }
  await pool?.end();
  pool = null;
  for (const w of waiters) w.resolve(false);
  waiters = [];
  queuedGen = 0;
  committedGen = 0;
  schemaName = null;
  dropSchemaOnClose = false;
}
