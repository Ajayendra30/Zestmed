import { createDirectPortalSession, requestStaffOtp, verifyStaffOtp } from '../services/staffAuthService.js';

export const sendStaffOtp = async (req, res) => {
  const result = await requestStaffOtp(req.params.role, req.body?.phone);
  res.status(202).json(result);
};

export const verifyStaffOtpCode = async (req, res) => {
  const session = await verifyStaffOtp(req.params.role, req.body?.phone, req.body?.otp);
  res.json({ success: true, ...session });
};

export const sendPortalSession = async (req, res) => {
  const session = await createDirectPortalSession(req.params.role);
  res.json({ success: true, ...session });
};
