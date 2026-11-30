/**
 * Onboarding demo data: a handful of sample products so a new owner can try selling right away.
 *
 * Only products (with stock), never sales: fake sales would distort reports, the daily-revenue
 * bonus and the "active shop" referral check. Demo products are recognised by their SKU prefix,
 * are left out of the referral check (bonus.service.js) and are removed with one call (archived,
 * so sales made with them keep their history).
 */
import { db } from '../db/store.js';
import { isDemoProduct } from '../utils/demo.js';
import { archiveProduct, createProduct } from './product.service.js';

const DEMO_PRODUCTS = [
  { sku: 'DEMO-001', name: 'Non (demo)', category: 'Demo', unit: 'pcs', cost_price: '3000.00', selling_price: '4000.00', initial_quantity: 40 },
  { sku: 'DEMO-002', name: 'Sut 1 l (demo)', category: 'Demo', unit: 'pcs', cost_price: '11000.00', selling_price: '13500.00', initial_quantity: 24 },
  { sku: 'DEMO-003', name: 'Shakar (demo)', category: 'Demo', unit: 'kg', cost_price: '12000.00', selling_price: '14000.00', initial_quantity: 25 },
  { sku: 'DEMO-004', name: 'Guruch (demo)', category: 'Demo', unit: 'kg', cost_price: '15000.00', selling_price: '18000.00', initial_quantity: 30 },
  { sku: 'DEMO-005', name: "Kungaboqar yog'i 1 l (demo)", category: 'Demo', unit: 'pcs', cost_price: '19000.00', selling_price: '22000.00', initial_quantity: 12 },
  { sku: 'DEMO-006', name: 'Choy 100 g (demo)', category: 'Demo', unit: 'pcs', cost_price: '9000.00', selling_price: '12000.00', initial_quantity: 3, low_stock_threshold: 5 },
  { sku: 'DEMO-007', name: 'Suv 1,5 l (demo)', category: 'Demo', unit: 'pcs', cost_price: '3500.00', selling_price: '5000.00', initial_quantity: 48 },
  { sku: 'DEMO-008', name: 'Sovun (demo)', category: 'Demo', unit: 'pcs', cost_price: '6000.00', selling_price: '8000.00', initial_quantity: 0 },
];

const activeDemo = (userId) => db.products.filter((p) => p.user_id === userId && p.is_active && isDemoProduct(p));

export function demoStatus(userId) {
  return { demo_products: activeDemo(userId).length };
}

/** Adds the demo products that are not there yet (idempotent). Respects the plan's product limit. */
export async function addDemoProducts(userId) {
  const existing = new Set(activeDemo(userId).map((p) => p.sku));
  let added = 0;
  for (const item of DEMO_PRODUCTS) {
    if (existing.has(item.sku)) continue;
    await createProduct(userId, { low_stock_threshold: 5, ...item });
    added += 1;
  }
  return { added, ...demoStatus(userId) };
}

/** Archives every active demo product. */
export async function removeDemoProducts(userId) {
  const demo = activeDemo(userId);
  for (const p of demo) await archiveProduct(userId, p.id);
  return { removed: demo.length, ...demoStatus(userId) };
}
