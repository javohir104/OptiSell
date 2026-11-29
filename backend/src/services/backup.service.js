/**
 * Automatic backups, restore verification (dry-run), and safe restore of the database.
 *
 * A backup is a folder backend/data/backups/<ISO time>/ with a copy of every collection file.
 * One is made when the server starts and then every BACKUP_INTERVAL_HOURS; the newest BACKUP_KEEP
 * are kept. If a data file is ever damaged, store.load() restores it from the newest backup.
 *
 * Admins can also:
 *   - Verify (dry-run test restore) any server backup folder or exported JSON file without touching live data
 *   - Restore from a server backup folder or exported JSON file (automatically creates a safety snapshot first)
 */
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { pgEnabled, importAll as pgImportAll } from '../db/postgres.js';
import { COLLECTIONS, backupFolders, backupsDir, db, persist, save } from '../db/store.js';
import { AppError } from '../utils/AppError.js';

const folderName = (date = new Date()) => date.toISOString().replace(/[:.]/g, '-');
const SAFE_FOLDER = /^[A-Za-z0-9._-]+$/;

/** Time a backup folder was made (folder names are ISO times with ':' and '.' replaced). */
function folderTime(name) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(name);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : 0;
}

function folderSize(folder) {
  return fs.readdirSync(folder).reduce((sum, f) => sum + fs.statSync(path.join(folder, f)).size, 0);
}

/** Delete all but the newest `keep` backups. */
function prune(keep) {
  for (const old of backupFolders().slice(keep)) {
    fs.rmSync(path.join(backupsDir, old), { recursive: true, force: true });
  }
}

function resolveBackupFolder(name) {
  if (!name || !SAFE_FOLDER.test(name)) {
    throw AppError.badRequest('Invalid backup name');
  }
  const target = path.resolve(backupsDir, name);
  if (!target.startsWith(path.resolve(backupsDir) + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw AppError.notFound('Backup not found');
  }
  return target;
}

/**
 * Write a snapshot of every collection. All changes run synchronously in this one process, so the
 * in-memory data is a consistent snapshot. Returns the backup info, or null in tests.
 */
export function createBackup() {
  if (!persist) return null;
  const name = folderName();
  const target = path.join(backupsDir, name);
  const tmp = `${target}.tmp`;
  fs.mkdirSync(tmp, { recursive: true });
  for (const collection of COLLECTIONS) {
    fs.writeFileSync(path.join(tmp, `${collection}.json`), JSON.stringify(db[collection]));
  }
  // Rename at the end: a half-written backup never looks like a complete one.
  fs.renameSync(tmp, target);
  prune(env.BACKUP_KEEP);
  return { name, created_at: new Date(folderTime(name)).toISOString(), size_bytes: folderSize(target) };
}

export function listBackups() {
  if (!persist) return [];
  return backupFolders().map((name) => ({
    name,
    created_at: new Date(folderTime(name)).toISOString(),
    size_bytes: folderSize(path.join(backupsDir, name)),
  }));
}

/** Whole database as one JSON object (for the admin "download backup" button). */
export function exportAll() {
  return {
    exported_at: new Date().toISOString(),
    collections: Object.fromEntries(COLLECTIONS.map((name) => [name, db[name]])),
  };
}

/**
 * Dry-run restore verification: validates JSON structure, row types, IDs and relational integrity
 * across all collections without modifying live data.
 */
function validateCollectionData(rawCollections, { source, name = null, exportedAt = null }) {
  const started = Date.now();
  const errors = [];
  const warnings = [];
  const counts = {};
  const parsed = {};

  if (!rawCollections || typeof rawCollections !== 'object' || Array.isArray(rawCollections)) {
    return {
      ok: false,
      source,
      name,
      exported_at: exportedAt,
      total_rows: 0,
      collections: {},
      errors: ['Backup "collections" object is missing or invalid'],
      warnings: [],
      checked_at: new Date().toISOString(),
      duration_ms: Date.now() - started,
    };
  }

  let totalRows = 0;
  for (const col of COLLECTIONS) {
    const rows = rawCollections[col];
    if (rows === undefined) {
      warnings.push(`Collection "${col}" is missing (will default to empty)`);
      counts[col] = 0;
      parsed[col] = [];
      continue;
    }
    if (!Array.isArray(rows)) {
      errors.push(`Collection "${col}" must be an array`);
      counts[col] = 0;
      continue;
    }
    let badRows = 0;
    for (const r of rows) {
      if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.id !== 'string' || !r.id) {
        badRows += 1;
      }
    }
    if (badRows > 0) {
      errors.push(`Collection "${col}" has ${badRows} malformed row(s) missing a valid id`);
    }
    counts[col] = rows.length;
    totalRows += rows.length;
    parsed[col] = rows;
  }

  // Relational sanity check (non-fatal warnings)
  if (!errors.length && parsed.users) {
    const userIds = new Set(parsed.users.map((u) => u.id));
    const orphanProducts = (parsed.products || []).filter((p) => p.user_id && !userIds.has(p.user_id)).length;
    const orphanSales = (parsed.sales || []).filter((s) => s.user_id && !userIds.has(s.user_id)).length;
    if (orphanProducts > 0) warnings.push(`${orphanProducts} product(s) reference a missing user_id`);
    if (orphanSales > 0) warnings.push(`${orphanSales} sale(s) reference a missing user_id`);
  }

  return {
    ok: errors.length === 0,
    source,
    name,
    exported_at: exportedAt,
    total_rows: totalRows,
    collections: counts,
    errors,
    warnings,
    checked_at: new Date().toISOString(),
    duration_ms: Date.now() - started,
    _parsed: parsed,
  };
}

function readFolderCollections(folderPath) {
  const raw = {};
  const readErrors = [];
  for (const col of COLLECTIONS) {
    const file = path.join(folderPath, `${col}.json`);
    if (!fs.existsSync(file)) continue;
    try {
      raw[col] = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      readErrors.push(`Failed to parse ${col}.json: ${err.message}`);
    }
  }
  return { raw, readErrors };
}

export function verifyBackupFolder(name) {
  const folderPath = resolveBackupFolder(name);
  const { raw, readErrors } = readFolderCollections(folderPath);
  const report = validateCollectionData(raw, {
    source: 'folder',
    name,
    exportedAt: folderTime(name) ? new Date(folderTime(name)).toISOString() : null,
  });
  if (readErrors.length) {
    report.errors.unshift(...readErrors);
    report.ok = false;
  }
  const { _parsed: _, ...publicReport } = report;
  return publicReport;
}

export function verifyBackupPayload(payload) {
  const report = validateCollectionData(payload?.collections, {
    source: 'upload',
    name: null,
    exportedAt: payload?.exported_at ?? null,
  });
  const { _parsed: _, ...publicReport } = report;
  return publicReport;
}

async function applyRestore(parsedCollections, { source, name = null }) {
  const safetyBackup = createBackup();
  const cloned = Object.fromEntries(COLLECTIONS.map((col) => [col, structuredClone(parsedCollections[col] || [])]));
  for (const col of COLLECTIONS) {
    db[col] = cloned[col];
  }
  if (persist) {
    if (pgEnabled()) {
      await pgImportAll(cloned);
    } else {
      for (const col of COLLECTIONS) save(col);
    }
  }
  const counts = Object.fromEntries(COLLECTIONS.map((col) => [col, db[col].length]));
  return {
    restored_from: name || source,
    source,
    safety_backup: safetyBackup?.name ?? null,
    total_rows: Object.values(counts).reduce((s, n) => s + n, 0),
    collections: counts,
    restored_at: new Date().toISOString(),
  };
}

export async function restoreFromFolder(name) {
  const folderPath = resolveBackupFolder(name);
  const { raw, readErrors } = readFolderCollections(folderPath);
  const report = validateCollectionData(raw, { source: 'folder', name });
  if (readErrors.length || !report.ok) {
    throw AppError.badRequest('Backup verification failed; restore aborted', {
      errors: [...readErrors, ...report.errors],
    });
  }
  return applyRestore(report._parsed, { source: 'folder', name });
}

export async function restoreFromPayload(payload) {
  const report = validateCollectionData(payload?.collections, {
    source: 'upload',
    exportedAt: payload?.exported_at ?? null,
  });
  if (!report.ok) {
    throw AppError.badRequest('Backup verification failed; restore aborted', { errors: report.errors });
  }
  return applyRestore(report._parsed, { source: 'upload' });
}

function runSafely() {
  try {
    const b = createBackup();
    if (b) console.log(`Backup saved: data/backups/${b.name}`);
  } catch (err) {
    console.error(`Backup FAILED: ${err.message}`);
  }
}

/** Backup now (if the newest one is older than the interval), then on a timer. */
export function startBackupSchedule() {
  if (!persist) return;
  const intervalMs = env.BACKUP_INTERVAL_HOURS * 3_600_000;
  const newest = backupFolders()[0];
  if (!newest || Date.now() - folderTime(newest) > intervalMs / 2) runSafely();
  // Check every 10 minutes so a sleeping laptop still backs up soon after it wakes.
  setInterval(() => {
    const latest = backupFolders()[0];
    if (!latest || Date.now() - folderTime(latest) >= intervalMs) runSafely();
  }, 10 * 60_000).unref();
}
