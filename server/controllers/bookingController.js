import { DEFAULT_LAB_PARTNER, persistApiBooking } from '../bookingApiService.js';
import { getItemSubtotal, getMedicineItems } from '../utils/bookingCategorization.js';
import { getModel } from '../models/index.js';
import { ApiError } from '../utils/apiError.js';

const bookingTables = [
  ['orders', 'medicine'],
  ['test_bookings', 'lab_test'],
  ['surgery_bookings', 'surgery'],
  ['wellness_bookings', 'wellness'],
  ['physiotherapy_bookings', 'physiotherapy'],
  ['doctor_appointments', 'doctor'],
];

const cancellationTargets = Object.freeze({
  medicine: { table: 'orders', idColumn: 'order_number', statusColumn: 'order_status' },
  order: { table: 'orders', idColumn: 'order_number', statusColumn: 'order_status' },
  medicine_order: { table: 'orders', idColumn: 'order_number', statusColumn: 'order_status' },
  lab: { table: 'test_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  lab_test: { table: 'test_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  'lab-test': { table: 'test_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  doctor: { table: 'doctor_appointments', idColumn: 'appointment_number', statusColumn: 'status' },
  doctor_appointment: { table: 'doctor_appointments', idColumn: 'appointment_number', statusColumn: 'status' },
  surgery: { table: 'surgery_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  wellness: { table: 'wellness_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  physio: { table: 'physiotherapy_bookings', idColumn: 'booking_number', statusColumn: 'status' },
  physiotherapy: { table: 'physiotherapy_bookings', idColumn: 'booking_number', statusColumn: 'status' },
});

const makeId = (prefix) => `${prefix}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

const normalizedPhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);

const isOwnedByPatient = (booking, user, profile) => {
  const phone = normalizedPhone(user?.phone || user?.contact);
  if (booking.profile_id) return Boolean(profile?.id && String(booking.profile_id) === String(profile.id));
  if (booking.user_id || booking.userId) {
    return Boolean(user?.id && String(booking.user_id || booking.userId) === String(user.id));
  }
  return Boolean(phone && normalizedPhone(booking.phone || booking.patient_phone || booking.customer_phone) === phone);
};

const isCancellableStatus = (value) => {
  const status = String(value || '').trim().toLowerCase();
  if (!status || /(cancel|complete|deliver|report|publish|reject|declin)/i.test(status)) return false;
  if (/collect/i.test(status) && !/(pending|process|progress|await)/i.test(status)) return false;
  return /(pending|process|progress|confirm|schedule|book|accept|await|payment|placed)/i.test(status);
};

export const cancelPatientBooking = async (req, res) => {
  const type = String(req.params.type || '').trim().toLowerCase();
  const target = cancellationTargets[type];
  const bookingId = String(req.params.id || '').trim();
  if (!target) throw new ApiError(400, 'This booking type cannot be cancelled.', 'INVALID_BOOKING_TYPE');
  if (!bookingId) throw new ApiError(400, 'A booking ID is required.', 'BOOKING_ID_REQUIRED');

  const phone = normalizedPhone(req.user?.phone || req.user?.contact);
  if (!phone) throw new ApiError(403, 'Your patient account is missing a verified phone number.', 'PATIENT_ID_REQUIRED');
  const profiles = await getModel('profiles').findAll(req.user);
  const profile = profiles.find((item) => normalizedPhone(item.phone) === phone) || null;
  const model = getModel(target.table);
  const booking = await model.findBy(target.idColumn, bookingId, req.user);
  if (!booking || !isOwnedByPatient(booking, req.user, profile)) {
    throw new ApiError(404, 'This booking was not found for your patient account.', 'BOOKING_NOT_FOUND');
  }

  const currentStatus = String(booking[target.statusColumn] || '').trim();
  if (/cancel/i.test(currentStatus)) {
    return res.json({ success: true, alreadyCancelled: true, message: 'This booking is already cancelled.', booking });
  }
  if (!isCancellableStatus(currentStatus)) {
    throw new ApiError(409, `This booking cannot be cancelled while its status is ${currentStatus || 'unavailable'}.`, 'BOOKING_NOT_CANCELLABLE');
  }

  const updated = await model.update([
    { column: target.idColumn, operator: 'eq', value: bookingId },
    { column: target.statusColumn, operator: 'eq', value: currentStatus },
  ], { [target.statusColumn]: 'Cancelled' }, req.user);

  if (!updated.length) {
    const latest = await model.findBy(target.idColumn, bookingId, req.user);
    if (latest && isOwnedByPatient(latest, req.user, profile) && /cancel/i.test(String(latest[target.statusColumn] || ''))) {
      return res.json({ success: true, alreadyCancelled: true, message: 'This booking is already cancelled.', booking: latest });
    }
    throw new ApiError(409, 'The booking changed before cancellation could be completed. Refresh and try again.', 'BOOKING_STATUS_CHANGED');
  }

  return res.json({ success: true, message: 'Booking cancelled successfully.', booking: updated[0] });
};

const bookingsForUser = async (user) => {
  const groups = await Promise.all(bookingTables.map(async ([table, service]) => {
    const rows = await getModel(table).findAll(user, { orders: [{ column: 'created_at', ascending: false }] });
    return rows
      .filter((booking) => table !== 'orders' || (
        !booking.is_checkout_container &&
        !(Array.isArray(booking.items) && booking.items.length > 0 && getMedicineItems(booking.items).length === 0)
      ))
      .map((booking) => table === 'orders' && Array.isArray(booking.items)
        ? (() => {
            const items = getMedicineItems(booking.items);
            return {
              ...booking,
              items,
              subtotal: items.length === booking.items.length ? booking.subtotal : getItemSubtotal(items),
              total_amount: items.length === booking.items.length
                ? booking.total_amount
                : getItemSubtotal(items) + Number(booking.delivery_fee || 0),
            };
          })()
        : booking)
      .map((booking) => ({ ...booking, service_type: service, serviceType: service }));
  }));
  const data = groups.flat();
  data.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return data;
};

export const listBookings = async (req, res) => {
  const data = await bookingsForUser(req.user);
  res.json({ success: true, count: data.length, data });
};

export const listUserBookings = async (req, res) => {
  const bookings = await bookingsForUser(req.user);
  res.json({ success: true, count: bookings.length, bookings });
};

export const listUserOrders = async (req, res) => {
  const orderRows = await getModel('orders').findAll(req.user, { orders: [{ column: 'created_at', ascending: false }] });
  const orders = orderRows
    .filter((order) => !order.is_checkout_container &&
      !(Array.isArray(order.items) && order.items.length > 0 && getMedicineItems(order.items).length === 0))
    .map((order) => {
      if (!Array.isArray(order.items)) return order;
      const items = getMedicineItems(order.items);
      if (items.length === order.items.length) return order;
      const subtotal = getItemSubtotal(items);
      return { ...order, items, subtotal, total_amount: subtotal + Number(order.delivery_fee || 0) };
    });
  res.json({ success: true, count: orders.length, orders });
};

export const createBooking = async (req, res) => {
  const type = String(req.body?.type || req.body?.bookingType || req.body?.serviceType || '').toLowerCase();
  const normalizedType = ({ lab_test: 'lab', 'lab-test': 'lab', doctor_appointment: 'doctor', physiotherapy: 'physiotherapy', medicine_order: 'medicine' })[type] || type;
  const acceptedTypes = new Set(['doctor', 'surgery', 'physiotherapy', 'wellness', 'lab', 'medicine']);
  if (!acceptedTypes.has(normalizedType)) throw new ApiError(400, 'Provide a supported booking type.', 'INVALID_BOOKING_TYPE');
  const booking = await persistApiBooking(normalizedType, req.body?.booking || req.body, req.user);
  res.status(201).json({ success: true, booking });
};

export const createDoctorAppointment = async (req, res) => {
  const booking = await persistApiBooking('doctor', req.body || {}, req.user);
  res.status(201).json({ success: true, bookingId: booking.appointment_number, booking });
};

export const createSurgeryBooking = async (req, res) => {
  const booking = await persistApiBooking('surgery', req.body || {}, req.user);
  res.status(201).json({ success: true, bookingId: booking.booking_number, booking });
};

export const createPhysiotherapyBooking = async (req, res) => {
  const booking = await persistApiBooking('physiotherapy', req.body || {}, req.user);
  res.status(201).json({ success: true, bookingId: booking.booking_number, booking });
};

export const createLabBooking = async (req, res) => {
  const booking = await persistApiBooking('lab', req.body || {}, req.user);
  res.status(201).json({ success: true, bookingId: booking.booking_number, booking });
};

export const createWellnessBooking = async (req, res) => {
  const booking = await persistApiBooking('wellness', req.body || {}, req.user);
  res.status(201).json({ success: true, bookingId: booking.booking_number, booking });
};

export const reviewLabBooking = async (req, res) => {
  const type = String(req.params.type || '').toLowerCase();
  const target = type === 'wellness'
    ? { table: 'wellness_bookings', label: 'Wellness Package', linkType: 'wellness' }
    : type === 'lab'
      ? { table: 'test_bookings', label: 'Lab Test', linkType: 'lab' }
      : null;
  const bookingId = String(req.params.id || '').trim();
  const decision = String(req.body?.decision || '').toLowerCase();
  if (!target) throw new ApiError(400, 'Only lab test and wellness bookings can be reviewed here.', 'INVALID_BOOKING_TYPE');
  if (!bookingId) throw new ApiError(400, 'A booking ID is required.', 'BOOKING_ID_REQUIRED');
  if (!['approve', 'reject'].includes(decision)) throw new ApiError(400, 'Choose approve or reject.', 'INVALID_REVIEW_DECISION');

  const model = getModel(target.table);
  const booking = await model.findBy('booking_number', bookingId, req.user);
  if (!booking) throw new ApiError(404, 'Booking was not found.', 'BOOKING_NOT_FOUND');
  if (String(booking.status || '').trim().toLowerCase() !== 'pending approval') {
    throw new ApiError(409, `This booking has already been reviewed (current status: ${booking.status || 'unknown'}).`, 'BOOKING_ALREADY_REVIEWED');
  }

  const status = decision === 'approve' ? 'Approved' : 'Rejected';
  const reviewedAt = new Date().toISOString();
  const updatedRows = await model.update([
    { column: 'booking_number', operator: 'eq', value: bookingId },
    { column: 'status', operator: 'eq', value: booking.status },
  ], {
    status,
    reviewed_at: reviewedAt,
    reviewed_by: req.user.name || req.user.phone || req.user.id || 'Lab Executive',
    updated_at: reviewedAt,
    ...(decision === 'approve' ? {
      lab_name: booking.lab_name || booking.labName || DEFAULT_LAB_PARTNER.lab_name,
      lab_location: booking.lab_location || booking.labLocation || DEFAULT_LAB_PARTNER.lab_location,
      lab_phone: booking.lab_phone || booking.labPhone || DEFAULT_LAB_PARTNER.lab_phone,
      lab_email: booking.lab_email || booking.labEmail || DEFAULT_LAB_PARTNER.lab_email,
    } : {}),
  }, req.user);
  const updated = updatedRows[0];
  if (!updated) throw new ApiError(409, 'The booking changed before the review was saved. Refresh and try again.', 'BOOKING_STATUS_CHANGED');

  let notificationSent = true;
  let patientNotification = null;
  try {
    const notifiedPhone = normalizedPhone(updated.phone || updated.patient_phone || updated.patientPhone);
    if (!notifiedPhone) throw new Error('Booking has no patient phone number for notification delivery.');
    const approved = decision === 'approve';
    patientNotification = await getModel('notifications').create({
      id: makeId('booking-review'),
      sender: 'ZESTMED Laboratory',
      actionText: `${target.label} ${approved ? 'Approved' : 'Rejected'}`,
      desc: `${target.label} booking ${bookingId} has been ${approved ? 'approved' : 'rejected'} by the laboratory team.`,
      category: `${target.label} Booking Review`,
      status,
      refId: bookingId,
      linkType: target.linkType,
      notifType: 'booking-review',
      phone: notifiedPhone,
      patientPhone: notifiedPhone,
      patientName: updated.patient_name || updated.patientName || 'Patient',
      profile_id: updated.profile_id || null,
      userId: updated.user_id || updated.userId || '',
      targetDashboards: ['patient'],
      read: false,
      time: 'Just now',
      statusBadge: approved ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200',
      created_at: reviewedAt,
      createdAt: reviewedAt,
      timestamp: Date.now(),
    }, null, true);
    if (!patientNotification) throw new Error('Notification was not saved to the database.');
  } catch (error) {
    notificationSent = false;
    console.error('[BookingReview] Status saved but patient notification could not be created.', {
      bookingId, type, error: error?.message || error,
    });
  }

  res.json({ success: true, booking: updated, notificationSent, notification: patientNotification });
};

export const createMedicineOrder = async (req, res) => {
  const order = await persistApiBooking('medicine', req.body || {}, req.user);
  res.status(201).json({ success: true, orderId: order.order_number, order });
};
