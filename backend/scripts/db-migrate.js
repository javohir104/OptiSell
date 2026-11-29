/**
 * Apply the SQL migrations (src/db/migrations) to the database in DATABASE_URL.
 * The server also does this on every start; this script is for checking a database by hand.
 *
 *   DATABASE_URL=postgres://... npm run db:migrate
 */
import 'dotenv/config';

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('Set DATABASE_URL (the Postgres connection string) first.');
  process.exit(1);
}

const pgStore = await import('../src/db/postgres.js');
try {
  await pgStore.connect(url, () => []);
  console.log(`Schema is up to date (${await pgStore.countRows()} rows in the database).`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pgStore.close();
}
