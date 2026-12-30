import { describe, expect, it } from "vitest";
import {
  ArchiveExportQuerySchema,
  applyQuotePrefixSafety,
  canExportKind,
  EXPORT_KINDS,
  isStudentNamedExportKind,
} from "../exports.ts";
import {
  ActivityLogQuerySchema,
  AttachmentAccessLogQuerySchema,
  getActivityActionLabel,
} from "../logs.ts";
import {
  AttendanceReportRowSchema,
  AttendanceReportTotalsSchema,
  computeAbsenceTotal,
  computeAttendancePercent,
  computeEffectiveAttendanceCount,
  formatTodayNotFinalNotice,
  roundHalfUp,
  SemesterRecapQuerySchema,
  StudentHistoryQuerySchema,
} from "../reports.ts";

describe("ADP-P5 shared report formulas and schemas", () => {
  it("rounds half up cleanly at .5 and .4 boundaries", () => {
    expect(roundHalfUp(87.5)).toBe(88);
    expect(roundHalfUp(87.4)).toBe(87);
    expect(roundHalfUp(0)).toBe(0);
    expect(roundHalfUp(99.5)).toBe(100);
    expect(roundHalfUp(Number.NaN)).toBe(0);
  });

  it("computes attendance percentage with Dispensasi included and exact integer half-up rounding", () => {
    // 7 / 8 = 87.5% -> 88%
    expect(computeAttendancePercent({ present: 5, late: 1, dispensasi: 1 }, 8)).toBe(88);
    // 874 / 1000 = 87.4% -> 87%
    expect(computeAttendancePercent({ present: 800, late: 70, dispensasi: 4 }, 1000)).toBe(87);
    // 875 / 1000 = 87.5% -> 88%
    expect(computeAttendancePercent({ present: 800, late: 70, dispensasi: 5 }, 1000)).toBe(88);
    // 0 school days -> null
    expect(computeAttendancePercent({ present: 0, late: 0, dispensasi: 0 }, 0)).toBeNull();
    // Dispensasi increases numerator and is excluded from absences
    expect(computeEffectiveAttendanceCount({ present: 3, late: 1, dispensasi: 2 })).toBe(6);
    expect(computeAbsenceTotal({ excused: 1, sick: 2, absent: 1 })).toBe(4);
  });

  it("formats today-not-final notice in plain Indonesian with timezone suffix", () => {
    expect(formatTodayNotFinalNotice("07:15", "Asia/Jakarta")).toBe(
      "Data hari ini belum final (pukul 07.15 WIB)",
    );
    expect(formatTodayNotFinalNotice("07:15", "Asia/Makassar")).toBe(
      "Data hari ini belum final (pukul 07.15 WITA)",
    );
    expect(formatTodayNotFinalNotice("07:15", "Asia/Jayapura")).toBe(
      "Data hari ini belum final (pukul 07.15 WIT)",
    );
    expect(formatTodayNotFinalNotice("07:15", "UTC")).toBe(
      "Data hari ini belum final (pukul 07.15)",
    );
  });

  it("defaults dispensasi to 0 on legacy report rows and totals", () => {
    const legacyRow = AttendanceReportRowSchema.parse({
      dateKey: "2026-08-17",
      classId: "2026-2027_7a",
      className: "7A",
      present: 10,
      late: 1,
      excused: 1,
      sick: 0,
      absent: 0,
      unrecorded: 0,
      recordedCount: 12,
      totalArrivals: 11,
    });
    expect(legacyRow.dispensasi).toBe(0);

    const legacyTotals = AttendanceReportTotalsSchema.parse({
      present: 10,
      late: 1,
      excused: 1,
      sick: 0,
      absent: 0,
      unrecorded: 0,
      recordedCount: 12,
      totalArrivals: 11,
    });
    expect(legacyTotals.dispensasi).toBe(0);
  });

  it("defines no CSV export kinds (D-121) and classifies student-named exports", () => {
    expect(EXPORT_KINDS.some((kind) => kind.includes("csv"))).toBe(false);
    expect(isStudentNamedExportKind("semester_recap_xlsx")).toBe(true);
    expect(isStudentNamedExportKind("student_history_pdf")).toBe(true);
    expect(isStudentNamedExportKind("class_report_xlsx")).toBe(true);
    expect(isStudentNamedExportKind("flyer_jpg")).toBe(false);
    expect(isStudentNamedExportKind("recap_xlsx")).toBe(false);

    expect(canExportKind(["counselor"], "semester_recap_pdf")).toBe(true);
    expect(canExportKind(["vice_headmaster"], "student_history_xlsx")).toBe(true);
    expect(canExportKind(["duty_teacher"], "class_report_xlsx")).toBe(false);

    expect(applyQuotePrefixSafety("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(applyQuotePrefixSafety("Bima Prasetyo")).toBe("Bima Prasetyo");

    const parsedArchive = ArchiveExportQuerySchema.parse({
      kind: "student_history_pdf",
      filename: "riwayat-siswa.pdf",
      studentId: "stu-1",
      rowCount: "12",
    });
    expect(parsedArchive.studentId).toBe("stu-1");
    expect(parsedArchive.rowCount).toBe(12);
  });

  it("validates semester recap, student history, and admin log query schemas", () => {
    expect(SemesterRecapQuerySchema.parse({ semester: "odd", classId: "7a" }).semester).toBe("odd");
    expect(
      StudentHistoryQuerySchema.parse({ fromDate: "2026-08-01", toDate: "2026-08-31" }),
    ).toEqual({ fromDate: "2026-08-01", toDate: "2026-08-31" });
    expect(ActivityLogQuerySchema.parse({ action: "export_report", limit: "25" }).limit).toBe("25");
    expect(AttachmentAccessLogQuerySchema.parse({ isDownload: "true" }).isDownload).toBe("true");
    expect(getActivityActionLabel("export_report")).toBe("Ekspor laporan");
    expect(getActivityActionLabel("custom_event")).toBe("custom event");
  });
});
