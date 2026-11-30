/**
 * Which "site" this browser tab is, decided by the hostname:
 *
 *   optisell.uz, www.optisell.uz -> 'landing'  (landing page; every other path goes to app.)
 *   app.optisell.uz              -> 'app'      (the shop owner / seller app)
 *   admin.optisell.uz            -> 'admin'    (admin panel only)
 *   <slug>.optisell.uz           -> 'shop'     (a shop's public page)
 *   anything else                -> 'all'      (localhost, *.vercel.app, tunnels: every route, as before)
 *
 * The root domain comes from VITE_ROOT_DOMAIN. Empty = always 'all'.
 * Local testing: add ?site=landing | app | admin | shop:<slug> to the URL (dev server only).
 */
import { RESERVED_SLUGS } from '../config/reservedSlugs';

export const SITE = Object.freeze({ LANDING: 'landing', APP: 'app', ADMIN: 'admin', SHOP: 'shop', ALL: 'all' });

export const ROOT_DOMAIN = (import.meta.env.VITE_ROOT_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\/+$/g, '');

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const OVERRIDE_KEY = 'optisell_site_override';

/** Pure: hostname + root domain -> { kind, slug }. */
export function resolveSite(hostname, rootDomain = ROOT_DOMAIN) {
  const host = String(hostname || '').toLowerCase();
  if (!rootDomain || (host !== rootDomain && !host.endsWith(`.${rootDomain}`))) return { kind: SITE.ALL, slug: null };
  if (host === rootDomain) return { kind: SITE.LANDING, slug: null };

  const label = host.slice(0, -rootDomain.length - 1);
  if (label === 'app') return { kind: SITE.APP, slug: null };
  if (label === 'admin') return { kind: SITE.ADMIN, slug: null };
  // www, other reserved names and nested hosts (a.b.optisell.uz) show the landing page.
  if (!LABEL.test(label) || RESERVED_SLUGS.includes(label)) return { kind: SITE.LANDING, slug: null };
  return { kind: SITE.SHOP, slug: label };
}

/** Dev-only ?site= override, remembered for this tab so in-app navigation keeps it. */
function devOverride() {
  if (!import.meta.env.DEV) return null;
  let raw = null;
  try {
    raw = new URLSearchParams(window.location.search).get('site');
    if (raw) sessionStorage.setItem(OVERRIDE_KEY, raw);
    else raw = sessionStorage.getItem(OVERRIDE_KEY);
  } catch { /* storage blocked */ }
  if (!raw) return null;
  const [kind, slug = ''] = raw.toLowerCase().split(':');
  if (kind === SITE.SHOP) return slug ? { kind, slug } : null;
  return Object.values(SITE).includes(kind) ? { kind, slug: null } : null;
}

export const currentSite = () => devOverride() ?? resolveSite(window.location.hostname);

/** Link to a page of the public site (landing, /oferta...): absolute from app./admin., relative otherwise. */
export function publicUrl(path) {
  const kind = currentSite().kind;
  return kind === SITE.APP || kind === SITE.ADMIN || kind === SITE.SHOP ? siteUrl(SITE.LANDING, path) : path;
}

/** Absolute URL on another site of the same root domain, e.g. siteUrl('app', '/login'). */
export function siteUrl(kind, path = '/') {
  const sub = kind === SITE.LANDING ? '' : `${kind}.`;
  return `https://${sub}${ROOT_DOMAIN}${path.startsWith('/') ? path : `/${path}`}`;
}

/** True on admin.optisell.uz (or ?site=admin in dev): the superadmin panel host. */
export const isAdminHost = () => currentSite().kind === SITE.ADMIN;
