/**
 * Copy the local JSON data (backend/data/*.json) into the PostgreSQL database in DATABASE_URL.
 * Use it once to move a shop's existing data to the production database.
 *
 *   DATABASE_URL=postgres://... npm run db:push            (only if the database is empty)
 *   DATABASE_URL=postgres://... npm run db:push -- --force  (REPLACES everything in the database)
 *
 * Migrations run first, so the tables always exist. Everything is written in one transaction:
 * if anything fails, the database is left exactly as it was.
 */
import 'dotenv/config';

const force = process.argv.includes('--force');
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('Set DATABASE_URL (the Postgres connection string) first.');
  process.exit(1);
}

const { dataDir, readLocalFiles } = await import('../src/db/store.js');
const pgStore = await import('../src/db/postgres.js');

const local = readLocalFiles();
const rows = Object.values(local).reduce((s, l) => s + l.length, 0);
console.log(`Local data in ${dataDir}: ${rows} rows`);

try {
  await pgStore.connect(url, () => []);
  if ((await pgStore.countRows()) > 0 && !force) {
    console.error('The database already has data. Nothing was changed. Use --force to replace it with the local files.');
    process.exitCode = 1;
  } else {
    await pgStore.importAll(local, { replace: true });
    console.log(`Done: ${await pgStore.countRows()} rows are now in Postgres.`);
  }
} catch (err) {
  console.error(`db:push failed, nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pgStore.close();
}
