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

  it('credit sale: 504, PAGE RELOAD, Sell again -> same key, one sale', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Vali' } })).body.data;
    const debt = cart(p, 1, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    be.proxy.mode = 'gateway-timeout-after-save';
    await expect(salesApi.createSale(debt, { userId: user.id })).rejects.toBeTruthy();
    // Reload: fresh modules, same tab storage (sessionStorage / localStorage survive).
    vi.resetModules();
    await loadApp();
    be.proxy.mode = 'pass';
    const again = await salesApi.createSale(debt, { userId: user.id });
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(again.sale.id).toBe(be.salesOf(user.id)[0].id);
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

  it('double tap while the first request is running: ONE request, one sale, same answer', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 400;
    const seen = be.proxy.postSalesSeen;
    const [a, b] = await Promise.all([salesApi.createSale(cart(p), { userId: user.id }), salesApi.createSale(cart(p), { userId: user.id })]);
    expect(be.proxy.postSalesSeen - seen).toBe(1);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(a.sale.id).toBe(b.sale.id);
  });

  it('double tap on the product page quick sale: one sale', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'slow';
    be.proxy.delayMs = 400;
    await Promise.all([salesApi.create({ productId: p.id, quantity: 1 }), salesApi.create({ productId: p.id, quantity: 1 })]);
    expect(be.salesOf(user.id)).toHaveLength(1);
  });
});

describe('a genuinely new sale gets a new key', () => {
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
