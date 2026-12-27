import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  A4_PORTRAIT_HEIGHT_MM,
  A4_PORTRAIT_WIDTH_MM,
  computeA4CardSlots,
  getQrCardPayload,
  QR_CARD_HEIGHT_MM,
  QR_CARD_WIDTH_MM,
  QR_CARDS_PER_A4_PAGE,
} from "@/lib/student-qr-cards";
import {
  buildStudentImportTemplateBuffer,
  parseStudentImportWorkbook,
  STUDENT_IMPORT_SAMPLE_ROWS,
} from "@/lib/student-xlsx";
import {
  CreateStudentInputSchema,
  MoveStudentsInputSchema,
  makeClassDocId,
  normalizeStudentNameLower,
  STUDENT_IMPORT_COLUMNS,
} from "../students.ts";

describe("Kontrak shared siswa, templat XLSX, dan tata letak kartu QR", () => {
  it("menyusun ID dokumen kelas terikat tahun ajaran aktif (D-33)", () => {
    expect(makeClassDocId("2026/2027", "7A")).toBe("2026-2027_7a");
    expect(makeClassDocId("2026/2027", " VII - A ")).toBe("2026-2027_vii-a");
    expect(() => makeClassDocId("2026/2027", "---")).toThrow();
  });

  it("memvalidasi input siswa dengan menjaga nol di depan NISN 10 digit (D-30)", () => {
    const valid = CreateStudentInputSchema.safeParse({
      nisn: "0091234561",
      nis: "2607001",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      birthDate: "2013-05-14",
      classId: "2026-2027_7a",
      active: true,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.nisn).toBe("0091234561");
    }

    const strippedZero = CreateStudentInputSchema.safeParse({
      nisn: "91234561",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      classId: "2026-2027_7a",
      active: true,
    });
    expect(strippedZero.success).toBe(false);

    const invalidDate = CreateStudentInputSchema.safeParse({
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      birthDate: "2013-02-30",
      classId: "2026-2027_7a",
      active: true,
    });
    expect(invalidDate.success).toBe(false);

    expect(normalizeStudentNameLower("  Aisyah   Putri  Ramadhani ")).toBe(
      "aisyah putri ramadhani",
    );
  });

  it("memvalidasi skema pindah kelas massal", () => {
    expect(
      MoveStudentsInputSchema.safeParse({
        studentIds: ["stu-1", "stu-2"],
        targetClassId: "2026-2027_8b",
      }).success,
    ).toBe(true);

    expect(
      MoveStudentsInputSchema.safeParse({
        studentIds: [],
        targetClassId: "2026-2027_8b",
      }).success,
    ).toBe(false);
  });

  it("membuat templat XLSX berformat teks (@) pada kolom NISN & NIS dan menjaga nol di depan saat di-parse ulang", async () => {
    const buffer = await buildStudentImportTemplateBuffer();
    expect(buffer.byteLength).toBeGreaterThan(1000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet("Data Siswa");
    expect(sheet).toBeDefined();

    // Kolom 1 adalah No. (rumus), kolom 2 NISN (@), dan kolom 3 NIS (@)
    expect(STUDENT_IMPORT_COLUMNS[0]?.key).toBe("nisn");
    expect(STUDENT_IMPORT_COLUMNS[1]?.key).toBe("nis");
    expect(sheet?.getRow(1).getCell(1).value).toBe("No.");
    expect(sheet?.getRow(2).getCell(1).numFmt).toBe("0");
    expect(sheet?.getRow(2).getCell(1).value).toMatchObject({ formula: "ROW()-1", result: 1 });
    expect(sheet?.getRow(2).getCell(2).numFmt).toBe("@");
    expect(sheet?.getRow(2).getCell(3).numFmt).toBe("@");

    const parsedRows = await parseStudentImportWorkbook(buffer);
    expect(parsedRows).toHaveLength(STUDENT_IMPORT_SAMPLE_ROWS.length);
    expect(parsedRows[0]).toMatchObject({
      rowNumber: 2,
      nisn: "0091234561",
      nis: "2607001",
      name: "Aisyah Putri Ramadhani",
      className: "7A",
      gender: "P",
      birthDate: "2013-05-14",
      status: "Aktif",
    });
    expect(parsedRows[1]?.nisn).toBe("0091234562");

    // Baris kosong yang hanya berisi angka No. harus dilewati
    sheet?.addRow([3]);
    const withTrailingNumberOnly = await workbook.xlsx.writeBuffer();
    const reparsed = await parseStudentImportWorkbook(new Uint8Array(withTrailingNumberOnly));
    expect(reparsed).toHaveLength(STUDENT_IMPORT_SAMPLE_ROWS.length);

    // Berkas lama tanpa kolom No. tetap terbaca
    const legacyWb = new ExcelJS.Workbook();
    const legacySheet = legacyWb.addWorksheet("Data Siswa");
    legacySheet.addRow(["NISN", "Nama Lengkap", "Kelas", "Jenis Kelamin"]);
    legacySheet.addRow(["0091234569", "Dewi Kartika", "7B", "P"]);
    const legacyBuffer = await legacyWb.xlsx.writeBuffer();
    const legacyParsed = await parseStudentImportWorkbook(new Uint8Array(legacyBuffer));
    expect(legacyParsed).toHaveLength(1);
    expect(legacyParsed[0]?.nisn).toBe("0091234569");
  });

  it("menjaga isi QR hanya string NISN 10 digit (D-06) dan slot cetak A4 ukuran KTP 85,6 x 54 mm (D-31)", () => {
    expect(getQrCardPayload({ nisn: "0091234561" })).toBe("0091234561");
    expect(() => getQrCardPayload({ nisn: "00912" })).toThrow();

    const slots = computeA4CardSlots();
    expect(slots).toHaveLength(QR_CARDS_PER_A4_PAGE);
    for (const slot of slots) {
      expect(slot.widthMm).toBe(QR_CARD_WIDTH_MM);
      expect(slot.heightMm).toBe(QR_CARD_HEIGHT_MM);
      expect(slot.xMm).toBeGreaterThanOrEqual(0);
      expect(slot.yMm).toBeGreaterThanOrEqual(0);
      expect(slot.xMm + slot.widthMm).toBeLessThanOrEqual(A4_PORTRAIT_WIDTH_MM);
      expect(slot.yMm + slot.heightMm).toBeLessThanOrEqual(A4_PORTRAIT_HEIGHT_MM);
    }
  });
});
