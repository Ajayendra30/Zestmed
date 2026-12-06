import { Router } from 'express';
import { queryDatabase, uploadStorageFile, signStorageFile, removeStorageFiles, getStorageFile } from '../controllers/databaseController.js';
import { createResourceController } from '../controllers/resourceController.js';
import { catalogRecordValidator, inventoryDiscountValidator } from '../controllers/catalogValidation.js';
import { getCurrentSession, endSession } from '../controllers/authController.js';
import { sendPortalSession, sendStaffOtp, verifyStaffOtpCode } from '../controllers/staffAuthController.js';
import { sendPatientOtp, verifyPatientOtpCode, endPatientSession } from '../controllers/patientAuthController.js';
import { listUsers, getUser, getCurrentUser, updateCurrentUser } from '../controllers/userController.js';
import { getDashboardSummary, getAdminBookings, getAdminSidebarCounts } from '../controllers/adminController.js';
import { listPackages } from '../controllers/catalogController.js';
import { listInventory, adjustInventory } from '../controllers/inventoryController.js';
import {
  createBooking, createDoctorAppointment, createSurgeryBooking, createPhysiotherapyBooking,
  createLabBooking, createWellnessBooking, createMedicineOrder, listBookings, listUserBookings, listUserOrders,
  cancelPatientBooking, reviewLabBooking,
} from '../controllers/bookingController.js';
import { createOrder, verifyPayment, recordPaymentFailure } from '../controllers/paymentController.js';
import {
  listNotifications, createNotification, markNotificationsRead,
  listPrescriptions, createPrescription, updatePrescriptionStatus, deletePrescription,
  listReviews, createReview, moderateReview, replyToReview, deleteReview,
  listAuditLogs, createAuditLog, immutableAuditLog,
  listSupportTickets, createSupportTicket, updateSupportStatus, replyToSupportTicket, deleteSupportTicket,
  getCart, syncCart, addCartItem, clearCart, checkoutCart, listWellnessPackages,
} from '../controllers/workflowController.js';
import { attachAuthenticatedUser, requireAdmin, requireAuth, requireLabStaff, requirePatient } from '../middleware/authMiddleware.js';
import { downloadAllPatientReports, getLabReportFile, getPatientReportFile, listPatientReports } from '../controllers/patientReportController.js';
import { ApiError } from '../utils/apiError.js';

const router = Router();
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.use(asyncRoute(attachAuthenticatedUser));

router.get('/health', (_req, res) => res.json({ success: true, status: 'ok', service: 'ZESTMED Express API', timestamp: new Date().toISOString() }));

// Compatibility API used by the current React services.
router.post('/database/query', queryDatabase);
router.post('/storage/upload', requireAuth, asyncRoute(uploadStorageFile));
router.post('/storage/sign', requireAuth, asyncRoute(signStorageFile));
router.post('/storage/delete', requireAuth, asyncRoute(removeStorageFiles));
router.get('/storage/file', asyncRoute(getStorageFile));
router.get(['/packages/wellness', '/wellness-packages', '/packages/wellness'], asyncRoute(listWellnessPackages));

router.post('/payments/create-order', requireAuth, asyncRoute(createOrder));
router.post('/payments/verify', requireAuth, asyncRoute(verifyPayment));
router.post('/payments/record-failure', requireAuth, asyncRoute(recordPaymentFailure));

router.get('/cart', requireAuth, asyncRoute(getCart));
router.post('/cart/sync', requireAuth, asyncRoute(syncCart));
router.post('/cart/add', requireAuth, asyncRoute(addCartItem));
router.post('/cart/clear', requireAuth, asyncRoute(clearCart));
router.delete('/cart', requireAuth, asyncRoute(clearCart));
router.post('/cart/checkout', requireAuth, checkoutCart);

router.post('/bookings/doctor', requireAuth, asyncRoute(createDoctorAppointment));
router.post('/bookings/surgery', requireAuth, asyncRoute(createSurgeryBooking));
router.post('/bookings/physiotherapy', requireAuth, asyncRoute(createPhysiotherapyBooking));
router.post('/bookings/lab-test', requireAuth, asyncRoute(createLabBooking));
router.post('/bookings/wellness', requireAuth, asyncRoute(createWellnessBooking));
router.post('/orders/medicine', requireAuth, asyncRoute(createMedicineOrder));
router.get('/user/bookings', requireAuth, asyncRoute(listUserBookings));
router.get('/user/orders', requireAuth, asyncRoute(listUserOrders));
router.patch('/bookings/:type/:id/cancel', requireAuth, asyncRoute(cancelPatientBooking));
router.patch('/bookings/:type/:id/review', requireAuth, requireLabStaff, asyncRoute(reviewLabBooking));
router.get('/bookings', requireAuth, asyncRoute(listBookings));
router.post('/bookings', requireAuth, asyncRoute(createBooking));

router.get('/notifications', requireAuth, asyncRoute(listNotifications));
router.post('/notifications', requireAuth, asyncRoute(createNotification));
router.post('/notifications/mark-read', requireAuth, asyncRoute(markNotificationsRead));

router.get('/prescriptions', requireAuth, asyncRoute(listPrescriptions));
router.post('/prescriptions', requireAuth, asyncRoute(createPrescription));
router.post('/prescriptions/status', requireAuth, requireLabStaff, asyncRoute(updatePrescriptionStatus));
router.delete('/prescriptions/:id', requireAuth, asyncRoute(deletePrescription));

router.get('/reviews', asyncRoute(listReviews));
router.post('/reviews', asyncRoute(createReview));
router.post(['/reviews/status', '/reviews/moderate'], requireAuth, requireAdmin, asyncRoute(moderateReview));
router.post('/reviews/reply', requireAuth, requireAdmin, asyncRoute(replyToReview));
router.delete('/reviews/:id', requireAuth, requireAdmin, asyncRoute(deleteReview));

router.get('/audit-logs', requireAuth, requireAdmin, asyncRoute(listAuditLogs));
router.post('/audit-logs', requireAuth, requireAdmin, asyncRoute(createAuditLog));
router.all('/audit-logs', immutableAuditLog);
router.all('/audit-logs/:id', immutableAuditLog);

router.get(['/support', '/support/tickets'], requireAuth, asyncRoute(listSupportTickets));
router.post(['/support', '/support/tickets'], requireAuth, asyncRoute(createSupportTicket));
router.post('/support/status', requireAuth, requireAdmin, asyncRoute(updateSupportStatus));
router.post('/support/reply', requireAuth, requireAdmin, asyncRoute(replyToSupportTicket));
router.delete('/support/:id', requireAuth, requireAdmin, asyncRoute(deleteSupportTicket));

// MVC REST resources.
router.post('/v1/staff-auth/:role/request-otp', asyncRoute(sendStaffOtp));
router.post('/v1/staff-auth/:role/verify-otp', asyncRoute(verifyStaffOtpCode));
router.post('/v1/staff-auth/:role/portal-session', asyncRoute(sendPortalSession));
router.post('/v1/patient-auth/request-otp', asyncRoute(sendPatientOtp));
router.post('/v1/patient-auth/verify-otp', asyncRoute(verifyPatientOtpCode));
router.post('/v1/patient-auth/logout', requireAuth, asyncRoute(endPatientSession));
router.get('/v1/auth/me', requireAuth, asyncRoute(getCurrentSession));
router.post('/v1/auth/logout', requireAuth, asyncRoute(endSession));
router.get('/v1/auth/session', requireAuth, asyncRoute(getCurrentSession));

// Patient-owned diagnostic and wellness package reports. File responses are
// served only after the controller resolves the requested record to this patient.
router.get('/v1/patient/reports', requireAuth, requirePatient, asyncRoute(listPatientReports));
router.get('/v1/patient/reports/archive', requireAuth, requirePatient, asyncRoute(downloadAllPatientReports));
router.get('/v1/patient/reports/:id/file', requireAuth, requirePatient, asyncRoute(getPatientReportFile));
router.get('/v1/lab/reports/:id/file', requireAuth, requireLabStaff, asyncRoute(getLabReportFile));

router.get('/v1/users/me', requireAuth, asyncRoute(getCurrentUser));
router.patch('/v1/users/me', requireAuth, asyncRoute(updateCurrentUser));
router.get('/v1/users', requireAuth, requireAdmin, asyncRoute(listUsers));
router.get('/v1/users/:id', requireAuth, asyncRoute(getUser));

router.get('/v1/admin/dashboard', requireAuth, requireAdmin, asyncRoute(getDashboardSummary));
router.get('/v1/admin/sidebar-counts', requireAuth, requireAdmin, asyncRoute(getAdminSidebarCounts));
router.get('/v1/admin/bookings', requireAuth, requireAdmin, asyncRoute(getAdminBookings));
router.get('/v1/admin/users', requireAuth, requireAdmin, asyncRoute(listUsers));
router.get('/v1/admin/inventory', requireAuth, requireAdmin, asyncRoute(listInventory));

const registerResource = (base, table, { idFields = ['id'], filters = [], read = requireAuth, write = requireAdmin, create = null, createMiddleware = write, archiveOnDelete = false, validate = null } = {}) => {
  const resource = createResourceController({ table, idFields, allowedFilters: filters, archiveOnDelete, validate });
  router.get(base, read, asyncRoute(resource.list));
  router.get(`${base}/:id`, read, asyncRoute(resource.get));
  router.post(base, requireAuth, createMiddleware, asyncRoute(create || resource.create));
  router.patch(`${base}/:id`, requireAuth, write, asyncRoute(resource.update));
  router.delete(`${base}/:id`, requireAuth, write, asyncRoute(resource.remove));
};

registerResource('/v1/lab-executives', 'lab_executives', { idFields: ['id', 'employee_id'], filters: ['status', 'city'], read: requireLabStaff, write: requireAdmin });
registerResource('/v1/users', 'profiles', { idFields: ['id', 'phone'], filters: ['role', 'city', 'state'], read: requireAdmin, write: requireAdmin });
registerResource('/v1/admin/users', 'profiles', { idFields: ['id', 'phone'], filters: ['role', 'city', 'state'], read: requireAdmin, write: requireAdmin });
registerResource('/v1/admin/lab-executives', 'lab_executives', { idFields: ['id', 'employee_id'], filters: ['status', 'city'], read: requireAdmin, write: requireAdmin });
registerResource('/v1/medicines', 'medicines', { idFields: ['id', 'medicine_code', 'sku'], filters: ['category', 'is_active'], read: (_req, _res, next) => next(), write: requireLabStaff, validate: inventoryDiscountValidator });
registerResource('/v1/lab-tests', 'diagnostic_tests', { idFields: ['id', 'test_code'], filters: ['category', 'is_active'], read: (_req, _res, next) => next(), write: requireLabStaff, validate: inventoryDiscountValidator });
registerResource('/v1/doctors', 'doctors', { idFields: ['id', 'doctor_id'], filters: ['specialty', 'is_active', 'is_available'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('doctors') });
registerResource('/v1/surgery-packages', 'health_packages', { idFields: ['id', 'package_code'], filters: ['category', 'is_active'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('surgery') });
registerResource('/v1/wellness-packages', 'wellness_packages', { idFields: ['id', 'package_code'], filters: ['category', 'is_active'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('wellness') });
registerResource('/v1/physiotherapy', 'physiotherapy_services', { idFields: ['id', 'service_code'], filters: ['category', 'is_active', 'is_available'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('physiotherapy') });
registerResource('/v1/physiotherapy-services', 'physiotherapy_services', { idFields: ['id', 'service_code'], filters: ['category', 'is_active', 'is_available'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('physiotherapy') });
registerResource('/v1/doctor-appointments', 'doctor_appointments', { idFields: ['id', 'appointment_number'], filters: ['status', 'appointment_date'], write: requireLabStaff, create: createDoctorAppointment, createMiddleware: (_req, _res, next) => next() });

router.get('/v1/health-packages', asyncRoute(listPackages));
registerResource('/v1/health-packages', 'health_packages', { idFields: ['id', 'package_code'], filters: ['category', 'is_active'], read: (_req, _res, next) => next(), write: requireAdmin, archiveOnDelete: true, validate: catalogRecordValidator('surgery') });
router.get('/v1/inventory', requireAuth, requireLabStaff, asyncRoute(listInventory));
router.patch('/v1/inventory/:id', requireAuth, requireLabStaff, asyncRoute(adjustInventory));

router.post('/v1/surgery-packages/bookings', requireAuth, asyncRoute(createSurgeryBooking));
router.post('/v1/bookings', requireAuth, asyncRoute(createBooking));
router.get('/v1/bookings', requireAuth, asyncRoute(listBookings));
router.get('/v1/orders', requireAuth, asyncRoute(listUserOrders));

router.use((req, _res, next) => next(new ApiError(404, `API route not found: ${req.method} ${req.originalUrl}`, 'NOT_FOUND')));

export default router;
