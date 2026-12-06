import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const testDirectory = mkdtempSync(join(tmpdir(), 'zestmed-sqlite-test-'));
const databasePath = join(testDirectory, 'workflow.sqlite');
process.env.SQLITE_DATABASE_PATH = databasePath;
process.env.SQLITE_STORAGE_PATH = join(testDirectory, 'uploads');

const { sqliteDatabase, sqliteDatabasePath, executeSqliteQuery } = await import('../server/sqliteStore.js');
const { sqliteServerClient } = await import('../server/sqliteClient.js');
const { persistApiBookingWithClient } = await import('../server/bookingApiService.js');
const { default: expressApp } = await import('../server/app.js');

process.once('exit', () => {
  sqliteDatabase.close();
  rmSync(testDirectory, { recursive: true, force: true });
});

test('SQLite persists all six booking types, scopes patient reads, and survives reopening', async (t) => {
  assert.equal(sqliteDatabasePath, databasePath);

  const patient = { id: 'sqlite-workflow-patient', name: 'Workflow Patient', phone: '9876543210', role: 'Patient' };
  const bookings = [
    ['medicine', 'orders', 'order_number', { id: 'SQLITE-ORD-1', totalAmount: 450, items: [{ id: 'item-1', name: 'Test product', quantity: 1 }] }],
    ['lab', 'test_bookings', 'booking_number', { id: 'SQLITE-LAB-1', testName: 'Test panel', date: '2026-11-30', price: 500 }],
    ['surgery', 'surgery_bookings', 'booking_number', { id: 'SQLITE-SUR-1', surgeryName: 'Consultation package', date: '2026-12-05', price: 1000 }],
    ['wellness', 'wellness_bookings', 'booking_number', { id: 'SQLITE-WEL-1', packageName: 'Wellness package', date: '2026-12-06', price: 750 }],
    ['physiotherapy', 'physiotherapy_bookings', 'booking_number', { id: 'SQLITE-PHY-1', serviceName: 'Physiotherapy session', date: '2026-12-07', fees: 600 }],
    ['doctor', 'doctor_appointments', 'appointment_number', { id: 'SQLITE-DOC-1', doctorName: 'Test Doctor', specialty: 'General Medicine', date: '2026-12-08', time: '10:00 AM', fee: 800 }],
  ];

  const persisted = [];
  for (const [type, table, idColumn, body] of bookings) {
    persisted.push(await persistApiBookingWithClient(sqliteServerClient, type, body, patient));
    const { data, error } = await sqliteServerClient.from(table).select('*').eq(idColumn, body.id).single();
    assert.equal(error, null);
    assert.equal(data[idColumn], body.id);
    assert.ok(data.profile_id);
    assert.equal(data.phone, patient.phone);
  }

  const retriedMedicine = await persistApiBookingWithClient(sqliteServerClient, 'medicine', bookings[0][3], patient);
  assert.equal(retriedMedicine.order_number, persisted[0].order_number);
  const medicineRows = await sqliteServerClient.from('orders').select('*').eq('order_number', 'SQLITE-ORD-1');
  assert.equal(medicineRows.data.length, 1);

  const patientRead = executeSqliteQuery({ table: 'orders', operation: 'select' }, patient);
  const otherPatientRead = executeSqliteQuery({ table: 'orders', operation: 'select' }, {
    id: 'different-patient', phone: '9000000000', role: 'Patient',
  });
  assert.equal(patientRead.data.length, 1);
  assert.equal(otherPatientRead.data.length, 0);

  const reopened = new DatabaseSync(databasePath);
  for (const [, table, idColumn, body] of bookings) {
    const rows = reopened.prepare(`SELECT data_json FROM "${table}"`).all().map(({ data_json }) => JSON.parse(data_json));
    assert.equal(rows.length, 1);
    assert.equal(rows[0][idColumn], body.id);
    assert.equal(rows[0].profile_id, persisted[0].profile_id);
  }
  reopened.close();
});

test('SQLite rejects a second active doctor appointment for the same time slot', async () => {
  const patient = { id: 'slot-test-patient', name: 'Slot Patient', phone: '9123456789', role: 'Patient' };
  const appointment = { doctorName: 'Dr Slot Test', date: '2026-12-10', time: '11:00 AM' };
  await persistApiBookingWithClient(sqliteServerClient, 'doctor', { ...appointment, id: 'SQLITE-DOC-SLOT-1' }, patient);
  await assert.rejects(
    persistApiBookingWithClient(sqliteServerClient, 'doctor', { ...appointment, id: 'SQLITE-DOC-SLOT-2' }, patient),
    /slot has just been booked/
  );
});

test('Express REST routes preserve legacy paths and expose patient/admin service resources', async (t) => {
  const prevTestMode = process.env.OTP_TEST_MODE;
  const prevAdminOtp = process.env.ADMIN_TEST_OTP;
  process.env.OTP_TEST_MODE = 'true';
  process.env.ADMIN_TEST_OTP = '246810';
  t.after(() => {
    if (prevTestMode === undefined) delete process.env.OTP_TEST_MODE; else process.env.OTP_TEST_MODE = prevTestMode;
    if (prevAdminOtp === undefined) delete process.env.ADMIN_TEST_OTP; else process.env.ADMIN_TEST_OTP = prevAdminOtp;
  });
  const adminPhone = '9000000011';
  const adminProfile = { id: 'express-workflow-admin', full_name: 'Express Admin', phone: adminPhone, role: 'Admin', status: 'Active' };
  sqliteDatabase.prepare('INSERT INTO profiles (record_id, data_json) VALUES (?, ?)')
    .run(adminProfile.id, JSON.stringify(adminProfile));

  const server = expressApp.listen(0);
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const patient = { id: 'express-workflow-patient', phone: '9765432109', name: 'Express Patient', role: 'Patient' };
  const tokenFor = (user) => Buffer.from(JSON.stringify(user)).toString('base64');
  const request = (path, { method = 'GET', user, body } = {}) => fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(user ? { Authorization: `Bearer ${typeof user === 'string' ? user : tokenFor(user)}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, 'ZESTMED Express API');

  const unauthorized = await request('/api/v1/auth/me');
  assert.equal(unauthorized.status, 401);
  const session = await request('/api/v1/auth/me', { user: patient });
  assert.equal(session.status, 200);

  const otpRequest = await fetch(`${baseUrl}/api/v1/staff-auth/admin/request-otp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: adminPhone }),
  });
  assert.equal(otpRequest.status, 202);
  const otpPayload = await otpRequest.json();
  assert.equal(JSON.stringify(otpPayload).includes('246810'), false);
  const verifiedAdmin = await fetch(`${baseUrl}/api/v1/staff-auth/admin/verify-otp`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: adminPhone, otp: '246810' }),
  });
  assert.equal(verifiedAdmin.status, 200);
  const admin = (await verifiedAdmin.json()).token;

  const booking = await request('/api/bookings/doctor', {
    method: 'POST', user: patient,
    body: { appointment_number: 'REST-DOC-EXPRESS-1', doctorName: 'REST Test Doctor', date: '2026-12-15', time: '09:30 AM', fee: 900 },
  });
  assert.equal(booking.status, 201);
  const bookingPayload = await booking.json();
  assert.equal(bookingPayload.booking.appointment_number, 'REST-DOC-EXPRESS-1');

  const serviceRequests = [
    ['/api/bookings/surgery', { booking_number: 'REST-SUR-EXPRESS-1', surgeryName: 'REST surgery package', date: '2026-12-16', price: 1200 }],
    ['/api/bookings/physiotherapy', { booking_number: 'REST-PHY-EXPRESS-1', serviceName: 'REST physiotherapy', date: '2026-12-17', fees: 600 }],
    ['/api/bookings/lab-test', { booking_number: 'REST-LAB-EXPRESS-1', testName: 'REST lab panel', date: '2026-12-18', price: 500 }],
    ['/api/bookings/wellness', { booking_number: 'REST-WEL-EXPRESS-1', packageName: 'REST wellness package', date: '2026-12-19', price: 750 }],
    ['/api/orders/medicine', { order_number: 'REST-ORD-EXPRESS-1', totalAmount: 250, items: [{ id: 'rest-item-1', name: 'REST medicine', quantity: 1 }] }],
  ];
  for (const [path, bookingData] of serviceRequests) {
    const response = await request(path, { method: 'POST', user: patient, body: bookingData });
    assert.equal(response.status, 201, `${path} should persist successfully`);
  }
  const duplicateDoctor = await request('/api/bookings/doctor', {
    method: 'POST', user: patient,
    body: { appointment_number: 'REST-DOC-EXPRESS-1', doctorName: 'REST Test Doctor', date: '2026-12-15', time: '09:30 AM', fee: 900 },
  });
  assert.equal(duplicateDoctor.status, 201);

  const scopedQuery = await request('/api/database/query', {
    method: 'POST', user: patient, body: { table: 'doctor_appointments', operation: 'select' },
  });
  assert.equal(scopedQuery.status, 200);
  assert.equal((await scopedQuery.json()).data.length, 1);

  const userBookings = await request('/api/user/bookings', { user: patient });
  assert.equal(userBookings.status, 200);
  const allBookings = await userBookings.json();
  assert.equal(allBookings.bookings.length, 6);
  assert.equal(new Set(allBookings.bookings.map((row) => row.appointment_number || row.booking_number || row.order_number)).size, 6);
  assert.ok(allBookings.bookings.some((row) => row.appointment_number === 'REST-DOC-EXPRESS-1'));
  assert.deepEqual(
    new Set(allBookings.bookings.map((row) => row.service_type)),
    new Set(['doctor', 'surgery', 'physiotherapy', 'lab_test', 'wellness', 'medicine']),
  );
  const doctorAppointments = await request('/api/v1/doctor-appointments', { user: patient });
  assert.equal(doctorAppointments.status, 200);
  assert.equal((await doctorAppointments.json()).count, 1);
  const forbiddenAdmin = await request('/api/v1/admin/dashboard', { user: patient });
  assert.equal(forbiddenAdmin.status, 403);
  const forgedAdmin = Buffer.from(JSON.stringify({ id: 'forged', phone: '9000000011', role: 'Admin' })).toString('base64');
  const forgedAccess = await request('/api/v1/admin/dashboard', { user: forgedAdmin });
  assert.equal(forgedAccess.status, 403);

  const profile = await request('/api/v1/users/me', { user: patient });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).data.phone, patient.phone);

  const medicine = await request('/api/v1/medicines', {
    method: 'POST', user: admin,
    body: { id: 'REST-MED-EXPRESS-1', medicine_code: 'REST-MED-EXPRESS-1', sku: 'REST-MED-EXPRESS-SKU', name: 'REST test medicine', stock_quantity: 7 },
  });
  assert.equal(medicine.status, 201);
  const inventory = await request('/api/v1/inventory', { user: admin });
  assert.ok((await inventory.json()).data.some((row) => row.id === 'REST-MED-EXPRESS-1'));

  for (const path of ['/api/v1/lab-executives', '/api/v1/lab-tests', '/api/v1/health-packages', '/api/v1/surgery-packages', '/api/v1/physiotherapy']) {
    const response = await request(path, { user: admin });
    assert.equal(response.status, 200, `${path} should respond through Express`);
  }

  const invalidCheckout = await request('/api/payments/create-order', {
    method: 'POST', user: patient, body: { amount: 100 },
  });
  assert.equal(invalidCheckout.status, 400);
  const invalidSignature = await request('/api/payments/verify', {
    method: 'POST', user: patient,
    body: { razorpay_order_id: 'order_test', razorpay_payment_id: 'pay_test', razorpay_signature: 'invalid', bookingId: 'x', bookingType: 'doctor', amount: 1 },
  });
  assert.equal(invalidSignature.status, 400);

  const catalogCases = [
    {
      kind: 'doctor', route: '/api/v1/doctors', bookingRoute: '/api/bookings/doctor',
      bookingTable: 'doctor_appointments', bookingId: 'CATALOG-DOCTOR-BOOKING-1', reference: 'doctor_id',
      body: { name: 'Catalog Integration Doctor', specialty: 'Cardiology', qualification: 'MBBS, MD', experience: '12 years', hospital: 'Integration Clinic', opd_days: 'Monday to Friday', opd_time: '09:00 AM - 01:00 PM', fee: 900, is_active: true, is_available: true },
      booking: { doctorName: 'Catalog Integration Doctor', date: '2027-01-11', time: '09:30 AM', fee: 900 },
      update: { fee: 950 },
    },
    {
      kind: 'surgery', route: '/api/v1/surgery-packages', bookingRoute: '/api/bookings/surgery',
      bookingTable: 'surgery_bookings', bookingId: 'CATALOG-SURGERY-BOOKING-1', reference: 'package_id',
      body: { name: 'Catalog Integration Surgery', category: 'General Surgery', description: 'Integration catalog surgery package', included_services: ['Surgeon consultation', 'Follow-up'], price: 1200, is_active: true, is_available: true },
      booking: { surgeryName: 'Catalog Integration Surgery', date: '2027-01-12', price: 1200 },
      update: { price: 1250 },
    },
    {
      kind: 'wellness', route: '/api/v1/wellness-packages', bookingRoute: '/api/bookings/wellness',
      bookingTable: 'wellness_bookings', bookingId: 'CATALOG-WELLNESS-BOOKING-1', reference: 'package_id',
      body: { name: 'Catalog Integration Wellness', category: 'General Wellness', description: 'Integration catalog wellness package', included_services: ['Blood panel', 'Doctor review'], price: 800, is_active: true, is_available: true },
      booking: { packageName: 'Catalog Integration Wellness', date: '2027-01-13', price: 800 },
      update: { price: 850 },
    },
    {
      kind: 'physiotherapy', route: '/api/v1/physiotherapy-services', bookingRoute: '/api/bookings/physiotherapy',
      bookingTable: 'physiotherapy_bookings', bookingId: 'CATALOG-PHYSIO-BOOKING-1', reference: 'service_id',
      body: { name: 'Catalog Integration Physio', category: 'Sports Therapy', description: 'Integration catalog physiotherapy service', treatment_details: 'Mobility assessment and guided exercise', session_duration: '45 minutes', availability: 'Monday to Saturday', price: 700, is_active: true, is_available: true },
      booking: { serviceName: 'Catalog Integration Physio', date: '2027-01-14', fees: 700 },
      update: { price: 750 },
    },
  ];

  assert.equal((await request('/api/v1/doctors', { method: 'POST', user: patient, body: catalogCases[0].body })).status, 403);
  for (const item of catalogCases) {
    const createdResponse = await request(item.route, { method: 'POST', user: admin, body: item.body });
    assert.equal(createdResponse.status, 201, `${item.kind} catalog create should persist`);
    const created = (await createdResponse.json()).data;
    assert.ok(created.id, `${item.kind} record should receive a persistent SQLite id`);

    const bookingResponse = await request(item.bookingRoute, {
      method: 'POST', user: patient,
      body: { ...item.booking, booking_number: item.bookingId, appointment_number: item.bookingId, [item.reference]: created.id },
    });
    assert.equal(bookingResponse.status, 201, `${item.kind} should be bookable while active`);

    const editedResponse = await request(`${item.route}/${encodeURIComponent(created.id)}`, { method: 'PATCH', user: admin, body: item.update });
    assert.equal(editedResponse.status, 200, `${item.kind} catalog edit should persist`);
    const edited = (await editedResponse.json()).data;
    assert.equal(edited[item.kind === 'doctor' ? 'fee' : 'price'], Object.values(item.update)[0]);

    const deletedResponse = await request(`${item.route}/${encodeURIComponent(created.id)}`, { method: 'DELETE', user: admin });
    assert.equal(deletedResponse.status, 200, `${item.kind} catalog delete should archive the entry`);
    assert.equal((await deletedResponse.json()).data.is_active, false);
    const historicalBooking = sqliteDatabase.prepare(`SELECT data_json FROM "${item.bookingTable}"`).all()
      .map(({ data_json }) => JSON.parse(data_json))
      .find((booking) => [booking.appointment_number, booking.booking_number].includes(item.bookingId));
    assert.ok(historicalBooking, `${item.kind} historical booking should remain after catalog archive`);

    const newBookingResponse = await request(item.bookingRoute, {
      method: 'POST', user: patient,
      body: { ...item.booking, booking_number: `AFTER-${item.bookingId}`, appointment_number: `AFTER-${item.bookingId}`, [item.reference]: created.id },
    });
    assert.equal(newBookingResponse.status, 409, `${item.kind} archived records must reject new bookings`);
  }
});

test('typed cancellation API updates all six owned booking categories and rejects another patient', async (t) => {
  const server = expressApp.listen(0);
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const patient = { id: 'cancel-flow-patient', phone: '9234567890', name: 'Cancellation Patient', role: 'Patient' };
  const otherPatient = { id: 'cancel-flow-other', phone: '9345678901', name: 'Other Patient', role: 'Patient' };
  let activeUser = patient;
  const storage = new Map();
  const previous = {
    fetch: globalThis.fetch,
    sessionStorage: globalThis.sessionStorage,
    localStorage: globalThis.localStorage,
    window: globalThis.window,
    CustomEvent: globalThis.CustomEvent,
  };
  globalThis.sessionStorage = { getItem: (key) => key === 'zestmed_user' ? JSON.stringify(activeUser) : null };
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  };
  globalThis.window = { dispatchEvent: () => true };
  globalThis.CustomEvent = class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } };
  globalThis.fetch = (input, options) => previous.fetch(new URL(input, baseUrl), options);
  t.after(() => {
    globalThis.fetch = previous.fetch;
    globalThis.sessionStorage = previous.sessionStorage;
    globalThis.localStorage = previous.localStorage;
    globalThis.window = previous.window;
    globalThis.CustomEvent = previous.CustomEvent;
  });

  const { cancelPatientBooking } = await import('../src/services/databaseService.js');
  const { getUserBookings } = await import('../src/services/databaseService.js');
  const { getMedicineItems, classifyCartItem } = await import('../server/utils/bookingCategorization.js');
  const { getModel } = await import('../server/models/index.js');

  const mixedOrderItems = [
    { id: 'cancel-med-item', name: 'Test medicine', type: 'order', category: 'Medicine' },
    { id: 'cancel-lab-item', name: 'Test blood panel', type: 'order', category: 'Diagnostic Test' },
    { id: 'cancel-wellness-item', name: 'Test wellness check', type: 'order', category: 'Wellness Package' },
  ];
  assert.deepEqual(getMedicineItems(mixedOrderItems).map((item) => item.id), ['cancel-med-item']);
  assert.deepEqual(mixedOrderItems.map(classifyCartItem), ['medicine', 'lab', 'wellness']);

  const bookingCases = [
    { type: 'doctor', id: 'CANCEL-SHARED-1', status: 'Pending', table: 'doctor_appointments', idColumn: 'appointment_number', statusColumn: 'status' },
    { type: 'surgery', id: 'CANCEL-SUR-1', status: 'Pending', table: 'surgery_bookings', idColumn: 'booking_number', statusColumn: 'status' },
    { type: 'physiotherapy', id: 'CANCEL-PHY-1', status: 'Pending', table: 'physiotherapy_bookings', idColumn: 'booking_number', statusColumn: 'status' },
    { type: 'wellness', id: 'CANCEL-SHARED-1', status: 'Pending', table: 'wellness_bookings', idColumn: 'booking_number', statusColumn: 'status' },
    { type: 'lab', id: 'CANCEL-LAB-1', status: 'Pending Collection', table: 'test_bookings', idColumn: 'booking_number', statusColumn: 'status' },
    { type: 'medicine', id: 'CANCEL-ORD-1', status: 'Processing', table: 'orders', idColumn: 'order_number', statusColumn: 'order_status' },
  ];

  for (const item of bookingCases) {
    const body = {
      id: item.id,
      status: item.status,
      order_status: item.status,
      patientName: patient.name,
      phone: patient.phone,
      date: '2026-12-10',
      price: 250,
      fee: 250,
      totalAmount: 250,
      items: item.type === 'medicine' ? mixedOrderItems : [],
      doctorName: 'Cancellation Test Doctor',
      surgeryName: 'Cancellation Test Surgery',
      serviceName: 'Cancellation Test Physiotherapy',
      packageName: 'Cancellation Test Wellness Package',
      testName: 'Cancellation Test Lab Panel',
    };
    await persistApiBookingWithClient(sqliteServerClient, item.type, body, patient);
  }

  const tokenFor = (user) => Buffer.from(JSON.stringify(user)).toString('base64');
  const request = (path, { method = 'GET', user = patient } = {}) => previous.fetch(`${baseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${tokenFor(user)}` },
  });
  const before = await request('/api/user/bookings');
  assert.equal(before.status, 200);
  const beforeData = (await before.json()).bookings;
  assert.equal(beforeData.length, bookingCases.length);
  assert.deepEqual(new Set(beforeData.map((row) => row.service_type)), new Set(['doctor', 'surgery', 'physiotherapy', 'wellness', 'lab_test', 'medicine']));
  assert.ok(beforeData.some((row) => row.order_number === 'CANCEL-ORD-1' && row.items.length === 1));

  const frontendBookings = await getUserBookings(patient);
  assert.equal(frontendBookings.length, bookingCases.length, 'same booking references in separate tables must remain separate cards');
  assert.deepEqual(new Set(frontendBookings.map((row) => row.itemType)), new Set(['doctor', 'surgery', 'physiotherapy', 'wellness', 'lab', 'medicine']));
  assert.equal(frontendBookings.find((row) => row.itemType === 'medicine').items.length, 1);
  assert.equal(frontendBookings.find((row) => row.itemType === 'lab').bookingStatus, 'Pending Approval');

  for (const item of bookingCases) {
    const result = await cancelPatientBooking({ itemType: item.type, id: item.id });
    assert.equal(result[item.statusColumn], 'Cancelled', `${item.type} cancellation should return updated row`);
    const saved = await getModel(item.table).findBy(item.idColumn, item.id, patient);
    assert.equal(saved[item.statusColumn], 'Cancelled', `${item.type} cancellation should persist in SQLite`);
  }

  const after = await request('/api/user/bookings');
  assert.equal(after.status, 200);
  assert.ok((await after.json()).bookings.every((row) => (row.order_status || row.status) === 'Cancelled'));
  const refreshedFrontendBookings = await getUserBookings(patient);
  assert.equal(refreshedFrontendBookings.length, bookingCases.length);
  assert.ok(refreshedFrontendBookings.every((row) => (row.bookingStatus || row.status) === 'Cancelled'));

  const repeated = await cancelPatientBooking({ itemType: 'doctor', id: 'CANCEL-SHARED-1' });
  assert.equal(repeated.status, 'Cancelled');

  activeUser = otherPatient;
  await assert.rejects(
    cancelPatientBooking({ itemType: 'doctor', id: 'CANCEL-SHARED-1' }),
    /not found for your patient account/i,
  );
  activeUser = patient;

  await persistApiBookingWithClient(sqliteServerClient, 'doctor', {
    id: 'CANCEL-DOC-COMPLETED', status: 'Completed', doctorName: 'Completed Test Doctor', date: '2026-12-11',
  }, patient);
  await assert.rejects(
    cancelPatientBooking({ itemType: 'doctor', id: 'CANCEL-DOC-COMPLETED' }),
    /cannot be cancelled while its status is Completed/i,
  );
});
