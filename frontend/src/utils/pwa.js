/**
 * Installable app (PWA): service worker registration with a user-confirmed update, and the
 * browser's install prompt (Android / desktop Chrome, Edge). iOS has no prompt: the app shows
 * "Share -> Add to Home Screen" instructions instead (see PwaPrompts.jsx).
 */
export const PWA_EVENT = 'optisell:pwa';

const state = { installEvent: null, waitingWorker: null };
const emit = () => window.dispatchEvent(new Event(PWA_EVENT));

export const canPromptInstall = () => Boolean(state.installEvent);
export const updateReady = () => Boolean(state.waitingWorker);

/** Already running as an installed app (home screen / desktop window). */
export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

/** iPhone / iPad (iPadOS reports itself as a Mac with touch). */
export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Show the browser's install dialog. Resolves 'accepted' | 'dismissed' | 'unavailable'. */
export async function promptInstall() {
  const event = state.installEvent;
  if (!event) return 'unavailable';
  state.installEvent = null; // a prompt event can be used only once
  emit();
  event.prompt();
  const { outcome } = await event.userChoice;
  return outcome;
}

let updating = false;

/** Activate the downloaded version and reload once it controls the page (once, even on double click). */
export function applyUpdate() {
  const worker = state.waitingWorker;
  if (!worker || updating) return;
  updating = true;
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
  worker.postMessage({ type: 'SKIP_WAITING' });
}

function watchForUpdate(registration) {
  const setWaiting = (worker) => {
    // Without a controller this is the first install, not an update: nothing to ask.
    if (worker && navigator.serviceWorker.controller) {
      state.waitingWorker = worker;
      emit();
    }
  };
  setWaiting(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') setWaiting(worker);
    });
  });

  // Installed apps stay open for days: look for a new version when the app comes back to the
  // foreground (at most every 10 minutes).
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 10 * 60 * 1000) return;
    lastCheck = Date.now();
    registration.update().catch(() => { /* offline */ });
  });
}

/** Call once at startup. */
export function initPwa() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (event) => {
    state.installEvent = event;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    state.installEvent = null;
    emit();
  });

  // Production builds only, so the Vite dev server's hot reload is never served from a stale cache.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then(watchForUpdate)
      .catch(() => { /* not supported here (e.g. some in-app browsers) */ });
  });
}
