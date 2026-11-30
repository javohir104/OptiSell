-- OptiSell relational schema (replaces the single jsonb table optisell_rows).
--
-- Conventions
--   * ids are TEXT (the app generates UUIDs; old data may contain other ids).
--   * money is NUMERIC without scale, so '4000.00' comes back exactly as stored.
--   * every table has `extra JSONB`: fields the schema does not know yet (see src/db/schema.js).
--   * foreign keys and unique constraints are DEFERRABLE INITIALLY DEFERRED: the app writes all
--     changes of a request in one transaction, and rows may arrive in any order inside it.

CREATE TABLE users (
  id                       TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  email                    TEXT NOT NULL,
  password_hash            TEXT,
  full_name                TEXT,
  first_name               TEXT,
  last_name                TEXT,
  phone                    TEXT,
  avatar_url               TEXT,
  business_name            TEXT,
  role                     TEXT,
  owner_id                 TEXT,
  is_active                BOOLEAN,
  is_test_account          BOOLEAN,
  plan                     TEXT,
  plan_expires_at          TIMESTAMPTZ,
  trial_used               BOOLEAN,
  google_id                TEXT,
  referral_code            TEXT,
  referred_by              TEXT,
  referral_activated_at    TIMESTAMPTZ,
  telegram_chat_id         BIGINT,
  telegram_lang            TEXT,
  telegram_link_code       TEXT,
  telegram_link_expires_at TIMESTAMPTZ,
  telegram_linked_at       TIMESTAMPTZ,
  notify_daily_report      BOOLEAN,
  notify_low_stock         BOOLEAN,
  last_report_day          DATE,
  reset_code_hash          TEXT,
  reset_code_expires_at    TIMESTAMPTZ,
  reset_code_tries         INTEGER,
  reset_token_hash         TEXT,
  reset_token_expires_at   TIMESTAMPTZ,
  shop_lat                 DOUBLE PRECISION,
  shop_lng                 DOUBLE PRECISION,
  shop_address             TEXT,
  last_active_at           TIMESTAMPTZ,
  created_at               TIMESTAMPTZ,
  updated_at               TIMESTAMPTZ,
  extra                    JSONB,
  CONSTRAINT users_email_key UNIQUE (email) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT users_referral_code_key UNIQUE (referral_code) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT users_owner_fk FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX users_owner_id_idx ON users (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX users_referred_by_idx ON users (referred_by) WHERE referred_by IS NOT NULL;
CREATE INDEX users_google_id_idx ON users (google_id) WHERE google_id IS NOT NULL;
CREATE INDEX users_telegram_chat_id_idx ON users (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

CREATE TABLE products (
  id                  TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id             TEXT NOT NULL,
  sku                 TEXT,
  barcode             TEXT,
  name                TEXT,
  category            TEXT,
  unit                TEXT,
  description         TEXT,
  image_url           TEXT,
  cost_price          NUMERIC,
  selling_price       NUMERIC,
  is_active           BOOLEAN,
  quantity            NUMERIC,
  low_stock_threshold NUMERIC,
  max_stock           NUMERIC,
  created_at          TIMESTAMPTZ,
  updated_at          TIMESTAMPTZ,
  extra               JSONB,
  CONSTRAINT products_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX products_user_id_idx ON products (user_id);
CREATE INDEX products_user_sku_idx ON products (user_id, lower(sku));
CREATE INDEX products_user_barcode_idx ON products (user_id, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE sales (
  id              TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id         TEXT NOT NULL,
  status          TEXT,
  payment_method  TEXT,
  customer_id     TEXT,
  customer_name   TEXT,
  due_date        DATE,
  seller_id       TEXT,
  seller_name     TEXT,
  note            TEXT,
  subtotal_amount NUMERIC,
  discount_amount NUMERIC,
  discount_type   TEXT,
  discount_value  NUMERIC,
  total_amount    NUMERIC,
  total_cost      NUMERIC,
  items_count     NUMERIC,
  idempotency_key TEXT,
  sold_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ,
  extra           JSONB,
  CONSTRAINT sales_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT sales_idempotency_key UNIQUE (user_id, idempotency_key) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX sales_user_sold_at_idx ON sales (user_id, sold_at);
CREATE INDEX sales_customer_id_idx ON sales (customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE sale_items (
  sale_id    TEXT NOT NULL,
  position   INTEGER NOT NULL,
  id         TEXT,
  product_id TEXT,
  quantity   NUMERIC,
  unit_price NUMERIC,
  unit_cost  NUMERIC,
  discount   NUMERIC,
  extra      JSONB,
  PRIMARY KEY (sale_id, position),
  CONSTRAINT sale_items_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX sale_items_product_id_idx ON sale_items (product_id);

CREATE TABLE sale_returns (
  sale_id    TEXT NOT NULL,
  position   INTEGER NOT NULL,
  id         TEXT,
  amount     NUMERIC,
  reason     TEXT,
  by_id      TEXT,
  by_name    TEXT,
  created_at TIMESTAMPTZ,
  extra      JSONB,
  PRIMARY KEY (sale_id, position),
  CONSTRAINT sale_returns_sale_fk FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE sale_return_items (
  sale_id         TEXT NOT NULL,
  return_position INTEGER NOT NULL,
  position        INTEGER NOT NULL,
  product_id      TEXT,
  quantity        NUMERIC,
  unit_price      NUMERIC,
  unit_cost       NUMERIC,
  amount          NUMERIC,
  extra           JSONB,
  PRIMARY KEY (sale_id, return_position, position),
  CONSTRAINT sale_return_items_return_fk FOREIGN KEY (sale_id, return_position)
    REFERENCES sale_returns (sale_id, position) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE inventory_movements (
  id              TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id         TEXT NOT NULL,
  product_id      TEXT,
  movement_type   TEXT,
  quantity_change NUMERIC,
  quantity_after  NUMERIC,
  sale_id         TEXT,
  note            TEXT,
  created_at      TIMESTAMPTZ,
  extra           JSONB,
  CONSTRAINT inventory_movements_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT inventory_movements_product_fk FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_movements_user_created_idx ON inventory_movements (user_id, created_at);
CREATE INDEX inventory_movements_product_idx ON inventory_movements (product_id, created_at);

CREATE TABLE expenses (
  id             TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id        TEXT NOT NULL,
  category       TEXT,
  amount         NUMERIC,
  description    TEXT,
  expense_date   DATE,
  payment_method TEXT,
  created_at     TIMESTAMPTZ,
  updated_at     TIMESTAMPTZ,
  extra          JSONB,
  CONSTRAINT expenses_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX expenses_user_date_idx ON expenses (user_id, expense_date);

CREATE TABLE imports (
  id         TEXT PRIMARY KEY,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id    TEXT NOT NULL,
  type       TEXT,
  file_name  TEXT,
  status     TEXT,
  total_rows INTEGER,
  imported   INTEGER,
  failed     INTEGER,
  errors     JSONB, -- report of rejected file rows: a document, not queried
  created_at TIMESTAMPTZ,
  extra      JSONB,
  CONSTRAINT imports_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX imports_user_created_idx ON imports (user_id, created_at);

CREATE TABLE payments (
  id               TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  order_no         BIGINT NOT NULL,
  user_id          TEXT NOT NULL,
  plan             TEXT,
  months           INTEGER,
  amount           NUMERIC,
  provider         TEXT,
  status           TEXT,
  provider_txn_id  TEXT,
  provider_state   INTEGER,
  txn_create_time  BIGINT,
  txn_perform_time BIGINT,
  txn_cancel_time  BIGINT,
  cancel_reason    INTEGER,
  paid_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ,
  extra            JSONB,
  CONSTRAINT payments_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT payments_order_no_key UNIQUE (order_no) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT payments_provider_txn_key UNIQUE (provider, provider_txn_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX payments_user_created_idx ON payments (user_id, created_at);
CREATE INDEX payments_payme_create_time_idx ON payments (txn_create_time) WHERE provider = 'payme';

CREATE TABLE page_views (
  id            TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  visitor_id    TEXT,
  session_id    TEXT,
  user_id       TEXT, -- no FK: page views outlive deleted seller accounts
  path          TEXT,
  referrer_host TEXT,
  device_type   TEXT,
  created_at    TIMESTAMPTZ,
  extra         JSONB
);
CREATE INDEX page_views_created_idx ON page_views (created_at);
CREATE INDEX page_views_user_id_idx ON page_views (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE admin_audit_log (
  id         TEXT PRIMARY KEY,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  admin_id   TEXT,
  action     TEXT,
  target_id  TEXT,
  details    JSONB, -- free-form details of the admin action
  ip         TEXT,
  created_at TIMESTAMPTZ,
  extra      JSONB
);
CREATE INDEX admin_audit_log_created_idx ON admin_audit_log (created_at);

CREATE TABLE customers (
  id         TEXT PRIMARY KEY,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id    TEXT NOT NULL,
  name       TEXT,
  phone      TEXT,
  note       TEXT,
  is_active  BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  extra      JSONB,
  CONSTRAINT customers_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX customers_user_id_idx ON customers (user_id);

CREATE TABLE debt_payments (
  id               TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id          TEXT NOT NULL,
  customer_id      TEXT,
  amount           NUMERIC,
  method           TEXT,
  note             TEXT,
  received_by_id   TEXT,
  received_by_name TEXT,
  paid_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ,
  extra            JSONB,
  CONSTRAINT debt_payments_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT debt_payments_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX debt_payments_user_id_idx ON debt_payments (user_id);
CREATE INDEX debt_payments_customer_id_idx ON debt_payments (customer_id);

CREATE TABLE suppliers (
  id         TEXT PRIMARY KEY,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  user_id    TEXT NOT NULL,
  name       TEXT,
  phone      TEXT,
  company    TEXT,
  note       TEXT,
  is_active  BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  extra      JSONB,
  CONSTRAINT suppliers_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX suppliers_user_id_idx ON suppliers (user_id);

CREATE TABLE purchases (
  id           TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id      TEXT NOT NULL,
  supplier_id  TEXT,
  status       TEXT,
  total_amount NUMERIC,
  paid_amount  NUMERIC,
  note         TEXT,
  purchased_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ,
  extra        JSONB,
  CONSTRAINT purchases_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT purchases_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchases_user_id_idx ON purchases (user_id, purchased_at);
CREATE INDEX purchases_supplier_id_idx ON purchases (supplier_id);

CREATE TABLE purchase_items (
  purchase_id TEXT NOT NULL,
  position    INTEGER NOT NULL,
  id          TEXT,
  product_id  TEXT,
  quantity    NUMERIC,
  unit_cost   NUMERIC,
  extra       JSONB,
  PRIMARY KEY (purchase_id, position),
  CONSTRAINT purchase_items_purchase_fk FOREIGN KEY (purchase_id) REFERENCES purchases (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX purchase_items_product_id_idx ON purchase_items (product_id);

CREATE TABLE supplier_payments (
  id          TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id     TEXT NOT NULL,
  supplier_id TEXT,
  amount      NUMERIC,
  method      TEXT,
  note        TEXT,
  paid_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ,
  extra       JSONB,
  CONSTRAINT supplier_payments_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT supplier_payments_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX supplier_payments_user_id_idx ON supplier_payments (user_id);
CREATE INDEX supplier_payments_supplier_id_idx ON supplier_payments (supplier_id);

CREATE TABLE points_ledger (
  id          TEXT PRIMARY KEY,
  seq                      BIGINT GENERATED ALWAYS AS IDENTITY, -- keeps the order rows were added in
  user_id     TEXT NOT NULL,
  points      INTEGER,
  type        TEXT,
  key         TEXT,
  payment_id  TEXT,
  ref_user_id TEXT,
  day         DATE,
  created_at  TIMESTAMPTZ,
  extra       JSONB,
  CONSTRAINT points_ledger_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT points_ledger_key_key UNIQUE (key) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX points_ledger_user_created_idx ON points_ledger (user_id, created_at);

CREATE TABLE contest_winners (
  id         TEXT PRIMARY KEY,
  seq        BIGINT GENERATED ALWAYS AS IDENTITY,
  month      TEXT,
  user_id    TEXT NOT NULL,
  points     INTEGER,
  prize_plan TEXT,
  granted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  extra      JSONB,
  CONSTRAINT contest_winners_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT contest_winners_month_key UNIQUE (month) DEFERRABLE INITIALLY DEFERRED
);
