import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PASSWORD, api, createProduct, db, registerUser, startServer, stopServer } from './helpers.js';

before(startServer);
after(stopServer);

const freeSlug = (prefix = 'dokon') => `${prefix}-${randomUUID().slice(0, 8)}`;
const check = (token, slug) => api('GET', `/api/profile/shop-slug/check?slug=${encodeURIComponent(slug)}`, { token });
const setSlug = (token, slug) => api('PUT', '/api/profile/shop-slug', { token, body: { slug } });

describe('shop slug', () => {
  it('a free, valid slug can be taken; then it is busy for everyone else', async () => {
    const a = await registerUser({ business_name: 'Slug Shop' });
    const b = await registerUser();
    const slug = freeSlug();

    const free = await check(a.token, slug);
    assert.equal(free.status, 200);
    assert.deepEqual(free.body.data, { slug, available: true, reason: null, message: null });

    const saved = await setSlug(a.token, `  ${slug.toUpperCase()} `); // trimmed and lower-cased
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.slug, slug);
    assert.equal((await api('GET', '/api/profile', { token: a.token })).body.data.user.shop_slug, slug);

    // the owner's own slug counts as free for the owner, taken for anyone else
    assert.equal((await check(a.token, slug)).body.data.available, true);
    const busy = await check(b.token, slug);
    assert.equal(busy.body.data.available, false);
    assert.equal(busy.body.data.reason, 'taken');
    const conflict = await setSlug(b.token, slug.toUpperCase());
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'SLUG_TAKEN');
  });

  it('refuses reserved names (admin, app, www, api ...)', async () => {
    const { token } = await registerUser();
    for (const slug of ['admin', 'app', 'www', 'api', 'API', 'Www', 'optisell', 'payme']) {
      const res = await check(token, slug);
      assert.equal(res.body.data.available, false, slug);
      assert.equal(res.body.data.reason, 'reserved', slug);
      assert.equal((await setSlug(token, slug)).status, 400, slug);
    }
  });

  it('checks length and characters', async () => {
    const { token } = await registerUser();
    const cases = {
      ab: 'too_short',
      [`a${'b'.repeat(30)}`]: 'too_long',
      '-dokon': 'invalid',
      'dokon-': 'invalid',
      'do--kon': 'invalid',
      'xn--80ak6aa92e': 'invalid',
      'do kon': 'invalid',
      'do_kon': 'invalid',
      'doʻkon': 'invalid',
      'магазин': 'invalid',
      'dokon.uz': 'invalid',
    };
    for (const [slug, reason] of Object.entries(cases)) {
      assert.equal((await check(token, slug)).body.data.reason, reason, slug);
      const res = await setSlug(token, slug);
      assert.equal(res.status, 400, slug);
      assert.equal(res.body.error.code, `SLUG_${reason.toUpperCase()}`, slug);
    }
    for (const slug of ['abc', 'non-uyi', '7-dokon', `a${'b'.repeat(29)}`]) {
      assert.equal((await check(token, slug)).body.data.available, true, slug);
    }
  });

  it('changing the slug frees the old one; clearing it removes the public page', async () => {
    const a = await registerUser();
    const b = await registerUser();
    const first = freeSlug('birinchi');
    const second = freeSlug('ikkinchi');
    await setSlug(a.token, first);
    await setSlug(a.token, second);
    assert.equal((await check(b.token, first)).body.data.available, true);
    assert.equal((await setSlug(b.token, first)).status, 200);

    assert.equal((await api('GET', `/api/public/shops/${second}`)).status, 200);
    assert.equal((await api('DELETE', '/api/profile/shop-slug', { token: a.token })).status, 200);
    assert.equal((await api('GET', `/api/public/shops/${second}`)).status, 404);
  });

  it('only the owner can set it (a seller cannot); sign-in is required', async () => {
    const owner = await registerUser();
    Object.assign(db().users.find((u) => u.id === owner.user.id), { plan: 'max', plan_expires_at: new Date(Date.now() + 864e5).toISOString() });
    const email = `seller_${randomUUID()}@test.com`;
    assert.equal((await api('POST', '/api/staff', { token: owner.token, body: { full_name: 'Sotuvchi', email, password: PASSWORD } })).status, 201);
    const seller = (await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } })).body.data.token;
    assert.equal((await setSlug(seller, freeSlug())).status, 403);
    assert.equal((await check(seller, freeSlug())).status, 403);

    const slug = freeSlug('egasi');
    assert.equal((await setSlug(owner.token, slug)).status, 200);
    // the seller sees the shop's address in their profile
    assert.equal((await api('GET', '/api/profile', { token: seller })).body.data.user.shop_slug, slug);
    assert.equal((await api('GET', '/api/profile/shop-slug/check?slug=abc')).status, 401);
    assert.equal((await api('PUT', '/api/profile/shop-slug', { body: { slug: 'abc' } })).status, 401);
  });
});

describe('public shop API', () => {
  it('GET /api/public/shops/:slug shows catalog, price and in-stock — never cost or quantity', async () => {
    const owner = await registerUser({ business_name: 'Ochiq Dokon' });
    const slug = freeSlug('ochiq');
    await setSlug(owner.token, slug);
    const non = await createProduct(owner.token, { name: 'Non', category: 'Non mahsulotlari', selling_price: '4000.00', cost_price: '3000.00', initial_quantity: 7 });
    await createProduct(owner.token, { name: 'Sut', category: 'Sut', selling_price: '12000.00', initial_quantity: 0 });
    const archived = await createProduct(owner.token, { name: 'Eski', initial_quantity: 3 });
    assert.equal((await api('DELETE', `/api/products/${archived.id}`, { token: owner.token })).status, 200);

    const res = await api('GET', `/api/public/shops/${slug.toUpperCase()}`); // no token; slug is case-insensitive
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('cache-control'), /max-age=60/);

    const { shop, products, categories } = res.body.data;
    assert.deepEqual(shop, { slug, name: 'Ochiq Dokon', address: null, lat: null, lng: null });
    assert.deepEqual(categories, ['Non mahsulotlari', 'Sut']);
    assert.deepEqual(products.map((p) => [p.name, p.in_stock]), [['Non', true], ['Sut', false]]);
    const item = products.find((p) => p.id === non.id);
    assert.equal(item.price, '4000.00');
    assert.deepEqual(Object.keys(item).sort(), ['category', 'description', 'id', 'image_url', 'in_stock', 'name', 'price', 'unit']);
    const json = JSON.stringify(res.body);
    for (const secret of ['cost_price', 'quantity', 'sku', 'barcode', 'user_id', 'email', 'phone', '3000.00']) {
      assert.ok(!json.includes(secret), `leaks ${secret}`);
    }
  });

  it('shows the map address when the shop has one; stock changes are visible at once', async () => {
    const owner = await registerUser({ business_name: 'Xarita Dokon' });
    const slug = freeSlug('xarita');
    await setSlug(owner.token, slug);
    await api('PATCH', '/api/profile', { token: owner.token, body: { shop_lat: 41.3, shop_lng: 69.25, shop_address: 'Chilonzor 9' } });
    const p = await createProduct(owner.token, { name: 'Choy', initial_quantity: 1 });

    let data = (await api('GET', `/api/public/shops/${slug}`)).body.data;
    assert.deepEqual(data.shop, { slug, name: 'Xarita Dokon', address: 'Chilonzor 9', lat: 41.3, lng: 69.25 });
    assert.equal(data.products[0].in_stock, true);

    const sale = await api('POST', '/api/sales', { token: owner.token, body: { items: [{ product_id: p.id, quantity: 1 }], payment_method: 'cash' } });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    data = (await api('GET', `/api/public/shops/${slug}`)).body.data;
    assert.equal(data.products[0].in_stock, false);
  });

  it('unknown slugs, reserved names and junk are 404; writes are not allowed', async () => {
    for (const slug of ['no-such-shop-here', 'admin', 'x', '%20', 'a'.repeat(64)]) {
      assert.equal((await api('GET', `/api/public/shops/${slug}`)).status, 404, slug);
    }
    assert.equal((await api('GET', `/api/public/shops/${'a'.repeat(65)}`)).status, 400);
    assert.equal((await api('POST', '/api/public/shops/abc', { body: {} })).status, 404);
  });
});
