import { beforeEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { FALLBACK_KEY, LEGACY_KEY, fromLegacy, offlineStore, resetOfflineStoreForTests } from '../offlineDb';

const legacyItem = (key, extra = {}) => ({
  userId: 'user-1',
  key,
  body: { items: [{ product_id: 'p1', quantity: 2 }], payment_method: 'cash' },
  total: 50,
  label: 'Non',
  createdAt: '2026-11-20T08:15:00.000Z',
  ...extra,
});

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory(); // empty database per test
  localStorage.clear();
  resetOfflineStoreForTests();
});

describe('migration from the old localStorage queue', () => {
  it('copies every old sale under its ORIGINAL key with sold_at = the time it was queued', async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyItem('key-aaaaaaaa'), legacyItem('key-bbbbbbbb', { userId: 'user-2' })]));
    const store = await offlineStore();
    expect(store.kind).toBe('indexeddb');
    const all = (await store.all()).sort((a, b) => a.key.localeCompare(b.key));
    expect(all.map((r) => r.key)).toEqual(['key-aaaaaaaa', 'key-bbbbbbbb']);
    expect(all[0]).toMatchObject({ status: 'pending', userId: 'user-1', soldAt: '2026-11-20T08:15:00.000Z', source: 'migrated-localStorage' });
    expect(all[0].body.sold_at).toBe('2026-11-20T08:15:00.000Z');
    expect(all[1].userId).toBe('user-2'); // owner kept
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull(); // removed only after the copy
  });

  it('running the migration twice never duplicates a sale', async () => {
    const items = [legacyItem('key-aaaaaaaa')];
    localStorage.setItem(LEGACY_KEY, JSON.stringify(items));
    await offlineStore();
    // Crash simulation: old copy still there on the next start.
    localStorage.setItem(LEGACY_KEY, JSON.stringify(items));
    resetOfflineStoreForTests();
    const store = await offlineStore();
    expect(await store.all()).toHaveLength(1);
  });

  it('does not overwrite a record that already exists under the same key', async () => {
    const store = await offlineStore();
    await store.put({ ...fromLegacy(legacyItem('key-aaaaaaaa')), status: 'synced', serverSale: { id: 's1' } });
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyItem('key-aaaaaaaa')]));
    resetOfflineStoreForTests();
    const again = await offlineStore();
    expect((await again.get('key-aaaaaaaa')).status).toBe('synced');
  });

  it('interrupted write (transaction fails): nothing lost, next start migrates exactly once', async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyItem('key-aaaaaaaa'), legacyItem('key-bbbbbbbb')]));
    const realAdd = IDBObjectStore.prototype.add;
    let calls = 0;
    IDBObjectStore.prototype.add = function add(...args) {
      calls += 1;
      if (calls === 2) throw new Error('disk full'); // fails after the first record: whole tx aborts
      return realAdd.apply(this, args);
    };
    const store = await offlineStore();
    IDBObjectStore.prototype.add = realAdd;
    expect(await store.all()).toHaveLength(0); // aborted as a whole
    expect(JSON.parse(localStorage.getItem(LEGACY_KEY))).toHaveLength(2); // old copy intact

    resetOfflineStoreForTests();
    const again = await offlineStore();
    expect((await again.all()).map((r) => r.key).sort()).toEqual(['key-aaaaaaaa', 'key-bbbbbbbb']);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('a sale added to the old queue DURING migration (old app version in another tab) is not lost', async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyItem('key-aaaaaaaa')]));
    const realAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function add(...args) {
      const list = JSON.parse(localStorage.getItem(LEGACY_KEY));
      if (list.length === 1) localStorage.setItem(LEGACY_KEY, JSON.stringify([...list, legacyItem('key-late0001')]));
      return realAdd.apply(this, args);
    };
    await offlineStore();
    IDBObjectStore.prototype.add = realAdd;
    const left = JSON.parse(localStorage.getItem(LEGACY_KEY));
    expect(left.map((x) => x.key)).toEqual(['key-late0001']); // kept for the next start

    resetOfflineStoreForTests();
    const again = await offlineStore();
    expect((await again.all()).map((r) => r.key).sort()).toEqual(['key-aaaaaaaa', 'key-late0001']);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('keeps the old queue untouched when it cannot be read', async () => {
    localStorage.setItem(LEGACY_KEY, '{broken');
    await offlineStore();
    expect(localStorage.getItem(LEGACY_KEY)).toBe('{broken');
  });

  it('keeps an existing sold_at from the old body', () => {
    const rec = fromLegacy(legacyItem('key-cccccccc', { body: { items: [], sold_at: '2026-11-01T10:00:00+05:00' } }));
    expect(rec.body.sold_at).toBe('2026-11-01T10:00:00+05:00');
  });
});

describe('localStorage fallback when IndexedDB is unavailable', () => {
  it('still stores and migrates', async () => {
    globalThis.indexedDB = undefined;
    localStorage.setItem(LEGACY_KEY, JSON.stringify([legacyItem('key-aaaaaaaa')]));
    const store = await offlineStore();
    expect(store.kind).toBe('localStorage');
    expect((await store.get('key-aaaaaaaa')).body.sold_at).toBe('2026-11-20T08:15:00.000Z');
    expect(JSON.parse(localStorage.getItem(FALLBACK_KEY))['key-aaaaaaaa']).toBeTruthy();
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('a failing write is reported (the sale must not be shown as saved)', async () => {
    globalThis.indexedDB = undefined;
    const store = await offlineStore();
    const original = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    await expect(store.put({ key: 'key-dddddddd' })).rejects.toThrow('QuotaExceededError');
    localStorage.setItem = original;
  });
});
