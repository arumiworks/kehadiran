import type {
  AttendanceReportQuery,
  AttendanceReportResponse,
  SemesterRecapResponse,
  StudentHistoryResponse,
} from "@shared/reports";
import type { MePayload } from "@/lib/auth";
import { slugifyExportPart } from "@/lib/export-download";
import { buildFlyerJpegBlob } from "@/lib/report-flyer";
import {
  buildRecapPdfBlob,
  buildSemesterRecapPdfBlob,
  buildStudentHistoryPdfBlob,
  loadLandscapeLogoDataUrl,
} from "@/lib/report-pdf";
import {
  buildRecapXlsxBlob,
  buildSemesterRecapXlsxBlob,
  buildStudentHistoryXlsxBlob,
} from "@/lib/report-xlsx";
import { completeStaffDownload } from "./complete-staff-download";
import { fetchAttendanceReportAll } from "./fetch-attendance-report";
import {
  formatClosedDayFlyerReason,
  formatFlyerGeneratedAtLabel,
  formatGeneratedAtLabel,
  formatReportDateWithWeekday,
} from "./format";

export type ReportExportKind = "xlsx" | "pdf" | "flyer";

export interface ReportExportFilters {
  periodMode: "single" | "range";
  dateKey: string;
  fromDate: string;
  toDate: string;
  classId: string | null;
  classLabel: string;
  sort: AttendanceReportQuery["sort"];
  dir: AttendanceReportQuery["dir"];
}

function reportQueryFromFilters(
  filters: ReportExportFilters,
): Omit<AttendanceReportQuery, "limit" | "cursor"> {
  const query: Omit<AttendanceReportQuery, "limit" | "cursor"> = {
    sort: filters.sort,
    dir: filters.dir,
  };
  if (filters.periodMode === "single") {
    query.dateKey = filters.dateKey;
  } else {
    query.fromDate = filters.fromDate;
    query.toDate = filters.toDate;
  }
  if (filters.classId) {
    query.classId = filters.classId;
  }
  return query;
}

function periodSlug(report: AttendanceReportResponse): string {
  if (report.fromDate === report.toDate) {
    return report.fromDate;
  }
  return `${report.fromDate}-sampai-${report.toDate}`;
}

function classSlug(filters: ReportExportFilters): string {
  if (!filters.classId) {
    return "semua-kelas";
  }
  return slugifyExportPart(filters.classLabel) || slugifyExportPart(filters.classId);
}

function recapFilename(
  report: AttendanceReportResponse,
  filters: ReportExportFilters,
  extension: "xlsx" | "pdf",
): string {
  return `rekap-${periodSlug(report)}-${classSlug(filters)}.${extension}`;
}

function flyerFilename(dateKey: string, filters: ReportExportFilters): string {
  return `flyer-${dateKey}-${classSlug(filters)}.jpg`;
}

function flyerScopeLabel(filters: ReportExportFilters): string {
  if (!filters.classId) {
    return "Semua kelas";
  }
  return filters.classLabel;
}

async function loadReportForExport(
  filters: ReportExportFilters,
): Promise<AttendanceReportResponse> {
  return fetchAttendanceReportAll(reportQueryFromFilters(filters));
}

export async function downloadRecapXlsx(options: {
  session: MePayload;
  filters: ReportExportFilters;
}): Promise<void> {
  const report = await loadReportForExport(options.filters);
  const blob = await buildRecapXlsxBlob({
    schoolName: options.session.school.schoolName,
    academicYear: report.academicYear,
    fromDate: report.fromDate,
    toDate: report.toDate,
    classLabel: options.filters.classLabel,
    generatedAtLabel: formatGeneratedAtLabel(options.session.school.timezone),
    totals: report.totals,
    rows: report.rows,
    closedDays: report.closedDays,
    isFinal: report.isFinal,
    todayNotFinalNotice: report.todayNotFinalNotice,
  });
  const filename = recapFilename(report, options.filters, "xlsx");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "recap_xlsx",
      filename,
      fromDate: report.fromDate,
      toDate: report.toDate,
      rowCount: report.rows.length,
      ...(options.filters.classId ? { classId: options.filters.classId } : {}),
    },
    successMessage: "Excel rekap sudah diunduh.",
  });
}

export async function downloadRecapPdf(options: {
  session: MePayload;
  filters: ReportExportFilters;
}): Promise<void> {
  const [report, logoDataUrl] = await Promise.all([
    loadReportForExport(options.filters),
    loadLandscapeLogoDataUrl(options.session.school.logoLandscapeKey),
  ]);
  const blob = await buildRecapPdfBlob({
    schoolName: options.session.school.schoolName,
    academicYear: report.academicYear,
    fromDate: report.fromDate,
    toDate: report.toDate,
    classLabel: options.filters.classLabel,
    generatedAtLabel: formatGeneratedAtLabel(options.session.school.timezone),
    logoDataUrl,
    totals: report.totals,
    rows: report.rows,
    closedDays: report.closedDays,
    isFinal: report.isFinal,
    todayNotFinalNotice: report.todayNotFinalNotice,
    schoolCity: report.schoolCity,
    homeroomSigner: report.homeroomSigner,
  });
  const filename = recapFilename(report, options.filters, "pdf");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "recap_pdf",
      filename,
      fromDate: report.fromDate,
      toDate: report.toDate,
      rowCount: report.rows.length,
      ...(options.filters.classId ? { classId: options.filters.classId } : {}),
    },
    successMessage: "PDF rekap sudah diunduh.",
  });
}

export async function downloadFlyerJpg(options: {
  session: MePayload;
  filters: ReportExportFilters;
}): Promise<void> {
  if (options.filters.periodMode !== "single") {
    throw new Error("Flyer hanya bisa dibuat untuk satu tanggal.");
  }

  const [report, logoDataUrl] = await Promise.all([
    loadReportForExport(options.filters),
    loadLandscapeLogoDataUrl(options.session.school.logoLandscapeKey),
  ]);
  if (report.scopedClosedReason) {
    throw new Error(report.scopedClosedReason);
  }
  const closedDay = report.closedDays?.[0];
  if (closedDay) {
    throw new Error(formatClosedDayFlyerReason(closedDay));
  }
  const blob = await buildFlyerJpegBlob({
    schoolName: options.session.school.schoolName,
    dateKey: report.fromDate,
    dateLabel: formatReportDateWithWeekday(report.fromDate),
    scopeLabel: flyerScopeLabel(options.filters),
    generatedAtLabel: formatFlyerGeneratedAtLabel(options.session.school.timezone),
    logoDataUrl,
    totals: report.totals,
    classRows: report.rows,
    isFinal: report.isFinal,
    todayNotFinalNotice: report.todayNotFinalNotice,
  });
  const filename = flyerFilename(report.fromDate, options.filters);
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "flyer_jpg",
      filename,
      dateKey: report.fromDate,
      rowCount: report.rows.length,
      ...(options.filters.classId ? { classId: options.filters.classId } : {}),
    },
    successMessage: "Flyer JPG sudah diunduh.",
  });
}

function semesterFilename(data: SemesterRecapResponse, extension: "xlsx" | "pdf"): string {
  const yearSlug = slugifyExportPart(data.academicYear) || "tahun-ajaran";
  const semesterSlug = data.semester === "odd" ? "ganjil" : "genap";
  const classNameSlug = slugifyExportPart(data.selectedClassName ?? "kelas") || "kelas";
  return `rekap-rapor-${yearSlug}-${semesterSlug}-${classNameSlug}.${extension}`;
}

export async function downloadSemesterRecapXlsx(options: {
  session: MePayload;
  data: SemesterRecapResponse;
}): Promise<void> {
  const { data, session } = options;
  const blob = await buildSemesterRecapXlsxBlob({
    schoolName: session.school.schoolName,
    academicYear: data.academicYear,
    semesterLabel: data.semesterLabel,
    className: data.selectedClassName ?? "Semua kelas",
    fromDate: data.fromDate,
    toDate: data.toDate,
    generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
    ongoingNotice: data.ongoingNotice,
    todayNotFinalNotice: data.todayNotFinalNotice,
    rows: data.rows,
    totals: data.totals,
  });
  const filename = semesterFilename(data, "xlsx");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "semester_recap_xlsx",
      filename,
      fromDate: data.fromDate,
      toDate: data.toDate,
      rowCount: data.rows.length,
      ...(data.selectedClassId ? { classId: data.selectedClassId } : {}),
    },
    successMessage: "Excel rekap rapor semester sudah diunduh.",
  });
}

export async function downloadSemesterRecapPdf(options: {
  session: MePayload;
  data: SemesterRecapResponse;
}): Promise<void> {
  const { data, session } = options;
  const logoDataUrl = await loadLandscapeLogoDataUrl(session.school.logoLandscapeKey);
  const blob = await buildSemesterRecapPdfBlob({
    schoolName: session.school.schoolName,
    academicYear: data.academicYear,
    semesterLabel: data.semesterLabel,
    className: data.selectedClassName ?? "Semua kelas",
    fromDate: data.fromDate,
    toDate: data.toDate,
    generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
    logoDataUrl,
    ongoingNotice: data.ongoingNotice,
    todayNotFinalNotice: data.todayNotFinalNotice,
    schoolCity: data.schoolCity,
    homeroomSigner: data.homeroomSigner,
    rows: data.rows,
    totals: data.totals,
  });
  const filename = semesterFilename(data, "pdf");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "semester_recap_pdf",
      filename,
      fromDate: data.fromDate,
      toDate: data.toDate,
      rowCount: data.rows.length,
      ...(data.selectedClassId ? { classId: data.selectedClassId } : {}),
    },
    successMessage: "PDF rekap rapor semester sudah diunduh.",
  });
}

function studentHistoryFilename(data: StudentHistoryResponse, extension: "xlsx" | "pdf"): string {
  const nameSlug = slugifyExportPart(data.student.name) || "siswa";
  return `riwayat-${nameSlug}-${data.fromDate}-sampai-${data.toDate}.${extension}`;
}

export async function downloadStudentHistoryXlsx(options: {
  session: MePayload;
  data: StudentHistoryResponse;
}): Promise<void> {
  const { data, session } = options;
  const blob = await buildStudentHistoryXlsxBlob({
    schoolName: session.school.schoolName,
    studentName: data.student.name,
    nisn: data.student.nisn,
    className: data.student.className,
    fromDate: data.fromDate,
    toDate: data.toDate,
    generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
    todayNotFinalNotice: data.todayNotFinalNotice,
    totals: data.totals,
    rows: data.rows,
  });
  const filename = studentHistoryFilename(data, "xlsx");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "student_history_xlsx",
      filename,
      fromDate: data.fromDate,
      toDate: data.toDate,
      classId: data.student.classId,
      studentId: data.student.id,
      rowCount: data.rows.length,
    },
    successMessage: "Excel riwayat siswa sudah diunduh.",
  });
}

export async function downloadStudentHistoryPdf(options: {
  session: MePayload;
  data: StudentHistoryResponse;
}): Promise<void> {
  const { data, session } = options;
  const logoDataUrl = await loadLandscapeLogoDataUrl(session.school.logoLandscapeKey);
  const blob = await buildStudentHistoryPdfBlob({
    schoolName: session.school.schoolName,
    studentName: data.student.name,
    nisn: data.student.nisn,
    className: data.student.className,
    fromDate: data.fromDate,
    toDate: data.toDate,
    generatedAtLabel: formatGeneratedAtLabel(session.school.timezone),
    logoDataUrl,
    todayNotFinalNotice: data.todayNotFinalNotice,
    schoolCity: data.schoolCity,
    homeroomSigner: data.homeroomSigner,
    totals: data.totals,
    rows: data.rows,
  });
  const filename = studentHistoryFilename(data, "pdf");
  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "student_history_pdf",
      filename,
      fromDate: data.fromDate,
      toDate: data.toDate,
      classId: data.student.classId,
      studentId: data.student.id,
      rowCount: data.rows.length,
    },
    successMessage: "PDF riwayat siswa sudah diunduh.",
  });
}
