/**
 * Per-page SEO tags for this SPA: title, description, canonical, hreflang, Open Graph, robots.
 * index.html carries the defaults (what crawlers without JavaScript see); pages refine them.
 */
import { ROOT_DOMAIN } from './host';

export const SITE_ORIGIN = `https://${ROOT_DOMAIN || 'optisell.uz'}`;
export const OG_IMAGE = `${SITE_ORIGIN}/og-image.png`;

function upsert(selector, create) {
  let el = document.head.querySelector(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  return el;
}

const meta = (attr, key, content) => {
  const el = upsert(`meta[${attr}="${key}"]`, () => {
    const m = document.createElement('meta');
    m.setAttribute(attr, key);
    return m;
  });
  el.setAttribute('content', content);
};

const link = (rel, href, hreflang) => {
  const sel = hreflang ? `link[rel="${rel}"][hreflang="${hreflang}"]` : `link[rel="${rel}"]:not([hreflang])`;
  const el = upsert(sel, () => {
    const l = document.createElement('link');
    l.rel = rel;
    if (hreflang) l.hreflang = hreflang;
    return l;
  });
  el.href = href;
};

/**
 * @param {object} o
 * @param {string} o.title        full <title>
 * @param {string} o.description
 * @param {string} o.path         canonical path on the root domain, e.g. '/' or '/ru'
 * @param {string} [o.lang]       'uz' | 'ru' | 'en'
 * @param {{uz: string, ru: string}} [o.alternates]  hreflang paths
 */
export function setPageSeo({ title, description, path, lang, alternates }) {
  document.title = title;
  meta('name', 'description', description);
  meta('property', 'og:title', title);
  meta('property', 'og:description', description);
  meta('property', 'og:url', `${SITE_ORIGIN}${path}`);
  meta('property', 'og:locale', lang === 'ru' ? 'ru_RU' : lang === 'en' ? 'en_US' : 'uz_UZ');
  link('canonical', `${SITE_ORIGIN}${path}`);
  if (alternates) {
    link('alternate', `${SITE_ORIGIN}${alternates.uz}`, 'uz');
    link('alternate', `${SITE_ORIGIN}${alternates.ru}`, 'ru');
    link('alternate', `${SITE_ORIGIN}${alternates.uz}`, 'x-default');
  }
}

/** app., admin. and shop placeholder pages must not appear in search results. */
export function setNoIndex() {
  meta('name', 'robots', 'noindex, nofollow');
}
