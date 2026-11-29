/**
 * Uptime & system health monitoring service.
 *
 * Runs periodic internal health checks (DB connectivity, storage, memory, backup freshness),
 * keeps a bounded history for the Superadmin Monitoring tab, and optionally dispatches
 * recovery/degradation alerts via Telegram or webhook.
 */
import fs from 'node:fs';
import { env } from '../config/env.js';
import { captureMessage, sentryStatus } from '../config/sentry.js';
import { pingPg } from '../db/postgres.js';
import { backupFolders, dataDir, db, persist, storageKind } from '../db/store.js';

const MAX_SAMPLES = 120;
const MAX_INCIDENTS = 30;

const samples = [];
const incidents = [];
let lastStatus = null;
let monitorTimer = null;

function newestBackupInfo() {
  if (!persist) return { count: 0, latest: null, age_hours: null };
  const folders = backupFolders();
  if (!folders.length) return { count: 0, latest: null, age_hours: null };
  const latest = folders[0];
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(latest);
  const ts = m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : 0;
  const ageHours = ts ? Math.round(((Date.now() - ts) / 3_600_000) * 10) / 10 : null;
  return { count: folders.length, latest, age_hours: ageHours };
}

async function sendAlert(text) {
  const tasks = [];
  if (env.UPTIME_ALERT_WEBHOOK_URL) {
    tasks.push(
      fetch(env.UPTIME_ALERT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ service: 'optisell-backend', text, timestamp: new Date().toISOString() }),
        signal: AbortSignal.timeout(5000),
      }).catch((err) => console.error(`Uptime webhook failed: ${err.message}`)),
    );
  }
  if (env.TELEGRAM_BOT_TOKEN && env.ADMIN_TELEGRAM_CHAT_ID) {
    tasks.push(
      fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: env.ADMIN_TELEGRAM_CHAT_ID, text }),
        signal: AbortSignal.timeout(5000),
      }).catch((err) => console.error(`Uptime Telegram alert failed: ${err.message}`)),
    );
  }
  if (tasks.length) await Promise.allSettled(tasks);
}

export async function runHealthCheck({ source = 'auto' } = {}) {
  const started = Date.now();
  const kind = storageKind();
  let storageOk = true;
  let storageError = null;
  let dbLatencyMs = 0;

  if (kind === 'postgres') {
    const pg = await pingPg();
    storageOk = pg.ok;
    dbLatencyMs = pg.latency_ms;
    storageError = pg.error ?? null;
  } else if (kind === 'json-files') {
    try {
      fs.accessSync(dataDir, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      storageOk = false;
      storageError = err.message;
    }
  }

  const backup = newestBackupInfo();
  const backupStale =
    persist && kind === 'json-files' && backup.age_hours !== null && backup.age_hours > env.BACKUP_INTERVAL_HOURS * 2;
  const status = storageOk ? (backupStale ? 'warning' : 'ok') : 'degraded';

  const check = {
    checked_at: new Date().toISOString(),
    source,
    status,
    storage: kind,
    storage_ok: storageOk,
    db_latency_ms: dbLatencyMs,
    total_latency_ms: Date.now() - started,
    error: storageError,
  };

  samples.unshift(check);
  if (samples.length > MAX_SAMPLES) samples.length = MAX_SAMPLES;

  if (lastStatus && lastStatus !== status) {
    const incident = {
      at: check.checked_at,
      from: lastStatus,
      to: status,
      error: storageError,
    };
    incidents.unshift(incident);
    if (incidents.length > MAX_INCIDENTS) incidents.length = MAX_INCIDENTS;
    const msg =
      status === 'ok'
        ? `OptiSell Backend RECOVERED (from ${lastStatus} -> ok)`
        : `OptiSell Backend ${status.toUpperCase()}: ${storageError || 'Backup stale'}`;
    if (status === 'degraded') captureMessage(msg, 'error', check);
    if (env.NODE_ENV !== 'test') void sendAlert(msg);
  }
  lastStatus = status;

  return check;
}

export async function getMonitoringOverview() {
  const latest = samples[0] ?? (await runHealthCheck({ source: 'on-demand' }));
  const total = samples.length;
  const okCount = samples.filter((s) => s.status !== 'degraded').length;
  const avgLatencyMs = total ? Math.round(samples.reduce((sum, s) => sum + s.total_latency_ms, 0) / total) : 0;
  const mem = process.memoryUsage();
  const backup = newestBackupInfo();

  return {
    status: latest.status,
    uptime_seconds: Math.round(process.uptime()),
    uptime_percent: total ? Math.round((okCount / total) * 1000) / 10 : 100,
    checks_total: total,
    checks_failed: total - okCount,
    avg_latency_ms: avgLatencyMs,
    check_interval_minutes: env.UPTIME_CHECK_INTERVAL_MINUTES,
    latest_check: latest,
    recent_checks: samples.slice(0, 20),
    incidents: incidents.slice(0, 15),
    process: {
      node_version: process.version,
      env: env.NODE_ENV,
      memory_rss_mb: Math.round((mem.rss / 1048576) * 10) / 10,
      memory_heap_used_mb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
      memory_heap_total_mb: Math.round((mem.heapTotal / 1048576) * 10) / 10,
    },
    storage: {
      kind: storageKind(),
      users_count: db.users.length,
      sales_count: db.sales.length,
      payments_count: db.payments.length,
    },
    backups: {
      ...backup,
      interval_hours: env.BACKUP_INTERVAL_HOURS,
      keep: env.BACKUP_KEEP,
    },
    sentry: sentryStatus(),
    alerts: {
      webhook_configured: Boolean(env.UPTIME_ALERT_WEBHOOK_URL),
      telegram_configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.ADMIN_TELEGRAM_CHAT_ID),
    },
    health_endpoint: '/api/health',
  };
}

export function startUptimeMonitor() {
  if (env.NODE_ENV === 'test' || monitorTimer) return;
  void runHealthCheck({ source: 'startup' });
  monitorTimer = setInterval(() => {
    void runHealthCheck({ source: 'scheduled' });
  }, env.UPTIME_CHECK_INTERVAL_MINUTES * 60_000);
  monitorTimer.unref();
}

export function resetUptimeMonitorForTests() {
  samples.length = 0;
  incidents.length = 0;
  lastStatus = null;
}
