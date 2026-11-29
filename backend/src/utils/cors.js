// One DNS label: letters, digits and inner hyphens (a.b.optisell.uz is rejected on purpose).
const SUBDOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Is this browser Origin allowed to call the API?
 *   - exact match with one of `origins` (CORS_ORIGINS), or
 *   - https://<rootDomain> or https://<one-label>.<rootDomain> (CORS_ROOT_DOMAIN), default port only.
 */
export function isAllowedOrigin(origin, { origins = [], rootDomain = '' } = {}) {
  if (origins.includes(origin)) return true;
  if (!rootDomain) return false;

  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.origin !== origin) return false;

  const host = url.hostname;
  if (host === rootDomain) return true;
  if (!host.endsWith(`.${rootDomain}`)) return false;
  return SUBDOMAIN_LABEL.test(host.slice(0, -rootDomain.length - 1));
}
