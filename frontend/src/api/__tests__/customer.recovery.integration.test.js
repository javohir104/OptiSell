/**
 * Phase 3.2 against the REAL backend: the recovery rules (customerRecovery.js) with the real
 * customers API (field names, created_at, DUPLICATE_PHONE) behind a proxy that loses answers.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startBackend } from '../../test/backend';
import { decideRecovery, findCustomerMatches, makePendingCustomer } from '../../utils/customerRecovery';

let be; let customersApi; let tokenStorage;

beforeAll(async () => {
  be = await startBackend();
  const axiosMod = await import('../axios');
  tokenStorage = axiosMod.tokenStorage;
  axiosMod.default.defaults.baseURL = be.url;
  ({ customersApi } = await import('../customers.api'));
});
afterAll(() => be.stop());
beforeEach(() => { be.proxy.mode = 'pass'; be.proxy.customerMode = 'pass'; });

async function shop() {
  const { token, user } = await be.registerUser(); // new accounts get the Pro trial (customers enabled)
  tokenStorage.set(token);
  return { token, user };
}
const countNamed = async (name) => (await customersApi.list()).items.filter((c) => c.name === name).length;

describe('customer recovery with the real backend', () => {
  it('answer lost after the server saved the customer: lookup finds it, no second customer', async () => {
    await shop();
    const before = (await customersApi.list()).items;
    const pending = makePendingCustomer({ name: 'Ali Valiyev', phone: '' }, before);
    be.proxy.customerMode = 'lose-response';
    const err = await customersApi.create({ name: 'Ali Valiyev' }).catch((e) => e);
    expect(err.response).toBeUndefined(); // no answer
    be.proxy.customerMode = 'pass';
    const decision = decideRecovery((await customersApi.list()).items, pending);
    expect(decision.action).toBe('reuse');
    expect(await countNamed('Ali Valiyev')).toBe(1);
  });

  it('server never got it (503 from the gateway): lookup finds nothing -> one create', async () => {
    await shop();
    const pending = makePendingCustomer({ name: 'Vali' }, (await customersApi.list()).items);
    be.proxy.customerMode = '503';
    await customersApi.create({ name: 'Vali' }).catch(() => {});
    be.proxy.customerMode = 'pass';
    expect(decideRecovery((await customersApi.list()).items, pending).action).toBe('create');
    await customersApi.create({ name: 'Vali' });
    expect(await countNamed('Vali')).toBe(1);
  });

  it('phone: lost answer -> matched by digits even with different formatting', async () => {
    await shop();
    const pending = makePendingCustomer({ name: 'Sardor', phone: '+998 (90) 555-44-33' }, (await customersApi.list()).items);
    be.proxy.customerMode = 'lose-response';
    await customersApi.create({ name: 'Sardor', phone: '+998 (90) 555-44-33' }).catch(() => {});
    be.proxy.customerMode = 'pass';
    const d = decideRecovery((await customersApi.list()).items, { ...pending, phone: '998905554433' });
    expect(d.action).toBe('reuse');
  });

  it('real 409 DUPLICATE_PHONE is returned for an existing phone and the existing customer is found', async () => {
    await shop();
    const existing = await customersApi.create({ name: 'Old', phone: '+998 90 111 22 33' });
    const err = await customersApi.create({ name: 'New', phone: '998901112233' }).catch((e) => e);
    expect(err.response.status).toBe(409);
    expect(err.response.data.error.code).toBe('DUPLICATE_PHONE');
    const same = findCustomerMatches((await customersApi.list()).items, { name: 'New', phone: '998901112233', startedAt: new Date(0).toISOString(), knownIds: null });
    expect(same.map((c) => c.id)).toEqual([existing.id]);
  });
});
