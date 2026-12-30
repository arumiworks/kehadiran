import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import type { AttendanceListRow } from "@shared/attendance";
import type { AttendanceReportRow, AttendanceReportTotals } from "@shared/reports";
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { archiveExportFile } from "@/lib/export-archive";
import { slugifyExportPart } from "@/lib/export-download";
import {
  buildFlyerCopy,
  computeFlyerLayout,
  FLYER_BASE_HEIGHT,
  FLYER_CONTENT_WIDTH,
  FLYER_WIDTH,
} from "@/lib/report-flyer";
import {
  buildClassesPdfBlob,
  buildClassReportPdfBlob,
  buildRecapPdfBlob,
  buildSemesterRecapPdfBlob,
  buildStudentHistoryPdfBlob,
  buildStudentsPdfBlob,
  resetPdfFontCacheForTest,
} from "@/lib/report-pdf";
import {
  buildClassReportXlsxBlob,
  buildRecapXlsxBlob,
  buildSemesterRecapXlsxBlob,
  buildStudentHistoryXlsxBlob,
} from "@/lib/report-xlsx";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const TOTALS: AttendanceReportTotals = {
  present: 3,
  late: 1,
  excused: 1,
  sick: 0,
  dispensasi: 1,
  absent: 1,
  unrecorded: 2,
  recordedCount: 7,
  totalArrivals: 4,
};

const RECAP_ROWS: AttendanceReportRow[] = [
  {
    dateKey: "2026-08-17",
    classId: "2026-2027_7a",
    className: "7A",
    present: 2,
    late: 1,
    excused: 0,
    sick: 0,
    dispensasi: 1,
    absent: 1,
    unrecorded: 1,
    recordedCount: 5,
    totalArrivals: 3,
  },
  {
    dateKey: "2026-08-17",
    classId: "2026-2027_7b",
    className: "7B",
    present: 1,
    late: 0,
    excused: 1,
    sick: 0,
    dispensasi: 0,
    absent: 0,
    unrecorded: 1,
    recordedCount: 2,
    totalArrivals: 1,
  },
];

function recordedRow(
  partial: Pick<AttendanceListRow, "id" | "nisn" | "studentName"> & {
    status: "present" | "late" | "excused" | "sick" | "dispensasi" | "absent";
    arrivalTime: string | null;
  },
): AttendanceListRow {
  return {
    kind: "recorded",
    id: partial.id,
    dateKey: "2026-08-17",
    studentId: partial.id,
    nisn: partial.nisn,
    studentName: partial.studentName,
    classId: "2026-2027_7a",
    className: "7A",
    academicYear: "2026/2027",
    status: partial.status,
    arrivalTime: partial.arrivalTime,
    lateThresholdTime: "07:00",
    source: "qr_scan",
    reason: null,
    recordedAt: "2026-08-17T00:10:00.000Z",
    recordedBy: "staff-1",
    recordedByName: "Petugas Contoh",
    updatedAt: "2026-08-17T00:10:00.000Z",
    updatedBy: "staff-1",
    canCorrect: false,
  };
}

describe("Generator ekspor ABS-09", () => {
  it("membuat slug nama berkas yang aman", () => {
    expect(slugifyExportPart("Kelas 7A")).toBe("kelas-7a");
    expect(slugifyExportPart("  SMP 1 Dawe  ")).toBe("smp-1-dawe");
    expect(slugifyExportPart("***")).toBe("ekspor");
    expect(slugifyExportPart("Rekap 17 Agustus 2026")).toBe("rekap-17-agustus-2026");
  });

  it("membuat XLSX rekap yang memuat kolom Hadir dan Terlambat tanpa NISN", async () => {
    const blob = await buildRecapXlsxBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      fromDate: "2026-08-17",
      toDate: "2026-08-17",
      classLabel: "Semua kelas",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      totals: TOTALS,
      rows: RECAP_ROWS,
    });

    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await blob.arrayBuffer());
    const sheet = workbook.getWorksheet("Rekap kehadiran");
    expect(sheet).toBeDefined();

    const headerValues = (sheet?.getRow(6).values as Array<string | undefined>) ?? [];
    expect(headerValues[1]).toBe("No.");
    expect(headerValues).toContain("Hadir");
    expect(headerValues).toContain("Terlambat");
    expect(headerValues).toContain("Dispensasi");
    expect(headerValues).toContain("Belum hadir");
    expect(headerValues).toContain("Ketidakhadiran");
    expect(headerValues).toContain("Kehadiran (%)");
    expect(headerValues).toContain("Total kedatangan");
    expect(headerValues.join(" ")).not.toMatch(/NISN/i);

    expect(sheet?.getRow(7).getCell(1).value).toMatchObject({ formula: "ROW()-6", result: 1 });
    expect(sheet?.getRow(7).getCell(1).numFmt).toBe("0");
    expect(sheet?.getRow(8).getCell(1).value).toMatchObject({ formula: "ROW()-6", result: 2 });
    expect(sheet?.getRow(9).getCell(1).value).toBe("");
    expect(sheet?.getRow(9).getCell(2).value).toBe("Jumlah");

    const allText: string[] = [];
    sheet?.eachRow((row) => {
      row.eachCell((cell) => {
        allText.push(String(cell.value ?? ""));
      });
    });
    const joined = allText.join(" | ");
    expect(joined).toContain("17 Agustus 2026");
    expect(joined).toContain("Jumlah");
    expect(joined).not.toMatch(/NISN/i);
    expect(joined).not.toContain("Aisyah Putri Ramadhani");
    expect(joined.toLowerCase()).not.toContain("firestore");
    expect(joined.toLowerCase()).not.toContain("r2");
    expect(joined.toLowerCase()).not.toContain("hono");

    const withClosedBlob = await buildRecapXlsxBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      fromDate: "2026-08-16",
      toDate: "2026-08-17",
      classLabel: "Semua kelas",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      totals: TOTALS,
      rows: RECAP_ROWS,
      isFinal: false,
      todayNotFinalNotice: "Data hari ini belum final (pukul 07.30 WIB)",
      closedDays: [
        {
          dateKey: "2026-08-16",
          reasonType: "non_effective_day",
          name: "Hari Minggu bukan hari sekolah",
          kind: null,
        },
      ],
    });
    const closedWb = new ExcelJS.Workbook();
    await closedWb.xlsx.load(await withClosedBlob.arrayBuffer());
    const closedSheet = closedWb.getWorksheet("Rekap kehadiran");
    expect(String(closedSheet?.getCell("A4").value ?? "")).toContain("Data hari ini belum final");
    expect(String(closedSheet?.getCell("A5").value ?? "")).toContain("Hari libur tidak dihitung");
  });

  it("menyusun teks flyer tanpa nama dan nomor induk siswa", () => {
    const copy = buildFlyerCopy({
      schoolName: "SMP Negeri 1 Dawe",
      dateKey: "2026-08-17",
      dateLabel: "17 Agustus 2026",
      scopeLabel: "Semua kelas",
      logoDataUrl: TINY_PNG,
      totals: TOTALS,
      classRows: RECAP_ROWS,
      isFinal: false,
      todayNotFinalNotice: "Data hari ini belum final (pukul 07.30 WIB)",
    });

    const joined = copy.allText.join("\n");
    expect(joined).toContain("17 Agustus 2026");
    expect(joined).toContain("Data hari ini belum final (pukul 07.30 WIB)");
    expect(joined).toContain("Hadir 3");
    expect(joined).toContain("Terlambat 1");
    expect(joined).toContain("Dispensasi 1");
    expect(joined).toContain("Total kedatangan 4");
    expect(joined).toContain("Belum hadir 2");
    expect(joined).toContain("Alfa 1");
    expect(joined).toContain("7A:");
    expect(joined).toContain("7B:");
    expect(joined).not.toContain("Aisyah Putri Ramadhani");
    expect(joined).not.toContain("Bima Prasetyo");
    expect(joined).not.toContain("Citra Lestari");
    expect(joined).not.toContain("Dimas Saputra");
    expect(joined).not.toMatch(/NISN/i);
    expect(joined).not.toMatch(/\b009123456/);

    const flyerSource = readFileSync(
      fileURLToPath(new URL("../../web/lib/report-flyer.ts", import.meta.url)),
      "utf8",
    );
    expect(flyerSource).not.toMatch(/\bnisn\b/i);
    expect(flyerSource).not.toMatch(/studentName/);
  });

  it("menyembunyikan ringkasan per kelas pada flyer satu kelas", () => {
    const copy = buildFlyerCopy({
      schoolName: "SMP Negeri 1 Dawe",
      dateKey: "2026-08-17",
      dateLabel: "17 Agustus 2026",
      scopeLabel: "Kelas 7A",
      logoDataUrl: TINY_PNG,
      totals: TOTALS,
      classRows: RECAP_ROWS.slice(0, 1),
    });
    expect(copy.classSummaryTitle).toBeNull();
    expect(copy.classSummaryLines).toEqual([]);
  });

  it("membuat PDF rekap, laporan kelas, daftar siswa, dan daftar kelas", async () => {
    const recap = await buildRecapPdfBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      fromDate: "2026-08-17",
      toDate: "2026-08-17",
      classLabel: "Semua kelas",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      logoDataUrl: TINY_PNG,
      totals: TOTALS,
      rows: RECAP_ROWS,
    });
    expect(recap.size).toBeGreaterThan(0);
    expect(recap.type).toBe("application/pdf");

    const classReport = await buildClassReportPdfBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      dateKey: "2026-08-17",
      classLabel: "Kelas 7A",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      logoDataUrl: TINY_PNG,
      rows: [
        recordedRow({
          id: "stu-1",
          nisn: "0091234561",
          studentName: "Aisyah Putri Ramadhani",
          status: "present",
          arrivalTime: "06:50",
        }),
        recordedRow({
          id: "stu-2",
          nisn: "0091234562",
          studentName: "Bima Prasetyo",
          status: "late",
          arrivalTime: "07:10",
        }),
        {
          kind: "unrecorded",
          id: "stu-3",
          dateKey: "2026-08-17",
          studentId: "stu-3",
          nisn: "0091234563",
          studentName: "Citra Lestari",
          classId: "2026-2027_7a",
          className: "7A",
          academicYear: "2026/2027",
          status: null,
          arrivalTime: null,
          canCorrect: false,
        },
        recordedRow({
          id: "stu-4",
          nisn: "0091234564",
          studentName: "Dimas Saputra",
          status: "excused",
          arrivalTime: null,
        }),
      ],
    });
    expect(classReport.size).toBeGreaterThan(0);
    expect(classReport.type).toBe("application/pdf");

    const students = await buildStudentsPdfBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      logoDataUrl: TINY_PNG,
      rows: [
        {
          nisn: "0091234561",
          nis: "2607001",
          name: "Aisyah Putri Ramadhani",
          className: "7A",
          gender: "P",
          birthDate: "2013-05-14",
          active: true,
        },
        {
          nisn: "0091234562",
          nis: "2607002",
          name: "Bima Prasetyo",
          className: "7A",
          gender: "L",
          birthDate: "2013-08-21",
          active: true,
        },
      ],
    });
    expect(students.size).toBeGreaterThan(0);
    expect(students.type).toBe("application/pdf");

    const classes = await buildClassesPdfBlob({
      schoolName: "SMP Negeri 1 Dawe",
      academicYear: "2026/2027",
      generatedAtLabel: "17 Agustus 2026, 10.00",
      logoDataUrl: TINY_PNG,
      rows: [
        { name: "7A", studentCount: 32, activeStudentCount: 31 },
        { name: "7B", studentCount: 30, activeStudentCount: 30 },
      ],
    });
    expect(classes.size).toBeGreaterThan(0);
    expect(classes.type).toBe("application/pdf");
  });

  it("mengarsipkan berkas lewat POST dan melempar pesan aman jika gagal", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          key: "exports/2026-08-17/rekap-2026-08-17.xlsx",
          kind: "recap_xlsx",
          filename: "rekap-2026-08-17.xlsx",
          contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          size: 12,
          archivedAt: "2026-08-17T03:00:00.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const blob = new Blob(["contoh-xlsx"], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const result = await archiveExportFile({
      kind: "recap_xlsx",
      blob,
      filename: "rekap-2026-08-17.xlsx",
      fromDate: "2026-08-17",
      toDate: "2026-08-17",
    });
    expect(result.filename).toBe("rekap-2026-08-17.xlsx");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const calledUrl = String(firstCall?.[0] ?? "");
    expect(calledUrl).toContain("/api/exports?");
    expect(calledUrl).toContain("kind=recap_xlsx");
    const init = firstCall?.[1];
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");

    fetchMock.mockImplementationOnce(async () => {
      return new Response(JSON.stringify({ message: "Gagal menulis ke R2 bucket." }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    });
    await expect(
      archiveExportFile({
        kind: "flyer_jpg",
        blob: new Blob(["jpg"], { type: "image/jpeg" }),
        filename: "flyer-2026-08-17.jpg",
        dateKey: "2026-08-17",
      }),
    ).rejects.toThrow(/Layanan sekolah sedang tidak bisa dihubungi|Arsip laporan gagal disimpan/);

    vi.unstubAllGlobals();
  });
});

function makeClassRows(count: number): {
  rows: AttendanceReportRow[];
  totals: AttendanceReportTotals;
} {
  const rows: AttendanceReportRow[] = [];
  const totals: AttendanceReportTotals = {
    present: 0,
    late: 0,
    excused: 0,
    sick: 0,
    dispensasi: 0,
    absent: 0,
    unrecorded: 0,
    recordedCount: 0,
    totalArrivals: 0,
  };
  const sections = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"];
  for (let index = 0; index < count; index += 1) {
    const grade = 7 + Math.floor(index / sections.length);
    const section = sections[index % sections.length] ?? "A";
    const className = `${grade}${section}`;
    const present = 25 + (index % 4);
    const late = 1 + (index % 3);
    const dispensasi = index % 4 === 0 ? 1 : 0;
    const excused = index % 2 === 0 ? 1 : 0;
    const sick = index % 3 === 0 ? 1 : 0;
    const absent = index % 7 === 0 ? 1 : 0;
    const unrecorded = index % 5 === 0 ? 1 : 0;
    const recordedCount = present + late + dispensasi + excused + sick + absent;
    const totalArrivals = present + late;
    rows.push({
      dateKey: "2026-06-04",
      classId: `2025-2026_${className.toLowerCase()}`,
      className,
      present,
      late,
      excused,
      sick,
      dispensasi,
      absent,
      unrecorded,
      recordedCount,
      totalArrivals,
    });
    totals.present += present;
    totals.late += late;
    totals.excused += excused;
    totals.sick += sick;
    totals.dispensasi += dispensasi;
    totals.absent += absent;
    totals.unrecorded += unrecorded;
    totals.recordedCount += recordedCount;
    totals.totalArrivals += totalArrivals;
  }
  return { rows, totals };
}

function assertCleanLayout(layout: ReturnType<typeof computeFlyerLayout>): void {
  expect(layout.width).toBe(FLYER_WIDTH);
  expect(layout.height).toBeGreaterThanOrEqual(FLYER_BASE_HEIGHT);

  let prevSegEnd = layout.contentX - 1;
  for (const seg of layout.bar.segments) {
    expect(seg.width).toBeGreaterThanOrEqual(4);
    expect(seg.x).toBeGreaterThanOrEqual(prevSegEnd);
    expect(seg.x + seg.width).toBeLessThanOrEqual(layout.contentX + FLYER_CONTENT_WIDTH + 0.01);
    prevSegEnd = seg.x + seg.width;
  }

  for (const block of layout.tableBlocks) {
    let prevColEnd = block.x;
    for (const col of block.columns) {
      expect(col.x).toBeGreaterThanOrEqual(prevColEnd - 0.01);
      prevColEnd = col.x + col.width;
    }
    expect(prevColEnd).toBeCloseTo(block.x + block.width, 2);

    let prevRowBottom = layout.tableHeaderBottom;
    for (const row of block.rows) {
      expect(row.y).toBeGreaterThanOrEqual(prevRowBottom - 0.01);
      expect(row.y + row.height).toBeLessThanOrEqual(layout.footer.ruleY);
      prevRowBottom = row.y + row.height;
    }
  }

  let prevSingleBottom = layout.bar.bottomRuleY;
  for (const item of layout.singleStatusRows) {
    expect(item.y).toBeGreaterThanOrEqual(prevSingleBottom);
    expect(item.y + item.height).toBeLessThanOrEqual(layout.footer.ruleY);
    prevSingleBottom = item.y + item.height;
  }
}

describe("Flyer Opsi C dan PDF IBM Plex Sans (ABS-31 / ADP-P5)", () => {
  it("menyamakan total flyer dengan rekap dan memuat metadata Opsi C tanpa nama atau NISN", () => {
    const { rows, totals } = makeClassRows(24);
    const effectiveStudents =
      totals.present +
      totals.late +
      totals.dispensasi +
      totals.excused +
      totals.sick +
      totals.absent;
    const totalStudents = effectiveStudents + totals.unrecorded;
    const attendedCount = totals.present + totals.late + totals.dispensasi;
    const copy = buildFlyerCopy({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      dateKey: "2026-06-04",
      dateLabel: "Kamis, 4 Juni 2026",
      scopeLabel: "Semua kelas",
      generatedAtLabel: "4 Juni 2026, 08.15 WIB",
      logoDataUrl: TINY_PNG,
      totals,
      classRows: rows,
    });

    expect(copy.statusLines).toEqual([
      { label: "Hadir", value: String(totals.present) },
      { label: "Terlambat", value: String(totals.late) },
      { label: "Dispensasi", value: String(totals.dispensasi) },
      { label: "Izin", value: String(totals.excused) },
      { label: "Sakit", value: String(totals.sick) },
      { label: "Alfa", value: String(totals.absent) },
      { label: "Belum hadir", value: String(totals.unrecorded) },
    ]);
    expect(copy.totalArrivalsLine).toBe(`Total kedatangan ${totals.totalArrivals}`);
    expect(copy.arrivalSummaryLine).toBe(`${attendedCount} dari ${effectiveStudents} siswa hadir`);
    expect(copy.proportionCaption).toBe(
      `Proporsi dari ${totalStudents} siswa aktif (Belum hadir ${totals.unrecorded})`,
    );
    expect(copy.classCountLabel).toBe("24 kelas");
    expect(copy.generatedAtLine).toBe("Dibuat 4 Juni 2026, 08.15 WIB");
    expect(copy.allText.join("\n")).not.toMatch(/NISN/i);
    expect(copy.allText.join("\n")).not.toContain("Aisyah Putri Ramadhani");
  });

  it("menghitung tata letak bebas tumpang tindih untuk 1, 12, 16, 17, 24, dan 33 kelas", () => {
    const single = makeClassRows(1);
    const singleLayout = computeFlyerLayout({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      dateKey: "2026-06-04",
      dateLabel: "Kamis, 4 Juni 2026",
      scopeLabel: "Kelas 7A",
      logoDataUrl: TINY_PNG,
      totals: single.totals,
      classRows: single.rows,
    });
    expect(singleLayout.tableColumns).toBe(0);
    expect(singleLayout.height).toBe(FLYER_BASE_HEIGHT);
    expect(singleLayout.singleStatusRows).toHaveLength(7);
    assertCleanLayout(singleLayout);

    for (const [count, expectedCols, expectExpanded] of [
      [1, 1, false],
      [12, 1, false],
      [16, 1, false],
      [17, 2, false],
      [24, 2, false],
      [33, 2, true],
    ] as const) {
      const sample = makeClassRows(count);
      const layout = computeFlyerLayout({
        schoolName: "SMP Negeri 1 Dawe Kudus",
        dateKey: "2026-06-04",
        dateLabel: "Kamis, 4 Juni 2026",
        scopeLabel: "Semua kelas",
        logoDataUrl: TINY_PNG,
        totals: sample.totals,
        classRows: sample.rows,
      });
      expect(layout.tableColumns).toBe(expectedCols);
      if (expectExpanded) {
        expect(layout.height).toBeGreaterThan(FLYER_BASE_HEIGHT);
      } else {
        expect(layout.height).toBe(FLYER_BASE_HEIGHT);
      }
      assertCleanLayout(layout);

      // Finalized layout (no Belum hadir) also sums cleanly
      const finalLayout = computeFlyerLayout({
        schoolName: "SMP Negeri 1 Dawe Kudus",
        dateKey: "2026-06-04",
        dateLabel: "Kamis, 4 Juni 2026",
        scopeLabel: "Semua kelas",
        logoDataUrl: TINY_PNG,
        totals: { ...sample.totals, unrecorded: 0 },
        classRows: sample.rows.map((r) => ({ ...r, unrecorded: 0 })),
        isFinal: true,
      });
      assertCleanLayout(finalLayout);
    }

    const withBreaks = makeClassRows(24);
    const breakLayout = computeFlyerLayout({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      dateKey: "2026-06-04",
      dateLabel: "Kamis, 4 Juni 2026",
      scopeLabel: "Semua kelas",
      logoDataUrl: TINY_PNG,
      totals: withBreaks.totals,
      classRows: withBreaks.rows,
    });
    const allBlockRows = breakLayout.tableBlocks.flatMap((block) => block.rows);
    expect(allBlockRows.some((item) => item.gradeBreak)).toBe(true);
    const row8a = allBlockRows.find((item) => item.row.className === "8A");
    const row9a = allBlockRows.find((item) => item.row.className === "9A");
    expect(row8a?.gradeBreak).toBe(true);
    expect(row9a?.gradeBreak).toBe(true);
  });

  it("menangani batas persentase D-109 (87.5% -> 88%, 87.4% -> 87%, nol hari -> —)", () => {
    const baseInput = {
      schoolName: "SMP Negeri 1 Dawe Kudus",
      dateKey: "2026-06-04",
      dateLabel: "Kamis, 4 Juni 2026",
      scopeLabel: "Semua kelas",
      logoDataUrl: TINY_PNG,
      classRows: RECAP_ROWS,
    };

    const zeroArrivals = buildFlyerCopy({
      ...baseInput,
      totals: {
        present: 0,
        late: 0,
        excused: 1,
        sick: 1,
        dispensasi: 0,
        absent: 0,
        unrecorded: 8,
        recordedCount: 2,
        totalArrivals: 0,
      },
    });
    expect(zeroArrivals.arrivalPercentLabel).toBe("0%");

    const allArrived = buildFlyerCopy({
      ...baseInput,
      totals: {
        present: 27,
        late: 2,
        excused: 0,
        sick: 0,
        dispensasi: 1,
        absent: 0,
        unrecorded: 0,
        recordedCount: 30,
        totalArrivals: 29,
      },
    });
    expect(allArrived.arrivalPercentLabel).toBe("100%");

    const roundUp = buildFlyerCopy({
      ...baseInput,
      totals: {
        present: 800,
        late: 70,
        excused: 125,
        sick: 0,
        dispensasi: 5,
        absent: 0,
        unrecorded: 0,
        recordedCount: 1000,
        totalArrivals: 870,
      },
    });
    expect(roundUp.arrivalPercentLabel).toBe("88%");

    const roundDown = buildFlyerCopy({
      ...baseInput,
      totals: {
        present: 800,
        late: 70,
        excused: 126,
        sick: 0,
        dispensasi: 4,
        absent: 0,
        unrecorded: 0,
        recordedCount: 1000,
        totalArrivals: 870,
      },
    });
    expect(roundDown.arrivalPercentLabel).toBe("87%");

    const emptyTotals: AttendanceReportTotals = {
      present: 0,
      late: 0,
      excused: 0,
      sick: 0,
      dispensasi: 0,
      absent: 0,
      unrecorded: 0,
      recordedCount: 0,
      totalArrivals: 0,
    };
    const emptyCopy = buildFlyerCopy({ ...baseInput, totals: emptyTotals, classRows: [] });
    const emptyLayout = computeFlyerLayout({ ...baseInput, totals: emptyTotals, classRows: [] });
    expect(emptyCopy.arrivalPercentLabel).toBe("—");
    expect(emptyLayout.bar.segments).toEqual([]);
  });

  it("membuat XLSX/PDF LP-03, LP-04, dan LP-05 dengan perlindungan quotePrefix dan tanda tangan NIP", async () => {
    const classXlsx = await buildClassReportXlsxBlob({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      dateKey: "2026-08-18",
      classLabel: "Kelas 7A",
      generatedAtLabel: "18 Agustus 2026, 08.15",
      rows: [
        {
          ...recordedRow({
            id: "stu-1",
            nisn: "0091234561",
            studentName: '=HYPERLINK("https://example.invalid")',
            status: "dispensasi",
            arrivalTime: null,
          }),
          hasLeaveScanConflict: true,
          reason: "Lomba OSN",
        } as AttendanceListRow,
      ],
    });
    const classWb = new ExcelJS.Workbook();
    await classWb.xlsx.load(await classXlsx.arrayBuffer());
    const classSheet = classWb.getWorksheet("Laporan kelas");
    expect(classSheet?.getRow(7).getCell(3).value).toBe('\'=HYPERLINK("https://example.invalid")');
    expect(classSheet?.getRow(7).getCell(2).numFmt).toBe("@");
    expect(classSheet?.getRow(7).getCell(8).value).toBe("Ada izin dan scan masuk");

    const semesterRows = [
      {
        studentId: "stu-bima",
        nisn: "0091234562",
        nis: "2607002",
        studentName: "Bima Prasetyo",
        sick: 1,
        excused: 0,
        absent: 0,
        dispensasi: 1,
        present: 5,
        late: 1,
        belumHadir: 0,
        effectiveSchoolDays: 8,
        absences: 1,
        attendancePercent: 88,
        previousClassNames: ["7A"],
        note: "Pindah dari 7A",
      },
    ];
    const semesterTotals = {
      sick: 1,
      excused: 0,
      absent: 0,
      dispensasi: 1,
      present: 5,
      late: 1,
      belumHadir: 0,
      effectiveSchoolDays: 8,
      absences: 1,
      attendancePercent: 88,
    };
    const semesterXlsx = await buildSemesterRecapXlsxBlob({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      semesterLabel: "Ganjil",
      className: "7B",
      fromDate: "2026-07-15",
      toDate: "2026-08-18",
      generatedAtLabel: "18 Agustus 2026, 09.00",
      ongoingNotice: "Semester belum selesai (s.d. 18 Agustus 2026)",
      rows: semesterRows,
      totals: semesterTotals,
    });
    const semWb = new ExcelJS.Workbook();
    await semWb.xlsx.load(await semesterXlsx.arrayBuffer());
    const semSheet = semWb.getWorksheet("Rekap rapor semester");
    expect(semSheet?.getRow(6).getCell(1).value).toBe("No.");
    expect(semSheet?.getRow(7).getCell(10).value).toBe("88%");
    expect(semSheet?.getRow(7).getCell(11).value).toBe("Pindah dari 7A");

    const semesterPdf = await buildSemesterRecapPdfBlob({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      semesterLabel: "Ganjil",
      className: "7B",
      fromDate: "2026-07-15",
      toDate: "2026-08-18",
      generatedAtLabel: "18 Agustus 2026, 09.00",
      logoDataUrl: TINY_PNG,
      schoolCity: "Kudus",
      homeroomSigner: { name: "Hendro Wijaya, S.Pd.", nip: "19850101 201001 1 001" },
      rows: semesterRows,
      totals: semesterTotals,
    });
    expect(semesterPdf.type).toBe("application/pdf");
    const semPdfBuf = Buffer.from(await semesterPdf.arrayBuffer());
    const semPdfLatin1 = semPdfBuf.toString("latin1");
    expect(semPdfLatin1.startsWith("%PDF-")).toBe(true);
    const streamMatch = /stream\r?\n([\s\S]*?)\r?\nendstream/.exec(semPdfLatin1);
    const decompressed = streamMatch?.[1]
      ? inflateSync(Buffer.from(streamMatch[1], "latin1")).toString("latin1")
      : semPdfLatin1;
    expect(decompressed).toContain("19850101 201001 1 001");
    expect(decompressed).toContain("Hendro Wijaya, S.Pd.");
    expect(decompressed).toContain("Kudus,");

    const historyRows = [
      {
        dateKey: "2026-08-18",
        weekday: "tue" as const,
        classId: "2026-2027_7b",
        className: "7B",
        status: "sick" as const,
        arrivalTime: "06:50",
        source: "leave" as const,
        leaveSummary: "Sakit (Disetujui): Surat dokter",
        correctionSummary: null,
        reason: "Surat dokter",
        hasLeaveScanConflict: true,
      },
    ];
    const historyTotals = {
      effectiveSchoolDays: 1,
      present: 0,
      late: 0,
      excused: 0,
      sick: 1,
      dispensasi: 0,
      absent: 0,
      belumHadir: 0,
      absences: 1,
      attendancePercent: 0,
    };
    const historyXlsx = await buildStudentHistoryXlsxBlob({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      studentName: "Bima Prasetyo",
      nisn: "0091234562",
      className: "7B",
      fromDate: "2026-08-18",
      toDate: "2026-08-18",
      generatedAtLabel: "18 Agustus 2026, 09.00",
      totals: historyTotals,
      rows: historyRows,
    });
    expect(historyXlsx.size).toBeGreaterThan(0);

    const historyPdf = await buildStudentHistoryPdfBlob({
      schoolName: "SMP Negeri 1 Dawe Kudus",
      studentName: "Bima Prasetyo",
      nisn: "0091234562",
      className: "7B",
      fromDate: "2026-08-18",
      toDate: "2026-08-18",
      generatedAtLabel: "18 Agustus 2026, 09.00",
      logoDataUrl: TINY_PNG,
      schoolCity: "Kudus",
      homeroomSigner: { name: "Hendro Wijaya, S.Pd.", nip: "19850101 201001 1 001" },
      totals: historyTotals,
      rows: historyRows,
    });
    expect(historyPdf.type).toBe("application/pdf");
    expect(historyPdf.size).toBeGreaterThan(0);
  });

  it("menyematkan font IBM Plex Sans TTF asli ke dalam PDF rekap", async () => {
    const regularBytes = readFileSync(
      fileURLToPath(new URL("../../../public/fonts/ibm-plex-sans-regular.ttf", import.meta.url)),
    );
    const semiboldBytes = readFileSync(
      fileURLToPath(new URL("../../../public/fonts/ibm-plex-sans-semibold.ttf", import.meta.url)),
    );

    resetPdfFontCacheForTest();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("ibm-plex-sans-regular.ttf")) {
          return new Response(regularBytes, {
            status: 200,
            headers: { "Content-Type": "font/ttf" },
          });
        }
        if (url.endsWith("ibm-plex-sans-semibold.ttf")) {
          return new Response(semiboldBytes, {
            status: 200,
            headers: { "Content-Type": "font/ttf" },
          });
        }
        return new Response("Not found", { status: 404 });
      }),
    );

    try {
      const blob = await buildRecapPdfBlob({
        schoolName: "SMP Negeri 1 Dawe Kudus",
        academicYear: "2025/2026",
        fromDate: "2026-06-04",
        toDate: "2026-06-04",
        classLabel: "Semua kelas",
        generatedAtLabel: "4 Juni 2026, 08.15",
        logoDataUrl: TINY_PNG,
        totals: TOTALS,
        rows: RECAP_ROWS,
        schoolCity: "Kudus",
        homeroomSigner: { name: "Rina Kusuma, S.Pd.", nip: "19820202 200901 2 002" },
      });
      expect(blob.type).toBe("application/pdf");
      const raw = Buffer.from(await blob.arrayBuffer()).toString("latin1");
      expect(raw.startsWith("%PDF-")).toBe(true);
      expect(raw).toContain("IBMPlexSans");
    } finally {
      vi.unstubAllGlobals();
      resetPdfFontCacheForTest();
    }
  });
});
