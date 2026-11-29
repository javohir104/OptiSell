/**
 * Sentry frontend error monitoring & ErrorBoundary.
 * Enabled automatically when VITE_SENTRY_DSN is set.
 */
import * as Sentry from '@sentry/react';

const dsn = (import.meta.env.VITE_SENTRY_DSN || '').trim();
const environment = (import.meta.env.VITE_APP_ENV || import.meta.env.MODE || 'production').trim();
let initialized = false;

export function initSentry() {
  if (initialized || !dsn) return false;
  Sentry.init({
    dsn,
    environment,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers.Authorization;
        delete event.request.headers.authorization;
      }
      return event;
    },
  });
  initialized = true;
  return true;
}

export function setSentryUser(user) {
  if (!initialized) return;
  if (!user) {
    Sentry.setUser(null);
    return;
  }
  Sentry.setUser({ id: user.id, role: user.role });
}

export function sentryClientStatus() {
  return {
    configured: Boolean(dsn),
    initialized,
    environment,
  };
}

function ErrorFallback({ resetError }) {
  return (
    <div className="grid min-h-screen place-items-center bg-zinc-50 px-4 dark:bg-zinc-950">
      <div className="max-w-md rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Kutilmagan xatolik yuz berdi</h1>
        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
          Sahifani yangilab ko&apos;ring. Muammo takrorlansa, qo&apos;llab-quvvatlash xizmatiga xabar bering.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              resetError();
              window.location.reload();
            }}
            className="btn btn-primary"
          >
            Sahifani yangilash
          </button>
        </div>
      </div>
    </div>
  );
}

export function SentryErrorBoundary({ children }) {
  return (
    <Sentry.ErrorBoundary fallback={({ resetError }) => <ErrorFallback resetError={resetError} />}>
      {children}
    </Sentry.ErrorBoundary>
  );
}
