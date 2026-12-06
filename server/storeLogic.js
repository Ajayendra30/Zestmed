import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';

export const SQLITE_TABLES = Object.freeze([
  'profiles', 'roles', 'user_roles', 'addresses', 'medicine_categories', 'medicines',
  'orders', 'order_items', 'diagnostic_tests', 'health_packages', 'lab_executives',
  'test_bookings', 'doctor_appointments', 'physiotherapy_bookings', 'surgery_bookings',
  'wellness_bookings', 'payments', 'inquiries', 'doctors', 'wellness_packages',
  'physiotherapy_services',
  'audit_logs', 'reviews', 'prescriptions', 'login_history', 'notifications',
  'patient_otps', 'health_records', 'reports', 'system_settings',
]);

export const TABLE_UNIQUE_FIELDS = Object.freeze({
  profiles: ['phone'],
  roles: ['name'],
  medicine_categories: ['slug'],
  medicines: ['sku', 'medicine_code'],
  orders: ['order_number'],
  diagnostic_tests: ['test_code'],
  health_packages: ['package_code'],
  lab_executives: ['employee_id'],
  test_bookings: ['booking_number'],
  doctor_appointments: ['appointment_number'],
  physiotherapy_bookings: ['booking_number'],
  surgery_bookings: ['booking_number'],
  wellness_bookings: ['booking_number'],
  payments: ['transaction_id', 'razorpay_payment_id'],
  reviews: ['review_number'],
});

export const PUBLIC_READ_TABLES = new Set([
  'medicine_categories', 'medicines', 'diagnostic_tests', 'health_packages',
  'wellness_packages', 'doctors', 'physiotherapy_services', 'reviews',
]);
export const PERSONAL_TABLES = new Set([
  'profiles', 'orders', 'test_bookings', 'doctor_appointments', 'physiotherapy_bookings',
  'surgery_bookings', 'wellness_bookings', 'payments', 'prescriptions', 'login_history',
  'health_records', 'reports', 'notifications',
]);
export const CATALOG_TABLES = new Set([
  'medicine_categories', 'medicines', 'diagnostic_tests', 'health_packages',
  'wellness_packages', 'doctors', 'physiotherapy_services',
]);
export const ADMIN_MANAGED_CATALOG_TABLES = new Set([
  'doctors', 'health_packages', 'wellness_packages', 'physiotherapy_services',
]);
export const ADMIN_ACCOUNT_ROLES = new Set([
  'admin', 'administrator', 'super admin', 'super administrator', 'site admin',
]);
export const ADMIN_ROLES = new Set([
  'admin', 'administrator', 'super admin', 'super administrator', 'site admin', 'lab executive', 'lab',
]);
export const STORAGE_BUCKETS = new Set([
  'prescriptions', 'medicines', 'lab-tests', 'catalog', 'avatars',
]);

export const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
export const normalizedRole = (user) => String(user?.role || '').trim().toLowerCase().replaceAll('_', ' ');
export const isPrivileged = (user) => ADMIN_ROLES.has(normalizedRole(user));
export const canReadPublicly = (table) => PUBLIC_READ_TABLES.has(table);
export const isInsertPublicAllowed = (table) => table === 'inquiries' || table === 'reviews';

export const propertyValue = (row, path) => {
  const key = String(path || '');
  const arrowIndex = key.indexOf('->>');
  if (arrowIndex >= 0) {
    const baseKey = key.slice(0, arrowIndex);
    const nestedKey = key.slice(arrowIndex + 3).replaceAll('"', '');
    let baseValue = row[baseKey];
    if (typeof baseValue === 'string') {
      try { baseValue = JSON.parse(baseValue); } catch { return undefined; }
    }
    return baseValue?.[nestedKey];
  }
  return row[key];
};

export const asComparable = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const wildcardRegex = (pattern, insensitive) => {
  const escaped = String(pattern || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.');
  return new RegExp(`^${escaped}$`, insensitive ? 'i' : '');
};

export const matchesOperator = (row, { column, operator, value }) => {
  const actual = propertyValue(row, column);
  switch (String(operator || 'eq').toLowerCase()) {
    case 'eq': return actual === value || asComparable(actual) === asComparable(value);
    case 'neq': return !(actual === value || asComparable(actual) === asComparable(value));
    case 'is': return value === 'null' || value === null ? actual === null || actual === undefined : actual === value;
    case 'gt': return actual > value;
    case 'gte': return actual >= value;
    case 'lt': return actual < value;
    case 'lte': return actual <= value;
    case 'like': return wildcardRegex(value, false).test(String(actual ?? ''));
    case 'ilike': return wildcardRegex(value, true).test(String(actual ?? ''));
    case 'in': return Array.isArray(value) && value.some((item) => asComparable(item) === asComparable(actual));
    case 'contains':
      if (Array.isArray(actual)) return Array.isArray(value) ? value.every((item) => actual.some((itemActual) => asComparable(itemActual) === asComparable(item))) : actual.some((item) => asComparable(item) === asComparable(value));
      if (actual && value && typeof actual === 'object' && typeof value === 'object') return Object.entries(value).every(([key, item]) => asComparable(actual[key]) === asComparable(item));
      return false;
    default: return false;
  }
};

const splitTopLevel = (text) => {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
};

export const parseExpression = (text) => {
  const expression = String(text || '').trim();
  const group = /^(and|or)\((.*)\)$/i.exec(expression);
  if (group) return { type: group[1].toLowerCase(), terms: splitTopLevel(group[2]).map(parseExpression) };
  const topLevelTerms = splitTopLevel(expression);
  if (topLevelTerms.length > 1) return { type: 'or', terms: topLevelTerms.map(parseExpression) };
  const filter = /^(.+?)\.(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs)\.(.*)$/i.exec(expression);
  if (!filter) return { type: 'invalid' };
  let value = filter[3];
  const operator = filter[2].toLowerCase() === 'cs' ? 'contains' : filter[2].toLowerCase();
  if (operator === 'in') value = value.replace(/^\(|\)$/g, '').split(',').map((part) => part.trim().replace(/^"|"$/g, ''));
  if (operator === 'is' && value.toLowerCase() === 'null') value = null;
  return { type: 'filter', filter: { column: filter[1], operator, value } };
};

export const evaluateExpression = (row, expression) => {
  if (expression.type === 'filter') return matchesOperator(row, expression.filter);
  if (expression.type === 'and') return expression.terms.every((term) => evaluateExpression(row, term));
  if (expression.type === 'or') return expression.terms.some((term) => evaluateExpression(row, term));
  return false;
};

export const newRowId = () => randomUUID();

export const normalizeRow = (input) => {
  const row = { ...input };
  const now = new Date().toISOString();
  if (!row.id) row.id = newRowId();
  if (!row.created_at) row.created_at = now;
  if (!row.updated_at) row.updated_at = now;
  return row;
};

export const recordIdFor = (row) => String(row.id || newRowId());

export const stripPatientProfilePrivileges = (record) => {
  const safeRecord = { ...record };
  for (const field of [
    'id', 'user_id', 'role', 'roles', 'user_roles', 'account_role', 'staff_role',
    'role_id', 'is_admin', 'is_super_admin', 'is_staff', 'permissions',
  ]) delete safeRecord[field];
  return safeRecord;
};

export const assertPermanentMedicineImageReferences = (table, record) => {
  if (table !== 'medicines') return;
  const images = [record.image_url, record.imageUrl, record.image, ...(Array.isArray(record.images) ? record.images : [])];
  if (images.some((image) => typeof image === 'string' && /^(blob:|data:)/i.test(image.trim()))) {
    throw Object.assign(new Error('Medicine image references must point to a permanent server-stored file.'), {
      statusCode: 400,
      code: 'TEMPORARY_IMAGE_REFERENCE',
    });
  }
};

export const duplicateForUniqueFieldsFromRows = (table, row, existingRows, skipRecordId = null) => {
  const uniqueFields = TABLE_UNIQUE_FIELDS[table] || [];
  if (!uniqueFields.length) return null;
  const uniqueMatch = existingRows.find(({ record_id, row: existing }) =>
    record_id !== skipRecordId && uniqueFields.some((field) =>
      row[field] !== undefined && row[field] !== null && asComparable(existing[field]) === asComparable(row[field])
    )
  );
  if (uniqueMatch) return { ...uniqueMatch, constraint: 'unique' };

  if (table !== 'doctor_appointments') return null;
  const active = (status) => !/(cancel|reject|declin)/i.test(String(status || ''));
  const slotMatch = existingRows.find(({ record_id, row: existing }) =>
    record_id !== skipRecordId && active(existing.status) && active(row.status) &&
    ['doctor_name', 'appointment_date', 'appointment_time'].every((field) =>
      row[field] !== undefined && row[field] !== null && asComparable(existing[field]) === asComparable(row[field])
    )
  );
  return slotMatch ? { ...slotMatch, constraint: 'doctor_appointments_active_slot_unique' } : null;
};

export const validateCatalogReferenceInRows = (catalogRows, idFields, requestedId) => {
  const found = catalogRows.some(({ row }) => {
    const sameId = idFields.some((idField) => asComparable(row[idField]) === asComparable(requestedId));
    const active = row.is_active !== false && row.is_active !== 0 && String(row.is_active).toLowerCase() !== 'false' && !row.archived_at;
    const available = row.is_available !== false && row.is_available !== 0 && String(row.is_available).toLowerCase() !== 'false';
    return sameId && active && available;
  });
  if (!found) {
    throw Object.assign(new Error('This service is no longer available for new bookings.'), {
      statusCode: 409,
      code: 'CATALOG_ITEM_UNAVAILABLE',
    });
  }
};

export const getCatalogReferenceSpec = (table, record) => {
  const reference = {
    doctor_appointments: ['doctor_id', 'doctors', ['id', 'doctor_id']],
    surgery_bookings: ['package_id', 'health_packages', ['id', 'package_code']],
    wellness_bookings: ['package_id', 'wellness_packages', ['id', 'package_code']],
    physiotherapy_bookings: ['service_id', 'physiotherapy_services', ['id', 'service_code']],
  }[table];
  if (!reference) return null;
  const [field, catalogTable, idFields] = reference;
  const requestedId = record[field];
  if (requestedId === undefined || requestedId === null || requestedId === '') return null;
  return { catalogTable, idFields, requestedId };
};

export const isRowOwnedBy = (table, row, user, profileId, orderRows = []) => {
  const phone = normalizePhone(user?.phone || user?.contact || '');
  if (!phone) return false;
  if (table === 'profiles') return normalizePhone(row.phone) === phone;
  if (row.profile_id && profileId) return String(row.profile_id) === String(profileId);
  const rowPhone = normalizePhone(row.phone || row.patient_phone || row.customer_phone || row.phone_number);
  if (rowPhone && rowPhone === phone) return true;
  if (row.user_id && user?.id && String(row.user_id) === String(user.id)) return true;
  if (row.userId && user?.id && String(row.userId) === String(user.id)) return true;
  if (table === 'payments' && row.booking_id) {
    return orderRows.some(({ row: booking }) =>
      String(booking.order_number || booking.id) === String(row.booking_id) &&
      isRowOwnedBy('orders', booking, user, profileId, [])
    );
  }
  return false;
};

export const authoriseWrite = (table, operation, row, user, trusted, resolvedProfileId = null) => {
  if (trusted) return row;
  const role = normalizedRole(user);
  if (['test_bookings', 'wellness_bookings'].includes(table) && ['insert', 'upsert'].includes(operation) && !isPrivileged(user)) {
    row.status = 'Pending Approval';
  }
  if (isPrivileged(user)) return row;
  if (table === 'inquiries' && operation === 'insert') return row;
  if (table === 'reviews' && operation === 'insert') return row;
  if (table === 'audit_logs' && operation === 'insert') {
    const userId = row.user_id || row.userId;
    const phone = row.user_phone || row.phone || row.patient_phone;
    if ((user?.id && userId && String(userId) === String(user.id)) || normalizePhone(phone) === normalizePhone(user?.phone || user?.contact)) return row;
  }
  if (table === 'payments') throw new Error('Payment records can only be written by the verified payment service.');
  if (CATALOG_TABLES.has(table)) throw new Error('Catalog changes require an administrator account.');
  if (PERSONAL_TABLES.has(table)) {
    const phone = normalizePhone(user?.phone || user?.contact || '');
    if (!phone) throw new Error('Sign in before changing patient records.');
    const recordPhone = normalizePhone(row.phone || row.patient_phone || row.customer_phone || phone);
    if (table !== 'profiles' && recordPhone !== phone) throw new Error('The record does not belong to the signed-in patient.');
    if (table === 'profiles' && row.phone && normalizePhone(row.phone) !== phone) throw new Error('A patient can only change their own profile.');
    if (table === 'profiles' && operation !== 'update') row.id = `PAT-${randomUUID()}`;
    row.phone = table === 'profiles' ? row.phone || user.phone || user.contact : row.phone || user.phone || user.contact;
    if (table !== 'profiles') row.profile_id = row.profile_id || resolvedProfileId || null;
    return row;
  }
  if (!user) throw new Error('Sign in before changing database records.');
  if (table === 'inquiries' || table === 'reviews') throw new Error('Only administrators can change saved records.');
  if (role.includes('lab')) return row;
  throw new Error('This database change is not allowed for this account.');
};

export const applySelectFiltersAndSort = (matches, spec = {}) => {
  let result = matches
    .filter(({ row }) => (spec.filters || []).every((filter) => matchesOperator(row, filter)))
    .filter(({ row }) => (spec.notFilters || []).every((filter) => !matchesOperator(row, filter)));

  for (const expression of spec.orFilters || []) {
    const parsed = parseExpression(expression);
    result = result.filter(({ row }) => evaluateExpression(row, parsed));
  }
  const total = result.length;
  for (const order of [...(spec.orders || [])].reverse()) {
    result.sort((a, b) => {
      const left = propertyValue(a.row, order.column);
      const right = propertyValue(b.row, order.column);
      const compare = left == null && right == null ? 0 : left == null ? -1 : right == null ? 1 : left > right ? 1 : left < right ? -1 : 0;
      return order.ascending ? compare : -compare;
    });
  }
  if (Array.isArray(spec.range)) result = result.slice(spec.range[0], spec.range[1] + 1);
  if (spec.limit !== null && spec.limit !== undefined) result = result.slice(0, spec.limit);
  return { data: result.map(({ row }) => row), count: total };
};

export const createStorageToken = (bucket, path, secret) =>
  createHmac('sha256', String(secret || 'zestmed-storage-secret')).update(`${bucket}:${path}`).digest('hex');

export const verifyStorageToken = (bucket, path, token, secret) => {
  if (!token) return false;
  const expected = createStorageToken(bucket, path, secret);
  try {
    const expectedBytes = Buffer.from(expected, 'hex');
    const suppliedBytes = Buffer.from(String(token), 'hex');
    return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
  } catch {
    return false;
  }
};

export const authoriseStoragePath = (bucket, requestedPath, user) => {
  if (!STORAGE_BUCKETS.has(bucket)) throw new Error('Unknown file storage bucket.');
  const path = String(requestedPath || '').replace(/^\/+/, '');
  if (!path || path.split(/[\\/]/).some((part) => part === '..')) throw new Error('Invalid file path.');
  if (bucket === 'prescriptions' || bucket === 'avatars') {
    if (isPrivileged(user)) return path;
    const phone = normalizePhone(user?.phone || user?.contact || '');
    if (!phone) throw new Error(`A patient account is required for ${bucket === 'avatars' ? 'profile avatar' : 'prescription'} files.`);
    return path.startsWith(`${phone}/`) ? path : `${phone}/${path}`;
  }
  if (bucket === 'catalog' && !['admin', 'administrator', 'super admin', 'super administrator', 'site admin'].includes(normalizedRole(user))) {
    throw Object.assign(new Error('Administrator access is required for catalog images.'), { statusCode: 403, code: 'FORBIDDEN' });
  }
  if (!isPrivileged(user) && !normalizedRole(user).includes('lab')) {
    throw new Error('Administrator access is required for catalog files.');
  }
  return path;
};

export const validateStorageBuffer = ({ bucket, scopedPath, contentType, data }) => {
  const buffer = Buffer.from(String(data || ''), 'base64');
  if (!buffer.length) throw new Error('The uploaded file is empty.');
  const extension = extname(scopedPath).toLowerCase();

  if (bucket === 'medicines' || bucket === 'catalog' || bucket === 'avatars') {
    const expectedMime = ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[extension];
    const suppliedMime = String(contentType || expectedMime || '').split(';')[0].trim().toLowerCase();
    const validMime = suppliedMime === expectedMime || (['.jpg', '.jpeg'].includes(extension) && suppliedMime === 'image/jpg');
    if (!expectedMime || !validMime) {
      throw Object.assign(new Error('Catalog images must be JPG, JPEG, PNG, or WebP files.'), { statusCode: 400, code: 'INVALID_IMAGE_TYPE' });
    }
    if (buffer.length > 10 * 1024 * 1024) {
      throw Object.assign(new Error('Catalog images must not exceed 10 MB.'), { statusCode: 413, code: 'IMAGE_TOO_LARGE' });
    }
    const signatureValid = extension === '.jpg' || extension === '.jpeg'
      ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : extension === '.png'
        ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if (!signatureValid) {
      throw Object.assign(new Error('The uploaded file content does not match its image format.'), { statusCode: 400, code: 'INVALID_IMAGE_CONTENT' });
    }
    return { buffer, mimeType: expectedMime };
  }

  if (bucket === 'lab-tests' && scopedPath.startsWith('reports/')) {
    const expectedMime = ({ '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[extension];
    const suppliedMime = String(contentType || expectedMime || '').split(';')[0].trim().toLowerCase();
    if (!expectedMime || suppliedMime !== expectedMime) {
      throw Object.assign(new Error('Laboratory report files must be PDF, JPG, JPEG, PNG, or WebP.'), { statusCode: 400, code: 'INVALID_REPORT_TYPE' });
    }
    if (buffer.length > 15 * 1024 * 1024) {
      throw Object.assign(new Error('Laboratory report files must not exceed 15 MB.'), { statusCode: 413, code: 'REPORT_TOO_LARGE' });
    }
    const signatureValid = extension === '.pdf'
      ? buffer.subarray(0, 5).toString('ascii') === '%PDF-'
      : extension === '.jpg' || extension === '.jpeg'
        ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
        : extension === '.png'
          ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
          : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if (!signatureValid) {
      throw Object.assign(new Error('The uploaded report contents do not match the selected file format.'), { statusCode: 400, code: 'INVALID_REPORT_CONTENT' });
    }
    return { buffer, mimeType: expectedMime };
  }

  if (buffer.length > 20 * 1024 * 1024) {
    throw new Error('The file exceeds the 20 MB upload limit.');
  }
  const fallbackMime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf' })[extension] || contentType || 'application/octet-stream';
  return { buffer, mimeType: fallbackMime };
};

export const isPrivateStorageObject = (bucket, path) => {
  const privateLabReport = bucket === 'lab-tests' && String(path || '').startsWith('reports/');
  const privateLegacyLabReport = bucket === 'medicines' && String(path || '').startsWith('lab-tests/reports/');
  return bucket === 'prescriptions' || bucket === 'avatars' || privateLabReport || privateLegacyLabReport;
};
