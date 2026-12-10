import dotenv from 'dotenv';
import { ensurePostgresSchema, getSql } from '../server/postgresStore.js';
import { SQLITE_TABLES } from '../server/storeLogic.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const run = async () => {
  await ensurePostgresSchema();
  const sql = getSql();
  const summary = [];
  for (const table of SQLITE_TABLES) {
    const rows = await sql.query(`SELECT COUNT(*)::int AS count FROM "${table}"`);
    summary.push(`${table}: ${rows[0].count}`);
  }
  console.log('[Postgres Migration] Relational tables ready:');
  console.log(summary.join('\n'));
};

run().catch((err) => {
  console.error('[Postgres Migration] Failed:', err);
  process.exit(1);
});
