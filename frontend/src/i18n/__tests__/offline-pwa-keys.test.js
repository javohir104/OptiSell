import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { translations } from '../translations';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = [
  'components/layout/OfflineBar.jsx',
  'components/layout/OfflineSalesModal.jsx',
  'components/layout/PwaPrompts.jsx',
  'components/sales/NewSaleModal.jsx', // Phase 3.1 (whole file: existing keys must exist too)
  'pages/ProductsPage.jsx',
];
// Keys built from a variable: t(`offq.status.${rec.status}`), t(`offq.tab.${x.id}`)
const DYNAMIC = {
  'offq.status.': ['pending', 'syncing', 'failed', 'synced', 'discarded'],
  'offq.tab.': ['failed', 'pending', 'synced'],
  'pay.': ['cash', 'card', 'transfer', 'debt'],
  'stock.': ['ok', 'low', 'out', 'over'],
};

function usedKeys() {
  const keys = new Set();
  for (const f of FILES) {
    const src = fs.readFileSync(path.join(SRC, f), 'utf8');
    for (const m of src.matchAll(/\bt\(\s*'([\w.]+)'/g)) keys.add(m[1]);
    for (const m of src.matchAll(/\bt\(\s*`([\w.]+)\$\{/g)) {
      expect(DYNAMIC[m[1]], `dynamic key prefix ${m[1]} must be listed`).toBeTruthy();
      for (const s of DYNAMIC[m[1]]) keys.add(m[1] + s);
    }
  }
  return [...keys];
}

describe('offline + PWA screens are translated', () => {
  const keys = usedKeys();
  it('finds the keys', () => expect(keys.length).toBeGreaterThan(30));
  for (const lang of ['uz', 'ru', 'en']) {
    it(`every key has a non-empty ${lang} text`, () => {
      const missing = keys.filter((k) => !String(translations[lang][k] ?? '').trim());
      expect(missing).toEqual([]);
    });
  }
});
