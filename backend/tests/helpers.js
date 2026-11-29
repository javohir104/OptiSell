import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

let server;
let baseUrl;
let store;

const realPostgres = Boolean(process.env.TEST_DATABASE_URL);

/** Start the real Express app on a random port (import is lazy so tests can tweak env first). */
export async function startServer() {
  const { createApp } = await import('../src/app.js');
  store = await import('../src/db/store.js');
  // `npm run test:pg`: this test file gets its own Postgres schema (migrations run on it).
  if (realPostgres) await store.load({ log: () => {} });
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

export async function stopServer() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  if (realPostgres) {
    try {
      await assertPostgresMatchesMemory();
    } finally {
      await store.closeStorage();
    }
  }
}

/* ------------------------------------------------------------------ npm run test:pg */

/** Compare-friendly copy: null and undefined are the same, a missing child list is []. */
function normalise(value) {
  if (Array.isArray(value)) return value.map(normalise);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const n = normalise(v);
      if (n === null || n === undefined || (Array.isArray(n) && n.length === 0)) continue;
      out[k] = n;
    }
    return out;
  }
  return value ?? null;
}

const byId = (rows) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id))).map(normalise);

async function diffWithPostgres() {
  const pgStore = await import('../src/db/postgres.js');
  assert.ok(await pgStore.flushPg(30_000), 'Postgres writes did not finish');
  const { data } = await pgStore.loadAll();
  const diffs = [];
  for (const name of store.COLLECTIONS) {
    const mem = byId(store.db[name]);
    const saved = byId(data[name] ?? []);
    try {
      assert.deepStrictEqual(saved, mem);
    } catch (err) {
      diffs.push({ name, message: err.message.slice(0, 1500) });
    }
  }
  return diffs;
}

/**
 * After every test file: everything in memory must be exactly what Postgres gives back.
 * A difference that disappears after rewriting the collection comes from a test that changed
 * db() rows directly (not through the store), which is fine; any other difference fails.
 */
async function assertPostgresMatchesMemory() {
  const strict = await diffWithPostgres();
  if (!strict.length) return;
  for (const { name } of strict) store.save(name);
  const after = await diffWithPostgres();
  if (after.length) {
    assert.fail(`Postgres differs from memory:\n${after.map((d) => `## ${d.name}\n${d.message}`).join('\n')}`);
  }
  console.log(`# [test:pg] rows changed directly by the test (not via the store): ${strict.map((d) => d.name).join(', ')}`);
}

/** Direct access to the in-memory data (db().users, db().products, ...) for assertions. */
export function db() {
  return store.db;
}

export async function api(method, path, { token, body, headers = {}, rawBody } = {}) {
  const hasBody = body !== undefined || rawBody !== undefined;
  const res = await fetch(baseUrl + path, {
    method,
    headers: {
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json, headers: res.headers };
}

export const PASSWORD = 'Passw0rd-strong';

export async function registerUser(overrides = {}) {
  const email = `user_${randomUUID()}@test.com`;
  const res = await api('POST', '/api/auth/register', {
    body: { email, password: PASSWORD, full_name: 'Test User', ...overrides },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.data.token, user: res.body.data.user, email };
}

export const uniqueSku = (prefix = 'SKU') => `${prefix}-${randomUUID().slice(0, 8)}`;

export async function createProduct(token, overrides = {}) {
  const res = await api('POST', '/api/products', {
    token,
    body: {
      sku: uniqueSku(),
      name: 'Test product',
      cost_price: '10.00',
      selling_price: '25.00',
      initial_quantity: 10,
      ...overrides,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

export async function createSale(token, items, extraBody = {}, headers = {}) {
  return api('POST', '/api/sales', { token, body: { items, ...extraBody }, headers });
}

export async function stockOf(token, productId) {
  const res = await api('GET', `/api/inventory/${productId}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.quantity;
}
