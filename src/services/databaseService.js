import { apiFetch, databaseClient, isDatabaseConfigured } from '../lib/databaseClient.js';
import { resolveApiUrl } from '../lib/apiUrl.js';
import { isCatalogRecordAvailable, listCatalogRecords } from './catalogManagementService.js';
import { matchesSpecialty } from '../mock-data/doctorsData.js';
import { getAuthenticatedUser } from '../utils/authGuard.js';
import { getExplicitBookingCategory, isLabTestOrPackage, isMedicineItem, isWellnessPackage } from '../utils/itemClassification.js';
import {
  getDoctorAvailableDays,
  getDoctorAvailableSlots,
  getIndiaDateInputValue,
  normalizeConsultationDateString,
  resolveDoctorConsultationDateForSave,
} from '../utils/doctorCatalog.js';
import {
  ensurePatientProfile,
  fetchPatientBookings,
  findPatientProfile,
  normalizeBookingPhone,
  persistPatientBooking,
} from './bookingPersistence.js';

/**
 * ==============================================================================
 * ZESTMED SQLITE DATABASE SERVICE
 * ==============================================================================
 * Connects the frontend application to the local SQLite database API.
 * Provides resilient data operations with local caching and offline fallback.
 * ==============================================================================
 */

// Helper to normalize 10-digit phone number
export const normalizePhone = (phone) => {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

// Helper to safely format any date input into a SQLite text date column (YYYY-MM-DD in Asia/Kolkata)
export const formatSqliteDate = (dateInput) => {
  if (!dateInput) {
    return getIndiaDateInputValue();
  }
  const str = String(dateInput).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const lower = str.toLowerCase();
  if (lower.includes('tomorrow')) {
    return getIndiaDateInputValue(new Date(), 1);
  }
  if (lower.includes('today')) {
    return getIndiaDateInputValue(new Date(), 0);
  }
  return normalizeConsultationDateString(str);
};

/**
 * Detects whether a booking, appointment, or order record is a mock/demo/sample record
 * that must be purged and excluded from genuine user and admin views.
 */
export const isDemoBooking = (item) => {
  if (!item) return false;
  const name = String(item.patientName || item.patient_name || item.customer || item.customer_name || item.name || '').trim().toLowerCase();
  const id = String(item.id || item.bookingId || item.booking_number || item.orderId || item.order_number || item.appointment_number || '').trim();
  const status = String(item.status || item.bookingStatus || item.order_status || '').trim().toLowerCase();
  const phone = normalizePhone(item.phone || item.patientPhone || item.patient_phone || item.customer_phone || item.contact || '');

  // Completely purge and exclude data associated with deleted user 9279125091 / Ajayendra Shekhar
  if (
    phone === '9279125091' ||
    name === 'ajayendra shekhar' ||
    name.includes('ajayendra') ||
    status === 'purged' ||
    status === '[purged]'
  ) {
    return true;
  }

  if (
    name.includes('[demo') ||
    name.includes('demo') ||
    name.includes('dummy') ||
    name.includes('sample') ||
    name === 'rahul verma' ||
    name === 'priya sharma' ||
    name === 'amit verma' ||
    name === 'sneha singh' ||
    name === 'rajesh kumar'
  ) {
    return true;
  }
  if (status.includes('[demo') || (status === 'cancelled' && name.includes('[demo'))) {
    return true;
  }

  // Pre-existing test IDs created during testing/demo phases
  const knownDemoIds = new Set([
    'ASM-DX-781005-8961',
    'ZM-PHY-20261124-169',
    'ZM-DOC-50124',
    'ZM-PHY-78901',
    'ZM-DOC-9732-7390',
    'ZM-DOC-1194-1169',
    'ZM-DOC-2134-5162',
    'ZM-DOC-2338-2708',
    'ZM-PHY-76119',
    'ZM-PHY-20261124-201',
    'ZM-PHY-20261124-445',
    'ZM-PHY-20261124-377',
    'ZM20261124001',
    'bfbc70f5-3324-4d6d-a53a-38a41dd3a1e2',
    'dec8fbf8-715e-418c-930f-117e0e2c6380',
    'b7c8a82c-8aba-4da3-b8e4-384d3a52975e',
    '94d39daa-6ad5-4541-8396-7258ff7131e3',
    'adfffc0f-cddc-4eaf-8064-479e1424ca9a',
    '866a4687-75de-4be2-bc6c-6732d36f4610',
    '68a6dfc5-a53b-4db8-bcb4-8e648ece924e',
    '8ad8ab39-145d-4f1f-a022-71ab8d6bcbcd',
    'd0b67f83-21ff-4cd2-9aac-4ef02aab08d6'
  ]);
  if (knownDemoIds.has(id)) {
    return true;
  }

  if (
    /^ZM-(ORD|LAB|JOB)-781001-/.test(id) ||
    /^ZM-ORD-2026-(9045|8812)/.test(id) ||
    /^#?LB1023[1-4]/.test(id) ||
    /^#?ORD1023[1-4]/.test(id)
  ) {
    return true;
  }
  return false;
};

// Helper to safely read from localStorage
const getLocalData = (key, fallback = []) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.warn(`[DatabaseService] Error reading local key "${key}":`, err);
    return fallback;
  }
};

// Helper to safely write to localStorage
const setLocalData = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[DatabaseService] Error writing local key "${key}":`, err);
  }
};

const encodeBookingSessionToken = (user, phone) => {
  const claims = {
    id: user?.id || phone,
    phone,
    name: user?.name || 'Patient',
    email: user?.email || null,
    address: user?.address || null,
    role: user?.role || 'Patient',
  };
  const bytes = new TextEncoder().encode(JSON.stringify(claims));
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};

const getBookingPatient = async (bookingData) => {
  const user = getAuthenticatedUser();
  if (!user) throw new Error('Please sign in again before placing this booking.');

  const authenticatedPhone = normalizeBookingPhone(user.phone || user.contact || user.cleanPhone || '');
  if (!authenticatedPhone) throw new Error('Your signed-in account does not have a valid phone number.');
  const role = String(user.role || '').toLowerCase();
  const canBookForAnotherPatient = role.includes('admin') || role.includes('lab');
  // The verified session is the source of patient identity. UI profile IDs can
  // differ from JWT/profile IDs, so never use a client-supplied userId to reject
  // a booking or to choose its owner.
  if (!isDatabaseConfigured()) throw new Error('Bookings are unavailable because the database is not configured.');

  const accountPhone = canBookForAnotherPatient
    ? normalizeBookingPhone(bookingData?.patientAccountPhone || bookingData?.phone || bookingData?.patientPhone || authenticatedPhone)
    : authenticatedPhone;
  const patientName = canBookForAnotherPatient
    ? bookingData?.patientAccountName || bookingData?.patientName || user.name
    : user.name;
  const profile = await ensurePatientProfile(databaseClient, { ...user, name: patientName, phone: accountPhone });
  return {
    user,
    userId: accountPhone === authenticatedPhone ? user.id : (bookingData?.patientUserId || null),
    profile,
    accountPhone,
  };
};

const savePatientBooking = async ({ table, idColumn, cacheKey, id, booking, payload, patient }) => {
  const saved = await persistPatientBooking(databaseClient, {
    table,
    idColumn,
    id,
    profile: patient.profile,
    phone: patient.accountPhone,
    payload,
  });

  const record = {
    ...booking,
    ...saved,
    id,
    bookingId: id,
    [idColumn]: id,
    userId: patient.userId,
    profileId: patient.profile.id,
    profile_id: patient.profile.id,
    phone: booking.phone,
    patientPhone: booking.patientPhone || booking.phone,
  };
  const localList = getLocalData(cacheKey, []);
  const filtered = localList.filter((item) =>
    String(item[idColumn] || item.bookingId || item.id || '') !== String(id)
  );
  setLocalData(cacheKey, [record, ...filtered]);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  }
  return record;
};

// 1. PATIENT PROFILES

export const getPatientProfile = async (phone) => {
  if (!phone) return null;

  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient
        .from('profiles')
        .select('*')
        .eq('phone', phone)
        .maybeSingle();
      if (!error) return data || null;
      console.warn('[getPatientProfile] SQLite error, using local fallback:', error.message);
    } catch (err) {
      console.warn('[getPatientProfile] SQLite unreachable, using local fallback:', err.message);
    }
  }

  // Local fallback
  const registry = getLocalData('zestmed_patient_registry', {});
  return registry[phone] || null;
};

/**
 * Enforces database-level phone number uniqueness:
 * Checks whether the given phone is already bound to another profile id.
 */
export const checkDatabasePhoneUniqueness = async (phone, currentUserId = null) => {
  const clean = normalizePhone(phone);
  if (!clean) return { isUnique: true };

  if (isDatabaseConfigured()) {
    try {
      const query = databaseClient
        .from('profiles')
        .select('id, phone, full_name')
        .eq('phone', clean);

      const { data, error } = await query;
      if (error) throw new Error(`Phone number could not be verified: ${error.message}`);
      if (Array.isArray(data) && data.length > 0) {
        // If currentUserId is passed, ensure it is the same user
        if (currentUserId && data.some((p) => p.id === currentUserId)) {
          return { isUnique: true, existingProfile: data[0] };
        }
        return { isUnique: false, existingProfile: data[0] };
      }
    } catch (err) {
      // SQLite unreachable – fall through to local registry check
      console.warn('[checkDatabasePhoneUniqueness] SQLite unavailable, using local registry:', err.message);
    }
  }

  // Check local registry uniqueness
  const registry = getLocalData('zestmed_patient_registry', {});
  const existing = registry[clean];
  if (existing) {
    if (currentUserId && existing.id === currentUserId) {
      return { isUnique: true, existingProfile: existing };
    }
    return { isUnique: false, existingProfile: existing };
  }

  return { isUnique: true, existingProfile: null };
};

export const savePatientProfile = async (profileData) => {
  if (!profileData || !profileData.phone) return null;

  const cleanPhone = normalizePhone(profileData.phone);
  if (isDatabaseConfigured()) {
    try {
      const payload = {
        phone: cleanPhone,
        ...(profileData.name !== undefined || profileData.full_name !== undefined ? { full_name: profileData.name || profileData.full_name } : {}),
        ...(profileData.email !== undefined ? { email: profileData.email || null } : {}),
        ...(profileData.age !== undefined ? { age: profileData.age !== '' && profileData.age !== null ? parseInt(profileData.age, 10) : null } : {}),
        ...(profileData.gender !== undefined ? { gender: profileData.gender || null } : {}),
        ...(profileData.blood_group !== undefined || profileData.bloodGroup !== undefined ? { blood_group: profileData.blood_group || profileData.bloodGroup || null } : {}),
        ...(profileData.emergency_contact !== undefined || profileData.emergencyContact !== undefined ? { emergency_contact: profileData.emergency_contact || profileData.emergencyContact || null } : {}),
        ...(profileData.address !== undefined ? { address: profileData.address || null } : {}),
        ...(profileData.city !== undefined ? { city: profileData.city || null } : {}),
        ...(profileData.state !== undefined ? { state: profileData.state || null } : {}),
        ...(profileData.pincode !== undefined ? { pincode: profileData.pincode || null } : {}),
        ...(profileData.avatar !== undefined ? { avatar: profileData.avatar || null } : {}),
        updated_at: new Date().toISOString(),
      };
      const existing = await findPatientProfile(databaseClient, cleanPhone);
      const result = existing
        ? await databaseClient.from('profiles').update(payload).eq('id', existing.id).select().single()
        : await databaseClient.from('profiles').insert([payload]).select().single();
      const { data, error } = result;
      if (error) throw new Error(`Patient profile could not be saved: ${error.message}`);
      if (!data) throw new Error('SQLite did not return the saved patient profile.');

      const registry = getLocalData('zestmed_patient_registry', {});
      registry[cleanPhone] = { ...registry[cleanPhone], ...profileData, phone: cleanPhone, updated_at: payload.updated_at };
      setLocalData('zestmed_patient_registry', registry);
      return data;
    } catch (err) {
      // SQLite unreachable – fall through to local registry save
      console.warn('[savePatientProfile] SQLite unavailable, saving to local registry:', err.message);
    }
  }

  const registry = getLocalData('zestmed_patient_registry', {});
  registry[profileData.phone] = { ...registry[profileData.phone], ...profileData, updated_at: new Date().toISOString() };
  setLocalData('zestmed_patient_registry', registry);
  return registry[profileData.phone];
};

export const uploadPatientAvatar = async (file, phone) => {
  if (!file) throw new Error('Please choose an image file.');
  const allowed = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
  const mimeType = String(file.type || '').toLowerCase();
  const extFromName = (file.name || '').split('.').pop()?.toLowerCase() || '';
  if (!allowed.has(mimeType) && !['jpg', 'jpeg', 'png', 'webp'].includes(extFromName)) {
    throw new Error('Profile photo must be a JPG, PNG, or WebP image.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Profile photo must be 10 MB or smaller.');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  const cleanPhone = normalizePhone(phone) || 'patient';
  const extension = (['jpg', 'jpeg', 'png', 'webp'].includes(extFromName) ? extFromName : 'jpg');
  const filePath = `${cleanPhone}/avatar-${Date.now()}.${extension}`;
  const response = await apiFetch('/api/storage/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bucket: 'avatars',
      path: filePath,
      contentType: mimeType || (extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg'),
      upsert: true,
      data: btoa(binary),
    }),
  });
  let result = null;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || result?.message || 'Unable to upload profile photo.');
  }
  const uploaded = result?.data || result;
  const params = new URLSearchParams({
    bucket: 'avatars',
    path: uploaded.path || filePath,
    token: uploaded.token || '',
  });
  return resolveApiUrl(`/api/storage/file?${params.toString()}`);
};

/**
 * Permanently deletes a patient profile from SQLite and local storage.
 * Also registers the deleted identifier/phone in zestmed_deleted_patients blacklist
 * so that computeMergedPatients and live sync never resurrect the record.
 */
export const deletePatientProfile = async (identifier, phone = null) => {
  if (!identifier && !phone) return false;

  const clean = normalizePhone(phone || identifier);
  const idStr = identifier ? String(identifier).trim() : '';

  // 1. Clean localStorage caches
  try {
    // zestmed_patient_registry
    const reg = getLocalData('zestmed_patient_registry', {});
    if (clean && reg[clean]) {
      delete reg[clean];
      setLocalData('zestmed_patient_registry', reg);
    }
    if (idStr && reg[idStr]) {
      delete reg[idStr];
      setLocalData('zestmed_patient_registry', reg);
    }

    // zestmed_admin_patients
    const adminList = getLocalData('zestmed_admin_patients', []);
    const filteredAdmin = adminList.filter(
      (p) => p.id !== idStr && normalizePhone(p.phone) !== clean
    );
    setLocalData('zestmed_admin_patients', filteredAdmin);

    // zestmed_deleted_patients blacklist
    const deletedList = getLocalData('zestmed_deleted_patients', []);
    const toAdd = [idStr, clean].filter(Boolean);
    const newDeleted = Array.from(new Set([...deletedList, ...toAdd]));
    setLocalData('zestmed_deleted_patients', newDeleted);
  } catch (err) {
    console.warn('[DatabaseService] delete patient local cache error:', err);
  }

  // 2. Delete from SQLite profiles table
  if (isDatabaseConfigured()) {
    try {
      if (idStr) {
        await databaseClient.from('profiles').delete().eq('id', idStr);
      }
      if (clean && clean.length === 10) {
        await databaseClient.from('profiles').delete().eq('phone', clean);
      }
    } catch (err) {
      console.warn('[DatabaseService] delete patient from profiles exception:', err);
    }
  }

  return true;
};

export const getAllPatients = async () => {
  let deletedSet = new Set();
  try {
    const rawDel = getLocalData('zestmed_deleted_patients', []);
    if (Array.isArray(rawDel)) {
      deletedSet = new Set(rawDel.map((x) => String(x).toLowerCase().trim()));
    }
  } catch (_) {}

  const isExcluded = (p) => {
    const id = String(p.id || '').toLowerCase().trim();
    const uhid = String(p.uhid || '').toLowerCase().trim();
    const clean = normalizePhone(p.phone);
    return deletedSet.has(id) || deletedSet.has(uhid) || (clean && deletedSet.has(clean));
  };

  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && data && data.length > 0) {
        return data.filter((p) => !isExcluded(p));
      }
    } catch (err) {
      console.warn('[DatabaseService] getAllPatients error:', err);
    }
  }

  const local = getLocalData('zestmed_admin_patients', []);
  return local.filter((p) => !isExcluded(p));
};

// 2. DOCTOR APPOINTMENTS

export const getDoctorAppointments = async (phone = null) => {
  const clean = normalizePhone(phone);

  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('doctor_appointments').select('*').order('created_at', { ascending: false });
      if (clean) {
        query = query.or(`phone.eq.${clean},phone.eq.+91 ${clean},phone.eq.+91${clean}`);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d)).map((d) => ({
          id: d.appointment_number || d.id,
          bookingId: d.appointment_number || d.id,
          appointment_number: d.appointment_number || d.id,
          type: 'Doctor Appointment',
          category: 'doctor',
          title: d.doctor_name,
          doctor: d.doctor_name,
          doctorName: d.doctor_name,
          specialty: d.department,
          doctorSpecialty: d.department,
          hospital: 'Zestmed Polyclinic Hub, Guwahati',
          doctorHospital: 'Zestmed Polyclinic Hub, Guwahati',
          date: d.appointment_date,
          time: d.appointment_time,
          slot: `${d.appointment_date}, ${d.appointment_time}`,
          mode: d.consultation_type || 'Clinic Visit',
          fee: d.fees,
          price: d.fees,
          patientName: d.patient_name,
          phone: d.phone,
          patientPhone: d.phone,
          status: d.status || 'Confirmed',
          notes: d.notes,
          symptoms: d.notes,
          createdAt: d.created_at,
        }));
      }
    } catch (err) {
      console.warn('[DatabaseService] getDoctorAppointments error:', err);
    }
  }

  const all = getLocalData('patient_appointments', []).filter(a => !isDemoBooking(a));
  const doctorOnly = all.filter((a) => a.type === 'Doctor Appointment' || a.category === 'doctor' || a.doctor);
  if (clean) {
    return doctorOnly.filter((a) => normalizePhone(a.phone || a.patientPhone) === clean);
  }
  return doctorOnly;
};

export const bookDoctorAppointment = async (appointmentData) => {
  const user = getAuthenticatedUser();
  if (!user) throw new Error('Please sign in again before placing this booking.');
  const resolvedPhone = normalizePhone(user.phone || user.contact || user.cleanPhone || '');
  if (!resolvedPhone) throw new Error('Your signed-in account does not have a valid phone number.');
  if (appointmentData?.userId && user.id && String(appointmentData.userId) !== String(user.id)) {
    throw new Error('The booking account does not match the signed-in patient.');
  }
  const doctorId = appointmentData.doctor_id || appointmentData.doctorId;
  const doctorName = appointmentData.doctorName || appointmentData.doctor_name || appointmentData.doctor || appointmentData.title;
  const fee = Number(appointmentData.fee ?? appointmentData.fees ?? appointmentData.price);
  const appointmentDate = resolveDoctorConsultationDateForSave(appointmentData.date || appointmentData.appointment_date);
  const appointmentTime = appointmentData.time || appointmentData.appointment_time;
  if (!doctorId || !doctorName) throw new Error('Choose an active doctor from the appointment catalog.');
  if (!appointmentDate || !appointmentTime) throw new Error('Choose an available appointment date and time slot.');
  if (!Number.isFinite(fee) || fee <= 0) throw new Error('The selected doctor does not have a valid consultation fee.');
  const refId = appointmentData.appointment_number || appointmentData.id || appointmentData.bookingId || `ZM-DOC-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newAppointment = {
    ...appointmentData,
    id: refId,
    bookingId: refId,
    appointment_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: appointmentData.patientName || user.name || user.full_name || 'Patient',
    doctor_id: doctorId,
    doctorName,
    department: appointmentData.department || appointmentData.specialty || appointmentData.doctorSpecialty || '',
    date: appointmentDate,
    time: appointmentTime,
    mode: appointmentData.mode || appointmentData.consultation_type || 'Clinic Visit',
    fee,
    status: appointmentData.status || 'Confirmed',
    createdAt: appointmentData.createdAt || new Date().toISOString(),
    userId: user.id,
  };

  // Persist through the server endpoint so the server-only SQLite key is
  // used; the browser publishable key configured for this project is rejected.
  let response;
  try {
    response = await apiFetch('/api/bookings/doctor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${encodeBookingSessionToken({ ...user, name: user.name || newAppointment.patientName }, resolvedPhone)}`,
      },
      body: JSON.stringify(newAppointment),
    });
  } catch {
    throw new Error('The booking service could not be reached. Check your connection and retry.');
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('The booking service returned an invalid response. Please retry.');
  }
  if (!response.ok || !result?.success || !result?.booking) {
    throw new Error(result?.message || 'The doctor appointment could not be saved. Please retry.');
  }

  const saved = result.booking;
  const record = {
    ...newAppointment,
    ...saved,
    id: saved.appointment_number || refId,
    bookingId: saved.appointment_number || refId,
    appointment_number: saved.appointment_number || refId,
    userId: user.id || resolvedPhone,
    profileId: saved.profile_id || null,
    profile_id: saved.profile_id || null,
    patientName: saved.patient_name || newAppointment.patientName,
    phone: saved.phone || resolvedPhone,
    patientPhone: saved.phone || resolvedPhone,
    doctorName: saved.doctor_name || newAppointment.doctorName,
    doctor: saved.doctor_name || newAppointment.doctorName,
    specialty: saved.department || newAppointment.specialty,
    doctorSpecialty: saved.department || newAppointment.doctorSpecialty,
    date: saved.appointment_date || newAppointment.date,
    time: saved.appointment_time || newAppointment.time,
    mode: saved.consultation_type || newAppointment.mode,
    fee: saved.fees ?? newAppointment.fee,
    price: saved.fees ?? newAppointment.fee,
    status: saved.status || newAppointment.status,
    paymentStatus: saved.payment_status || newAppointment.paymentStatus,
    paymentMethod: saved.payment_method || newAppointment.paymentMethod,
    createdAt: saved.created_at || newAppointment.createdAt,
  };

  const localList = getLocalData('patient_appointments', []);
  setLocalData('patient_appointments', [
    record,
    ...localList.filter((item) => String(item.appointment_number || item.bookingId || item.id || '') !== String(refId)),
  ]);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  }
  return record;
};

export const updateDoctorAppointmentStatus = async (id, status) => {
  return updatePatientBookingStatus({ id, itemType: 'doctor' }, status);
};

// 2B. VERIFIED SPECIALIST DOCTORS (DATABASE + CACHED REGISTRY)

export const getDoctors = async (specialtyFilter = null) => {
  const records = await listCatalogRecords('doctors');
  const doctors = records
    .filter(isCatalogRecordAvailable)
    .map((d) => ({
      ...d,
      id: String(d.id || d.doctor_id || ''),
      name: d.name || d.full_name || d.doctor_name || '',
      degree: d.degree || d.qualification || '',
      specialty: d.specialty || d.department || d.specialization || '',
      specialization: d.specialization || d.specialty || d.department || '',
      department: d.department || d.specialty || d.specialization || '',
      designation: d.designation || d.specialty || d.specialization || '',
      experience: d.experience || (d.experience_years ? `${d.experience_years} Years` : ''),
      hospital: d.hospital || d.clinic || '',
      fee: Number(d.fee ?? d.consultation_fee ?? d.fees ?? 0),
      nextSlot: d.next_slot || d.nextSlot || '',
      availableDays: getDoctorAvailableDays(d),
      availableSlots: getDoctorAvailableSlots(d),
      modes: d.modes || d.consultation_modes || [],
      avatar: d.avatar || d.image_url || d.image || '',
      bio: d.bio || '',
    }));

  // 3. Filter by specialty if specified
  if (specialtyFilter && specialtyFilter !== 'All' && specialtyFilter !== 'All Specialties') {
    return doctors.filter((doc) => matchesSpecialty(doc, specialtyFilter));
  }

  return doctors;
};

export const getDoctorById = async (id) => {
  const allDocs = await getDoctors();
  return allDocs.find((d) => String(d.id) === String(id)) || null;
};

// 3. PHYSIOTHERAPY BOOKINGS

export const getPhysioBookings = async (phone = null) => {
  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('physiotherapy_bookings').select('*').order('created_at', { ascending: false });
      if (phone) {
        query = query.eq('phone', phone);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d));
      }
    } catch (err) {
      console.warn('[DatabaseService] getPhysioBookings error:', err);
    }
  }

  const all = getLocalData('patient_appointments', []).filter(a => !isDemoBooking(a));
  const physioOnly = all.filter((a) => a.isPhysio);
  if (phone) {
    return physioOnly.filter((a) => a.phone === phone);
  }
  return physioOnly;
};

export const bookPhysiotherapy = async (physioData) => {
  const patient = await getBookingPatient(physioData);
  const resolvedPhone = normalizePhone(physioData.phone || physioData.patientPhone || physioData.mobileNumber || patient.accountPhone);
  const refId = physioData.booking_number || physioData.id || physioData.bookingId || `ZM-PHY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newBooking = {
    ...physioData,
    id: refId,
    bookingId: refId,
    booking_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: physioData.patientName || physioData.patient_name || patient.user.name || 'Patient',
    isPhysio: true,
    condition: physioData.condition || physioData.serviceName || physioData.specialty || 'Physiotherapy Session',
    service_type: physioData.service_type || physioData.mode || 'Home Visit',
    date: physioData.date || physioData.booking_date,
    time: physioData.time || physioData.preferred_slot || 'Morning Slot',
    fees: parseFloat(physioData.fees || physioData.price || physioData.fee || 799),
    created_at: physioData.createdAt || new Date().toISOString(),
    status: physioData.status || 'Confirmed',
    userId: patient.userId,
    profile_id: patient.profile.id,
  };

  return savePatientBooking({
    table: 'physiotherapy_bookings',
    idColumn: 'booking_number',
    cacheKey: 'patient_appointments',
    id: refId,
    booking: newBooking,
    patient,
    payload: {
      booking_number: refId,
      patient_name: newBooking.patientName,
      phone: resolvedPhone,
      condition: newBooking.condition,
      service_id: newBooking.service_id || null,
      service_type: newBooking.service_type,
      booking_date: formatSqliteDate(newBooking.date || newBooking.booking_date),
      preferred_slot: newBooking.time || 'Morning Slot',
      fees: newBooking.fees,
      address: newBooking.address || null,
      status: newBooking.status,
      payment_status: newBooking.paymentStatus || 'Pending',
      payment_id: newBooking.paymentId || null,
      payment_method: newBooking.paymentMethod || null,
      notes: newBooking.notes || newBooking.symptoms || null,
      created_at: newBooking.created_at,
      updated_at: new Date().toISOString(),
    },
  });
};

export const updatePhysioStatus = async (id, status) => {
  return updatePatientBookingStatus({ id, itemType: 'physiotherapy' }, status);
};

// 4. SURGERY PACKAGES

export const getSurgeryBookings = async (phone = null) => {
  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('surgery_bookings').select('*').order('created_at', { ascending: false });
      if (phone) {
        query = query.eq('phone', phone);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d));
      }
    } catch (err) {
      console.warn('[DatabaseService] getSurgeryBookings error:', err);
    }
  }

  const all = getLocalData('patient_appointments', []).filter(a => !isDemoBooking(a));
  const surgeryOnly = all.filter((a) => a.isSurgery);
  if (phone) {
    return surgeryOnly.filter((a) => a.phone === phone);
  }
  return surgeryOnly;
};

export const bookSurgery = async (surgeryData) => {
  const patient = await getBookingPatient(surgeryData);
  const resolvedPhone = normalizePhone(surgeryData.phone || surgeryData.patientPhone || patient.accountPhone);
  const refId = surgeryData.booking_number || surgeryData.id || surgeryData.bookingId || `ZM-SUR-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newBooking = {
    ...surgeryData,
    id: refId,
    bookingId: refId,
    booking_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: surgeryData.patientName || surgeryData.patient_name || patient.user.name || 'Patient',
    isSurgery: true,
    surgery_name: surgeryData.surgery_name || surgeryData.doctorName || surgeryData.title || 'Surgery Consultation Package',
    hospital_preference: surgeryData.hospital_preference || surgeryData.hospital || 'ZestMed SuperSpecialty Center',
    date: surgeryData.date || surgeryData.preferred_date,
    price: parseFloat(surgeryData.fees || surgeryData.price || surgeryData.packagePrice || 0),
    created_at: surgeryData.createdAt || new Date().toISOString(),
    status: surgeryData.status || 'Confirmed',
    userId: patient.userId,
    profile_id: patient.profile.id,
  };

  return savePatientBooking({
    table: 'surgery_bookings',
    idColumn: 'booking_number',
    cacheKey: 'patient_appointments',
    id: refId,
    booking: newBooking,
    patient,
    payload: {
      booking_number: refId,
      patient_name: newBooking.patientName,
      phone: resolvedPhone,
      surgery_name: newBooking.surgery_name,
      package_id: newBooking.package_id || null,
      hospital_preference: newBooking.hospital_preference,
      preferred_date: formatSqliteDate(newBooking.date || newBooking.preferred_date),
      price: newBooking.price,
      status: newBooking.status,
      payment_status: newBooking.paymentStatus || 'Pending',
      payment_id: newBooking.paymentId || null,
      payment_method: newBooking.paymentMethod || null,
      notes: newBooking.notes || newBooking.symptoms || null,
      created_at: newBooking.created_at,
      updated_at: new Date().toISOString(),
    },
  });
};

export const updateSurgeryStatus = async (id, status) => {
  return updatePatientBookingStatus({ id, itemType: 'surgery' }, status);
};

// 5. WELLNESS PACKAGES

export const getWellnessPackages = async (categoryFilter = null) => {
  const records = await listCatalogRecords('wellness').catch((err) => {
    console.warn('[DatabaseService] getWellnessPackages API error:', err);
    return [];
  });
  let activePackages = records.filter(isCatalogRecordAvailable).map((pkg) => {
    const included = Array.isArray(pkg.included_services) ? pkg.included_services : Array.isArray(pkg.tests) ? pkg.tests : [];
    const price = Number(pkg.price ?? pkg.discounted_price ?? 0);
    const mrp = Number(pkg.mrp ?? price);
    const discountPercent = Number(pkg.discount_percentage ?? (mrp > price && mrp ? Math.round((mrp - price) / mrp * 100) : 0));
    return {
      ...pkg,
      id: String(pkg.id || pkg.package_code || ''),
      name: pkg.name || pkg.package_name || pkg.title || '',
      subtitle: pkg.description || pkg.subtitle || '',
      category: pkg.category || '',
      categoryName: pkg.category_name || pkg.category || '',
      tests: included,
      testsCount: Number(pkg.total_tests_count || included.length),
      mrp,
      price,
      discount: discountPercent ? `${discountPercent}% OFF` : '',
      discountPercent,
      image: pkg.image_url || pkg.image || '',
      badge: pkg.badge || '',
      includes: included.join(', '),
      reportsIn: pkg.turnaround_time || '',
      fasting: pkg.fasting || '',
    };
  });
  if (categoryFilter && categoryFilter !== 'all' && categoryFilter !== 'All') {
    const filterLower = categoryFilter.toLowerCase();
    activePackages = activePackages.filter((pkg) => String(pkg.category || '').toLowerCase() === filterLower || String(pkg.categoryName || '').toLowerCase().includes(filterLower));
  }
  return activePackages;

};

export const getWellnessBookings = async (phone = null) => {
  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('wellness_bookings').select('*').order('created_at', { ascending: false });
      if (phone) {
        query = query.eq('phone', phone);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d));
      }
    } catch (err) {
      console.warn('[DatabaseService] getWellnessBookings error:', err);
    }
  }

  const all = getLocalData('patient_appointments', []).filter(a => !isDemoBooking(a));
  const wellnessOnly = all.filter((a) => a.isWellness);
  if (phone) {
    return wellnessOnly.filter((a) => a.phone === phone);
  }
  return wellnessOnly;
};

export const bookWellness = async (wellnessData) => {
  const patient = await getBookingPatient(wellnessData);
  const resolvedPhone = normalizePhone(wellnessData.phone || wellnessData.patientPhone || patient.accountPhone);
  const refId = wellnessData.booking_number || wellnessData.id || wellnessData.bookingId || `ZM-WEL-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newBooking = {
    ...wellnessData,
    id: refId,
    bookingId: refId,
    booking_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: wellnessData.patientName || wellnessData.patient_name || patient.user.name || 'Patient',
    isWellness: true,
    package_name: wellnessData.package_name || wellnessData.testName || wellnessData.title || wellnessData.name || 'Wellness Health Package',
    date: wellnessData.date || wellnessData.booking_date,
    time: wellnessData.time || wellnessData.preferred_slot || 'Morning (09:00 AM)',
    price: parseFloat(wellnessData.price || wellnessData.fees || wellnessData.totalAmount || 0),
    created_at: wellnessData.createdAt || new Date().toISOString(),
    status: 'Pending Approval',
    userId: patient.userId,
    profile_id: patient.profile.id,
  };

  return savePatientBooking({
    table: 'wellness_bookings',
    idColumn: 'booking_number',
    cacheKey: 'patient_appointments',
    id: refId,
    booking: newBooking,
    patient,
    payload: {
      booking_number: refId,
      patient_name: newBooking.patientName,
      phone: resolvedPhone,
      package_name: newBooking.package_name,
      package_id: newBooking.package_id || null,
      booking_date: formatSqliteDate(newBooking.date || newBooking.booking_date),
      preferred_slot: newBooking.time || 'Morning (09:00 AM)',
      price: newBooking.price,
      status: newBooking.status,
      payment_status: newBooking.paymentStatus || 'Pending',
      payment_id: newBooking.paymentId || null,
      payment_method: newBooking.paymentMethod || null,
      notes: newBooking.notes || null,
      created_at: newBooking.created_at,
      updated_at: new Date().toISOString(),
    },
  });
};

export const updateWellnessStatus = async (id, status) => {
  return updatePatientBookingStatus({ id, itemType: 'wellness' }, status);
};

// 6. DIAGNOSTIC / LAB BOOKINGS

export const getLabBookings = async (phone = null) => {
  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('test_bookings').select('*').order('created_at', { ascending: false });
      if (phone) {
        query = query.eq('phone', phone);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d));
      }
    } catch (err) {
      console.warn('[DatabaseService] getLabBookings error:', err);
    }
  }

  const all = getLocalData('zestmed_patient_lab_bookings', []).filter(b => !isDemoBooking(b));
  if (phone) {
    return all.filter((b) => b.phone === phone);
  }
  return all;
};

export const bookLabTest = async (bookingData) => {
  const patient = await getBookingPatient(bookingData);
  const resolvedPhone = normalizePhone(bookingData.phone || bookingData.patientPhone || bookingData.contactNumber || patient.accountPhone);
  const isPkg = isWellnessPackage(bookingData);
  const refId = bookingData.booking_number || bookingData.id || bookingData.bookingId || `ZM-${isPkg ? 'WEL' : 'LAB'}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // If it's classified as a wellness package, delegate cleanly to bookWellness
  if (isPkg) {
    return bookWellness({
      ...bookingData,
      id: refId,
      bookingId: refId,
      booking_number: refId,
      phone: resolvedPhone,
      userId: patient.userId,
      package_name: bookingData.testName || bookingData.name || bookingData.title || 'Wellness Health Package',
      price: bookingData.price || bookingData.totalAmount || 0,
      date: bookingData.date || bookingData.collection_date || bookingData.collectionDate,
      time: bookingData.time || bookingData.collection_slot || bookingData.timeSlot,
    });
  }

  const newBooking = {
    ...bookingData,
    id: refId,
    bookingId: refId,
    booking_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: bookingData.patientName || bookingData.patient_name || patient.user.name || 'Patient',
    test_name: bookingData.testName || bookingData.test_name || bookingData.name || 'Diagnostic Lab Test',
    sample_type: bookingData.sampleType || bookingData.sample_type || 'Blood',
    collection_address: bookingData.address || bookingData.collectionAddress || bookingData.collection_address || 'Guwahati, Assam',
    date: bookingData.date || bookingData.collection_date || bookingData.collectionDate,
    time: bookingData.time || bookingData.timeSlot || bookingData.collection_slot || '08:00 AM - 10:00 AM',
    price: parseFloat(bookingData.price || bookingData.totalAmount || 0),
    type: 'Diagnostic Lab Test',
    itemType: 'lab',
    serviceType: 'Diagnostic Lab Test',
    displayType: 'Diagnostic Lab Test',
    created_at: bookingData.createdAt || new Date().toISOString(),
    status: 'Pending Approval',
    phlebotomist: bookingData.phlebotomist?.name || (typeof bookingData.phlebotomist === 'string' ? bookingData.phlebotomist : ''),
    userId: patient.userId,
    profile_id: patient.profile.id,
  };

  return savePatientBooking({
    table: 'test_bookings',
    idColumn: 'booking_number',
    cacheKey: 'zestmed_patient_lab_bookings',
    id: refId,
    booking: newBooking,
    patient,
    payload: {
      booking_number: refId,
      patient_name: newBooking.patientName,
      phone: resolvedPhone,
      test_name: newBooking.test_name,
      sample_type: newBooking.sample_type,
      collection_address: newBooking.collection_address,
      collection_date: formatSqliteDate(newBooking.date || newBooking.collection_date),
      collection_slot: newBooking.time || '08:00 AM - 10:00 AM',
      price: newBooking.price,
      status: newBooking.status,
      phlebotomist: newBooking.phlebotomist || null,
      payment_status: newBooking.paymentStatus || 'Pending',
      payment_id: newBooking.paymentId || null,
      payment_method: newBooking.paymentMethod || null,
      created_at: newBooking.created_at,
      updated_at: new Date().toISOString(),
    },
  });
};

export const updateLabBookingStatus = async (id, status, extraFields = {}) => {
  if (!id || !status) throw new Error('A lab booking reference and status are required.');
  if (!isDatabaseConfigured()) throw new Error('Lab booking updates require a configured SQLite database.');

  const updatePayload = { status, updated_at: new Date().toISOString() };
  if (Object.prototype.hasOwnProperty.call(extraFields, 'reportUrl')) updatePayload.report_url = extraFields.reportUrl || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'isPublished')) updatePayload.is_published = Boolean(extraFields.isPublished);
  if (Object.prototype.hasOwnProperty.call(extraFields, 'reportData') || Object.prototype.hasOwnProperty.call(extraFields, 'findings')) {
    updatePayload.report_data = extraFields.reportData || extraFields.findings || [];
  }
  if (Object.prototype.hasOwnProperty.call(extraFields, 'reportFileName')) updatePayload.report_file_name = extraFields.reportFileName || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'pathologist')) updatePayload.pathologist = extraFields.pathologist || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'pathologistNote')) updatePayload.pathologist_note = extraFields.pathologistNote || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'publishedAt')) updatePayload.published_at = extraFields.publishedAt || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'barcode')) updatePayload.collection_barcode = extraFields.barcode || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'transitBoxId')) updatePayload.transit_box_id = extraFields.transitBoxId || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'collectionTime')) updatePayload.collection_time = extraFields.collectionTime || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'labName')) updatePayload.lab_name = extraFields.labName || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'labLocation')) updatePayload.lab_location = extraFields.labLocation || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'labPhone')) updatePayload.lab_phone = extraFields.labPhone || null;
  if (Object.prototype.hasOwnProperty.call(extraFields, 'labEmail')) updatePayload.lab_email = extraFields.labEmail || null;

  const preferredTable = String(id).toUpperCase().includes('WEL') ? 'wellness_bookings' : 'test_bookings';
  const candidateTables = [preferredTable, preferredTable === 'wellness_bookings' ? 'test_bookings' : 'wellness_bookings'];
  let table = '';
  for (const candidate of candidateTables) {
    const { data: existing, error: lookupError } = await databaseClient
      .from(candidate)
      .select('booking_number')
      .eq('booking_number', id)
      .maybeSingle();
    if (lookupError) throw new Error(`Lab booking could not be located: ${lookupError.message}`);
    if (existing) {
      table = candidate;
      break;
    }
  }
  if (!table) throw new Error('Lab booking was not found.');
  const { data, error } = await databaseClient
    .from(table)
    .update(updatePayload)
    .eq('booking_number', id)
    .select('*')
    .maybeSingle();
  if (error) throw new Error(`Lab booking could not be updated: ${error.message}`);
  if (!data) throw new Error('Lab booking was not found or could not be updated.');

  const registries = ['zestmed_patient_lab_bookings', 'zestmed_wellness_bookings', 'zestmed_lab_jobs', 'patient_appointments'];
  registries.forEach((reg) => {
    const list = getLocalData(reg, []);
    let modified = false;
    const updated = list.map((b) => {
      const bId = b.id || b.bookingId || b.booking_number;
      if (String(bId) === String(id)) {
        modified = true;
        return { ...b, status, bookingStatus: status, ...extraFields, updated_at: updatePayload.updated_at };
      }
      return b;
    });
    if (modified) setLocalData(reg, updated);
  });

  try {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  } catch (_) {}

  return true;
};

export const reviewLabBooking = async (type, id, decision) => {
  const normalizedType = String(type || '').toLowerCase() === 'wellness' ? 'wellness' : 'lab';
  const normalizedDecision = String(decision || '').toLowerCase();
  if (!id || !['approve', 'reject'].includes(normalizedDecision)) {
    throw new Error('Choose a booking and approve or reject it.');
  }
  const response = await apiFetch(`/api/bookings/${normalizedType}/${encodeURIComponent(id)}/review`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision: normalizedDecision }),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error('The booking review service returned an invalid response.');
  }
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || result?.message || `Booking review failed (${response.status}).`);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated', { detail: { bookingId: id, status: result.booking?.status } }));
    if (result.notification) {
      window.dispatchEvent(new CustomEvent('zestmed_new_notification', { detail: { notification: result.notification } }));
    }
    try {
      localStorage.setItem('zestmed_booking_review_update', JSON.stringify({ bookingId: id, status: result.booking?.status, at: Date.now() }));
    } catch (_) {}
  }
  return result.booking;
};

export const publishDiagnosticReport = async (bookingId, reportPayload = {}) => {
  const status = 'Report Published';
  await updateLabBookingStatus(bookingId, status, {
    isPublished: true,
    reportData: reportPayload.findings || reportPayload.reportData || [],
    findings: reportPayload.findings || reportPayload.reportData || [],
    reportUrl: reportPayload.reportUrl || '',
    reportFileName: reportPayload.reportFileName || '',
    pathologist: reportPayload.reportingDoctor || 'Dr. Pranabesh Sarma, MD Pathology (AMC-29182-AS)',
    pathologistNote: reportPayload.pathologistNote || '',
    publishedAt: reportPayload.publishedAt || new Date().toISOString(),
    labName: reportPayload.labName || 'ZESTMED Diagnostics & Reference Lab',
    labLocation: reportPayload.labLocation || 'Guwahati Central Hub (Dispur), GS Road, Guwahati',
    labPhone: reportPayload.labPhone || '+91 92791 25091',
    labEmail: reportPayload.labEmail || 'support@zestmed.in'
  });

  try {
    localStorage.setItem('zestmed_report_sync', String(Date.now()));
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
    window.dispatchEvent(new CustomEvent('zestmed_report_updated'));
  } catch (_) {}

  return { id: bookingId, bookingId, status, isPublished: true };
};

// 7. MEDICINE ORDERS

export const getMedicineOrders = async (phone = null) => {
  if (isDatabaseConfigured()) {
    try {
      let query = databaseClient.from('orders').select('*').order('created_at', { ascending: false });
      if (phone) {
        query = query.eq('phone', phone);
      }
      const { data, error } = await query;
      if (!error && data && data.length > 0) {
        return data.filter(d => !isDemoBooking(d));
      }
    } catch (err) {
      console.warn('[DatabaseService] getMedicineOrders error:', err);
    }
  }

  const all = getLocalData('zestmed_patient_orders', []).filter(o => !isDemoBooking(o));
  if (phone) {
    return all.filter((o) => o.phone === phone);
  }
  return all;
};

export const placeMedicineOrder = async (orderData) => {
  const user = getAuthenticatedUser();
  if (!user) throw new Error('Please sign in again before placing this order.');
  const resolvedPhone = normalizePhone(user.phone || user.contact || user.cleanPhone || '');
  if (!resolvedPhone) throw new Error('Your signed-in account does not have a valid phone number.');
  const refId = orderData.order_number || orderData.id || orderData.bookingId || `ZM-ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  const newOrder = {
    ...orderData,
    id: refId,
    bookingId: refId,
    order_number: refId,
    phone: resolvedPhone,
    patientPhone: resolvedPhone,
    patientName: orderData.patientName || orderData.patient_name || user?.name || user?.full_name || 'Patient',
    delivery_address: orderData.deliveryAddress || orderData.delivery_address || 'Guwahati, Assam',
    subtotal: parseFloat(orderData.subtotal || orderData.total || orderData.totalAmount || orderData.total_amount || 0),
    discount: parseFloat(orderData.discount || 0),
    delivery_fee: parseFloat(orderData.deliveryFee || 0),
    total_amount: parseFloat(orderData.total || orderData.totalAmount || orderData.total_amount || 0),
    payment_status: orderData.paymentStatus || orderData.paymentMethod || 'Paid (COD)',
    payment_method: orderData.paymentMethod || 'Cash on Delivery',
    order_status: orderData.status || orderData.order_status || 'Processing',
    items: orderData.items || [],
    created_at: orderData.createdAt || new Date().toISOString(),
    userId: user.id || resolvedPhone,
  };

  let response;
  try {
    response = await apiFetch('/api/orders/medicine', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${encodeBookingSessionToken({ ...user, name: user.name || newOrder.patientName }, resolvedPhone)}`,
      },
      body: JSON.stringify(newOrder),
    });
  } catch {
    throw new Error('The order service could not be reached. Check your connection and retry.');
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      response.status === 404
        ? 'The order API endpoint is not available (404). Deploy the backend server or configure VITE_API_BASE_URL.'
        : 'The order service returned an invalid response. Please retry.'
    );
  }
  if (!response.ok || !result?.success || !result?.order) {
    throw new Error(result?.message || 'The medicine order could not be saved. Please retry.');
  }

  const saved = result.order;
  const record = {
    ...newOrder,
    ...saved,
    id: saved.order_number || refId,
    bookingId: saved.order_number || refId,
    order_number: saved.order_number || refId,
    userId: user.id || resolvedPhone,
    profileId: saved.profile_id || null,
    profile_id: saved.profile_id || null,
    patientName: saved.patient_name || newOrder.patientName,
    phone: saved.phone || resolvedPhone,
    patientPhone: saved.phone || resolvedPhone,
    deliveryAddress: saved.delivery_address || newOrder.delivery_address,
    subtotal: saved.subtotal ?? newOrder.subtotal,
    discount: saved.discount ?? newOrder.discount,
    delivery_fee: saved.delivery_fee ?? newOrder.delivery_fee,
    deliveryFee: saved.delivery_fee ?? newOrder.delivery_fee,
    total_amount: saved.total_amount ?? newOrder.total_amount,
    totalAmount: saved.total_amount ?? newOrder.total_amount,
    payment_status: saved.payment_status || newOrder.payment_status,
    paymentStatus: saved.payment_status || newOrder.payment_status,
    payment_method: saved.payment_method || newOrder.payment_method,
    paymentMethod: saved.payment_method || newOrder.payment_method,
    order_status: saved.order_status || newOrder.order_status,
    status: saved.order_status || newOrder.order_status,
    paymentId: newOrder.paymentId || null,
    orderId: newOrder.orderId || null,
    items: Array.isArray(saved.items) ? saved.items : newOrder.items,
    created_at: saved.created_at || newOrder.created_at,
    createdAt: saved.created_at || newOrder.created_at,
  };
  const localList = getLocalData('zestmed_patient_orders', []);
  setLocalData('zestmed_patient_orders', [
    record,
    ...localList.filter((item) => String(item.order_number || item.bookingId || item.id || '') !== String(refId)),
  ]);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  }
  return record;
};

export const updateOrderStatus = async (id, status) => {
  return updatePatientBookingStatus({ id, itemType: 'medicine' }, status);
};

export const updatePatientBookingStatus = async (booking, status) => {
  if (!booking || !status) throw new Error('A booking and status are required.');
  if (!isDatabaseConfigured()) throw new Error('SQLite is not configured.');

  const itemType = String(booking.itemType || '').toLowerCase();
  const tableConfig = {
    doctor: { table: 'doctor_appointments', ref: booking.appointment_number || booking.bookingId || booking.id, column: 'appointment_number', cache: 'patient_appointments' },
    lab: { table: 'test_bookings', ref: booking.booking_number || booking.bookingId || booking.id, column: 'booking_number', cache: 'zestmed_patient_lab_bookings' },
    physiotherapy: { table: 'physiotherapy_bookings', ref: booking.booking_number || booking.bookingId || booking.id, column: 'booking_number', cache: 'zestmed_patient_lab_bookings' },
    physio: { table: 'physiotherapy_bookings', ref: booking.booking_number || booking.bookingId || booking.id, column: 'booking_number', cache: 'zestmed_patient_lab_bookings' },
    surgery: { table: 'surgery_bookings', ref: booking.booking_number || booking.bookingId || booking.id, column: 'booking_number', cache: 'patient_appointments' },
    wellness: { table: 'wellness_bookings', ref: booking.booking_number || booking.bookingId || booking.id, column: 'booking_number', cache: 'zestmed_wellness_bookings' },
    medicine: { table: 'orders', ref: booking.order_number || booking.bookingId || booking.id, column: 'order_number', cache: 'zestmed_patient_orders' }
  };
  const config = tableConfig[itemType];
  if (!config?.ref) throw new Error('This booking type cannot be updated.');

  const { data, error } = await databaseClient
    .from(config.table)
    .update({ [config.table === 'orders' ? 'order_status' : 'status']: status, updated_at: new Date().toISOString() })
    .eq(config.column, config.ref)
    .select('id');
  if (error) throw new Error(`Booking status could not be updated: ${error.message}`);
  if (!Array.isArray(data) || data.length === 0) throw new Error('The booking was not found or you do not have permission to update it.');

  const localRecords = getLocalData(config.cache, []);
  setLocalData(config.cache, localRecords.map((record) => {
    const recordId = record.booking_number || record.appointment_number || record.order_number || record.bookingId || record.id;
    return String(recordId) === String(config.ref) ? { ...record, status, bookingStatus: status, updated_at: new Date().toISOString() } : record;
  }));
  return data[0];
};

export const cancelPatientBooking = async (booking) => {
  if (!booking) throw new Error('Choose a booking to cancel.');
  if (!isDatabaseConfigured()) throw new Error('SQLite is not configured.');

  const itemType = getExplicitBookingCategory(booking) || String(booking.itemType || '').toLowerCase();
  const targets = {
    doctor: { path: 'doctor', cache: 'patient_appointments' },
    lab: { path: 'lab', cache: 'zestmed_patient_lab_bookings' },
    physiotherapy: { path: 'physiotherapy', cache: 'zestmed_patient_lab_bookings' },
    surgery: { path: 'surgery', cache: 'patient_appointments' },
    wellness: { path: 'wellness', cache: 'zestmed_wellness_bookings' },
    medicine: { path: 'medicine', cache: 'zestmed_patient_orders' },
  };
  const target = targets[itemType];
  if (!target) throw new Error('This booking type cannot be cancelled.');

  const bookingId = String(
    booking.order_number || booking.appointment_number || booking.booking_number || booking.bookingId || booking.id || ''
  ).trim();
  if (!bookingId) throw new Error('The booking ID is missing. Refresh your bookings and try again.');

  let response;
  try {
    response = await apiFetch(`/api/bookings/${target.path}/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId, bookingType: itemType }),
    });
  } catch {
    throw new Error('The cancellation service could not be reached. Check your connection and retry.');
  }

  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.success || !result?.booking) {
    const message = result?.message || result?.error?.message || (typeof result?.error === 'string' ? result.error : '');
    throw new Error(message || `The booking could not be cancelled (HTTP ${response.status}).`);
  }

  const localRecords = getLocalData(target.cache, []);
  setLocalData(target.cache, localRecords.map((record) => {
    const recordId = String(record.order_number || record.appointment_number || record.booking_number || record.bookingId || record.id || '');
    const recordCategory = getExplicitBookingCategory(record);
    const sameCategory = recordCategory === itemType || (!recordCategory && target.cache !== 'patient_appointments');
    return sameCategory && recordId === bookingId
      ? { ...record, status: 'Cancelled', bookingStatus: 'Cancelled', order_status: itemType === 'medicine' ? 'Cancelled' : record.order_status, updated_at: result.booking.updated_at || new Date().toISOString() }
      : record;
  }));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  }
  return result.booking;
};

// 8. LAB EXECUTIVES

export const getLabExecutives = async () => {
  let deletedSet = new Set();
  try {
    const rawDel = getLocalData('zestmed_deleted_executives', []);
    if (Array.isArray(rawDel)) {
      deletedSet = new Set(rawDel.map((x) => String(x).toLowerCase().trim()));
    }
  } catch (_) {}

  const isExcluded = (e) => {
    const id = String(e.id || '').toLowerCase().trim();
    const empId = String(e.employee_id || '').toLowerCase().trim();
    return deletedSet.has(id) || deletedSet.has(empId);
  };

  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient
        .from('lab_executives')
        .select('*')
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const filtered = data.filter((e) => !isExcluded(e));
        setLocalData('zestmed_executives', filtered);
        return filtered;
      }
    } catch (err) {
      console.warn('[DatabaseService] getLabExecutives error:', err);
    }
  }

  const local = getLocalData('zestmed_executives', []);
  return local.filter((e) => !isExcluded(e));
};

export const deleteLabExecutive = async (execId) => {
  if (!execId) return false;

  const idStr = String(execId).trim();

  try {
    const localList = getLocalData('zestmed_executives', []);
    setLocalData(
      'zestmed_executives',
      localList.filter((e) => e.id !== idStr && e.employee_id !== idStr)
    );

    const adminList = getLocalData('zestmed_admin_executives', []);
    setLocalData(
      'zestmed_admin_executives',
      adminList.filter((e) => e.id !== idStr && e.employee_id !== idStr)
    );

    const deletedList = getLocalData('zestmed_deleted_executives', []);
    const newDeleted = Array.from(new Set([...deletedList, idStr]));
    setLocalData('zestmed_deleted_executives', newDeleted);
  } catch (err) {
    console.warn('[DatabaseService] deleteLabExecutive local cache error:', err);
  }

  if (isDatabaseConfigured()) {
    try {
      await databaseClient
        .from('lab_executives')
        .delete()
        .or(`id.eq.${idStr},employee_id.eq.${idStr}`);
    } catch (err) {
      console.warn('[DatabaseService] deleteLabExecutive SQLite error:', err);
    }
  }

  try {
    window.dispatchEvent(new CustomEvent('zestmed_executives_updated'));
  } catch (_) {}

  return true;
};

export const addLabExecutive = async (execData) => {
  const execId = execData.employee_id || execData.id || `ZM-EXEC-${Math.floor(1000 + Math.random() * 9000)}`;
  const nowIso = new Date().toISOString();
  const payload = {
    id: execData.id || execId,
    employee_id: execId,
    name: execData.name || execData.full_name || 'Phlebotomist',
    full_name: execData.full_name || execData.name || 'Phlebotomist',
    phone: execData.phone || '',
    hub_city: execData.hub_city || 'Guwahati',
    zone: execData.zone || execData.operating_zone || 'Dispur & GS Road Hub',
    operating_zone: execData.operating_zone || execData.zone || 'Dispur & GS Road Hub',
    status: execData.status || 'Available',
    temp: execData.temp || execData.cold_box_telemetry || '3.8°C',
    cold_box_telemetry: execData.cold_box_telemetry || execData.temp || '3.8°C',
    tasksToday: Number(execData.tasksToday ?? execData.tasks_today ?? 0),
    tasks_today: Number(execData.tasksToday ?? execData.tasks_today ?? 0),
    rating: execData.rating || '5.0 ★',
    vehicle_number: execData.vehicle_number || 'AS-01',
    certification: execData.certification || 'NABL Certified Phlebotomist',
    created_at: nowIso,
    updated_at: nowIso,
  };

  let savedExec = payload;
  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient
        .from('lab_executives')
        .insert([payload])
        .select()
        .single();

      if (error) {
        throw new Error(error.message || 'Could not save executive to SQLite.');
      }
      if (data) savedExec = { ...payload, ...data };
    } catch (err) {
      console.warn('[DatabaseService] addLabExecutive error:', err);
      throw err;
    }
  }

  const localList = getLocalData('zestmed_executives', []);
  setLocalData('zestmed_executives', [savedExec, ...localList.filter((e) => e.id !== savedExec.id && e.employee_id !== savedExec.employee_id)]);
  try {
    window.dispatchEvent(new CustomEvent('zestmed_executives_updated'));
  } catch (_) {}

  return savedExec;
};

export const updateLabExecutive = async (execId, updates = {}) => {
  if (!execId) throw new Error('Executive ID is required.');
  const idStr = String(execId).trim();
  const nowIso = new Date().toISOString();
  const dbUpdates = {
    ...(updates.name !== undefined ? { name: updates.name, full_name: updates.name } : {}),
    ...(updates.full_name !== undefined ? { name: updates.full_name, full_name: updates.full_name } : {}),
    ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
    ...(updates.zone !== undefined ? { zone: updates.zone, operating_zone: updates.zone } : {}),
    ...(updates.operating_zone !== undefined ? { zone: updates.operating_zone, operating_zone: updates.operating_zone } : {}),
    ...(updates.status !== undefined ? { status: updates.status } : {}),
    ...(updates.temp !== undefined ? { temp: updates.temp, cold_box_telemetry: updates.temp } : {}),
    ...(updates.cold_box_telemetry !== undefined ? { temp: updates.cold_box_telemetry, cold_box_telemetry: updates.cold_box_telemetry } : {}),
    ...(updates.tasksToday !== undefined ? { tasksToday: Number(updates.tasksToday) || 0, tasks_today: Number(updates.tasksToday) || 0 } : {}),
    ...(updates.rating !== undefined ? { rating: updates.rating } : {}),
    ...(updates.lastPingAt !== undefined ? { last_ping_at: updates.lastPingAt } : {}),
    updated_at: nowIso,
  };

  if (isDatabaseConfigured()) {
    const { data, error } = await databaseClient
      .from('lab_executives')
      .update(dbUpdates)
      .or(`id.eq.${idStr},employee_id.eq.${idStr}`)
      .select();

    if (error) {
      throw new Error(error.message || 'Could not update executive record.');
    }
    if (!data || data.length === 0) {
      const insertRow = { id: idStr, employee_id: updates.employee_id || idStr, ...dbUpdates, created_at: nowIso };
      await databaseClient.from('lab_executives').insert([insertRow]);
    }
  }

  ['zestmed_executives', 'zestmed_admin_executives'].forEach((key) => {
    const list = getLocalData(key, []);
    setLocalData(
      key,
      list.map((e) => (String(e.id) === idStr || String(e.employee_id) === idStr ? { ...e, ...updates, ...dbUpdates } : e))
    );
  });

  try {
    window.dispatchEvent(new CustomEvent('zestmed_executives_updated'));
  } catch (_) {}

  return { id: idStr, ...updates, ...dbUpdates };
};

export const DEFAULT_PLATFORM_SETTINGS = Object.freeze({
  companyName: 'ZESTMED Health Private Limited',
  gstin: '18AAACZ9901M1ZT',
  drugLicense: 'AS-KAM-DL-88421 / 88422',
  centralLabHub: 'GS Road, Dispur, Guwahati - 781005',
  supportPhone: '+91 92791 25091',
  supportEmail: 'support@zestmed.in',
});

export const getPlatformSettings = async () => {
  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient
        .from('system_settings')
        .select('*')
        .eq('id', 'platform_config')
        .maybeSingle();

      if (!error && data) {
        const merged = { ...DEFAULT_PLATFORM_SETTINGS, ...data };
        try { localStorage.setItem('zestmed_platform_settings', JSON.stringify(merged)); } catch (_) {}
        return merged;
      }
    } catch (err) {
      console.warn('[DatabaseService] getPlatformSettings error:', err);
    }
  }
  const saved = getLocalData('zestmed_platform_settings', null);
  return saved ? { ...DEFAULT_PLATFORM_SETTINGS, ...saved } : { ...DEFAULT_PLATFORM_SETTINGS };
};

export const savePlatformSettings = async (settings) => {
  const payload = {
    id: 'platform_config',
    ...DEFAULT_PLATFORM_SETTINGS,
    ...settings,
    updated_at: new Date().toISOString(),
  };

  if (isDatabaseConfigured()) {
    const { data: existing } = await databaseClient
      .from('system_settings')
      .select('id')
      .eq('id', 'platform_config')
      .maybeSingle();

    const { error } = existing
      ? await databaseClient.from('system_settings').update(payload).eq('id', 'platform_config')
      : await databaseClient.from('system_settings').insert([{ ...payload, created_at: new Date().toISOString() }]);

    if (error) {
      throw new Error(error.message || 'Could not save platform settings to database.');
    }
  }

  try {
    localStorage.setItem('zestmed_platform_settings', JSON.stringify(payload));
  } catch (_) {}

  return payload;
};

// 9. INQUIRIES & CONTACT
export {
  createSupportTicket,
  fetchSupportTickets,
  updateSupportTicketStatus,
  respondToSupportTicket,
  getPatientSupportTickets
} from './supportService.js';

export const submitInquiry = async (inquiryData) => {
  const { createSupportTicket } = await import('./supportService.js');
  return await createSupportTicket(inquiryData);
};

// 10. UNIFIED USER BOOKINGS (Fetch Real Database Records for Logged-In User)

export const getUserBookings = async (user) => {
  if (!user) return [];

  const rawPhone = user.phone || user.contact || '';
  const cleanPhone = normalizePhone(rawPhone);
  const userId = user.id || '';
  const userName = typeof user.name === 'string' && !['', 'Patient', 'Verified Patient'].includes(user.name.trim())
    ? user.name.trim()
    : '';

  let patientProfile = null;
  let hasDatabaseReadError = false;
  let bookingReadErrorDetails = '';

  const isMatchingUser = (item) => {
    if (!item) return false;
    if (isDemoBooking(item)) return false;

    const itemProfileId = item.profile_id || item.profileId;
    if (itemProfileId) {
      return Boolean(patientProfile?.id && String(patientProfile.id) === String(itemProfileId));
    }
    const itemUserId = item.user_id || item.userId;
    if (itemUserId) return Boolean(userId && String(userId) === String(itemUserId));
    const itemPhone = normalizePhone(item.phone || item.patientPhone || item.patient_phone || item.contact || item.contactNumber || item.customer_phone || '');
    if (cleanPhone && itemPhone) return cleanPhone === itemPhone;
    return false;
  };

  const allResults = [];
  const seenIds = new Set();

  const addBookingRecord = (record) => {
    if (!record) return;
    const bId = String(record.order_number || record.appointment_number || record.booking_number || record.bookingId || record.id || '').trim();
    const category = getExplicitBookingCategory(record) || 'unknown';
    const dedupeKey = bId ? `${category}:${bId}` : '';

    if (dedupeKey && seenIds.has(dedupeKey)) return;

    if (dedupeKey) seenIds.add(dedupeKey);
    allResults.push({
      ...record,
      userId: record.userId || userId,
      profileId: record.profileId || record.profile_id || patientProfile?.id || null,
      profile_id: record.profile_id || patientProfile?.id || null,
    });
  };

  // 1. Fetch from SQLite tables if configured
  if (isDatabaseConfigured() && cleanPhone) {
    try {
      try {
        patientProfile = await findPatientProfile(databaseClient, cleanPhone);
      } catch (profileErr) {
        hasDatabaseReadError = true;
        bookingReadErrorDetails = `patient profile: ${profileErr?.message || 'request failed'}`;
        console.warn('[DatabaseService] Patient profile lookup failed while loading bookings:', profileErr);
      }
      const [docsRes, physioRes, surgRes, wellRes, labsRes, ordersRes] = await Promise.allSettled([
        fetchPatientBookings(databaseClient, { table: 'doctor_appointments', profileId: patientProfile?.id, phone: rawPhone }),
        fetchPatientBookings(databaseClient, { table: 'physiotherapy_bookings', profileId: patientProfile?.id, phone: rawPhone }),
        fetchPatientBookings(databaseClient, { table: 'surgery_bookings', profileId: patientProfile?.id, phone: rawPhone }),
        fetchPatientBookings(databaseClient, { table: 'wellness_bookings', profileId: patientProfile?.id, phone: rawPhone }),
        fetchPatientBookings(databaseClient, { table: 'test_bookings', profileId: patientProfile?.id, phone: rawPhone }),
        fetchPatientBookings(databaseClient, { table: 'orders', profileId: patientProfile?.id, phone: rawPhone }),
      ]);

      const bookingReadResults = [
        ['doctor appointments', docsRes],
        ['physiotherapy bookings', physioRes],
        ['surgery bookings', surgRes],
        ['wellness bookings', wellRes],
        ['lab bookings', labsRes],
        ['medicine orders', ordersRes]
      ];
      const bookingReadErrors = bookingReadResults.filter(([, result]) =>
        result.status === 'rejected' || result.value?.error
      );
      if (bookingReadErrors.length) {
        hasDatabaseReadError = true;
        const details = bookingReadErrors.map(([label, result]) => `${label}: ${result.reason?.message || result.value?.error?.message || 'request failed'}`);
        bookingReadErrorDetails = [bookingReadErrorDetails, ...details].filter(Boolean).join('; ');
        console.warn('[DatabaseService] Some booking tables could not be read:', bookingReadErrorDetails);
      }

      // 1A. Doctor Appointments
      if (docsRes.status === 'fulfilled' && Array.isArray(docsRes.value.data)) {
        docsRes.value.data.filter(isMatchingUser).forEach((d) => {
          const bId = d.appointment_number || d.id;
          addBookingRecord({
            id: bId,
            bookingId: bId,
            appointment_number: d.appointment_number || bId,
            serviceType: 'Doctor Appointment',
            itemType: 'doctor',
            displayType: 'Doctor Appointment',
            serviceName: d.doctor_name ? `${d.doctor_name}${d.department ? ` (${d.department})` : ''}` : 'Doctor Consultation',
            title: d.doctor_name || 'Doctor Appointment',
            provider: d.doctor_name,
            department: d.department,
            bookingDateTime: d.created_at || null,
            createdAt: d.created_at || null,
            appointmentDate: d.appointment_date || '',
            appointmentTime: d.appointment_time || '',
            date: d.appointment_date || '',
            time: d.appointment_time || '',
            mode: d.consultation_type || '',
            paymentStatus: d.payment_status || '',
            paymentMethod: d.payment_method || '',
            paymentId: d.payment_id || '',
            orderId: d.razorpay_order_id || '',
            bookingStatus: d.status || '',
            status: d.status || '',
            totalAmount: Number(d.fees ?? 0),
            price: Number(d.fees ?? 0),
            patientName: d.patient_name || userName,
            phone: d.phone || '',
            notes: d.notes,
            source: 'database',
          });
        });
      }

      // 1B. Physiotherapy Bookings
      if (physioRes.status === 'fulfilled' && Array.isArray(physioRes.value.data)) {
        physioRes.value.data.filter(isMatchingUser).forEach((p) => {
          const bId = p.booking_number || p.id;
          addBookingRecord({
            id: bId,
            bookingId: bId,
            booking_number: p.booking_number || bId,
            serviceType: 'Physiotherapy',
            itemType: 'physiotherapy',
            displayType: 'Physiotherapy Session',
            serviceName: p.condition || '',
            title: p.condition || '',
            provider: '',
            bookingDateTime: p.created_at || null,
            createdAt: p.created_at || null,
            appointmentDate: p.booking_date || '',
            appointmentTime: p.preferred_slot || '',
            date: p.booking_date || '',
            time: p.preferred_slot || '',
            mode: p.service_type || '',
            location: p.address || '',
            paymentStatus: p.payment_status || '',
            paymentMethod: p.payment_method || '',
            paymentId: p.payment_id || '',
            orderId: p.razorpay_order_id || '',
            bookingStatus: p.status || '',
            status: p.status || '',
            totalAmount: Number(p.fees ?? 0),
            price: Number(p.fees ?? 0),
            patientName: p.patient_name || userName,
            phone: p.phone || '',
            notes: p.notes,
            source: 'database',
          });
        });
      }

      // 1C. Surgery Packages
      if (surgRes.status === 'fulfilled' && Array.isArray(surgRes.value.data)) {
        surgRes.value.data.filter(isMatchingUser).forEach((s) => {
          const bId = s.booking_number || s.id;
          addBookingRecord({
            id: bId,
            bookingId: bId,
            booking_number: s.booking_number || bId,
            serviceType: 'Surgery Package',
            itemType: 'surgery',
            displayType: 'Surgery Consultation',
            serviceName: s.surgery_name || '',
            title: s.surgery_name || '',
            provider: '',
            bookingDateTime: s.created_at || null,
            createdAt: s.created_at || null,
            appointmentDate: s.preferred_date || '',
            appointmentTime: '',
            date: s.preferred_date || '',
            time: '',
            mode: '',
            location: s.hospital_preference || '',
            hospital: s.hospital_preference || '',
            paymentStatus: s.payment_status || '',
            paymentMethod: s.payment_method || '',
            paymentId: s.payment_id || '',
            orderId: s.razorpay_order_id || '',
            bookingStatus: s.status || '',
            status: s.status || '',
            totalAmount: Number(s.price ?? 0),
            price: Number(s.price ?? 0),
            patientName: s.patient_name || userName,
            phone: s.phone || '',
            notes: s.notes,
            source: 'database',
          });
        });
      }

      // 1D. Wellness Packages
      if (wellRes.status === 'fulfilled' && Array.isArray(wellRes.value.data)) {
        wellRes.value.data.filter(isMatchingUser).forEach((w) => {
          const bId = w.booking_number || w.id;
          addBookingRecord({
            id: bId,
            bookingId: bId,
            booking_number: w.booking_number || bId,
            serviceType: 'Wellness Package',
            itemType: 'wellness',
            displayType: 'Wellness Health Package',
            serviceName: w.package_name || '',
            title: w.package_name || '',
            provider: '',
            bookingDateTime: w.created_at || null,
            createdAt: w.created_at || null,
            appointmentDate: w.booking_date || '',
            appointmentTime: w.preferred_slot || '',
            date: w.booking_date || '',
            time: w.preferred_slot || '',
            mode: '',
            paymentStatus: w.payment_status || '',
            paymentMethod: w.payment_method || '',
            paymentId: w.payment_id || '',
            orderId: w.razorpay_order_id || '',
            bookingStatus: w.status || '',
            status: w.status || '',
            totalAmount: Number(w.price ?? 0),
            price: Number(w.price ?? 0),
            patientName: w.patient_name || userName,
            phone: w.phone || '',
            notes: w.notes,
            reportUrl: w.report_url || '',
            report_url: w.report_url || '',
            reportData: w.report_data || w.findings || null,
            findings: w.report_data || w.findings || null,
            isPublished: Boolean(w.is_published || w.isPublished || (w.status && (w.status.toLowerCase().includes('publish') || w.status.toLowerCase().includes('report ready')))),
            publishedAt: w.updated_at || w.created_at,
            source: 'database',
          });
        });
      }

      // 1E. Diagnostic Lab Tests
      if (labsRes.status === 'fulfilled' && Array.isArray(labsRes.value.data)) {
        labsRes.value.data.filter(isMatchingUser).forEach((l) => {
          const bId = l.booking_number || l.id;
          addBookingRecord({
            id: bId,
            bookingId: bId,
            booking_number: l.booking_number || bId,
            serviceType: 'Diagnostic Lab Test',
            itemType: 'lab',
            displayType: 'Diagnostic Lab Test',
            serviceName: l.test_name || 'Diagnostic Laboratory Test',
            title: l.test_name || 'Diagnostic Lab Test',
            specimen: l.sample_type || '',
            provider: l.phlebotomist || '',
            bookingDateTime: l.created_at || null,
            createdAt: l.created_at || null,
            appointmentDate: l.collection_date || '',
            appointmentTime: l.collection_slot || '',
            date: l.collection_date || '',
            time: l.collection_slot || '',
            mode: l.collection_address ? 'Home Sample Collection' : '',
            location: l.collection_address || '',
            collectionAddress: l.collection_address || '',
            paymentStatus: l.payment_status || '',
            paymentMethod: l.payment_method || '',
            paymentId: l.payment_id || '',
            orderId: l.razorpay_order_id || '',
            bookingStatus: l.status || '',
            status: l.status || '',
            totalAmount: Number(l.price ?? 0),
            price: Number(l.price ?? 0),
            patientName: l.patient_name || userName,
            phone: l.phone || '',
            reportUrl: l.report_url || '',
            report_url: l.report_url || '',
            reportData: l.report_data || l.findings || null,
            findings: l.report_data || l.findings || null,
            isPublished: Boolean(l.is_published || l.isPublished || (l.status && (l.status.toLowerCase().includes('publish') || l.status.toLowerCase().includes('report ready')))),
            publishedAt: l.updated_at || l.created_at,
            source: 'database',
          });
        });
      }

      // 1F. Medicine Orders (Strictly pure medicine orders, no artificial item synthesis)
      if (ordersRes.status === 'fulfilled' && Array.isArray(ordersRes.value.data)) {
        ordersRes.value.data.filter(isMatchingUser).forEach((o) => {
          if (o.is_checkout_container) return;
          const bId = o.order_number || o.id;
          const storedItems = Array.isArray(o.items) ? o.items : [];
          const items = storedItems.filter(isMedicineItem);
          if (storedItems.length > 0 && items.length === 0) return;
          const itemNames = items.length > 0 ? items.map((i) => i.name).filter(Boolean).join(', ') : '';
          const medicineSubtotal = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1), 0);
          const medicineAmount = items.length < storedItems.length
            ? medicineSubtotal + Number(o.delivery_fee || 0)
            : Number(o.total_amount ?? medicineSubtotal);
          addBookingRecord({
            id: bId,
            bookingId: bId,
            order_number: o.order_number || bId,
            serviceType: 'Medicine Order',
            itemType: 'medicine',
            displayType: 'Medicine Order',
            serviceName: itemNames,
            title: itemNames,
            items: items,
            provider: '',
            bookingDateTime: o.created_at || null,
            createdAt: o.created_at || null,
            appointmentDate: o.delivery_date || o.expected_delivery_date || (o.created_at ? new Date(o.created_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }) : ''),
            appointmentTime: '',
            date: o.created_at ? new Date(o.created_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }) : '',
            time: '',
            mode: '',
            location: o.delivery_address || '',
            deliveryAddress: o.delivery_address || '',
            paymentStatus: o.payment_status || '',
            paymentMethod: o.payment_method || '',
            paymentId: o.payment_id || '',
            orderId: o.razorpay_order_id || '',
            bookingStatus: o.order_status || o.status || '',
            status: o.order_status || o.status || '',
            totalAmount: medicineAmount,
            price: medicineAmount,
            patientName: o.patient_name || userName,
            phone: o.phone || '',
            source: 'database',
          });
        });
      }
    } catch (err) {
      console.warn('[DatabaseService] getUserBookings SQLite query error:', err);
      hasDatabaseReadError = true;
    }
  }

  // 2. Fetch and merge user-specific persistent records from local storage (deduplicated against database)
  const localTransactions = getLocalData('zestmed_payment_transactions', []);
  const localAppts = getLocalData('patient_appointments', []).filter(isMatchingUser);
  const localLabs = getLocalData('zestmed_patient_lab_bookings', []).filter(isMatchingUser);
  const localOrders = getLocalData('zestmed_patient_orders', []).filter(isMatchingUser);

  localAppts.forEach((a) => {
    const bId = a.bookingId || a.id || a.appointment_number || a.booking_number;
    const cat = String(a?.category?.name || a?.category || a?.type || '').toLowerCase();
    let sType = 'Doctor Appointment';
    let iType = 'doctor';
    if (a.isPhysio || cat.includes('physio')) {
      sType = 'Physiotherapy';
      iType = 'physiotherapy';
    } else if (a.isSurgery || cat.includes('surgery')) {
      sType = 'Surgery Package';
      iType = 'surgery';
    } else if (a.isWellness || cat.includes('wellness')) {
      sType = 'Wellness Package';
      iType = 'wellness';
    }

    const matchedTxn = localTransactions.find(t =>
      (t.booking_id && String(t.booking_id) === String(bId)) ||
      (t.bookingId && String(t.bookingId) === String(bId)) ||
      (a.paymentId && t.razorpay_payment_id && t.razorpay_payment_id === a.paymentId)
    );

    let resolvedPaymentStatus = a.paymentStatus || '';
    let resolvedPaymentMethod = a.paymentMethod || '';

    if (matchedTxn && (matchedTxn.payment_status === 'Success' || matchedTxn.status === 'Success')) {
      resolvedPaymentStatus = 'Paid (UPI / Razorpay Verified)';
      resolvedPaymentMethod = matchedTxn.payment_method || '';
    } else if (a.paymentId && a.paymentId !== 'PAY_AT_CLINIC' && a.paymentId !== 'clinic') {
      resolvedPaymentStatus = a.paymentStatus || '';
      resolvedPaymentMethod = a.paymentMethod || '';
    }

    addBookingRecord({
      id: bId,
      bookingId: bId,
      serviceType: sType,
      itemType: iType,
      displayType: sType,
      serviceName: a.title || a.doctorName || a.specialty || a.condition || a.surgery_name || a.package_name || '',
      title: a.title || a.doctorName || '',
      provider: a.doctor || a.doctorName || a.therapist || a.careManager,
      department: a.specialty || a.department,
      bookingDateTime: a.createdAt || a.created_at || null,
      createdAt: a.createdAt || a.created_at || null,
      appointmentDate: a.date || a.appointmentDate || '',
      appointmentTime: a.time || a.slot || '',
      date: a.date || a.appointmentDate || '',
      time: a.time || a.slot || '',
      mode: a.mode || '',
      location: a.hospital || a.location || '',
      hospital: a.hospital,
      paymentStatus: resolvedPaymentStatus,
      paymentMethod: resolvedPaymentMethod,
      paymentId: a.paymentId || matchedTxn?.razorpay_payment_id || matchedTxn?.paymentId || '',
      orderId: a.orderId || matchedTxn?.razorpay_order_id || matchedTxn?.orderId || '',
      bookingStatus: a.status || a.bookingStatus || '',
      status: a.status || a.bookingStatus || '',
      totalAmount: parseFloat(a.price || a.fee || a.fees || 0),
      price: parseFloat(a.price || a.fee || a.fees || 0),
      patientName: a.patientName || a.patient_name || userName,
      phone: a.patientPhone || a.phone || rawPhone,
      notes: a.symptoms || a.notes,
      source: 'local',
    });
  });

  localLabs.forEach((l) => {
    const bId = l.bookingId || l.id || l.booking_number;
    const explicitCategory = getExplicitBookingCategory(l);
    const isWellness = explicitCategory ? explicitCategory === 'wellness' : isWellnessPackage(l);
    const sType = isWellness ? 'Wellness Package' : 'Diagnostic Lab Test';
    const iType = isWellness ? 'wellness' : 'lab';
    const dType = isWellness ? 'Wellness Health Package' : 'Diagnostic Lab Test';

    addBookingRecord({
      id: bId,
      bookingId: bId,
      serviceType: sType,
      itemType: iType,
      displayType: dType,
      serviceName: l.testName || l.name || sType,
      title: l.testName || l.name || sType,
      specimen: l.specimen || '',
      provider: l.phlebotomist?.name || l.phlebotomist || '',
      bookingDateTime: l.createdAt || l.bookedDate || null,
      createdAt: l.createdAt || l.bookedDate || null,
      appointmentDate: l.date || l.collectionDate || '',
      appointmentTime: l.time || '',
      date: l.date || l.collectionDate || '',
      time: l.time || '',
      mode: l.collectionAddress ? 'Home Sample Collection' : '',
      location: l.collectionAddress || '',
      collectionAddress: l.collectionAddress || '',
      paymentStatus: l.paymentStatus || l.payment_status || '',
      paymentMethod: l.paymentMethod || l.payment_method || '',
      paymentId: l.paymentId || l.payment_id || '',
      orderId: l.orderId || l.razorpay_order_id || '',
      bookingStatus: l.status || l.bookingStatus || '',
      status: l.status || l.bookingStatus || '',
      totalAmount: Number(l.price ?? 0),
      price: Number(l.price ?? 0),
      patientName: l.patientName || l.patient_name || userName,
      phone: l.phone || l.patientPhone || rawPhone,
      reportData: l.reportData || l.findings || null,
      findings: l.reportData || l.findings || null,
      reportUrl: l.reportUrl || l.report_url || '',
      report_url: l.reportUrl || l.report_url || '',
      isPublished: Boolean(l.isPublished || l.is_published || (l.status && (l.status.toLowerCase().includes('publish') || l.status.toLowerCase().includes('report ready')))),
      publishedAt: l.publishedAt || l.updated_at || l.createdAt,
      source: 'local',
    });
  });

  const localWellness = getLocalData('zestmed_wellness_bookings', []).filter(isMatchingUser);
  localWellness.forEach((w) => {
    const bId = w.bookingId || w.id || w.booking_number;
    addBookingRecord({
      id: bId,
      bookingId: bId,
      booking_number: w.booking_number || bId,
      serviceType: 'Wellness Package',
      itemType: 'wellness',
      displayType: 'Wellness Health Package',
      serviceName: w.package_name || w.name || '',
      title: w.package_name || w.name || '',
      provider: '',
      bookingDateTime: w.createdAt || w.created_at || null,
      createdAt: w.createdAt || w.created_at || null,
      appointmentDate: w.date || w.booking_date || '',
      appointmentTime: w.slot || w.preferred_slot || '',
      date: w.date || w.booking_date || '',
      time: w.slot || w.preferred_slot || '',
      mode: '',
      paymentStatus: w.paymentStatus || w.payment_status || '',
      paymentMethod: w.paymentMethod || w.payment_method || '',
      paymentId: w.paymentId || w.payment_id || '',
      orderId: w.orderId || w.razorpay_order_id || '',
      bookingStatus: w.status || '',
      status: w.status || '',
      totalAmount: Number(w.price ?? 0),
      price: Number(w.price ?? 0),
      patientName: w.patientName || w.patient_name || userName,
      phone: w.phone || w.patientPhone || rawPhone,
      reportData: w.reportData || w.findings || null,
      findings: w.reportData || w.findings || null,
      reportUrl: w.reportUrl || w.report_url || '',
      report_url: w.reportUrl || w.report_url || '',
      isPublished: Boolean(w.isPublished || w.is_published || (w.status && (w.status.toLowerCase().includes('publish') || w.status.toLowerCase().includes('report ready')))),
      publishedAt: w.publishedAt || w.updated_at || w.createdAt,
      source: 'local',
    });
  });

  localOrders.forEach((o) => {
    if (o.is_checkout_container) return;
    const bId = o.id || o.order_number;
    const storedItems = Array.isArray(o.items) ? o.items : [];
    const items = storedItems.filter(isMedicineItem);
    if (storedItems.length > 0 && items.length === 0) return;
    const itemNames = items.length > 0 ? items.map((i) => i.name).filter(Boolean).join(', ') : '';
    const medicineSubtotal = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1), 0);
    const medicineAmount = items.length < storedItems.length
      ? medicineSubtotal + Number(o.delivery_fee || o.deliveryFee || 0)
      : Number(o.totalAmount || o.total || o.total_amount || medicineSubtotal);

    addBookingRecord({
      id: bId,
      bookingId: bId,
      serviceType: 'Medicine Order',
      itemType: 'medicine',
      displayType: 'Medicine Order',
      serviceName: itemNames,
      title: itemNames,
      items: items,
      provider: '',
      bookingDateTime: o.createdAt || o.created_at || (o.date ? `${o.date} ${o.time || ''}` : null),
      createdAt: o.createdAt || o.created_at || null,
      appointmentDate: o.date || '',
      appointmentTime: o.time || '',
      date: o.date || '',
      time: o.time || '',
      mode: '',
      location: o.deliveryAddress || o.delivery_address || '',
      deliveryAddress: o.deliveryAddress || o.delivery_address || '',
      paymentStatus: o.paymentStatus || o.payment_status || '',
      paymentMethod: o.paymentMethod || o.payment_method || '',
      paymentId: o.paymentId || o.payment_id || '',
      orderId: o.orderId || o.razorpay_order_id || '',
      bookingStatus: o.status || o.order_status || 'Processing',
      status: o.status || o.order_status || 'Processing',
      totalAmount: medicineAmount,
      price: medicineAmount,
      patientName: o.patientName || userName || 'Self',
      phone: o.phone || rawPhone,
      source: 'local',
    });
  });

  if (hasDatabaseReadError && allResults.length === 0) {
    throw new Error(`Your bookings could not be loaded from SQLite.${bookingReadErrorDetails ? ` ${bookingReadErrorDetails}` : ' Check the connection and table access, then retry.'}`);
  }

  // Filter out any mock/demo bookings and sort by booking date time descending (most recent first)
  return allResults
    .filter((item) => !isDemoBooking(item))
    .sort((a, b) => {
      const timeA = new Date(a.bookingDateTime || a.createdAt || 0).getTime();
      const timeB = new Date(b.bookingDateTime || b.createdAt || 0).getTime();
      return timeB - timeA;
    });
};

// 8. RAZORPAY PAYMENT TRANSACTIONS & BOOKING LINKAGE

export const savePaymentTransaction = async (paymentData) => {
  if (!paymentData) return null;

  const user = getAuthenticatedUser();
  const paymentId = paymentData.paymentId || paymentData.razorpay_payment_id;
  const orderId = paymentData.orderId || paymentData.razorpay_order_id;
  const bookingId = paymentData.bookingId;
  if (!paymentId || !orderId || !bookingId || paymentData.persisted !== true) {
    throw new Error('The payment server did not confirm that this transaction was saved. Please retry verification.');
  }
  const paymentMethod = paymentData.paymentMethod || 'Razorpay (UPI - Verified)';
  const paymentStatus = paymentData.payment_status || 'Success';
  const transactionId = paymentData.transactionId || `txn_${paymentId}`;

  const transactionRecord = {
    id: transactionId,
    transaction_id: transactionId,
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: paymentData.signature || paymentData.razorpay_signature || '',
    paymentId,
    orderId,
    amount: Number(paymentData.amount) || 0,
    currency: paymentData.currency || 'INR',
    payment_status: paymentStatus,
    booking_id: bookingId,
    bookingId,
    booking_type: paymentData.bookingType || 'general',
    customer_name: paymentData.customerName || user?.name || 'Patient',
    customer_phone: paymentData.customerPhone || user?.phone || user?.contact || '',
    payment_method: paymentMethod,
    created_at: new Date().toISOString()
  };

  // The verification API writes the payment and booking through the backend.
  // Avoid a second browser-to-SQLite write, which can fail on client network/CORS.
  const persistedTransaction = {
    ...transactionRecord,
    id: paymentData.id || transactionRecord.id,
    transactionId: paymentData.transactionId || transactionRecord.transactionId,
    transaction_id: paymentData.transactionId || transactionRecord.transaction_id,
    created_at: paymentData.created_at || transactionRecord.created_at,
    persisted: true,
  };

  // 2. Local resilient ledger
  const transactions = getLocalData('zestmed_payment_transactions', []);
  const existingIndex = transactions.findIndex((item) =>
    String(item.paymentId || item.razorpay_payment_id || '') === String(paymentId)
  );
  if (existingIndex >= 0) transactions[existingIndex] = { ...transactions[existingIndex], ...persistedTransaction };
  else transactions.unshift(persistedTransaction);
  setLocalData('zestmed_payment_transactions', transactions);

  // 3. Update the corresponding booking's payment status
  await updateBookingPaymentStatus(
    paymentData.bookingId,
    paymentData.bookingType,
    {
      paymentStatus: 'Paid (UPI / Razorpay Verified)',
      paymentMethod,
      paymentId,
      orderId,
      transactionId: persistedTransaction.id,
      alreadyPersisted: true,
    }
  );

  return persistedTransaction;
};

export const updateBookingPaymentStatus = async (bookingId, bookingType, paymentDetails = {}) => {
  if (!bookingId) return false;

  const paymentId = paymentDetails.paymentId || paymentDetails.razorpay_payment_id || '';
  const orderId = paymentDetails.orderId || paymentDetails.razorpay_order_id || '';
  const paymentMethod = paymentDetails.paymentMethod || 'Razorpay (UPI - Verified)';
  const paymentStatus = paymentDetails.paymentStatus || 'Paid (UPI / Razorpay Verified)';

  const updateFields = {
    payment_status: paymentStatus,
    payment_id: paymentId,
    payment_method: paymentMethod
  };

  // 1. SQLite update
  if (isDatabaseConfigured() && !paymentDetails.alreadyPersisted) {
    try {
      let table = 'orders';
      let idCol = 'order_number';
      if (bookingType === 'doctor') { table = 'doctor_appointments'; idCol = 'appointment_number'; }
      else if (bookingType === 'surgery') { table = 'surgery_bookings'; idCol = 'booking_number'; }
      else if (bookingType === 'physio') { table = 'physiotherapy_bookings'; idCol = 'booking_number'; }
      else if (bookingType === 'lab_test') { table = 'test_bookings'; idCol = 'booking_number'; }
      else if (bookingType === 'wellness') { table = 'wellness_bookings'; idCol = 'booking_number'; }

      await databaseClient.from(table).update(updateFields).eq(idCol, bookingId);
    } catch (err) {
      console.warn('[DatabaseService] updateBookingPaymentStatus error:', err);
    }
  }

  // 2. Local cache updates across all registries including patient appointments
  const registries = [
    'patient_appointments',
    'zestmed_patient_lab_bookings',
    'zestmed_doctor_appointments',
    'zestmed_physio_appointments',
    'zestmed_surgery_bookings',
    'zestmed_wellness_bookings',
    'zestmed_lab_test_bookings',
    'zestmed_medicine_orders',
    'zestmed_patient_orders'
  ];

  registries.forEach(key => {
    const list = getLocalData(key, []);
    let modified = false;
    const updatedList = list.map(item => {
      const bId = String(item.id || item.bookingId || item.appointment_number || item.orderNumber || item.booking_number || '');
      if (bId === String(bookingId)) {
        modified = true;
        return {
          ...item,
          paymentStatus,
          paymentMethod,
          paymentId: paymentId || item.paymentId,
          orderId: orderId || item.orderId
        };
      }
      return item;
    });
    if (modified) {
      setLocalData(key, updatedList);
    }
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('zestmed_booking_updated'));
  }

  return true;
};

export const getPaymentTransactions = async () => {
  if (isDatabaseConfigured()) {
    try {
      const { data, error } = await databaseClient.from('payments').select('*').order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        return data;
      }
    } catch (_) {}
  }

  return getLocalData('zestmed_payment_transactions', []);
};

// REVIEWS & FEEDBACK SERVICES
export {
  fetchReviews,
  createReview,
  updateReviewStatus,
  replyToReview,
  getPatientReviews,
  calculateRatingMetrics
} from './reviewService.js';

// SECURITY & AUDIT LOG SERVICES
export {
  fetchAuditLogs,
  recordAuditLog,
  calculateSecurityMetrics
} from './auditLogService.js';
