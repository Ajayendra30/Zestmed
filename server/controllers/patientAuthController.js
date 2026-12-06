import { ApiError } from '../utils/apiError.js';
import { requestPatientOtp, verifyPatientOtp, revokePatientSession } from '../services/patientAuthService.js';

export const sendPatientOtp = async (req, res) => {
  const result = await requestPatientOtp(req.body?.phone);
  res.status(202).json(result);
};

export const verifyPatientOtpCode = async (req, res) => {
  const session = await verifyPatientOtp(req.body?.phone, req.body?.otp);
  res.json({ success: true, ...session });
};

export const endPatientSession = async (req, res) => {
  if (req.authType !== 'patient-session' || !req.user?.jti) {
    throw new ApiError(401, 'A verified patient session is required.', 'PATIENT_SESSION_REQUIRED');
  }
  await revokePatientSession(req.user.jti);
  res.json({ success: true, message: 'Session ended.' });
};
