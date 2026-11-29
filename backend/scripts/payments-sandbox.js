/**
 * Rehearse the Payme / Click sandbox against a running OptiSell backend (local or staging),
 * before pressing "Start test" in the providers' cabinets.
 *
 *   node scripts/payments-sandbox.js payme --url https://api.example.uz --email shop@x.uz --password '...'
 *   node scripts/payments-sandbox.js click --url http://localhost:5000 --email shop@x.uz --password '...'
 *
 * Keys come from backend/.env (PAYME_KEY, CLICK_SECRET_KEY, CLICK_SERVICE_ID) or --key / --secret / --service.
 * The server must run with PAYMENTS_ENABLED=true and the same keys.
 *
 * WARNING: the Payme run performs and then refunds a payment, and the Click run pays an order —
 * use a test account, never a real shop.
 */
import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';

const [provider, ...rest] = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const url = (arg('url', 'http://localhost:5000') || '').replace(/\/$/, '');
const email = arg('email');
const password = arg('password');
if (!['payme', 'click'].includes(provider) || !email || !password) {
  console.error('Usage: node scripts/payments-sandbox.js payme|click --url <API> --email <test account> --password <password>');
  process.exit(1);
}

let failures = 0;
function step(name, ok, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? `  — ${detail}` : ''}`);
}

async function call(method, path, { body, headers = {}, raw } = {}) {
  const res = await fetch(url + path, {
    method,
    headers: { ...(raw === undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

async function newOrder(token, plan = 'pro') {
  const res = await call('POST', '/api/billing/checkout', { headers: { authorization: `Bearer ${token}` }, body: { plan, months: 1, provider } });
  if (res.status !== 201) throw new Error(`checkout failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.data.payment;
}

const login = await call('POST', '/api/auth/login', { body: { email, password } });
if (login.status !== 200) {
  console.error(`Login failed (${login.status}): ${JSON.stringify(login.body)}`);
  process.exit(1);
}
const token = login.body.data.token;
console.log(`Signed in as ${email} at ${url}\n`);

if (provider === 'payme') {
  const key = arg('key', process.env.PAYME_KEY);
  if (!key) throw new Error('Set PAYME_KEY in .env or pass --key');
  const auth = (k) => ({ authorization: `Basic ${Buffer.from(`Paycom:${k}`).toString('base64')}` });
  const rpc = async (method, params, k = key) => (await call('POST', '/api/payments/payme', { headers: auth(k), body: { jsonrpc: '2.0', id: Date.now(), method, params } })).body;
  const code = (r) => r?.error?.code;

  console.log('Invalid data');
  const o0 = await newOrder(token);
  const acc0 = { order_id: String(o0.order_no) };
  const sum0 = Math.round(Number(o0.amount) * 100);
  step('wrong authorization -> -32504', code(await rpc('CheckPerformTransaction', { amount: sum0, account: acc0 }, 'wrong-key')) === -32504);
  step('wrong amount -> -31001', code(await rpc('CheckPerformTransaction', { amount: sum0 - 1, account: acc0 })) === -31001);
  const missing = code(await rpc('CheckPerformTransaction', { amount: sum0, account: { order_id: '999999999999' } }));
  step('nonexistent account -> -31050..-31099', missing <= -31050 && missing >= -31099, String(missing));

  console.log('\nScenario 1: create and cancel an unconfirmed transaction');
  const id1 = randomBytes(12).toString('hex');
  step('CheckPerformTransaction allow', (await rpc('CheckPerformTransaction', { amount: sum0, account: acc0 })).result?.allow === true);
  const c1 = await rpc('CreateTransaction', { id: id1, time: Date.now(), amount: sum0, account: acc0 });
  step('CreateTransaction state 1', c1.result?.state === 1, JSON.stringify(c1.error ?? ''));
  step('CreateTransaction repeat = same answer', JSON.stringify((await rpc('CreateTransaction', { id: id1, time: c1.result?.create_time, amount: sum0, account: acc0 })).result) === JSON.stringify(c1.result));
  step('new transaction for a waiting order -> -31008', code(await rpc('CreateTransaction', { id: randomBytes(12).toString('hex'), time: Date.now(), amount: sum0, account: acc0 })) === -31008);
  step('CheckTransaction state 1', (await rpc('CheckTransaction', { id: id1 })).result?.state === 1);
  const x1 = await rpc('CancelTransaction', { id: id1, reason: 3 });
  step('CancelTransaction state -1', x1.result?.state === -1);
  step('CancelTransaction repeat = same answer', JSON.stringify((await rpc('CancelTransaction', { id: id1, reason: 3 })).result) === JSON.stringify(x1.result));
  step('CheckTransaction state -1', (await rpc('CheckTransaction', { id: id1 })).result?.state === -1);

  console.log('\nScenario 2: create, perform and cancel a confirmed transaction (a refund)');
  const o2 = await newOrder(token);
  const acc2 = { order_id: String(o2.order_no) };
  const sum2 = Math.round(Number(o2.amount) * 100);
  const id2 = randomBytes(12).toString('hex');
  await rpc('CreateTransaction', { id: id2, time: Date.now(), amount: sum2, account: acc2 });
  const p2 = await rpc('PerformTransaction', { id: id2 });
  step('PerformTransaction state 2', p2.result?.state === 2, JSON.stringify(p2.error ?? ''));
  step('PerformTransaction repeat = same answer', JSON.stringify((await rpc('PerformTransaction', { id: id2 })).result) === JSON.stringify(p2.result));
  step('CheckTransaction state 2', (await rpc('CheckTransaction', { id: id2 })).result?.state === 2);
  const x2 = await rpc('CancelTransaction', { id: id2, reason: 5 });
  step('CancelTransaction state -2', x2.result?.state === -2);
  step('CancelTransaction repeat = same answer', JSON.stringify((await rpc('CancelTransaction', { id: id2, reason: 5 })).result) === JSON.stringify(x2.result));
  const st = await rpc('GetStatement', { from: Date.now() - 3_600_000, to: Date.now() + 60_000 });
  step('GetStatement lists both transactions', [id1, id2].every((id) => st.result?.transactions?.some((t) => t.id === id)));
} else {
  const secret = arg('secret', process.env.CLICK_SECRET_KEY);
  const service = arg('service', process.env.CLICK_SERVICE_ID);
  if (!secret || !service) throw new Error('Set CLICK_SECRET_KEY and CLICK_SERVICE_ID in .env or pass --secret / --service');
  const sign = (b) => createHash('md5').update(`${b.click_trans_id}${b.service_id}${secret}${b.merchant_trans_id}${b.merchant_prepare_id ?? ''}${b.amount}${b.action}${b.sign_time}`).digest('hex');
  const send = async (b, signed = true) => {
    const body = signed ? { ...b, sign_string: sign(b) } : b;
    const path = `/api/payments/click/${Number(b.action) === 1 ? 'complete' : 'prepare'}`;
    return (await call('POST', path, { headers: { 'content-type': 'application/x-www-form-urlencoded' }, raw: new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString() })).body;
  };
  const o = await newOrder(token);
  const b = {
    click_trans_id: Date.now(), service_id: service, click_paydoc_id: Date.now(), merchant_trans_id: o.order_no,
    amount: Number(o.amount).toFixed(2), error: 0, error_note: 'Success', sign_time: new Date().toISOString().slice(0, 19).replace('T', ' '),
  };
  step('wrong signature -> -1', (await send({ ...b, action: 0, sign_string: 'bad' }, false)).error === -1);
  step('wrong amount -> -2', (await send({ ...b, action: 0, amount: (Number(o.amount) - 1).toFixed(2) })).error === -2);
  step('unknown order -> -5', (await send({ ...b, action: 0, merchant_trans_id: 999999999999 })).error === -5);
  step('Complete before Prepare -> -6', (await send({ ...b, action: 1, merchant_prepare_id: o.order_no })).error === -6);
  const prep = await send({ ...b, action: 0 });
  step('Prepare -> 0', prep.error === 0, JSON.stringify(prep));
  const comp = await send({ ...b, action: 1, merchant_prepare_id: prep.merchant_prepare_id });
  step('Complete -> 0', comp.error === 0, JSON.stringify(comp));
  step('Complete again -> -4 (already paid)', (await send({ ...b, action: 1, merchant_prepare_id: prep.merchant_prepare_id })).error === -4);
  const o2 = await newOrder(token);
  const b2 = { ...b, click_trans_id: b.click_trans_id + 1, merchant_trans_id: o2.order_no };
  await send({ ...b2, action: 0 });
  step('Complete with error<0 -> -9 (cancelled)', (await send({ ...b2, action: 1, merchant_prepare_id: o2.order_no, error: -5017 })).error === -9);
}

console.log(`\n${failures ? `${failures} step(s) FAILED` : 'All steps passed'}`);
process.exitCode = failures ? 1 : 0;
