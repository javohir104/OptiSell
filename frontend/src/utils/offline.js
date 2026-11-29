/**
 * Offline mode: sales made without a confirmed server answer wait on this device (IndexedDB, see
 * offlineDb.js) and are sent when the connection is back.
 *
 * Rules (do not weaken them):
 *   - A sale keeps ONE Idempotency-Key for its whole life: the key of its very first request. Every
 *     retry, edit or resend uses it, so the server returns the original sale instead of saving a
 *     second one when an earlier attempt did arrive.
 *   - A sale is never deleted because of 401, 429, 5xx or network errors. It stays 'pending'.
 *   - 'synced' is set only after a 2xx answer from the server.
 *   - A refused sale (409 stock, 400 ...) becomes 'failed' and waits for the user (review screen):
 *     nothing is changed or discarded automatically.
 *   - A sale is sent only by the account that made it (userId), never with someone else's token.
 *   - sold_at = the moment the sale was made; kept through migration and retries.
 *
 * Statuses: pending -> syncing -> synced | failed | pending (retry later); failed -> discarded
 * (only by the user, kept 30 days). The product list is cached so the till works offline.
 */
import { offlineStore } from './offlineDb';

const PRODUCTS_KEY = 'optisell_products_cache';
export const QUEUE_EVENT = 'optisell:offline-queue';

const STALE_SYNCING_MS = 60_000; // a 'syncing' record older than this was interrupted (tab closed)
const MAX_BACKOFF_MS = 5 * 60_000;
const ATTENTION_AFTER = 5; // attempts before a still-pending sale is highlighted
const SYNCED_KEEP_MS = 7 * 86_400_000;
const SYNCED_KEEP_MIN = 50;
const DISCARDED_KEEP_MS = 30 * 86_400_000;

export const STATUS = Object.freeze({
  PENDING: 'pending', SYNCING: 'syncing', SYNCED: 'synced', FAILED: 'failed', DISCARDED: 'discarded',
});

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
};

/** No answer from the server at all (offline, DNS, timeout) — not a refusal like 400/409. */
export const isNetworkError = (err) => Boolean(err) && !err.response && (Boolean(err.request) || err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED');

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * The answer may hide a saved sale (no answer, timeout, any 5xx, e.g. a gateway timeout after the
 * backend already saved it). Such a sale must be retried with the SAME key, never re-created.
 */
export const isAmbiguous = (err) => isNetworkError(err) || (err?.response?.status ?? 0) >= 500;

/* ------------------------------------------------------------------ events (this tab + others) */

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('optisell-offline') : null;
if (channel) channel.onmessage = () => window.dispatchEvent(new Event(QUEUE_EVENT));
const notify = () => {
  window.dispatchEvent(new Event(QUEUE_EVENT));
  try { channel?.postMessage('changed'); } catch { /* closed */ }
};

/* ------------------------------------------------------------------ server answer -> what to do */

/**
 * kind: 'retry'  keep pending, try again later (network, timeout, 429, 5xx, unknown)
 *       'auth'   keep pending, stop syncing until the same user signs in again (401)
 *       'failed' the server refused it: wait for the user (409, 400, 403, 404, 413 ...)
 */
export function classify(err) {
  const status = err?.response?.status;
  const e = err?.response?.data?.error;
  const error = {
    httpStatus: status ?? null,
    code: (e && typeof e === 'object' && e.code) || (status ? `HTTP_${status}` : err?.code || 'NETWORK'),
    message: (e && typeof e === 'object' && e.message) || err?.message || 'No answer from the server',
    details: (e && typeof e === 'object' && e.details) || null,
  };
  if (!status) return { kind: 'retry', error };
  if (status === 401) return { kind: 'auth', error };
  if (status === 408 || status === 429 || status >= 500) return { kind: 'retry', error };
  const clock = status === 400 && Array.isArray(error.details) && error.details.some((d) => d?.field === 'sold_at' || (Array.isArray(d?.path) && d.path.includes('sold_at')));
  return { kind: 'failed', error: { ...error, reason: status === 409 && error.code === 'INSUFFICIENT_STOCK' ? 'stock' : clock ? 'clock' : 'refused' } };
}

const backoff = (attempts) => Math.min(MAX_BACKOFF_MS, 5000 * 2 ** Math.max(0, attempts - 1)) * (0.8 + Math.random() * 0.4);

/* ------------------------------------------------------------------ queue */

/**
 * Save a sale for later. `key` MUST be the Idempotency-Key already used for the first attempt.
 * Throws when it cannot be stored, so the caller never tells the cashier it was saved.
 */
export async function queueSale({ userId, body, key, total, label, lines = null, soldAt }) {
  if (!userId) throw new Error('Cannot queue a sale without the signed-in user');
  if (!key) throw new Error('Cannot queue a sale without its Idempotency-Key');
  const store = await offlineStore();
  const existing = await store.get(key);
  if (existing) return existing; // the same sale is already queued: never twice
  const sold = soldAt || body.sold_at || new Date().toISOString();
  const rec = {
    key,
    userId,
    status: STATUS.PENDING,
    body: { ...body, sold_at: body.sold_at || sold },
    soldAt: body.sold_at || sold,
    createdAt: new Date().toISOString(),
    total: total ?? null,
    label: label || '',
    lines,
    attempts: 0,
    lastAttemptAt: null,
    nextAttemptAt: 0,
    lastError: null,
    serverSale: null,
    syncedAt: null,
    source: 'queue',
  };
  await store.put(rec);
  requestPersistentStorage();
  notify();
  return rec;
}

let persistAsked = false;
function requestPersistentStorage() {
  if (persistAsked) return;
  persistAsked = true;
  try { navigator.storage?.persist?.().catch(() => {}); } catch { /* not supported */ }
}

/** Every record of this user, newest first (all statuses unless `statuses` is given). */
export async function listSales(userId, statuses) {
  if (!userId) return [];
  const all = await (await offlineStore()).all();
  return all
    .filter((r) => r.userId === userId && (!statuses || statuses.includes(r.status)))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Counts for the status bar. `otherUsers` = unsent sales of other accounts on this device. */
export async function queueCounts(userId) {
  const all = await (await offlineStore()).all();
  const mine = all.filter((r) => r.userId === userId);
  const waiting = (r) => r.status === STATUS.PENDING || r.status === STATUS.SYNCING;
  return {
    pending: mine.filter(waiting).length,
    attention: mine.filter((r) => waiting(r) && r.attempts >= ATTENTION_AFTER).length,
    failed: mine.filter((r) => r.status === STATUS.FAILED).length,
    synced: mine.filter((r) => r.status === STATUS.SYNCED).length,
    otherUsers: all.filter((r) => r.userId !== userId && (waiting(r) || r.status === STATUS.FAILED)).length,
  };
}

/** Old pending count API (sync wrapper is gone): number of this user's unsent sales. */
export async function pendingSales(userId) {
  return listSales(userId, [STATUS.PENDING, STATUS.SYNCING]);
}

/* ------------------------------------------------------------------ sync */

let running = null;

/** One sync at a time: across tabs (Web Locks) and inside this tab. */
function exclusive(fn) {
  if (running) return running;
  const run = typeof navigator !== 'undefined' && navigator.locks?.request
    ? navigator.locks.request('optisell-offline-sync', { ifAvailable: true }, (lock) => (lock ? fn() : { sent: 0, failed: [], paused: null, busy: true }))
    : fn();
  running = Promise.resolve(run).finally(() => { running = null; });
  return running;
}

async function recoverInterrupted(store) {
  const now = Date.now();
  for (const r of await store.all()) {
    if (r.status === STATUS.SYNCING && now - Date.parse(r.lastAttemptAt || 0) > STALE_SYNCING_MS) {
      await store.put({ ...r, status: STATUS.PENDING });
    }
  }
}

async function prune(store) {
  const now = Date.now();
  const all = await store.all();
  const synced = all.filter((r) => r.status === STATUS.SYNCED).sort((a, b) => String(b.syncedAt).localeCompare(String(a.syncedAt)));
  for (const [i, r] of synced.entries()) {
    if (i >= SYNCED_KEEP_MIN && now - Date.parse(r.syncedAt) > SYNCED_KEEP_MS) await store.remove(r.key);
  }
  for (const r of all) {
    if (r.status === STATUS.DISCARDED && now - Date.parse(r.discardedAt) > DISCARDED_KEEP_MS) await store.remove(r.key);
  }
}

/**
 * Send this user's waiting sales, oldest first, with the token of the signed-in user.
 * `post(body, key)` must resolve with the saved sale (backend shape) and reject with the axios error.
 * A refused sale becomes 'failed' and the next one is tried; a temporary problem (network, 401, 429,
 * 5xx) stops the run and everything stays pending. `force` ignores the backoff ("Send now").
 * `sessionUserId()` = whose token the request will carry; checked before EVERY request, so a
 * logout / account switch mid-run never sends this user's sales with another account.
 *
 * Resolves { sent, failed: [records just refused], paused: 'auth' | 'retry' | null }.
 */
export function syncQueue(userId, post, { force = false, sessionUserId = null } = {}) {
  if (!userId) return Promise.resolve({ sent: 0, failed: [], paused: null });
  return exclusive(async () => {
    const store = await offlineStore();
    await recoverInterrupted(store);
    const result = { sent: 0, failed: [], paused: null };
    const now = Date.now();
    const due = (await store.all())
      .filter((r) => r.userId === userId && r.status === STATUS.PENDING && (force || !r.nextAttemptAt || r.nextAttemptAt <= now))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

    for (const rec of due) {
      if (sessionUserId && sessionUserId() !== rec.userId) {
        result.paused = 'auth'; // signed out or another account: keep it for its own user
        break;
      }
      const attempt ={ ...rec, status: STATUS.SYNCING, attempts: rec.attempts + 1, lastAttemptAt: new Date().toISOString() };
      await store.put(attempt);
      notify();
      let saved;
      try {
        saved = await post(rec.body, rec.key); // same key as the very first attempt
      } catch (err) {
        const { kind, error } = classify(err);
        if (kind === 'failed') {
          const failed = { ...attempt, status: STATUS.FAILED, lastError: error, nextAttemptAt: 0 };
          await store.put(failed);
          result.failed.push(failed);
          continue;
        }
        await store.put({ ...attempt, status: STATUS.PENDING, lastError: error, nextAttemptAt: kind === 'auth' ? 0 : Date.now() + backoff(attempt.attempts) });
        result.paused = kind === 'auth' ? 'auth' : 'retry';
        break;
      }
      if (!saved || typeof saved.id !== 'string' || !saved.id.trim()) {
        // A 2xx without a sale is not a confirmation: keep it pending.
        await store.put({ ...attempt, status: STATUS.PENDING, lastError: { code: 'NO_SALE_IN_ANSWER', message: 'Server answer had no sale' }, nextAttemptAt: Date.now() + backoff(attempt.attempts) });
        result.paused = 'retry';
        break;
      }
      await store.put({
        ...attempt,
        status: STATUS.SYNCED,
        lastError: null,
        serverSale: { id: saved.id, invoiceNo: saved.invoice_no || null, totalAmount: saved.total_amount ?? null },
        syncedAt: new Date().toISOString(),
      });
      result.sent += 1;
    }
    await prune(store);
    notify();
    return result;
  });
}

/* ------------------------------------------------------------------ user actions (review screen) */

async function own(userId, key, allowed) {
  const store = await offlineStore();
  const rec = await store.get(key);
  if (!rec || rec.userId !== userId) throw new Error('Sale not found');
  if (!allowed.includes(rec.status)) throw new Error(`Not possible for a ${rec.status} sale`);
  return { store, rec };
}

/** Try a failed sale again, unchanged (e.g. stock was added). Same key, same body. */
export async function retrySale(userId, key) {
  const { store, rec } = await own(userId, key, [STATUS.FAILED, STATUS.PENDING]);
  await store.put({ ...rec, status: STATUS.PENDING, nextAttemptAt: 0 });
  notify();
}

/**
 * After a 409 stock conflict: lower quantities and/or remove lines. Nothing else can change: no new
 * products, no higher quantities, no price changes. The key stays the same (the 409 means nothing
 * was saved under it). `quantities` = { [product_id]: newQuantity } (0 = remove the line).
 */
export async function reduceSale(userId, key, quantities) {
  const { store, rec } = await own(userId, key, [STATUS.FAILED]);
  if (rec.lastError?.reason !== 'stock') throw new Error('Only a sale refused for stock can be edited');
  const items = [];
  for (const it of rec.body.items) {
    const given = Object.prototype.hasOwnProperty.call(quantities, it.product_id);
    const raw = given ? quantities[it.product_id] : it.quantity;
    // An empty / missing value is an error, never a silent "remove this line".
    if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean') throw new Error('Invalid quantity');
    const q = Number(raw);
    if (!Number.isFinite(q) || q < 0) throw new Error('Invalid quantity');
    if (q > it.quantity) throw new Error('A quantity can only be lowered');
    if (q > 0) items.push({ ...it, quantity: q });
  }
  const unknown = Object.keys(quantities).filter((id) => !rec.body.items.some((it) => it.product_id === id));
  if (unknown.length) throw new Error('Products cannot be added');
  if (!items.length) throw new Error('At least one product must stay; discard the sale instead');
  const lines = rec.lines?.map((l) => ({ ...l, quantity: items.find((it) => it.product_id === l.productId)?.quantity ?? 0 })).filter((l) => l.quantity > 0) ?? null;
  await store.put({
    ...rec,
    status: STATUS.PENDING,
    nextAttemptAt: 0,
    body: { ...rec.body, items },
    lines,
    total: null, // the server computes the new total
    originalBody: rec.originalBody || rec.body,
    editedAt: new Date().toISOString(),
  });
  notify();
}

/** The device clock was ahead: send it with the server's time instead. Keeps the original time on record. */
export async function resendWithServerTime(userId, key) {
  const { store, rec } = await own(userId, key, [STATUS.FAILED]);
  if (rec.lastError?.reason !== 'clock') throw new Error('Only for a sale refused because of the device clock');
  const { sold_at: originalSoldAt, ...body } = rec.body;
  await store.put({ ...rec, status: STATUS.PENDING, nextAttemptAt: 0, body, originalSoldAt });
  notify();
}

/** The user gives up on a refused sale. Kept (hidden) for 30 days, never removed silently. */
export async function discardSale(userId, key) {
  const { store, rec } = await own(userId, key, [STATUS.FAILED]);
  await store.put({ ...rec, status: STATUS.DISCARDED, discardedAt: new Date().toISOString() });
  notify();
}

/* ------------------------------------------------------------------ product cache (unchanged) */

export function cacheProducts(userId, products) {
  write(PRODUCTS_KEY, { userId, at: Date.now(), products });
}

export function cachedProducts(userId) {
  const c = read(PRODUCTS_KEY, null);
  return c && c.userId === userId ? c.products : null;
}

/** Locally reduce the cached stock after an offline sale, so the next offline sale sees it. */
export function reduceCachedStock(userId, items) {
  const c = read(PRODUCTS_KEY, null);
  if (!c || c.userId !== userId) return;
  const by = new Map(items.map((it) => [it.product_id, it.quantity]));
  c.products = c.products.map((p) => (by.has(p.id) ? { ...p, stock: Math.max(0, p.stock - by.get(p.id)) } : p));
  write(PRODUCTS_KEY, c);
}
