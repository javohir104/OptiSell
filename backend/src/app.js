import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import routes from './routes/index.js';
import { apiLimiter } from './middleware/rateLimiters.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { durableWrites } from './middleware/durableWrites.js';
import { isAllowedOrigin } from './utils/cors.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when actually behind N proxies (TRUST_PROXY), otherwise
  // attackers could spoof their IP and bypass rate limiting.
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Allow non-browser clients (curl, Postman, Python AI service) with no Origin header.
        if (!origin || isAllowedOrigin(origin, { origins: env.CORS_ORIGINS, rootDomain: env.CORS_ROOT_DOMAIN })) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      credentials: true,
    }),
  );
  // CSV imports and JSON backup restore/verify payloads carry larger data; other routes stay at 1mb.
  const jsonDefault = express.json({ limit: '1mb' });
  const jsonLarge = express.json({ limit: '12mb' });
  app.use((req, res, next) => {
    const isLarge =
      req.method === 'POST' && (req.path.startsWith('/api/import/') || req.path.startsWith('/api/admin/backups/'));
    // Payme must get a JSON-RPC "-32700 parse error" for broken JSON, not our usual 400.
    if (req.path === '/api/payments/payme') {
      return jsonDefault(req, res, (err) => {
        if (err) req.jsonParseFailed = true;
        next();
      });
    }
    return (isLarge ? jsonLarge : jsonDefault)(req, res, next);
  });

  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  app.use(durableWrites());
  app.use('/api', apiLimiter, routes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
