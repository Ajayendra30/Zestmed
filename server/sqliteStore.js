import { DatabaseSync } from 'node:sqlite';
import dotenv from 'dotenv';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';

dotenv.config({ path: '.env.local' });
dotenv.config();

export const SQLITE_TABLES = Object.freeze([
  'profiles', 'roles', 'user_roles', 'addresses', 'medicine_categories', 'medicines',
  'orders', 'order_items', 'diagnostic_tests', 'health_packages', 'lab_executives',
  'test_bookings', 'doctor_appointments', 'physiotherapy_bookings', 'surgery_bookings',
  'wellness_bookings', 'payments', 'inquiries', 'doctors', 'wellness_packages',
  'physiotherapy_services',
  'audit_logs', 'reviews', 'prescriptions', 'login_history', 'notifications',
  'patient_otps', 'health_records', 'reports', 'system_settings',
]);

const TABLE_UNIQUE_FIELDS = Object.freeze({
  profiles: ['phone'],
  roles: ['name'],
  medicine_categories: ['slug'],
  medicines: ['sku', 'medicine_code'],
  orders: ['order_number'],
  diagnostic_tests: ['test_code'],
  health_packages: ['package_code'],
  lab_executives: ['employee_id'],
  test_bookings: ['booking_number'],
  doctor_appointments: ['appointment_number'],
  physiotherapy_bookings: ['booking_number'],
  surgery_bookings: ['booking_number'],
  wellness_bookings: ['booking_number'],
  payments: ['transaction_id', 'razorpay_payment_id'],
  reviews: ['review_number'],
});

const PUBLIC_READ_TABLES = new Set([
  'medicine_categories', 'medicines', 'diagnostic_tests', 'health_packages',
  'wellness_packages', 'doctors', 'physiotherapy_services', 'reviews',
]);
const PERSONAL_TABLES = new Set([
  'profiles', 'orders', 'test_bookings', 'doctor_appointments', 'physiotherapy_bookings',
  'surgery_bookings', 'wellness_bookings', 'payments', 'prescriptions', 'login_history',
  'health_records', 'reports', 'notifications',
]);
const CATALOG_TABLES = new Set([
  'medicine_categories', 'medicines', 'diagnostic_tests', 'health_packages',
  'wellness_packages', 'doctors', 'physiotherapy_services',
]);
const ADMIN_MANAGED_CATALOG_TABLES = new Set(['doctors', 'health_packages', 'wellness_packages', 'physiotherapy_services']);
const ADMIN_ACCOUNT_ROLES = new Set(['admin', 'administrator', 'super admin', 'super administrator', 'site admin']);
const ADMIN_ROLES = new Set(['admin', 'administrator', 'super admin', 'super administrator', 'site admin', 'lab executive', 'lab']);
const STORAGE_BUCKETS = new Set(['prescriptions', 'medicines', 'lab-tests', 'catalog', 'avatars']);
const STORAGE_ROOT = resolve(
  process.env.SQLITE_STORAGE_PATH || resolve(process.cwd(), 'data', 'uploads'),
);

// SQLite's file buckets are durable folders, not database tables. Initialize
// each configured bucket at startup so uploads never depend on manual setup.
mkdirSync(STORAGE_ROOT, { recursive: true });
for (const bucket of STORAGE_BUCKETS) {
  mkdirSync(resolve(STORAGE_ROOT, bucket), { recursive: true });
}

const configuredPath = String(process.env.SQLITE_DATABASE_PATH || '').trim();
export const sqliteDatabasePath = configuredPath
  ? resolve(configuredPath)
  : resolve(process.cwd(), 'data', 'zestmed.sqlite');

mkdirSync(dirname(sqliteDatabasePath), { recursive: true });
export const sqliteDatabase = new DatabaseSync(sqliteDatabasePath);
sqliteDatabase.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const quoteIdentifier = (identifier) => `"${String(identifier).replaceAll('"', '""')}"`;

for (const table of SQLITE_TABLES) {
  sqliteDatabase.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table)} (record_id TEXT PRIMARY KEY, data_json TEXT NOT NULL CHECK (json_valid(data_json)))`);
  sqliteDatabase.exec(`CREATE INDEX IF NOT EXISTS ${quoteIdentifier(`idx_${table}_created_at`)} ON ${quoteIdentifier(table)} (json_extract(data_json, '$.created_at'))`);
  for (const field of TABLE_UNIQUE_FIELDS[table] || []) {
    sqliteDatabase.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(`ux_${table}_${field}`)} ON ${quoteIdentifier(table)} (json_extract(data_json, '$.${field}')) WHERE json_extract(data_json, '$.${field}') IS NOT NULL`
    );
  }
}
sqliteDatabase.exec(`CREATE UNIQUE INDEX IF NOT EXISTS "doctor_appointments_active_slot_unique"
  ON "doctor_appointments" (
    json_extract(data_json, '$.doctor_name'),
    json_extract(data_json, '$.appointment_date'),
    json_extract(data_json, '$.appointment_time')
  )
  WHERE json_extract(data_json, '$.doctor_name') IS NOT NULL
    AND json_extract(data_json, '$.appointment_date') IS NOT NULL
    AND json_extract(data_json, '$.appointment_time') IS NOT NULL
    AND lower(ifnull(json_extract(data_json, '$.status'), '')) NOT LIKE '%cancel%'
    AND lower(ifnull(json_extract(data_json, '$.status'), '')) NOT LIKE '%reject%'
    AND lower(ifnull(json_extract(data_json, '$.status'), '')) NOT LIKE '%declin%'`);
sqliteDatabase.exec(`CREATE TABLE IF NOT EXISTS "app_metadata" (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
// Server-side staff authentication state. These internal tables are deliberately
// excluded from SQLITE_TABLES so the generic data API cannot read or mutate them.
sqliteDatabase.exec(`CREATE TABLE IF NOT EXISTS "staff_auth_challenges" (
  phone TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  resend_after INTEGER NOT NULL,
  request_window_started INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  locked_until INTEGER NOT NULL DEFAULT 0
)`);
sqliteDatabase.exec(`CREATE TABLE IF NOT EXISTS "patient_auth_challenges" (
  phone TEXT PRIMARY KEY,
  otp_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  resend_after INTEGER NOT NULL,
  request_window_started INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  locked_until INTEGER NOT NULL DEFAULT 0
)`);
sqliteDatabase.exec(`CREATE TABLE IF NOT EXISTS "auth_sessions" (
  jti TEXT PRIMARY KEY,
  token_hash TEXT,
  aud TEXT,
  user_id TEXT NOT NULL,
  phone TEXT NOT NULL,
  name TEXT,
  email TEXT,
  role TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
)`);
const existingSessionCols = new Set(
  sqliteDatabase.prepare('PRAGMA table_info("auth_sessions")').all().map((column) => column.name),
);
for (const [col, def] of [
  ['token_hash', 'TEXT'],
  ['aud', 'TEXT'],
  ['name', 'TEXT'],
  ['email', 'TEXT'],
]) {
  if (!existingSessionCols.has(col)) {
    sqliteDatabase.exec(`ALTER TABLE "auth_sessions" ADD COLUMN ${quoteIdentifier(col)} ${def}`);
  }
}
sqliteDatabase.exec('CREATE INDEX IF NOT EXISTS "idx_auth_sessions_phone" ON "auth_sessions" (phone)');
sqliteDatabase.exec('CREATE INDEX IF NOT EXISTS "idx_auth_sessions_token_hash" ON "auth_sessions" (token_hash)');

const metaGet = sqliteDatabase.prepare('SELECT value FROM app_metadata WHERE key = ?');
const metaSet = sqliteDatabase.prepare('INSERT INTO app_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
let storageSigningSecret = metaGet.get('storage_signing_secret')?.value;
if (!storageSigningSecret) {
  storageSigningSecret = randomUUID() + randomUUID();
  metaSet.run('storage_signing_secret', storageSigningSecret);
}

const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const normalizedRole = (user) => String(user?.role || '').trim().toLowerCase().replaceAll('_', ' ');
const isPrivileged = (user) => ADMIN_ROLES.has(normalizedRole(user));

const rowsForTable = (table) => {
  if (!SQLITE_TABLES.includes(table)) throw new Error(`Unknown local database table: ${table}`);
  const rows = sqliteDatabase.prepare(`SELECT record_id, data_json FROM ${quoteIdentifier(table)}`).all();
  return rows.map(({ record_id, data_json }) => ({ record_id, row: JSON.parse(data_json) }));
};

const currentProfileId = (user) => {
  const phone = normalizePhone(user?.phone || user?.contact || '');
  if (!phone) return null;
  const profile = rowsForTable('profiles').find(({ row }) => normalizePhone(row.phone) === phone);
  return profile?.row.id || null;
};

const isRowOwnedBy = (table, row, user, profileId) => {
  const phone = normalizePhone(user?.phone || user?.contact || '');
  if (!phone) return false;
  if (table === 'profiles') return normalizePhone(row.phone) === phone;
  if (row.profile_id && profileId) return String(row.profile_id) === String(profileId);
  const rowPhone = normalizePhone(row.phone || row.patient_phone || row.customer_phone || row.phone_number);
  if (rowPhone && rowPhone === phone) return true;
  if (row.user_id && user?.id && String(row.user_id) === String(user.id)) return true;
  if (row.userId && user?.id && String(row.userId) === String(user.id)) return true;
  if (table === 'payments' && row.booking_id) {
    return rowsForTable('orders').some(({ row: booking }) =>
      String(booking.order_number || booking.id) === String(row.booking_id) && isRowOwnedBy('orders', booking, user, profileId)
    );
  }
  return false;
};

const propertyValue = (row, path) => {
  const key = String(path || '');
  const arrowIndex = key.indexOf('->>');
  if (arrowIndex >= 0) {
    const baseKey = key.slice(0, arrowIndex);
    const nestedKey = key.slice(arrowIndex + 3).replaceAll('"', '');
    let baseValue = row[baseKey];
    if (typeof baseValue === 'string') {
      try { baseValue = JSON.parse(baseValue); } catch { return undefined; }
    }
    return baseValue?.[nestedKey];
  }
  return row[key];
};

const asComparable = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const wildcardRegex = (pattern, insensitive) => {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.');
  return new RegExp(`^${escaped}$`, insensitive ? 'i' : '');
};

const matchesOperator = (row, { column, operator, value }) => {
  const actual = propertyValue(row, column);
  switch (String(operator || 'eq').toLowerCase()) {
    case 'eq': return actual === value || asComparable(actual) === asComparable(value);
    case 'neq': return !(actual === value || asComparable(actual) === asComparable(value));
    case 'is': return value === 'null' || value === null ? actual === null || actual === undefined : actual === value;
    case 'gt': return actual > value;
    case 'gte': return actual >= value;
    case 'lt': return actual < value;
    case 'lte': return actual <= value;
    case 'like': return wildcardRegex(value, false).test(String(actual ?? ''));
    case 'ilike': return wildcardRegex(value, true).test(String(actual ?? ''));
    case 'in': return Array.isArray(value) && value.some((item) => asComparable(item) === asComparable(actual));
    case 'contains':
      if (Array.isArray(actual)) return Array.isArray(value) ? value.every((item) => actual.some((itemActual) => asComparable(itemActual) === asComparable(item))) : actual.some((item) => asComparable(item) === asComparable(value));
      if (actual && value && typeof actual === 'object' && typeof value === 'object') return Object.entries(value).every(([key, item]) => asComparable(actual[key]) === asComparable(item));
      return false;
    default: return false;
  }
};

const splitTopLevel = (text) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
};

const parseExpression = (text) => {
  const expression = String(text || '').trim();
  const group = /^(and|or)\((.*)\)$/i.exec(expression);
  if (group) return { type: group[1].toLowerCase(), terms: splitTopLevel(group[2]).map(parseExpression) };
  const topLevelTerms = splitTopLevel(expression);
  if (topLevelTerms.length > 1) return { type: 'or', terms: topLevelTerms.map(parseExpression) };
  const filter = /^(.+?)\.(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs)\.(.*)$/i.exec(expression);
  if (!filter) return { type: 'invalid' };
  let value = filter[3];
  const operator = filter[2].toLowerCase() === 'cs' ? 'contains' : filter[2].toLowerCase();
  if (operator === 'in') value = value.replace(/^\(|\)$/g, '').split(',').map((part) => part.trim().replace(/^"|"$/g, ''));
  if (operator === 'is' && value.toLowerCase() === 'null') value = null;
  return { type: 'filter', filter: { column: filter[1], operator, value } };
};

const evaluateExpression = (row, expression) => {
  if (expression.type === 'filter') return matchesOperator(row, expression.filter);
  if (expression.type === 'and') return expression.terms.every((term) => evaluateExpression(row, term));
  if (expression.type === 'or') return expression.terms.some((term) => evaluateExpression(row, term));
  return false;
};

const newRowId = () => randomUUID();
const normalizeRow = (input) => {
  const row = { ...input };
  const now = new Date().toISOString();
  if (!row.id) row.id = newRowId();
  if (!row.created_at) row.created_at = now;
  if (!row.updated_at) row.updated_at = now;
  return row;
};

const duplicateForUniqueFields = (table, row, skipRecordId = null) => {
  const uniqueFields = TABLE_UNIQUE_FIELDS[table] || [];
  if (!uniqueFields.length) return null;
  const uniqueMatch = rowsForTable(table).find(({ record_id, row: existing }) =>
    record_id !== skipRecordId && uniqueFields.some((field) =>
      row[field] !== undefined && row[field] !== null && asComparable(existing[field]) === asComparable(row[field])
    )
  );
  if (uniqueMatch) return { ...uniqueMatch, constraint: 'unique' };

  if (table !== 'doctor_appointments') return null;
  const active = (status) => !/(cancel|reject|declin)/i.test(String(status || ''));
  const slotMatch = rowsForTable(table).find(({ record_id, row: existing }) =>
    record_id !== skipRecordId && active(existing.status) && active(row.status) &&
    ['doctor_name', 'appointment_date', 'appointment_time'].every((field) =>
      row[field] !== undefined && row[field] !== null && asComparable(existing[field]) === asComparable(row[field])
    )
  );
  return slotMatch ? { ...slotMatch, constraint: 'doctor_appointments_active_slot_unique' } : null;
};

const recordIdFor = (row) => String(row.id || newRowId());
const insertRecord = (table, row) => {
  const normalized = normalizeRow(row);
  const duplicate = duplicateForUniqueFields(table, normalized);
  if (duplicate) {
    const error = new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
      ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
      : `A record with the same unique value already exists in ${table}.`);
    error.code = '23505';
    throw error;
  }
  const recordId = recordIdFor(normalized);
  sqliteDatabase.prepare(`INSERT INTO ${quoteIdentifier(table)} (record_id, data_json) VALUES (?, ?)`).run(recordId, JSON.stringify(normalized));
  return normalized;
};

const scopedRecords = (table, user, trusted) => {
  const all = rowsForTable(table);
  if (trusted || isPrivileged(user) || PUBLIC_READ_TABLES.has(table)) return all;
  const profileId = currentProfileId(user);
  return all.filter(({ row }) => isRowOwnedBy(table, row, user, profileId));
};

const canReadPublicly = (table) => PUBLIC_READ_TABLES.has(table);

const authoriseWrite = (table, operation, row, user, trusted) => {
  if (trusted) return row;
  const role = normalizedRole(user);
  if (['test_bookings', 'wellness_bookings'].includes(table) && ['insert', 'upsert'].includes(operation) && !isPrivileged(user)) {
    // Enforce review at the persistence boundary too; a patient cannot submit
    // a client-selected Confirmed/Pending Collection status through the
    // compatibility database API.
    row.status = 'Pending Approval';
  }
  if (isPrivileged(user)) return row;
  if (table === 'inquiries' && operation === 'insert') return row;
  if (table === 'reviews' && operation === 'insert') return row;
  if (table === 'audit_logs' && operation === 'insert') {
    const userId = row.user_id || row.userId;
    const phone = row.user_phone || row.phone || row.patient_phone;
    if ((user?.id && userId && String(userId) === String(user.id)) || normalizePhone(phone) === normalizePhone(user?.phone || user?.contact)) return row;
  }
  if (table === 'payments') throw new Error('Payment records can only be written by the verified payment service.');
  if (CATALOG_TABLES.has(table)) throw new Error('Catalog changes require an administrator account.');
  if (PERSONAL_TABLES.has(table)) {
    const phone = normalizePhone(user?.phone || user?.contact || '');
    if (!phone) throw new Error('Sign in before changing patient records.');
    const recordPhone = normalizePhone(row.phone || row.patient_phone || row.customer_phone || phone);
    if (table !== 'profiles' && recordPhone !== phone) throw new Error('The record does not belong to the signed-in patient.');
    if (table === 'profiles' && row.phone && normalizePhone(row.phone) !== phone) throw new Error('A patient can only change their own profile.');
    if (table === 'profiles' && operation !== 'update') row.id = `PAT-${randomUUID()}`;
    row.phone = table === 'profiles' ? row.phone || user.phone || user.contact : row.phone || user.phone || user.contact;
    if (table !== 'profiles') row.profile_id = row.profile_id || currentProfileId(user) || null;
    return row;
  }
  if (!user) throw new Error('Sign in before changing database records.');
  if (table === 'inquiries' || table === 'reviews') throw new Error('Only administrators can change saved records.');
  if (role.includes('lab')) return row;
  throw new Error('This database change is not allowed for this account.');
};

const assertPermanentMedicineImageReferences = (table, record) => {
  if (table !== 'medicines') return;
  const images = [record.image_url, record.imageUrl, record.image, ...(Array.isArray(record.images) ? record.images : [])];
  if (images.some((image) => typeof image === 'string' && /^(blob:|data:)/i.test(image.trim()))) {
    throw Object.assign(new Error('Medicine image references must point to a permanent server-stored file.'), {
      statusCode: 400,
      code: 'TEMPORARY_IMAGE_REFERENCE',
    });
  }
};

const assertActiveBookingCatalogReference = (table, record) => {
  const reference = {
    doctor_appointments: ['doctor_id', 'doctors', ['id', 'doctor_id']],
    surgery_bookings: ['package_id', 'health_packages', ['id', 'package_code']],
    wellness_bookings: ['package_id', 'wellness_packages', ['id', 'package_code']],
    physiotherapy_bookings: ['service_id', 'physiotherapy_services', ['id', 'service_code']],
  }[table];
  if (!reference) return;
  const [field, catalogTable, idFields] = reference;
  const requestedId = record[field];
  if (requestedId === undefined || requestedId === null || requestedId === '') return;
  const found = rowsForTable(catalogTable).some(({ row }) => {
    const sameId = idFields.some((idField) => asComparable(row[idField]) === asComparable(requestedId));
    const active = row.is_active !== false && row.is_active !== 0 && String(row.is_active).toLowerCase() !== 'false' && !row.archived_at;
    const available = row.is_available !== false && row.is_available !== 0 && String(row.is_available).toLowerCase() !== 'false';
    return sameId && active && available;
  });
  if (!found) {
    throw Object.assign(new Error('This service is no longer available for new bookings.'), {
      statusCode: 409,
      code: 'CATALOG_ITEM_UNAVAILABLE',
    });
  }
};

const isInsertPublicAllowed = (table) => table === 'inquiries' || table === 'reviews';
const stripPatientProfilePrivileges = (record) => {
  const safeRecord = { ...record };
  for (const field of [
    'id', 'user_id', 'role', 'roles', 'user_roles', 'account_role', 'staff_role',
    'role_id', 'is_admin', 'is_super_admin', 'is_staff', 'permissions',
  ]) delete safeRecord[field];
  return safeRecord;
};

export const executeSqliteQuery = (spec, user = null, { trusted = false } = {}) => {
  const table = String(spec?.table || '');
  const operation = String(spec?.operation || 'select').toLowerCase();
  if (!SQLITE_TABLES.includes(table)) return { data: null, error: { code: 'TABLE_NOT_ALLOWED', message: `Unknown database table: ${table}` } };
  if (!['select', 'insert', 'upsert', 'update', 'delete'].includes(operation)) return { data: null, error: { code: 'OPERATION_NOT_ALLOWED', message: `Unsupported database operation: ${operation}` } };

  try {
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
      let matches = scopedRecords(table, user, trusted);
      matches = matches.filter(({ row }) => (spec.filters || []).every((filter) => matchesOperator(row, filter)));
      matches = matches.filter(({ row }) => (spec.notFilters || []).every((filter) => !matchesOperator(row, filter)));
      for (const expression of spec.orFilters || []) {
        const parsed = parseExpression(expression);
        matches = matches.filter(({ row }) => evaluateExpression(row, parsed));
      }
      const total = matches.length;
      for (const order of [...(spec.orders || [])].reverse()) {
        matches.sort((a, b) => {
          const left = propertyValue(a.row, order.column);
          const right = propertyValue(b.row, order.column);
          const compare = left == null && right == null ? 0 : left == null ? -1 : right == null ? 1 : left > right ? 1 : left < right ? -1 : 0;
          return order.ascending ? compare : -compare;
        });
      }
      if (Array.isArray(spec.range)) matches = matches.slice(spec.range[0], spec.range[1] + 1);
      if (spec.limit !== null && spec.limit !== undefined) matches = matches.slice(0, spec.limit);
      return { data: matches.map(({ row }) => row), error: null, count: total };
    }

    if (!trusted && !user && !(isInsertPublicAllowed(table) && ['insert', 'upsert'].includes(operation))) {
      return { data: null, error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in before changing database records.' } };
    }

    if (operation === 'insert' || operation === 'upsert') {
      const inputRows = Array.isArray(spec.rows) ? spec.rows : [];
      const inserted = [];
      sqliteDatabase.exec('BEGIN IMMEDIATE');
      try {
        for (const input of inputRows) {
          let normalizedInput = normalizeRow(input || {});
          if (!trusted && !privileged && table === 'profiles') normalizedInput = stripPatientProfilePrivileges(normalizedInput);
          assertPermanentMedicineImageReferences(table, normalizedInput);
          assertActiveBookingCatalogReference(table, normalizedInput);
          const candidate = authoriseWrite(table, operation, normalizedInput, user, trusted);
          const conflictFields = String(spec.upsertOptions?.onConflict || 'id').split(',').map((field) => field.trim()).filter(Boolean);
          const conflict = operation === 'upsert'
            ? rowsForTable(table).find(({ row }) => conflictFields.some((field) => asComparable(row[field]) === asComparable(candidate[field])))
            : null;
          if (conflict) {
            const merged = normalizeRow({ ...conflict.row, ...candidate, id: conflict.row.id });
            const duplicate = duplicateForUniqueFields(table, merged, conflict.record_id);
            if (duplicate) throw Object.assign(new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
              ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
              : `A record with the same unique value already exists in ${table}.`), { code: '23505' });
            sqliteDatabase.prepare(`UPDATE ${quoteIdentifier(table)} SET data_json = ? WHERE record_id = ?`).run(JSON.stringify(merged), conflict.record_id);
            inserted.push(merged);
          } else {
            inserted.push(insertRecord(table, candidate));
          }
        }
        sqliteDatabase.exec('COMMIT');
      } catch (error) {
        sqliteDatabase.exec('ROLLBACK');
        throw error;
      }
      return { data: inserted, error: null, count: inserted.length };
    }

    if (!privileged && CATALOG_TABLES.has(table)) {
      return { data: null, error: { code: 'FORBIDDEN', message: 'Catalog changes require an administrator account.' } };
    }
    if (table === 'payments' && !trusted) {
      return { data: null, error: { code: 'FORBIDDEN', message: 'Payment records can only be changed by the payment service.' } };
    }

    const selected = scopedRecords(table, user, trusted)
      .filter(({ row }) => (spec.filters || []).every((filter) => matchesOperator(row, filter)))
      .filter(({ row }) => (spec.notFilters || []).every((filter) => !matchesOperator(row, filter)))
      .filter(({ row }) => (spec.orFilters || []).every((expression) => evaluateExpression(row, parseExpression(expression))));
    sqliteDatabase.exec('BEGIN IMMEDIATE');
    try {
      const changed = [];
      for (const item of selected) {
        if (operation === 'delete') {
          sqliteDatabase.prepare(`DELETE FROM ${quoteIdentifier(table)} WHERE record_id = ?`).run(item.record_id);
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
          const updated = authoriseWrite(table, operation, { ...item.row, ...values }, user, trusted);
          updated.updated_at = new Date().toISOString();
          const duplicate = duplicateForUniqueFields(table, updated, item.record_id);
          if (duplicate) throw Object.assign(new Error(duplicate.constraint === 'doctor_appointments_active_slot_unique'
            ? 'doctor_appointments_active_slot_unique: this active doctor appointment slot is already booked.'
            : `A record with the same unique value already exists in ${table}.`), { code: '23505' });
          sqliteDatabase.prepare(`UPDATE ${quoteIdentifier(table)} SET data_json = ? WHERE record_id = ?`).run(JSON.stringify(updated), item.record_id);
          changed.push(updated);
        }
      }
      sqliteDatabase.exec('COMMIT');
      return { data: changed, error: null, count: changed.length };
    } catch (error) {
      sqliteDatabase.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    return { data: null, error: { code: error.code || 'SQLITE_ERROR', message: error.message || 'SQLite request failed.' } };
  }
};

export const getSqliteStorageSigningSecret = () => storageSigningSecret;
export const createStorageToken = (bucket, path) => createHmac('sha256', storageSigningSecret).update(`${bucket}:${path}`).digest('hex');

export const verifyStorageToken = (bucket, path, token) => {
  if (!token) return false;
  const expected = createStorageToken(bucket, path);
  try {
    const expectedBytes = Buffer.from(expected, 'hex');
    const suppliedBytes = Buffer.from(String(token), 'hex');
    return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
  } catch {
    return false;
  }
};

const safeStoragePath = (bucket, filePath) => {
  if (!STORAGE_BUCKETS.has(bucket)) throw new Error('Unknown file storage bucket.');
  const root = resolve(STORAGE_ROOT, bucket);
  const file = resolve(root, String(filePath || ''));
  if (!file.startsWith(`${root}${sep}`)) throw new Error('Invalid file path.');
  return file;
};

export const authoriseStoragePath = (bucket, requestedPath, user) => {
  if (!STORAGE_BUCKETS.has(bucket)) throw new Error('Unknown file storage bucket.');
  const path = String(requestedPath || '').replace(/^\/+/, '');
  if (!path || path.split(/[\\/]/).some((part) => part === '..')) throw new Error('Invalid file path.');
  if (bucket === 'prescriptions' || bucket === 'avatars') {
    if (isPrivileged(user)) return path;
    const phone = normalizePhone(user?.phone || user?.contact || '');
    if (!phone) throw new Error(`A patient account is required for ${bucket === 'avatars' ? 'profile avatar' : 'prescription'} files.`);
    return path.startsWith(`${phone}/`) ? path : `${phone}/${path}`;
  }
  if (bucket === 'catalog' && !['admin', 'administrator', 'super admin', 'super administrator', 'site admin'].includes(normalizedRole(user))) {
    throw Object.assign(new Error('Administrator access is required for catalog images.'), { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (!isPrivileged(user) && !normalizedRole(user).includes('lab')) {
    throw new Error('Administrator access is required for catalog files.');
  }
  return path;
};

export const saveStorageFile = ({ bucket, path, contentType, data, upsert }, user) => {
  if (!user) throw new Error('Sign in before uploading files.');
  const scopedPath = authoriseStoragePath(bucket, path, user);
  const file = safeStoragePath(bucket, scopedPath);
  if (existsSync(file) && !upsert) throw new Error('The file already exists.');
  const buffer = Buffer.from(String(data || ''), 'base64');
  if (!buffer.length) throw new Error('The uploaded file is empty.');
  if (bucket === 'medicines' || bucket === 'catalog' || bucket === 'avatars') {
    const extension = extname(file).toLowerCase();
    const expectedMime = ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[extension];
    const suppliedMime = String(contentType || expectedMime || '').split(';')[0].trim().toLowerCase();
    const validMime = suppliedMime === expectedMime || (['.jpg', '.jpeg'].includes(extension) && suppliedMime === 'image/jpg');
    if (!expectedMime || !validMime) {
      throw Object.assign(new Error('Catalog images must be JPG, JPEG, PNG, or WebP files.'), { statusCode: 400, code: 'INVALID_IMAGE_TYPE' });
    }
    if (buffer.length > 10 * 1024 * 1024) {
      throw Object.assign(new Error('Catalog images must not exceed 10 MB.'), { statusCode: 413, code: 'IMAGE_TOO_LARGE' });
    }

    const signatureValid = extension === '.jpg' || extension === '.jpeg'
      ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : extension === '.png'
        ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if (!signatureValid) {
      throw Object.assign(new Error('The uploaded file content does not match its image format.'), { statusCode: 400, code: 'INVALID_IMAGE_CONTENT' });
    }
  } else if (bucket === 'lab-tests' && scopedPath.startsWith('reports/')) {
    const extension = extname(file).toLowerCase();
    const expectedMime = ({ '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[extension];
    const suppliedMime = String(contentType || expectedMime || '').split(';')[0].trim().toLowerCase();
    if (!expectedMime || suppliedMime !== expectedMime) {
      throw Object.assign(new Error('Laboratory report files must be PDF, JPG, JPEG, PNG, or WebP.'), { statusCode: 400, code: 'INVALID_REPORT_TYPE' });
    }
    if (buffer.length > 15 * 1024 * 1024) {
      throw Object.assign(new Error('Laboratory report files must not exceed 15 MB.'), { statusCode: 413, code: 'REPORT_TOO_LARGE' });
    }
    const signatureValid = extension === '.pdf'
      ? buffer.subarray(0, 5).toString('ascii') === '%PDF-'
      : extension === '.jpg' || extension === '.jpeg'
        ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
        : extension === '.png'
          ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
          : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if (!signatureValid) {
      throw Object.assign(new Error('The uploaded report contents do not match the selected file format.'), { statusCode: 400, code: 'INVALID_REPORT_CONTENT' });
    }
  } else if (buffer.length > 20 * 1024 * 1024) {
    throw new Error('The file exceeds the 20 MB upload limit.');
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buffer);
  const token = createStorageToken(bucket, scopedPath);
  return { path: scopedPath, token, contentType: contentType || 'application/octet-stream', size: buffer.length };
};

export const readStorageFile = ({ bucket, path, token }) => {
  const file = safeStoragePath(bucket, path);
  const privateLabReport = bucket === 'lab-tests' && String(path || '').startsWith('reports/');
  const privateLegacyLabReport = bucket === 'medicines' && String(path || '').startsWith('lab-tests/reports/');
  if ((bucket === 'prescriptions' || bucket === 'avatars' || privateLabReport || privateLegacyLabReport) && !verifyStorageToken(bucket, path, token)) {
    throw Object.assign(new Error('A valid file access token is required.'), { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (!verifyStorageToken(bucket, path, token) && bucket !== 'medicines' && bucket !== 'lab-tests') throw new Error('A valid file access token is required.');
  const buffer = readFileSync(file);
  const ext = extname(file).toLowerCase();
  const mime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf' })[ext] || 'application/octet-stream';
  return { buffer, contentType: mime };
};

export const deleteStorageFiles = ({ bucket, paths = [] }, user) => {
  if (!user) throw new Error('Sign in before deleting files.');
  for (const path of paths) {
    const scopedPath = authoriseStoragePath(bucket, path, user);
    const file = safeStoragePath(bucket, scopedPath);
    if (existsSync(file)) unlinkSync(file);
  }
  return { removed: paths.length };
};
