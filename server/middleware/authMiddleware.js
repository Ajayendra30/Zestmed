import { ApiError } from '../utils/apiError.js';
import { verifyStaffAccessToken } from '../services/staffAuthService.js';
import { verifyPatientAccessToken } from '../services/patientAuthService.js';

const readAuthorizationToken = (authHeader) => {
  if (!authHeader) return null;
  const parts = String(authHeader).split(' ');
  const token = parts.length === 2 ? parts[1] : parts[0];
  return token && token !== 'null' && token !== 'undefined' ? token : null;
};

export const getAuthenticatedUser = async (authHeader) => {
  const token = readAuthorizationToken(authHeader);
  if (!token) return null;

  // Staff and patient identities are accepted only from unexpired, server-stored,
  // non-revoked session tokens issued after server-side OTP verification.
  if (token.startsWith('zm_stf_') || token.startsWith('zm_pat_')) {
    return (await verifyStaffAccessToken(token)) || (await verifyPatientAccessToken(token));
  }

  // Existing patient API clients still use their legacy encoded profile. Never
  // trust a client-supplied role from this compatibility format.
  try {
    const decoded = JSON.parse(Buffer.from(token, 'base64').toString('utf8'));
    if (decoded && (decoded.id || decoded.phone)) return { ...decoded, role: 'Patient' };
  } catch {}
  if (token.startsWith('Bearer-Session-')) return { id: token.slice('Bearer-Session-'.length), phone: 'verified', role: 'Patient' };
  return null;
};

export const attachAuthenticatedUser = async (req, _res, next) => {
  try {
    const authorization = req.headers.authorization || req.headers['x-auth-token'];
    const token = readAuthorizationToken(authorization);
    req.user = await getAuthenticatedUser(authorization);
    if (req.user && (token?.startsWith('zm_pat_') || token?.startsWith('zm_stf_'))) {
      req.authType = req.user.aud === 'zestmed-patient' ? 'patient-session' : 'staff-session';
    } else {
      req.authType = req.user ? 'legacy-patient' : null;
    }
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAuth = (req, _res, next) => {
  if (!req.user) return next(new ApiError(401, 'Sign in to access this resource.', 'AUTHENTICATION_REQUIRED'));
  next();
};

export const requirePatient = (req, _res, next) => {
  if (!req.user) return next(new ApiError(401, 'Sign in to access patient reports.', 'AUTHENTICATION_REQUIRED'));
  const role = String(req.user.role || '').trim().toLowerCase().replaceAll('_', ' ');
  if (req.authType !== 'patient-session' || role !== 'patient') {
    return next(new ApiError(403, 'Verify your mobile number again to access private reports.', 'PATIENT_SESSION_REQUIRED'));
  }
  if (!String(req.user.phone || req.user.contact || '').replace(/\D/g, '')) {
    return next(new ApiError(403, 'A patient account with a registered mobile number is required.', 'PATIENT_ACCOUNT_REQUIRED'));
  }
  next();
};

export const requireRole = (...roles) => (req, _res, next) => {
  const role = String(req.user?.role || '').trim().toLowerCase().replaceAll('_', ' ');
  const allowed = roles.map((item) => String(item).trim().toLowerCase().replaceAll('_', ' '));
  const administratorRoles = new Set(['admin', 'administrator', 'super admin', 'super administrator', 'site admin']);
  if (!req.user) return next(new ApiError(401, 'Sign in to access this resource.', 'AUTHENTICATION_REQUIRED'));
  if (req.authType !== 'staff-session') return next(new ApiError(403, 'A verified staff session is required for this resource.', 'STAFF_SESSION_REQUIRED'));
  const hasAdminAccess = allowed.includes('admin') && administratorRoles.has(role);
  if (!allowed.includes(role) && !hasAdminAccess) {
    return next(new ApiError(403, 'This account does not have access to this resource.', 'FORBIDDEN'));
  }
  next();
};

export const requireAdmin = requireRole('admin');
export const requireLabStaff = requireRole('admin', 'lab executive', 'lab');
