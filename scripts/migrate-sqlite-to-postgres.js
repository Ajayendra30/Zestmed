import dotenv from 'dotenv';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { put } from '@vercel/blob';
import { ensurePostgresSchema, getSql } from '../server/postgresStore.js';
import { buildUpsertStatement } from '../server/postgresSchema.js';
import { SQLITE_TABLES } from '../server/storeLogic.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const sqlitePath = resolve(process.cwd(), process.env.SQLITE_DATABASE_PATH || 'data/zestmed.sqlite');
const uploadsRoot = resolve(process.cwd(), 'data/uploads');

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

const walkFiles = (dir) => {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) files.push(...walkFiles(full));
    else if (stats.isFile()) files.push(full);
  }
  return files;
};

const migrateDatabase = async () => {
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    throw new Error('DATABASE_URL (or POSTGRES_URL) must be set to migrate into Neon Postgres.');
  }
  if (!existsSync(sqlitePath)) {
    throw new Error(`SQLite database not found at ${sqlitePath}`);
  }

  await ensurePostgresSchema();
  const sql = getSql();
  const db = new DatabaseSync(sqlitePath, { readOnly: true });

  const existingTables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)
  );

  let totalRecords = 0;
  const orderedTables = ['profiles', ...SQLITE_TABLES.filter((t) => t !== 'profiles')];
  for (const table of orderedTables) {
    if (!existingTables.has(table)) continue;
    const records = db.prepare(`SELECT record_id, data_json FROM "${table}"`).all();
    console.log(`[Migrate] Table ${table}: ${records.length} rows`);
    for (const row of records) {
      const parsed = JSON.parse(row.data_json);
      const { text, values } = buildUpsertStatement(table, row.record_id, parsed);
      try {
        await sql.query(text, values);
      } catch (err) {
        if (err?.code === '23503' && parsed?.profile_id) {
          const retry = buildUpsertStatement(table, row.record_id, { ...parsed, profile_id: null });
          await sql.query(retry.text, retry.values);
        } else {
          throw err;
        }
      }
      totalRecords += 1;
    }
  }
  console.log(`[Migrate] Migrated ${totalRecords} total rows into relational PostgreSQL tables.`);

  const metadata = db.prepare('SELECT key, value FROM app_metadata').all();
  console.log(`[Migrate] Found ${metadata.length} rows in app_metadata...`);
  for (const row of metadata) {
    await sql`
      INSERT INTO app_metadata (key, value)
      VALUES (${row.key}, ${row.value})
      ON CONFLICT (key)
      DO UPDATE SET value = EXCLUDED.value
    `;
  }

  const sessions = db.prepare(
    'SELECT jti, token_hash, aud, user_id, phone, name, email, role, expires_at, revoked_at, created_at FROM auth_sessions'
  ).all();
  console.log(`[Migrate] Found ${sessions.length} rows in auth_sessions...`);
  for (const row of sessions) {
    await sql`
      INSERT INTO auth_sessions (jti, token_hash, aud, user_id, phone, name, email, role, expires_at, revoked_at, created_at)
      VALUES (
        ${row.jti}, ${row.token_hash}, ${row.aud}, ${row.user_id}, ${row.phone},
        ${row.name}, ${row.email}, ${row.role}, ${row.expires_at}, ${row.revoked_at}, ${row.created_at}
      )
      ON CONFLICT (jti)
      DO UPDATE SET
        token_hash = EXCLUDED.token_hash,
        revoked_at = EXCLUDED.revoked_at,
        expires_at = EXCLUDED.expires_at
    `;
  }

  db.close();
  console.log('[Migrate] Postgres database migration complete.');
};

const migrateBlobs = async () => {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    console.log('[Migrate] BLOB_READ_WRITE_TOKEN not set; skipping upload migration.');
    return;
  }
  const files = walkFiles(uploadsRoot);
  console.log(`[Migrate] Found ${files.length} files in ${uploadsRoot}...`);
  for (const file of files) {
    const key = relative(uploadsRoot, file).replace(/\\/g, '/');
    const contentType = MIME_BY_EXT[extname(file).toLowerCase()] || 'application/octet-stream';
    const buffer = readFileSync(file);
    await put(key, buffer, {
      access: 'public',
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    console.log(`[Migrate] Uploaded blob: ${key}`);
  }
  console.log('[Migrate] Blob storage migration complete.');
};

const run = async () => {
  await migrateDatabase();
  await migrateBlobs();
};

run().catch((err) => {
  console.error('[Migrate] Failed:', err);
  process.exit(1);
});
