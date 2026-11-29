/**
 * Production-readiness audit cases: timeouts, reloads, double submits, genuinely new sales.
 * Real sales.api.js + offline.js against the real backend (in memory) behind a fault proxy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { startBackend } from '../../test/backend';
import { resetOfflineStoreForTests } from '../../utils/offlineDb';

let be; let axiosMod; let salesApi; let offline;

async function loadApp() {
  axiosMod = await import('../axios');
  ({ salesApi } = await import('../sales.api'));
  offline = await import('../../utils/offline');
  axiosMod.default.defaults.baseURL = be.url;
}

beforeAll(async () => {
  be = await startBackend();
  await loadApp();
});
afterAll(() => be.stop());
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  sessionStorage.clear();
  resetOfflineStoreForTests();
  (await import('../../utils/offlineDb')).resetOfflineStoreForTests(); // current module after a "reload"
  be.proxy.mode = 'pass';
  axiosMod.default.defaults.timeout = 15000;
});

async function shop(quantity = 10) {
  const { token, user } = await be.registerUser();
  axiosMod.tokenStorage.set(token);
  const p = await be.createProduct(token, { initial_quantity: quantity });
  return { token, user, p };
}
const cart = (p, quantity = 1, extra = {}) => ({ items: [{ productId: p.id, quantity, name: 'Non' }], paymentMethod: 'cash', expectedTotal: 25 * quantity, ...extra });
const sync = (user) => offline.syncQueue(user.id, salesApi.postQueued, { sessionUserId: salesApi.sessionUserId, force: true });

describe('Idempotency-Key reuse', () => {
  it('client timeout after the server saved: queued with the same key, one sale after sync', async () => {
    const { user, p } = await shop();
    axiosMod.default.defaults.timeout = 300;
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 1200;
    const r = await salesApi.createSale(cart(p, 2), { userId: user.id });
    expect(r.offline).toBe(true);
    expect(be.salesOf(user.id)).toHaveLength(1); // saved despite the timeout
    axiosMod.default.defaults.timeout = 15000;
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(be.stockOf(p.id)).toBe(8);
  });

  it('credit sale: 504, unfinished sale stored, PAGE RELOAD, restored key -> one sale', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Vali' } })).body.data;
    const debt = cart(p, 1, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    const key = offline.newKey();
    be.proxy.mode = 'gateway-timeout-after-save';
    const err = await salesApi.createSale(debt, { userId: user.id, idempotencyKey: key }).catch((e) => e);
    expect(err.ambiguous).toBe(true);
    (await import('../../utils/saleAttempt')).saveAttempt(user.id, { key, cart: debt.items, form: { paymentMethod: 'debt', customerId: customer.id } });
    // Reload: fresh modules; localStorage survives.
    vi.resetModules();
    await loadApp();
    const restored = (await import('../../utils/saleAttempt')).loadAttempt(user.id);
    expect(restored.key).toBe(key);
    be.proxy.mode = 'pass';
    const again = await salesApi.createSale(debt, { userId: user.id, idempotencyKey: restored.key });
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(again.sale.id).toBe(be.salesOf(user.id)[0].id);
  });

  it('credit sale: client TIMEOUT after the server saved, retry with the sale key -> one sale', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Sardor' } })).body.data;
    const debt = cart(p, 1, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    const key = offline.newKey();
    axiosMod.default.defaults.timeout = 300;
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 1000;
    const err = await salesApi.createSale(debt, { userId: user.id, idempotencyKey: key }).catch((e) => e);
    expect(err).toMatchObject({ code: 'ECONNABORTED', ambiguous: true, idempotencyKey: key });
    axiosMod.default.defaults.timeout = 15000;
    be.proxy.mode = 'pass';
    await new Promise((r) => setTimeout(r, 800)); // the slow first answer is dropped meanwhile
    await salesApi.createSale(debt, { userId: user.id, idempotencyKey: key });
    expect(be.salesOf(user.id)).toHaveLength(1);
  });

  it('409, cart lowered, retry with the SAME key -> one sale with the new contents', async () => {
    const { user, p } = await shop(1);
    const key = offline.newKey();
    const err = await salesApi.createSale(cart(p, 3), { userId: user.id, idempotencyKey: key }).catch((e) => e);
    expect(err.response.status).toBe(409);
    expect(err.ambiguous).toBe(false);
    const ok = await salesApi.createSale(cart(p, 1), { userId: user.id, idempotencyKey: key });
    expect(ok.replayedDifferent).toBe(false);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(be.salesOf(user.id)[0].items[0].quantity).toBe(1);
  });

  it('cart changed after an unknown outcome that WAS saved: server replays the old sale -> replayedDifferent', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Jasur' } })).body.data;
    const debt = (q) => cart(p, q, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    const key = offline.newKey();
    be.proxy.mode = 'gateway-timeout-after-save';
    expect((await salesApi.createSale(debt(1), { userId: user.id, idempotencyKey: key }).catch((e) => e)).ambiguous).toBe(true);
    be.proxy.mode = 'pass';
    const changed = await salesApi.createSale(debt(2), { userId: user.id, idempotencyKey: key }); // cashier edited the cart
    expect(changed.replayedDifferent).toBe(true);
    expect(be.salesOf(user.id)).toHaveLength(1); // the changed cart was NOT silently saved
    expect(be.salesOf(user.id)[0].items[0].quantity).toBe(1);
    const same = await salesApi.createSale(debt(1), { userId: user.id, idempotencyKey: key });
    expect(same.replayedDifferent).toBe(false);
  });

  it('offline queue uses exactly the sale key the cart gave', async () => {
    const { user, p } = await shop();
    const key = offline.newKey();
    be.proxy.mode = '503';
    expect((await salesApi.createSale(cart(p), { userId: user.id, idempotencyKey: key })).offline).toBe(true);
    const [rec] = await offline.listSales(user.id);
    expect(rec.key).toBe(key);
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id).map((s) => s.idempotency_key)).toEqual([key]);
  });

  it('offline sale survives a reload and is sent once with its key', async () => {
    const { user, p } = await shop();
    be.proxy.mode = '503';
    await salesApi.createSale(cart(p), { userId: user.id });
    const [rec] = await offline.listSales(user.id);
    vi.resetModules();
    resetOfflineStoreForTests();
    await loadApp();
    const { resetOfflineStoreForTests: reset2 } = await import('../../utils/offlineDb');
    reset2();
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id).map((s) => s.idempotency_key)).toEqual([rec.key]);
  });

  it('double tap with the same sale key while the first request runs: ONE request, one sale, same answer', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 400;
    const key = offline.newKey();
    const seen = be.proxy.postSalesSeen;
    const [a, b] = await Promise.all([
      salesApi.createSale(cart(p), { userId: user.id, idempotencyKey: key }),
      salesApi.createSale(cart(p), { userId: user.id, idempotencyKey: key }),
    ]);
    expect(be.proxy.postSalesSeen - seen).toBe(1);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(a.sale.id).toBe(b.sale.id);
  });

  it('quick sale API: every call is a new sale (the double-tap guard lives on the product page)', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 200;
    await Promise.all([salesApi.create({ productId: p.id, quantity: 1 }), salesApi.create({ productId: p.id, quantity: 1 })]);
    const sales = be.salesOf(user.id);
    expect(sales).toHaveLength(2);
    expect(new Set(sales.map((s) => s.idempotency_key)).size).toBe(2);
  });
});

describe('a genuinely new sale gets a new key', () => {
  it('identical cart, new sale session (new key), even right after an UNKNOWN outcome -> a separate sale', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Aziz' } })).body.data;
    const debt = cart(p, 1, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    be.proxy.mode = 'gateway-timeout-after-save';
    await salesApi.createSale(debt, { userId: user.id, idempotencyKey: offline.newKey() }).catch(() => {});
    be.proxy.mode = 'pass';
    // Cashier chose "Start a new sale" (new key) and sold the same thing again on purpose.
    await salesApi.createSale(debt, { userId: user.id, idempotencyKey: offline.newKey() });
    expect(be.salesOf(user.id)).toHaveLength(2); // nothing matched by content any more
  });

  it('no key given: every call is a new sale (no hidden memo by content)', async () => {
    const { user, p } = await shop();
    be.proxy.mode = '500';
    await salesApi.createSale(cart(p, 1, { paymentMethod: 'debt' }), { userId: user.id }).catch(() => {});
    be.proxy.mode = 'pass';
    await salesApi.createSale(cart(p), { userId: user.id });
    await salesApi.createSale(cart(p), { userId: user.id });
    expect(new Set(be.salesOf(user.id).map((s) => s.idempotency_key)).size).toBe(2);
  });

  it('after a successful sale', async () => {
    const { user, p } = await shop();
    await salesApi.createSale(cart(p), { userId: user.id });
    await salesApi.createSale(cart(p), { userId: user.id });
    const keys = be.salesOf(user.id).map((s) => s.idempotency_key);
    expect(new Set(keys).size).toBe(2);
  });

  it('after a sale that was queued offline (identical cart sold again online)', async () => {
    const { user, p } = await shop();
    be.proxy.mode = '503';
    await salesApi.createSale(cart(p), { userId: user.id });
    be.proxy.mode = 'pass';
    await salesApi.createSale(cart(p), { userId: user.id }); // the next customer, same item
    await sync(user);
    expect(be.salesOf(user.id)).toHaveLength(2);
    expect(be.stockOf(p.id)).toBe(8);
  });

  it('after a definite refusal (409): the next identical sale is new', async () => {
    const { user, p } = await shop(1);
    await expect(salesApi.createSale(cart(p, 2), { userId: user.id })).rejects.toMatchObject({ response: { status: 409 } });
    await salesApi.createSale(cart(p, 1), { userId: user.id });
    expect(be.salesOf(user.id)).toHaveLength(1);
  });

  it('two different carts in flight at once are two sales', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 300;
    await Promise.all([salesApi.createSale(cart(p, 1), { userId: user.id }), salesApi.createSale(cart(p, 2), { userId: user.id })]);
    expect(be.salesOf(user.id)).toHaveLength(2);
  });
});
