import api, { tokenStorage, unwrap } from './axios';
import { clean, getAll, num, toSale, toSaleRows } from './backend';
import { isAmbiguous, newKey, queueSale, reduceCachedStock } from '../utils/offline';

const postSale = (body, key) => api.post('/sales', body, { headers: { 'Idempotency-Key': key } }).then(unwrap);

/** Account the current token belongs to (JWT `sub`, the user's own id), or null. Not a security check. */
export function sessionUserId() {
  const token = tokenStorage.get();
  if (!token) return null;
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).sub ?? null;
  } catch {
    return null;
  }
}

/*
 * Idempotency-Key lifecycle: the CALLER owns the key of a sale. The cart (NewSaleModal) keeps one
 * key for one real sale across every retry; a genuinely new sale gets a new key even if its
 * contents are identical. Nothing is matched by sale content any more.
 */
try { sessionStorage.removeItem('optisell_ambiguous_sale_keys'); } catch { /* old Phase 3 memo, unused */ }

/** The same key sent again while its request is still running joins that request (no 2nd POST). */
const inFlight = new Map();
function single(id, run) {
  if (inFlight.has(id)) return inFlight.get(id);
  const p = run().finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

/** POST with the given key; errors carry the key and whether the outcome is unknown. */
async function postOnce(body, key) {
  try {
    return await postSale(body, key);
  } catch (err) {
    err.idempotencyKey = key;
    err.ambiguous = isAmbiguous(err); // the server may have saved it
    throw err;
  }
}

/** Does the saved sale (backend shape) match what was sent? A replay of an earlier, different cart does not. */
function sameSale(body, saved) {
  const want = new Map(body.items.map((it) => [it.product_id, Number(it.quantity)]));
  const got = Array.isArray(saved?.items) ? saved.items : [];
  if (got.length !== want.size) return false;
  for (const it of got) if (want.get(it.product_id) !== Number(it.quantity)) return false;
  if ((saved.payment_method || 'cash') !== body.payment_method) return false;
  if (body.customer_id && saved.customer_id !== body.customer_id) return false;
  return true;
}

/** Cart form -> backend body. */
function saleBody({ items, paymentMethod, customerId, customerName, dueDate, discountType, discountValue, note }) {
  const body = {
    items: items.map((it) => {
      const line = { product_id: it.productId, quantity: Number(it.quantity) };
      if (it.unitPrice !== undefined && it.unitPrice !== '' && it.unitPrice !== null) line.unit_price = Number(it.unitPrice);
      return line;
    }),
    payment_method: paymentMethod || 'cash',
  };
  if (customerId) body.customer_id = customerId;
  else if (String(customerName ?? '').trim()) body.customer_name = String(customerName).trim();
  if (paymentMethod === 'debt' && dueDate) body.due_date = dueDate;
  if (discountType && Number(discountValue) > 0) {
    body.discount_type = discountType;
    body.discount_value = Number(discountValue);
  }
  if (String(note ?? '').trim()) body.note = String(note).trim();
  return body;
}

async function createCartSale(cart, body, userId, key) {
  const soldAt = new Date().toISOString(); // the moment "Sell" was pressed
  let saved;
  try {
    saved = await postOnce(body, key);
  } catch (err) {
    // Not queued: definite refusals, sales on credit (as before), no signed-in user. The caller
    // keeps the key for a retry when err.ambiguous.
    if (!err.ambiguous || body.payment_method === 'debt' || !userId) throw err;
    try {
      await queueSale({
        userId,
        key,
        body: { ...body, sold_at: soldAt },
        soldAt,
        total: cart.expectedTotal,
        label: cart.items.map((it) => it.name).join(', '),
        lines: cart.items.map((it) => ({ productId: it.productId, name: it.name, quantity: Number(it.quantity) })),
      });
    } catch (storageErr) {
      // Could not store it: never report "saved". The outcome on the server is still unknown.
      err.queueFailed = true;
      err.queueError = storageErr;
      throw err;
    }
    reduceCachedStock(userId, body.items);
    return { sale: null, offline: true };
  }
  // 2xx. With a reused key the server may return an EARLIER attempt that had a different cart.
  return { sale: toSale(saved), offline: false, replayedDifferent: !sameSale(body, saved) };
}

const real = {
  /** One row per sale line (used by the dashboard, forecast and product pages). */
  list: async ({ from, to, productId } = {}) => {
    const sales = await getAll('/sales', clean({ from, to, product_id: productId, status: 'completed' }));
    const rows = sales.flatMap(toSaleRows);
    // A multi-item sale matches the product filter as a whole; show only that product's line.
    return productId ? rows.filter((r) => String(r.productId) === String(productId)) : rows;
  },
  /** One object per sale (with lines), for the sales page. */
  listSales: async ({ from, to, status, customerId, paymentMethod } = {}) =>
    (await getAll('/sales', clean({ from, to, status, customer_id: customerId, payment_method: paymentMethod }))).map(toSale),
  get: (id) => api.get(`/sales/${String(id).split(':')[0]}`).then(unwrap).then((s) => toSaleRows(s)[0]),
  getSale: (id) => api.get(`/sales/${id}`).then(unwrap).then(toSale),
  /**
   * Quick one-product sale (product page). Every call is a NEW sale with a new key; it is never
   * retried automatically. On an unknown outcome the error has `ambiguous: true`.
   */
  create: async ({ productId, quantity, unitPrice, customer, paymentMethod }) => {
    const body = saleBody({ items: [{ productId, quantity, unitPrice }], paymentMethod, customerName: customer });
    return toSaleRows(await postOnce(body, newKey()))[0];
  },
  /**
   * Cart sale with the caller's `idempotencyKey` (one key = one real sale; a new key when missing).
   * Resolves { sale, offline: false, replayedDifferent } or, when the answer is ambiguous (no
   * internet, timeout, 5xx), queues the sale on this device under THAT key with sold_at = now and
   * resolves { sale: null, offline: true }. Rejects with err.ambiguous / err.queueFailed set when
   * the outcome is unknown and it could not be queued (sale on credit, storage failure).
   */
  createSale: (cart, { userId, idempotencyKey } = {}) => {
    const body = saleBody(cart);
    const key = idempotencyKey || newKey();
    return single(`cart|${key}`, () => createCartSale(cart, body, userId, key));
  },
  /** Send a queued offline sale with its own (original) key. Resolves with the saved sale. */
  postQueued: (body, key) => postSale(body, key),
  sessionUserId,
  /** Return some lines (`items` = [{ productId, quantity }]) or, without items, the whole sale. */
  returnSale: (id, { items, reason } = {}) =>
    api.post(`/sales/${id}/return`, clean({
      items: items?.length ? items.map((it) => ({ product_id: it.productId, quantity: Number(it.quantity) })) : undefined,
      reason: String(reason ?? '').trim() || undefined,
    })).then(unwrap).then(toSale),
  statistics: ({ from, to } = {}) => api.get('/sales/statistics', { params: clean({ from, to }) }).then(unwrap).then((d) => ({
    revenue: num(d.revenue),
    orders: d.sales_count,
    discounts: num(d.discounts?.amount) ?? 0,
    discountedSales: d.discounts?.sales_count ?? 0,
    returnsCount: d.returns?.count ?? 0,
    returnsAmount: num(d.returns?.amount) ?? 0,
  })),
};

export const salesApi = real;

// Kept for backwards compatibility; the expenses client lives in ./expenses.api.js
export { expensesApi } from './expenses.api';
