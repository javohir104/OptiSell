import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedOrigin } from '../src/utils/cors.js';

const cfg = { origins: ['http://localhost:5173'], rootDomain: 'optisell.uz' };

describe('isAllowedOrigin', () => {
  it('allows the exact CORS_ORIGINS list', () => {
    assert.equal(isAllowedOrigin('http://localhost:5173', cfg), true);
    assert.equal(isAllowedOrigin('http://localhost:5174', cfg), false);
  });

  it('allows the root domain and one-level subdomains over https', () => {
    for (const o of ['https://optisell.uz', 'https://app.optisell.uz', 'https://admin.optisell.uz', 'https://my-shop1.optisell.uz']) {
      assert.equal(isAllowedOrigin(o, cfg), true, o);
    }
  });

  it('rejects look-alikes, http, ports, nested and malformed hosts', () => {
    for (const o of [
      'http://app.optisell.uz',
      'https://app.optisell.uz:8443',
      'https://evil-optisell.uz',
      'https://optisell.uz.evil.com',
      'https://a.b.optisell.uz',
      'https://-shop.optisell.uz',
      'https://shop-.optisell.uz',
      'https://app.optisell.uz/path',
      'null',
      'not a url',
    ]) {
      assert.equal(isAllowedOrigin(o, cfg), false, o);
    }
  });

  it('without a root domain only the exact list counts', () => {
    assert.equal(isAllowedOrigin('https://app.optisell.uz', { origins: [] }), false);
  });
});
