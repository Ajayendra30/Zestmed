import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';
import {
  ADMIN_ACCOUNT_ROLES,
  ADMIN_MANAGED_CATALOG_TABLES,
  CATALOG_TABLES,
  SQLITE_TABLES,
  applySelectFiltersAndSort,
  assertPermanentMedicineImageReferences,
  authoriseWrite,
  canReadPublicly,
  duplicateForUniqueFieldsFromRows,
  evaluateExpression,
  getCatalogReferenceSpec,
  isInsertPublicAllowed,
  isPrivileged,
  isRowOwnedBy,
  matchesOperator,
  normalizePhone,
  normalizeRow,
  normalizedRole,
  parseExpression,
  recordIdFor,
  stripPatientProfilePrivileges,
  validateCatalogReferenceInRows,
} from './storeLogic.js';

let sqlClient = null;
let schemaPromise = null;
let cachedStorageSecret = null;

const getConnectionString = () => String(process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();

export const getSql = () => {
  if (sqlClient) return sqlClient;
  const url = getConnectionString();
  if (!url) throw new Error('DATABASE_URL is not configured for Postgres.');
  sqlClient = neon(url);
  return sqlClient;
};

export const ensurePostgresSchema = async () => {
  if (schemaPromise) return schemaPromise;
  const sql = getSql();
  schemaPromise = (async () => {
    await sql`CREATE TABLE IF NOT EXISTS zestmed_records (
      table_name TEXT NOT NULL,
      record_id TEXT NOT NULL,
      data_json JSONB NOT NULL,
      PRIMARY KEY (table_name, record_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_zestmed_records_table_created ON zestmed_records (table_name, ((data_json->>'created_at')))`;
    await sql`CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;
    await sql`CREATE TABLE IF NOT EXISTS staff_auth_challenges (
      phone TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_after BIGINT NOT NULL,
      request_window_started BIGINT NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 1,
      locked_until BIGINT NOT NULL DEFAULT 0
    )`;
    await sql`CREATE TABLE IF NOT EXISTS patient_auth_challenges (
      phone TEXT PRIMARY KEY,
      otp_hash TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_after BIGINT NOT NULL,
      request_window_started BIGINT NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 1,
      locked_until BIGINT NOT NULL DEFAULT 0
    )`;
    await sql`CREATE TABLE IF NOT EXISTS auth_sessions (
      jti TEXT PRIMARY KEY,
      token_hash TEXT,
      aud TEXT,
      user_id TEXT NOT NULL,
      phone TEXT NOT NULL,
      name TEXT,
      email TEXT,
      role TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      revoked_at BIGINT,
      created_at BIGINT NOT NULL
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_auth_sessions_phone ON auth_sessions (phone)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_auth_sessions_token_hash ON auth_sessions (token_hash)`;
  })().catch((err) => {
    schemaPromise = null;
    throw err;
  });
  return schemaPromise;
};

const parseJsonRow = (raw) => (typeof raw === 'string' ? JSON.parse(raw) : raw);

export const pgRowsForTable = async (table) => {
  if (!SQLITE_TABLES.includes(table)) throw new Error(`Unknown database table: ${table}`);
  await ensurePostgresSchema();
  const sql = getSql();
  const rows = await sql`SELECT record_id, data_json FROM zestmed_records WHERE table_name = ${table}`;
  return rows.map(({ record_id, data_json }) => ({ record_id, row: parseJsonRow(data_json) }));
};

const currentProfileId = async (user) => {
  const phone = normalizePhone(user?.phone || user?.contact || '');
  if (!phone) return null;
  const profiles = await pgRowsForTable('profiles');
  const match = profiles.find(({ row }) => normalizePhone(row.phone) === phone);
  return match?.row.id || null;
};

const scopedRecords = async (table, user, trusted) => {
  const all = await pgRowsForTable(table);
  if (trusted || isPrivileged(user) || canReadPublicly(table)) return all;
  const profileId = await currentProfileId(user);
  const orderRows = table === 'payments' ? await pgRowsForTable('orders') : [];
  return all.filter(({ row }) => isRowOwnedBy(table, row, user, profileId, orderRows));
};

const insertRecord = async (table, row) => {
  const normalized = normalizeRow(row);
  const existing = await pgRowsForTable(table);
  const duplicate = duplicateForUniqueFieldsFromRows(table, normalized, existing);
  if (duplicate) {
    const error = new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
      ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
      : `A record with the same unique value already exists in ${table}.`);
    error.code = '23505';
    throw error;
  }
  const recordId = recordIdFor(normalized);
  const sql = getSql();
  await sql`INSERT INTO zestmed_records (table_name, record_id, data_json)
    VALUES (${table}, ${recordId}, ${JSON.stringify(normalized)}::jsonb)`;
  return normalized;
};

export const executePostgresQuery = async (spec, user = null, { trusted = false } = {}) => {
  const table = String(spec?.table || '');
  const operation = String(spec?.operation || 'select').toLowerCase();
  if (!SQLITE_TABLES.includes(table)) return { data: null, error: { code: 'TABLE_NOT_ALLOWED', message: `Unknown database table: ${table}` } };
  if (!['select', 'insert', 'upsert', 'update', 'delete'].includes(operation)) {
    return { data: null, error: { code: 'OPERATION_NOT_ALLOWED', message: `Unsupported database operation: ${operation}` } };
  }

  try {
    await ensurePostgresSchema();
    const privileged = trusted || isPrivileged(user);
    if (ADMIN_MANAGED_CATALOG_TABLES.has(table) && operation !== 'select' && !trusted && !ADMIN_ACCOUNT_ROLES.has(normalizedRole(user))) {
      return { data: null, error: { code: 'FORBIDDEN', message: 'Only administrators may modify this service catalog.' } };
    }

    if (operation === 'select') {
      if (!trusted && !privileged && !user && !canReadPublicly(table)) {
        return { data: null, error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to read patient database records.' } };
      }
      if (!trusted && !privileged && table === 'audit_logs') {
        return { data: null, error: { code: 'FORBIDDEN', message: 'Audit logs are restricted to administrators.' } };
      }
      if (!trusted && !privileged && table === 'lab_executives') {
        return { data: null, error: { code: 'FORBIDDEN', message: 'Executive records are restricted.' } };
      }
      const matches = await scopedRecords(table, user, trusted);
      const { data, count } = applySelectFiltersAndSort(matches, spec);
      return { data, error: null, count };
    }

    if (!trusted && !user && !(isInsertPublicAllowed(table) && ['insert', 'upsert'].includes(operation))) {
      return { data: null, error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in before changing database records.' } };
    }

    const sql = getSql();
    const resolvedProfileId = await currentProfileId(user);

    if (operation === 'insert' || operation === 'upsert') {
      const inputRows = Array.isArray(spec.rows) ? spec.rows : [];
      const inserted = [];
      for (const input of inputRows) {
        let normalizedInput = normalizeRow(input || {});
        if (!trusted && !privileged && table === 'profiles') normalizedInput = stripPatientProfilePrivileges(normalizedInput);
        assertPermanentMedicineImageReferences(table, normalizedInput);
        const catRef = getCatalogReferenceSpec(table, normalizedInput);
        if (catRef) {
          const catalogRows = await pgRowsForTable(catRef.catalogTable);
          validateCatalogReferenceInRows(catalogRows, catRef.idFields, catRef.requestedId);
        }
        const candidate = authoriseWrite(table, operation, normalizedInput, user, trusted, resolvedProfileId);
        const conflictFields = String(spec.upsertOptions?.onConflict || 'id').split(',').map((f) => f.trim()).filter(Boolean);
        const existingRows = await pgRowsForTable(table);
        const conflict = operation === 'upsert'
          ? existingRows.find(({ row }) => conflictFields.some((f) => String(row[f] ?? '') === String(candidate[f] ?? '') && candidate[f] !== undefined && candidate[f] !== null))
          : null;
        if (conflict) {
          const merged = normalizeRow({ ...conflict.row, ...candidate, id: conflict.row.id });
          const duplicate = duplicateForUniqueFieldsFromRows(table, merged, existingRows, conflict.record_id);
          if (duplicate) {
            throw Object.assign(new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
              ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
              : `A record with the same unique value already exists in ${table}.`), { code: '23505' });
          }
          await sql`UPDATE zestmed_records SET data_json = ${JSON.stringify(merged)}::jsonb
            WHERE table_name = ${table} AND record_id = ${conflict.record_id}`;
          inserted.push(merged);
        } else {
          inserted.push(await insertRecord(table, candidate));
        }
      }
      return { data: inserted, error: null, count: inserted.length };
    }

    if (!privileged && CATALOG_TABLES.has(table)) {
      return { data: null, error: { code: 'FORBIDDEN', message: 'Catalog changes require an administrator account.' } };
    }
    if (table === 'payments' && !trusted) {
      return { data: null, error: { code: 'FORBIDDEN', message: 'Payment records can only be changed by the payment service.' } };
    }

    const scoped = await scopedRecords(table, user, trusted);
    const selected = scoped
      .filter(({ row }) => (spec.filters || []).every((filter) => matchesOperator(row, filter)))
      .filter(({ row }) => (spec.notFilters || []).every((filter) => !matchesOperator(row, filter)))
      .filter(({ row }) => (spec.orFilters || []).every((expression) => evaluateExpression(row, parseExpression(expression))));

    const changed = [];
    for (const item of selected) {
      if (operation === 'delete') {
        await sql`DELETE FROM zestmed_records WHERE table_name = ${table} AND record_id = ${item.record_id}`;
        changed.push(item.row);
      } else {
        assertPermanentMedicineImageReferences(table, spec.values || {});
        let values = !trusted && !privileged && table === 'profiles'
          ? stripPatientProfilePrivileges(spec.values || {})
          : spec.values || {};
        if (!trusted && !privileged && ['test_bookings', 'wellness_bookings'].includes(table) && Object.hasOwn(values, 'status') && !String(values.status || '').toLowerCase().includes('cancel')) {
          values = { ...values };
          delete values.status;
        }
        const updated = authoriseWrite(table, operation, { ...item.row, ...values }, user, trusted, resolvedProfileId);
        updated.updated_at = new Date().toISOString();
        const existingRows = await pgRowsForTable(table);
        const duplicate = duplicateForUniqueFieldsFromRows(table, updated, existingRows, item.record_id);
        if (duplicate) {
          throw Object.assign(new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
            ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
            : `A record with the same unique value already exists in ${table}.`), { code: '23505' });
        }
        await sql`UPDATE zestmed_records SET data_json = ${JSON.stringify(updated)}::jsonb
          WHERE table_name = ${table} AND record_id = ${item.record_id}`;
        changed.push(updated);
      }
    }
    return { data: changed, error: null, count: changed.length };
  } catch (error) {
    return { data: null, error: { code: error.code || 'POSTGRES_ERROR', message: error.message || 'Database request failed.' } };
  }
};

export const pgMetaGet = async (key) => {
  await ensurePostgresSchema();
  const sql = getSql();
  const rows = await sql`SELECT value FROM app_metadata WHERE key = ${key}`;
  return rows[0]?.value ?? null;
};

export const pgMetaSet = async (key, value) => {
  await ensurePostgresSchema();
  const sql = getSql();
  await sql`INSERT INTO app_metadata (key, value) VALUES (${key}, ${value})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
};

export const pgGetOrCreateMetadata = async (key, generator) => {
  const existing = await pgMetaGet(key);
  if (existing) return existing;
  const generated = generator();
  await ensurePostgresSchema();
  const sql = getSql();
  await sql`INSERT INTO app_metadata (key, value) VALUES (${key}, ${generated}) ON CONFLICT (key) DO NOTHING`;
  return (await pgMetaGet(key)) || generated;
};

export const pgGetStorageSigningSecret = async () => {
  if (cachedStorageSecret) return cachedStorageSecret;
  cachedStorageSecret = await pgGetOrCreateMetadata('storage_signing_secret', () => randomUUID() + randomUUID());
  return cachedStorageSecret;
};

export const pgAuthStore = {
  async getStaffChallenge(phone) {
    await ensurePostgresSchema();
    const sql = getSql();
    const rows = await sql`SELECT * FROM staff_auth_challenges WHERE phone = ${phone}`;
    return rows[0] || null;
  },
  async upsertStaffChallenge({ phone, role, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil }) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`INSERT INTO staff_auth_challenges
      (phone, role, otp_hash, expires_at, attempts, resend_after, request_window_started, request_count, locked_until)
      VALUES (${phone}, ${role}, ${otpHash}, ${expiresAt}, ${attempts}, ${resendAfter}, ${windowStarted}, ${requestCount}, ${lockedUntil})
      ON CONFLICT (phone) DO UPDATE SET role=EXCLUDED.role, otp_hash=EXCLUDED.otp_hash, expires_at=EXCLUDED.expires_at,
        attempts=EXCLUDED.attempts, resend_after=EXCLUDED.resend_after, request_window_started=EXCLUDED.request_window_started,
        request_count=EXCLUDED.request_count, locked_until=EXCLUDED.locked_until`;
  },
  async deleteStaffChallenge(phone) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`DELETE FROM staff_auth_challenges WHERE phone = ${phone}`;
  },
  async getPatientChallenge(phone) {
    await ensurePostgresSchema();
    const sql = getSql();
    const rows = await sql`SELECT * FROM patient_auth_challenges WHERE phone = ${phone}`;
    return rows[0] || null;
  },
  async upsertPatientChallenge({ phone, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil }) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`INSERT INTO patient_auth_challenges
      (phone, otp_hash, expires_at, attempts, resend_after, request_window_started, request_count, locked_until)
      VALUES (${phone}, ${otpHash}, ${expiresAt}, ${attempts}, ${resendAfter}, ${windowStarted}, ${requestCount}, ${lockedUntil})
      ON CONFLICT (phone) DO UPDATE SET otp_hash=EXCLUDED.otp_hash, expires_at=EXCLUDED.expires_at,
        attempts=EXCLUDED.attempts, resend_after=EXCLUDED.resend_after, request_window_started=EXCLUDED.request_window_started,
        request_count=EXCLUDED.request_count, locked_until=EXCLUDED.locked_until`;
  },
  async deletePatientChallenge(phone) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`DELETE FROM patient_auth_challenges WHERE phone = ${phone}`;
  },
  async insertSession({ jti, tokenHash, aud, userId, phone, name, email, role, expiresAt, createdAt }) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`INSERT INTO auth_sessions
      (jti, token_hash, aud, user_id, phone, name, email, role, expires_at, revoked_at, created_at)
      VALUES (${jti}, ${tokenHash}, ${aud}, ${userId}, ${phone}, ${name}, ${email}, ${role}, ${expiresAt}, NULL, ${createdAt})`;
  },
  async findSessionByTokenHash(tokenHash, aud) {
    await ensurePostgresSchema();
    const sql = getSql();
    const rows = await sql`SELECT * FROM auth_sessions WHERE token_hash = ${tokenHash} AND aud = ${aud}`;
    return rows[0] || null;
  },
  async revokeSessionByJti(jti, aud, revokedAt) {
    await ensurePostgresSchema();
    const sql = getSql();
    await sql`UPDATE auth_sessions SET revoked_at = ${revokedAt} WHERE jti = ${jti} AND aud = ${aud}`;
  },
};
