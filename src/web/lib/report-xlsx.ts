import type { ClosedDaySummary } from "@shared/calendar";
import type { AttendanceReportRow, AttendanceReportTotals } from "@shared/reports";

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

const RECAP_COLUMNS = [
  "No.",
  "Tanggal",
  "Kelas",
  "Hadir",
  "Terlambat",
  "Izin",
  "Sakit",
  "Alfa",
  "Belum ada catatan",
  "Total kedatangan",
] as const;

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

/**
 * Membuat berkas Excel rekap kehadiran. Kolom nomor induk siswa tidak disertakan.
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
}): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet("Rekap kehadiran", {
    views: [{ state: "frozen", ySplit: 6 }],
  });

  worksheet.columns = [
    { width: 7 },
    { width: 22 },
    { width: 16 },
    { width: 12 },
    { width: 14 },
    { width: 10 },
    { width: 10 },
    { width: 10 },
    { width: 20 },
    { width: 18 },
  ];

  worksheet.mergeCells("A1:J1");
  worksheet.getCell("A1").value = input.schoolName;
  worksheet.getCell("A1").font = { bold: true, size: 14, color: { argb: "FF102432" } };

  worksheet.mergeCells("A2:J2");
  worksheet.getCell("A2").value = "Rekap kehadiran";
  worksheet.getCell("A2").font = { bold: true, size: 12, color: { argb: "FF14496B" } };

  worksheet.mergeCells("A3:J3");
  worksheet.getCell("A3").value =
    `Tahun ajaran ${input.academicYear} · ${formatExportPeriod(input.fromDate, input.toDate)} · ${input.classLabel}`;

  worksheet.mergeCells("A4:J4");
  worksheet.getCell("A4").value = `Dibuat ${input.generatedAtLabel}`;
  worksheet.getCell("A4").font = { color: { argb: "FF3D5566" } };

  if (input.closedDays && input.closedDays.length > 0) {
    worksheet.mergeCells("A5:J5");
    worksheet.getCell("A5").value = formatClosedDaysNote(input.closedDays);
    worksheet.getCell("A5").font = { color: { argb: "FF3D5566" } };
  }

  const headerRow = worksheet.getRow(6);
  RECAP_COLUMNS.forEach((label, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = label;
    if (index === 0) {
      cell.alignment = { horizontal: "right" };
    }
  });
  headerRow.font = { bold: true, color: { argb: "FF102432" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEEF3F7" },
  };
  headerRow.commit();

  input.rows.forEach((row, index) => {
    const added = worksheet.addRow([
      { formula: "ROW()-6", result: index + 1 },
      formatExportDate(row.dateKey),
      row.className,
      row.present,
      row.late,
      row.excused,
      row.sick,
      row.absent,
      row.unrecorded,
      row.totalArrivals,
    ]);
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
    input.totals.absent,
    input.totals.unrecorded,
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
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
