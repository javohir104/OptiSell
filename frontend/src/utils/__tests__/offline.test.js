import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { offlineStore, resetOfflineStoreForTests } from '../offlineDb';
import {
  STATUS, classify, discardSale, isAmbiguous, listSales, queueCounts, queueSale, reduceSale,
  resendWithServerTime, retrySale, syncQueue,
} from '../offline';

const SOLD_AT = '2026-11-28T09:30:00.000Z';
const body = (items = [{ product_id: 'p1', quantity: 3 }, { product_id: 'p2', quantity: 1 }]) => ({ items, payment_method: 'cash' });
const sale = (id = 'srv-1') => ({ id, invoice_no: `INV-${id}`, total_amount: '75.00' });

const httpErr = (status, error = { code: `HTTP_${status}`, message: 'x' }) => ({ response: { status, data: { success: false, error } } });
const networkErr = () => ({ request: {}, code: 'ERR_NETWORK', message: 'Network Error' });
const timeoutErr = () => ({ request: {}, code: 'ECONNABORTED', message: 'timeout of 15000ms exceeded' });

async function queued(key = 'key-00000001', extra = {}) {
  return queueSale({ userId: 'u1', key, body: { ...body(), sold_at: SOLD_AT }, soldAt: SOLD_AT, total: 75, label: 'Non', ...extra });
}
const record = async (key) => (await offlineStore()).get(key);

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  resetOfflineStoreForTests();
});

describe('queueing', () => {
  it('needs the original key and the user; keeps sold_at', async () => {
    await expect(queueSale({ userId: 'u1', body: body() })).rejects.toThrow(/Idempotency-Key/);
    await expect(queueSale({ key: 'key-00000001', body: body() })).rejects.toThrow(/user/);
    const rec = await queued();
    expect(rec).toMatchObject({ key: 'key-00000001', userId: 'u1', status: STATUS.PENDING, soldAt: SOLD_AT });
    expect(rec.body.sold_at).toBe(SOLD_AT);
  });

  it('the same key is never queued twice', async () => {
    await queued();
    await queued();
    expect(await listSales('u1')).toHaveLength(1);
  });
});

describe('never deleted, never a new key on temporary problems', () => {
  const temporary = {
    'network error': networkErr,
    timeout: timeoutErr,
    401: () => httpErr(401, { code: 'UNAUTHORIZED', message: 'Invalid access token' }),
    429: () => httpErr(429, { code: 'RATE_LIMITED', message: 'Too many' }),
    500: () => httpErr(500),
    502: () => httpErr(502),
    503: () => httpErr(503),
    504: () => httpErr(504),
  };
  for (const [name, make] of Object.entries(temporary)) {
    it(`${name}: stays pending with the same key, body and sold_at`, async () => {
      await queued();
      const post = vi.fn().mockRejectedValue(make());
      const res = await syncQueue('u1', post);
      expect(res.sent).toBe(0);
      expect(res.failed).toHaveLength(0);
      expect(res.paused).toBe(name === '401' ? 'auth' : 'retry');
      const rec = await record('key-00000001');
      expect(rec.status).toBe(STATUS.PENDING);
      expect(rec.attempts).toBe(1);
      expect(rec.body.sold_at).toBe(SOLD_AT);
      expect(post).toHaveBeenCalledWith(rec.body, 'key-00000001');
      expect(rec.serverSale).toBeNull();
    });
  }

  it('every retry of one sale uses exactly the same key (network -> 503 -> 2xx)', async () => {
    await queued();
    const post = vi.fn()
      .mockRejectedValueOnce(networkErr())
      .mockRejectedValueOnce(httpErr(503))
      .mockResolvedValueOnce(sale());
    await syncQueue('u1', post, { force: true });
    await syncQueue('u1', post, { force: true });
    await syncQueue('u1', post, { force: true });
    expect(post).toHaveBeenCalledTimes(3);
    expect(new Set(post.mock.calls.map((c) => c[1]))).toEqual(new Set(['key-00000001']));
    expect(new Set(post.mock.calls.map((c) => c[0].sold_at))).toEqual(new Set([SOLD_AT]));
    expect((await record('key-00000001')).status).toBe(STATUS.SYNCED);
  });

  it('backoff: a failed attempt is not retried immediately unless forced', async () => {
    await queued();
    const post = vi.fn().mockRejectedValue(networkErr());
    await syncQueue('u1', post);
    await syncQueue('u1', post);
    expect(post).toHaveBeenCalledTimes(1);
    await syncQueue('u1', post, { force: true });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('a temporary problem stops the run: later sales wait too', async () => {
    await queued('key-00000001');
    await queued('key-00000002');
    const post = vi.fn().mockRejectedValue(httpErr(502));
    await syncQueue('u1', post);
    expect(post).toHaveBeenCalledTimes(1);
    expect((await listSales('u1', [STATUS.PENDING]))).toHaveLength(2);
  });
});

describe('synced only after a successful server answer', () => {
  it('2xx with the sale -> synced with the server id', async () => {
    await queued();
    const res = await syncQueue('u1', vi.fn().mockResolvedValue(sale('abc')));
    expect(res.sent).toBe(1);
    const rec = await record('key-00000001');
    expect(rec.status).toBe(STATUS.SYNCED);
    expect(rec.serverSale).toMatchObject({ id: 'abc', invoiceNo: 'INV-abc' });
    expect(rec.syncedAt).toBeTruthy();
  });

  it('a 2xx without a valid sale id is not a confirmation', async () => {
    for (const answer of [undefined, null, {}, { id: '' }, { id: '   ' }, { id: 123 }, { success: true, data: null }]) {
      globalThis.indexedDB = new IDBFactory();
      resetOfflineStoreForTests();
      await queued();
      await syncQueue('u1', vi.fn().mockResolvedValue(answer), { force: true });
      const rec = await record('key-00000001');
      expect(rec.status, JSON.stringify(answer)).toBe(STATUS.PENDING);
      expect(rec.serverSale).toBeNull();
    }
  });

  it('every synced record carries the server sale id', async () => {
    await queued('key-00000001');
    await queued('key-00000002');
    await syncQueue('u1', vi.fn().mockResolvedValueOnce(sale('a1')).mockResolvedValueOnce(sale('a2')));
    for (const r of await listSales('u1', [STATUS.SYNCED])) {
      expect(typeof r.serverSale.id).toBe('string');
      expect(r.serverSale.id.length).toBeGreaterThan(0);
    }
  });

  it('a sale is never marked synced while the request is still running', async () => {
    await queued();
    let finish;
    const post = vi.fn(() => new Promise((r) => { finish = r; }));
    const run = syncQueue('u1', post);
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    expect((await record('key-00000001')).status).toBe(STATUS.SYNCING);
    finish(sale());
    await run;
    expect((await record('key-00000001')).status).toBe(STATUS.SYNCED);
  });
});

describe('409 stock conflict', () => {
  const conflict = () => httpErr(409, {
    code: 'INSUFFICIENT_STOCK',
    message: 'Not enough stock for some products',
    details: [{ product_id: 'p1', name: 'Non', available: 1, requested: 3 }],
  });

  it('becomes failed with the details; nothing changed or discarded; next sale still tried', async () => {
    await queued('key-00000001');
    await queued('key-00000002');
    const post = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValueOnce(sale('s2'));
    const res = await syncQueue('u1', post);
    expect(res.failed).toHaveLength(1);
    expect(res.sent).toBe(1);
    const rec = await record('key-00000001');
    expect(rec.status).toBe(STATUS.FAILED);
    expect(rec.lastError).toMatchObject({ httpStatus: 409, code: 'INSUFFICIENT_STOCK', reason: 'stock' });
    expect(rec.lastError.details[0].available).toBe(1);
    expect(rec.body).toEqual({ ...body(), sold_at: SOLD_AT }); // untouched
    // Failed sales are not retried automatically.
    await syncQueue('u1', post, { force: true });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('the user may only lower quantities or remove lines; same key; then it is sent', async () => {
    await queued();
    await syncQueue('u1', vi.fn().mockRejectedValue(conflict()));
    await expect(reduceSale('u1', 'key-00000001', { p1: 4 })).rejects.toThrow(/lowered/);
    await expect(reduceSale('u1', 'key-00000001', { p9: 1 })).rejects.toThrow(/added/);
    await expect(reduceSale('u1', 'key-00000001', { p1: 0, p2: 0 })).rejects.toThrow(/discard/);
    await expect(reduceSale('u1', 'key-00000001', { p1: -1 })).rejects.toThrow(/Invalid/);
    for (const bad of ['', null, undefined, true, 'abc', NaN, Infinity]) {
      await expect(reduceSale('u1', 'key-00000001', { p1: bad }), String(bad)).rejects.toThrow(/Invalid|lowered/);
    }
    await expect(reduceSale('u1', 'key-00000001', { p1: 3.5 })).rejects.toThrow(/lowered/);
    expect((await record('key-00000001')).body.items).toEqual(body().items); // all refused: untouched

    await reduceSale('u1', 'key-00000001', { p1: 1, p2: 0 });
    const rec = await record('key-00000001');
    expect(rec.status).toBe(STATUS.PENDING);
    expect(rec.body.items).toEqual([{ product_id: 'p1', quantity: 1 }]);
    expect(rec.body.sold_at).toBe(SOLD_AT);
    expect(rec.originalBody.items).toHaveLength(2);

    const post = vi.fn().mockResolvedValue(sale());
    await syncQueue('u1', post);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ items: [{ product_id: 'p1', quantity: 1 }] }), 'key-00000001');
  });

  it('editing is not allowed for other refusals', async () => {
    await queued();
    await syncQueue('u1', vi.fn().mockRejectedValue(httpErr(400, { code: 'INVALID_PRODUCTS', message: 'x' })));
    await expect(reduceSale('u1', 'key-00000001', { p1: 1 })).rejects.toThrow(/stock/);
  });
});

describe('other refusals and user actions', () => {
  it('device clock ahead (400 on sold_at): resend with server time keeps the key and the original time on record', async () => {
    await queued();
    const clock = httpErr(400, { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ location: 'body', field: 'sold_at', message: 'Must not be in the future' }] });
    await syncQueue('u1', vi.fn().mockRejectedValue(clock));
    expect((await record('key-00000001')).lastError.reason).toBe('clock');
    await resendWithServerTime('u1', 'key-00000001');
    const rec = await record('key-00000001');
    expect(rec.body.sold_at).toBeUndefined();
    expect(rec.originalSoldAt).toBe(SOLD_AT);
    expect(rec.soldAt).toBe(SOLD_AT);
    expect(rec.key).toBe('key-00000001');
  });

  it('retry puts a failed sale back to pending unchanged', async () => {
    await queued();
    await syncQueue('u1', vi.fn().mockRejectedValue(httpErr(403, { code: 'PLAN_FEATURE_LOCKED', message: 'x' })));
    await retrySale('u1', 'key-00000001');
    expect((await record('key-00000001'))).toMatchObject({ status: STATUS.PENDING, body: { ...body(), sold_at: SOLD_AT } });
  });

  it('discard: only a failed sale, only by its user; kept hidden as discarded', async () => {
    await queued();
    await expect(discardSale('u1', 'key-00000001')).rejects.toThrow(/pending/);
    await syncQueue('u1', vi.fn().mockRejectedValue(httpErr(409, { code: 'INSUFFICIENT_STOCK', message: 'x' })));
    await expect(discardSale('u2', 'key-00000001')).rejects.toThrow(/not found/);
    await discardSale('u1', 'key-00000001');
    const rec = await record('key-00000001');
    expect(rec.status).toBe(STATUS.DISCARDED);
    expect(rec.discardedAt).toBeTruthy();
    expect(await queueCounts('u1')).toMatchObject({ pending: 0, failed: 0 });
  });

  it('discarded sales are removed only after 30 days', async () => {
    const store = await offlineStore();
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 29 * 86_400_000).toISOString();
    await store.put({ key: 'key-old00001', userId: 'u1', status: STATUS.DISCARDED, discardedAt: old, createdAt: old, attempts: 1 });
    await store.put({ key: 'key-new00001', userId: 'u1', status: STATUS.DISCARDED, discardedAt: recent, createdAt: recent, attempts: 1 });
    await syncQueue('u1', vi.fn());
    expect(await record('key-old00001')).toBeUndefined();
    expect(await record('key-new00001')).toBeTruthy();
  });
});

describe('a sale is sent only by its own account', () => {
  it('syncing user B never sends user A\'s sales', async () => {
    await queued('key-aaaaaaa1');
    const post = vi.fn().mockResolvedValue(sale());
    await syncQueue('u2', post);
    expect(post).not.toHaveBeenCalled();
    expect((await record('key-aaaaaaa1')).status).toBe(STATUS.PENDING);
    expect((await queueCounts('u2')).otherUsers).toBe(1);
  });

  it('the token must belong to the sale\'s user, checked before every request', async () => {
    await queued('key-00000001');
    await queued('key-00000002');
    let tokenOwner = 'u1';
    const post = vi.fn(async () => { tokenOwner = 'u2'; return sale(); }); // account switched mid-run
    const res = await syncQueue('u1', post, { sessionUserId: () => tokenOwner });
    expect(post).toHaveBeenCalledTimes(1);
    expect(res.paused).toBe('auth');
    expect((await listSales('u1', [STATUS.PENDING]))).toHaveLength(1);
  });

  it('401 pauses and keeps the sale under its original user', async () => {
    await queued();
    await syncQueue('u1', vi.fn().mockRejectedValue(httpErr(401)));
    const rec = await record('key-00000001');
    expect(rec).toMatchObject({ userId: 'u1', status: STATUS.PENDING, nextAttemptAt: 0 });
  });
});

describe('robustness', () => {
  it('two syncs at the same time send each sale once', async () => {
    await queued('key-00000001');
    await queued('key-00000002');
    const post = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); return sale(`s${post.mock.calls.length}`); });
    await Promise.all([syncQueue('u1', post), syncQueue('u1', post), syncQueue('u1', post)]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.map((c) => c[1]).sort()).toEqual(['key-00000001', 'key-00000002']);
  });

  it('a sale left "syncing" by a closed tab goes back to pending and is resent with its key', async () => {
    const rec = await queued();
    const store = await offlineStore();
    await store.put({ ...rec, status: STATUS.SYNCING, lastAttemptAt: new Date(Date.now() - 120_000).toISOString() });
    const post = vi.fn().mockResolvedValue(sale());
    await syncQueue('u1', post);
    expect(post).toHaveBeenCalledWith(expect.anything(), 'key-00000001');
    expect((await record('key-00000001')).status).toBe(STATUS.SYNCED);
  });

  it('classify / isAmbiguous', () => {
    expect(isAmbiguous(networkErr())).toBe(true);
    expect(isAmbiguous(timeoutErr())).toBe(true);
    expect(isAmbiguous(httpErr(500))).toBe(true);
    expect(isAmbiguous(httpErr(504))).toBe(true);
    expect(isAmbiguous(httpErr(409))).toBe(false);
    expect(isAmbiguous(httpErr(401))).toBe(false);
    expect(classify(httpErr(429)).kind).toBe('retry');
    expect(classify(httpErr(401)).kind).toBe('auth');
    expect(classify(httpErr(404)).kind).toBe('failed');
    expect(classify(new Error('boom')).kind).toBe('retry'); // unknown: keep, never drop
  });
});
