import type { AttendanceListQuery, AttendanceListStatusFilter } from "@shared/attendance";
import { formatTodayNotFinalNotice } from "@shared/reports";
import type { SortDirection } from "@shared/students";
import type { MePayload } from "@/lib/auth";
import { slugifyExportPart } from "@/lib/export-download";
import { buildClassReportPdfBlob, loadLandscapeLogoDataUrl } from "@/lib/report-pdf";
import { buildClassReportXlsxBlob } from "@/lib/report-xlsx";
import { completeStaffDownload } from "../reports/complete-staff-download";
import { formatGeneratedAtLabel } from "../reports/format";
import { fetchAttendanceListAll } from "./fetch-attendance-list-all";

interface ClassReportExportOptions {
  session: MePayload;
  dateKey: string;
  classId: string | null;
  classLabel: string;
  status: AttendanceListStatusFilter;
  sort: AttendanceListQuery["sort"];
  dir: SortDirection;
}

function classReportQuery(
  options: ClassReportExportOptions,
): Omit<AttendanceListQuery, "limit" | "cursor"> {
  const query: Omit<AttendanceListQuery, "limit" | "cursor"> = {
    dateKey: options.dateKey,
    status: options.status,
    sort: options.sort,
    dir: options.dir,
  };
  if (options.classId) {
    query.classId = options.classId;
  }
  return query;
}

function classReportFilename(
  dateKey: string,
  classId: string | null,
  classLabel: string,
  extension: "pdf" | "xlsx",
): string {
  const classSlug = classId
    ? slugifyExportPart(classLabel) || slugifyExportPart(classId)
    : "semua-kelas";
  return `laporan-kelas-${dateKey}-${classSlug}.${extension}`;
}

function notFinalNoticeForList(
  list: Awaited<ReturnType<typeof fetchAttendanceListAll>>,
  timezone: string,
): string | null {
  if (list.isFinal === false && list.closeScanTime && list.dayStatus?.isSchoolDay !== false) {
    return formatTodayNotFinalNotice(list.closeScanTime, timezone);
  }
  return null;
}

export async function downloadClassReportPdf(options: ClassReportExportOptions): Promise<void> {
  const [list, logoDataUrl] = await Promise.all([
    fetchAttendanceListAll(classReportQuery(options)),
    loadLandscapeLogoDataUrl(options.session.school.logoLandscapeKey),
  ]);

  const blob = await buildClassReportPdfBlob({
    schoolName: options.session.school.schoolName,
    academicYear: list.academicYear,
    dateKey: list.dateKey,
    classLabel: options.classLabel,
    generatedAtLabel: formatGeneratedAtLabel(options.session.school.timezone),
    logoDataUrl,
    rows: list.rows,
    todayNotFinalNotice: notFinalNoticeForList(list, options.session.school.timezone),
  });

  const filename = classReportFilename(list.dateKey, options.classId, options.classLabel, "pdf");

  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "class_report_pdf",
      filename,
      dateKey: list.dateKey,
      rowCount: list.rows.length,
      ...(options.classId ? { classId: options.classId } : {}),
    },
    successMessage: "PDF laporan kelas sudah diunduh.",
  });
}

export async function downloadClassReportXlsx(options: ClassReportExportOptions): Promise<void> {
  const list = await fetchAttendanceListAll(classReportQuery(options));

  const blob = await buildClassReportXlsxBlob({
    schoolName: options.session.school.schoolName,
    academicYear: list.academicYear,
    dateKey: list.dateKey,
    classLabel: options.classLabel,
    generatedAtLabel: formatGeneratedAtLabel(options.session.school.timezone),
    rows: list.rows,
    todayNotFinalNotice: notFinalNoticeForList(list, options.session.school.timezone),
  });

  const filename = classReportFilename(list.dateKey, options.classId, options.classLabel, "xlsx");

  await completeStaffDownload({
    blob,
    filename,
    archive: {
      kind: "class_report_xlsx",
      filename,
      dateKey: list.dateKey,
      rowCount: list.rows.length,
      ...(options.classId ? { classId: options.classId } : {}),
    },
    successMessage: "Excel laporan kelas sudah diunduh.",
  });
}
