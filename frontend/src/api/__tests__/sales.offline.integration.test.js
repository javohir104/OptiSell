/**
 * Offline sales end to end: the real sales.api.js + offline.js + IndexedDB (fake) against the REAL
 * backend (in memory) behind a proxy that loses answers / returns gateway errors.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { startBackend } from '../../test/backend';
import { resetOfflineStoreForTests } from '../../utils/offlineDb';

let be; let api; let tokenStorage; let salesApi; let offline;

beforeAll(async () => {
  be = await startBackend();
  ({ default: api, tokenStorage } = await import('../axios'));
  ({ salesApi } = await import('../sales.api'));
  offline = await import('../../utils/offline');
  api.defaults.baseURL = be.url;
});
afterAll(() => be.stop());
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  sessionStorage.clear();
  resetOfflineStoreForTests();
  be.proxy.mode = 'pass';
});

async function shop(quantity = 10) {
  const { token, user } = await be.registerUser();
  tokenStorage.set(token);
  const p = await be.createProduct(token, { initial_quantity: quantity });
  return { token, user, p };
}
const cart = (p, quantity = 2, extra = {}) => ({ items: [{ productId: p.id, quantity, name: 'Non' }], paymentMethod: 'cash', expectedTotal: 25 * quantity, ...extra });
const sync = (user, opts = {}) => offline.syncQueue(user.id, salesApi.postQueued, { sessionUserId: salesApi.sessionUserId, force: true, ...opts });

describe('the key of the FIRST request is reused for every retry', () => {
  it('answer lost after the server saved the sale: queued with the same key, sync replays, one sale, original sold_at', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'lose-response';
    const before = Date.now();
    const r = await salesApi.createSale(cart(p), { userId: user.id });
    expect(r).toEqual({ sale: null, offline: true }); // shape NewSaleModal / SalesPage expect
    const [server] = be.salesOf(user.id);
    const [rec] = await offline.listSales(user.id);
    expect(rec.key).toBe(server.idempotency_key);
    expect(Date.parse(rec.body.sold_at)).toBeGreaterThanOrEqual(before - 1000);

    be.proxy.mode = 'pass';
    expect((await sync(user)).sent).toBe(1);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(be.stockOf(p.id)).toBe(8);
    const synced = (await offline.listSales(user.id))[0];
    expect(synced.status).toBe('synced');
    expect(synced.serverSale.id).toBe(server.id);
  });

  it('504 after the server saved the sale (was a duplicate before Phase 3): queued, replayed, ONE sale', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'gateway-timeout-after-save';
    expect((await salesApi.createSale(cart(p, 1), { userId: user.id })).offline).toBe(true);
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(be.stockOf(p.id)).toBe(9);
  });

  for (const status of ['500', '502', '503', '504']) {
    it(`${status} without reaching the server: queued with sold_at, saved once later with that sold_at`, async () => {
      const { user, p } = await shop();
      be.proxy.mode = status;
      expect((await salesApi.createSale(cart(p), { userId: user.id })).offline).toBe(true);
      expect(be.salesOf(user.id)).toHaveLength(0);
      const [rec] = await offline.listSales(user.id);
      be.proxy.mode = 'pass';
      await sync(user);
      await sync(user); // a second run sends nothing
      const sales = be.salesOf(user.id);
      expect(sales).toHaveLength(1);
      expect(sales[0].idempotency_key).toBe(rec.key);
      expect(sales[0].sold_at).toBe(rec.soldAt); // the time of the sale, not of the sync
    });
  }

  it('server unreachable: stays pending through failed syncs, then saved exactly once', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'down';
    await salesApi.createSale(cart(p), { userId: user.id });
    for (let i = 0; i < 3; i++) expect((await sync(user)).paused).toBe('retry');
    const [rec] = await offline.listSales(user.id);
    expect(rec).toMatchObject({ status: 'pending', attempts: 3 });
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(be.salesOf(user.id)[0].idempotency_key).toBe(rec.key);
  });

  it('sale on credit (not queued): 504 after save, retry with the SAME sale key -> one sale', async () => {
    const { token, user, p } = await shop();
    const customer = (await be.call('POST', '/customers', { token, body: { name: 'Ali' } })).body.data;
    const debtCart = cart(p, 1, { paymentMethod: 'debt', customerId: customer.id, dueDate: '2026-12-31' });
    const key = offline.newKey(); // the cart's key (NewSaleModal owns it)
    be.proxy.mode = 'gateway-timeout-after-save';
    const err = await salesApi.createSale(debtCart, { userId: user.id, idempotencyKey: key }).catch((e) => e);
    expect(err.ambiguous).toBe(true);
    expect(err.idempotencyKey).toBe(key);
    expect(await offline.listSales(user.id)).toHaveLength(0); // credit sales are not queued
    be.proxy.mode = 'pass';
    const again = await salesApi.createSale(debtCart, { userId: user.id, idempotencyKey: key });
    expect(again).toMatchObject({ offline: false, replayedDifferent: false });
    expect(be.salesOf(user.id)).toHaveLength(1);
    expect(again.sale.id).toBe(be.salesOf(user.id)[0].id);
  });

  it('quick one-product sale (product page): unknown outcome is reported, never resubmitted; a new tap is a new sale', async () => {
    const { user, p } = await shop();
    be.proxy.mode = 'lose-response';
    const seen = be.proxy.postSalesSeen;
    const err = await salesApi.create({ productId: p.id, quantity: 1 }).catch((e) => e);
    expect(err.ambiguous).toBe(true);
    expect(be.proxy.postSalesSeen - seen).toBe(1); // no automatic second request
    expect(be.salesOf(user.id)).toHaveLength(1); // it was in fact saved
    be.proxy.mode = 'pass';
    await salesApi.create({ productId: p.id, quantity: 1 }); // cashier deliberately sells another one
    const sales = be.salesOf(user.id);
    expect(sales).toHaveLength(2);
    expect(new Set(sales.map((s) => s.idempotency_key)).size).toBe(2);
  });

  it('a definite answer forgets the key: the next identical sale is a NEW sale', async () => {
    const { user, p } = await shop();
    await salesApi.createSale(cart(p, 1), { userId: user.id });
    await salesApi.createSale(cart(p, 1), { userId: user.id });
    expect(be.salesOf(user.id)).toHaveLength(2);
  });
});

describe('refusals and accounts', () => {
  it('409 after stock changed: failed, untouched; lowering the quantity sends it once with the same key', async () => {
    const { token, user, p } = await shop(5);
    be.proxy.mode = '503';
    await salesApi.createSale(cart(p, 4), { userId: user.id });
    be.proxy.mode = 'pass';
    // Meanwhile another till sold 3.
    await be.call('POST', '/sales', { token, body: { items: [{ product_id: p.id, quantity: 3 }] } });
    const res = await sync(user);
    expect(res.failed).toHaveLength(1);
    const [rec] = await offline.listSales(user.id, ['failed']);
    expect(rec.lastError).toMatchObject({ httpStatus: 409, reason: 'stock' });
    expect(rec.lastError.details[0]).toMatchObject({ available: 2, requested: 4 });
    expect(rec.body.items[0].quantity).toBe(4);

    await offline.reduceSale(user.id, rec.key, { [p.id]: 2 });
    await sync(user);
    const sales = be.salesOf(user.id);
    expect(sales).toHaveLength(2);
    expect(sales.find((s) => s.idempotency_key === rec.key).items[0].quantity).toBe(2);
    expect(be.stockOf(p.id)).toBe(0);
  });

  it('401 pauses: the sale stays with its user and is sent after signing in again', async () => {
    const { token, user, p } = await shop();
    be.proxy.mode = '503';
    await salesApi.createSale(cart(p), { userId: user.id });
    be.proxy.mode = '401';
    expect((await sync(user)).paused).toBe('auth');
    tokenStorage.set(token); // the axios interceptor cleared it on 401; user signs in again
    be.proxy.mode = 'pass';
    await sync(user);
    expect(be.salesOf(user.id)).toHaveLength(1);
  });

  it('another account signed in on the same device never sends the first user\'s sales', async () => {
    const a = await shop();
    be.proxy.mode = '503';
    await salesApi.createSale(cart(a.p), { userId: a.user.id });
    be.proxy.mode = 'pass';
    const b = await shop(); // B signs in on the same device
    await sync(b.user);
    await sync(a.user); // even asked for A's sales, B's token must not be used
    expect(be.salesOf(a.user.id)).toHaveLength(0);
    expect(be.salesOf(b.user.id)).toHaveLength(0);
    expect((await offline.listSales(a.user.id))[0].status).toBe('pending');
    tokenStorage.set(a.token);
    await sync(a.user);
    expect(be.salesOf(a.user.id)).toHaveLength(1);
  });

  it('migration: a sale left in the old localStorage queue is sent with its old key and old time', async () => {
    const { user, p } = await shop();
    localStorage.setItem('optisell_offline_sales', JSON.stringify([{
      userId: user.id, key: 'legacy-key-0001', total: 50, label: 'Non', createdAt: '2026-11-20T08:15:00.000Z',
      body: { items: [{ product_id: p.id, quantity: 2 }], payment_method: 'cash' },
    }]));
    resetOfflineStoreForTests();
    await sync(user);
    const [s] = be.salesOf(user.id);
    expect(s.idempotency_key).toBe('legacy-key-0001');
    expect(s.sold_at).toBe('2026-11-20T08:15:00.000Z');
    expect(localStorage.getItem('optisell_offline_sales')).toBeNull();
  });
});
