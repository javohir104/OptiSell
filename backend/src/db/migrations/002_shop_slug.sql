-- Public shop address: <slug>.optisell.uz and GET /api/public/shops/:slug.
-- Stored lower-case (the app normalises it); unique across all shops.
ALTER TABLE users ADD COLUMN shop_slug TEXT;
ALTER TABLE users ADD CONSTRAINT users_shop_slug_key UNIQUE (shop_slug) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE users ADD CONSTRAINT users_shop_slug_format
  CHECK (shop_slug IS NULL OR shop_slug ~ '^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$');
