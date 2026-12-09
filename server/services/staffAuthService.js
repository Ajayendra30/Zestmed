import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { getAuthStore, getOrCreateMetadataSecret, getRowsForTable } from '../dataStore.js';
import { ApiError } from '../utils/apiError.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 4;
const OTP_LOCKOUT_MS = 10 * 60 * 1000;
const OTP_RATE_WINDOW_MS = 5 * 60 * 1000;
const OTP_RATE_MAX = 4;
const STAFF_SESSION_TTL_SECONDS = 8 * 60 * 60;
const ISSUER = 'zestmed-api';
const AUDIENCE = 'zestmed-staff';
const DEFAULT_STAFF_TEST_OTP = '123456';

const isFixedOtpTestingEnabled = () =>
  process.env.OTP_TEST_MODE === 'true' ||
  (process.env.NODE_ENV === 'development' && process.env.OTP_DEV_MODE === 'true');

const getConfiguredStaffTestOtp = (role) => {
  if (!isFixedOtpTestingEnabled()) {
    throw new ApiError(
      503,
      'Staff testing OTP authentication is disabled in production.',
      'OTP_TESTING_DISABLED',
    );
  }
  const raw = role === 'admin'
    ? (process.env.ADMIN_TEST_OTP || process.env.STAFF_TEST_OTP || DEFAULT_STAFF_TEST_OTP)
    : (process.env.LAB_TEST_OTP || process.env.STAFF_TEST_OTP || DEFAULT_STAFF_TEST_OTP);
  const configured = String(raw).trim();
  if (!/^\d{6}$/.test(configured)) {
    throw new ApiError(503, 'Configured staff testing OTP must be a 6-digit numeric code.', 'AUTH_CONFIGURATION_ERROR');
  }
  return configured;
};

const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const normalizeRole = (value) => String(value || '').trim().toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ');
const adminRoles = new Set(['admin', 'administrator', 'super admin', 'super administrator', 'site admin']);
const activeStatus = (row) => {
  const isFalse = (value) => value === false || value === 0 || String(value).toLowerCase() === 'false';
  if (isFalse(row?.is_active) || isFalse(row?.active) || row?.deleted_at) return false;
  return !['inactive', 'disabled', 'suspended', 'terminated', 'blocked', 'deleted'].includes(normalizeRole(row?.status));
};

let persistedOtpKey;
const getOtpKey = async () => {
  if (persistedOtpKey) return persistedOtpKey;
  persistedOtpKey = await getOrCreateMetadataSecret('staff_otp_signing_secret', () => randomBytes(48).toString('base64url'));
  return persistedOtpKey;
};

const getAssignedRoleNames = (profile, roles = [], userRoles = []) => {
  const names = [profile.role, profile.account_role, profile.staff_role].filter(Boolean);
  const profileId = String(profile.id || profile.user_id || '');
  if (!profileId) return names.map(normalizeRole);
  for (const assignment of userRoles) {
    const assignedUserId = String(assignment.user_id || assignment.profile_id || '');
    if (assignedUserId !== profileId) continue;
    names.push(assignment.role, assignment.role_name, assignment.name);
    const roleId = String(assignment.role_id || '');
    if (roleId) names.push(roles.find((role) => String(role.id || role.role_id || '') === roleId)?.name);
  }
  return names.filter(Boolean).map(normalizeRole);
};

const findStaffAccount = async (requestedRole, phone) => {
  const [profiles, roles, userRoles] = await Promise.all([
    getRowsForTable('profiles'),
    getRowsForTable('roles'),
    getRowsForTable('user_roles'),
  ]);

  if (requestedRole === 'admin') {
    const profile = profiles.find((row) =>
      normalizePhone(row.phone || row.mobile || row.phone_number) === phone && activeStatus(row)
    );
    if (!profile || !getAssignedRoleNames(profile, roles, userRoles).some((role) => adminRoles.has(role))) return null;
    return {
      id: String(profile.id || profile.user_id || phone),
      name: String(profile.full_name || profile.name || 'Administrator'),
      phone,
      email: profile.email || undefined,
      role: 'Admin',
    };
  }

  const executives = await getRowsForTable('lab_executives');
  const executive = executives.find((row) =>
    normalizePhone(row.phone || row.mobile || row.phone_number || row.mobile_number || row.contact) === phone && activeStatus(row)
  );
  if (executive) {
    return {
      id: String(executive.id || executive.employee_id || phone),
      name: String(executive.full_name || executive.name || executive.executive_name || 'Lab Executive'),
      phone,
      email: executive.email || undefined,
      role: 'Lab Executive',
    };
  }

  const profile = profiles.find((row) =>
    normalizePhone(row.phone || row.mobile || row.phone_number) === phone && activeStatus(row)
  );
  if (!profile || !getAssignedRoleNames(profile, roles, userRoles).some((role) => ['lab executive', 'lab', 'lab staff'].includes(role))) return null;
  return {
    id: String(profile.id || profile.user_id || phone),
    name: String(profile.full_name || profile.name || 'Lab Executive'),
    phone,
    email: profile.email || undefined,
    role: 'Lab Executive',
  };
};

const otpDigest = async (phone, code) => createHmac('sha256', await getOtpKey()).update(`${phone}:${code}`).digest();
const hashSessionToken = (token) => createHash('sha256').update(String(token || '')).digest('hex');

export const requestStaffOtp = async (requestedRole, rawPhone) => {
  const role = normalizeRole(requestedRole);
  if (!['admin', 'lab'].includes(role)) throw new ApiError(400, 'Choose a valid staff portal.', 'INVALID_STAFF_ROLE');
  const phone = normalizePhone(rawPhone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.', 'INVALID_PHONE');

  const fixedOtp = getConfiguredStaffTestOtp(role);

  const account = await findStaffAccount(role, phone);
  if (!account) {
    console.warn(`[Staff OTP] No active ${role} account matched mobile ending ${phone.slice(-4)}.`);
    return { success: true, message: 'If this number is registered for this portal, proceed to enter your verification code.' };
  }

  const now = Date.now();
  const store = await getAuthStore();
  const existing = await store.getStaffChallenge(phone);
  if (Number(existing?.locked_until || 0) > now) throw new ApiError(429, 'Too many failed attempts. Please try again later.', 'OTP_LOCKED');
  if (Number(existing?.resend_after || 0) > now) throw new ApiError(429, 'Please wait before requesting another code.', 'OTP_COOLDOWN');

  const windowStarted = !existing || now - Number(existing.request_window_started || 0) >= OTP_RATE_WINDOW_MS
    ? now : Number(existing.request_window_started);
  const requestCount = windowStarted === now ? 1 : Number(existing.request_count || 0) + 1;
  if (requestCount > OTP_RATE_MAX) throw new ApiError(429, 'Too many verification requests. Please try again later.', 'OTP_RATE_LIMITED');

  const expiresAt = now + OTP_TTL_MS;
  await store.upsertStaffChallenge({
    phone,
    role,
    otpHash: (await otpDigest(phone, fixedOtp)).toString('hex'),
    expiresAt,
    attempts: 0,
    resendAfter: now + RESEND_COOLDOWN_MS,
    windowStarted,
    requestCount,
    lockedUntil: 0,
  });

  return {
    success: true,
    message: 'If this number is registered for this portal, proceed to enter your verification code.',
    expiresIn: OTP_TTL_MS / 1000,
    resendAfter: RESEND_COOLDOWN_MS / 1000,
  };
};

const createStaffSession = async (account) => {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + STAFF_SESSION_TTL_SECONDS;
  const jti = randomUUID();
  const token = `zm_stf_${randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(token);
  const claims = {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: account.id,
    id: account.id,
    phone: account.phone,
    name: account.name,
    ...(account.email ? { email: account.email } : {}),
    role: account.role,
    jti,
    iat: now,
    exp: expiresAt,
  };
  const store = await getAuthStore();
  await store.insertSession({
    jti,
    tokenHash,
    aud: AUDIENCE,
    userId: account.id,
    phone: account.phone,
    name: account.name,
    email: account.email || null,
    role: account.role,
    expiresAt: expiresAt * 1000,
    createdAt: now * 1000,
  });
  return { token, user: claims, expiresAt: expiresAt * 1000 };
};

export const verifyStaffOtp = async (requestedRole, rawPhone, rawCode) => {
  const role = normalizeRole(requestedRole);
  const phone = normalizePhone(rawPhone);
  const code = String(rawCode || '').trim();
  if (!['admin', 'lab'].includes(role) || !/^[6-9]\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) {
    throw new ApiError(400, 'Enter a valid mobile number and 6-digit code.', 'INVALID_OTP_INPUT');
  }

  const fixedOtp = getConfiguredStaffTestOtp(role);
  const now = Date.now();
  const store = await getAuthStore();
  const challenge = await store.getStaffChallenge(phone);
  if (Number(challenge?.locked_until || 0) > now) throw new ApiError(429, 'Too many failed attempts. Please try again later.', 'OTP_LOCKED');

  if (challenge && challenge.role === role && Number(challenge.expires_at) <= now) {
    await store.deleteStaffChallenge(phone);
    throw new ApiError(401, 'The verification session expired. Request a new code and try again.', 'OTP_INVALID_OR_EXPIRED');
  }

  const account = await findStaffAccount(role, phone);
  if (!account) {
    await store.deleteStaffChallenge(phone);
    throw new ApiError(403, 'This account is not authorized for the requested staff portal.', 'STAFF_ACCOUNT_UNAUTHORIZED');
  }

  const [supplied, expected] = await Promise.all([otpDigest(phone, code), otpDigest(phone, fixedOtp)]);
  const valid = expected.length === supplied.length && timingSafeEqual(expected, supplied);
  if (!valid) {
    const attempts = Number(challenge?.attempts || 0) + 1;
    const lockedUntil = attempts >= OTP_MAX_ATTEMPTS ? now + OTP_LOCKOUT_MS : 0;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - attempts);
    await store.upsertStaffChallenge({
      phone,
      role,
      otpHash: expected.toString('hex'),
      expiresAt: Number(challenge?.expires_at || (now + OTP_TTL_MS)),
      attempts,
      resendAfter: 0,
      windowStarted: Number(challenge?.request_window_started || now),
      requestCount: 1,
      lockedUntil,
    });
    throw new ApiError(
      lockedUntil ? 429 : 401,
      lockedUntil
        ? 'Too many failed attempts. This number is temporarily locked.'
        : `Incorrect OTP entered. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      lockedUntil ? 'OTP_LOCKED' : 'OTP_INCORRECT',
      { attemptsRemaining: remaining },
    );
  }

  await store.deleteStaffChallenge(phone);
  return createStaffSession(account);
};

const findDefaultStaffAccount = async (requestedRole) => {
  const role = normalizeRole(requestedRole);
  const [profiles, roles, userRoles] = await Promise.all([
    getRowsForTable('profiles'),
    getRowsForTable('roles'),
    getRowsForTable('user_roles'),
  ]);

  if (role === 'admin') {
    const profile = profiles.find((row) =>
      activeStatus(row) &&
      normalizePhone(row.phone || row.mobile || row.phone_number) &&
      getAssignedRoleNames(row, roles, userRoles).some((r) => adminRoles.has(r))
    );
    if (profile) {
      const phone = normalizePhone(profile.phone || profile.mobile || profile.phone_number);
      return {
        id: String(profile.id || profile.user_id || phone),
        name: String(profile.full_name || profile.name || 'ZESTMED Admin'),
        phone,
        email: profile.email || undefined,
        role: 'Admin',
      };
    }
    return { id: 'portal-admin', name: 'ZESTMED Admin', phone: '9999999999', role: 'Admin' };
  }

  const executives = await getRowsForTable('lab_executives');
  const executive = executives.find((row) =>
    activeStatus(row) &&
    normalizePhone(row.phone || row.mobile || row.phone_number || row.mobile_number || row.contact)
  );
  if (executive) {
    const phone = normalizePhone(executive.phone || executive.mobile || executive.phone_number || executive.mobile_number || executive.contact);
    return {
      id: String(executive.id || executive.employee_id || phone),
      name: String(executive.full_name || executive.name || executive.executive_name || 'ZESTMED Lab Executive'),
      phone,
      email: executive.email || undefined,
      role: 'Lab Executive',
    };
  }

  const labProfile = profiles.find((row) =>
    activeStatus(row) &&
    normalizePhone(row.phone || row.mobile || row.phone_number) &&
    getAssignedRoleNames(row, roles, userRoles).some((r) => ['lab executive', 'lab', 'lab staff'].includes(r))
  );
  if (labProfile) {
    const phone = normalizePhone(labProfile.phone || labProfile.mobile || labProfile.phone_number);
    return {
      id: String(labProfile.id || labProfile.user_id || phone),
      name: String(labProfile.full_name || labProfile.name || 'ZESTMED Lab Executive'),
      phone,
      email: labProfile.email || undefined,
      role: 'Lab Executive',
    };
  }

  return { id: 'portal-lab', name: 'ZESTMED Lab Executive', phone: '9876500002', role: 'Lab Executive' };
};

export const createDirectPortalSession = async (requestedRole) => {
  const role = normalizeRole(requestedRole);
  if (!['admin', 'lab'].includes(role)) throw new ApiError(400, 'Choose a valid staff portal.', 'INVALID_STAFF_ROLE');
  const account = await findDefaultStaffAccount(role);
  return createStaffSession(account);
};

export const verifyStaffAccessToken = async (token) => {
  if (typeof token !== 'string' || !token.startsWith('zm_stf_') || token.length > 512) return null;
  try {
    const tokenHash = hashSessionToken(token);
    const store = await getAuthStore();
    const session = await store.findSessionByTokenHash(tokenHash, AUDIENCE);
    if (!session || session.revoked_at || Number(session.expires_at) <= Date.now()) return null;
    if (session.aud !== AUDIENCE || !session.user_id || !session.jti || !session.phone || !session.role) return null;
    const phone = normalizePhone(session.phone);
    const isPortalFallbackId = (session.user_id === 'portal-admin' && session.role === 'Admin') ||
      (session.user_id === 'portal-lab' && session.role === 'Lab Executive');
    if (isPortalFallbackId) {
      return {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: String(session.user_id),
        id: String(session.user_id),
        phone,
        name: String(session.name || session.role),
        ...(session.email ? { email: session.email } : {}),
        role: session.role,
        jti: String(session.jti),
        iat: Math.floor(Number(session.created_at || Date.now()) / 1000),
        exp: Math.floor(Number(session.expires_at) / 1000),
      };
    }
    const account = await findStaffAccount(normalizeRole(session.role) === 'admin' ? 'admin' : 'lab', phone);
    if (!account || String(account.id) !== String(session.user_id) || account.role !== session.role) return null;
    return {
      iss: ISSUER,
      aud: AUDIENCE,
      sub: String(session.user_id),
      id: String(session.user_id),
      phone: account.phone,
      name: account.name,
      ...(account.email ? { email: account.email } : {}),
      role: account.role,
      jti: String(session.jti),
      iat: Math.floor(Number(session.created_at || Date.now()) / 1000),
      exp: Math.floor(Number(session.expires_at) / 1000),
    };
  } catch {
    return null;
  }
};

export const revokeStaffSession = async (jti) => {
  if (!jti) return;
  const store = await getAuthStore();
  await store.revokeSessionByJti(String(jti), AUDIENCE, Date.now());
};

export const getStaffAuthLimits = () => ({
  otpExpirySeconds: OTP_TTL_MS / 1000,
  otpMaxAttempts: OTP_MAX_ATTEMPTS,
  sessionExpirySeconds: STAFF_SESSION_TTL_SECONDS,
});
