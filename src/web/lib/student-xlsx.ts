import { applyQuotePrefixSafety } from "@shared/exports";
import {
  type RawStudentImportRow,
  STUDENT_IMPORT_COLUMNS,
  STUDENT_IMPORT_MAX_BYTES,
  STUDENT_IMPORT_MAX_ROWS,
  STUDENT_IMPORT_MAX_UNCOMPRESSED_BYTES,
  type StudentImportColumnKey,
} from "@shared/students";

export { applyQuotePrefixSafety };

export interface StudentImportSampleRow {
  nisn: string;
  nis?: string;
  name: string;
  className: string;
  gender: string;
  birthDate?: string;
  status?: string;
  address?: string;
  parentName?: string;
  parentWhatsapp?: string;
}

export const STUDENT_IMPORT_SAMPLE_ROWS: readonly StudentImportSampleRow[] = [
  {
    nisn: "0091234561",
    nis: "2607001",
    name: "Aisyah Putri Ramadhani",
    className: "7A",
    gender: "P",
    birthDate: "2013-05-14",
    status: "Aktif",
    address: "Desa Cendono RT 02 RW 01, Dawe, Kudus",
    parentName: "Siti Aminah",
    parentWhatsapp: "081234567890",
  },
  {
    nisn: "0091234562",
    nis: "2607002",
    name: "Bima Prasetyo",
    className: "7A",
    gender: "L",
    birthDate: "2013-08-21",
    status: "Aktif",
    address: "Desa Piji RT 04 RW 02, Dawe, Kudus",
    parentName: "Slamet Widodo",
    parentWhatsapp: "6281234567891",
  },
];

const COLUMN_WIDTHS: Record<StudentImportColumnKey, number> = {
  nisn: 16,
  nis: 14,
  name: 30,
  className: 12,
  gender: 16,
  birthDate: 16,
  status: 16,
  address: 34,
  parentName: 26,
  parentWhatsapp: 24,
};

const HEADER_ALIASES: Record<string, StudentImportColumnKey> = {
  nisn: "nisn",
  nis: "nis",
  "nis lokal": "nis",
  "nomor induk": "nis",
  "nama lengkap": "name",
  nama: "name",
  "nama siswa": "name",
  kelas: "className",
  rombel: "className",
  "jenis kelamin": "gender",
  jk: "gender",
  "l/p": "gender",
  gender: "gender",
  "tanggal lahir": "birthDate",
  "tgl lahir": "birthDate",
  "status aktif": "status",
  status: "status",
  alamat: "address",
  "alamat siswa": "address",
  "nama orang tua/wali": "parentName",
  "nama orang tua": "parentName",
  "nama wali": "parentName",
  "orang tua/wali": "parentName",
  "nomor wa orang tua/wali": "parentWhatsapp",
  "no wa orang tua/wali": "parentWhatsapp",
  "nomor wa": "parentWhatsapp",
  "wa orang tua": "parentWhatsapp",
  "no hp orang tua": "parentWhatsapp",
  "wa orang tua/wali": "parentWhatsapp",
};

const ROW_NUMBER_HEADERS = new Set(["no", "no.", "nomor"]);

async function loadExcelJs() {
  const mod = await import("exceljs");
  return mod.default ?? mod;
}

function normalizeHeaderLabel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s*\*\s*$/g, "");
}

function formatUtcDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isFormulaCellValue(rawValue: unknown): boolean {
  if (!rawValue || typeof rawValue !== "object") {
    return false;
  }
  const obj = rawValue as Record<string, unknown>;
  return (
    (typeof obj.formula === "string" && obj.formula.trim().length > 0) ||
    (typeof obj.sharedFormula === "string" && obj.sharedFormula.trim().length > 0)
  );
}

function extractRawFormulaText(rawValue: unknown): string {
  if (!rawValue || typeof rawValue !== "object") {
    return "";
  }
  const obj = rawValue as Record<string, unknown>;
  if (typeof obj.formula === "string" && obj.formula.trim().length > 0) {
    const trimmed = obj.formula.trim();
    return trimmed.startsWith("=") ? trimmed : `=${trimmed}`;
  }
  return "";
}

function extractExcelValueString(rawValue: unknown, formattedText: string): string {
  if (rawValue === null || rawValue === undefined) {
    return "";
  }

  if (typeof rawValue === "string") {
    return rawValue.trim();
  }

  if (rawValue instanceof Date) {
    return Number.isNaN(rawValue.getTime()) ? "" : formatUtcDateKey(rawValue);
  }

  if (typeof rawValue === "number") {
    if (!Number.isFinite(rawValue)) {
      return "";
    }
    const cleanFormatted = formattedText.trim();
    // Pulihkan nol di depan jika sel angka diformat khusus di Excel (mis. 0000000000)
    if (/^\d+$/.test(cleanFormatted) && Number(cleanFormatted) === rawValue) {
      return cleanFormatted;
    }
    // Pulihkan tanggal jika sel angka diformat YYYY-MM-DD di Excel
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanFormatted)) {
      return cleanFormatted;
    }
    return String(rawValue);
  }

  if (typeof rawValue === "boolean") {
    return rawValue ? "Aktif" : "Nonaktif";
  }

  if (typeof rawValue === "object") {
    const obj = rawValue as Record<string, unknown>;

    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((segment) => {
          if (segment && typeof segment === "object" && "text" in segment) {
            return String((segment as { text?: unknown }).text ?? "");
          }
          return "";
        })
        .join("")
        .trim();
    }

    if ("result" in obj && obj.result !== undefined) {
      return extractExcelValueString(obj.result, formattedText);
    }

    if ("text" in obj && typeof obj.text === "string") {
      return obj.text.trim();
    }

    if ("error" in obj) {
      return "";
    }
  }

  return formattedText.trim();
}

function toExactArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof Uint8Array) {
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    return copy.buffer;
  }
  return input.slice(0);
}

/**
 * D-30 & ADP-P1: Membuat workbook templat impor siswa dengan kolom NISN, NIS,
 * tanggal lahir, dan nomor WA orang tua/wali berformat teks (`@`) serta perlindungan
 * quotePrefix terhadap formula injection.
 */
export async function buildStudentImportTemplateBuffer(
  sampleRows: readonly StudentImportSampleRow[] = STUDENT_IMPORT_SAMPLE_ROWS,
): Promise<ArrayBuffer> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet("Data Siswa", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  worksheet.columns = [
    {
      header: "No.",
      key: "rowNo",
      width: 7,
      style: { numFmt: "0", alignment: { horizontal: "right" } },
    },
    ...STUDENT_IMPORT_COLUMNS.map((col) => ({
      header: col.header,
      key: col.key,
      width: COLUMN_WIDTHS[col.key],
      style: col.textFormat || col.key === "birthDate" ? { numFmt: "@" } : {},
    })),
  ];

  for (const col of STUDENT_IMPORT_COLUMNS) {
    if (col.textFormat || col.key === "birthDate") {
      worksheet.getColumn(col.key).numFmt = "@";
    }
  }

  const headerRow = worksheet.getRow(1);
  headerRow.getCell(1).alignment = { horizontal: "right" };
  headerRow.font = { bold: true, color: { argb: "FF102432" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEEF3F7" },
  };
  headerRow.commit();

  sampleRows.forEach((sample, index) => {
    const rowPayload: Record<string, unknown> = {
      rowNo: { formula: "ROW()-1", result: index + 1 },
    };
    for (const col of STUDENT_IMPORT_COLUMNS) {
      const rawValue = sample[col.key];
      rowPayload[col.key] =
        typeof rawValue === "string" ? applyQuotePrefixSafety(rawValue) : (rawValue ?? "");
    }

    const added = worksheet.addRow(rowPayload);
    added.getCell("rowNo").numFmt = "0";
    added.getCell("rowNo").alignment = { horizontal: "right" };
    for (const col of STUDENT_IMPORT_COLUMNS) {
      const cell = added.getCell(col.key);
      const rawValue = sample[col.key];
      const safeValue =
        typeof rawValue === "string" ? applyQuotePrefixSafety(rawValue) : String(rawValue ?? "");
      cell.value = safeValue;
      if (col.textFormat || col.key === "birthDate") {
        cell.numFmt = "@";
      }
    }
    added.commit();
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return toExactArrayBuffer(new Uint8Array(rawBuffer));
}

export async function downloadStudentImportTemplate(academicYear?: string): Promise<void> {
  const buffer = await buildStudentImportTemplateBuffer();
  const yearSlug = (academicYear ?? "aktif").replace(/[^a-zA-Z0-9-]+/g, "-");
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `templat-impor-siswa-${yearSlug}.xlsx`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface ParsedStudentImportFile {
  fileName: string;
  fileSizeBytes: number;
  rows: RawStudentImportRow[];
}

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CDH_SIGNATURE = 0x02014b50;
const ZIP64_SENTINEL_32 = 0xffffffff;
const MAX_ZIP_COMMENT_BYTES = 0xffff;

export const STUDENT_IMPORT_UNCOMPRESSED_SIZE_ERROR =
  "Ukuran isi berkas Excel setelah dibuka melebihi batas 50 MB. Perkecil berkas, lalu unggah lagi.";

export function assertSafeXlsxUncompressedSize(
  input: ArrayBuffer | Uint8Array,
  maxUncompressedBytes = STUDENT_IMPORT_MAX_UNCOMPRESSED_BYTES,
): void {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input.slice(0));
  if (bytes.byteLength < 22) {
    return;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const searchStart = Math.max(0, bytes.byteLength - (22 + MAX_ZIP_COMMENT_BYTES));
  let eocdOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) {
    return;
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  if (
    totalEntries === 0xffff ||
    centralDirSize === ZIP64_SENTINEL_32 ||
    centralDirOffset === ZIP64_SENTINEL_32
  ) {
    throw new Error(STUDENT_IMPORT_UNCOMPRESSED_SIZE_ERROR);
  }

  let cursor = centralDirOffset;
  const centralDirEnd = Math.min(bytes.byteLength, centralDirOffset + centralDirSize);
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > centralDirEnd) {
      break;
    }
    if (view.getUint32(cursor, true) !== ZIP_CDH_SIGNATURE) {
      break;
    }
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);

    if (uncompressedSize === ZIP64_SENTINEL_32) {
      throw new Error(STUDENT_IMPORT_UNCOMPRESSED_SIZE_ERROR);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxUncompressedBytes) {
      throw new Error(STUDENT_IMPORT_UNCOMPRESSED_SIZE_ERROR);
    }
    cursor += 46 + fileNameLen + extraLen + commentLen;
  }
}

/**
 * Mem-parse berkas `.xlsx` menjadi baris mentah siap pratinjau tanpa menghilangkan nol di depan NISN,
 * memeriksa batas ukuran & jumlah baris, serta menandai sel rumus pada kolom non-No.
 */
export async function parseStudentImportWorkbook(
  input: ArrayBuffer | Uint8Array,
): Promise<RawStudentImportRow[]> {
  if (input.byteLength > STUDENT_IMPORT_MAX_BYTES) {
    throw new Error("Ukuran berkas impor paling besar 5 MB. Perkecil berkas, lalu unggah lagi.");
  }
  assertSafeXlsxUncompressedSize(input);

  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(toExactArrayBuffer(input));

  const worksheet = workbook.worksheets.find((sheet) => sheet.rowCount > 0);
  if (!worksheet) {
    throw new Error("Berkas Excel kosong atau tidak punya lembar kerja. Pilih berkas lain.");
  }

  let headerRowNumber = 0;
  let rowNoColumnNumber: number | null = null;
  const columnIndexByKey = new Map<StudentImportColumnKey, number>();

  for (let rowIndex = 1; rowIndex <= Math.min(worksheet.rowCount, 10); rowIndex += 1) {
    const candidateRow = worksheet.getRow(rowIndex);
    const candidateMap = new Map<StudentImportColumnKey, number>();
    let candidateRowNoCol: number | null = null;

    candidateRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const label = normalizeHeaderLabel(extractExcelValueString(cell.value, cell.text ?? ""));
      if (ROW_NUMBER_HEADERS.has(label) && candidateRowNoCol === null) {
        candidateRowNoCol = colNumber;
        return;
      }
      const matchedKey = HEADER_ALIASES[label];
      if (matchedKey && !candidateMap.has(matchedKey)) {
        candidateMap.set(matchedKey, colNumber);
      }
    });

    if (candidateMap.size > 0) {
      headerRowNumber = rowIndex;
      rowNoColumnNumber = candidateRowNoCol;
      for (const [key, colIdx] of candidateMap.entries()) {
        columnIndexByKey.set(key, colIdx);
      }
      break;
    }
  }

  if (headerRowNumber === 0) {
    throw new Error(
      "Baris judul kolom tidak ditemukan. Pakai templat Excel yang memuat kolom NISN, Nama Lengkap, Kelas, dan Jenis Kelamin.",
    );
  }

  const missingRequiredHeaders = STUDENT_IMPORT_COLUMNS.filter(
    (col) => col.required && !columnIndexByKey.has(col.key),
  ).map((col) => col.header);

  if (missingRequiredHeaders.length > 0) {
    throw new Error(
      `Kolom wajib belum ditemukan pada berkas Excel: ${missingRequiredHeaders.join(", ")}.`,
    );
  }

  const keyByColumnIndex = new Map<number, StudentImportColumnKey>();
  for (const [key, colIdx] of columnIndexByKey.entries()) {
    keyByColumnIndex.set(colIdx, key);
  }

  const readCol = (
    rowNumber: number,
    key: StudentImportColumnKey,
    formulaColumns: string[],
  ): string => {
    const colNumber = columnIndexByKey.get(key);
    if (!colNumber) {
      return "";
    }
    const cell = worksheet.getRow(rowNumber).getCell(colNumber);
    if (isFormulaCellValue(cell.value)) {
      formulaColumns.push(key);
      return extractRawFormulaText(cell.value);
    }
    let safeText = "";
    try {
      safeText = cell.text ?? "";
    } catch {
      safeText = "";
    }
    return extractExcelValueString(cell.value, safeText);
  };

  const rows: RawStudentImportRow[] = [];
  for (let rowNumber = headerRowNumber + 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const formulaColumns: string[] = [];

    const nisn = readCol(rowNumber, "nisn", formulaColumns);
    const nis = readCol(rowNumber, "nis", formulaColumns);
    const name = readCol(rowNumber, "name", formulaColumns);
    const className = readCol(rowNumber, "className", formulaColumns);
    const gender = readCol(rowNumber, "gender", formulaColumns);
    const birthDate = readCol(rowNumber, "birthDate", formulaColumns);
    const status = readCol(rowNumber, "status", formulaColumns);
    const address = readCol(rowNumber, "address", formulaColumns);
    const parentName = readCol(rowNumber, "parentName", formulaColumns);
    const parentWhatsapp = readCol(rowNumber, "parentWhatsapp", formulaColumns);

    // Deteksi juga rumus pada kolom lain selain kolom No.
    const rowRef = worksheet.getRow(rowNumber);
    rowRef.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber === rowNoColumnNumber || keyByColumnIndex.has(colNumber)) {
        return;
      }
      if (isFormulaCellValue(cell.value)) {
        formulaColumns.push(`kolom-${colNumber}`);
      }
    });

    const isCompletelyBlank =
      formulaColumns.length === 0 &&
      !nisn &&
      !nis &&
      !name &&
      !className &&
      !gender &&
      !birthDate &&
      !status &&
      !address &&
      !parentName &&
      !parentWhatsapp;
    if (isCompletelyBlank) {
      continue;
    }

    if (rows.length >= STUDENT_IMPORT_MAX_ROWS) {
      throw new Error(
        "Jumlah data melebihi batas 2.000 siswa per unggahan. Bagi berkas menjadi beberapa bagian.",
      );
    }

    rows.push({
      rowNumber,
      nisn,
      nis: nis || undefined,
      name,
      className,
      gender,
      birthDate: birthDate || undefined,
      status: status || undefined,
      address: address || undefined,
      parentName: parentName || undefined,
      parentWhatsapp: parentWhatsapp || undefined,
      ...(formulaColumns.length > 0 ? { formulaColumns } : {}),
    });
  }

  if (rows.length === 0) {
    throw new Error("Berkas Excel belum memuat baris data siswa di bawah judul kolom.");
  }

  return rows;
}

export async function parseStudentImportFile(file: File): Promise<ParsedStudentImportFile> {
  if (file.size > STUDENT_IMPORT_MAX_BYTES) {
    throw new Error("Ukuran berkas impor paling besar 5 MB. Perkecil berkas, lalu unggah lagi.");
  }
  const buffer = await file.arrayBuffer();
  const rows = await parseStudentImportWorkbook(buffer);
  return {
    fileName: file.name,
    fileSizeBytes: file.size,
    rows,
  };
}
