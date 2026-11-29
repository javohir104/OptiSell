/**
 * Host detection helpers for subdomain routing.
 * Keeps admin.optisell.uz (and local admin.* hosts) routed straight to the superadmin panel.
 */
export function isAdminHost(hostname = typeof window !== 'undefined' ? window.location.hostname : '') {
  const host = String(hostname || '').toLowerCase();
  return host === 'admin.optisell.uz' || host.startsWith('admin.');
}
