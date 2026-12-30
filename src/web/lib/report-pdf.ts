import {
  ATTENDANCE_SOURCE_LABELS,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceListRow,
} from "@shared/attendance";
import type { ClosedDaySummary } from "@shared/calendar";
import { WEEKDAY_LABELS } from "@shared/domain";
import {
  type AttendanceReportRow,
  type AttendanceReportTotals,
  computeAbsenceTotal,
  computeAttendancePercent,
  type HomeroomSigner,
  type SemesterRecapRow,
  type SemesterRecapTotals,
  type StudentHistoryDayRow,
  type StudentHistoryTotals,
} from "@shared/reports";
import { type ClassSummary, STUDENT_GENDER_LABELS, type StudentRecord } from "@shared/students";
import { DEFAULT_LANDSCAPE_LOGO_SRC } from "@/lib/brand-assets";

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

const BLUE: [number, number, number] = [15, 98, 254];
const INK: [number, number, number] = [22, 22, 22];
const MUTED: [number, number, number] = [82, 82, 82];
const RULE: [number, number, number] = [224, 224, 224];
const SURFACE: [number, number, number] = [244, 244, 244];

const PDF_FONT_REGULAR_URL = "/fonts/ibm-plex-sans-regular.ttf";
const PDF_FONT_SEMIBOLD_URL = "/fonts/ibm-plex-sans-semibold.ttf";
const PDF_FONT_FAMILY = "IBMPlexSans";

type PdfDoc = InstanceType<typeof import("jspdf").jsPDF>;
type PdfFontFamily = "IBMPlexSans" | "helvetica";

interface LoadedPdfFonts {
  regularBase64: string;
  semiboldBase64: string;
}

let cachedPdfFonts: LoadedPdfFonts | null = null;

export function resetPdfFontCacheForTest(): void {
  cachedPdfFonts = null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

async function fetchFontBase64(url: string): Promise<string> {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`Font PDF gagal dimuat (${response.status}).`);
  }
  const buffer = await response.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

async function loadIbmPlexPdfFonts(): Promise<LoadedPdfFonts | null> {
  if (cachedPdfFonts) {
    return cachedPdfFonts;
  }
  try {
    const [regularBase64, semiboldBase64] = await Promise.all([
      fetchFontBase64(PDF_FONT_REGULAR_URL),
      fetchFontBase64(PDF_FONT_SEMIBOLD_URL),
    ]);
    cachedPdfFonts = { regularBase64, semiboldBase64 };
    return cachedPdfFonts;
  } catch {
    return null;
  }
}

async function applyPdfFont(pdf: PdfDoc): Promise<PdfFontFamily> {
  const fonts = await loadIbmPlexPdfFonts();
  if (!fonts) {
    return "helvetica";
  }
  try {
    pdf.addFileToVFS("IBMPlexSans-Regular.ttf", fonts.regularBase64);
    pdf.addFont("IBMPlexSans-Regular.ttf", PDF_FONT_FAMILY, "normal");
    pdf.addFileToVFS("IBMPlexSans-SemiBold.ttf", fonts.semiboldBase64);
    pdf.addFont("IBMPlexSans-SemiBold.ttf", PDF_FONT_FAMILY, "bold");
    return PDF_FONT_FAMILY;
  } catch {
    return "helvetica";
  }
}

function formatExportDate(dateKey: string): string {
  const parts = dateKey.split("-");
  const year = parts[0] ?? "";
  const monthIndex = Number(parts[1] ?? "0") - 1;
  const dayNumber = Number(parts[2] ?? "0");
  const monthName = INDONESIAN_MONTHS[monthIndex];
  if (!year || !monthName || !Number.isFinite(dayNumber) || dayNumber <= 0) {
    return dateKey;
  }
  return `${dayNumber} ${monthName} ${year}`;
}

function formatExportPeriod(fromDate: string, toDate: string): string {
  if (fromDate === toDate) {
    return formatExportDate(fromDate);
  }
  return `${formatExportDate(fromDate)} sampai ${formatExportDate(toDate)}`;
}

function formatExportTime(value: string | null | undefined): string {
  if (!value) {
    return "Tidak ada jam datang";
  }
  return value.replace(":", ".");
}

function schoolAssetUrl(key: string): string {
  const filename = key.startsWith("school-assets/") ? key.slice("school-assets/".length) : key;
  return `/api/assets/school/${encodeURIComponent(filename)}`;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const mime = blob.type?.startsWith("image/") ? blob.type : "image/png";
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

async function fetchLogoDataUrl(url: string): Promise<string> {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error("Logo sekolah gagal dimuat.");
  }
  return blobToDataUrl(await response.blob());
}

/**
 * Memuat logo landscape sebagai data URL.
 * Jika kunci aset sekolah ada, pakai `/api/assets/school/:filename`.
 * Jika tidak, pakai `/brand/logo-prima-landscape.png`.
 */
export async function loadLandscapeLogoDataUrl(logoLandscapeKey: string | null): Promise<string> {
  const preferred = logoLandscapeKey
    ? schoolAssetUrl(logoLandscapeKey)
    : DEFAULT_LANDSCAPE_LOGO_SRC;
  try {
    return await fetchLogoDataUrl(preferred);
  } catch {
    if (preferred !== DEFAULT_LANDSCAPE_LOGO_SRC) {
      try {
        return await fetchLogoDataUrl(DEFAULT_LANDSCAPE_LOGO_SRC);
      } catch {
        throw new Error("Logo sekolah gagal dimuat. Muat ulang halaman, lalu coba lagi.");
      }
    }
    throw new Error("Logo sekolah gagal dimuat. Muat ulang halaman, lalu coba lagi.");
  }
}

async function loadPdfLibs() {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable: autoTableMod.autoTable };
}

function detectImageFormat(dataUrl: string): "PNG" | "JPEG" | "WEBP" {
  if (dataUrl.startsWith("data:image/jpeg") || dataUrl.startsWith("data:image/jpg")) {
    return "JPEG";
  }
  if (dataUrl.startsWith("data:image/webp")) {
    return "WEBP";
  }
  return "PNG";
}

function drawPdfHeader(
  pdf: PdfDoc,
  options: {
    fontName: PdfFontFamily;
    logoDataUrl: string;
    schoolName: string;
    title: string;
    scope: string;
    generatedAtLabel: string;
  },
): number {
  const pageWidth = pdf.internal.pageSize.getWidth();
  let cursorY = 12;

  if (options.logoDataUrl) {
    try {
      const format = detectImageFormat(options.logoDataUrl);
      pdf.addImage(options.logoDataUrl, format, 14, cursorY, 52, 16);
      cursorY += 20;
    } catch {
      cursorY += 2;
    }
  }

  pdf.setFont(options.fontName, "bold");
  pdf.setFontSize(11);
  pdf.setTextColor(...INK);
  pdf.text(options.schoolName, 14, cursorY);
  cursorY += 6;

  pdf.setFont(options.fontName, "bold");
  pdf.setFontSize(14);
  pdf.setTextColor(...BLUE);
  pdf.text(options.title, 14, cursorY);
  cursorY += 6;

  pdf.setFont(options.fontName, "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(...MUTED);
  const scopeLines = pdf.splitTextToSize(options.scope, pageWidth - 28) as string[];
  pdf.text(scopeLines, 14, cursorY);
  cursorY += scopeLines.length * 4.4;

  pdf.text(`Dibuat ${options.generatedAtLabel}`, 14, cursorY);
  cursorY += 6;
  return cursorY;
}

function addPageNumbers(pdf: PdfDoc, fontName: PdfFontFamily): void {
  const pageCount = pdf.getNumberOfPages();
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setFont(fontName, "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(...MUTED);
    pdf.text(`Halaman ${page} dari ${pageCount}`, pageWidth - 14, pageHeight - 8, {
      align: "right",
    });
  }
}

function pdfBlob(pdf: PdfDoc): Blob {
  const blob = pdf.output("blob");
  if (blob.type === "application/pdf") {
    return blob;
  }
  return new Blob([blob], { type: "application/pdf" });
}

function buildTableStyles(fontName: PdfFontFamily) {
  return {
    theme: "grid" as const,
    showHead: "everyPage" as const,
    styles: {
      font: fontName,
      fontSize: 8,
      cellPadding: 1.8,
      textColor: INK,
      lineColor: RULE,
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: RULE,
      textColor: INK,
      fontStyle: "bold" as const,
    },
    footStyles: {
      fillColor: RULE,
      textColor: INK,
      fontStyle: "bold" as const,
    },
    alternateRowStyles: {
      fillColor: SURFACE,
    },
  };
}

function formatClosedDaysNote(closedDays: readonly ClosedDaySummary[]): string {
  const preview = closedDays
    .slice(0, 6)
    .map((day) => `${formatExportDate(day.dateKey)} (${day.name})`)
    .join(", ");
  const more = closedDays.length > 6 ? `, dan ${closedDays.length - 6} hari lainnya` : "";
  return `Hari libur tidak dihitung (${closedDays.length} hari): ${preview}${more}.`;
}

function formatPercentCell(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return "—";
  }
  return `${value}%`;
}

function getPdfLastY(pdf: PdfDoc, fallback: number): number {
  const candidate = (pdf as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
    ?.finalY;
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : fallback;
}

function drawHomeroomSignatureBlock(
  pdf: PdfDoc,
  options: {
    fontName: PdfFontFamily;
    signer: HomeroomSigner | null | undefined;
    schoolCity?: string | null;
    dateLabel: string;
  },
): void {
  if (!options.signer) {
    return;
  }
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  let startY = getPdfLastY(pdf, 40) + 10;
  if (startY + 36 > pageHeight - 12) {
    pdf.addPage();
    startY = 20;
  }
  const blockX = pageWidth - 78;
  const cityPrefix = options.schoolCity?.trim() ? `${options.schoolCity.trim()}, ` : "";

  pdf.setFont(options.fontName, "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(...INK);
  pdf.text(`${cityPrefix}${options.dateLabel}`, blockX, startY);
  pdf.text("Wali kelas,", blockX, startY + 5);

  pdf.setFont(options.fontName, "bold");
  pdf.text(options.signer.name, blockX, startY + 21);

  if (options.signer.nip?.trim()) {
    pdf.setFont(options.fontName, "normal");
    pdf.setFontSize(8.5);
    pdf.setTextColor(...MUTED);
    pdf.text(`NIP ${options.signer.nip.trim()}`, blockX, startY + 26);
  }
}

function deriveRecapRowMetrics(row: AttendanceReportRow) {
  const dispensasi = row.dispensasi ?? 0;
  const belumHadir = row.belumHadir ?? row.unrecorded;
  const effective =
    row.effectiveSchoolStudents ??
    row.present + row.late + row.excused + row.sick + dispensasi + row.absent;
  const absences = row.absences ?? computeAbsenceTotal(row);
  const attendancePercent =
    row.attendancePercent !== undefined
      ? row.attendancePercent
      : computeAttendancePercent({ present: row.present, late: row.late, dispensasi }, effective);
  return { dispensasi, belumHadir, effective, absences, attendancePercent };
}

function deriveRecapTotalsMetrics(totals: AttendanceReportTotals) {
  const dispensasi = totals.dispensasi ?? 0;
  const belumHadir = totals.belumHadir ?? totals.unrecorded;
  const effective =
    totals.effectiveSchoolStudents ??
    totals.present + totals.late + totals.excused + totals.sick + dispensasi + totals.absent;
  const absences = totals.absences ?? computeAbsenceTotal(totals);
  const attendancePercent =
    totals.attendancePercent !== undefined
      ? totals.attendancePercent
      : computeAttendancePercent(
          { present: totals.present, late: totals.late, dispensasi },
          effective,
        );
  return { dispensasi, belumHadir, effective, absences, attendancePercent };
}

export async function buildRecapPdfBlob(input: {
  schoolName: string;
  academicYear: string;
  fromDate: string;
  toDate: string;
  classLabel: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  totals: AttendanceReportTotals;
  rows: AttendanceReportRow[];
  closedDays?: ClosedDaySummary[];
  isFinal?: boolean;
  todayNotFinalNotice?: string | null;
  schoolCity?: string | null;
  homeroomSigner?: HomeroomSigner | null;
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const scopeParts = [
    `Tahun ajaran ${input.academicYear} · ${formatExportPeriod(input.fromDate, input.toDate)} · ${input.classLabel}`,
  ];
  if (input.todayNotFinalNotice) {
    scopeParts.push(input.todayNotFinalNotice);
  }
  if (input.closedDays && input.closedDays.length > 0) {
    scopeParts.push(formatClosedDaysNote(input.closedDays));
  }
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: "Rekap kehadiran",
    scope: scopeParts.join("\n"),
    generatedAtLabel: input.generatedAtLabel,
  });

  const totalsMetrics = deriveRecapTotalsMetrics(input.totals);
  const showBelumHadir =
    input.isFinal === false ||
    totalsMetrics.belumHadir > 0 ||
    input.rows.some((row) => (row.belumHadir ?? row.unrecorded) > 0);

  const head = [
    "No.",
    "Tanggal",
    "Kelas",
    "Hadir",
    "Terlambat",
    "Izin",
    "Sakit",
    "Dispensasi",
    "Alfa",
    ...(showBelumHadir ? ["Belum hadir"] : []),
    "Ketidakhadiran",
    "Kehadiran (%)",
    "Total kedatangan",
  ];

  const columnStyles: Record<number, { cellWidth?: number; halign: "right" }> = {
    0: { cellWidth: 11, halign: "right" },
  };
  for (let col = 3; col < head.length; col += 1) {
    columnStyles[col] = { halign: "right" };
  }

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles,
    head: [head],
    body: input.rows.map((row, index) => {
      const m = deriveRecapRowMetrics(row);
      return [
        String(index + 1),
        formatExportDate(row.dateKey),
        row.className,
        String(row.present),
        String(row.late),
        String(row.excused),
        String(row.sick),
        String(m.dispensasi),
        String(row.absent),
        ...(showBelumHadir ? [String(m.belumHadir)] : []),
        String(m.absences),
        formatPercentCell(m.attendancePercent),
        String(row.totalArrivals),
      ];
    }),
    foot: [
      [
        "",
        "Jumlah",
        "",
        String(input.totals.present),
        String(input.totals.late),
        String(input.totals.excused),
        String(input.totals.sick),
        String(totalsMetrics.dispensasi),
        String(input.totals.absent),
        ...(showBelumHadir ? [String(totalsMetrics.belumHadir)] : []),
        String(totalsMetrics.absences),
        formatPercentCell(totalsMetrics.attendancePercent),
        String(input.totals.totalArrivals),
      ],
    ],
    showFoot: "lastPage",
  });

  drawHomeroomSignatureBlock(pdf, {
    fontName,
    signer: input.homeroomSigner,
    schoolCity: input.schoolCity,
    dateLabel: formatExportDate(input.toDate),
  });
  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}

function classReportStatusLabel(row: AttendanceListRow): string {
  if (row.kind === "unrecorded" || row.status === null) {
    return "Belum hadir";
  }
  return ATTENDANCE_STATUS_LABELS[row.status];
}

function classReportSourceLabel(row: AttendanceListRow): string {
  if (row.kind === "unrecorded") {
    return "Belum hadir";
  }
  return ATTENDANCE_SOURCE_LABELS[row.source];
}

export async function buildClassReportPdfBlob(input: {
  schoolName: string;
  academicYear: string;
  dateKey: string;
  classLabel: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  rows: AttendanceListRow[];
  todayNotFinalNotice?: string | null;
  schoolCity?: string | null;
  homeroomSigner?: HomeroomSigner | null;
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const scopeParts = [
    `Tahun ajaran ${input.academicYear} · ${formatExportDate(input.dateKey)} · ${input.classLabel}`,
  ];
  if (input.todayNotFinalNotice) {
    scopeParts.push(input.todayNotFinalNotice);
  }
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: "Laporan kehadiran kelas",
    scope: scopeParts.join("\n"),
    generatedAtLabel: input.generatedAtLabel,
  });

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles: {
      0: { cellWidth: 11, halign: "right" },
      1: { cellWidth: 26 },
      4: { cellWidth: 22 },
    },
    head: [
      ["No.", "NISN", "Nama", "Status", "Jam masuk", "Sumber", "Keterangan", "Perlu diperiksa"],
    ],
    body: input.rows.map((row, index) => [
      String(index + 1),
      row.nisn,
      row.studentName,
      classReportStatusLabel(row),
      formatExportTime(row.arrivalTime),
      classReportSourceLabel(row),
      row.kind === "recorded" ? (row.reason ?? "") : "",
      row.kind === "recorded" && row.hasLeaveScanConflict ? "Ada izin dan scan masuk" : "",
    ]),
  });

  drawHomeroomSignatureBlock(pdf, {
    fontName,
    signer: input.homeroomSigner,
    schoolCity: input.schoolCity,
    dateLabel: formatExportDate(input.dateKey),
  });
  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}

/**
 * LP-03: Rekap rapor semester PDF dengan blok tanda tangan wali kelas opsional.
 */
export async function buildSemesterRecapPdfBlob(input: {
  schoolName: string;
  academicYear: string;
  semesterLabel: string;
  className: string;
  fromDate: string;
  toDate: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  ongoingNotice?: string | null;
  todayNotFinalNotice?: string | null;
  schoolCity?: string | null;
  homeroomSigner?: HomeroomSigner | null;
  rows: SemesterRecapRow[];
  totals: SemesterRecapTotals;
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const scopeParts = [
    `Tahun ajaran ${input.academicYear} · Kelas ${input.className} · ${formatExportPeriod(input.fromDate, input.toDate)}`,
  ];
  if (input.ongoingNotice) {
    scopeParts.push(input.ongoingNotice);
  }
  if (input.todayNotFinalNotice) {
    scopeParts.push(input.todayNotFinalNotice);
  }
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: `Rekap rapor semester ${input.semesterLabel}`,
    scope: scopeParts.join("\n"),
    generatedAtLabel: input.generatedAtLabel,
  });

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles: {
      0: { cellWidth: 11, halign: "right" },
      1: { cellWidth: 26 },
      2: { cellWidth: 22 },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
      7: { halign: "right" },
      8: { halign: "right" },
      9: { halign: "right" },
    },
    head: [
      [
        "No.",
        "NISN",
        "NIS",
        "Nama",
        "Sakit",
        "Izin",
        "Alfa",
        "Hari sekolah",
        "Dispensasi",
        "Kehadiran (%)",
        "Keterangan",
      ],
    ],
    body: input.rows.map((row, index) => [
      String(index + 1),
      row.nisn,
      row.nis ?? "",
      row.studentName,
      String(row.sick),
      String(row.excused),
      String(row.absent),
      String(row.effectiveSchoolDays),
      String(row.dispensasi),
      formatPercentCell(row.attendancePercent),
      row.note,
    ]),
    foot: [
      [
        "",
        "",
        "",
        "Jumlah",
        String(input.totals.sick),
        String(input.totals.excused),
        String(input.totals.absent),
        String(input.totals.effectiveSchoolDays),
        String(input.totals.dispensasi),
        formatPercentCell(input.totals.attendancePercent),
        "",
      ],
    ],
    showFoot: "lastPage",
  });

  drawHomeroomSignatureBlock(pdf, {
    fontName,
    signer: input.homeroomSigner,
    schoolCity: input.schoolCity,
    dateLabel: formatExportDate(input.toDate),
  });
  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}

function historyStatusLabel(status: StudentHistoryDayRow["status"]): string {
  if (status === "belum_hadir") {
    return "Belum hadir";
  }
  return ATTENDANCE_STATUS_LABELS[status];
}

function historySourceLabel(source: StudentHistoryDayRow["source"]): string {
  if (source === "belum_hadir") {
    return "Belum hadir";
  }
  return ATTENDANCE_SOURCE_LABELS[source];
}

/**
 * LP-05: Riwayat kehadiran siswa per hari dalam format PDF.
 */
export async function buildStudentHistoryPdfBlob(input: {
  schoolName: string;
  studentName: string;
  nisn: string;
  className: string;
  fromDate: string;
  toDate: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  todayNotFinalNotice?: string | null;
  schoolCity?: string | null;
  homeroomSigner?: HomeroomSigner | null;
  totals: StudentHistoryTotals;
  rows: StudentHistoryDayRow[];
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const scopeParts = [
    `${input.studentName} · NISN ${input.nisn} · Kelas saat ini ${input.className}`,
    `${formatExportPeriod(input.fromDate, input.toDate)} · Hadir ${input.totals.present} · Terlambat ${input.totals.late} · Dispensasi ${input.totals.dispensasi} · Izin ${input.totals.excused} · Sakit ${input.totals.sick} · Alfa ${input.totals.absent} · Kehadiran ${formatPercentCell(input.totals.attendancePercent)}`,
  ];
  if (input.todayNotFinalNotice) {
    scopeParts.push(input.todayNotFinalNotice);
  }
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: "Riwayat kehadiran siswa",
    scope: scopeParts.join("\n"),
    generatedAtLabel: input.generatedAtLabel,
  });

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles: {
      0: { cellWidth: 11, halign: "right" },
      2: { cellWidth: 16 },
      3: { cellWidth: 14 },
      5: { cellWidth: 20 },
    },
    head: [
      [
        "No.",
        "Tanggal",
        "Hari",
        "Kelas",
        "Status",
        "Jam masuk",
        "Sumber",
        "Izin/Sakit/Dispensasi",
        "Koreksi",
        "Perlu diperiksa",
      ],
    ],
    body: input.rows.map((row, index) => [
      String(index + 1),
      formatExportDate(row.dateKey),
      WEEKDAY_LABELS[row.weekday],
      row.className,
      historyStatusLabel(row.status),
      formatExportTime(row.arrivalTime),
      historySourceLabel(row.source),
      row.leaveSummary ?? "",
      row.correctionSummary ?? "",
      row.hasLeaveScanConflict ? "Ada izin dan scan masuk" : "",
    ]),
  });

  drawHomeroomSignatureBlock(pdf, {
    fontName,
    signer: input.homeroomSigner,
    schoolCity: input.schoolCity,
    dateLabel: formatExportDate(input.toDate),
  });
  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}

export async function buildStudentsPdfBlob(input: {
  schoolName: string;
  academicYear: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  scopeLabel?: string;
  rows: Array<
    Pick<StudentRecord, "nisn" | "nis" | "name" | "className" | "gender" | "birthDate" | "active">
  >;
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: "Daftar siswa",
    scope: `Tahun ajaran ${input.academicYear} · ${input.scopeLabel ?? "Semua kelas"}`,
    generatedAtLabel: input.generatedAtLabel,
  });

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles: {
      0: { cellWidth: 12, halign: "right" },
      1: { cellWidth: 28 },
      2: { cellWidth: 24 },
      3: { cellWidth: 85 },
      4: { cellWidth: 22 },
      5: { cellWidth: 32 },
      6: { cellWidth: 40 },
      7: { cellWidth: 26 },
    },
    head: [
      ["No.", "NISN", "NIS", "Nama lengkap", "Kelas", "Jenis kelamin", "Tanggal lahir", "Status"],
    ],
    body: input.rows.map((row, index) => [
      String(index + 1),
      row.nisn,
      row.nis ?? "",
      row.name,
      row.className,
      STUDENT_GENDER_LABELS[row.gender],
      row.birthDate ? formatExportDate(row.birthDate) : "",
      row.active ? "Aktif" : "Nonaktif",
    ]),
  });

  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}

export async function buildClassesPdfBlob(input: {
  schoolName: string;
  academicYear: string;
  generatedAtLabel: string;
  logoDataUrl: string;
  rows: Array<Pick<ClassSummary, "name" | "studentCount" | "activeStudentCount">>;
}): Promise<Blob> {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const fontName = await applyPdfFont(pdf);
  const startY = drawPdfHeader(pdf, {
    fontName,
    logoDataUrl: input.logoDataUrl,
    schoolName: input.schoolName,
    title: "Daftar kelas",
    scope: `Tahun ajaran ${input.academicYear} · Semua kelas`,
    generatedAtLabel: input.generatedAtLabel,
  });

  autoTable(pdf, {
    ...buildTableStyles(fontName),
    startY,
    margin: { top: 14, right: 14, bottom: 14, left: 14 },
    columnStyles: {
      0: { cellWidth: 14, halign: "right" },
    },
    head: [["No.", "Kelas", "Jumlah siswa", "Siswa aktif"]],
    body: input.rows.map((row, index) => [
      String(index + 1),
      row.name,
      String(row.studentCount),
      String(row.activeStudentCount),
    ]),
  });

  addPageNumbers(pdf, fontName);
  return pdfBlob(pdf);
}
