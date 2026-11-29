/**
 * Shop slug: the shop's public address, <slug>.optisell.uz (and GET /api/public/shops/:slug).
 *
 * Rules (also enforced by a CHECK constraint in migration 002):
 *   - 3..30 characters: a-z, 0-9 and "-"; starts and ends with a letter or digit; no "--"
 *     (keeps it a valid DNS label and rules out punycode such as "xn--...");
 *   - stored lower-case, unique across all shops;
 *   - not a reserved name (our own subdomains and words that look official).
 */
import { db, update } from '../db/store.js';
import { AppError } from '../utils/AppError.js';
import { findUser, isStaff } from './user.shared.js';

export const SLUG_MIN = 3;
export const SLUG_MAX = 30;

/** Names that can never be a shop: our own subdomains, technical names, and official-looking words. */
export const RESERVED_SLUGS = new Set([
  // required
  'admin', 'app', 'www', 'api',
  // our services and infrastructure
  'optisell', 'opti-sell', 'dashboard', 'panel', 'cabinet', 'kabinet', 'console', 'manage', 'manager',
  'static', 'assets', 'cdn', 'img', 'images', 'media', 'files', 'upload', 'uploads', 'download', 'downloads',
  'mail', 'email', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ns', 'ns1', 'ns2', 'dns', 'ftp', 'sftp', 'ssh', 'vpn',
  'git', 'ci', 'dev', 'test', 'testing', 'stage', 'staging', 'prod', 'production', 'demo', 'sandbox', 'beta', 'alpha',
  'preview', 'local', 'localhost', 'internal', 'status', 'health', 'metrics', 'monitor', 'grafana', 'logs',
  'auth', 'login', 'logout', 'signin', 'signup', 'register', 'sso', 'oauth', 'account', 'accounts', 'profile',
  'billing', 'pay', 'payment', 'payments', 'checkout', 'invoice', 'invoices', 'click', 'payme', 'uzum', 'paynet',
  'shop', 'shops', 'store', 'stores', 'market', 'catalog', 'katalog', 'public', 'private',
  'help', 'support', 'docs', 'doc', 'blog', 'news', 'about', 'contact', 'legal', 'terms', 'privacy', 'oferta',
  'bot', 'telegram', 'webhook', 'webhooks', 'callback', 'ws', 'wss', 'socket', 'graphql', 'rpc', 'v1', 'v2',
  'root', 'system', 'sys', 'null', 'undefined', 'superuser', 'moderator', 'staff', 'owner', 'security', 'abuse',
  'official', 'rasmiy', 'gov', 'davlat',
]);

export const normaliseSlug = (value) => String(value ?? '').trim().toLowerCase();

/**
 * Why a slug cannot be used, or null when it is free:
 * 'too_short' | 'too_long' | 'invalid' | 'reserved' | 'taken'.
 * `ownerId`: the shop asking — its own current slug counts as free.
 */
export function slugProblem(rawSlug, ownerId = null) {
  const slug = normaliseSlug(rawSlug);
  if (slug.length < SLUG_MIN) return 'too_short';
  if (slug.length > SLUG_MAX) return 'too_long';
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) || slug.includes('--')) return 'invalid';
  if (RESERVED_SLUGS.has(slug)) return 'reserved';
  if (db.users.some((u) => u.shop_slug === slug && u.id !== ownerId)) return 'taken';
  return null;
}

const MESSAGES = {
  too_short: `Manzil kamida ${SLUG_MIN} ta belgidan iborat bo'lishi kerak`,
  too_long: `Manzil ${SLUG_MAX} ta belgidan oshmasin`,
  invalid: "Faqat lotin harflari (a-z), raqamlar va '-' (boshida, oxirida va ketma-ket emas)",
  reserved: 'Bu nom band qilingan (tizim nomi), boshqasini tanlang',
  taken: 'Bu manzil boshqa do\'konga tegishli',
};

/** Availability answer for the "check" button / live check while typing. */
export function checkSlug(rawSlug, ownerId) {
  const slug = normaliseSlug(rawSlug);
  const reason = slugProblem(slug, ownerId);
  return { slug, available: reason === null, reason, message: reason ? MESSAGES[reason] : null };
}

function ownerOr403(userId) {
  const user = findUser(userId);
  if (!user) throw AppError.notFound('User not found');
  if (isStaff(user)) throw new AppError(403, 'OWNER_ONLY', 'Only the shop owner can change the shop address');
  return user;
}

/** Set (or change) the shop's slug. The old slug becomes free at once. */
export function setSlug(userId, rawSlug) {
  const user = ownerOr403(userId);
  const slug = normaliseSlug(rawSlug);
  const reason = slugProblem(slug, user.id);
  if (reason === 'taken') throw AppError.conflict(MESSAGES.taken, undefined, 'SLUG_TAKEN');
  if (reason) throw new AppError(400, `SLUG_${reason.toUpperCase()}`, MESSAGES[reason], { reason });
  if (user.shop_slug !== slug) update('users', user, { shop_slug: slug });
  return { slug };
}

export function clearSlug(userId) {
  const user = ownerOr403(userId);
  if (user.shop_slug) update('users', user, { shop_slug: null });
  return { slug: null };
}

export const findShopBySlug = (rawSlug) => {
  const slug = normaliseSlug(rawSlug);
  return slug ? db.users.find((u) => u.shop_slug === slug) ?? null : null;
};
