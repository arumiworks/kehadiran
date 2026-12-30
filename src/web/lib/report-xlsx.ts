import {
  ATTENDANCE_SOURCE_LABELS,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceListRow,
} from "@shared/attendance";
import type { ClosedDaySummary } from "@shared/calendar";
import { WEEKDAY_LABELS } from "@shared/domain";
import { applyQuotePrefixSafety } from "@shared/exports";
import {
  type AttendanceReportRow,
  type AttendanceReportTotals,
  computeAbsenceTotal,
  computeAttendancePercent,
  type SemesterRecapRow,
  type SemesterRecapTotals,
  type StudentHistoryDayRow,
  type StudentHistoryTotals,
} from "@shared/reports";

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

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function loadExcelJs() {
  const mod = await import("exceljs");
  return mod.default ?? mod;
}

function toExactArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof Uint8Array) {
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    return copy.buffer;
  }
  return input.slice(0);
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

function formatClosedDaysNote(closedDays: readonly ClosedDaySummary[]): string {
  const preview = closedDays
    .slice(0, 6)
    .map((day) => `${formatExportDate(day.dateKey)} (${day.name})`)
    .join(", ");
  const more = closedDays.length > 6 ? `, dan ${closedDays.length - 6} hari lainnya` : "";
  return `Hari libur tidak dihitung (${closedDays.length} hari): ${preview}${more}.`;
}

function safeText(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  return applyQuotePrefixSafety(value);
}

function formatPercentCell(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return "—";
  }
  return `${value}%`;
}

function columnLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function headerStyleRow(
  row: {
    font: Record<string, unknown>;
    fill: Record<string, unknown>;
    getCell: (i: number) => { value: unknown; alignment: Record<string, unknown> };
    commit: () => void;
  },
  headers: readonly string[],
): void {
  headers.forEach((label, index) => {
    const cell = row.getCell(index + 1);
    cell.value = safeText(label);
    if (index === 0) {
      cell.alignment = { horizontal: "right" };
    }
  });
  row.font = { bold: true, color: { argb: "FF102432" } };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEEF3F7" },
  };
  row.commit();
}

function deriveRowMetrics(row: AttendanceReportRow) {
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

function deriveTotalsMetrics(totals: AttendanceReportTotals) {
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

/**
 * Membuat berkas Excel rekap kehadiran (LP-01/LP-02). Kolom NISN tidak disertakan.
 */
export async function buildRecapXlsxBlob(input: {
  schoolName: string;
  academicYear: string;
  fromDate: string;
  toDate: string;
  classLabel: string;
  generatedAtLabel: string;
  totals: AttendanceReportTotals;
  rows: AttendanceReportRow[];
  closedDays?: ClosedDaySummary[];
  isFinal?: boolean;
  todayNotFinalNotice?: string | null;
}): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const totalsMetrics = deriveTotalsMetrics(input.totals);
  const showBelumHadir =
    input.isFinal === false ||
    totalsMetrics.belumHadir > 0 ||
    input.rows.some((row) => (row.belumHadir ?? row.unrecorded) > 0);

  const columns: Array<{ header: string; width: number }> = [
    { header: "No.", width: 7 },
    { header: "Tanggal", width: 22 },
    { header: "Kelas", width: 14 },
    { header: "Hadir", width: 10 },
    { header: "Terlambat", width: 12 },
    { header: "Izin", width: 10 },
    { header: "Sakit", width: 10 },
    { header: "Dispensasi", width: 13 },
    { header: "Alfa", width: 10 },
    ...(showBelumHadir ? [{ header: "Belum hadir", width: 14 }] : []),
    { header: "Ketidakhadiran", width: 16 },
    { header: "Kehadiran (%)", width: 15 },
    { header: "Total kedatangan", width: 18 },
  ];

  const lastCol = columnLetter(columns.length);
  const worksheet = workbook.addWorksheet("Rekap kehadiran", {
    views: [{ state: "frozen", ySplit: 6 }],
  });
  worksheet.columns = columns.map((col) => ({ width: col.width }));

  worksheet.mergeCells(`A1:${lastCol}1`);
  worksheet.getCell("A1").value = safeText(input.schoolName);
  worksheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF102432" } };

  worksheet.mergeCells(`A2:${lastCol}2`);
  worksheet.getCell("A2").value = "Rekap kehadiran";
  worksheet.getCell("A2").font = { bold: true, size: 12, color: { argb: "FF14496B" } };

  worksheet.mergeCells(`A3:${lastCol}3`);
  worksheet.getCell("A3").value = safeText(
    `Tahun ajaran ${input.academicYear} | ${formatExportPeriod(input.fromDate, input.toDate)} | ${input.classLabel}`,
  );

  worksheet.mergeCells(`A4:${lastCol}4`);
  const metaParts = [`Dibuat ${input.generatedAtLabel}`];
  if (input.todayNotFinalNotice) {
    metaParts.push(input.todayNotFinalNotice);
  }
  worksheet.getCell("A4").value = safeText(metaParts.join(" | "));
  worksheet.getCell("A4").font = { color: { argb: "FF3D5566" } };

  if (input.closedDays && input.closedDays.length > 0) {
    worksheet.mergeCells(`A5:${lastCol}5`);
    worksheet.getCell("A5").value = safeText(formatClosedDaysNote(input.closedDays));
    worksheet.getCell("A5").font = { color: { argb: "FF3D5566" } };
  }

  headerStyleRow(
    worksheet.getRow(6) as unknown as Parameters<typeof headerStyleRow>[0],
    columns.map((c) => c.header),
  );

  input.rows.forEach((row, index) => {
    const metrics = deriveRowMetrics(row);
    const values: unknown[] = [
      { formula: "ROW()-6", result: index + 1 },
      safeText(formatExportDate(row.dateKey)),
      safeText(row.className),
      row.present,
      row.late,
      row.excused,
      row.sick,
      metrics.dispensasi,
      row.absent,
      ...(showBelumHadir ? [metrics.belumHadir] : []),
      metrics.absences,
      formatPercentCell(metrics.attendancePercent),
      row.totalArrivals,
    ];
    const added = worksheet.addRow(values);
    const noCell = added.getCell(1);
    noCell.numFmt = "0";
    noCell.alignment = { horizontal: "right" };
    added.commit();
  });

  const totalsRow = worksheet.addRow([
    "",
    "Jumlah",
    "",
    input.totals.present,
    input.totals.late,
    input.totals.excused,
    input.totals.sick,
    totalsMetrics.dispensasi,
    input.totals.absent,
    ...(showBelumHadir ? [totalsMetrics.belumHadir] : []),
    totalsMetrics.absences,
    formatPercentCell(totalsMetrics.attendancePercent),
    input.totals.totalArrivals,
  ]);
  totalsRow.font = { bold: true, color: { argb: "FF102432" } };
  totalsRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE4EDF2" },
  };
  totalsRow.commit();

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], { type: XLSX_MIME });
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

/**
 * LP-04: Daftar presensi kelas harian dalam format Excel.
 */
export async function buildClassReportXlsxBlob(input: {
  schoolName: string;
  academicYear: string;
  dateKey: string;
  classLabel: string;
  generatedAtLabel: string;
  rows: AttendanceListRow[];
  todayNotFinalNotice?: string | null;
}): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const headers = [
    "No.",
    "NISN",
    "Nama",
    "Status",
    "Jam masuk",
    "Sumber",
    "Keterangan",
    "Perlu diperiksa",
  ] as const;

  const worksheet = workbook.addWorksheet("Laporan kelas", {
    views: [{ state: "frozen", ySplit: 6 }],
  });
  worksheet.columns = [
    { width: 7 },
    { width: 16 },
    { width: 32 },
    { width: 14 },
    { width: 13 },
    { width: 22 },
    { width: 36 },
    { width: 28 },
  ];
  worksheet.getColumn(2).numFmt = "@";

  worksheet.mergeCells("A1:H1");
  worksheet.getCell("A1").value = safeText(input.schoolName);
  worksheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF102432" } };

  worksheet.mergeCells("A2:H2");
  worksheet.getCell("A2").value = "Daftar presensi kelas harian";
  worksheet.getCell("A2").font = { bold: true, size: 12, color: { argb: "FF14496B" } };

  worksheet.mergeCells("A3:H3");
  worksheet.getCell("A3").value = safeText(
    `Tahun ajaran ${input.academicYear} | ${formatExportDate(input.dateKey)} | ${input.classLabel}`,
  );

  worksheet.mergeCells("A4:H4");
  const metaParts = [`Dibuat ${input.generatedAtLabel}`];
  if (input.todayNotFinalNotice) {
    metaParts.push(input.todayNotFinalNotice);
  }
  worksheet.getCell("A4").value = safeText(metaParts.join(" | "));
  worksheet.getCell("A4").font = { color: { argb: "FF3D5566" } };

  headerStyleRow(worksheet.getRow(6) as unknown as Parameters<typeof headerStyleRow>[0], headers);

  input.rows.forEach((row, index) => {
    const conflictText =
      row.kind === "recorded" && row.hasLeaveScanConflict ? "Ada izin dan scan masuk" : "";
    const reasonText = row.kind === "recorded" ? (row.reason ?? "") : "";
    const added = worksheet.addRow([
      { formula: "ROW()-6", result: index + 1 },
      safeText(row.nisn),
      safeText(row.studentName),
      safeText(classReportStatusLabel(row)),
      safeText(row.arrivalTime ? row.arrivalTime.replace(":", ".") : "—"),
      safeText(classReportSourceLabel(row)),
      safeText(reasonText),
      safeText(conflictText),
    ]);
    const noCell = added.getCell(1);
    noCell.numFmt = "0";
    noCell.alignment = { horizontal: "right" };
    added.getCell(2).numFmt = "@";
    added.commit();
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], { type: XLSX_MIME });
}

/**
 * LP-03: Rekap rapor semester dalam format Excel.
 */
export async function buildSemesterRecapXlsxBlob(input: {
  schoolName: string;
  academicYear: string;
  semesterLabel: string;
  className: string;
  fromDate: string;
  toDate: string;
  generatedAtLabel: string;
  ongoingNotice?: string | null;
  todayNotFinalNotice?: string | null;
  rows: SemesterRecapRow[];
  totals: SemesterRecapTotals;
}): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const headers = [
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
  ] as const;

  const worksheet = workbook.addWorksheet("Rekap rapor semester", {
    views: [{ state: "frozen", ySplit: 6 }],
  });
  worksheet.columns = [
    { width: 7 },
    { width: 16 },
    { width: 14 },
    { width: 32 },
    { width: 10 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
    { width: 13 },
    { width: 15 },
    { width: 30 },
  ];
  worksheet.getColumn(2).numFmt = "@";
  worksheet.getColumn(3).numFmt = "@";

  worksheet.mergeCells("A1:K1");
  worksheet.getCell("A1").value = safeText(input.schoolName);
  worksheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF102432" } };

  worksheet.mergeCells("A2:K2");
  worksheet.getCell("A2").value = safeText(`Rekap rapor semester ${input.semesterLabel}`);
  worksheet.getCell("A2").font = { bold: true, size: 12, color: { argb: "FF14496B" } };

  worksheet.mergeCells("A3:K3");
  worksheet.getCell("A3").value = safeText(
    `Tahun ajaran ${input.academicYear} | Kelas ${input.className} | ${formatExportPeriod(input.fromDate, input.toDate)}`,
  );

  worksheet.mergeCells("A4:K4");
  const metaParts = [`Dibuat ${input.generatedAtLabel}`];
  if (input.ongoingNotice) {
    metaParts.push(input.ongoingNotice);
  }
  if (input.todayNotFinalNotice) {
    metaParts.push(input.todayNotFinalNotice);
  }
  worksheet.getCell("A4").value = safeText(metaParts.join(" | "));
  worksheet.getCell("A4").font = { color: { argb: "FF3D5566" } };

  headerStyleRow(worksheet.getRow(6) as unknown as Parameters<typeof headerStyleRow>[0], headers);

  input.rows.forEach((row, index) => {
    const added = worksheet.addRow([
      { formula: "ROW()-6", result: index + 1 },
      safeText(row.nisn),
      safeText(row.nis ?? ""),
      safeText(row.studentName),
      row.sick,
      row.excused,
      row.absent,
      row.effectiveSchoolDays,
      row.dispensasi,
      formatPercentCell(row.attendancePercent),
      safeText(row.note),
    ]);
    const noCell = added.getCell(1);
    noCell.numFmt = "0";
    noCell.alignment = { horizontal: "right" };
    added.getCell(2).numFmt = "@";
    added.getCell(3).numFmt = "@";
    added.commit();
  });

  const totalsRow = worksheet.addRow([
    "",
    "",
    "",
    "Jumlah",
    input.totals.sick,
    input.totals.excused,
    input.totals.absent,
    input.totals.effectiveSchoolDays,
    input.totals.dispensasi,
    formatPercentCell(input.totals.attendancePercent),
    "",
  ]);
  totalsRow.font = { bold: true, color: { argb: "FF102432" } };
  totalsRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE4EDF2" },
  };
  totalsRow.commit();

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], { type: XLSX_MIME });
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
 * LP-05: Riwayat kehadiran siswa per hari dalam format Excel.
 */
export async function buildStudentHistoryXlsxBlob(input: {
  schoolName: string;
  studentName: string;
  nisn: string;
  className: string;
  fromDate: string;
  toDate: string;
  generatedAtLabel: string;
  todayNotFinalNotice?: string | null;
  totals: StudentHistoryTotals;
  rows: StudentHistoryDayRow[];
}): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const headers = [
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
  ] as const;

  const worksheet = workbook.addWorksheet("Riwayat siswa", {
    views: [{ state: "frozen", ySplit: 6 }],
  });
  worksheet.columns = [
    { width: 7 },
    { width: 20 },
    { width: 11 },
    { width: 10 },
    { width: 14 },
    { width: 12 },
    { width: 20 },
    { width: 32 },
    { width: 30 },
    { width: 24 },
  ];

  worksheet.mergeCells("A1:J1");
  worksheet.getCell("A1").value = safeText(input.schoolName);
  worksheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF102432" } };

  worksheet.mergeCells("A2:J2");
  worksheet.getCell("A2").value = safeText(`Riwayat kehadiran: ${input.studentName}`);
  worksheet.getCell("A2").font = { bold: true, size: 12, color: { argb: "FF14496B" } };

  worksheet.mergeCells("A3:J3");
  worksheet.getCell("A3").value = safeText(
    `NISN ${input.nisn} | Kelas saat ini ${input.className} | ${formatExportPeriod(input.fromDate, input.toDate)}`,
  );

  worksheet.mergeCells("A4:J4");
  const summaryParts = [
    `Hadir ${input.totals.present}`,
    `Terlambat ${input.totals.late}`,
    `Dispensasi ${input.totals.dispensasi}`,
    `Izin ${input.totals.excused}`,
    `Sakit ${input.totals.sick}`,
    `Alfa ${input.totals.absent}`,
    `Kehadiran ${formatPercentCell(input.totals.attendancePercent)}`,
    `Dibuat ${input.generatedAtLabel}`,
  ];
  if (input.todayNotFinalNotice) {
    summaryParts.push(input.todayNotFinalNotice);
  }
  worksheet.getCell("A4").value = safeText(summaryParts.join(" | "));
  worksheet.getCell("A4").font = { color: { argb: "FF3D5566" } };

  headerStyleRow(worksheet.getRow(6) as unknown as Parameters<typeof headerStyleRow>[0], headers);

  input.rows.forEach((row, index) => {
    const added = worksheet.addRow([
      { formula: "ROW()-6", result: index + 1 },
      safeText(formatExportDate(row.dateKey)),
      safeText(WEEKDAY_LABELS[row.weekday]),
      safeText(row.className),
      safeText(historyStatusLabel(row.status)),
      safeText(row.arrivalTime ? row.arrivalTime.replace(":", ".") : "—"),
      safeText(historySourceLabel(row.source)),
      safeText(row.leaveSummary ?? ""),
      safeText(row.correctionSummary ?? ""),
      safeText(row.hasLeaveScanConflict ? "Ada izin dan scan masuk" : ""),
    ]);
    const noCell = added.getCell(1);
    noCell.numFmt = "0";
    noCell.alignment = { horizontal: "right" };
    added.commit();
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], { type: XLSX_MIME });
}
