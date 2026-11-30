import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { api, db, registerUser, startServer, stopServer } from './helpers.js';

before(startServer);
after(stopServer);

describe('onboarding demo products', () => {
  it('adds the demo products once, then removes (archives) them', async () => {
    const { token, user } = await registerUser();

    const first = await api('POST', '/api/onboarding/demo', { token });
    assert.equal(first.status, 201);
    assert.equal(first.body.data.added, 8);
    assert.equal(first.body.data.demo_products, 8);

    const again = await api('POST', '/api/onboarding/demo', { token });
    assert.equal(again.body.data.added, 0, 'idempotent');

    const products = db().products.filter((p) => p.user_id === user.id && p.is_active);
    assert.equal(products.length, 8);
    assert.ok(products.every((p) => p.sku.startsWith('DEMO-')));
    assert.equal(db().sales.filter((s) => s.user_id === user.id).length, 0, 'no fake sales');

    const removed = await api('DELETE', '/api/onboarding/demo', { token });
    assert.equal(removed.body.data.removed, 8);
    assert.equal((await api('GET', '/api/onboarding/demo', { token })).body.data.demo_products, 0);
  });

  it('requires sign-in', async () => {
    assert.equal((await api('POST', '/api/onboarding/demo')).status, 401);
  });
});
