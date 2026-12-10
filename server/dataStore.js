import { authoriseStoragePath, createStorageToken } from './storeLogic.js';

const isNodeTestRunner = () => Boolean(process.env.NODE_TEST_CONTEXT || process.env.ZESTMED_FORCE_SQLITE_TEST === 'true');
export const isPostgresEnabled = () => !isNodeTestRunner() && Boolean(String(process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim());
export const isBlobStorageEnabled = () => !isNodeTestRunner() && Boolean(String(process.env.BLOB_READ_WRITE_TOKEN || '').trim());

let sqliteModulePromise = null;
let postgresModulePromise = null;
let blobModulePromise = null;

const getSqliteModule = async () => {
  if (!sqliteModulePromise) sqliteModulePromise = import('./sqliteStore.js');
  return sqliteModulePromise;
};

const getPostgresModule = async () => {
  if (!postgresModulePromise) postgresModulePromise = import('./postgresStore.js');
  return postgresModulePromise;
};

const getBlobModule = async () => {
  if (!blobModulePromise) blobModulePromise = import('./blobStorage.js');
  return blobModulePromise;
};

export const executeDatabaseQuery = async (spec, user = null, options = {}) => {
  if (isPostgresEnabled()) {
    const pg = await getPostgresModule();
    return pg.executePostgresQuery(spec, user, options);
  }
  const sq = await getSqliteModule();
  return sq.executeSqliteQuery(spec, user, options);
};

export const getRowsForTable = async (table) => {
  if (isPostgresEnabled()) {
    const pg = await getPostgresModule();
    return (await pg.pgRowsForTable(table)).map(({ row }) => row);
  }
  const sq = await getSqliteModule();
  return sq.sqliteDatabase.prepare(`SELECT data_json FROM "${table}"`).all().map(({ data_json }) => JSON.parse(data_json));
};

export const getOrCreateMetadataSecret = async (key, generator) => {
  if (isPostgresEnabled()) {
    const pg = await getPostgresModule();
    return pg.pgGetOrCreateMetadata(key, generator);
  }
  const sq = await getSqliteModule();
  const get = sq.sqliteDatabase.prepare('SELECT value FROM app_metadata WHERE key = ?');
  const set = sq.sqliteDatabase.prepare('INSERT INTO app_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
  let secret = get.get(key)?.value;
  if (!secret) {
    set.run(key, generator());
    secret = get.get(key)?.value;
  }
  return secret;
};

export const getStorageSigningSecret = async () => {
  if (isPostgresEnabled()) {
    const pg = await getPostgresModule();
    return pg.pgGetStorageSigningSecret();
  }
  const sq = await getSqliteModule();
  return sq.getSqliteStorageSigningSecret ? sq.getSqliteStorageSigningSecret() : getOrCreateMetadataSecret('storage_signing_secret', () => '');
};

export const createSignedStorageToken = async (bucket, path) => {
  if (isPostgresEnabled() || isBlobStorageEnabled()) {
    const secret = await getStorageSigningSecret();
    return createStorageToken(bucket, path, secret);
  }
  const sq = await getSqliteModule();
  return sq.createStorageToken(bucket, path);
};

export const saveFileToStorage = async (payload, user) => {
  if (isBlobStorageEnabled()) {
    const blob = await getBlobModule();
    const secret = await getStorageSigningSecret();
    return blob.saveBlobStorageFile(payload, user, secret);
  }
  const sq = await getSqliteModule();
  return sq.saveStorageFile(payload, user);
};

export const readFileFromStorage = async (query) => {
  if (isBlobStorageEnabled()) {
    const blob = await getBlobModule();
    const secret = await getStorageSigningSecret();
    return blob.readBlobStorageFile(query, secret);
  }
  const sq = await getSqliteModule();
  return sq.readStorageFile(query);
};

export const deleteFilesFromStorage = async (payload, user) => {
  if (isBlobStorageEnabled()) {
    const blob = await getBlobModule();
    return blob.deleteBlobStorageFiles(payload, user);
  }
  const sq = await getSqliteModule();
  return sq.deleteStorageFiles(payload, user);
};

export { authoriseStoragePath };

export const getAuthStore = async () => {
  if (isPostgresEnabled()) {
    const pg = await getPostgresModule();
    return pg.pgAuthStore;
  }
  const sq = await getSqliteModule();
  const db = sq.sqliteDatabase;
  return {
    getStaffChallenge(phone) {
      return db.prepare('SELECT * FROM staff_auth_challenges WHERE phone = ?').get(phone) || null;
    },
    upsertStaffChallenge({ phone, role, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil }) {
      db.prepare(`INSERT INTO staff_auth_challenges
        (phone, role, otp_hash, expires_at, attempts, resend_after, request_window_started, request_count, locked_until)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(phone) DO UPDATE SET role=excluded.role, otp_hash=excluded.otp_hash, expires_at=excluded.expires_at,
          attempts=excluded.attempts, resend_after=excluded.resend_after, request_window_started=excluded.request_window_started,
          request_count=excluded.request_count, locked_until=excluded.locked_until`)
        .run(phone, role, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil);
    },
    deleteStaffChallenge(phone) {
      db.prepare('DELETE FROM staff_auth_challenges WHERE phone = ?').run(phone);
    },
    getPatientChallenge(phone) {
      return db.prepare('SELECT * FROM patient_auth_challenges WHERE phone = ?').get(phone) || null;
    },
    upsertPatientChallenge({ phone, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil }) {
      db.prepare(`INSERT INTO patient_auth_challenges
        (phone, otp_hash, expires_at, attempts, resend_after, request_window_started, request_count, locked_until)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(phone) DO UPDATE SET otp_hash=excluded.otp_hash, expires_at=excluded.expires_at,
          attempts=excluded.attempts, resend_after=excluded.resend_after, request_window_started=excluded.request_window_started,
          request_count=excluded.request_count, locked_until=excluded.locked_until`)
        .run(phone, otpHash, expiresAt, attempts, resendAfter, windowStarted, requestCount, lockedUntil);
    },
    deletePatientChallenge(phone) {
      db.prepare('DELETE FROM patient_auth_challenges WHERE phone = ?').run(phone);
    },
    insertSession({ jti, tokenHash, aud, userId, phone, name, email, role, expiresAt, createdAt }) {
      db.prepare(`INSERT INTO auth_sessions
        (jti, token_hash, aud, user_id, phone, name, email, role, expires_at, revoked_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`)
        .run(jti, tokenHash, aud, userId, phone, name, email, role, expiresAt, createdAt);
    },
    findSessionByTokenHash(tokenHash, aud) {
      return db.prepare('SELECT * FROM auth_sessions WHERE token_hash = ? AND aud = ?').get(tokenHash, aud) || null;
    },
    revokeSessionByJti(jti, aud, revokedAt) {
      db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE jti = ? AND aud = ?').run(revokedAt, jti, aud);
    },
  };
};
