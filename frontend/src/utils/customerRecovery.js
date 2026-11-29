/**
 * New customer created from the cart whose create request got NO definite answer (no answer,
 * timeout, 5xx): the server may already have saved it. Before trying again the cart looks for it
 * in a fresh customer list instead of blindly creating a second one.
 *
 *   pending = { name, phone, startedAt (ISO, before the request), knownIds (customers that existed) }
 *
 * Matching:
 *   - with a phone: same phone digits (the backend keeps phones unique per shop)
 *   - without:      same trimmed name AND created at/after the attempt (small clock skew allowed)
 *                   AND not one of the customers that already existed before the attempt
 */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_KNOWN_IDS = 5000;

export const phoneDigits = (phone) => String(phone ?? '').replace(/\D/g, '');

/** The draft about to be sent, recorded BEFORE the create request. */
export function makePendingCustomer({ name, phone }, existingCustomers = [], now = Date.now()) {
  const ids = existingCustomers.map((c) => c.id).filter(Boolean);
  return {
    name: String(name ?? '').trim(),
    phone: String(phone ?? '').trim(),
    startedAt: new Date(now).toISOString(),
    // Unknown (null) when the list was too big / not loaded: then only the time window is used.
    knownIds: ids.length && ids.length <= MAX_KNOWN_IDS ? ids : null,
  };
}

/** A stored pending customer, or null if it is not usable (corrupted storage). */
export function sanitizePending(p) {
  if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name.trim()) return null;
  if (!Number.isFinite(Date.parse(p.startedAt))) return null;
  return {
    name: p.name.trim(),
    phone: typeof p.phone === 'string' ? p.phone.trim() : '',
    startedAt: p.startedAt,
    knownIds: Array.isArray(p.knownIds) ? p.knownIds.filter((x) => typeof x === 'string').slice(0, MAX_KNOWN_IDS) : null,
  };
}

/** Customers in `list` that may be the one the earlier, unanswered request created. */
export function findCustomerMatches(list, pending) {
  const digits = phoneDigits(pending.phone);
  if (digits) return list.filter((c) => phoneDigits(c.phone) === digits);
  const since = Date.parse(pending.startedAt) - CLOCK_SKEW_MS;
  const known = pending.knownIds ? new Set(pending.knownIds) : null;
  return list.filter((c) => String(c.name ?? '').trim() === pending.name
    && Date.parse(c.createdAt) >= since
    && !(known && known.has(c.id)));
}

/**
 * What to do before creating again:
 *   { action: 'reuse', customer }        exactly one match that did not exist before the attempt
 *   { action: 'choose', candidates }     several matches, or the match already existed before
 *   { action: 'create' }                 nothing found: the earlier request was not saved
 */
export function decideRecovery(list, pending) {
  const matches = findCustomerMatches(list, pending);
  if (!matches.length) return { action: 'create' };
  const known = pending.knownIds ? new Set(pending.knownIds) : null;
  if (matches.length === 1 && !(known && known.has(matches[0].id))) return { action: 'reuse', customer: matches[0] };
  return { action: 'choose', candidates: matches };
}
