import { pingPg, pgEnabled } from '../db/postgres.js';
import { db, storageKind, storageStatus } from '../db/store.js';

export async function getHealth(req, res) {
  const kind = storageKind();
  const pg = pgEnabled() ? await pingPg() : { ok: true, latency_ms: 0 };
  const ok = pg.ok;

  res.status(ok ? 200 : 503).json({
    success: ok,
    data: {
      status: ok ? 'ok' : 'degraded',
      storage: kind,
      ...(storageStatus() ? { storage_status: storageStatus() } : {}),
      db_ok: pg.ok,
      db_latency_ms: pg.latency_ms,
      users: db.users.length,
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  });
}
