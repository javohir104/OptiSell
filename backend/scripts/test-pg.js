/**
 * Run the whole test suite against a real PostgreSQL server.
 *
 *   npm run test:pg                       # starts a throw-away local Postgres (embedded-postgres)
 *   TEST_DATABASE_URL=postgres://... npm run test:pg   # use your own server instead
 *
 * Every test file gets its own schema (created, migrated, dropped). After each file the data in
 * Postgres is loaded back and compared with the in-memory data (tests/helpers.js).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const files = process.argv.slice(2);

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

let embedded = null;
let dataDir = null;
let url = process.env.TEST_DATABASE_URL?.trim();

if (!url) {
  const { default: EmbeddedPostgres } = await import('embedded-postgres').catch(() => {
    console.error('embedded-postgres is not installed (npm install), or set TEST_DATABASE_URL.');
    process.exit(1);
  });
  const port = await freePort();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'optisell-pg-'));
  embedded = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
  });
  await embedded.initialise();
  await embedded.start();
  url = `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`;
  console.log(`# test:pg — embedded PostgreSQL on port ${port}`);
}

const code = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['scripts/test.js', ...files], {
    stdio: 'inherit',
    env: { ...process.env, TEST_DATABASE_URL: url },
  });
  child.on('exit', (c) => resolve(c ?? 1));
});

if (embedded) {
  await embedded.stop().catch(() => {});
  fs.rmSync(dataDir, { recursive: true, force: true });
}
process.exitCode = code;
