import { getModel } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';

const profiles = getModel('profiles');

export const listUsers = async (req, res) => {
  const data = await profiles.findAll(req.user, {
    orders: [{ column: 'created_at', ascending: false }],
    limit: Math.min(500, Math.max(1, Number(req.query.limit) || 100)),
  });
  res.json({ success: true, count: data.length, data });
};

export const getUser = async (req, res) => {
  const profile = await profiles.findBy('id', req.params.id, req.user);
  if (!profile) throw new ApiError(404, 'User was not found.', 'NOT_FOUND');
  res.json({ success: true, data: profile });
};

export const getCurrentUser = async (req, res) => {
  const phone = String(req.user.phone || req.user.contact || '').replace(/\D/g, '').slice(-10);
  const profile = phone ? await profiles.findBy('phone', phone, req.user) : null;
  res.json({ success: true, data: profile || req.user });
};

export const updateCurrentUser = async (req, res) => {
  const phone = String(req.user.phone || req.user.contact || '').replace(/\D/g, '').slice(-10);
  if (!phone) throw new ApiError(400, 'The current session has no patient phone number.', 'INVALID_PATIENT');
  const rows = await profiles.update([{ column: 'phone', operator: 'eq', value: phone }], req.body || {}, req.user);
  if (!rows.length) throw new ApiError(404, 'Patient profile was not found.', 'NOT_FOUND');
  res.json({ success: true, data: rows[0] });
};
