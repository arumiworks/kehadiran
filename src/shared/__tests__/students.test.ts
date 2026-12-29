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
  normalizeParentWhatsappRaw,
  normalizeStudentNameLower,
  OptionalParentNameInputSchema,
  OptionalParentWhatsappInputSchema,
  OptionalStudentAddressInputSchema,
  PARENT_WHATSAPP_ERROR_MESSAGE,
  parseOptionalParentWhatsapp,
  resolveStudentActivePeriods,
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

  it("menormalisasi dan memvalidasi nomor WA orang tua/wali (D-115)", () => {
    expect(normalizeParentWhatsappRaw("0812-3456-7890")).toBe("6281234567890");
    expect(normalizeParentWhatsappRaw("+62 812 3456 7890")).toBe("6281234567890");
    expect(normalizeParentWhatsappRaw("(0812) 345.6789")).toBe("628123456789");
    expect(normalizeParentWhatsappRaw("   ")).toBeNull();

    expect(parseOptionalParentWhatsapp("0812-3456-7890")).toEqual({
      ok: true,
      value: "6281234567890",
    });
    expect(parseOptionalParentWhatsapp("+62 812 3456 7890")).toEqual({
      ok: true,
      value: "6281234567890",
    });
    expect(parseOptionalParentWhatsapp("(0812) 345.6789")).toEqual({
      ok: true,
      value: "628123456789",
    });
    expect(parseOptionalParentWhatsapp("")).toEqual({ ok: true, value: null });
    expect(parseOptionalParentWhatsapp("   ")).toEqual({ ok: true, value: null });
    expect(parseOptionalParentWhatsapp(null)).toEqual({ ok: true, value: null });
    expect(parseOptionalParentWhatsapp(undefined)).toEqual({ ok: true, value: null });

    // Nomor tidak valid: bukan awalan 08/628, terlalu pendek (<10 digit), atau terlalu panjang (>15 digit)
    const invalidNumbers = [
      "12345",
      "0211234567",
      "62211234567",
      "08123456", // -> 628123456 (9 digit, terlalu pendek)
      "628123456", // 9 digit
      "081234567890123", // -> 6281234567890123 (16 digit, terlalu panjang)
      "6281234567890123", // 16 digit
      "0812-abcd-7890",
    ];
    for (const raw of invalidNumbers) {
      expect(parseOptionalParentWhatsapp(raw)).toEqual({
        ok: false,
        error: PARENT_WHATSAPP_ERROR_MESSAGE,
      });
      expect(OptionalParentWhatsappInputSchema.safeParse(raw).success).toBe(false);
    }

    // Batas panjang valid: tepat 10 digit (628 + 7 angka) dan tepat 15 digit (628 + 12 angka)
    expect(OptionalParentWhatsappInputSchema.parse("081234567")).toBe("6281234567");
    expect(OptionalParentWhatsappInputSchema.parse("08123456789012")).toBe("628123456789012");
    expect(OptionalParentWhatsappInputSchema.parse(null)).toBeNull();
  });

  it("memvalidasi nama orang tua/wali dan alamat siswa opsional", () => {
    expect(OptionalParentNameInputSchema.parse("")).toBeNull();
    expect(OptionalParentNameInputSchema.parse("   ")).toBeNull();
    expect(OptionalParentNameInputSchema.parse(null)).toBeNull();
    expect(OptionalParentNameInputSchema.parse("  Bapak   Hendra   Wijaya ")).toBe(
      "Bapak Hendra Wijaya",
    );
    expect(OptionalParentNameInputSchema.safeParse("A").success).toBe(false);
    expect(OptionalParentNameInputSchema.safeParse("A".repeat(101)).success).toBe(false);
    expect(OptionalParentNameInputSchema.safeParse("A".repeat(100)).success).toBe(true);

    expect(OptionalStudentAddressInputSchema.parse("")).toBeNull();
    expect(OptionalStudentAddressInputSchema.parse(null)).toBeNull();
    expect(OptionalStudentAddressInputSchema.parse("  Jl.  Muria   No. 14, Kudus ")).toBe(
      "Jl. Muria No. 14, Kudus",
    );
    expect(OptionalStudentAddressInputSchema.safeParse("J".repeat(255)).success).toBe(true);
    expect(OptionalStudentAddressInputSchema.safeParse("J".repeat(256)).success).toBe(false);
  });

  it("menurunkan activePeriods untuk dokumen siswa lama dengan fallback aman", () => {
    // Dokumen lama aktif tanpa activePeriods
    expect(
      resolveStudentActivePeriods({
        active: true,
        createdAt: "2026-07-15T01:00:00.000Z",
        updatedAt: "2026-07-15T01:00:00.000Z",
      }),
    ).toEqual([{ startDate: "2026-07-15", endDate: null }]);

    // Dokumen lama nonaktif tanpa activePeriods
    expect(
      resolveStudentActivePeriods({
        active: false,
        createdAt: "2026-07-15T01:00:00.000Z",
        updatedAt: "2026-09-20T04:00:00.000Z",
      }),
    ).toEqual([{ startDate: "2026-07-15", endDate: "2026-09-20" }]);

    // Jika updatedAt lebih awal dari createdAt, endDate dijepit minimal sama dengan startDate
    expect(
      resolveStudentActivePeriods({
        active: false,
        createdAt: "2026-09-20T04:00:00.000Z",
        updatedAt: "2026-07-15T01:00:00.000Z",
      }),
    ).toEqual([{ startDate: "2026-09-20", endDate: "2026-09-20" }]);

    // Jika createdAt kosong/tidak valid, memakai fallbackDate
    expect(
      resolveStudentActivePeriods({
        active: true,
        createdAt: "",
        fallbackDate: "2025-07-14",
      }),
    ).toEqual([{ startDate: "2025-07-14", endDate: null }]);

    // Jika activePeriods sudah ada, dipertahankan utuh (salinan baru)
    const existing = [
      { startDate: "2026-07-15", endDate: "2026-08-31", reason: "Pindah sementara" },
      { startDate: "2026-10-01", endDate: null },
    ];
    const resolved = resolveStudentActivePeriods({
      active: true,
      createdAt: "2026-07-15T01:00:00.000Z",
      activePeriods: existing,
    });
    expect(resolved).toEqual(existing);
    expect(resolved).not.toBe(existing);
  });
});
