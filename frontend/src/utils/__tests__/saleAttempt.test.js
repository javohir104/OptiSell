import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNFINISHED_TTL_MS, clearAttempt, loadAttempt, saveAttempt } from '../saleAttempt';

const attempt = (key = 'key-00000001') => ({ key, cart: [{ productId: 'p1', quantity: '2', name: 'Non' }], form: { paymentMethod: 'debt', customerId: 'c1' } });

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('unfinished sale storage', () => {
  it('stores and restores the same key and cart for its user', () => {
    saveAttempt('u1', attempt());
    const a = loadAttempt('u1');
    expect(a).toMatchObject({ userId: 'u1', key: 'key-00000001', form: { customerId: 'c1' } });
    expect(a.cart[0].quantity).toBe('2');
  });

  it('is separate per user: another account never sees it', () => {
    saveAttempt('u1', attempt('key-userone1'));
    saveAttempt('u2', attempt('key-usertwo2'));
    expect(loadAttempt('u1').key).toBe('key-userone1');
    expect(loadAttempt('u2').key).toBe('key-usertwo2');
    expect(loadAttempt('u3')).toBeNull();
    expect(loadAttempt(undefined)).toBeNull();
  });

  it('an entry copied under another user id is rejected and removed', () => {
    saveAttempt('u1', attempt());
    localStorage.setItem('optisell_unfinished_sale:u2', localStorage.getItem('optisell_unfinished_sale:u1'));
    expect(loadAttempt('u2')).toBeNull();
    expect(localStorage.getItem('optisell_unfinished_sale:u2')).toBeNull();
    expect(loadAttempt('u1')).not.toBeNull();
  });

  it('expires after exactly 24 hours', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T10:00:00Z'));
    saveAttempt('u1', attempt());
    vi.setSystemTime(new Date(Date.parse('2026-11-29T10:00:00Z') + UNFINISHED_TTL_MS - 1000));
    expect(loadAttempt('u1')).not.toBeNull();
    vi.setSystemTime(new Date(Date.parse('2026-11-29T10:00:00Z') + UNFINISHED_TTL_MS + 1));
    expect(loadAttempt('u1')).toBeNull();
    expect(localStorage.getItem('optisell_unfinished_sale:u1')).toBeNull();
  });

  it('corrupted / invalid entries are ignored and removed, never used', () => {
    const bad = ['{broken', 'null', '[]', JSON.stringify({ v: 1, userId: 'u1', key: 'bad key!', cart: [{}], form: {}, savedAt: new Date().toISOString() }),
      JSON.stringify({ v: 1, userId: 'u1', key: 'key-00000001', cart: [], form: {}, savedAt: new Date().toISOString() }),
      JSON.stringify({ v: 1, userId: 'u1', key: 'key-00000001', cart: [{}], form: {}, savedAt: 'yesterday' })];
    for (const raw of bad) {
      localStorage.setItem('optisell_unfinished_sale:u1', raw);
      expect(loadAttempt('u1'), raw).toBeNull();
      expect(localStorage.getItem('optisell_unfinished_sale:u1')).toBeNull();
    }
  });

  it('cleared after success / "Start a new sale"', () => {
    saveAttempt('u1', attempt());
    clearAttempt('u1');
    expect(loadAttempt('u1')).toBeNull();
  });

  it('storage failure is reported (never silently "remembered")', () => {
    const set = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(() => saveAttempt('u1', attempt())).toThrow();
    localStorage.setItem = () => {}; // silently ignoring storage (some private modes)
    expect(() => saveAttempt('u1', attempt())).toThrow(/could not be stored/);
    localStorage.setItem = set;
  });

  it('unavailable storage on read returns null instead of throwing', () => {
    const get = localStorage.getItem;
    localStorage.getItem = () => { throw new Error('SecurityError'); };
    expect(loadAttempt('u1')).toBeNull();
    localStorage.getItem = get;
  });

  it('refuses an invalid key or a missing user', () => {
    expect(() => saveAttempt('u1', attempt('x'))).toThrow(/Idempotency-Key/);
    expect(() => saveAttempt(null, attempt())).toThrow(/user/);
  });
});
