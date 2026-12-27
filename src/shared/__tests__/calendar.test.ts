import { describe, expect, it } from "vitest";
import {
  hydrateSchoolDayEntry,
  KALENDER_DATA,
  KalenderBundleSchema,
  listDateKeysInclusive,
  resolveSchoolDayState,
} from "../calendar.ts";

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
});
