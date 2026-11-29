/**
 * Web analytics for the public site (landing + legal pages): Google Analytics 4 and/or
 * Yandex Metrica. Each one is on only when its ID is set:
 *   VITE_GA_ID=G-XXXXXXX      VITE_YM_ID=12345678
 * The app itself (app., admin.) is never tracked here; it has its own page statistics.
 */
const GA_ID = (import.meta.env.VITE_GA_ID || '').trim();
const YM_ID = Number((import.meta.env.VITE_YM_ID || '').trim()) || 0;

let started = false;

function loadScript(src) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

export function initAnalytics() {
  if (started || (!GA_ID && !YM_ID)) return;
  started = true;

  if (GA_ID) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); }; // eslint-disable-line prefer-rest-params
    window.gtag('js', new Date());
    // GA4 records SPA page changes from history events by itself.
    window.gtag('config', GA_ID, { anonymize_ip: true });
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`);
  }

  if (YM_ID) {
    window.ym = window.ym || function ym() { (window.ym.a = window.ym.a || []).push(arguments); }; // eslint-disable-line prefer-rest-params
    window.ym.l = Date.now();
    window.ym(YM_ID, 'init', { clickmap: true, trackLinks: true, accurateTrackBounce: true, webvisor: false });
    loadScript('https://mc.yandex.ru/metrika/tag.js');
  }
}

/** Page view on SPA navigation (Yandex Metrica needs it; GA4 tracks history changes itself). */
export function trackPageView(url) {
  if (started && YM_ID) window.ym(YM_ID, 'hit', url);
}

/** Named event, e.g. trackEvent('cta_click', { place: 'hero' }). */
export function trackEvent(name, params = {}) {
  if (!started) return;
  if (GA_ID) window.gtag('event', name, params);
  if (YM_ID) window.ym(YM_ID, 'reachGoal', name, params);
}
