import { whenWritten } from '../db/store.js';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A request that changes data is answered only after its changes are committed to Postgres, so a
 * "201 Created" (or a Payme / Click "success") is never lost if the server stops right after.
 * Without Postgres this costs nothing (JSON files are written before the handler returns).
 *
 * If Postgres does not confirm in time, the answer is 503: the change is kept in memory and is
 * still written as soon as the database is back, so retrying is safe (sales carry an
 * idempotency key; Click / Payme callbacks are idempotent).
 */
export function durableWrites(timeoutMs = 10_000) {
  return (req, res, next) => {
    if (READ_ONLY.has(req.method)) return next();
    const send = res.send.bind(res);
    res.send = (body) => {
      whenWritten(timeoutMs).then((ok) => {
        if (ok) return send(body);
        res.status(503).type('application/json');
        return send(
          JSON.stringify({
            success: false,
            error: { code: 'STORAGE_UNAVAILABLE', message: "Ma'lumotlar bazasi javob bermadi. Birozdan keyin qayta urinib ko'ring." },
          }),
        );
      });
      return res;
    };
    return next();
  };
}
