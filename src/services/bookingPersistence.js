export const normalizeBookingPhone = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};

export const getBookingPhonePattern = (phone) => {
  const digits = normalizeBookingPhone(phone);
  return digits ? `%${digits.split('').join('%')}%` : '';
};

const isMissingProfileLink = (error) => {
  const message = String(error?.message || '');
  return /profile_id/i.test(message) && /(schema cache|does not exist|could not find|undefined column)/i.test(message);
};

export const fetchPatientBookings = async (client, { table, profileId, phone }) => {
  const phonePattern = getBookingPhonePattern(phone);
  if (!table || !phonePattern) throw new Error('A booking table and patient phone are required.');

  const fetchByPhone = () => client
    .from(table)
    .select('*')
    .ilike('phone', phonePattern)
    .order('created_at', { ascending: false });

  if (!profileId) return fetchByPhone();

  const linkedResult = await client
    .from(table)
    .select('*')
    .or(`profile_id.eq.${profileId},and(profile_id.is.null,phone.ilike.${phonePattern})`)
    .order('created_at', { ascending: false });

  // Older local database files may predate profile links.
  if (linkedResult?.error && isMissingProfileLink(linkedResult.error)) return fetchByPhone();
  return linkedResult;
};

const getProfilesForPhone = async (client, phone) => {
  const cleanPhone = normalizeBookingPhone(phone);
  if (!cleanPhone) throw new Error('A valid patient phone number is required.');

  const { data, error } = await client
    .from('profiles')
    .select('id, phone, full_name, email, age, gender, blood_group, address, city, state, pincode')
    .ilike('phone', getBookingPhonePattern(cleanPhone))
    .limit(25);

  if (error) throw new Error(`Patient account could not be resolved: ${error.message}`);
  return (Array.isArray(data) ? data : [])
    .filter((profile) => normalizeBookingPhone(profile.phone) === cleanPhone)
    .sort((a, b) => Number(normalizeBookingPhone(b.phone) === cleanPhone) - Number(normalizeBookingPhone(a.phone) === cleanPhone));
};

export const findPatientProfile = async (client, phone) => {
  const profiles = await getProfilesForPhone(client, phone);
  return profiles[0] || null;
};

export const ensurePatientProfile = async (client, patient) => {
  const phone = normalizeBookingPhone(patient?.phone || patient?.contact || patient?.cleanPhone || '');
  if (!phone) throw new Error('The signed-in patient does not have a valid phone number.');

  const existing = await findPatientProfile(client, phone);
  if (existing) return existing;

  const fullName = String(patient?.name || patient?.full_name || '').trim() || 'Patient';
  const payload = {
    phone,
    full_name: fullName,
    email: patient?.email || null,
    age: Number.isFinite(Number(patient?.age)) && patient?.age !== '' ? Number.parseInt(patient.age, 10) : null,
    gender: patient?.gender || null,
    blood_group: patient?.bloodGroup || patient?.blood_group || null,
    address: patient?.address || null,
    city: patient?.city || null,
    state: patient?.state || null,
    pincode: patient?.pincode || null,
    role: 'PATIENT',
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await client.from('profiles').insert([payload]).select().single();
  if (!error && data?.id) return data;

  // A simultaneous login or booking may have created this phone profile first.
  if (error?.code === '23505') {
    const racedProfile = await findPatientProfile(client, phone);
    if (racedProfile) return racedProfile;
  }
  throw new Error(`Patient account could not be created: ${error?.message || 'SQLite returned no profile.'}`);
};

const isSamePatient = (row, profile, phone) => {
  // A stable profile link is authoritative. Contact phones can belong to a
  // family member and must not let another account claim or overwrite a row.
  if (row?.profile_id) return String(row.profile_id) === String(profile.id);
  return normalizeBookingPhone(row?.phone) === normalizeBookingPhone(phone);
};

const getExistingBooking = async (client, table, idColumn, id) => {
  const { data, error } = await client
    .from(table)
    .select('*')
    .eq(idColumn, id)
    .maybeSingle();
  if (error) throw new Error(`Existing booking could not be checked: ${error.message}`);
  return data || null;
};

export const persistPatientBooking = async (client, { table, idColumn, id, profile, phone, payload }) => {
  if (!profile?.id) throw new Error('Booking is missing its patient account link.');
  if (!table || !idColumn || !id) throw new Error('Booking is missing its database reference.');

  const existing = await getExistingBooking(client, table, idColumn, id);
  const record = { ...payload, profile_id: profile.id };

  if (existing) {
    if (!isSamePatient(existing, profile, phone)) {
      throw new Error('This booking reference already belongs to another patient account.');
    }
    // A retry with an already-used reference must return the original row,
    // never overwrite a confirmed booking or its later status/payment changes.
    return existing;
  }

  const { data, error } = await client.from(table).insert([record]).select().single();
  if (!error && data) return data;

  // A retry after a transient response must reuse the original row, not create a duplicate.
  if (error?.code === '23505') {
    const racedBooking = await getExistingBooking(client, table, idColumn, id);
    if (racedBooking && isSamePatient(racedBooking, profile, phone)) {
      return racedBooking;
    }
    if (racedBooking) throw new Error('This booking reference already belongs to another patient account.');
    if (table === 'doctor_appointments' && /doctor_appointments_active_slot_unique/i.test(error.message || '')) {
      throw new Error('This doctor appointment slot has just been booked. Please choose another time.');
    }
  }

  if (error?.code === 'CATALOG_ITEM_UNAVAILABLE' || error?.statusCode === 409) {
    throw Object.assign(new Error(error.message || 'This service is no longer available for new bookings.'), {
      statusCode: 409,
      code: error.code || 'CATALOG_ITEM_UNAVAILABLE',
    });
  }

  throw new Error(`Booking could not be saved to SQLite: ${error?.message || 'SQLite returned no booking.'}`);
};
