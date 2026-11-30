import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const ADMIN_EMAIL = `admin_${randomUUID().slice(0, 8)}@test.com`;
const ADMIN_PASSWORD = 'Admin-pass-for-tests-1';
process.env.ADMIN_EMAIL = ADMIN_EMAIL;
process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
process.env.PAYMENTS_TEST_MODE = 'true';
process.env.PAYMENTS_ENABLED = 'true';

const { api, db, registerUser, startServer, stopServer, PASSWORD } = await import('./helpers.js');
const { ensureEnvAdmin } = await import('../src/services/adminAuth.service.js');

let adminToken;

before(async () => {
  await startServer();
  await ensureEnvAdmin();
  // The admin signs in on the normal login endpoint, like every user.
  const res = await api('POST', '/api/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.user.role, 'admin');
  adminToken = res.body.data.token;
});
after(stopServer);

describe('admin panel access', () => {
  it('creates the admin account from .env with role admin', async () => {
    const admin = db().users.find((u) => u.email === ADMIN_EMAIL);
    assert.equal(admin.role, 'admin');
    assert.equal(admin.is_test_account, true);
  });

  it('refuses admin endpoints without a token', async () => {
    for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/payments', '/api/admin/auth/me']) {
      const res = await api('GET', path);
      assert.equal(res.status, 401, path);
    }
  });

  it('new users get role "user" and see it in /auth/me', async () => {
    const { token, user } = await registerUser();
    assert.equal(user.role, 'user');
    const me = await api('GET', '/api/auth/me', { token });
    assert.equal(me.body.data.user.role, 'user');
  });

  it('a normal user token gets 403 on every admin endpoint', async () => {
    const { token, user } = await registerUser();
    const calls = [
      ['GET', '/api/admin/auth/me'],
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/chart'],
      ['GET', '/api/admin/traffic'],
      ['GET', '/api/admin/active-users'],
      ['GET', '/api/admin/users'],
      ['GET', `/api/admin/users/${user.id}`],
      ['PATCH', `/api/admin/users/${user.id}`, { is_test_account: true }],
      ['GET', '/api/admin/payments'],
      ['GET', '/api/admin/audit-log'],
    ];
    for (const [method, path, body] of calls) {
      const res = await api(method, path, { token, body });
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.error.code, 'ADMIN_ONLY');
    }
  });

  it('the old separate admin login endpoint is gone', async () => {
    const res = await api('POST', '/api/admin/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    assert.notEqual(res.status, 200);
    assert.equal(res.body.data, undefined);
  });

  it('the admin also uses the normal user pages with the same token', async () => {
    const res = await api('GET', '/api/products', { token: adminToken });
    assert.equal(res.status, 200);
  });

  it('a user cannot make themselves admin through the API', async () => {
    const { token, user } = await registerUser();
    await api('PATCH', '/api/profile', { token, body: { role: 'admin' } });
    const res = await api('PATCH', `/api/admin/users/${user.id}`, { token, body: { is_test_account: true } });
    assert.equal(res.status, 403);
    assert.equal(db().users.find((u) => u.id === user.id).role, 'user');
  });

  it('admin PATCH accepts only is_test_account', async () => {
    const { user } = await registerUser();
    const bad = await api('PATCH', `/api/admin/users/${user.id}`, { token: adminToken, body: { role: 'admin' } });
    assert.equal(bad.status, 400);
    const ok = await api('PATCH', `/api/admin/users/${user.id}`, { token: adminToken, body: { is_test_account: true } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.is_test_account, true);
    assert.equal(ok.body.data.role, 'user');
  });

  it('revoking the role locks the admin out on the next request', async () => {
    db().users.find((u) => u.email === ADMIN_EMAIL).role = 'user';
    const res = await api('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(res.status, 403);
    await ensureEnvAdmin();
    const again = await api('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(again.status, 200);
  });
});

describe('admin statistics', () => {
  it('counts real users and keeps test payments out of revenue', async () => {
    const { token, user } = await registerUser();
    const checkout = await api('POST', '/api/billing/checkout', { token, body: { plan: 'max', months: 1, provider: 'test' } });
    assert.equal(checkout.status, 201, JSON.stringify(checkout.body));

    const ov = await api('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(ov.status, 200);
    assert.ok(ov.body.data.users.total >= 1);

    const pays = await api('GET', `/api/admin/payments?user_id=${user.id}`, { token: adminToken });
    assert.equal(pays.status, 200);
    assert.equal(pays.body.data[0].is_test, true);
    assert.equal(pays.body.data[0].is_real_revenue, false);
    assert.equal(JSON.stringify(pays.body).includes('password_hash'), false);
  });

  it('lists users without secrets and serves the other screens', async () => {
    const list = await api('GET', '/api/admin/users?limit=5', { token: adminToken });
    assert.equal(list.status, 200);
    assert.equal(JSON.stringify(list.body).includes('password'), false);
    for (const path of ['/api/admin/chart?interval=week', '/api/admin/traffic', '/api/admin/active-users', '/api/admin/audit-log']) {
      const res = await api('GET', path, { token: adminToken });
      assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body)}`);
    }
  });

  it('records page views from the app', async () => {
    const visitor = randomUUID();
    const res = await api('POST', '/api/track/pageview', {
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      body: { visitor_id: visitor, session_id: randomUUID(), path: '/dashboard?secret=1' },
    });
    assert.equal(res.status, 202);
    assert.equal(res.body.data.recorded, true);
    assert.equal(db().page_views.find((v) => v.visitor_id === visitor).path, '/dashboard');
  });
});

describe('superadmin shop management, MRR, monitoring and backups', () => {
  it('blocks and unblocks a shop owner and their staff, writing audit logs', async () => {
    const { token: ownerToken, user: owner, email } = await registerUser({ business_name: 'Baraka Market' });
    // Upgrade owner to max so they can create a staff seller
    const up = await api('POST', `/api/admin/users/${owner.id}/plan`, {
      token: adminToken,
      body: { plan: 'max', months: 1, note: 'Test max' },
    });
    assert.equal(up.status, 200);
    assert.equal(up.body.data.plan, 'max');

    const staffEmail = `staff_${randomUUID().slice(0, 8)}@test.com`;
    const staffRes = await api('POST', '/api/staff', {
      token: ownerToken,
      body: { email: staffEmail, password: PASSWORD, full_name: 'Sotuvchi Ali' },
    });
    assert.equal(staffRes.status, 201, JSON.stringify(staffRes.body));

    const staffLogin1 = await api('POST', '/api/auth/login', { body: { email: staffEmail, password: PASSWORD } });
    assert.equal(staffLogin1.status, 200);
    const staffToken = staffLogin1.body.data.token;

    // Block the shop
    const blocked = await api('PATCH', `/api/admin/users/${owner.id}`, {
      token: adminToken,
      body: { is_active: false, block_reason: 'To’lov kechikdi' },
    });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.body.data.is_active, false);
    assert.equal(blocked.body.data.blocked_reason, 'To’lov kechikdi');

    // Owner and staff cannot access API or log in while blocked
    const ownerMe = await api('GET', '/api/auth/me', { token: ownerToken });
    assert.equal(ownerMe.status, 401);
    const staffMe = await api('GET', '/api/auth/me', { token: staffToken });
    assert.equal(staffMe.status, 401);

    const ownerLoginBlocked = await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(ownerLoginBlocked.status, 403);
    assert.equal(ownerLoginBlocked.body.error.code, 'ACCOUNT_DISABLED');

    const staffLoginBlocked = await api('POST', '/api/auth/login', { body: { email: staffEmail, password: PASSWORD } });
    assert.equal(staffLoginBlocked.status, 403);

    // Filter blocked shops
    const blockedList = await api('GET', '/api/admin/users?status=blocked', { token: adminToken });
    assert.equal(blockedList.status, 200);
    assert.ok(blockedList.body.data.some((u) => u.id === owner.id));

    // Unblock the shop
    const unblocked = await api('PATCH', `/api/admin/users/${owner.id}`, {
      token: adminToken,
      body: { is_active: true },
    });
    assert.equal(unblocked.status, 200);
    assert.equal(unblocked.body.data.is_active, true);

    const ownerLoginOk = await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(ownerLoginOk.status, 200);

    // Audit log filtering
    const auditRes = await api('GET', '/api/admin/audit-log?action=user.block', { token: adminToken });
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.body.data.some((l) => l.target_id === owner.id && l.action === 'user.block'));
  });

  it('extends and switches shop plans and computes MRR from real paid subscriptions', async () => {
    const { user } = await registerUser({ business_name: 'MRR Shop' });
    // Simulate a confirmed real Click payment (3 months Pro for 132,000 UZS -> 44,000 MRR)
    const nowIso = new Date().toISOString();
    const expIso = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const userRow = db().users.find((u) => u.id === user.id);
    userRow.plan = 'pro';
    userRow.plan_expires_at = expIso;
    db().payments.push({
      id: randomUUID(),
      order_no: 99991,
      user_id: user.id,
      plan: 'pro',
      months: 3,
      amount: '132000.00',
      provider: 'click',
      status: 'paid',
      provider_txn_id: 'click-real-1',
      created_at: nowIso,
      paid_at: nowIso,
    });

    const ov = await api('GET', '/api/admin/overview', { token: adminToken });
    assert.equal(ov.status, 200);
    assert.ok(ov.body.data.shops.total >= 1);
    assert.ok(ov.body.data.mrr.amount >= 44000);
    assert.ok(ov.body.data.mrr.paying_shops >= 1);
    assert.equal(ov.body.data.mrr.arr, ov.body.data.mrr.amount * 12);

    // Extend same plan by 2 months -> keeps extending from current expiry
    const ext = await api('POST', `/api/admin/users/${user.id}/plan`, {
      token: adminToken,
      body: { plan: 'pro', months: 2, note: 'Bonus 2 oy' },
    });
    assert.equal(ext.status, 200);
    assert.ok(new Date(ext.body.data.plan_expires_at) > new Date(expIso));

    // Downgrade to free -> clears expiry
    const freeRes = await api('POST', `/api/admin/users/${user.id}/plan`, {
      token: adminToken,
      body: { plan: 'free' },
    });
    assert.equal(freeRes.status, 200);
    assert.equal(freeRes.body.data.plan, 'free');
    assert.equal(freeRes.body.data.plan_expires_at, null);
  });

  it('serves monitoring overview, manual uptime checks, and backup verify/restore', async () => {
    const { user } = await registerUser({ business_name: 'Backup Shop' });

    const mon = await api('GET', '/api/admin/monitoring', { token: adminToken });
    assert.equal(mon.status, 200);
    assert.equal(mon.body.data.status, 'ok');
    assert.equal(typeof mon.body.data.uptime_percent, 'number');
    assert.equal(mon.body.data.sentry.configured, false);

    const check = await api('POST', '/api/admin/monitoring/check', { token: adminToken });
    assert.equal(check.status, 200);
    assert.equal(check.body.data.check.source, 'manual');

    // Download JSON backup
    const dl = await api('GET', '/api/admin/backups/download', { token: adminToken });
    assert.equal(dl.status, 200);
    const snapshot = dl.body;
    assert.ok(Array.isArray(snapshot.collections.users));
    const expectedUsers = snapshot.collections.users.length;

    // Dry-run verify valid backup
    const verifyOk = await api('POST', '/api/admin/backups/verify', { token: adminToken, body: snapshot });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.body.data.ok, true);
    assert.equal(verifyOk.body.data.collections.users, expectedUsers);

    // Dry-run verify invalid backup
    const verifyBad = await api('POST', '/api/admin/backups/verify', {
      token: adminToken,
      body: { collections: { users: [{ no_id: true }] } },
    });
    assert.equal(verifyBad.status, 200);
    assert.equal(verifyBad.body.data.ok, false);
    assert.ok(verifyBad.body.data.errors.length > 0);

    // Mutate DB (remove the shop) and verify that restore brings it back
    db().users = db().users.filter((u) => u.id !== user.id);
    assert.equal(db().users.some((u) => u.id === user.id), false);

    const restored = await api('POST', '/api/admin/backups/restore', { token: adminToken, body: snapshot });
    assert.equal(restored.status, 200);
    assert.equal(db().users.some((u) => u.id === user.id), true);
  });
});
