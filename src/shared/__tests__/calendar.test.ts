import { describe, expect, it } from "vitest";
import {
  hydrateSchoolDayEntry,
  KALENDER_DATA,
  KalenderBundleSchema,
  listDateKeysInclusive,
  resolveSchoolDayState,
  resolveStudentHolidayForDate,
  type SchoolDayEntry,
} from "../calendar.ts";
import { inferGradeFromClassName, normalizeClassGrade } from "../domain.ts";

describe("shared calendar rules and bundled arumiworks/kalender data (ABS-23)", () => {
  it("validates bundled kalender.json schema, pinned commit, and 2026/2027 data", () => {
    const parsed = KalenderBundleSchema.safeParse(KALENDER_DATA);
    expect(parsed.success).toBe(true);
    expect(KALENDER_DATA.sourceRepo).toBe("arumiworks/kalender");
    expect(KALENDER_DATA.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(KALENDER_DATA.national.length).toBeGreaterThanOrEqual(40);
    expect(KALENDER_DATA.schoolCalendars.some((c) => c.schoolYear === "2026/2027")).toBe(true);
    expect(KALENDER_DATA.national.some((e) => e.date === "2026-12-25")).toBe(true);
    expect(KALENDER_DATA.national.some((e) => e.date === "2027-01-01")).toBe(true);
  });

  it("normalizes legacy schoolDays documents omitting kind, source, groupId, or type", () => {
    const legacy = hydrateSchoolDayEntry("2026-08-17", {
      name: "Hari Kemerdekaan",
      updatedAt: "2026-07-01T00:00:00.000Z",
      updatedBy: "admin-1",
    });
    expect(legacy).toEqual({
      date: "2026-08-17",
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: null,
      updatedAt: "2026-07-01T00:00:00.000Z",
      updatedBy: "admin-1",
    });
    expect(legacy).not.toHaveProperty("scope");
    expect(legacy).not.toHaveProperty("grades");
    expect(legacy).not.toHaveProperty("classIds");
    expect(legacy).not.toHaveProperty("classNames");
    expect(legacy).not.toHaveProperty("scopedHolidays");
  });

  it("applies precedence: explicit open > explicit holiday > effective weekdays", () => {
    const effectiveDays = ["mon", "tue", "wed", "thu", "fri", "sat"] as const;

    // Regular Sunday closed
    const sundayClosed = resolveSchoolDayState({
      dateKey: "2026-08-16",
      effectiveDays,
      schoolDay: null,
    });
    expect(sundayClosed.isSchoolDay).toBe(false);
    expect(sundayClosed.closedReasonType).toBe("non_effective_day");

    // Sunday marked open wins
    const sundayOpen = resolveSchoolDayState({
      dateKey: "2026-08-16",
      effectiveDays,
      schoolDay: { type: "open", name: "Upacara HUT RI", kind: "school" },
    });
    expect(sundayOpen.isSchoolDay).toBe(true);
    expect(sundayOpen.isForcedOpen).toBe(true);

    // Joint-leave weekday closed
    const holidayClosed = resolveSchoolDayState({
      dateKey: "2026-12-24",
      effectiveDays,
      schoolDay: { type: "holiday", name: "Cuti bersama Natal", kind: "joint_leave" },
    });
    expect(holidayClosed.isSchoolDay).toBe(false);
    expect(holidayClosed.closedReasonType).toBe("holiday");
    expect(holidayClosed.holidayKind).toBe("joint_leave");

    // Joint-leave weekday marked open wins
    const holidayOpen = resolveSchoolDayState({
      dateKey: "2026-12-24",
      effectiveDays,
      schoolDay: { type: "open", name: "Ujian susulan", kind: "joint_leave" },
    });
    expect(holidayOpen.isSchoolDay).toBe(true);
    expect(holidayOpen.isForcedOpen).toBe(true);
  });

  it("lists date ranges inclusively across year boundaries", () => {
    expect(listDateKeysInclusive("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("infers and normalizes grades accurately across Arabic and Roman class names (ADP-P2)", () => {
    expect(inferGradeFromClassName("7A")).toBe(7);
    expect(inferGradeFromClassName("Kelas 8 B")).toBe(8);
    expect(inferGradeFromClassName("IX-C")).toBe(9);
    expect(inferGradeFromClassName("VIIA")).toBe(7);
    expect(inferGradeFromClassName("VIII-A")).toBe(8);
    expect(inferGradeFromClassName("70A")).toBeNull();
    expect(inferGradeFromClassName("Kelas Khusus")).toBeNull();

    expect(normalizeClassGrade(9, "7A")).toBe(9);
    expect(normalizeClassGrade("8", "Kelas A")).toBe(8);
    expect(normalizeClassGrade(null, "IX-B")).toBe(9);
    expect(normalizeClassGrade(undefined, "70A")).toBeNull();
  });

  it("resolves school, grade, and class scoped holidays including multiple items on one date", () => {
    const schoolWide: SchoolDayEntry = {
      date: "2026-08-17",
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "national",
      source: "kalender",
      groupId: null,
      scope: "school",
      updatedAt: "2026-08-01T00:00:00.000Z",
      updatedBy: "admin-1",
    };
    expect(
      resolveStudentHolidayForDate(schoolWide, {
        classId: "2026-2027_7a",
        className: "7A",
      }),
    ).toEqual({
      name: "Hari Kemerdekaan",
      scope: "school",
      scopeLabel: "seluruh sekolah",
      kind: "national",
    });

    const multiScoped: SchoolDayEntry = {
      date: "2026-08-18",
      name: "Libur Sebagian",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: null,
      scope: "grade",
      scopedHolidays: [
        {
          id: "h-grade-9",
          name: "Persiapan Ujian Kelas 9",
          kind: "school",
          scope: "grade",
          grades: [9],
        },
        {
          id: "h-class-8b",
          name: "Kunjungan Studi 8B",
          kind: "school",
          scope: "class",
          classIds: ["2026-2027_8b"],
          classNames: ["8B"],
        },
      ],
      updatedAt: "2026-08-10T00:00:00.000Z",
      updatedBy: "admin-1",
    };

    // School day remains open for unaffected classes
    expect(
      resolveSchoolDayState({
        dateKey: "2026-08-18",
        effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
        schoolDay: multiScoped,
      }).isSchoolDay,
    ).toBe(true);

    // Grade 9 matches grade holiday
    expect(
      resolveStudentHolidayForDate(multiScoped, {
        classId: "2026-2027_9a",
        className: "9A",
        grade: 9,
      }),
    ).toEqual({
      name: "Persiapan Ujian Kelas 9",
      scope: "grade",
      scopeLabel: "kelas 9",
      kind: "school",
    });

    // Class 8B matches class holiday
    expect(
      resolveStudentHolidayForDate(multiScoped, {
        classId: "2026-2027_8b",
        className: "8B",
        grade: 8,
      }),
    ).toEqual({
      name: "Kunjungan Studi 8B",
      scope: "class",
      scopeLabel: "kelas 8B",
      kind: "school",
    });

    // Grade 7 is unaffected
    expect(
      resolveStudentHolidayForDate(multiScoped, {
        classId: "2026-2027_7a",
        className: "7A",
        grade: 7,
      }),
    ).toBeNull();
  });
});
