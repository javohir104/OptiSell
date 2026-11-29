import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Offline app shell: writes every built file under assets/ into dist/sw.js (marker
 * `/* @optisell-build *\/ null` in public/sw.js), so pages never opened before still work offline.
 * The version is a hash of the build, so each deploy gets its own cache and old caches are removed.
 */
function serviceWorkerPrecache() {
  const MARK = '/* @optisell-build */ null';
  let outDir;
  let assets = [];
  let html = '';
  return {
    name: 'optisell-sw-precache',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    generateBundle(_, bundle) {
      assets = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `/${f}`).sort();
      const index = bundle['index.html'];
      html = index && 'source' in index ? String(index.source) : '';
    },
    closeBundle() {
      const file = path.join(outDir, 'sw.js');
      if (!fs.existsSync(file)) return;
      const src = fs.readFileSync(file, 'utf8');
      if (!src.includes(MARK)) throw new Error('public/sw.js: build marker not found, offline precache not written');
      const version = createHash('sha256').update(assets.join('\n')).update(html).update(src).digest('hex').slice(0, 12);
      fs.writeFileSync(file, src.replace(MARK, JSON.stringify({ version, assets })));
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerPrecache()],
  server: {
    port: 5173,
    open: true,
    host: true,
    // Telegram opens the app through an HTTPS tunnel (cloudflared / ngrok) with a random host.
    allowedHosts: true,
    // Same-origin /api so the phone reaches the backend through the same tunnel.
    proxy: { '/api': { target: 'http://localhost:5000', changeOrigin: true } },
  },
  preview: {
    host: true,
    allowedHosts: true,
    proxy: { '/api': { target: 'http://localhost:5000', changeOrigin: true } },
  },
});
