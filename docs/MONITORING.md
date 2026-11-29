# OptiSell Monitoring & Backup Restore Guide (Superadmin)

## 1. Sentry (Frontend + Backend)

### Backend (`backend/.env`)
```env
SENTRY_DSN=https://<key>@o<org>.ingest.sentry.io/<project>
SENTRY_ENVIRONMENT=production
SENTRY_TRACES_SAMPLE_RATE=0.1
```
- Captures all unhandled 5xx Express errors (`errorHandler.js`), `unhandledRejection`, and `uncaughtException` (`server.js`).
- Authorization headers and secrets are scrubbed before events leave the server.

### Frontend (`frontend/.env`)
```env
VITE_SENTRY_DSN=https://<key>@o<org>.ingest.sentry.io/<project>
VITE_APP_ENV=production
```
- Wraps the React root in `SentryErrorBoundary` (`frontend/src/utils/sentry.jsx`) with a user-friendly fallback screen.
- Attaches anonymous user ID + role (no email/tokens) after sign-in.

---

## 2. Uptime Monitoring

- **Health endpoint:** `GET /api/health` (exempt from rate limiting).
  - Checks storage connectivity (PostgreSQL `SELECT 1` latency when `DATABASE_URL` is set) and returns HTTP `200` (`status: "ok"`) or `503` (`status: "degraded"`).
- **External Monitor (UptimeRobot / Better Stack):**
  - URL: `https://<backend-domain>/api/health`
  - Method: `GET` (or `HEAD`)
  - Interval: `1–5 min`
  - Alert when HTTP status != `200`
- **Internal Monitor + Alerts (`backend/.env`):**
  - Runs automatically every `UPTIME_CHECK_INTERVAL_MINUTES` (default `5` min) and records samples + incidents visible in `admin.optisell.uz` -> **Monitoring**.
  - Optional alerts on status changes:
    ```env
    UPTIME_ALERT_WEBHOOK_URL=https://...
    ADMIN_TELEGRAM_CHAT_ID=123456789
    ```

---

## 3. Backup & Restore Verification ("Backup'ni tiklab ko'rish")

### From `admin.optisell.uz` -> **Backup** tab
1. **Server backups:** click **Tiklab ko'rish** to run a non-destructive dry-run verification of all collections (`users`, `products`, `sales`, `payments`, etc.) or **Tiklash** to restore (automatically creates a safety snapshot first).
2. **Downloaded JSON export (`optisell-backup-YYYY-MM-DD.json`):** choose the file under *JSON fayldan tiklab ko'rish / tiklash* to validate its integrity or restore into JSON/PostgreSQL storage.

### From CLI (`backend/`)
```bash
npm run backup -- list
npm run backup -- create
npm run backup -- verify                     # dry-run test of newest backup
npm run backup -- verify ./optisell-backup.json
npm run backup -- restore <folder-or-file.json>
```
