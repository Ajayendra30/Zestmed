// src/components/DigitalLabReportModal.jsx
import React, { useEffect, useState } from 'react';
import { 
  X, FileText, Download, Printer, Share2, CheckCircle2, 
  AlertTriangle, ShieldCheck, ExternalLink, Phone, Mail, 
  Globe, User, Info, Truck, Clock, Lock, FlaskConical
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import { fetchPatientReportFile, saveDownloadedReport } from '../services/patientReportsService';

export default function DigitalLabReportModal({ isOpen = true, onClose, booking }) {
  const { addToast } = useToast();
  const [documentUrl, setDocumentUrl] = useState('');
  const [documentMimeType, setDocumentMimeType] = useState('');
  const [documentName, setDocumentName] = useState('');
  const [documentLoading, setDocumentLoading] = useState(false);
  const [documentError, setDocumentError] = useState('');

  useEffect(() => {
    let isCurrent = true;
    let objectUrl = '';
    setDocumentUrl('');
    setDocumentMimeType('');
    setDocumentName('');
    setDocumentError('');
    if (!isOpen || !booking?.id || !booking?.fileAvailable) {
      setDocumentLoading(false);
      return undefined;
    }
    setDocumentLoading(true);
    fetchPatientReportFile(booking.id)
      .then((result) => {
        if (!isCurrent) return;
        objectUrl = URL.createObjectURL(result.blob);
        setDocumentUrl(objectUrl);
        setDocumentMimeType(result.contentType);
        setDocumentName(result.fileName);
      })
      .catch((error) => {
        if (isCurrent) setDocumentError(error?.message || 'The report preview could not be loaded.');
      })
      .finally(() => { if (isCurrent) setDocumentLoading(false); });
    return () => {
      isCurrent = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [isOpen, booking?.id, booking?.fileAvailable]);

  if (!isOpen || !booking) return null;

  const reportId = booking.id || booking.bookingId || 'Not provided';
  const testName = booking.testName || booking.test || booking.serviceName || 'Diagnostic report';
  const patientName = booking.patientName || booking.patient || 'Not provided';
  const patientAgeGender = [booking.patientAge ? `${booking.patientAge} Years` : '', booking.patientGender || '']
    .filter(Boolean).join(' / ') || booking.ageGender || 'Not provided';
  const patientPhone = booking.phone || booking.patientPhone || '';
  const patientId = booking.patientId || booking.uhid || 'Not provided';
  const sampleCollected = booking.sampleCollected || booking.collectionDate || 'Not provided';
  const reportGenerated = booking.reportGenerated || booking.generatedDate || booking.publishedAt || 'Not provided';
  const refDoctor = booking.doctor || booking.reportingDoctor || booking.pathologist || 'Not provided';
  const reportUrl = Boolean(booking.fileAvailable);

  const displayRows = Array.isArray(booking.reportData) ? booking.reportData : [];

  const handleDownload = async () => {
    if (!reportUrl) {
      addToast('The laboratory has not attached a downloadable report file.', 'info');
      return;
    }
    try {
      const file = await fetchPatientReportFile(booking.id, { download: true });
      saveDownloadedReport(file);
      addToast(`Downloaded ${file.fileName}.`, 'success');
    } catch (error) {
      addToast(error?.message || 'The report could not be downloaded.', 'error');
    }
  };

  const handleOpenPdf = () => {
    if (!documentUrl) {
      addToast('The laboratory has not attached a report file yet.', 'info');
      return;
    }
    window.open(documentUrl, '_blank', 'noopener,noreferrer');
  };

  const handlePrint = () => {
    window.print();
  };

  const handleShare = async () => {
    if (!reportUrl) {
      addToast('No published report document is available to share.', 'info');
      return;
    }
    try {
      const result = await fetchPatientReportFile(booking.id, { download: true });
      const file = new File([result.blob], result.fileName, { type: result.contentType });
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ title: testName, files: [file] });
        addToast('Report shared using your device share sheet.', 'success');
      } else {
        saveDownloadedReport(result);
        addToast('Secure file sharing is not supported in this browser. The report was downloaded for you to share.', 'info');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') addToast(error?.message || 'The report could not be shared.', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:p-0 print:static print:inset-auto">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm transition-opacity print:hidden"
        onClick={onClose}
      />

      {/* Modal Container */}
      <div className="relative w-full max-w-4xl bg-white rounded-3xl shadow-modal border border-slate-200 overflow-hidden z-10 my-4 sm:my-8 print:border-none print:shadow-none print:rounded-none print:m-0 print:max-w-none">
        
        {/* Top Control Bar (Hidden on print) */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 bg-[#0B2238] text-white border-b border-slate-800 print:hidden select-none">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-teal-500/20 text-teal-300 flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300">
                {booking.fileSource === 'results_summary' ? 'Published Results Summary' : 'Official Laboratory Report'}
              </div>
              <h3 className="text-xs sm:text-sm font-bold text-white truncate max-w-xs sm:max-w-md">
                {testName} ({reportId})
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition cursor-pointer"
              title="Share Report"
            >
              <Share2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition cursor-pointer"
              title="Print Report"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleOpenPdf}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition border border-white/10 cursor-pointer"
              title="Open PDF in New Tab"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open PDF</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#008F83] hover:bg-[#007A6F] text-white text-xs font-bold transition shadow-sm cursor-pointer"
              title="Download PDF"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition ml-1 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Report Canvas (Exact match to Reference Image) */}
        <div 
          data-print-container="report"
          className="p-5 sm:p-8 md:p-10 max-h-[82vh] overflow-y-auto space-y-5 bg-white text-slate-900 font-sans print:max-h-none print:p-6 print:overflow-visible print-avoid-break relative"
        >
          {/* 1. TOP HEADER: EXACT ZESTMED NAVBAR LOGO + CONTACTS INFO        */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-200/80 gap-3">
            {/* Left: Exact ZESTMED Navbar Logo */}
            <div className="flex items-center gap-3">
              <img 
                src="/logo.png" 
                alt="Zestmed Diagnostics & Polyclinic" 
                className="h-10 sm:h-12 w-auto object-contain select-none" 
                onError={(e) => {
                  e.target.onerror = null;
                  e.target.src = '/logo.png';
                }}
              />
            </div>

            {/* Right: Contact Information */}
            <div className="flex flex-wrap items-center gap-3 sm:gap-5 text-xs text-slate-600 font-semibold">
              <a href="tel:+9118001234567" className="flex items-center gap-1.5 hover:text-teal-700 transition">
                <Phone className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>+91 1800-123-4567</span>
              </a>
              <a href="mailto:support@zestmed.in" className="flex items-center gap-1.5 hover:text-sky-700 transition">
                <Mail className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>support@zestmed.in</span>
              </a>
              <a href="https://www.zestmed.in" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 hover:text-teal-700 transition">
                <Globe className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>www.zestmed.in</span>
              </a>
            </div>
          </div>

          {/* 2. REPORT TITLE & LAB INFORMATION                              */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
            {/* Left: Icon + Title */}
            <div className="flex items-center gap-3.5">
              <div className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-[#E8F8F5] border border-[#B2EBE2] flex items-center justify-center text-[#008F83] shrink-0 shadow-2xs">
                <FileText className="w-7 h-7 text-[#008F83]" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl lg:text-3xl font-black text-[#0B1A2D] tracking-tight">
                  Diagnostic Test Report
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 font-medium">
                  {booking.fileSource === 'results_summary' ? 'PDF generated from the published results saved in your patient record' : 'Published laboratory report'}
                </p>
              </div>
            </div>

            {/* Right: Lab Information */}
            <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border border-emerald-300/80 bg-emerald-50/50 shadow-2xs self-start sm:self-auto">
              <ShieldCheck className="w-6 h-6 text-emerald-600 shrink-0" />
              <div>
                <div className="text-xs font-black text-slate-900 leading-tight">
                  {booking.labName || 'Laboratory information'}
                </div>
                <div className="text-[10px] text-slate-500 font-medium leading-tight">
                  {booking.labLocation || 'See the attached report for laboratory details.'}
                </div>
              </div>
            </div>
          </div>

          {/* 3. PATIENT INFORMATION & REPORT INFORMATION (2 COLUMNS)          */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Card: Patient Information */}
            <div className="rounded-2xl border border-sky-100 bg-white overflow-hidden shadow-2xs">
              <div className="bg-[#EBF5FE] px-4 py-2.5 flex items-center gap-2 border-b border-sky-100">
                <User className="w-4 h-4 text-sky-600" />
                <h3 className="text-xs font-black text-sky-950">Patient Information</h3>
              </div>
              <div className="p-4 space-y-2 text-xs">
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-28 shrink-0">Name</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-black text-slate-900">{patientName}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-28 shrink-0">Age / Gender</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-bold text-slate-900">{patientAgeGender}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-28 shrink-0">Phone</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-bold text-slate-900">{patientPhone}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-28 shrink-0">Patient ID</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-mono font-bold text-slate-900">{patientId}</span>
                </div>
              </div>
            </div>

            {/* Right Card: Report Information */}
            <div className="rounded-2xl border border-emerald-100 bg-white overflow-hidden shadow-2xs">
              <div className="bg-[#EBF8F1] px-4 py-2.5 flex items-center gap-2 border-b border-emerald-100">
                <FileText className="w-4 h-4 text-emerald-600" />
                <h3 className="text-xs font-black text-emerald-950">Report Information</h3>
              </div>
              <div className="p-4 space-y-2 text-xs">
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-32 shrink-0">Report ID</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-mono font-black text-slate-900">{reportId}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-32 shrink-0">Sample Collected</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-bold text-slate-900">{sampleCollected}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-32 shrink-0">Report Generated</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-bold text-slate-900">{reportGenerated}</span>
                </div>
                <div className="flex items-baseline">
                  <span className="text-slate-500 font-medium w-32 shrink-0">Ref. Doctor</span>
                  <span className="text-slate-400 mr-2">:</span>
                  <span className="font-bold text-slate-900">{refDoctor}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 4. TEST RESULTS TABLE WITH TEAL GRADIENT HEADER                 */}
          <div className="rounded-2xl border border-teal-200/90 overflow-hidden shadow-2xs bg-white">
            {/* Gradient Header Banner */}
            <div className="bg-gradient-to-r from-[#006E82] via-[#008F83] to-[#00A887] px-5 py-3 flex items-center gap-2 text-white">
              <FlaskConical className="w-4 h-4 text-teal-200" />
              <span className="text-sm font-black tracking-wide">Test Results</span>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 font-black border-b border-slate-200">
                    <th className="py-3 px-4 font-black">Test Name</th>
                    <th className="py-3 px-4 text-center font-black">Result</th>
                    <th className="py-3 px-4 text-center font-black">Reference Range</th>
                    <th className="py-3 px-4 text-center font-black">Unit</th>
                    <th className="py-3 px-4 text-center font-black">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayRows.map((row, idx) => {
                    const isAbnormal = row.status === 'Deficient' || row.flag === 'LOW' || row.flag === 'HIGH';
                    return (
                      <tr key={idx} className="hover:bg-slate-50/60 transition">
                        <td className="py-2.5 px-4 font-bold text-slate-900">{row.name}</td>
                        <td className="py-2.5 px-4 text-center">
                          <span className={`inline-block px-3 py-0.5 rounded-md font-black font-mono text-xs ${
                            isAbnormal 
                              ? 'bg-amber-100 text-amber-900' 
                              : 'bg-[#D9F7EB] text-[#00684A]'
                          }`}>
                            {row.value}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-center text-slate-700 font-mono text-xs">
                          {row.normalRange}
                        </td>
                        <td className="py-2.5 px-4 text-center text-slate-600 font-mono text-xs">
                          {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          {isAbnormal ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700">
                              <AlertTriangle className="w-4 h-4 text-amber-600" />
                              <span>{row.flag || 'Abnormal'}</span>
                            </span>
                          ) : row.status || row.flag ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700">
                              <span>{row.status || row.flag}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                              <span>Not provided</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {displayRows.length === 0 && (
                <p className="px-4 py-6 text-center text-sm text-slate-500">
                  The laboratory has not published result details in this record. Use the attached report file if one is available.
                </p>
              )}
            </div>
          </div>

          {/* 5. NOTE CARD                                                    */}
          <div className="rounded-2xl bg-[#F0F7FE] border border-sky-100 p-4 flex items-start gap-3 text-xs">
            <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-slate-900">Note:</div>
              <ul className="list-disc list-inside space-y-1 text-slate-600 text-xs">
                <li>The results are for the sample collected and tested as mentioned above.</li>
                <li>Kindly consult your physician for clinical interpretation of the results.</li>
                <li>Use the attached laboratory file for the complete published report and signature details.</li>
              </ul>
            </div>
          </div>

          {/* 6. PUBLISHED LABORATORY FILE */}
          {booking.fileAvailable && (
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between gap-3 py-3 px-4 bg-slate-50 border-b border-slate-200">
              <div>
                <p className="text-sm font-bold text-slate-900">{booking.fileSource === 'results_summary' ? 'Published results summary (PDF)' : 'Actual published report preview'}</p>
                <p className="text-xs text-slate-500">{documentLoading ? 'Loading securely…' : documentName || booking.reportFileName || 'Laboratory report'}</p>
              </div>
              {documentUrl && <button type="button" onClick={handleOpenPdf} className="text-xs font-bold text-[#008F83] hover:underline">Open full size</button>}
            </div>
            {documentLoading ? (
              <div className="h-72 flex items-center justify-center text-sm text-slate-500">Loading report preview…</div>
            ) : documentError ? (
              <div className="p-6 text-center text-sm text-rose-600">{documentError}</div>
            ) : documentUrl && documentMimeType === 'application/pdf' ? (
              <iframe title={`${testName} report preview`} src={documentUrl} className="w-full h-[min(70vh,640px)]" />
            ) : documentUrl && documentMimeType.startsWith('image/') ? (
              <div className="p-4 flex justify-center max-h-[70vh] overflow-auto"><img src={documentUrl} alt={`${testName} report`} className="max-w-full h-auto object-contain" /></div>
            ) : null}
          </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 px-3 rounded-2xl border border-slate-200 bg-slate-50">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-[#008F83]">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">{booking.fileSource === 'results_summary' ? 'Downloadable results summary' : 'Published report file'}</p>
                <p className="text-xs text-slate-500">{reportUrl ? (booking.fileSource === 'results_summary' ? 'Generated from saved published results; no original lab document is attached.' : documentName || booking.reportFileName || 'Laboratory report attached') : 'No report file or published result data is attached to this record.'}</p>
              </div>
            </div>
            {reportUrl && documentUrl && <button type="button" onClick={handleOpenPdf} className="text-xs font-bold text-[#008F83] hover:underline">Open laboratory file</button>}
          </div>
          {/* 7. REPORT SOURCE NOTE */}
          <div className="rounded-2xl border border-teal-200/90 bg-white/95 px-4 py-3 text-center text-xs font-medium text-slate-600 shadow-2xs">
            Report details are shown as provided by the laboratory. Refer to the attached laboratory file for the complete report.
          </div>
          <div className="rounded-2xl border border-teal-200/90 bg-white/95 px-4 py-3 shadow-2xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4 text-xs font-bold text-slate-700">
              <div className="flex items-center justify-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0" />
                <span>Accurate Reports</span>
              </div>
              <div className="flex items-center justify-center gap-1.5">
                <Truck className="w-4 h-4 text-teal-600 shrink-0" />
                <span>Home Sample Collection</span>
              </div>
              <div className="flex items-center justify-center gap-1.5">
                <Clock className="w-4 h-4 text-teal-600 shrink-0" />
                <span>Timely Results</span>
              </div>
              <div className="flex items-center justify-center gap-1.5">
                <Lock className="w-4 h-4 text-teal-600 shrink-0" />
                <span>100% Secure & Confidential</span>
              </div>
            </div>
          </div>

          {/* Bottom Decorative Wave Accent */}
          <div className="w-full h-8 overflow-hidden rounded-b-3xl -mt-2 opacity-80 pointer-events-none">
            <svg className="w-full h-full" viewBox="0 0 800 50" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M0 25C150 10 250 40 400 25C550 10 650 38 800 22V50H0V25Z" fill="#D0F5EE"/>
              <path d="M0 32C180 18 280 44 430 30C580 16 680 42 800 28V50H0V32Z" fill="#A8ECE3" fillOpacity="0.6"/>
            </svg>
          </div>

        </div>

      </div>
    </div>
  );
}
