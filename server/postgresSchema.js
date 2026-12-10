const str = (val, fallback = null) => {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  return s === '' ? fallback : s;
};

const num = (val, fallback = null) => {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const bool = (val, fallback = null) => {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || String(val).toLowerCase() === 'true') return true;
  if (val === 0 || val === '0' || String(val).toLowerCase() === 'false') return false;
  return fallback;
};

const first = (...vals) => vals.find((v) => v !== null && v !== undefined && String(v).trim() !== '');

export const PG_TABLE_DDL = [
  `CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    phone TEXT,
    full_name TEXT,
    email TEXT,
    role TEXT DEFAULT 'Patient',
    uhid TEXT,
    age TEXT,
    gender TEXT,
    blood_group TEXT,
    city TEXT,
    address TEXT,
    status TEXT DEFAULT 'Active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_profiles_phone ON profiles (phone)`,

  `CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT,
    description TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS user_roles (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    role_id TEXT,
    role_name TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS addresses (
    id TEXT PRIMARY KEY,
    profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
    label TEXT,
    recipient_name TEXT,
    phone TEXT,
    street TEXT,
    city TEXT,
    district TEXT,
    state TEXT DEFAULT 'Assam',
    pincode TEXT,
    is_default BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS medicine_categories (
    id TEXT PRIMARY KEY,
    name TEXT,
    slug TEXT,
    description TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS medicines (
    id TEXT PRIMARY KEY,
    medicine_code TEXT,
    sku TEXT,
    name TEXT NOT NULL,
    category TEXT,
    manufacturer TEXT,
    mrp NUMERIC(12, 2),
    price NUMERIC(12, 2),
    discount_percent NUMERIC(5, 2),
    stock_quantity INTEGER DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    patient_name TEXT,
    phone TEXT,
    delivery_address TEXT,
    subtotal NUMERIC(12, 2),
    discount NUMERIC(12, 2),
    delivery_fee NUMERIC(12, 2),
    total_amount NUMERIC(12, 2),
    payment_status TEXT,
    payment_method TEXT,
    order_status TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_number ON orders (order_number)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders (phone)`,

  `CREATE TABLE IF NOT EXISTS order_items (
    id TEXT PRIMARY KEY,
    order_id TEXT,
    medicine_id TEXT,
    name TEXT,
    quantity INTEGER DEFAULT 1,
    price NUMERIC(12, 2),
    total NUMERIC(12, 2),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS diagnostic_tests (
    id TEXT PRIMARY KEY,
    test_code TEXT,
    name TEXT NOT NULL,
    category TEXT,
    sample_type TEXT,
    mrp NUMERIC(12, 2),
    price NUMERIC(12, 2),
    discount_percent NUMERIC(5, 2),
    turnaround_time TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS health_packages (
    id TEXT PRIMARY KEY,
    package_code TEXT,
    title TEXT,
    category TEXT,
    mrp NUMERIC(12, 2),
    price NUMERIC(12, 2),
    discount_percent NUMERIC(5, 2),
    duration TEXT,
    hospital TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS lab_executives (
    id TEXT PRIMARY KEY,
    employee_id TEXT,
    full_name TEXT,
    phone TEXT,
    email TEXT,
    city TEXT,
    status TEXT DEFAULT 'Active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS test_bookings (
    id TEXT PRIMARY KEY,
    booking_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    patient_name TEXT,
    phone TEXT,
    test_name TEXT,
    sample_type TEXT,
    collection_address TEXT,
    collection_date TEXT,
    collection_slot TEXT,
    price NUMERIC(12, 2),
    status TEXT,
    payment_status TEXT,
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS doctors (
    id TEXT PRIMARY KEY,
    doctor_id TEXT,
    name TEXT NOT NULL,
    specialty TEXT,
    qualification TEXT,
    experience TEXT,
    hospital TEXT,
    fee NUMERIC(12, 2),
    is_active BOOLEAN DEFAULT TRUE,
    is_available BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS doctor_appointments (
    id TEXT PRIMARY KEY,
    appointment_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    doctor_id TEXT,
    doctor_name TEXT,
    specialty TEXT,
    patient_name TEXT,
    phone TEXT,
    appointment_date TEXT,
    appointment_time TEXT,
    consultation_type TEXT,
    fee NUMERIC(12, 2),
    status TEXT,
    payment_status TEXT,
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS physiotherapy_services (
    id TEXT PRIMARY KEY,
    service_code TEXT,
    title TEXT,
    category TEXT,
    mrp NUMERIC(12, 2),
    price NUMERIC(12, 2),
    discount_percent NUMERIC(5, 2),
    session_duration TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    is_available BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS physiotherapy_bookings (
    id TEXT PRIMARY KEY,
    booking_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    service_id TEXT,
    service_name TEXT,
    patient_name TEXT,
    phone TEXT,
    preferred_date TEXT,
    preferred_slot TEXT,
    visit_type TEXT,
    price NUMERIC(12, 2),
    status TEXT,
    payment_status TEXT,
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS surgery_bookings (
    id TEXT PRIMARY KEY,
    booking_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    package_id TEXT,
    surgery_name TEXT,
    hospital_preference TEXT,
    patient_name TEXT,
    phone TEXT,
    preferred_date TEXT,
    price NUMERIC(12, 2),
    status TEXT,
    payment_status TEXT,
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wellness_packages (
    id TEXT PRIMARY KEY,
    package_code TEXT,
    title TEXT,
    category TEXT,
    mrp NUMERIC(12, 2),
    price NUMERIC(12, 2),
    discount_percent NUMERIC(5, 2),
    duration TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS wellness_bookings (
    id TEXT PRIMARY KEY,
    booking_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    package_id TEXT,
    package_name TEXT,
    patient_name TEXT,
    phone TEXT,
    booking_date TEXT,
    preferred_slot TEXT,
    price NUMERIC(12, 2),
    status TEXT,
    payment_status TEXT,
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    transaction_id TEXT,
    razorpay_order_id TEXT,
    razorpay_payment_id TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    booking_id TEXT,
    booking_type TEXT,
    customer_name TEXT,
    customer_phone TEXT,
    amount NUMERIC(12, 2),
    currency TEXT DEFAULT 'INR',
    payment_status TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS inquiries (
    id TEXT PRIMARY KEY,
    ticket_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    name TEXT,
    email TEXT,
    phone TEXT,
    subject TEXT,
    category TEXT,
    priority TEXT,
    status TEXT,
    is_resolved BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    event_id TEXT,
    action TEXT,
    module TEXT,
    severity TEXT,
    status TEXT,
    user_email TEXT,
    user_name TEXT,
    role TEXT,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    review_number TEXT,
    patient_name TEXT,
    patient_phone TEXT,
    service_name TEXT,
    rating NUMERIC(3, 1),
    comment TEXT,
    status TEXT,
    is_published BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS prescriptions (
    id TEXT PRIMARY KEY,
    prescription_number TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    patient_name TEXT,
    phone TEXT,
    doctor_name TEXT,
    status TEXT,
    file_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS login_history (
    id TEXT PRIMARY KEY,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    phone TEXT,
    role TEXT,
    status TEXT,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    phone TEXT,
    patient_name TEXT,
    sender TEXT,
    action_text TEXT,
    category TEXT,
    status TEXT,
    ref_id TEXT,
    is_read BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS patient_otps (
    id TEXT PRIMARY KEY,
    phone TEXT,
    status TEXT,
    expires_at BIGINT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS health_records (
    id TEXT PRIMARY KEY,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    patient_name TEXT,
    phone TEXT,
    record_type TEXT,
    title TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    report_id TEXT,
    booking_id TEXT,
    profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
    patient_name TEXT,
    phone TEXT,
    test_name TEXT,
    status TEXT,
    is_published BOOLEAN DEFAULT FALSE,
    report_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS system_settings (
    id TEXT PRIMARY KEY,
    setting_key TEXT,
    setting_value TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    data_json JSONB NOT NULL
  )`,
];

const ts = (val) => str(val, new Date().toISOString());

export const buildUpsertStatement = (table, recordId, row) => {
  const json = JSON.stringify(row);
  const createdAt = ts(row.created_at || row.createdAt);
  const updatedAt = ts(row.updated_at || row.updatedAt);

  switch (table) {
    case 'profiles':
      return {
        text: `INSERT INTO profiles (id, phone, full_name, email, role, uhid, age, gender, blood_group, city, address, status, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
          ON CONFLICT (id) DO UPDATE SET
            phone=EXCLUDED.phone, full_name=EXCLUDED.full_name, email=EXCLUDED.email, role=EXCLUDED.role,
            uhid=EXCLUDED.uhid, age=EXCLUDED.age, gender=EXCLUDED.gender, blood_group=EXCLUDED.blood_group,
            city=EXCLUDED.city, address=EXCLUDED.address, status=EXCLUDED.status, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.phone), str(first(row.full_name, row.name)), str(row.email),
          str(row.role, 'Patient'), str(row.uhid), str(row.age), str(row.gender),
          str(first(row.blood_group, row.bloodGroup)), str(row.city), str(row.address),
          str(row.status, 'Active'), createdAt, updatedAt, json,
        ],
      };

    case 'roles':
      return {
        text: `INSERT INTO roles (id, name, description, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb)
          ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.name), str(row.description), createdAt, updatedAt, json],
      };

    case 'user_roles':
      return {
        text: `INSERT INTO user_roles (id, user_id, profile_id, role_id, role_name, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
          ON CONFLICT (id) DO UPDATE SET user_id=EXCLUDED.user_id, profile_id=EXCLUDED.profile_id, role_id=EXCLUDED.role_id, role_name=EXCLUDED.role_name, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.user_id), str(row.profile_id), str(row.role_id), str(first(row.role_name, row.role, row.name)), createdAt, updatedAt, json],
      };

    case 'addresses':
      return {
        text: `INSERT INTO addresses (id, profile_id, label, recipient_name, phone, street, city, district, state, pincode, is_default, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET profile_id=EXCLUDED.profile_id, label=EXCLUDED.label, recipient_name=EXCLUDED.recipient_name, phone=EXCLUDED.phone, street=EXCLUDED.street, city=EXCLUDED.city, district=EXCLUDED.district, state=EXCLUDED.state, pincode=EXCLUDED.pincode, is_default=EXCLUDED.is_default, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.profile_id), str(row.label), str(first(row.recipient_name, row.recipientName)), str(row.phone), str(row.street), str(row.city), str(row.district), str(row.state, 'Assam'), str(row.pincode), bool(first(row.is_default, row.isDefault), false), createdAt, updatedAt, json],
      };

    case 'medicine_categories':
      return {
        text: `INSERT INTO medicine_categories (id, name, slug, description, is_active, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
          ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, slug=EXCLUDED.slug, description=EXCLUDED.description, is_active=EXCLUDED.is_active, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.name), str(row.slug), str(row.description), bool(row.is_active, true), createdAt, updatedAt, json],
      };

    case 'medicines':
      return {
        text: `INSERT INTO medicines (id, medicine_code, sku, name, category, manufacturer, mrp, price, discount_percent, stock_quantity, is_active, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
          ON CONFLICT (id) DO UPDATE SET medicine_code=EXCLUDED.medicine_code, sku=EXCLUDED.sku, name=EXCLUDED.name, category=EXCLUDED.category, manufacturer=EXCLUDED.manufacturer, mrp=EXCLUDED.mrp, price=EXCLUDED.price, discount_percent=EXCLUDED.discount_percent, stock_quantity=EXCLUDED.stock_quantity, is_active=EXCLUDED.is_active, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.medicine_code), str(row.sku), str(row.name, 'Medicine'),
          str(row.category), str(first(row.manufacturer, row.brand)), num(row.mrp),
          num(first(row.price, row.selling_price)), num(first(row.discount_percent, row.discount)),
          num(first(row.stock_quantity, row.stock, row.quantity), 0), bool(row.is_active, true),
          str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'orders':
      return {
        text: `INSERT INTO orders (id, order_number, profile_id, patient_name, phone, delivery_address, subtotal, discount, delivery_fee, total_amount, payment_status, payment_method, order_status, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
          ON CONFLICT (id) DO UPDATE SET order_number=EXCLUDED.order_number, profile_id=EXCLUDED.profile_id, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, delivery_address=EXCLUDED.delivery_address, subtotal=EXCLUDED.subtotal, discount=EXCLUDED.discount, delivery_fee=EXCLUDED.delivery_fee, total_amount=EXCLUDED.total_amount, payment_status=EXCLUDED.payment_status, payment_method=EXCLUDED.payment_method, order_status=EXCLUDED.order_status, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.order_number, row.id)), str(row.profile_id), str(first(row.patient_name, row.patientName)),
          str(first(row.phone, row.patient_phone)), str(first(row.delivery_address, row.deliveryAddress)),
          num(row.subtotal), num(row.discount), num(first(row.delivery_fee, row.deliveryFee)),
          num(first(row.total_amount, row.totalAmount)), str(first(row.payment_status, row.paymentStatus)),
          str(first(row.payment_method, row.paymentMethod)), str(first(row.order_status, row.status)),
          createdAt, updatedAt, json,
        ],
      };

    case 'order_items':
      return {
        text: `INSERT INTO order_items (id, order_id, medicine_id, name, quantity, price, total, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
          ON CONFLICT (id) DO UPDATE SET order_id=EXCLUDED.order_id, medicine_id=EXCLUDED.medicine_id, name=EXCLUDED.name, quantity=EXCLUDED.quantity, price=EXCLUDED.price, total=EXCLUDED.total, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.order_id), str(row.medicine_id), str(row.name), num(row.quantity, 1), num(row.price), num(row.total), createdAt, updatedAt, json],
      };

    case 'diagnostic_tests':
      return {
        text: `INSERT INTO diagnostic_tests (id, test_code, name, category, sample_type, mrp, price, discount_percent, turnaround_time, is_active, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET test_code=EXCLUDED.test_code, name=EXCLUDED.name, category=EXCLUDED.category, sample_type=EXCLUDED.sample_type, mrp=EXCLUDED.mrp, price=EXCLUDED.price, discount_percent=EXCLUDED.discount_percent, turnaround_time=EXCLUDED.turnaround_time, is_active=EXCLUDED.is_active, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.test_code), str(first(row.name, row.test_name), 'Diagnostic Test'),
          str(row.category), str(first(row.sample_type, row.specimen)), num(row.mrp),
          num(first(row.price, row.selling_price)), num(first(row.discount_percent, row.discount)),
          str(first(row.turnaround_time, row.report_time)), bool(row.is_active, true),
          str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'health_packages':
      return {
        text: `INSERT INTO health_packages (id, package_code, title, category, mrp, price, discount_percent, duration, hospital, is_active, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET package_code=EXCLUDED.package_code, title=EXCLUDED.title, category=EXCLUDED.category, mrp=EXCLUDED.mrp, price=EXCLUDED.price, discount_percent=EXCLUDED.discount_percent, duration=EXCLUDED.duration, hospital=EXCLUDED.hospital, is_active=EXCLUDED.is_active, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.package_code), str(first(row.title, row.name, row.package_name)),
          str(row.category), num(row.mrp), num(first(row.price, row.starting_price)),
          num(first(row.discount_percent, row.discount)), str(row.duration), str(row.hospital),
          bool(row.is_active, true), str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'lab_executives':
      return {
        text: `INSERT INTO lab_executives (id, employee_id, full_name, phone, email, city, status, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
          ON CONFLICT (id) DO UPDATE SET employee_id=EXCLUDED.employee_id, full_name=EXCLUDED.full_name, phone=EXCLUDED.phone, email=EXCLUDED.email, city=EXCLUDED.city, status=EXCLUDED.status, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.employee_id), str(first(row.full_name, row.name, row.executive_name)), str(first(row.phone, row.mobile)), str(row.email), str(row.city), str(row.status, 'Active'), createdAt, updatedAt, json],
      };

    case 'test_bookings':
      return {
        text: `INSERT INTO test_bookings (id, booking_number, profile_id, patient_name, phone, test_name, sample_type, collection_address, collection_date, collection_slot, price, status, payment_status, payment_id, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
          ON CONFLICT (id) DO UPDATE SET booking_number=EXCLUDED.booking_number, profile_id=EXCLUDED.profile_id, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, test_name=EXCLUDED.test_name, sample_type=EXCLUDED.sample_type, collection_address=EXCLUDED.collection_address, collection_date=EXCLUDED.collection_date, collection_slot=EXCLUDED.collection_slot, price=EXCLUDED.price, status=EXCLUDED.status, payment_status=EXCLUDED.payment_status, payment_id=EXCLUDED.payment_id, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.booking_number, row.id)), str(row.profile_id), str(first(row.patient_name, row.patientName)),
          str(first(row.phone, row.patient_phone)), str(first(row.test_name, row.testName)), str(first(row.sample_type, row.sampleType)),
          str(first(row.collection_address, row.collectionAddress)), str(first(row.collection_date, row.collectionDate)),
          str(first(row.collection_slot, row.collectionSlot)), num(row.price), str(row.status),
          str(first(row.payment_status, row.paymentStatus)), str(first(row.payment_id, row.paymentId)),
          str(first(row.payment_method, row.paymentMethod)), createdAt, updatedAt, json,
        ],
      };

    case 'doctors':
      return {
        text: `INSERT INTO doctors (id, doctor_id, name, specialty, qualification, experience, hospital, fee, is_active, is_available, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET doctor_id=EXCLUDED.doctor_id, name=EXCLUDED.name, specialty=EXCLUDED.specialty, qualification=EXCLUDED.qualification, experience=EXCLUDED.experience, hospital=EXCLUDED.hospital, fee=EXCLUDED.fee, is_active=EXCLUDED.is_active, is_available=EXCLUDED.is_available, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.doctor_id), str(row.name, 'Doctor'), str(row.specialty), str(row.qualification),
          str(row.experience), str(row.hospital), num(first(row.fee, row.consultation_fee)),
          bool(row.is_active, true), bool(row.is_available, true),
          str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'doctor_appointments':
      return {
        text: `INSERT INTO doctor_appointments (id, appointment_number, profile_id, doctor_id, doctor_name, specialty, patient_name, phone, appointment_date, appointment_time, consultation_type, fee, status, payment_status, payment_id, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)
          ON CONFLICT (id) DO UPDATE SET appointment_number=EXCLUDED.appointment_number, profile_id=EXCLUDED.profile_id, doctor_id=EXCLUDED.doctor_id, doctor_name=EXCLUDED.doctor_name, specialty=EXCLUDED.specialty, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, appointment_date=EXCLUDED.appointment_date, appointment_time=EXCLUDED.appointment_time, consultation_type=EXCLUDED.consultation_type, fee=EXCLUDED.fee, status=EXCLUDED.status, payment_status=EXCLUDED.payment_status, payment_id=EXCLUDED.payment_id, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.appointment_number, row.id)), str(row.profile_id), str(row.doctor_id),
          str(first(row.doctor_name, row.doctorName)), str(row.specialty), str(first(row.patient_name, row.patientName)),
          str(first(row.phone, row.patient_phone)), str(first(row.appointment_date, row.date)),
          str(first(row.appointment_time, row.time)), str(first(row.consultation_type, row.consultationType)),
          num(first(row.fee, row.price)), str(row.status), str(first(row.payment_status, row.paymentStatus)),
          str(first(row.payment_id, row.paymentId)), str(first(row.payment_method, row.paymentMethod)),
          createdAt, updatedAt, json,
        ],
      };

    case 'physiotherapy_services':
      return {
        text: `INSERT INTO physiotherapy_services (id, service_code, title, category, mrp, price, discount_percent, session_duration, is_active, is_available, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET service_code=EXCLUDED.service_code, title=EXCLUDED.title, category=EXCLUDED.category, mrp=EXCLUDED.mrp, price=EXCLUDED.price, discount_percent=EXCLUDED.discount_percent, session_duration=EXCLUDED.session_duration, is_active=EXCLUDED.is_active, is_available=EXCLUDED.is_available, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.service_code), str(first(row.title, row.name, row.service_name)),
          str(row.category), num(row.mrp), num(first(row.price, row.fees)),
          num(first(row.discount_percent, row.discount)), str(first(row.session_duration, row.duration)),
          bool(row.is_active, true), bool(row.is_available, true),
          str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'physiotherapy_bookings':
      return {
        text: `INSERT INTO physiotherapy_bookings (id, booking_number, profile_id, service_id, service_name, patient_name, phone, preferred_date, preferred_slot, visit_type, price, status, payment_status, payment_id, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
          ON CONFLICT (id) DO UPDATE SET booking_number=EXCLUDED.booking_number, profile_id=EXCLUDED.profile_id, service_id=EXCLUDED.service_id, service_name=EXCLUDED.service_name, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, preferred_date=EXCLUDED.preferred_date, preferred_slot=EXCLUDED.preferred_slot, visit_type=EXCLUDED.visit_type, price=EXCLUDED.price, status=EXCLUDED.status, payment_status=EXCLUDED.payment_status, payment_id=EXCLUDED.payment_id, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.booking_number, row.id)), str(row.profile_id), str(row.service_id),
          str(first(row.service_name, row.serviceName)), str(first(row.patient_name, row.patientName)),
          str(first(row.phone, row.patient_phone)), str(first(row.preferred_date, row.date)),
          str(first(row.preferred_slot, row.time)), str(first(row.visit_type, row.visitType)),
          num(first(row.price, row.fees)), str(row.status), str(first(row.payment_status, row.paymentStatus)),
          str(first(row.payment_id, row.paymentId)), str(first(row.payment_method, row.paymentMethod)),
          createdAt, updatedAt, json,
        ],
      };

    case 'surgery_bookings':
      return {
        text: `INSERT INTO surgery_bookings (id, booking_number, profile_id, package_id, surgery_name, hospital_preference, patient_name, phone, preferred_date, price, status, payment_status, payment_id, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb)
          ON CONFLICT (id) DO UPDATE SET booking_number=EXCLUDED.booking_number, profile_id=EXCLUDED.profile_id, package_id=EXCLUDED.package_id, surgery_name=EXCLUDED.surgery_name, hospital_preference=EXCLUDED.hospital_preference, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, preferred_date=EXCLUDED.preferred_date, price=EXCLUDED.price, status=EXCLUDED.status, payment_status=EXCLUDED.payment_status, payment_id=EXCLUDED.payment_id, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.booking_number, row.id)), str(row.profile_id), str(row.package_id),
          str(first(row.surgery_name, row.surgeryName)), str(first(row.hospital_preference, row.hospital)),
          str(first(row.patient_name, row.patientName)), str(first(row.phone, row.patient_phone)),
          str(first(row.preferred_date, row.date)), num(row.price), str(row.status),
          str(first(row.payment_status, row.paymentStatus)), str(first(row.payment_id, row.paymentId)),
          str(first(row.payment_method, row.paymentMethod)), createdAt, updatedAt, json,
        ],
      };

    case 'wellness_packages':
      return {
        text: `INSERT INTO wellness_packages (id, package_code, title, category, mrp, price, discount_percent, duration, is_active, image_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
          ON CONFLICT (id) DO UPDATE SET package_code=EXCLUDED.package_code, title=EXCLUDED.title, category=EXCLUDED.category, mrp=EXCLUDED.mrp, price=EXCLUDED.price, discount_percent=EXCLUDED.discount_percent, duration=EXCLUDED.duration, is_active=EXCLUDED.is_active, image_url=EXCLUDED.image_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.package_code), str(first(row.title, row.name, row.package_name)),
          str(row.category), num(row.mrp), num(first(row.price, row.starting_price)),
          num(first(row.discount_percent, row.discount)), str(row.duration),
          bool(row.is_active, true), str(first(row.image_url, row.imageUrl, row.image)), createdAt, updatedAt, json,
        ],
      };

    case 'wellness_bookings':
      return {
        text: `INSERT INTO wellness_bookings (id, booking_number, profile_id, package_id, package_name, patient_name, phone, booking_date, preferred_slot, price, status, payment_status, payment_id, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb)
          ON CONFLICT (id) DO UPDATE SET booking_number=EXCLUDED.booking_number, profile_id=EXCLUDED.profile_id, package_id=EXCLUDED.package_id, package_name=EXCLUDED.package_name, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, booking_date=EXCLUDED.booking_date, preferred_slot=EXCLUDED.preferred_slot, price=EXCLUDED.price, status=EXCLUDED.status, payment_status=EXCLUDED.payment_status, payment_id=EXCLUDED.payment_id, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.booking_number, row.id)), str(row.profile_id), str(row.package_id),
          str(first(row.package_name, row.packageName)), str(first(row.patient_name, row.patientName)),
          str(first(row.phone, row.patient_phone)), str(first(row.booking_date, row.date)),
          str(first(row.preferred_slot, row.time)), num(row.price), str(row.status),
          str(first(row.payment_status, row.paymentStatus)), str(first(row.payment_id, row.paymentId)),
          str(first(row.payment_method, row.paymentMethod)), createdAt, updatedAt, json,
        ],
      };

    case 'payments':
      return {
        text: `INSERT INTO payments (id, transaction_id, razorpay_order_id, razorpay_payment_id, profile_id, booking_id, booking_type, customer_name, customer_phone, amount, currency, payment_status, payment_method, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)
          ON CONFLICT (id) DO UPDATE SET transaction_id=EXCLUDED.transaction_id, razorpay_order_id=EXCLUDED.razorpay_order_id, razorpay_payment_id=EXCLUDED.razorpay_payment_id, profile_id=EXCLUDED.profile_id, booking_id=EXCLUDED.booking_id, booking_type=EXCLUDED.booking_type, customer_name=EXCLUDED.customer_name, customer_phone=EXCLUDED.customer_phone, amount=EXCLUDED.amount, currency=EXCLUDED.currency, payment_status=EXCLUDED.payment_status, payment_method=EXCLUDED.payment_method, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.transaction_id), str(row.razorpay_order_id), str(row.razorpay_payment_id),
          str(row.profile_id), str(row.booking_id), str(row.booking_type), str(row.customer_name),
          str(first(row.customer_phone, row.phone)), num(row.amount), str(row.currency, 'INR'),
          str(row.payment_status), str(row.payment_method), createdAt, updatedAt, json,
        ],
      };

    case 'inquiries':
      return {
        text: `INSERT INTO inquiries (id, ticket_number, profile_id, name, email, phone, subject, category, priority, status, is_resolved, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
          ON CONFLICT (id) DO UPDATE SET ticket_number=EXCLUDED.ticket_number, profile_id=EXCLUDED.profile_id, name=EXCLUDED.name, email=EXCLUDED.email, phone=EXCLUDED.phone, subject=EXCLUDED.subject, category=EXCLUDED.category, priority=EXCLUDED.priority, status=EXCLUDED.status, is_resolved=EXCLUDED.is_resolved, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.ticket_number, row.id)), str(row.profile_id), str(row.name), str(row.email),
          str(row.phone), str(row.subject), str(row.category), str(row.priority), str(row.status),
          bool(row.is_resolved, false), createdAt, updatedAt, json,
        ],
      };

    case 'audit_logs':
      return {
        text: `INSERT INTO audit_logs (id, event_id, action, module, severity, status, user_email, user_name, role, ip_address, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
          ON CONFLICT (id) DO UPDATE SET event_id=EXCLUDED.event_id, action=EXCLUDED.action, module=EXCLUDED.module, severity=EXCLUDED.severity, status=EXCLUDED.status, user_email=EXCLUDED.user_email, user_name=EXCLUDED.user_name, role=EXCLUDED.role, ip_address=EXCLUDED.ip_address, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.event_id, row.id)), str(row.action), str(row.module), str(row.severity),
          str(row.status), str(row.user_email), str(row.user_name), str(row.role), str(row.ip_address),
          createdAt, updatedAt, json,
        ],
      };

    case 'reviews':
      return {
        text: `INSERT INTO reviews (id, review_number, patient_name, patient_phone, service_name, rating, comment, status, is_published, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
          ON CONFLICT (id) DO UPDATE SET review_number=EXCLUDED.review_number, patient_name=EXCLUDED.patient_name, patient_phone=EXCLUDED.patient_phone, service_name=EXCLUDED.service_name, rating=EXCLUDED.rating, comment=EXCLUDED.comment, status=EXCLUDED.status, is_published=EXCLUDED.is_published, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.review_number, row.id)), str(first(row.patient_name, row.author)),
          str(first(row.patient_phone, row.phone)), str(first(row.service_name, row.service)),
          num(row.rating), str(first(row.comment, row.message)), str(row.status),
          bool(first(row.is_published, row.isPublished), false), createdAt, updatedAt, json,
        ],
      };

    case 'prescriptions':
      return {
        text: `INSERT INTO prescriptions (id, prescription_number, profile_id, patient_name, phone, doctor_name, status, file_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
          ON CONFLICT (id) DO UPDATE SET prescription_number=EXCLUDED.prescription_number, profile_id=EXCLUDED.profile_id, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, doctor_name=EXCLUDED.doctor_name, status=EXCLUDED.status, file_url=EXCLUDED.file_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.prescription_number, row.id)), str(row.profile_id),
          str(first(row.patient_name, row.patientName)), str(first(row.phone, row.patient_phone)),
          str(first(row.doctor_name, row.doctorName)), str(row.status),
          str(first(row.file_url, row.fileUrl, row.image_url)), createdAt, updatedAt, json,
        ],
      };

    case 'login_history':
      return {
        text: `INSERT INTO login_history (id, profile_id, phone, role, status, ip_address, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
          ON CONFLICT (id) DO UPDATE SET profile_id=EXCLUDED.profile_id, phone=EXCLUDED.phone, role=EXCLUDED.role, status=EXCLUDED.status, ip_address=EXCLUDED.ip_address, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.profile_id), str(row.phone), str(row.role), str(row.status), str(row.ip_address), createdAt, updatedAt, json],
      };

    case 'notifications':
      return {
        text: `INSERT INTO notifications (id, profile_id, phone, patient_name, sender, action_text, category, status, ref_id, is_read, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
          ON CONFLICT (id) DO UPDATE SET profile_id=EXCLUDED.profile_id, phone=EXCLUDED.phone, patient_name=EXCLUDED.patient_name, sender=EXCLUDED.sender, action_text=EXCLUDED.action_text, category=EXCLUDED.category, status=EXCLUDED.status, ref_id=EXCLUDED.ref_id, is_read=EXCLUDED.is_read, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(row.profile_id), str(first(row.phone, row.patientPhone)),
          str(first(row.patient_name, row.patientName)), str(row.sender),
          str(first(row.action_text, row.actionText)), str(row.category), str(row.status),
          str(first(row.ref_id, row.refId)), bool(first(row.read, row.is_read, row.isRead), false),
          createdAt, updatedAt, json,
        ],
      };

    case 'patient_otps':
      return {
        text: `INSERT INTO patient_otps (id, phone, status, expires_at, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
          ON CONFLICT (id) DO UPDATE SET phone=EXCLUDED.phone, status=EXCLUDED.status, expires_at=EXCLUDED.expires_at, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.phone), str(row.status), num(row.expires_at), createdAt, updatedAt, json],
      };

    case 'health_records':
      return {
        text: `INSERT INTO health_records (id, profile_id, patient_name, phone, record_type, title, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
          ON CONFLICT (id) DO UPDATE SET profile_id=EXCLUDED.profile_id, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, record_type=EXCLUDED.record_type, title=EXCLUDED.title, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(row.profile_id), str(first(row.patient_name, row.patientName)), str(row.phone), str(first(row.record_type, row.type)), str(first(row.title, row.name)), createdAt, updatedAt, json],
      };

    case 'reports':
      return {
        text: `INSERT INTO reports (id, report_id, booking_id, profile_id, patient_name, phone, test_name, status, is_published, report_url, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
          ON CONFLICT (id) DO UPDATE SET report_id=EXCLUDED.report_id, booking_id=EXCLUDED.booking_id, profile_id=EXCLUDED.profile_id, patient_name=EXCLUDED.patient_name, phone=EXCLUDED.phone, test_name=EXCLUDED.test_name, status=EXCLUDED.status, is_published=EXCLUDED.is_published, report_url=EXCLUDED.report_url, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [
          recordId, str(first(row.report_id, row.id)), str(first(row.booking_id, row.bookingId, row.booking_number)),
          str(row.profile_id), str(first(row.patient_name, row.patientName)), str(first(row.phone, row.patient_phone)),
          str(first(row.test_name, row.testName, row.package_name)), str(first(row.report_status, row.status)),
          bool(first(row.is_published, row.isPublished), false), str(first(row.report_url, row.reportUrl, row.file_url)),
          createdAt, updatedAt, json,
        ],
      };

    case 'system_settings':
      return {
        text: `INSERT INTO system_settings (id, setting_key, setting_value, created_at, updated_at, data_json)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb)
          ON CONFLICT (id) DO UPDATE SET setting_key=EXCLUDED.setting_key, setting_value=EXCLUDED.setting_value, updated_at=EXCLUDED.updated_at, data_json=EXCLUDED.data_json`,
        values: [recordId, str(first(row.setting_key, row.key, row.id)), str(first(row.setting_value, row.value)), createdAt, updatedAt, json],
      };

    default:
      throw new Error(`No PostgreSQL schema mapping for table: ${table}`);
  }
};
