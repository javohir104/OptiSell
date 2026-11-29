/**
 * Integration-test helper: the REAL OptiSell backend (../backend) in memory (NODE_ENV=test: nothing
 * is written to disk), plus a proxy in front of it that can lose responses or answer with gateway
 * errors, the way Vercel -> Render can.
 *
 * Needs `npm install` in ../backend.
 */
import http from 'node:http';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend');

export async function startBackend() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    JWT_SECRET: randomBytes(48).toString('hex'),
    JWT_EXPIRES_IN: '1h',
    BCRYPT_ROUNDS: '8',
    RATE_LIMIT_MAX: '100000',
    AUTH_RATE_LIMIT_MAX: '100000',
    TRUST_PROXY: '0',
    CORS_ORIGINS: 'http://localhost',
    APP_TIMEZONE: 'Asia/Tashkent',
  });
  const { createApp } = await import(pathToFileURL(path.join(BACKEND, 'src/app.js')).href);
  const store = await import(pathToFileURL(path.join(BACKEND, 'src/db/store.js')).href);
  const server = await listen(createApp());
  const backendUrl = `http://127.0.0.1:${server.address().port}`;

  /**
   * Proxy modes, per request to POST /api/sales:
   *   'pass'            forward normally
   *   'lose-response'   forward, let the backend SAVE the sale, then drop the connection
   *   'down'            drop the connection without forwarding (server unreachable)
   *   '502' | '503' | '504' | '500' | '429' | '401' answer that status without forwarding
   *   'gateway-timeout-after-save'  forward, backend saves, client gets 504
   *   'slow'            forward, backend saves, answer delayed by proxy.delayMs (client timeout)
   */
  const proxy = { mode: 'pass', postSalesSeen: 0, customerMode: 'pass' };
  const proxyServer = await listen(http.createServer((req, res) => {
    const isSalePost = req.method === 'POST' && req.url.startsWith('/api/sales') && !req.url.includes('/return');
    // proxy.customerMode: same modes, for POST /api/customers (new customer from the cart)
    const isCustomerPost = req.method === 'POST' && req.url.split('?')[0] === '/api/customers';
    const mode = isSalePost ? proxy.mode : isCustomerPost ? proxy.customerMode : 'pass';
    if (isSalePost) proxy.postSalesSeen += 1;
    if (mode === 'down') { req.socket.destroy(); return; }
    if (/^\d{3}$/.test(mode)) {
      req.resume();
      res.writeHead(Number(mode), { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: { code: `HTTP_${mode}`, message: `Simulated ${mode}` } }));
      return;
    }
    const upstream = http.request(backendUrl + req.url, { method: req.method, headers: req.headers }, (up) => {
      if (mode === 'lose-response') { up.resume(); up.on('end', () => req.socket.destroy()); return; }
      if (mode === 'slow') { // backend saves at once, the answer arrives after proxy.delayMs
        setTimeout(() => { if (!res.destroyed) { res.writeHead(up.statusCode, up.headers); up.pipe(res); } }, proxy.delayMs || 1500);
        return;
      }
      if (mode === 'gateway-timeout-after-save') {
        up.resume();
        up.on('end', () => { res.writeHead(504, { 'content-type': 'text/plain' }); res.end('Gateway Timeout'); });
        return;
      }
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    });
    req.pipe(upstream);
  }));
  const url = `http://127.0.0.1:${proxyServer.address().port}/api`;

  const call = async (method, p, { token, body, headers = {} } = {}) => {
    const r = await fetch(backendUrl + '/api' + p, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };

  async function registerUser() {
    const r = await call('POST', '/auth/register', {
      body: { email: `u_${randomUUID()}@test.com`, password: 'Sup3rSecret!pass', full_name: 'Test User' },
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return { token: r.body.data.token, user: r.body.data.user };
  }

  async function createProduct(token, overrides = {}) {
    const r = await call('POST', '/products', {
      token,
      body: { sku: `SKU-${randomUUID().slice(0, 8)}`, name: 'Test product', cost_price: '10.00', selling_price: '25.00', initial_quantity: 10, ...overrides },
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.body.data;
  }

  const salesOf = (userId) => store.db.sales.filter((s) => s.user_id === userId);
  const stockOf = (productId) => store.db.products.find((p) => p.id === productId)?.quantity;

  async function stop() {
    proxyServer.closeAllConnections?.();
    server.closeAllConnections?.();
    await Promise.all([new Promise((r) => proxyServer.close(r)), new Promise((r) => server.close(r))]);
  }

  return { url, proxy, call, registerUser, createProduct, salesOf, stockOf, stop };
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = handler.listen ? handler.listen(0, '127.0.0.1', () => resolve(server)) : null;
  });
}
