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
 * Idempotency-Key of a sale whose answer was ambiguous (no answer, timeout, 5xx) but that could not
 * be queued (sale on credit, or the device storage failed): pressing "Sell" again for the same sale
 * reuses the key, so if the first request was saved the server returns it instead of a duplicate.
 * Forgotten on a definite answer (2xx or 4xx), after it is queued, or after 15 minutes.
 */
const AMBIGUOUS_KEY = 'optisell_ambiguous_sale_keys';
const AMBIGUOUS_TTL_MS = 15 * 60_000;
const memoryKeys = {};
function readKeys() {
  try { return JSON.parse(sessionStorage.getItem(AMBIGUOUS_KEY)) || {}; } catch { return { ...memoryKeys }; }
}
function writeKeys(map) {
  Object.keys(memoryKeys).forEach((k) => delete memoryKeys[k]);
  Object.assign(memoryKeys, map);
  try { sessionStorage.setItem(AMBIGUOUS_KEY, JSON.stringify(map)); } catch { /* memory copy is used */ }
}
const fingerprint = (userId, body) => `${userId ?? ''}|${JSON.stringify(body)}`;
/** The key for this sale: the remembered one after an ambiguous answer, else a new one. */
function keyForSale(fp) {
  const map = readKeys();
  const hit = map[fp];
  if (hit && Date.now() - hit.at < AMBIGUOUS_TTL_MS) return hit.key;
  return newKey();
}
function rememberKey(fp, key) {
  const map = readKeys();
  for (const [k, v] of Object.entries(map)) if (Date.now() - v.at >= AMBIGUOUS_TTL_MS) delete map[k];
  map[fp] = { key, at: Date.now() };
  writeKeys(map);
}
function forgetKey(fp) {
  const map = readKeys();
  if (map[fp]) { delete map[fp]; writeKeys(map); }
}

/*
 * The same sale submitted again while the first request is still running (double tap, Enter
 * repeat) joins that request instead of starting a second one with a new key.
 */
const inFlight = new Map();
function single(id, run) {
  if (inFlight.has(id)) return inFlight.get(id);
  const p = run().finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

/** POST a sale with a key fixed before the first request; ambiguous answers keep the key. */
async function postOnce(body, userId) {
  const fp = fingerprint(userId ?? sessionUserId(), body);
  const key = keyForSale(fp);
  try {
    const sale = await postSale(body, key);
    forgetKey(fp);
    return sale;
  } catch (err) {
    if (isAmbiguous(err)) rememberKey(fp, key);
    else forgetKey(fp);
    err.idempotencyKey = key;
    err.saleFingerprint = fp;
    throw err;
  }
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

async function createCartSale(cart, body, userId) {
  const soldAt = new Date().toISOString(); // the moment "Sell" was pressed
  try {
    return { sale: toSale(await postOnce(body, userId)), offline: false };
  } catch (err) {
    // Sales on credit are not queued (as before); their key is remembered for the next press.
    if (!isAmbiguous(err) || body.payment_method === 'debt' || !userId) throw err;
    // Throws if the device cannot store it: the cashier then sees an error, never "saved".
    await queueSale({
      userId,
      key: err.idempotencyKey,
      body: { ...body, sold_at: soldAt },
      soldAt,
      total: cart.expectedTotal,
      label: cart.items.map((it) => it.name).join(', '),
      lines: cart.items.map((it) => ({ productId: it.productId, name: it.name, quantity: Number(it.quantity) })),
    });
    forgetKey(err.saleFingerprint);
    reduceCachedStock(userId, body.items);
    return { sale: null, offline: true };
  }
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
  /** Quick one-product sale (product page). */
  create: ({ productId, quantity, unitPrice, customer, paymentMethod }) => {
    const body = saleBody({ items: [{ productId, quantity, unitPrice }], paymentMethod, customerName: customer });
    return single(`quick|${fingerprint(sessionUserId(), body)}`, async () => toSaleRows(await postOnce(body))[0]);
  },
  /**
   * Cart sale. When the answer is ambiguous (no internet, timeout, 5xx) the sale is queued on this
   * device under the SAME Idempotency-Key and with sold_at = now, sent later, and
   * `{ sale: null, offline: true }` is returned instead of the saved sale.
   */
  createSale: (cart, { userId } = {}) => {
    const body = saleBody(cart);
    return single(`cart|${fingerprint(userId ?? sessionUserId(), body)}`, () => createCartSale(cart, body, userId));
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
