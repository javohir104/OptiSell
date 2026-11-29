/**
 * Storage for the offline sales queue.
 *
 * IndexedDB database `optisell-offline`, store `sales`, one record per sale, keyed by the sale's
 * Idempotency-Key. When IndexedDB cannot be opened (some in-app browsers / private modes) the same
 * API runs on localStorage, so a sale can always be queued.
 *
 * The first call migrates the old queue (localStorage `optisell_offline_sales`, before Phase 3):
 * every old entry is copied under its ORIGINAL key and with sold_at = the moment it was queued, and
 * the old key is removed only after the copy is safely written. Running it again adds nothing.
 */
const DB_NAME = 'optisell-offline';
const DB_VERSION = 1;
const STORE = 'sales';
export const LEGACY_KEY = 'optisell_offline_sales';
export const FALLBACK_KEY = 'optisell_offline_sales_v2';

/* ------------------------------------------------------------------ IndexedDB */

const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB not available')); return; }
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('userId', 'userId');
        store.createIndex('status', 'status');
        store.createIndex('createdAt', 'createdAt');
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function idbAdapter(db) {
  const tx = (mode, fn) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    let out;
    // Any error inside fn aborts the whole transaction: all or nothing (an exception in a promise
    // callback would not abort it on its own).
    const fail = (e) => { try { t.abort(); } catch { /* already finished */ } reject(e); };
    try {
      Promise.resolve(fn(t.objectStore(STORE))).then((v) => { out = v; }, fail);
    } catch (e) {
      fail(e);
    }
    t.oncomplete = () => resolve(out); // resolve only once the write is committed
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction aborted'));
  });
  return {
    kind: 'indexeddb',
    all: () => tx('readonly', (s) => req(s.getAll())),
    get: (key) => tx('readonly', (s) => req(s.get(key))),
    put: (rec) => tx('readwrite', (s) => req(s.put(rec))),
    /** Insert each record unless its key already exists. Returns how many were added. */
    addMissing: (recs) => tx('readwrite', (s) => req(s.getAllKeys()).then((keys) => {
      const have = new Set(keys);
      let added = 0;
      for (const rec of recs) {
        if (!have.has(rec.key)) { s.add(rec); have.add(rec.key); added += 1; }
      }
      return added;
    })),
    remove: (key) => tx('readwrite', (s) => req(s.delete(key))),
  };
}

/* ------------------------------------------------------------------ localStorage fallback */

function lsAdapter() {
  const read = () => {
    const raw = localStorage.getItem(FALLBACK_KEY);
    return raw ? JSON.parse(raw) : {};
  };
  // Throws when storage is full / blocked: the caller must not report the sale as saved.
  const write = (map) => localStorage.setItem(FALLBACK_KEY, JSON.stringify(map));
  return {
    kind: 'localStorage',
    all: async () => Object.values(read()),
    get: async (key) => read()[key],
    put: async (rec) => { const m = read(); m[rec.key] = rec; write(m); },
    addMissing: async (recs) => {
      const m = read();
      let added = 0;
      for (const rec of recs) if (!m[rec.key]) { m[rec.key] = rec; added += 1; }
      write(m);
      return added;
    },
    remove: async (key) => { const m = read(); delete m[key]; write(m); },
  };
}

/* ------------------------------------------------------------------ migration */

/** Old queue entry { userId, body, key, total, label, createdAt } -> Phase 3 record. */
export function fromLegacy(item) {
  const soldAt = item.body?.sold_at || item.createdAt || null;
  return {
    key: item.key,
    userId: item.userId ?? null,
    status: 'pending',
    // The old queue never sent sold_at: the queue time IS the time of the sale.
    body: soldAt ? { ...item.body, sold_at: soldAt } : { ...item.body },
    soldAt,
    createdAt: item.createdAt || new Date().toISOString(),
    total: item.total ?? null,
    label: item.label || '',
    lines: null,
    attempts: 0,
    lastAttemptAt: null,
    nextAttemptAt: 0,
    lastError: null,
    serverSale: null,
    syncedAt: null,
    source: 'migrated-localStorage',
  };
}

async function migrate(store) {
  let legacy;
  try {
    legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
  } catch {
    return; // unreadable: leave it untouched rather than lose it
  }
  if (!Array.isArray(legacy) || !legacy.length) {
    if (legacy !== null && Array.isArray(legacy)) localStorage.removeItem(LEGACY_KEY);
    return;
  }
  const recs = legacy.filter((x) => x && typeof x.key === 'string' && x.body).map(fromLegacy);
  await store.addMissing(recs); // committed before the old copy is touched
  // Remove ONLY what was copied, from the list as it is NOW: a tab still running the old app
  // version may have added a sale meanwhile; that one stays and is copied on the next start.
  const copied = new Set(recs.map((r) => r.key));
  let current;
  try { current = JSON.parse(localStorage.getItem(LEGACY_KEY)); } catch { return; }
  if (!Array.isArray(current)) return;
  const rest = current.filter((x) => !(x && copied.has(x.key)));
  if (rest.length) localStorage.setItem(LEGACY_KEY, JSON.stringify(rest));
  else localStorage.removeItem(LEGACY_KEY);
}

/* ------------------------------------------------------------------ entry point */

let ready = null;

/** The queue storage (migrated, ready to use). */
export function offlineStore() {
  if (!ready) {
    ready = (async () => {
      let store;
      try {
        store = idbAdapter(await openIdb());
      } catch {
        store = lsAdapter();
      }
      try { await migrate(store); } catch { /* old entries stay in place, retried next start */ }
      return store;
    })();
  }
  return ready;
}

/** Tests only: forget the opened store so the next call opens / migrates again. */
export function resetOfflineStoreForTests() {
  ready = null;
}
