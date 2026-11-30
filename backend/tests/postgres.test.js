/**
 * Relational Postgres store: migrations, moving data from the old jsonb table, transactions.
 * Runs only with a real database: `npm run test:pg` (skipped by `npm test`).
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'needs TEST_DATABASE_URL (npm run test:pg)';

const schema = `pgtest_${process.pid}_${randomUUID().slice(0, 8)}`;
let pgStore;
let raw; // a plain client on the same schema, to look at the tables directly
const memory = {};
const rowsOf = (name) => memory[name] ?? [];

const iso = (ms) => new Date(ms).toISOString();
const T0 = Date.UTC(2026, 10, 20, 9, 30, 0, 123);

function legacyData() {
  const userId = randomUUID();
  const productId = randomUUID();
  const saleId = randomUUID();
  return {
    users: [{
      id: userId, email: `legacy_${userId}@test.com`, password_hash: 'x', full_name: 'Old Shop', role: 'user',
      plan: 'pro', plan_expires_at: iso(T0 + 86_400_000), trial_used: true, created_at: iso(T0), updated_at: iso(T0),
      telegram_chat_id: -1001234567890, shop_lat: 41.311081, shop_lng: 69.240562, last_report_day: '2026-11-19',
      a_field_from_the_future: { keep: ['me'] },
    }],
    products: [{
      id: productId, user_id: userId, sku: 'OLD-1', name: 'Guruch', unit: 'kg', cost_price: '9000.00',
      selling_price: '12500.50', is_active: true, quantity: 12.75, low_stock_threshold: 5, max_stock: 0,
      created_at: iso(T0), updated_at: iso(T0),
    }],
    sales: [{
      id: saleId, user_id: userId, status: 'completed', payment_method: 'cash', subtotal_amount: '25001.00',
      discount_amount: '0.00', total_amount: '25001.00', total_cost: '18000.00', items_count: 2,
      sold_at: iso(T0), created_at: iso(T0), updated_at: iso(T0), due_date: null,
      items: [{ id: randomUUID(), product_id: productId, quantity: 2, unit_price: '12500.50', unit_cost: '9000.00', discount: '0.00' }],
      returns: [{
        id: randomUUID(), amount: '12500.50', reason: 'broken', by_id: userId, by_name: 'Old Shop', created_at: iso(T0 + 1000),
        items: [{ product_id: productId, quantity: 1, unit_price: '12500.50', unit_cost: '9000.00', amount: '12500.50' }],
      }],
    }],
    payments: [{
      id: randomUUID(), order_no: 41, user_id: userId, plan: 'pro', months: 1, amount: '45000.00', provider: 'payme',
      status: 'paid', provider_txn_id: 'abc', provider_state: 2, txn_create_time: T0, txn_perform_time: T0 + 5, paid_at: iso(T0),
      created_at: iso(T0), updated_at: iso(T0),
    }],
    // An orphan: its shop does not exist. Postgres would refuse it, so it is skipped.
    expenses: [{ id: randomUUID(), user_id: randomUUID(), category: 'rent', amount: '1.00', expense_date: '2026-11-01', created_at: iso(T0) }],
  };
}

describe('Postgres relational store', { skip }, () => {
  before(async () => {
    pgStore = await import('../src/db/postgres.js');
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    raw = new pg.Client({ connectionString: url, options: `-c search_path=${schema}` });
    await raw.connect();
  });

  after(async () => {
    await pgStore?.close();
    await raw?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await raw?.end();
  });

  it('moves the old jsonb table into the relational tables, keeping the old table', async () => {
    // The old store: one jsonb table (what production databases have before this change).
    await raw.query(`CREATE TABLE optisell_rows (seq BIGSERIAL, collection TEXT NOT NULL, id TEXT NOT NULL,
      data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (collection, id))`);
    const old = legacyData();
    for (const [collection, rows] of Object.entries(old)) {
      for (const row of rows) await raw.query('INSERT INTO optisell_rows (collection, id, data) VALUES ($1, $2, $3)', [collection, row.id, row]);
    }

    await pgStore.connect(url, rowsOf, { schema, log: () => {} });
    assert.equal(await pgStore.countRows(), 0);
    const legacy = await pgStore.readLegacy();
    await pgStore.importAll(legacy, { renameLegacy: true });

    const { data } = await pgStore.loadAll();
    assert.deepStrictEqual(data.users, [{ ...Object.fromEntries(Object.keys(data.users[0]).map((k) => [k, null])), ...old.users[0] }]);
    assert.equal(data.products[0].quantity, 12.75);
    assert.equal(data.products[0].selling_price, '12500.50');
    assert.deepStrictEqual(data.sales[0].items, old.sales[0].items);
    assert.deepStrictEqual(data.sales[0].returns, old.sales[0].returns);
    assert.equal(data.payments[0].txn_create_time, T0);
    assert.equal(data.expenses.length, 0, 'orphan row skipped');

    const tables = (await raw.query(`SELECT tablename FROM pg_tables WHERE schemaname = $1`, [schema])).rows.map((r) => r.tablename);
    assert.ok(tables.includes('optisell_rows_legacy'));
    assert.ok(!tables.includes('optisell_rows'));

    // Real columns, not jsonb: SQL can filter by them.
    const { rows } = await raw.query(`SELECT s.total_amount, i.quantity FROM sales s JOIN sale_items i ON i.sale_id = s.id WHERE s.user_id = $1`, [old.users[0].id]);
    assert.deepEqual(rows, [{ total_amount: '25001.00', quantity: '2' }]);
    const extra = (await raw.query('SELECT extra FROM users')).rows[0].extra;
    assert.deepEqual(extra, { a_field_from_the_future: { keep: ['me'] } });
  });

  it('records applied migrations and does not run them twice', async () => {
    const { rows } = await raw.query('SELECT version, name FROM schema_migrations ORDER BY version');
    assert.deepEqual(rows.map((r) => r.name), ['001_initial_schema', '002_shop_slug']);
    const { migrate } = await import('../src/db/migrate.js');
    assert.deepEqual(await migrate(raw, { log: () => {} }), []);
  });

  it('has user_id indexes and foreign keys', async () => {
    const idx = (await raw.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1`, [schema])).rows.map((r) => r.indexname);
    for (const name of ['products_user_id_idx', 'sales_user_sold_at_idx', 'expenses_user_date_idx', 'customers_user_id_idx', 'payments_user_created_idx']) {
      assert.ok(idx.includes(name), name);
    }
    const fks = (await raw.query(`SELECT conname FROM pg_constraint WHERE contype = 'f' AND connamespace = $1::regnamespace`, [schema])).rows.map((r) => r.conname);
    assert.ok(fks.includes('products_user_fk') && fks.includes('sale_items_sale_fk'));
  });

  it('writes every change of one tick in one transaction', async () => {
    memory.users = (await pgStore.loadAll()).data.users;
    memory.products = (await pgStore.loadAll()).data.products;
    memory.inventory_movements = [];
    const before = pgStore.pgStatus().batches;
    const product = memory.products[0];
    product.quantity = 10;
    pgStore.markRow('products', product);
    const move = { id: randomUUID(), user_id: product.user_id, product_id: product.id, movement_type: 'adjustment', quantity_change: -2.75, quantity_after: 10, created_at: iso(T0) };
    memory.inventory_movements.push(move);
    pgStore.markRow('inventory_movements', move);
    assert.ok(await pgStore.flushPg());
    assert.equal(pgStore.pgStatus().batches, before + 1);
    const { rows } = await raw.query('SELECT quantity FROM products WHERE id = $1', [product.id]);
    assert.equal(rows[0].quantity, '10');
  });

  it('a row Postgres refuses does not block the rest of the batch', async () => {
    const good = { id: randomUUID(), user_id: memory.users[0].id, name: 'Good', is_active: true, created_at: iso(T0) };
    const bad = { id: randomUUID(), user_id: randomUUID(), name: 'No such shop', is_active: true, created_at: iso(T0) };
    memory.customers = [good, bad];
    const rejected = pgStore.pgStatus().rejected_rows;
    const errors = [];
    const orig = console.error;
    console.error = (m) => errors.push(String(m));
    try {
      pgStore.markRow('customers', good);
      pgStore.markRow('customers', bad);
      assert.ok(await pgStore.flushPg());
    } finally {
      console.error = orig;
    }
    assert.equal(pgStore.pgStatus().rejected_rows, rejected + 1);
    assert.ok(errors.some((e) => e.includes(bad.id)));
    const { rows } = await raw.query('SELECT name FROM customers ORDER BY name');
    assert.deepEqual(rows.map((r) => r.name), ['Good']);
  });

  it('deletes rows and their child rows', async () => {
    const sale = (await pgStore.loadAll()).data.sales[0];
    pgStore.markDeleted('sales', sale.id);
    assert.ok(await pgStore.flushPg());
    for (const t of ['sales', 'sale_items', 'sale_returns', 'sale_return_items']) {
      assert.equal((await raw.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, 0, t);
    }
  });
});
