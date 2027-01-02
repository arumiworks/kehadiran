/** Tests ADP-P1 student XLSX template (`No.` `ROW()-1`, text `@` format, `quotePrefix` safety), 3 optional parent/address columns, formula rejection, and 5 MB / 2,000-row limits */
import {
  STUDENT_IMPORT_COLUMNS,
  STUDENT_IMPORT_MAX_BYTES,
  STUDENT_IMPORT_MAX_ROWS,
} from "@shared/students";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  applyQuotePrefixSafety,
  buildStudentImportTemplateBuffer,
  parseStudentImportFile,
  parseStudentImportWorkbook,
  STUDENT_IMPORT_SAMPLE_ROWS,
} from "@/lib/student-xlsx";

describe("student-xlsx template generation and parsing", () => {
  it("writes No. formula ROW()-1, @ text format on NISN/NIS/birthDate/WA, and quotePrefix safety", async () => {
    const buffer = await buildStudentImportTemplateBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet("Data Siswa");
    expect(sheet).toBeDefined();

    // Header row: No. + all 10 STUDENT_IMPORT_COLUMNS
    expect(sheet?.getRow(1).getCell(1).value).toBe("No.");
    STUDENT_IMPORT_COLUMNS.forEach((col, idx) => {
      expect(sheet?.getRow(1).getCell(idx + 2).value).toBe(col.header);
    });

    // Row 2 formatting checks
    const row2 = sheet?.getRow(2);
    expect(row2?.getCell(1).numFmt).toBe("0");
    expect(row2?.getCell(1).value).toMatchObject({ formula: "ROW()-1", result: 1 });

    // Columns: 2=NISN, 3=NIS, 7=Tanggal Lahir, 11=Nomor WA Orang Tua/Wali
    expect(row2?.getCell(2).numFmt).toBe("@");
    expect(row2?.getCell(3).numFmt).toBe("@");
    expect(row2?.getCell(7).numFmt).toBe("@");
    expect(row2?.getCell(11).numFmt).toBe("@");
    expect(row2?.getCell(11).value).toBe("081234567890");

    // Formula-injection neutralization via quotePrefix helper and template writer
    expect(applyQuotePrefixSafety("=CMD()")).toBe("'=CMD()");
    expect(applyQuotePrefixSafety("+6281234567890")).toBe("'+6281234567890");
    expect(applyQuotePrefixSafety("-1+1")).toBe("'-1+1");
    expect(applyQuotePrefixSafety("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(applyQuotePrefixSafety("\tA")).toBe("'\tA");
    expect(applyQuotePrefixSafety("\rA")).toBe("'\rA");
    expect(applyQuotePrefixSafety("Desa Cendono")).toBe("Desa Cendono");

    const unsafeBuffer = await buildStudentImportTemplateBuffer([
      {
        nisn: "0091234569",
        nis: "2607099",
        name: '=HYPERLINK("https://example.invalid")',
        className: "7A",
        gender: "P",
        birthDate: "2013-05-14",
        status: "Aktif",
        address: "-Jl. Raya Dawe",
        parentName: "@Wali",
        parentWhatsapp: "+6281234567899",
      },
    ]);
    const unsafeWb = new ExcelJS.Workbook();
    await unsafeWb.xlsx.load(unsafeBuffer);
    const unsafeRow = unsafeWb.getWorksheet("Data Siswa")?.getRow(2);
    expect(unsafeRow?.getCell(4).value).toBe('\'=HYPERLINK("https://example.invalid")');
    expect(unsafeRow?.getCell(9).value).toBe("'-Jl. Raya Dawe");
    expect(unsafeRow?.getCell(10).value).toBe("'@Wali");
    expect(unsafeRow?.getCell(11).value).toBe("'+6281234567899");
  });

  it("parses template rows including Alamat, Nama Orang Tua/Wali, and Nomor WA Orang Tua/Wali plus aliases", async () => {
    const buffer = await buildStudentImportTemplateBuffer();
    const parsed = await parseStudentImportWorkbook(buffer);
    expect(parsed).toHaveLength(STUDENT_IMPORT_SAMPLE_ROWS.length);
    expect(parsed[0]).toMatchObject({
      rowNumber: 2,
      nisn: "0091234561",
      address: "Desa Cendono RT 02 RW 01, Dawe, Kudus",
      parentName: "Siti Aminah",
      parentWhatsapp: "081234567890",
    });
    expect(parsed[0]?.formulaColumns).toBeUndefined();

    // Header alias variations
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Siswa");
    ws.addRow([
      "No.",
      "NISN",
      "Nama Siswa",
      "Rombel",
      "L/P",
      "Alamat",
      "Nama Wali",
      "No WA Orang Tua/Wali",
    ]);
    ws.addRow([
      { formula: "ROW()-1", result: 1 },
      "0091234570",
      "Dewi Kartika",
      "8A",
      "P",
      "Desa Lau, Dawe",
      "Hendra Wijaya",
      "0812-3456-7890",
    ]);
    const aliasBuffer = await wb.xlsx.writeBuffer();
    const aliasRows = await parseStudentImportWorkbook(new Uint8Array(aliasBuffer));
    expect(aliasRows).toHaveLength(1);
    expect(aliasRows[0]).toMatchObject({
      nisn: "0091234570",
      name: "Dewi Kartika",
      className: "8A",
      gender: "P",
      address: "Desa Lau, Dawe",
      parentName: "Hendra Wijaya",
      parentWhatsapp: "0812-3456-7890",
    });
    expect(aliasRows[0]?.formulaColumns).toBeUndefined();
  });

  it("detects formula cells in non-No. columns without hiding them silently", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data Siswa");
    ws.addRow([
      "No.",
      "NISN",
      "Nama Lengkap",
      "Kelas",
      "Jenis Kelamin",
      "Alamat",
      "Nama Orang Tua/Wali",
      "Nomor WA Orang Tua/Wali",
    ]);
    ws.addRow([
      { formula: "ROW()-1", result: 1 },
      "0091234561",
      { formula: 'CONCAT("Aisyah", " Putri")', result: "Aisyah Putri" },
      "7A",
      "P",
      "",
      "Siti Aminah",
      { formula: '"081234567890"', result: "081234567890" },
    ]);
    ws.addRow([
      { formula: "ROW()-1", result: 2 },
      "0091234562",
      "Bima Prasetyo",
      "7A",
      "L",
      "",
      "Slamet Widodo",
      "6281234567891",
    ]);
    ws.fillFormula("F2:F3", '"Desa Cendono"');

    const buffer = await wb.xlsx.writeBuffer();
    const rows = await parseStudentImportWorkbook(new Uint8Array(buffer));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.formulaColumns).toEqual(["name", "address", "parentWhatsapp"]);
    expect(rows[0]?.name).not.toBe("Aisyah Putri");
    expect(rows[1]?.formulaColumns).toEqual(["address"]);
  });

  it("rejects files over 5 MB and workbooks over 2,000 rows with plain Indonesian errors", async () => {
    const oversized = new Uint8Array(STUDENT_IMPORT_MAX_BYTES + 1);
    await expect(parseStudentImportWorkbook(oversized)).rejects.toThrow(/5 MB/i);

    const oversizedFile = {
      name: "besar.xlsx",
      size: STUDENT_IMPORT_MAX_BYTES + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File;
    await expect(parseStudentImportFile(oversizedFile)).rejects.toThrow(/5 MB/i);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data Siswa");
    ws.addRow(["NISN", "Nama Lengkap", "Kelas", "Jenis Kelamin"]);
    for (let i = 1; i <= STUDENT_IMPORT_MAX_ROWS + 1; i += 1) {
      ws.addRow([String(i).padStart(10, "0"), `Siswa ${i}`, "7A", i % 2 === 0 ? "L" : "P"]);
    }
    const overRowsBuffer = await wb.xlsx.writeBuffer();
    await expect(parseStudentImportWorkbook(new Uint8Array(overRowsBuffer))).rejects.toThrow(
      /2\.000/,
    );
  });

  it("returns fileName, fileSizeBytes, and rows from parseStudentImportFile", async () => {
    const buffer = await buildStudentImportTemplateBuffer();
    const fakeFile = {
      name: "siswa-spensada.xlsx",
      size: buffer.byteLength,
      arrayBuffer: async () => buffer,
    } as unknown as File;

    const result = await parseStudentImportFile(fakeFile);
    expect(result.fileName).toBe("siswa-spensada.xlsx");
    expect(result.fileSizeBytes).toBe(buffer.byteLength);
    expect(result.rows).toHaveLength(STUDENT_IMPORT_SAMPLE_ROWS.length);
  });

  it("rejects a tiny ZIP whose central directory declares >50 MB uncompressed before exceljs loads", async () => {
    const fileName = new TextEncoder().encode("xl/workbook.xml");
    const cdhLength = 46 + fileName.length;
    const eocdLength = 22;
    const zip = new Uint8Array(cdhLength + eocdLength);
    const view = new DataView(zip.buffer);

    // Central Directory File Header (declares 50 MB + 1 byte uncompressed)
    view.setUint32(0, 0x02014b50, true);
    view.setUint32(24, 50 * 1024 * 1024 + 1, true);
    view.setUint16(28, fileName.length, true);
    zip.set(fileName, 46);

    // End of Central Directory
    view.setUint32(cdhLength, 0x06054b50, true);
    view.setUint16(cdhLength + 8, 1, true);
    view.setUint16(cdhLength + 10, 1, true);
    view.setUint32(cdhLength + 12, cdhLength, true);
    view.setUint32(cdhLength + 16, 0, true);

    await expect(parseStudentImportWorkbook(zip)).rejects.toThrow(/50 MB/);
  });

  it("never imports exceljs inside src/worker outside tests", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join, resolve } = await import("node:path");
    const workerRoot = resolve(import.meta.dirname, "../../worker");
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name === "__tests__") {
            continue;
          }
          files.push(...walk(join(dir, entry.name)));
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          files.push(join(dir, entry.name));
        }
      }
      return files;
    };
    const offenders = walk(workerRoot).filter((file) =>
      /\bfrom\s+["']exceljs["']|import\(\s*["']exceljs["']/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
