/** Onboarding demo products are recognised by this SKU prefix (see services/onboarding.service.js). */
export const DEMO_SKU_PREFIX = 'DEMO-';

export const isDemoProduct = (p) => String(p?.sku ?? '').startsWith(DEMO_SKU_PREFIX);
