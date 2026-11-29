/**
 * Data store.
 *
 * All data is kept in memory (db.users, db.products, ...) and every change goes through
 * insert / update / remove below, which persist it:
 *   - DATABASE_URL set  -> PostgreSQL, normal relational tables (see postgres.js, schema.js,
 *                          migrations/). All changes of one request are written in one transaction.
 *   - otherwise         -> JSON files backend/data/<name>.json (local use without a database),
 *                          written atomically (temp file + rename) before the request answers.
 *
 * The server is one Node.js process and every change below runs synchronously, so two requests
 * can never change the same data at the same time. Services check everything first and only then
 * change data, so a failed request changes nothing.
 *
 * In tests (NODE_ENV=test) data stays in memory only — unless TEST_DATABASE_URL is set
 * (`npm run test:pg`): then every test file runs against real Postgres in its own schema.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import * as postgres from './postgres.js';

export const COLLECTIONS = [
  'users',
  'products', // includes the current stock: quantity, low_stock_threshold, max_stock
  'sales', // includes its line items: sale.items[] and returns: sale.returns[]
  'inventory_movements',
  'expenses',
  'imports',
  'payments',
  'page_views',
  'admin_audit_log',
  'customers', // nasiya: shop customers who can buy on credit
  'debt_payments', // money a customer paid back
  'suppliers',
  'purchases', // stock arrivals from a supplier (with its line items: purchase.items[])
  'supplier_payments', // money the shop paid a supplier
  'points_ledger', // bonus points: +rewards / -plans bought with points
  'contest_winners', // monthly contest: who won which month
];

const isTest = env.NODE_ENV === 'test';
const testDatabaseUrl = isTest ? (process.env.TEST_DATABASE_URL ?? '').trim() : '';
const databaseUrl = isTest ? testDatabaseUrl : env.DATABASE_URL;

export const persist = !isTest || Boolean(testDatabaseUrl);
const useFiles = !isTest && !env.DATABASE_URL;
export const dataDir = path.resolve(env.DATA_DIR);
const dir = dataDir;
export const backupsDir = path.join(dataDir, 'backups');

/** db.users, db.products, ... — arrays of rows. Read them directly; change them via the helpers. */
export const db = Object.fromEntries(COLLECTIONS.map((name) => [name, []]));

function fileOf(name) {
  return path.join(dir, `${name}.json`);
}

function writeFile(name) {
  const file = fileOf(name);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db[name], null, 2));
  fs.renameSync(tmp, file);
}

/**
 * Persist a whole collection. Use insert / update / remove where possible: they tell Postgres
 * exactly which row changed. save() is for code that changed rows in place.
 */
export function save(name) {
  if (!persist) return;
  if (postgres.pgEnabled()) postgres.markAll(name);
  else if (useFiles) writeFile(name);
}

function rowChanged(name, row) {
  if (!persist) return;
  if (postgres.pgEnabled()) postgres.markRow(name, row);
  else if (useFiles) writeFile(name);
}

/** Resolves when every change is stored (Postgres writes are sent in the background). */
export async function flush() {
  await postgres.flushPg();
}

/**
 * Resolves true when every change made so far is committed (always true without Postgres, where
 * JSON files are written synchronously), false if Postgres did not confirm within timeoutMs.
 */
export const whenWritten = (timeoutMs) => postgres.whenWritten(timeoutMs);

/** Close the database connection (scripts call this so the process can exit). */
export async function closeStorage() {
  await postgres.close();
}

/** Where data is kept: 'postgres' | 'json-files' | 'memory' (tests). */
export const storageKind = () => (postgres.pgEnabled() ? 'postgres' : useFiles ? 'json-files' : 'memory');

/** Write queue of the Postgres store (for /api/health), or null. */
export const storageStatus = () => (postgres.pgEnabled() ? postgres.pgStatus() : null);

/** Backup folders, newest first (names are ISO timestamps, so they sort by time). */
export function backupFolders() {
  if (!fs.existsSync(backupsDir)) return [];
  return fs
    .readdirSync(backupsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();
}

/** The collection from the newest backup that can be read, or null. */
function fromBackup(name) {
  for (const folder of backupFolders()) {
    const file = path.join(backupsDir, folder, `${name}.json`);
    try {
      if (fs.existsSync(file)) return { rows: JSON.parse(fs.readFileSync(file, 'utf8')), folder };
    } catch {
      // try an older backup
    }
  }
  return null;
}

/**
 * Read one collection file. A damaged file (e.g. the disk filled up) is kept aside as
 * <name>.json.corrupt-<time> and the collection is restored from the newest readable backup,
 * so one bad file never takes every shop offline.
 */
function readCollection(name) {
  const file = fileOf(name);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    const backup = fromBackup(name);
    if (!backup) throw new Error(`${file} is damaged and no backup could be read: ${err.message}`);
    fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`);
    console.error(`!!! ${name}.json was damaged (${err.message}). Restored from backup ${backup.folder}.`);
    db[name] = backup.rows;
    if (useFiles) writeFile(name);
    return backup.rows;
  }
}

/** The JSON files in DATA_DIR as { collection: rows[] }. */
export function readLocalFiles() {
  return Object.fromEntries(COLLECTIONS.map((name) => [name, fs.existsSync(fileOf(name)) ? readCollection(name) : []]));
}

/**
 * Load all collections.
 * Postgres: run migrations, then load the tables. A brand-new database is filled once from the
 * old jsonb table (optisell_rows, from before the relational schema) or, if there is none, from
 * the local JSON files — so upgrading never loses data.
 */
export async function load({ log = console.log } = {}) {
  if (!persist) return;
  if (databaseUrl) {
    const schema = isTest ? `test_${process.pid}_${randomUUID().slice(0, 8)}` : null;
    await postgres.connect(databaseUrl, (name) => db[name], { schema, log: isTest ? () => {} : log });
    if ((await postgres.countRows()) === 0) {
      const legacy = await postgres.readLegacy();
      if (legacy) {
        const rows = Object.values(legacy).reduce((s, l) => s + l.length, 0);
        await postgres.importAll(legacy, { renameLegacy: true });
        log(`Moved ${rows} rows from the old jsonb table to the relational schema (old table kept as optisell_rows_legacy)`);
      } else if (!isTest) {
        const local = readLocalFiles();
        const rows = Object.values(local).reduce((s, l) => s + l.length, 0);
        if (rows) {
          await postgres.importAll(local);
          log(`Postgres was empty: imported ${rows} rows from ${dir}`);
        }
      }
    }
    const { data, total } = await postgres.loadAll();
    for (const name of COLLECTIONS) db[name] = data[name] ?? [];
    log(`Storage: PostgreSQL (${total} rows loaded)`);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const name of COLLECTIONS) db[name] = readCollection(name);
}

export const now = () => new Date().toISOString();

/** Add a row (id / created_at are filled in when missing) and return it. */
export function insert(name, row) {
  const full = { id: randomUUID(), created_at: now(), ...row };
  db[name].push(full);
  rowChanged(name, full);
  return full;
}

/** Change fields of a row in place and return it. */
export function update(name, row, changes, { touch = true } = {}) {
  Object.assign(row, changes, touch ? { updated_at: now() } : {});
  rowChanged(name, row);
  return row;
}

/** Remove every row matching `match`. Returns how many were removed. */
export function remove(name, match) {
  const removed = [];
  db[name] = db[name].filter((row) => {
    if (!match(row)) return true;
    removed.push(row);
    return false;
  });
  if (removed.length && persist) {
    if (postgres.pgEnabled()) for (const row of removed) postgres.markDeleted(name, row.id);
    else if (useFiles) writeFile(name);
  }
  return removed.length;
}

export const findById = (name, id) => db[name].find((row) => row.id === id) ?? null;

/** Empty every collection (tests only). */
export function reset() {
  for (const name of COLLECTIONS) db[name] = [];
}
