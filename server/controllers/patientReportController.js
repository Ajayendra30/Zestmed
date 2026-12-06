import { basename, extname } from 'node:path';
import { getModel } from '../models/index.js';
import { createSignedStorageToken, readFileFromStorage } from '../dataStore.js';
import { createZipArchive } from '../utils/zipArchive.js';
import { createReportSummaryPdf } from '../utils/reportPdf.js';
import { ApiError } from '../utils/apiError.js';
import { DEFAULT_LAB_PARTNER } from '../bookingApiService.js';

const MAX_REPORT_BYTES = 20 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const REPORT_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const normalizePhone = (value) => String(value || '').replace(/\D/g, '').slice(-10);
const firstValue = (...values) => values.find((value) => value !== null && value !== undefined && String(value).trim() !== '');
const asArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};
const sanitizeFindings = (value) => asArray(value).map((item) => ({
  name: String(item?.name || item?.parameter || '').slice(0, 200),
  value: String(item?.value ?? '').slice(0, 200),
  unit: String(item?.unit || '').slice(0, 80),
  normalRange: String(item?.normalRange || item?.referenceRange || '').slice(0, 120),
  status: String(item?.status || item?.flag || '').slice(0, 80),
})).filter((item) => item.name || item.value);
const asBoolean = (value) => value === true || value === 1 || String(value || '').toLowerCase() === 'true';
const statusText = (value) => String(value || '').trim().toLowerCase().replaceAll('_', ' ').replaceAll('-', ' ');
const isCancelled = (row) => /(cancel|reject|declin|no show|refunded)/i.test(String(row.status || row.booking_status || ''));
const reportId = (row) => String(firstValue(row.booking_number, row.booking_id, row.bookingId, row.order_number, row.id, row.report_id) || '').trim();
const rowPhone = (row) => normalizePhone(firstValue(row.phone, row.patient_phone, row.patientPhone, row.customer_phone, row.phone_number));

const findPatientContext = async (user) => {
  const phone = normalizePhone(user?.phone || user?.contact);
  if (!phone) throw new ApiError(403, 'A verified patient account is required to access reports.', 'PATIENT_ACCOUNT_REQUIRED');
  const profileRows = await getModel('profiles').findAll(user, { limit: 500 });
  const profile = profileRows.find((row) => normalizePhone(row.phone) === phone);
  if (!profile) throw new ApiError(403, 'The patient profile for this session could not be verified.', 'PATIENT_PROFILE_REQUIRED');
  return { phone, profile };
};

const ownedByPatient = (row, patient) => {
  if (!row || !patient) return false;
  if (row.profile_id) return String(row.profile_id) === String(patient.profile.id);
  if (rowPhone(row)) return rowPhone(row) === patient.phone;
  return String(row.user_id || row.userId || '') === String(patient.profile.id);
};

const isReportPublished = (row) => {
  const status = statusText(firstValue(row.report_status, row.status, row.booking_status, row.bookingStatus));
  const hasReportContent = Boolean(firstValue(row.report_url, row.reportUrl, row.file_url, row.fileUrl)) ||
    asArray(firstValue(row.report_data, row.reportData, row.findings)).length > 0;
  return asBoolean(firstValue(row.is_published, row.isPublished, row.published)) ||
    /report published|signed and published|report ready|published/.test(status) ||
    (hasReportContent && /^(completed|complete|ready)$/.test(status));
};

const isActionRequired = (row, findings) => {
  if (asBoolean(firstValue(row.action_required, row.actionRequired, row.has_abnormal, row.hasAbnormal))) return true;
  if (/action required|critical|abnormal/.test(statusText(row.report_status || row.status))) return true;
  return findings.some((finding) => /^(action required|abnormal|critical|high|low|flagged)$/.test(statusText(finding?.status || finding?.flag || finding?.interpretation)));
};

const mimeFromReference = (reference, fileName = '') => {
  const path = String(fileName || reference || '').split(/[?#]/)[0].toLowerCase();
  const extension = extname(path);
  return ({ '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[extension] || '';
};

const reportFileReference = (row) => String(firstValue(row.report_url, row.reportUrl, row.file_url, row.fileUrl, row.file_path, row.filePath) || '').trim();
const isSupportedFileReference = (value) => {
  const reference = String(value || '').trim();
  return /^data:/i.test(reference) || /^storage:\/\/(lab-tests|medicines)\//i.test(reference) ||
    /^\/api\/storage\/file\?/i.test(reference) || /^(lab-tests|medicines)\//i.test(reference);
};

const deriveMimeType = (row) => {
  const reference = reportFileReference(row);
  const dataMatch = /^data:([^;,]+)(?:;base64)?,/i.exec(reference);
  const explicit = String(firstValue(row.report_mime_type, row.reportMimeType, row.file_type, row.fileType) || '').split(';')[0].toLowerCase();
  return dataMatch?.[1]?.toLowerCase() || (REPORT_MIME_TYPES.has(explicit) ? explicit : '') || mimeFromReference(reference, firstValue(row.report_file_name, row.reportFileName, row.file_name, row.fileName));
};

const addBookingReports = async (patient, table, category, relatedReports, reportMap) => {
  const allBookings = await getModel(table).findAll({ ...patient.profile, phone: patient.phone, role: 'Patient' }, { orders: [{ column: 'created_at', ascending: false }], limit: 2000 });
  const bookings = allBookings.filter((booking) => ownedByPatient(booking, patient) && !isCancelled(booking));

  for (const booking of bookings) {
    const bookingRef = reportId(booking);
    if (!bookingRef) continue;
    const attached = relatedReports.find((report) =>
      [report.booking_id, report.bookingId, report.booking_number, report.order_number].some((value) => String(value || '') === bookingRef)
    );
    const merged = { ...booking, ...(attached || {}) };
    const findings = asArray(firstValue(merged.report_data, merged.reportData, merged.findings));
    const published = isReportPublished(merged);
    const actionRequired = published && isActionRequired(merged, findings);
    const id = `${category}:${bookingRef}`;
    const testName = firstValue(merged.test_name, merged.testName, merged.package_name, merged.packageName, merged.service_name, merged.serviceName, merged.title, 'Diagnostic report');
    const hasAttachedFile = isSupportedFileReference(reportFileReference(merged)) && REPORT_MIME_TYPES.has(deriveMimeType(merged));
    const hasResultsSummary = published && findings.length > 0;
    const labId = firstValue(merged.lab_id, merged.labId, merged.laboratory_id, bookingRef);
    const mapped = {
      id,
      bookingId: bookingRef,
      labId,
      category,
      test: String(testName),
      testName: String(testName),
      subtitle: firstValue(merged.sample_type, merged.sampleType, merged.specimen, merged.parameters_summary, merged.parametersSummary, ''),
      date: firstValue(merged.test_date, merged.testDate, merged.collection_date, merged.collectionDate, merged.booking_date, merged.bookingDate, merged.date, merged.created_at),
      publishedAt: firstValue(merged.published_at, merged.publishedAt, published ? merged.updated_at : null),
      status: !published ? 'Pending' : actionRequired ? 'Action Required' : 'Completed',
      isPublished: published,
      hasAbnormal: actionRequired,
      reportData: published ? sanitizeFindings(findings) : [],
      reportFileName: hasAttachedFile
        ? firstValue(merged.report_file_name, merged.reportFileName, merged.file_name, merged.fileName, '')
        : hasResultsSummary ? `ZESTMED_${labId}_Results_Summary.pdf`
          : firstValue(merged.report_file_name, merged.reportFileName, merged.file_name, merged.fileName, ''),
      fileAvailable: published && (hasAttachedFile || hasResultsSummary),
      fileSource: hasAttachedFile ? 'attached' : hasResultsSummary ? 'results_summary' : '',
      fileMimeType: published ? (deriveMimeType(merged) || (hasResultsSummary ? 'application/pdf' : '')) : '',
      pathologist: firstValue(merged.pathologist, merged.reporting_doctor, merged.reportingDoctor, ''),
      pathologistNote: firstValue(merged.pathologist_note, merged.pathologistNote, ''),
      patientName: firstValue(merged.patient_name, merged.patientName, patient.profile.full_name, patient.profile.name, 'Patient'),
      patientPhone: patient.phone,
      patientId: firstValue(merged.patient_id, merged.patientId, patient.profile.uhid, patient.profile.id),
      patientAge: firstValue(merged.patient_age, merged.patientAge, patient.profile.age, ''),
      patientGender: firstValue(merged.patient_gender, merged.patientGender, patient.profile.gender, ''),
      labName: firstValue(merged.lab_name, merged.labName, merged.laboratory_name, merged.laboratoryName, merged.assigned_lab_name, DEFAULT_LAB_PARTNER.lab_name),
      labLocation: firstValue(merged.lab_location, merged.labLocation, merged.laboratory_location, merged.laboratoryLocation, DEFAULT_LAB_PARTNER.lab_location),
      labPhone: firstValue(merged.lab_phone, merged.labPhone, DEFAULT_LAB_PARTNER.lab_phone),
      labEmail: firstValue(merged.lab_email, merged.labEmail, DEFAULT_LAB_PARTNER.lab_email),
      sourceTable: table,
      sourceReference: bookingRef,
      reportRecordId: attached?.id || attached?.report_id || null,
      _row: merged,
    };
    reportMap.set(id, mapped);
  }
};

const makePatientReports = async (user) => {
  const patient = await findPatientContext(user);
  const allReports = await getModel('reports').findAll({ ...patient.profile, phone: patient.phone, role: 'Patient' }, { orders: [{ column: 'created_at', ascending: false }], limit: 2000 });
  const reports = allReports.filter((row) => ownedByPatient(row, patient));
  const result = new Map();
  await addBookingReports(patient, 'test_bookings', 'diagnostic', reports, result);
  await addBookingReports(patient, 'wellness_bookings', 'wellness_package', reports, result);

  // Legacy standalone report rows are included only when they are explicitly owned by this profile.
  for (const row of reports) {
    const reference = reportId(row);
    if (!reference) continue;
    const existing = [...result.values()].find((item) => item.bookingId === reference);
    if (existing) continue;
    const findings = asArray(firstValue(row.report_data, row.reportData, row.findings));
    const published = isReportPublished(row);
    const actionRequired = published && isActionRequired(row, findings);
    const category = /wellness|package|health/.test(statusText(firstValue(row.category, row.service_type, row.booking_type))) ? 'wellness_package' : 'diagnostic';
    const labId = firstValue(row.lab_id, row.labId, row.booking_number, reference);
    const hasAttachedFile = isSupportedFileReference(reportFileReference(row)) && REPORT_MIME_TYPES.has(deriveMimeType(row));
    const hasResultsSummary = published && findings.length > 0;
    const mapped = {
      id: `${category}:${reference}`, bookingId: reference, labId, category,
      test: String(firstValue(row.test_name, row.testName, row.package_name, row.packageName, row.name, 'Diagnostic report')),
      testName: String(firstValue(row.test_name, row.testName, row.package_name, row.packageName, row.name, 'Diagnostic report')),
      subtitle: firstValue(row.sample_type, row.specimen, ''), date: firstValue(row.test_date, row.collection_date, row.booking_date, row.date, row.created_at),
      publishedAt: firstValue(row.published_at, row.publishedAt, ''), status: !published ? 'Pending' : actionRequired ? 'Action Required' : 'Completed',
      isPublished: published, hasAbnormal: actionRequired, reportData: published ? sanitizeFindings(findings) : [],
      reportFileName: hasAttachedFile
        ? firstValue(row.report_file_name, row.reportFileName, row.file_name, row.fileName, '')
        : hasResultsSummary ? `ZESTMED_${labId}_Results_Summary.pdf`
          : firstValue(row.report_file_name, row.reportFileName, row.file_name, row.fileName, ''),
      fileAvailable: published && (hasAttachedFile || hasResultsSummary),
      fileSource: hasAttachedFile ? 'attached' : hasResultsSummary ? 'results_summary' : '',
      fileMimeType: published ? (deriveMimeType(row) || (hasResultsSummary ? 'application/pdf' : '')) : '',
      pathologist: firstValue(row.pathologist, row.reporting_doctor, ''), pathologistNote: firstValue(row.pathologist_note, ''),
      patientName: firstValue(row.patient_name, row.patientName, patient.profile.full_name, patient.profile.name, 'Patient'), patientPhone: patient.phone,
      patientId: firstValue(row.patient_id, row.patientId, patient.profile.uhid, patient.profile.id), patientAge: firstValue(row.patient_age, patient.profile.age, ''),
      patientGender: firstValue(row.patient_gender, patient.profile.gender, ''), labName: firstValue(row.lab_name, row.labName, DEFAULT_LAB_PARTNER.lab_name),
      labLocation: firstValue(row.lab_location, row.labLocation, DEFAULT_LAB_PARTNER.lab_location), labPhone: firstValue(row.lab_phone, row.labPhone, DEFAULT_LAB_PARTNER.lab_phone), labEmail: firstValue(row.lab_email, row.labEmail, DEFAULT_LAB_PARTNER.lab_email),
      sourceTable: 'reports', sourceReference: reference, reportRecordId: row.id || null, _row: row,
    };
    result.set(mapped.id, mapped);
  }
  return { patient, reports: [...result.values()].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))) };
};

const publicReport = ({ _row, ...report }) => report;

export const listPatientReports = async (req, res) => {
  const { reports } = await makePatientReports(req.user);
  const counts = {
    total: reports.length,
    completed: reports.filter((report) => report.isPublished).length,
    pending: reports.filter((report) => report.status === 'Pending').length,
    actionRequired: reports.filter((report) => report.status === 'Action Required').length,
  };
  const reportLab = reports.find((report) => report.labName) || null;
  const labPartner = reportLab
    ? { name: reportLab.labName, location: reportLab.labLocation, phone: reportLab.labPhone, email: reportLab.labEmail }
    : {
        name: DEFAULT_LAB_PARTNER.lab_name,
        location: DEFAULT_LAB_PARTNER.lab_location,
        phone: DEFAULT_LAB_PARTNER.lab_phone,
        email: DEFAULT_LAB_PARTNER.lab_email,
      };
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, data: { reports: reports.map(publicReport), counts, labPartner } });
};

const findOwnedReport = async (user, id) => {
  const { reports } = await makePatientReports(user);
  return reports.find((report) => report.id === id || report.bookingId === id || report.reportRecordId === id) || null;
};

const buildLabReportRecord = (merged, category, bookingRef, attached = null) => {
  const findings = asArray(firstValue(merged.report_data, merged.reportData, merged.findings));
  const published = isReportPublished(merged);
  const id = `${category}:${bookingRef}`;
  const labId = firstValue(merged.lab_id, merged.labId, merged.laboratory_id, bookingRef);
  const testName = firstValue(merged.test_name, merged.testName, merged.package_name, merged.packageName, merged.service_name, merged.serviceName, merged.title, 'Diagnostic report');
  const hasAttachedFile = isSupportedFileReference(reportFileReference(merged)) && REPORT_MIME_TYPES.has(deriveMimeType(merged));
  const hasResultsSummary = published && findings.length > 0;
  return {
    id,
    bookingId: bookingRef,
    labId,
    category,
    test: String(testName),
    testName: String(testName),
    date: firstValue(merged.test_date, merged.testDate, merged.collection_date, merged.collectionDate, merged.booking_date, merged.bookingDate, merged.date, merged.created_at),
    publishedAt: firstValue(merged.published_at, merged.publishedAt, published ? merged.updated_at : null),
    isPublished: published,
    reportData: published ? sanitizeFindings(findings) : [],
    reportFileName: hasAttachedFile
      ? firstValue(merged.report_file_name, merged.reportFileName, merged.file_name, merged.fileName, '')
      : hasResultsSummary ? `ZESTMED_${labId}_Results_Summary.pdf`
        : firstValue(merged.report_file_name, merged.reportFileName, merged.file_name, merged.fileName, ''),
    pathologist: firstValue(merged.pathologist, merged.reporting_doctor, merged.reportingDoctor, ''),
    patientName: firstValue(merged.patient_name, merged.patientName, 'Patient'),
    patientPhone: rowPhone(merged),
    patientId: firstValue(merged.patient_id, merged.patientId, ''),
    patientAge: firstValue(merged.patient_age, merged.patientAge, ''),
    patientGender: firstValue(merged.patient_gender, merged.patientGender, ''),
    labName: firstValue(merged.lab_name, merged.labName, merged.laboratory_name, merged.laboratoryName, merged.assigned_lab_name, DEFAULT_LAB_PARTNER.lab_name),
    labLocation: firstValue(merged.lab_location, merged.labLocation, merged.laboratory_location, merged.laboratoryLocation, DEFAULT_LAB_PARTNER.lab_location),
    reportRecordId: attached?.id || attached?.report_id || null,
    _row: merged,
  };
};

const findBookingReportForLabStaff = async (user, id) => {
  const target = String(id || '').trim();
  if (!target) return null;
  const reports = await getModel('reports').findAll(user, { orders: [{ column: 'created_at', ascending: false }], limit: 2000 });

  for (const [table, category] of [['test_bookings', 'diagnostic'], ['wellness_bookings', 'wellness_package']]) {
    const bookings = await getModel(table).findAll(user, { orders: [{ column: 'created_at', ascending: false }], limit: 2000 });
    for (const booking of bookings) {
      const bookingRef = reportId(booking);
      if (!bookingRef) continue;
      const attached = reports.find((report) =>
        [report.booking_id, report.bookingId, report.booking_number, report.order_number].some((value) => String(value || '') === bookingRef)
      );
      const compositeId = `${category}:${bookingRef}`;
      if (target === compositeId || target === bookingRef || target === String(booking.id || '') || (attached && target === String(attached.id || ''))) {
        return buildLabReportRecord({ ...booking, ...(attached || {}) }, category, bookingRef, attached);
      }
    }
  }

  for (const row of reports) {
    const ref = reportId(row);
    const category = /wellness|package|health/.test(statusText(firstValue(row.category, row.service_type, row.booking_type))) ? 'wellness_package' : 'diagnostic';
    if (target === `${category}:${ref}` || target === ref || target === String(row.id || '')) {
      return buildLabReportRecord(row, category, ref || String(row.id || ''), row);
    }
  }
  return null;
};

const safeFileName = (value, fallback) => {
  const fileName = basename(String(value || fallback || 'Diagnostic_Report').replace(/[\\/\0]/g, '_'))
    .replace(/[^\p{L}\p{N}._ -]/gu, '_').trim().slice(0, 120);
  return fileName || fallback || 'Diagnostic_Report';
};

const parseStorageReference = (reference) => {
  const value = String(reference || '').trim();
  const storage = /^storage:\/\/(lab-tests|medicines)\/(.+)$/i.exec(value);
  if (storage) return { bucket: storage[1].toLowerCase(), path: storage[2] };
  if (/^\/api\/storage\/file\?/i.test(value)) {
    const parsed = new URL(value, 'http://zestmed.local');
    const bucket = parsed.searchParams.get('bucket');
    const path = parsed.searchParams.get('path');
    if (['lab-tests', 'medicines'].includes(bucket) && path) return { bucket, path };
  }
  const prefixed = /^(lab-tests|medicines)\/(.+)$/i.exec(value);
  return prefixed ? { bucket: prefixed[1].toLowerCase(), path: prefixed[2] } : null;
};

const readResultsSummary = (report) => {
  if (!Array.isArray(report.reportData) || report.reportData.length === 0) {
    throw new ApiError(404, 'No published report document or result data is available for download.', 'REPORT_FILE_NOT_FOUND');
  }
  let buffer;
  try {
    buffer = createReportSummaryPdf(report);
  } catch {
    throw new ApiError(500, 'The published results could not be rendered into a report summary.', 'REPORT_SUMMARY_FAILED');
  }
  const fileName = safeFileName(report.reportFileName, `ZESTMED_${safeFileName(report.labId, 'Report')}_Results_Summary.pdf`);
  return { buffer, contentType: 'application/pdf', fileName };
};

const readReportDocument = async (report) => {
  if (!report?.isPublished) throw new ApiError(409, 'This report has not been published yet.', 'REPORT_NOT_PUBLISHED');
  const row = report._row || {};
  const reference = reportFileReference(row);
  if (!reference || reference.startsWith('blob:') || /^https?:/i.test(reference) ||
    (/^data:/i.test(reference) && !REPORT_MIME_TYPES.has(deriveMimeType(row)))) {
    return readResultsSummary(report);
  }
  let buffer;
  let contentType = deriveMimeType(row);
  if (/^data:/i.test(reference)) {
    const match = /^data:([^;,]+);base64,([a-z0-9+/=\s]+)$/i.exec(reference);
    if (!match) throw new ApiError(400, 'The stored report file reference is invalid.', 'INVALID_REPORT_FILE');
    contentType = match[1].toLowerCase();
    if (!REPORT_MIME_TYPES.has(contentType)) throw new ApiError(415, 'This report file format is not supported.', 'UNSUPPORTED_REPORT_FORMAT');
    buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  } else {
    const storage = parseStorageReference(reference);
    if (!storage) throw new ApiError(404, 'The report file is not available in secure report storage.', 'REPORT_FILE_NOT_FOUND');
    try {
      const token = await createSignedStorageToken(storage.bucket, storage.path);
      const stored = await readFileFromStorage({ ...storage, token });
      buffer = stored.buffer;
      contentType = stored.contentType;
    } catch {
      throw new ApiError(404, 'The stored report file could not be found.', 'REPORT_FILE_NOT_FOUND');
    }
  }
  if (!buffer?.length) throw new ApiError(404, 'The stored report file is empty.', 'REPORT_FILE_NOT_FOUND');
  if (buffer.length > MAX_REPORT_BYTES) throw new ApiError(413, 'The report exceeds the 20 MB download limit.', 'REPORT_TOO_LARGE');
  if (!REPORT_MIME_TYPES.has(contentType)) throw new ApiError(415, 'This report file format is not supported.', 'UNSUPPORTED_REPORT_FORMAT');
  const signatureValid = contentType === 'application/pdf'
    ? buffer.subarray(0, 5).toString('ascii') === '%PDF-'
    : contentType === 'image/jpeg'
      ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : contentType === 'image/png'
        ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (!signatureValid) throw new ApiError(415, 'The saved report file contents are invalid for this format.', 'INVALID_REPORT_FILE');
  const fileName = safeFileName(firstValue(report.reportFileName, row.report_file_name, row.reportFileName, row.file_name, row.fileName), `${report.labId || 'Diagnostic_Report'}${contentType === 'application/pdf' ? '.pdf' : contentType === 'image/png' ? '.png' : contentType === 'image/webp' ? '.webp' : '.jpg'}`);
  return { buffer, contentType, fileName };
};

const setFileHeaders = (res, document, disposition) => {
  const name = document.fileName.replace(/"/g, '_');
  res.set('Content-Type', document.contentType);
  res.set('Content-Length', String(document.buffer.length));
  res.set('Content-Disposition', `${disposition}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Content-Type-Options', 'nosniff');
};

export const getPatientReportFile = async (req, res) => {
  const report = await findOwnedReport(req.user, req.params.id);
  if (!report) throw new ApiError(404, 'Report was not found for this patient account.', 'REPORT_NOT_FOUND');
  const document = await readReportDocument(report);
  setFileHeaders(res, document, req.query.download === '1' ? 'attachment' : 'inline');
  res.send(document.buffer);
};

export const getLabReportFile = async (req, res) => {
  const report = await findBookingReportForLabStaff(req.user, req.params.id);
  if (!report) throw new ApiError(404, 'Report was not found.', 'REPORT_NOT_FOUND');
  const document = await readReportDocument(report);
  setFileHeaders(res, document, req.query.download === '1' ? 'attachment' : 'inline');
  res.send(document.buffer);
};

export const downloadAllPatientReports = async (req, res) => {
  const { reports } = await makePatientReports(req.user);
  const entries = [];
  let totalBytes = 0;
  for (const report of reports.filter((item) => item.isPublished && item.fileAvailable)) {
    try {
      const document = await readReportDocument(report);
      if (totalBytes + document.buffer.length > MAX_ARCHIVE_BYTES) throw new ApiError(413, 'The report archive exceeds the 100 MB limit.', 'REPORT_ARCHIVE_TOO_LARGE');
      totalBytes += document.buffer.length;
      const baseName = safeFileName(document.fileName, `${safeFileName(report.labId, 'Lab_Report')}.pdf`);
      entries.push({ name: `${safeFileName(report.category, 'report')}/${safeFileName(report.labId, 'Lab_Report')}_${baseName}`, data: document.buffer });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'REPORT_ARCHIVE_TOO_LARGE') throw error;
    }
  }
  if (!entries.length) throw new ApiError(404, 'No published report files are available to download.', 'NO_REPORT_FILES');
  const archive = createZipArchive(entries);
  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', 'attachment; filename="ZESTMED_My_Reports.zip"');
  res.set('Cache-Control', 'private, no-store');
  res.set('X-Report-Count', String(entries.length));
  res.send(archive);
};
