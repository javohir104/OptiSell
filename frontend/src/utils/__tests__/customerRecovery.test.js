import { beforeEach, describe, expect, it } from 'vitest';
import { CLOCK_SKEW_MS, decideRecovery, findCustomerMatches, makePendingCustomer, phoneDigits, sanitizePending } from '../customerRecovery';
import { loadAttempt, saveAttempt } from '../saleAttempt';

const T0 = Date.parse('2026-11-29T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const old = { id: 'c-old', name: 'Ali', phone: '+998 90 111 22 33', createdAt: iso(T0 - 86_400_000) };

describe('matching an unanswered new customer', () => {
  it('normalizes phone digits', () => {
    expect(phoneDigits('+998 (90) 111-22-33')).toBe('998901112233');
    expect(phoneDigits(null)).toBe('');
  });

  it('with a phone: matches by digits only, whatever the formatting', () => {
    const pending = makePendingCustomer({ name: 'Other name', phone: '998901112233' }, [], T0);
    expect(findCustomerMatches([old, { id: 'c2', name: 'Ali', phone: '+998 90 999 00 00', createdAt: iso(T0) }], pending).map((c) => c.id)).toEqual(['c-old']);
  });

  it('without a phone: same trimmed name, created at/after the attempt, not known before', () => {
    const pending = makePendingCustomer({ name: '  Ali ', phone: '' }, [old], T0);
    const list = [
      old, // same name but existed before
      { id: 'c-new', name: 'Ali', phone: '', createdAt: iso(T0 + 1000) },
      { id: 'c-other', name: 'Alisher', phone: '', createdAt: iso(T0 + 1000) },
      { id: 'c-early', name: 'Ali', phone: '', createdAt: iso(T0 - CLOCK_SKEW_MS - 1000) },
    ];
    expect(findCustomerMatches(list, pending).map((c) => c.id)).toEqual(['c-new']);
  });

  it('decides: reuse exactly one new match', () => {
    const pending = makePendingCustomer({ name: 'Ali' }, [old], T0);
    const fresh = { id: 'c-new', name: 'Ali', phone: '', createdAt: iso(T0 + 500) };
    expect(decideRecovery([old, fresh], pending)).toEqual({ action: 'reuse', customer: fresh });
  });

  it('decides: several matches -> the cashier chooses (no automatic pick)', () => {
    const pending = makePendingCustomer({ name: 'Ali' }, [], T0);
    const a = { id: 'a', name: 'Ali', phone: '', createdAt: iso(T0 + 1) };
    const b = { id: 'b', name: 'Ali', phone: '', createdAt: iso(T0 + 2) };
    expect(decideRecovery([a, b], pending)).toEqual({ action: 'choose', candidates: [a, b] });
  });

  it('decides: a phone match that EXISTED before the attempt is not reused silently', () => {
    const pending = makePendingCustomer({ name: 'Ali', phone: '+998901112233' }, [old], T0);
    expect(decideRecovery([old], pending)).toEqual({ action: 'choose', candidates: [old] });
  });

  it('decides: nothing found -> create', () => {
    const pending = makePendingCustomer({ name: 'Vali' }, [old], T0);
    expect(decideRecovery([old], pending)).toEqual({ action: 'create' });
  });

  it('without a known-customers snapshot only the time window is used', () => {
    const pending = makePendingCustomer({ name: 'Ali' }, [], T0);
    expect(pending.knownIds).toBeNull();
    expect(decideRecovery([old], pending)).toEqual({ action: 'create' }); // old one is outside the window
  });

  it('sanitizes stored data', () => {
    expect(sanitizePending(null)).toBeNull();
    expect(sanitizePending({ name: '  ' , startedAt: iso(T0) })).toBeNull();
    expect(sanitizePending({ name: 'Ali', startedAt: 'yesterday' })).toBeNull();
    expect(sanitizePending({ name: ' Ali ', phone: 5, startedAt: iso(T0), knownIds: ['a', 7] })).toEqual({ name: 'Ali', phone: '', startedAt: iso(T0), knownIds: ['a'] });
  });
});

describe('pending customer is stored with the unfinished sale, per user', () => {
  beforeEach(() => localStorage.clear());
  const base = { key: 'key-00000001', cart: [{ productId: 'p1', quantity: '1', name: 'Non' }], form: { paymentMethod: 'debt' } };

  it('round-trips with the same sale key', () => {
    const pending = makePendingCustomer({ name: 'Ali', phone: '+998 90 111 22 33' }, [old], T0);
    saveAttempt('u1', { ...base, pendingCustomer: pending });
    const a = loadAttempt('u1');
    expect(a.key).toBe('key-00000001');
    expect(a.pendingCustomer).toEqual(pending);
  });

  it('another user never gets it', () => {
    saveAttempt('u1', { ...base, pendingCustomer: makePendingCustomer({ name: 'Ali' }, [], T0) });
    expect(loadAttempt('u2')).toBeNull();
  });

  it('a corrupted pending customer is dropped, the sale is kept', () => {
    saveAttempt('u1', base);
    const raw = JSON.parse(localStorage.getItem('optisell_unfinished_sale:u1'));
    localStorage.setItem('optisell_unfinished_sale:u1', JSON.stringify({ ...raw, pendingCustomer: { name: 42 } }));
    const a = loadAttempt('u1');
    expect(a.key).toBe('key-00000001');
    expect(a.pendingCustomer).toBeNull();
  });
});
