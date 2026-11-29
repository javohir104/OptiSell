/**
 * Sentry error & performance monitoring for the backend.
 * Enabled automatically when SENTRY_DSN is configured in backend/.env.
 */
import * as Sentry from '@sentry/node';
import { env } from './env.js';

let initialized = false;

const SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-telegram-link-secret'];

function scrubEvent(event) {
  if (event.request?.headers) {
    for (const key of SENSITIVE_HEADERS) {
      if (key in event.request.headers) event.request.headers[key] = '[Filtered]';
    }
  }
  return event;
}

export function initSentry() {
  if (initialized || !env.SENTRY_DSN || env.NODE_ENV === 'test') return initialized;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    beforeSend: scrubEvent,
  });
  initialized = true;
  return true;
}

export function captureException(err, context = {}) {
  if (!initialized) return null;
  return Sentry.withScope((scope) => {
    if (context.req) {
      scope.setContext('http', {
        method: context.req.method,
        url: context.req.originalUrl,
        ip: context.req.ip,
      });
      const userId = context.req.user?.id || context.req.admin?.id;
      if (userId) scope.setUser({ id: userId });
    }
    if (context.tags) {
      for (const [k, v] of Object.entries(context.tags)) scope.setTag(k, String(v));
    }
    if (context.extra) scope.setExtras(context.extra);
    return Sentry.captureException(err);
  });
}

export function captureMessage(message, level = 'info', extra = {}) {
  if (!initialized) return null;
  return Sentry.withScope((scope) => {
    scope.setLevel(level);
    scope.setExtras(extra);
    return Sentry.captureMessage(message);
  });
}

export async function flushSentry(timeoutMs = 2000) {
  if (!initialized) return;
  await Sentry.flush(timeoutMs).catch(() => {});
}

export function sentryStatus() {
  return {
    configured: Boolean(env.SENTRY_DSN),
    initialized,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV,
    traces_sample_rate: env.SENTRY_TRACES_SAMPLE_RATE,
  };
}
