import { getModel } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';

const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const makeId = (prefix) => `${prefix}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
const rowByAnyId = async (model, fields, id, user) => {
  for (const field of fields) {
    const row = await model.findBy(field, id, user);
    if (row) return row;
  }
  return null;
};

const queryMatches = (rows, query, mapping) => rows.filter((row) => Object.entries(mapping).every(([parameter, field]) => {
  const value = query[parameter];
  return !value || value === 'all' || String(row[field] || '').toLowerCase() === String(value).toLowerCase();
}));

const filterText = (rows, query, fields) => {
  const needle = String(query.search || '').trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((row) => fields.some((field) => String(row[field] || '').toLowerCase().includes(needle)));
};

export const listNotifications = async (req, res) => {
  const model = getModel('notifications');
  let rows = await model.findAll(req.user, { orders: [{ column: 'created_at', ascending: false }], limit: 500 });
  const phone = normalizePhone(req.query.phone || req.user.phone || req.user.contact);
  if (!['admin', 'administrator', 'super admin', 'site admin', 'lab executive', 'lab'].includes(String(req.user.role || '').toLowerCase().replaceAll('_', ' '))) {
    rows = rows.filter((row) => !normalizePhone(row.phone || row.patientPhone) || normalizePhone(row.phone || row.patientPhone) === phone);
  }
  const dashboard = String(req.query.dashboard || '').toLowerCase();
  if (dashboard === 'admin') rows = rows.filter((row) => !row.targetDashboards || row.targetDashboards.includes('admin'));
  if (dashboard === 'lab') rows = rows.filter((row) => row.targetDashboards?.includes('lab') || /lab|wellness|diagnostic/i.test(String(row.category || '')) || ['lab', 'wellness'].includes(String(row.linkType || '').toLowerCase()));
  res.json({ success: true, count: rows.length, notifications: rows });
};

export const createNotification = async (req, res) => {
  const model = getModel('notifications');
  const body = req.body || {};
  const phone = normalizePhone(req.user.phone || req.user.contact);
  const id = body.id || makeId('notif');
  const notification = {
    ...body,
    id,
    sender: body.sender || 'ZESTMED Healthcare Desk',
    actionText: body.actionText || 'Notification Confirmed',
    desc: body.desc || 'Your healthcare request has been processed.',
    category: body.category || 'General',
    status: body.status || 'Confirmed',
    refId: body.refId || '',
    phone: ['admin', 'administrator', 'super admin', 'site admin', 'lab executive', 'lab'].includes(String(req.user.role || '').toLowerCase().replaceAll('_', ' ')) ? normalizePhone(body.phone || body.patientPhone) : phone,
    patientPhone: phone,
    patientName: body.patientName || req.user.name || 'Patient',
    userId: req.user.id || '',
    read: Boolean(body.read),
    targetDashboards: Array.isArray(body.targetDashboards) ? body.targetDashboards : ['patient', 'admin'],
    created_at: body.created_at || body.createdAt || new Date().toISOString(),
    createdAt: body.createdAt || new Date().toISOString(),
    timestamp: body.timestamp || Date.now(),
  };
  const saved = await model.upsert(notification, req.user);
  res.status(201).json({ success: true, notification: saved });
};

export const markNotificationsRead = async (req, res) => {
  const model = getModel('notifications');
  const { id, all } = req.body || {};
  const owned = await model.findAll(req.user, { limit: 500 });
  const rows = all ? owned : owned.filter((row) => String(row.id) === String(id || ''));
  await Promise.all(
    rows.map((row) => model.update([{ column: 'id', operator: 'eq', value: row.id }], { read: true, updated_at: new Date().toISOString() }, req.user))
  );
  res.json({ success: true, updated: rows.length });
};

export const listPrescriptions = async (req, res) => {
  let rows = await getModel('prescriptions').findAll(req.user, { orders: [{ column: 'created_at', ascending: false }], limit: 500 });
  const requestedPhone = normalizePhone(req.query.phone);
  if (requestedPhone) rows = rows.filter((row) => normalizePhone(row.phone || row.patient_phone || row.patientPhone) === requestedPhone);
  res.json(rows);
};

export const createPrescription = async (req, res) => {
  const model = getModel('prescriptions');
  const body = req.body || {};
  const prescription = await model.create({
    ...body,
    id: body.id || makeId('ZM-RX'),
    phone: normalizePhone(req.user.phone || req.user.contact),
    patient_name: body.patient_name || body.patientName || req.user.name || 'Patient',
    created_at: body.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }, req.user);
  res.status(201).json({ success: true, prescription });
};

export const updatePrescriptionStatus = async (req, res) => {
  const { id, status, pharmacistNotes, medicines } = req.body || {};
  const model = getModel('prescriptions');
  const found = await rowByAnyId(model, ['id', 'prescription_number'], id, req.user);
  if (!found) throw new ApiError(404, 'Prescription was not found.', 'NOT_FOUND');
  const changes = { status: status || found.status, pharmacistNotes: pharmacistNotes ?? found.pharmacistNotes, updatedAt: new Date().toISOString() };
  if (Array.isArray(medicines) && medicines.length) changes.medicines = medicines;
  const [updated] = await model.update([{ column: 'id', operator: 'eq', value: found.id }], changes, req.user);
  res.json({ success: true, prescription: updated || null });
};

export const deletePrescription = async (req, res) => {
  const deleted = await getModel('prescriptions').delete([{ column: 'id', operator: 'eq', value: req.params.id }], req.user);
  if (!deleted.length) throw new ApiError(404, 'Prescription was not found.', 'NOT_FOUND');
  res.json({ success: true, deletedId: req.params.id });
};

export const listReviews = async (req, res) => {
  const model = getModel('reviews');
  let rows = await model.findAll(req.user, { orders: [{ column: 'created_at', ascending: false }], limit: 1000 });
  rows = queryMatches(rows, req.query, { status: 'status', service: 'service_name' });
  if (req.query.rating && req.query.rating !== 'all') rows = rows.filter((row) => Math.floor(Number(row.rating || 0)) === Number.parseInt(req.query.rating, 10));
  if (req.query.phone) rows = rows.filter((row) => normalizePhone(row.patient_phone || row.phone) === normalizePhone(req.query.phone));
  rows = filterText(rows, req.query, ['patient_name', 'comment', 'service_name', 'review_number']);
  const all = await model.findAll(req.user, { limit: 1000 });
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let recommend = 0;
  all.forEach((row) => {
    const rating = Number(row.rating) || 0;
    distribution[Math.min(5, Math.max(1, Math.round(rating)))] += 1;
    sum += rating;
    if (rating >= 4) recommend += 1;
  });
  res.json({ success: true, count: rows.length, reviews: rows, metrics: { total: all.length, average: all.length ? (sum / all.length).toFixed(1) : '0.0', recommendationRate: all.length ? Math.round(recommend / all.length * 100) : 0, distribution } });
};

export const createReview = async (req, res) => {
  const body = req.body || {};
  const now = new Date().toISOString();
  const reviewNumber = body.review_number || body.reviewNumber || makeId('REV');
  const review = await getModel('reviews').create({
    ...body,
    id: reviewNumber,
    review_number: reviewNumber,
    patient_name: body.patient_name || body.author || body.patientName || req.user?.name || 'Patient',
    patient_phone: body.patient_phone || body.phone || req.user?.phone || '',
    service_name: body.service_name || body.service || 'Healthcare Service',
    rating: Math.min(5, Math.max(1, Number(body.rating) || 5)),
    comment: body.comment || body.message || '',
    status: body.status || 'Pending',
    is_published: body.is_published === true,
    is_verified_patient: Boolean(req.user),
    created_at: now,
    updated_at: now,
  }, req.user);
  res.status(201).json({ success: true, review });
};

export const moderateReview = async (req, res) => {
  const { reviewId, status, isPublished } = req.body || {};
  const model = getModel('reviews');
  const found = await rowByAnyId(model, ['id', 'review_number'], reviewId, req.user);
  if (!found) throw new ApiError(404, 'Review was not found.', 'NOT_FOUND');
  const publish = isPublished !== undefined ? Boolean(isPublished) : status ? status === 'Approved' : found.is_published;
  const [review] = await model.update([{ column: 'id', operator: 'eq', value: found.id }], { status: status || found.status, is_published: publish, updated_at: new Date().toISOString() }, req.user);
  res.json({ success: true, review });
};

export const replyToReview = async (req, res) => {
  const { reviewId, replyText } = req.body || {};
  const model = getModel('reviews');
  const found = await rowByAnyId(model, ['id', 'review_number'], reviewId, req.user);
  if (!found) throw new ApiError(404, 'Review was not found.', 'NOT_FOUND');
  const now = new Date().toISOString();
  const [review] = await model.update([{ column: 'id', operator: 'eq', value: found.id }], { admin_reply: replyText || '', reply_date: now, replied_by: req.user.name || req.user.email || 'Administrator', updated_at: now }, req.user);
  res.json({ success: true, review });
};

export const deleteReview = async (req, res) => {
  const model = getModel('reviews');
  const found = await rowByAnyId(model, ['id', 'review_number'], req.params.id, req.user);
  if (!found) throw new ApiError(404, 'Review was not found.', 'NOT_FOUND');
  await model.delete([{ column: 'id', operator: 'eq', value: found.id }], req.user);
  res.json({ success: true, deletedId: req.params.id });
};

export const listAuditLogs = async (req, res) => {
  const model = getModel('audit_logs');
  let rows = await model.findAll(req.user, { orders: [{ column: 'created_at', ascending: false }], limit: 1000 });
  rows = queryMatches(rows, req.query, { action: 'action', module: 'module', severity: 'severity', status: 'status' });
  rows = filterText(rows, req.query, ['event_id', 'action_title', 'action', 'user_email', 'user_name', 'details', 'ip_address']);
  const failedAuthAttempts = rows.filter((row) => String(row.action || '').includes('AUTH_FAILED') || ['Failed', 'Blocked'].includes(row.status)).length;
  const securityWarnings = rows.filter((row) => ['warning', 'critical'].includes(String(row.severity || '').toLowerCase())).length;
  res.json({ success: true, count: rows.length, logs: rows, metrics: { total: rows.length, failedAuthAttempts, securityWarnings, recordOwnership: 'Database application-level checks' } });
};

export const createAuditLog = async (req, res) => {
  const body = req.body || {};
  const eventId = body.event_id || body.eventId || makeId('AUD');
  const now = new Date().toISOString();
  const log = await getModel('audit_logs').create({
    ...body,
    id: eventId,
    event_id: eventId,
    action: body.action || 'ADMIN_ACTION',
    action_title: body.action_title || body.actionTitle || String(body.action || 'System Action').replaceAll('_', ' '),
    module: body.module || 'General',
    severity: body.severity || 'info',
    status: body.status || 'Success',
    user_email: req.user.email || '',
    user_name: req.user.name || '',
    role: req.user.role || '',
    ip_address: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(),
    details: body.details || 'System activity logged.',
    metadata: body.metadata || {},
    created_at: now,
  }, req.user);
  res.status(201).json({ success: true, log });
};

export const immutableAuditLog = (_req, _res, next) => next(new ApiError(403, 'Audit logs cannot be changed or deleted.', 'FORBIDDEN_IMMUTABLE_LOG'));

export const listSupportTickets = async (req, res) => {
  const model = getModel('inquiries');
  let rows = await model.findAll(req.user, { orders: [{ column: 'created_at', ascending: false }], limit: 1000 });
  rows = queryMatches(rows, req.query, { status: 'status', priority: 'priority' });
  if (req.query.phone) rows = rows.filter((row) => normalizePhone(row.phone) === normalizePhone(req.query.phone));
  rows = filterText(rows, req.query, ['name', 'subject', 'message', 'ticket_number', 'category']);
  res.json({ success: true, count: rows.length, tickets: rows });
};

export const createSupportTicket = async (req, res) => {
  const body = req.body || {};
  const ticketNumber = body.ticketRef || body.ticket_number || makeId('ZM-SUP');
  const now = new Date().toISOString();
  const ticket = await getModel('inquiries').create({
    ...body,
    id: ticketNumber,
    ticket_number: ticketNumber,
    name: body.patientName || body.name || req.user.name || 'Patient',
    email: body.email || req.user.email || '',
    phone: normalizePhone(req.user.phone || req.user.contact),
    subject: body.subject || 'Patient Support Request',
    category: body.category || 'General Support',
    priority: body.priority || 'Normal',
    message: body.message || body.description || '',
    status: 'Open',
    is_resolved: false,
    admin_response: '',
    created_at: now,
    updated_at: now,
  }, req.user);
  res.status(201).json({ success: true, ticket });
};

export const updateSupportStatus = async (req, res) => {
  const { ticketId, status } = req.body || {};
  const model = getModel('inquiries');
  const found = await rowByAnyId(model, ['id', 'ticket_number'], ticketId, req.user);
  if (!found) throw new ApiError(404, 'Ticket was not found.', 'NOT_FOUND');
  const [ticket] = await model.update([{ column: 'id', operator: 'eq', value: found.id }], { status, is_resolved: ['Resolved', 'Closed'].includes(status), updated_at: new Date().toISOString() }, req.user);
  res.json({ success: true, ticket });
};

export const replyToSupportTicket = async (req, res) => {
  const { ticketId, reply, respondedBy, status } = req.body || {};
  const model = getModel('inquiries');
  const found = await rowByAnyId(model, ['id', 'ticket_number'], ticketId, req.user);
  if (!found) throw new ApiError(404, 'Ticket was not found.', 'NOT_FOUND');
  const now = new Date().toISOString();
  const changes = { admin_response: reply || '', responded_by: respondedBy || req.user.name || 'Administrator', response_date: now, updated_at: now };
  if (status) Object.assign(changes, { status, is_resolved: ['Resolved', 'Closed'].includes(status) });
  const [ticket] = await model.update([{ column: 'id', operator: 'eq', value: found.id }], changes, req.user);
  res.json({ success: true, ticket });
};

export const deleteSupportTicket = async (req, res) => {
  const model = getModel('inquiries');
  const found = await rowByAnyId(model, ['id', 'ticket_number'], req.params.id, req.user);
  if (!found) throw new ApiError(404, 'Ticket was not found.', 'NOT_FOUND');
  await model.delete([{ column: 'id', operator: 'eq', value: found.id }], req.user);
  res.json({ success: true, deletedId: req.params.id });
};

const getPatientProfile = async (user) => {
  const rows = await getModel('profiles').findAll(user, { limit: 100 });
  return rows.find((row) => normalizePhone(row.phone) === normalizePhone(user.phone || user.contact));
};

export const getCart = async (req, res) => {
  const profile = await getPatientProfile(req.user);
  const items = Array.isArray(profile?.cart_items) ? profile.cart_items : [];
  res.json({ success: true, items, count: items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0), userId: req.user.id });
};

export const syncCart = async (req, res) => {
  const profile = await getPatientProfile(req.user);
  if (!profile) throw new ApiError(404, 'Patient profile was not found.', 'NOT_FOUND');
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  await getModel('profiles').update([{ column: 'id', operator: 'eq', value: profile.id }], { cart_items: items }, req.user);
  res.json({ success: true, items, count: items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0), userId: req.user.id });
};

export const addCartItem = async (req, res) => {
  const profile = await getPatientProfile(req.user);
  if (!profile) throw new ApiError(404, 'Patient profile was not found.', 'NOT_FOUND');
  const items = Array.isArray(profile.cart_items) ? [...profile.cart_items] : [];
  const item = req.body.item || req.body;
  const index = items.findIndex((entry) => String(entry.id) === String(item.id));
  if (index >= 0) items[index] = { ...items[index], quantity: (Number(items[index].quantity) || 1) + 1 };
  else items.push({ ...item, quantity: Number(item.quantity) || 1 });
  await getModel('profiles').update([{ column: 'id', operator: 'eq', value: profile.id }], { cart_items: items }, req.user);
  res.json({ success: true, items, count: items.reduce((sum, entry) => sum + (Number(entry.quantity) || 1), 0), userId: req.user.id });
};

export const clearCart = async (req, res) => {
  const profile = await getPatientProfile(req.user);
  if (profile) await getModel('profiles').update([{ column: 'id', operator: 'eq', value: profile.id }], { cart_items: [] }, req.user);
  res.json({ success: true, items: [], count: 0, userId: req.user.id });
};

export const checkoutCart = (_req, res) => {
  res.status(501).json({ success: false, error: 'CHECKOUT_NOT_IMPLEMENTED', message: 'Cart checkout is unavailable. Use the medicine order flow to create a persisted order.' });
};

export const listWellnessPackages = async (_req, res) => {
  const [wellness, health] = await Promise.all([
    getModel('wellness_packages').findAll(null, { limit: 500 }),
    getModel('health_packages').findAll(null, { limit: 500 }),
  ]);
  const packages = [...wellness, ...health];
  res.json({ success: true, packages, count: packages.length });
};
