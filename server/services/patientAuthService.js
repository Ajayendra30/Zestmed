import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { getAuthStore, getOrCreateMetadataSecret, getRowsForTable } from '../dataStore.js';
import { ApiError } from '../utils/apiError.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 4;
const OTP_LOCKOUT_MS = 10 * 60 * 1000;
const OTP_RATE_WINDOW_MS = 5 * 60 * 1000;
const OTP_RATE_MAX = 4;
const PATIENT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_PATIENT_TEST_OTP = '123456';

const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const normalizeRole = (value) => String(value || '').trim().toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ');

const isFixedOtpTestingEnabled = () =>
  process.env.OTP_TEST_MODE === 'true' ||
  (process.env.NODE_ENV === 'development' && process.env.OTP_DEV_MODE === 'true');

const getConfiguredPatientTestOtp = () => {
  if (!isFixedOtpTestingEnabled()) {
    throw new ApiError(
      503,
      'Patient testing OTP authentication is disabled in production.',
      'OTP_TESTING_DISABLED',
    );
  }
  const configured = String(process.env.PATIENT_TEST_OTP || process.env.TEST_OTP || DEFAULT_PATIENT_TEST_OTP).trim();
  if (!/^\d{6}$/.test(configured)) {
    throw new ApiError(503, 'PATIENT_TEST_OTP must be configured as a 6-digit numeric code.', 'AUTH_CONFIGURATION_ERROR');
  }
  return configured;
};

let cachedPatientOtpKey;
const getOtpKey = async () => {
  if (cachedPatientOtpKey) return cachedPatientOtpKey;
  cachedPatientOtpKey = await getOrCreateMetadataSecret('patient_otp_signing_secret', () => randomBytes(48).toString('base64url'));
  return cachedPatientOtpKey;
};

const digestOtp = async (phone, code) => createHmac('sha256', await getOtpKey()).update(`${phone}:${code}`).digest();
const hashSessionToken = (token) => createHash('sha256').update(String(token || '')).digest('hex');

const findPatientProfile = async (phone) => {
  const rows = await getRowsForTable('profiles');
  return rows.find((row) => normalizePhone(row.phone || row.mobile || row.phone_number) === phone) || null;
};

const isStaffProfile = async (profile) => {
  const profileId = String(profile?.id || profile?.user_id || '');
  const names = [profile?.role, profile?.account_role, profile?.staff_role].filter(Boolean).map(normalizeRole);
  if (profileId) {
    const [roles, assignments] = await Promise.all([getRowsForTable('roles'), getRowsForTable('user_roles')]);
    const roleMap = new Map(roles.map((role) => [String(role.id || role.role_id || ''), normalizeRole(role.name || role.role_name)]));
    for (const assignment of assignments) {
      if (String(assignment.user_id || assignment.profile_id || '') !== profileId) continue;
      names.push(normalizeRole(assignment.role || assignment.role_name || assignment.name || roleMap.get(String(assignment.role_id || ''))));
    }
  }
  return names.some((role) => ['admin', 'administrator', 'super admin', 'super administrator', 'site admin', 'lab', 'lab executive', 'lab staff'].includes(role));
};

const isStaffPhone = async (phone) => {
  if (await isStaffProfile(await findPatientProfile(phone))) return true;
  const executives = await getRowsForTable('lab_executives');
  return executives.some((row) =>
    normalizePhone(row.phone || row.mobile || row.phone_number || row.mobile_number || row.contact) === phone &&
    row.is_active !== false && row.active !== false &&
    !['inactive', 'disabled', 'suspended', 'terminated', 'blocked', 'deleted'].includes(normalizeRole(row.status))
  );
};

export const requestPatientOtp = async (rawPhone) => {
  const phone = normalizePhone(rawPhone);
  if (!/^[6-9]\d{9}$/.test(phone)) throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.', 'INVALID_PHONE');
  const profile = await findPatientProfile(phone);
  if (await isStaffPhone(phone) || (profile && ['inactive', 'disabled', 'suspended', 'deleted'].includes(normalizeRole(profile.status)))) {
    throw new ApiError(403, 'This number cannot sign in through the patient portal.', 'PATIENT_ACCOUNT_UNAUTHORIZED');
  }

  const fixedOtp = getConfiguredPatientTestOtp();
  const now = Date.now();
  const store = await getAuthStore();
  const previous = await store.getPatientChallenge(phone);
  if (Number(previous?.locked_until || 0) > now) throw new ApiError(429, 'Too many failed attempts. Please try again later.', 'OTP_LOCKED');
  if (Number(previous?.resend_after || 0) > now) throw new ApiError(429, 'Please wait before requesting another code.', 'OTP_COOLDOWN');
  const windowStarted = !previous || now - Number(previous.request_window_started || 0) >= OTP_RATE_WINDOW_MS ? now : Number(previous.request_window_started);
  const requestCount = windowStarted === now ? 1 : Number(previous.request_count || 0) + 1;
  if (requestCount > OTP_RATE_MAX) throw new ApiError(429, 'Too many verification requests. Please try again later.', 'OTP_RATE_LIMITED');

  const expiresAt = now + OTP_TTL_MS;
  await store.upsertPatientChallenge({
    phone,
    otpHash: (await digestOtp(phone, fixedOtp)).toString('hex'),
    expiresAt,
    attempts: 0,
    resendAfter: now + RESEND_COOLDOWN_MS,
    windowStarted,
    requestCount,
    lockedUntil: 0,
  });

  return {
    success: true,
    message: 'Enter the 6-digit verification code to continue.',
    expiresIn: OTP_TTL_MS / 1000,
    resendAfter: RESEND_COOLDOWN_MS / 1000,
  };
};

const createPatientSession = async (phone) => {
  const profile = await findPatientProfile(phone);
  if (await isStaffPhone(phone)) throw new ApiError(403, 'Staff accounts must use their authorized staff portal.', 'PATIENT_ACCOUNT_UNAUTHORIZED');
  const id = String(profile?.id || phone);
  const name = String(profile?.full_name || profile?.name || 'Patient');
  const email = profile?.email || null;
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + PATIENT_SESSION_TTL_SECONDS;
  const jti = randomUUID();
  const token = `zm_pat_${randomBytes(32).toString('base64url')}`;
  const tokenHash = hashSessionToken(token);
  const claims = {
    iss: 'zestmed-api', aud: 'zestmed-patient', sub: id, id, phone,
    name, ...(email ? { email } : {}), role: 'Patient', jti, iat: now, exp: expiresAt,
  };
  const store = await getAuthStore();
  await store.insertSession({
    jti,
    tokenHash,
    aud: 'zestmed-patient',
    userId: id,
    phone,
    name,
    email,
    role: 'Patient',
    expiresAt: expiresAt * 1000,
    createdAt: now * 1000,
  });
  return { token, user: claims, expiresAt: expiresAt * 1000 };
};

export const verifyPatientOtp = async (rawPhone, rawCode) => {
  const phone = normalizePhone(rawPhone);
  const code = String(rawCode || '').trim();
  if (!/^[6-9]\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) throw new ApiError(400, 'Enter a valid mobile number and 6-digit code.', 'INVALID_OTP_INPUT');

  const fixedOtp = getConfiguredPatientTestOtp();
  const now = Date.now();
  const store = await getAuthStore();
  const challenge = await store.getPatientChallenge(phone);
  if (Number(challenge?.locked_until || 0) > now) throw new ApiError(429, 'Too many failed attempts. Please try again later.', 'OTP_LOCKED');

  if (challenge && Number(challenge.expires_at) <= now) {
    await store.deletePatientChallenge(phone);
    throw new ApiError(401, 'The verification session expired. Request a new code and try again.', 'OTP_INVALID_OR_EXPIRED');
  }

  const [supplied, expected] = await Promise.all([digestOtp(phone, code), digestOtp(phone, fixedOtp)]);
  const valid = expected.length === supplied.length && timingSafeEqual(expected, supplied);
  if (!valid) {
    const attempts = Number(challenge?.attempts || 0) + 1;
    const lockedUntil = attempts >= OTP_MAX_ATTEMPTS ? now + OTP_LOCKOUT_MS : 0;
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - attempts);
    await store.upsertPatientChallenge({
      phone,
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
        ? 'Too many failed attempts. This number is temporarily locked for 10 minutes.'
        : `Incorrect OTP entered. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      lockedUntil ? 'OTP_LOCKED' : 'OTP_INCORRECT',
      { attemptsRemaining: remaining },
    );
  }

  const profile = await findPatientProfile(phone);
  if (await isStaffPhone(phone) || (profile && ['inactive', 'disabled', 'suspended', 'deleted'].includes(normalizeRole(profile.status)))) {
    await store.deletePatientChallenge(phone);
    throw new ApiError(403, 'Staff accounts must use their authorized staff portal.', 'PATIENT_ACCOUNT_UNAUTHORIZED');
  }

  await store.deletePatientChallenge(phone);
  const existingUser = profile ? {
    id: String(profile.id || profile.user_id || phone),
    name: String(profile.full_name || profile.name || 'Patient'),
    phone: `+91 ${phone}`,
    email: profile.email || `${phone}@patient.zestmed.com`,
    age: profile.age || 30,
    gender: profile.gender || 'Not Specified',
    city: profile.city || 'Guwahati',
    avatar: profile.avatar || profile.image_url || '',
    role: 'Patient',
  } : null;
  return { success: true, isNewUser: !profile, existingUser, ...(await createPatientSession(phone)) };
};

export const verifyPatientAccessToken = async (token) => {
  if (typeof token !== 'string' || !token.startsWith('zm_pat_') || token.length > 512) return null;
  try {
    const tokenHash = hashSessionToken(token);
    const store = await getAuthStore();
    const session = await store.findSessionByTokenHash(tokenHash, 'zestmed-patient');
    if (!session || session.revoked_at || Number(session.expires_at) <= Date.now()) return null;
    if (session.aud !== 'zestmed-patient' || session.role !== 'Patient') return null;
    const phone = normalizePhone(session.phone);
    if (!session.user_id || !session.jti || !/^[6-9]\d{9}$/.test(phone)) return null;
    if (await isStaffPhone(phone)) return null;
    return {
      iss: 'zestmed-api',
      aud: 'zestmed-patient',
      sub: String(session.user_id),
      id: String(session.user_id),
      phone,
      name: String(session.name || 'Patient'),
      ...(session.email ? { email: session.email } : {}),
      role: 'Patient',
      jti: String(session.jti),
      iat: Math.floor(Number(session.created_at || Date.now()) / 1000),
      exp: Math.floor(Number(session.expires_at) / 1000),
    };
  } catch {
    return null;
  }
};

export const revokePatientSession = async (jti) => {
  if (!jti) return;
  const store = await getAuthStore();
  await store.revokeSessionByJti(String(jti), 'zestmed-patient', Date.now());
};
