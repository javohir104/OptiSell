/**
 * Click and Payme callbacks, step by step as the providers' sandboxes check them.
 *
 * Payme: developer.help.paycom.uz/pesochnitsa — "Неверные данные" (auth, amount, account),
 *   scenario 1 (create + cancel an unconfirmed transaction), scenario 2 (create + perform + cancel a
 *   confirmed one); CreateTransaction / PerformTransaction / CancelTransaction are sent twice.
 * Click: SHOP API Prepare (action=0) / Complete (action=1) and its error codes -1..-9.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

process.env.PAYMENTS_ENABLED = 'true';
process.env.CLICK_SERVICE_ID = '111';
process.env.CLICK_MERCHANT_ID = '222';
process.env.CLICK_SECRET_KEY = 'click-secret-for-tests';
process.env.PAYME_MERCHANT_ID = 'payme-merchant';
process.env.PAYME_KEY = 'payme-key-for-tests';

const { api, db, registerUser, startServer, stopServer } = await import('./helpers.js');

before(startServer);
after(stopServer);

const MAX_1M = 99_000; // so'm, Max for 1 month (config/plans.js)

async function order(provider, plan = 'max') {
  const { token, user } = await registerUser();
  const res = await api('POST', '/api/billing/checkout', { token, body: { plan, months: 1, provider } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token, user, payment: res.body.data.payment };
}

const subscription = async (token) => (await api('GET', '/api/billing/subscription', { token })).body.data;
const paymentStatus = (id) => db().payments.find((p) => p.id === id).status;

/* ------------------------------------------------------------------ Payme */

const auth = (key = 'payme-key-for-tests') => ({ authorization: `Basic ${Buffer.from(`Paycom:${key}`).toString('base64')}` });
const rpc = (method, params, headers = auth()) =>
  api('POST', '/api/payments/payme', { headers, body: { jsonrpc: '2.0', id: 7, method, params } });

describe('Payme sandbox: invalid data', () => {
  it('wrong authorization: -32504 (wrong key, other login, no header)', async () => {
    const { payment } = await order('payme');
    const params = { amount: MAX_1M * 100, account: { order_id: String(payment.order_no) } };
    for (const headers of [auth('wrong'), { authorization: `Basic ${Buffer.from('Other:payme-key-for-tests').toString('base64')}` }, {}]) {
      const res = await rpc('CheckPerformTransaction', params, headers);
      assert.equal(res.status, 200);
      assert.equal(res.body.error.code, -32504);
      assert.equal(res.body.id, 7);
    }
  });

  it('wrong amount: -31001 from CheckPerformTransaction and CreateTransaction', async () => {
    const { payment } = await order('payme');
    const account = { order_id: String(payment.order_no) };
    for (const amount of [MAX_1M * 100 - 1, MAX_1M, 0]) {
      assert.equal((await rpc('CheckPerformTransaction', { amount, account })).body.error.code, -31001);
      assert.equal((await rpc('CreateTransaction', { id: randomUUID(), time: Date.now(), amount, account })).body.error.code, -31001);
    }
  });

  it('nonexistent account: -31050..-31099 with data = "order_id"', async () => {
    for (const account of [{ order_id: '999999999' }, { order_id: 'abc' }, {}]) {
      for (const method of ['CheckPerformTransaction', 'CreateTransaction']) {
        const { error } = (await rpc(method, { id: randomUUID(), time: Date.now(), amount: 100, account })).body;
        assert.ok(error.code <= -31050 && error.code >= -31099, `${method} ${JSON.stringify(account)}: ${error.code}`);
        assert.equal(error.data, 'order_id');
        assert.ok(error.message.ru && error.message.uz && error.message.en);
      }
    }
  });

  it('protocol errors: -32700 broken JSON, -32300 not POST, -32600 bad request, -32601 unknown method', async () => {
    const broken = await api('POST', '/api/payments/payme', { headers: auth(), rawBody: '{"jsonrpc":"2.0",' });
    assert.equal(broken.status, 200);
    assert.equal(broken.body.error.code, -32700);

    const get = await api('GET', '/api/payments/payme', { headers: auth() });
    assert.equal(get.status, 200);
    assert.equal(get.body.error.code, -32300);

    for (const body of [{ jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: 1, method: 5 }, { jsonrpc: '2.0', id: 1, method: 'CheckTransaction', params: 'x' }]) {
      assert.equal((await api('POST', '/api/payments/payme', { headers: auth(), body })).body.error.code, -32600);
    }
    const unknown = await rpc('ChangeEverything', {});
    assert.equal(unknown.body.error.code, -32601);
    assert.equal(unknown.body.error.data, 'ChangeEverything');
  });

  it('unknown transaction: -31003 from Perform, Cancel and Check', async () => {
    for (const method of ['PerformTransaction', 'CancelTransaction', 'CheckTransaction']) {
      assert.equal((await rpc(method, { id: 'no-such-txn', reason: 1 })).body.error.code, -31003, method);
    }
  });
});

describe('Payme sandbox: scenario 1 — create and cancel an unconfirmed transaction', () => {
  it('passes every step; repeated requests give the same answer', async () => {
    const { token, payment } = await order('payme');
    const account = { order_id: String(payment.order_no) };
    const amount = MAX_1M * 100;
    const txn = randomUUID().replace(/-/g, '').slice(0, 24); // Payme ids are 24 hex chars
    const time = Date.now();

    assert.deepEqual((await rpc('CheckPerformTransaction', { amount, account })).body.result, { allow: true });

    const created = await rpc('CreateTransaction', { id: txn, time, amount, account });
    assert.deepEqual(created.body.result, { create_time: time, transaction: payment.id, state: 1 });
    assert.deepEqual((await rpc('CreateTransaction', { id: txn, time, amount, account })).body.result, created.body.result);

    // a NEW transaction while the order waits for payment: -31008
    assert.equal((await rpc('CreateTransaction', { id: randomUUID(), time: Date.now(), amount, account })).body.error.code, -31008);

    const check = (await rpc('CheckTransaction', { id: txn })).body.result;
    assert.deepEqual(check, { create_time: time, perform_time: 0, cancel_time: 0, transaction: payment.id, state: 1, reason: null });

    const cancelled = (await rpc('CancelTransaction', { id: txn, reason: 3 })).body.result;
    assert.equal(cancelled.state, -1);
    assert.ok(cancelled.cancel_time > 0);
    assert.deepEqual((await rpc('CancelTransaction', { id: txn, reason: 3 })).body.result, cancelled);

    const after = (await rpc('CheckTransaction', { id: txn })).body.result;
    assert.equal(after.state, -1);
    assert.equal(after.reason, 3);
    assert.equal(after.cancel_time, cancelled.cancel_time);

    // a cancelled transaction cannot be performed; the order is closed; the plan did not change
    assert.equal((await rpc('PerformTransaction', { id: txn })).body.error.code, -31008);
    assert.ok((await rpc('CheckPerformTransaction', { amount, account })).body.error.code <= -31050);
    assert.equal(paymentStatus(payment.id), 'cancelled');
    assert.equal((await subscription(token)).plan, 'pro'); // still the sign-up trial
  });
});

describe('Payme sandbox: scenario 2 — create, perform and cancel a confirmed transaction', () => {
  it('perform activates Max; cancel after perform is a refund (state -2) that takes the plan and points back', async () => {
    const { token, user, payment } = await order('payme');
    const account = { order_id: String(payment.order_no) };
    const amount = MAX_1M * 100;
    const txn = randomUUID().replace(/-/g, '').slice(0, 24);
    const pointsBefore = db().points_ledger.filter((r) => r.user_id === user.id).reduce((s, r) => s + r.points, 0);
    const trialEnd = (await subscription(token)).expires_at;

    assert.deepEqual((await rpc('CheckPerformTransaction', { amount, account })).body.result, { allow: true });
    await rpc('CreateTransaction', { id: txn, time: Date.now(), amount, account });

    const performed = (await rpc('PerformTransaction', { id: txn })).body.result;
    assert.equal(performed.state, 2);
    assert.equal(performed.transaction, payment.id);
    assert.deepEqual((await rpc('PerformTransaction', { id: txn })).body.result, performed);
    assert.equal((await rpc('CheckTransaction', { id: txn })).body.result.state, 2);

    const paid = await subscription(token);
    assert.equal(paid.plan, 'max');
    assert.equal(paymentStatus(payment.id), 'paid');
    const pointsPaid = db().points_ledger.filter((r) => r.user_id === user.id).reduce((s, r) => s + r.points, 0);
    assert.equal(pointsPaid, pointsBefore + 50);

    // an order that is paid cannot be paid again
    assert.equal((await rpc('CheckPerformTransaction', { amount, account })).body.error.code, -31052);

    const refund = (await rpc('CancelTransaction', { id: txn, reason: 5 })).body.result;
    assert.equal(refund.state, -2);
    assert.deepEqual((await rpc('CancelTransaction', { id: txn, reason: 5 })).body.result, refund);
    const checked = (await rpc('CheckTransaction', { id: txn })).body.result;
    assert.deepEqual([checked.state, checked.reason, checked.perform_time], [-2, 5, performed.perform_time]);

    assert.equal(paymentStatus(payment.id), 'refunded');
    const after = await subscription(token);
    assert.notEqual(after.plan, 'max', 'the refunded month is taken back');
    assert.ok(!after.expires_at || after.expires_at <= trialEnd);
    const pointsAfter = db().points_ledger.filter((r) => r.user_id === user.id).reduce((s, r) => s + r.points, 0);
    assert.equal(pointsAfter, pointsBefore, 'bonus points of the refunded payment are taken back');
  });

  it('a transaction not performed within 12 hours is cancelled with reason 4', async () => {
    const { payment } = await order('payme');
    const account = { order_id: String(payment.order_no) };
    const txn = randomUUID();
    const old = Date.now() - 13 * 3_600_000;
    await rpc('CreateTransaction', { id: txn, time: old, amount: MAX_1M * 100, account });
    assert.equal((await rpc('PerformTransaction', { id: txn })).body.error.code, -31008);
    const check = (await rpc('CheckTransaction', { id: txn })).body.result;
    assert.deepEqual([check.state, check.reason], [-1, 4]);
    assert.equal(paymentStatus(payment.id), 'cancelled');
  });

  it('GetStatement lists transactions created in the period', async () => {
    const from = Date.now() - 1000;
    const { payment } = await order('payme');
    const txn = randomUUID();
    await rpc('CreateTransaction', { id: txn, time: Date.now(), amount: MAX_1M * 100, account: { order_id: String(payment.order_no) } });
    const list = (await rpc('GetStatement', { from, to: Date.now() + 1000 })).body.result.transactions;
    const row = list.find((t) => t.id === txn);
    assert.ok(row);
    assert.deepEqual([row.amount, row.account, row.state, row.transaction], [MAX_1M * 100, { order_id: String(payment.order_no) }, 1, payment.id]);
    assert.equal((await rpc('GetStatement', { from: 0, to: 1 })).body.result.transactions.length, 0);
  });
});

/* ------------------------------------------------------------------ Click */

const SECRET = 'click-secret-for-tests';
const sign = (b) =>
  createHash('md5')
    .update(`${b.click_trans_id}${b.service_id}${SECRET}${b.merchant_trans_id}${b.merchant_prepare_id ?? ''}${b.amount}${b.action}${b.sign_time}`)
    .digest('hex');
const click = (b, { signed = true } = {}) =>
  api('POST', `/api/payments/click/${Number(b.action) === 1 ? 'complete' : 'prepare'}`, {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    rawBody: new URLSearchParams(Object.entries(signed ? { ...b, sign_string: sign(b) } : b).map(([k, v]) => [k, String(v)])).toString(),
  });

let clickTxn = 900_000;
function base(payment, extra = {}) {
  clickTxn += 1;
  return {
    click_trans_id: clickTxn,
    service_id: 111,
    click_paydoc_id: clickTxn + 5,
    merchant_trans_id: payment.order_no,
    amount: `${MAX_1M}.00`,
    error: 0,
    error_note: 'Success',
    sign_time: '2026-11-29 12:00:00',
    ...extra,
  };
}

describe('Click SHOP API: Prepare / Complete', () => {
  it('happy path: Prepare -> Complete activates the plan; repeat Complete is -4', async () => {
    const { token, payment } = await order('click');
    const b = base(payment);
    const prep = await click({ ...b, action: 0 });
    assert.equal(prep.status, 200);
    assert.deepEqual(prep.body, {
      click_trans_id: b.click_trans_id,
      merchant_trans_id: String(payment.order_no),
      merchant_prepare_id: payment.order_no,
      error: 0,
      error_note: 'Success',
    });
    // Click may repeat Prepare: same answer
    assert.equal((await click({ ...b, action: 0 })).body.error, 0);

    const comp = await click({ ...b, action: 1, merchant_prepare_id: prep.body.merchant_prepare_id });
    assert.deepEqual(comp.body, {
      click_trans_id: b.click_trans_id,
      merchant_trans_id: String(payment.order_no),
      merchant_confirm_id: payment.order_no,
      error: 0,
      error_note: 'Success',
    });
    assert.equal((await click({ ...b, action: 1, merchant_prepare_id: payment.order_no })).body.error, -4);
    assert.equal((await click({ ...b, action: 0 })).body.error, -4); // prepare after paid
    assert.equal((await subscription(token)).plan, 'max');
    assert.equal(paymentStatus(payment.id), 'paid');
  });

  it('-1 wrong signature, -2 wrong amount, -3 wrong action, -5 unknown order, -8 missing fields / wrong service', async () => {
    const { payment } = await order('click');
    const b = base(payment);
    assert.equal((await click({ ...b, action: 0, sign_string: 'deadbeef' }, { signed: false })).body.error, -1);
    // signature from another secret
    const foreign = createHash('md5').update(`${b.click_trans_id}${b.service_id}other${b.merchant_trans_id}${b.amount}0${b.sign_time}`).digest('hex');
    assert.equal((await click({ ...b, action: 0, sign_string: foreign }, { signed: false })).body.error, -1);
    assert.equal((await click({ ...b, action: 0, amount: '98999.99' })).body.error, -2);
    assert.equal((await click({ ...b, action: 1, merchant_prepare_id: payment.order_no })).body.error, -6); // no Prepare yet
    const wrongAction = await api('POST', '/api/payments/click/prepare', {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      rawBody: new URLSearchParams({ ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, String(v)])), action: '1', merchant_prepare_id: String(payment.order_no), sign_string: sign({ ...b, action: 1, merchant_prepare_id: payment.order_no }) }).toString(),
    });
    assert.equal(wrongAction.body.error, -3);
    assert.equal((await click({ ...b, action: 0, merchant_trans_id: 987654321 })).body.error, -5);
    assert.equal((await click({ ...b, action: 0, merchant_trans_id: 'abc' })).body.error, -5);
    const { sign_time, ...noTime } = b;
    assert.equal((await click({ ...noTime, action: 0, sign_string: 'x' }, { signed: false })).body.error, -8);
    assert.equal((await click({ ...b, action: 0, service_id: 999 })).body.error, -8);
    assert.equal(paymentStatus(payment.id), 'pending');
  });

  it('-6 Complete for another transaction or a wrong prepare id', async () => {
    const { payment } = await order('click');
    const b = base(payment);
    await click({ ...b, action: 0 });
    assert.equal((await click({ ...b, action: 1, merchant_prepare_id: payment.order_no + 1 })).body.error, -6);
    assert.equal((await click({ ...b, click_trans_id: b.click_trans_id + 1, action: 1, merchant_prepare_id: payment.order_no })).body.error, -6);
    assert.equal(paymentStatus(payment.id), 'pending');
  });

  it('Complete with error < 0 cancels the order (-9); it cannot be paid afterwards', async () => {
    const { token, payment } = await order('click');
    const b = base(payment);
    await click({ ...b, action: 0 });
    const failed = await click({ ...b, action: 1, merchant_prepare_id: payment.order_no, error: -5017, error_note: 'Insufficient funds' });
    assert.equal(failed.body.error, -9);
    assert.equal(paymentStatus(payment.id), 'cancelled');
    assert.equal((await click({ ...b, action: 1, merchant_prepare_id: payment.order_no })).body.error, -9);
    assert.equal((await click({ ...base(payment), action: 0 })).body.error, -9);
    assert.equal((await subscription(token)).plan, 'pro');
  });

  it('a Click order cannot be paid through Payme and the other way round', async () => {
    const { payment } = await order('click');
    const res = await rpc('CheckPerformTransaction', { amount: MAX_1M * 100, account: { order_id: String(payment.order_no) } });
    assert.ok(res.body.error.code <= -31050);
    const p2 = (await order('payme')).payment;
    assert.equal((await click({ ...base(p2), action: 0 })).body.error, -5);
  });
});
