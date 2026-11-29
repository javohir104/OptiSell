/**
 * Unfinished sale: a cart whose last "Sell" got NO definite answer (no answer, timeout, 5xx) and
 * could not be queued offline (sale on credit, or the device storage failed). The server may or may
 * not have saved it, so the sale keeps its Idempotency-Key until the cashier either retries (same
 * key: the server returns the saved sale instead of a duplicate) or explicitly starts a new sale.
 *
 * Stored in localStorage, one entry per user (`optisell_unfinished_sale:<userId>`), for 24 hours.
 * A corrupted, expired or other-user entry is ignored and removed, never sent.
 */
import { sanitizePending } from './customerRecovery';

const PREFIX = 'optisell_unfinished_sale:';
export const UNFINISHED_TTL_MS = 24 * 60 * 60 * 1000;
const KEY_RE = /^[A-Za-z0-9_\-:.]{8,100}$/; // same rule as the backend's Idempotency-Key

const storageKey = (userId) => `${PREFIX}${userId}`;

function valid(a, userId) {
  const age = Date.now() - Date.parse(a?.savedAt);
  return Boolean(a) && a.v === 1 && a.userId === userId && typeof a.key === 'string' && KEY_RE.test(a.key)
    && Array.isArray(a.cart) && a.cart.length > 0 && a.form && typeof a.form === 'object'
    && Number.isFinite(age) && age >= -5 * 60 * 1000 && age < UNFINISHED_TTL_MS;
}

/**
 * Remember the unfinished sale. Throws if it cannot be stored (storage full / blocked): the caller
 * must then tell the cashier it is NOT remembered on this device.
 */
export function saveAttempt(userId, { key, cart, form, pendingCustomer = null }) {
  if (!userId) throw new Error('No signed-in user');
  if (!KEY_RE.test(String(key))) throw new Error('Invalid Idempotency-Key');
  // pendingCustomer: a new customer whose create request got no definite answer (customerRecovery.js).
  const entry = { v: 1, userId, key, cart, form, pendingCustomer: sanitizePending(pendingCustomer), savedAt: new Date().toISOString() };
  localStorage.setItem(storageKey(userId), JSON.stringify(entry));
  // Read back: a silently failing storage (some private modes) must not count as saved.
  const back = localStorage.getItem(storageKey(userId));
  if (!back || JSON.parse(back).key !== key) throw new Error('Unfinished sale could not be stored');
  return entry;
}

/** This user's unfinished sale, or null (missing, expired, corrupted, other user, no storage). */
export function loadAttempt(userId) {
  if (!userId) return null;
  let raw;
  try { raw = localStorage.getItem(storageKey(userId)); } catch { return null; }
  if (!raw) return null;
  let a = null;
  try { a = JSON.parse(raw); } catch { /* corrupted */ }
  if (valid(a, userId)) return { ...a, pendingCustomer: sanitizePending(a.pendingCustomer) };
  clearAttempt(userId);
  return null;
}

/** Forget it: after a confirmed sale, after it was queued offline, or "Start a new sale". */
export function clearAttempt(userId) {
  if (!userId) return;
  try { localStorage.removeItem(storageKey(userId)); } catch { /* storage unavailable */ }
}
