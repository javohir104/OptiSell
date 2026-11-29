/**
 * Subdomains that can never be a shop address (<slug>.optisell.uz).
 * `app` and `admin` are our own sites; the rest are kept for infrastructure / future use.
 * The backend must reject these too when a shop picks its slug.
 */
export const RESERVED_SLUGS = Object.freeze([
  'www', 'app', 'admin', 'api', 'auth', 'login', 'register', 'account', 'billing', 'pay', 'payments',
  'static', 'assets', 'cdn', 'img', 'images', 'media', 'files', 'docs', 'help', 'support', 'status',
  'blog', 'news', 'mail', 'email', 'smtp', 'imap', 'pop', 'ftp', 'ns1', 'ns2', 'dns', 'vpn',
  'dev', 'test', 'staging', 'beta', 'demo', 'preview', 'shop', 'shops', 'store', 'optisell', 'bot', 'telegram',
]);

const RESERVED = new Set(RESERVED_SLUGS);

// 3-40 chars, lowercase letters / digits / inner hyphens (a valid single DNS label).
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export const isReservedSlug = (slug) => RESERVED.has(String(slug).toLowerCase());

/** Can this string be used as a shop subdomain? */
export const isValidShopSlug = (slug) => SLUG.test(String(slug)) && !isReservedSlug(slug);
