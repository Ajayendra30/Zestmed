import { getModel, models } from '../models/index.js';

export const getDashboardSummary = async (req, res) => {
  const count = async (table) => (await getModel(table).findAll(req.user, { limit: 100000 })).length;
  const [
    patients,
    medicineOrders,
    labBookings,
    doctorAppointments,
    physiotherapyBookings,
    surgeryBookings,
    wellnessBookings,
    payments,
    inventoryItems,
  ] = await Promise.all([
    count('profiles'),
    count('orders'),
    count('test_bookings'),
    count('doctor_appointments'),
    count('physiotherapy_bookings'),
    count('surgery_bookings'),
    count('wellness_bookings'),
    count('payments'),
    count('medicines'),
  ]);
  res.json({
    success: true,
    data: {
      patients,
      medicineOrders,
      labBookings,
      doctorAppointments,
      physiotherapyBookings,
      surgeryBookings,
      wellnessBookings,
      payments,
      inventoryItems,
    },
  });
};

export const getAdminSidebarCounts = async (req, res) => {
  const count = async (table) => Number((await getModel(table).query({ operation: 'select', limit: 0 }, req.user)).count || 0);
  const [
    users,
    medicines,
    labTests,
    surgeryPackages,
    wellnessPackages,
    physiotherapyServices,
    doctors,
    doctorAppointments,
    physiotherapyBookings,
    surgeryBookings,
    labBookings,
    wellnessBookings,
    orders,
    paymentsAndRefunds,
    labExecutives,
    reports,
    prescriptions,
    supportComplaints,
  ] = await Promise.all([
    count('profiles'),
    count('medicines'),
    count('diagnostic_tests'),
    count('health_packages'),
    count('wellness_packages'),
    count('physiotherapy_services'),
    count('doctors'),
    count('doctor_appointments'),
    count('physiotherapy_bookings'),
    count('surgery_bookings'),
    count('test_bookings'),
    count('wellness_bookings'),
    count('orders'),
    count('payments'),
    count('lab_executives'),
    count('reports'),
    count('prescriptions'),
    count('inquiries'),
  ]);

  res.json({
    success: true,
    data: {
      users,
      medicines,
      labTests,
      surgeryPackages,
      wellnessPackages,
      physiotherapyServices,
      doctors,
      bookings: doctorAppointments + physiotherapyBookings + surgeryBookings + labBookings + wellnessBookings,
      orders,
      paymentsAndRefunds,
      labExecutives,
      reports,
      prescriptions,
      supportComplaints,
    },
  });
};

export const getAdminBookings = async (req, res) => {
  const tables = ['orders', 'test_bookings', 'doctor_appointments', 'physiotherapy_bookings', 'surgery_bookings', 'wellness_bookings'];
  const groups = await Promise.all(
    tables.map(async (table) => {
      const rows = await models[table].findAll(req.user, { orders: [{ column: 'created_at', ascending: false }] });
      return rows.map((row) => ({ ...row, source_table: table }));
    })
  );
  const bookings = groups.flat();
  bookings.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  res.json({ success: true, count: bookings.length, data: bookings });
};
