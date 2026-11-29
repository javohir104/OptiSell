/**
 * Relational schema of the OptiSell database: which JS fields of each collection live in which
 * Postgres column, and how values are converted both ways.
 *
 * The tables themselves are created by the SQL files in ./migrations (the source of truth for
 * DDL). This file must list the same columns; postgres.js checks that on startup, so a column that
 * was added here but not in a migration (or the other way round) is reported immediately.
 *
 * Nested arrays (sale.items, sale.returns[].items, purchase.items) are stored in child tables and
 * put back together when the data is loaded.
 *
 * Mapping is lossless: a value that does not fit its column type (or a field this file does not
 * know yet) is kept in the row's `extra` JSONB column and restored from there on load. A warning
 * is logged so a proper column can be added with a new migration.
 */

/* ------------------------------------------------------------------ column types */

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^-?\d{1,20}(\.\d{1,10})?$/;

/**
 * Each type: fits(v) — can v be stored in the column without changing it on the way back;
 * toDb(v) — the parameter sent to Postgres; fromDb(v) — the JS value read back.
 */
export const TYPES = {
  text: { sql: 'TEXT', fits: (v) => typeof v === 'string', toDb: (v) => v, fromDb: (v) => v },
  bool: { sql: 'BOOLEAN', fits: (v) => typeof v === 'boolean', toDb: (v) => v, fromDb: (v) => v },
  int: {
    sql: 'INTEGER',
    fits: (v) => Number.isInteger(v) && Math.abs(v) <= 2_147_483_647 && !Object.is(v, -0),
    toDb: (v) => v,
    fromDb: (v) => v,
  },
  /** BIGINT: epoch milliseconds, Telegram chat ids, order numbers. pg returns it as text. */
  bigint: {
    sql: 'BIGINT',
    fits: (v) => Number.isSafeInteger(v) && !Object.is(v, -0),
    toDb: (v) => String(v),
    fromDb: (v) => Number(v),
  },
  /** Quantities (0.75 kg): NUMERIC keeps them exact; JS numbers. */
  num: {
    sql: 'NUMERIC',
    fits: (v) => typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0) && Number(String(v)) === v && !/e/i.test(String(v)),
    toDb: (v) => String(v),
    fromDb: (v) => Number(v),
  },
  /** Money: the app keeps it as a decimal string ('4000.00'); NUMERIC without scale returns it unchanged. */
  money: {
    sql: 'NUMERIC',
    fits: (v) => typeof v === 'string' && DECIMAL.test(v) && !/^-0+(\.0+)?$/.test(v) && !/^-?0\d/.test(v),
    toDb: (v) => v,
    fromDb: (v) => v,
  },
  float: {
    sql: 'DOUBLE PRECISION',
    fits: (v) => typeof v === 'number' && Number.isFinite(v) && !Object.is(v, -0),
    toDb: (v) => v,
    fromDb: (v) => v,
  },
  /** Timestamps: ISO strings with milliseconds ('2026-11-25T12:00:00.000Z'). */
  ts: {
    sql: 'TIMESTAMPTZ',
    fits: (v) => typeof v === 'string' && ISO_TS.test(v) && new Date(v).toISOString() === v,
    toDb: (v) => v,
    fromDb: (v) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString()),
  },
  /** Calendar days ('2026-11-25'). The pool reads DATE as plain text (see postgres.js). */
  date: {
    sql: 'DATE',
    fits: (v) => typeof v === 'string' && ISO_DAY.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
    toDb: (v) => v,
    fromDb: (v) => v,
  },
  json: { sql: 'JSONB', fits: (v) => v !== undefined, toDb: (v) => JSON.stringify(v), fromDb: (v) => v },
};

/* ------------------------------------------------------------------ tables */

const STAMPS = { created_at: 'ts', updated_at: 'ts' };

/**
 * collection -> { table, columns: { field: type }, children: { field: childSpec } }
 * childSpec  -> { table, parentKey, columns, children? }  (rows keep their array order in `position`)
 * `id` is the primary key of every top-level table. A child's primary key is its parent's key
 * columns + `position`: sale_items (sale_id, position), sale_return_items (sale_id, return_position, position).
 */
export const TABLES = {
  users: {
    columns: {
      id: 'text',
      email: 'text',
      password_hash: 'text',
      full_name: 'text',
      first_name: 'text',
      last_name: 'text',
      phone: 'text',
      avatar_url: 'text',
      business_name: 'text',
      shop_slug: 'text',
      role: 'text',
      owner_id: 'text',
      is_active: 'bool',
      is_test_account: 'bool',
      plan: 'text',
      plan_expires_at: 'ts',
      trial_used: 'bool',
      google_id: 'text',
      referral_code: 'text',
      referred_by: 'text',
      referral_activated_at: 'ts',
      telegram_chat_id: 'bigint',
      telegram_lang: 'text',
      telegram_link_code: 'text',
      telegram_link_expires_at: 'ts',
      telegram_linked_at: 'ts',
      notify_daily_report: 'bool',
      notify_low_stock: 'bool',
      last_report_day: 'date',
      reset_code_hash: 'text',
      reset_code_expires_at: 'ts',
      reset_code_tries: 'int',
      reset_token_hash: 'text',
      reset_token_expires_at: 'ts',
      shop_lat: 'float',
      shop_lng: 'float',
      shop_address: 'text',
      last_active_at: 'ts',
      ...STAMPS,
    },
  },

  products: {
    columns: {
      id: 'text',
      user_id: 'text',
      sku: 'text',
      barcode: 'text',
      name: 'text',
      category: 'text',
      unit: 'text',
      description: 'text',
      image_url: 'text',
      cost_price: 'money',
      selling_price: 'money',
      is_active: 'bool',
      quantity: 'num',
      low_stock_threshold: 'num',
      max_stock: 'num',
      ...STAMPS,
    },
  },

  sales: {
    columns: {
      id: 'text',
      user_id: 'text',
      status: 'text',
      payment_method: 'text',
      customer_id: 'text',
      customer_name: 'text',
      due_date: 'date',
      seller_id: 'text',
      seller_name: 'text',
      note: 'text',
      subtotal_amount: 'money',
      discount_amount: 'money',
      discount_type: 'text',
      discount_value: 'money',
      total_amount: 'money',
      total_cost: 'money',
      items_count: 'num',
      idempotency_key: 'text',
      sold_at: 'ts',
      ...STAMPS,
    },
    children: {
      items: {
        table: 'sale_items',
        parentKey: 'sale_id',
        columns: {
          id: 'text',
          product_id: 'text',
          quantity: 'num',
          unit_price: 'money',
          unit_cost: 'money',
          discount: 'money',
        },
      },
      returns: {
        table: 'sale_returns',
        parentKey: 'sale_id',
        columns: {
          id: 'text',
          amount: 'money',
          reason: 'text',
          by_id: 'text',
          by_name: 'text',
          created_at: 'ts',
        },
        children: {
          items: {
            table: 'sale_return_items',
            parentKey: 'return_position', // + sale_id inherited from sale_returns
            columns: {
              product_id: 'text',
              quantity: 'num',
              unit_price: 'money',
              unit_cost: 'money',
              amount: 'money',
            },
          },
        },
      },
    },
  },

  inventory_movements: {
    columns: {
      id: 'text',
      user_id: 'text',
      product_id: 'text',
      movement_type: 'text',
      quantity_change: 'num',
      quantity_after: 'num',
      sale_id: 'text',
      note: 'text',
      created_at: 'ts',
    },
  },

  expenses: {
    columns: {
      id: 'text',
      user_id: 'text',
      category: 'text',
      amount: 'money',
      description: 'text',
      expense_date: 'date',
      payment_method: 'text',
      ...STAMPS,
    },
  },

  imports: {
    columns: {
      id: 'text',
      user_id: 'text',
      type: 'text',
      file_name: 'text',
      status: 'text',
      total_rows: 'int',
      imported: 'int',
      failed: 'int',
      errors: 'json',
      created_at: 'ts',
    },
  },

  payments: {
    columns: {
      id: 'text',
      order_no: 'bigint',
      user_id: 'text',
      plan: 'text',
      months: 'int',
      amount: 'money',
      provider: 'text',
      status: 'text',
      provider_txn_id: 'text',
      provider_state: 'int',
      txn_create_time: 'bigint',
      txn_perform_time: 'bigint',
      txn_cancel_time: 'bigint',
      cancel_reason: 'int',
      paid_at: 'ts',
      ...STAMPS,
    },
  },

  page_views: {
    columns: {
      id: 'text',
      visitor_id: 'text',
      session_id: 'text',
      user_id: 'text',
      path: 'text',
      referrer_host: 'text',
      device_type: 'text',
      created_at: 'ts',
    },
  },

  admin_audit_log: {
    columns: {
      id: 'text',
      admin_id: 'text',
      action: 'text',
      target_id: 'text',
      details: 'json',
      ip: 'text',
      created_at: 'ts',
    },
  },

  customers: {
    columns: { id: 'text', user_id: 'text', name: 'text', phone: 'text', note: 'text', is_active: 'bool', ...STAMPS },
  },

  debt_payments: {
    columns: {
      id: 'text',
      user_id: 'text',
      customer_id: 'text',
      amount: 'money',
      method: 'text',
      note: 'text',
      received_by_id: 'text',
      received_by_name: 'text',
      paid_at: 'ts',
      created_at: 'ts',
    },
  },

  suppliers: {
    columns: {
      id: 'text',
      user_id: 'text',
      name: 'text',
      phone: 'text',
      company: 'text',
      note: 'text',
      is_active: 'bool',
      ...STAMPS,
    },
  },

  purchases: {
    columns: {
      id: 'text',
      user_id: 'text',
      supplier_id: 'text',
      status: 'text',
      total_amount: 'money',
      paid_amount: 'money',
      note: 'text',
      purchased_at: 'ts',
      ...STAMPS,
    },
    children: {
      items: {
        table: 'purchase_items',
        parentKey: 'purchase_id',
        columns: { id: 'text', product_id: 'text', quantity: 'num', unit_cost: 'money' },
      },
    },
  },

  supplier_payments: {
    columns: {
      id: 'text',
      user_id: 'text',
      supplier_id: 'text',
      amount: 'money',
      method: 'text',
      note: 'text',
      paid_at: 'ts',
      created_at: 'ts',
    },
  },

  points_ledger: {
    columns: {
      id: 'text',
      user_id: 'text',
      points: 'int',
      type: 'text',
      key: 'text',
      payment_id: 'text',
      ref_user_id: 'text',
      day: 'date',
      created_at: 'ts',
    },
  },

  contest_winners: {
    columns: {
      id: 'text',
      month: 'text',
      user_id: 'text',
      points: 'int',
      prize_plan: 'text',
      granted_at: 'ts',
      created_at: 'ts',
    },
  },

};

for (const [name, spec] of Object.entries(TABLES)) spec.table ??= name;

/**
 * Foreign keys to check before importing old data (rows whose parent is missing cannot be inserted;
 * they are skipped with a warning — the old table is kept, so nothing is lost). Must match the
 * REFERENCES clauses in the migrations.
 */
export const FOREIGN_KEYS = [
  ['users', 'owner_id', 'users'],
  ['products', 'user_id', 'users'],
  ['sales', 'user_id', 'users'],
  ['inventory_movements', 'user_id', 'users'],
  ['inventory_movements', 'product_id', 'products'],
  ['expenses', 'user_id', 'users'],
  ['imports', 'user_id', 'users'],
  ['payments', 'user_id', 'users'],
  ['customers', 'user_id', 'users'],
  ['debt_payments', 'user_id', 'users'],
  ['debt_payments', 'customer_id', 'customers'],
  ['suppliers', 'user_id', 'users'],
  ['purchases', 'user_id', 'users'],
  ['purchases', 'supplier_id', 'suppliers'],
  ['supplier_payments', 'user_id', 'users'],
  ['supplier_payments', 'supplier_id', 'suppliers'],
  ['points_ledger', 'user_id', 'users'],
  ['contest_winners', 'user_id', 'users'],
];

/* ------------------------------------------------------------------ row conversion */

const warned = new Set();
function warnExtra(table, key, why) {
  const id = `${table}.${key}`;
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[db] ${id}: ${why}; kept in ${table}.extra. Add a column with a new migration.`);
}

/**
 * Split one JS object into column values (in `columns` order) and the `extra` object.
 * `skip` lists fields stored elsewhere (child arrays).
 */
export function toColumns(table, columns, obj, skip = []) {
  const values = [];
  const extra = {};
  for (const [field, type] of Object.entries(columns)) {
    const v = obj[field];
    if (v === undefined || v === null) {
      values.push(null);
    } else if (TYPES[type].fits(v)) {
      values.push(TYPES[type].toDb(v));
    } else {
      values.push(null);
      extra[field] = v;
      warnExtra(table, field, `value ${JSON.stringify(v)?.slice(0, 40)} does not fit ${type}`);
    }
  }
  for (const [field, v] of Object.entries(obj)) {
    if (field in columns || skip.includes(field) || v === undefined) continue;
    extra[field] = v;
    warnExtra(table, field, 'unknown field');
  }
  return { values, extra: Object.keys(extra).length ? JSON.stringify(extra) : null };
}

/** Columns of a DB row -> JS object (NULL columns become null; `extra` fields are merged back). */
export function fromColumns(columns, dbRow) {
  const obj = {};
  for (const [field, type] of Object.entries(columns)) {
    const v = dbRow[field];
    obj[field] = v === null || v === undefined ? null : TYPES[type].fromDb(v);
  }
  if (dbRow.extra) Object.assign(obj, dbRow.extra);
  return obj;
}

/**
 * Key columns of a child table that point at its parent row:
 * sale_items -> ['sale_id'], sale_return_items -> ['sale_id', 'return_position'].
 */
export function keyColumnsOf(spec) {
  if (!spec.parent) return [];
  return [...keyColumnsOf(spec.parent), spec.parentKey];
}

// Link every child spec to its parent (top-level parents have parent = null).
for (const spec of Object.values(TABLES)) {
  const link = (s, parent) => {
    s.parent = parent;
    for (const [field, child] of Object.entries(s.children ?? {})) {
      child.field = field;
      link(child, s);
    }
  };
  link(spec, null);
}

/** Every table spec (parents and children), parents first. */
export function allTables() {
  const out = [];
  const walk = (spec) => {
    out.push(spec);
    for (const child of Object.values(spec.children ?? {})) walk(child);
  };
  for (const spec of Object.values(TABLES)) walk(spec);
  return out;
}
