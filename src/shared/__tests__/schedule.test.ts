import { describe, expect, it } from "vitest";
import {
  computeLateCutoff,
  DEFAULT_WEEKLY_SCHEDULE_DAYS,
  evaluateScanWindow,
  resolveEffectiveArrivalSchedule,
  type SpecialScheduleRecord,
  type TodayScheduleOverride,
  validateArrivalHoursOrder,
  type WeeklyScheduleVersion,
} from "../schedule.ts";

const EFFECTIVE_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat"] as const;

const BASE_WEEKLY: WeeklyScheduleVersion = {
  id: "weekly-2026-07",
  effectiveFrom: "2026-07-13",
  days: {
    ...DEFAULT_WEEKLY_SCHEDULE_DAYS,
    mon: {
      isSchoolDay: true,
      openScanTime: "06:00",
      arrivalStartTime: "06:45",
      lateToleranceMinutes: 15,
      closeScanTime: "08:00",
    },
    tue: {
      isSchoolDay: true,
      openScanTime: "06:00",
      arrivalStartTime: "07:00",
      lateToleranceMinutes: 10,
      closeScanTime: "08:00",
    },
    sat: {
      isSchoolDay: false,
    },
  },
  note: "Jadwal semester ganjil",
  createdBy: "admin-1",
  createdAt: "2026-07-01T00:00:00.000Z",
};

const BASE_SPECIAL: SpecialScheduleRecord = {
  id: "special-ramadan",
  name: "Jadwal Ramadan",
  startDate: "2026-08-17",
  endDate: "2026-08-22",
  openScanTime: "06:30",
  arrivalStartTime: "07:15",
  lateToleranceMinutes: 15,
  closeScanTime: "08:30",
  opensNonSchoolDays: false,
  createdBy: "admin-1",
  updatedAt: "2026-08-10T00:00:00.000Z",
};

const BASE_OVERRIDE: TodayScheduleOverride = {
  date: "2026-08-17",
  openScanTime: "06:15",
  arrivalStartTime: "07:30",
  lateToleranceMinutes: 20,
  closeScanTime: "09:00",
  reason: "Hujan deras sejak subuh di wilayah sekolah.",
  actorUid: "duty-1",
  actorName: "Budi Santoso",
  actorRole: "duty_teacher",
  updatedAt: "2026-08-16T23:30:00.000Z",
};

describe("shared schedule rules (ADP-P2)", () => {
  it("computes lateCutoff safely and rejects invalid or overflowing inputs", () => {
    expect(computeLateCutoff("06:45", 0)).toBe("06:45");
    expect(computeLateCutoff("06:45", 15)).toBe("07:00");
    expect(computeLateCutoff("20:00", 239)).toBe("23:59");
    expect(computeLateCutoff("20:00", 240)).toBeNull();
    expect(computeLateCutoff("07:00", -1)).toBeNull();
    expect(computeLateCutoff("07:00", 241)).toBeNull();
    expect(computeLateCutoff("07:00", 12.5)).toBeNull();
    expect(computeLateCutoff("25:00", 10)).toBeNull();
  });

  it("enforces BR-JAM-02 arrival window ordering boundaries", () => {
    expect(
      validateArrivalHoursOrder({
        openScanTime: "06:00",
        arrivalStartTime: "06:00",
        lateToleranceMinutes: 0,
        closeScanTime: "06:01",
      }),
    ).toEqual({ ok: true, lateCutoff: "06:00" });

    expect(
      validateArrivalHoursOrder({
        openScanTime: "07:01",
        arrivalStartTime: "07:00",
        lateToleranceMinutes: 0,
        closeScanTime: "08:00",
      }),
    ).toMatchObject({ ok: false, field: "openScanTime" });

    // Boundary: lateCutoff === closeScanTime must be rejected
    expect(
      validateArrivalHoursOrder({
        openScanTime: "06:00",
        arrivalStartTime: "07:00",
        lateToleranceMinutes: 60,
        closeScanTime: "08:00",
      }),
    ).toMatchObject({ ok: false, field: "closeScanTime" });

    // Boundary: lateCutoff > closeScanTime rejected
    expect(
      validateArrivalHoursOrder({
        openScanTime: "06:00",
        arrivalStartTime: "07:30",
        lateToleranceMinutes: 45,
        closeScanTime: "08:00",
      }),
    ).toMatchObject({ ok: false, field: "closeScanTime" });

    // Boundary: tolerance > 240 rejected
    expect(
      validateArrivalHoursOrder({
        openScanTime: "06:00",
        arrivalStartTime: "07:00",
        lateToleranceMinutes: 241,
        closeScanTime: "12:00",
      }),
    ).toMatchObject({ ok: false, field: "lateToleranceMinutes" });

    // Boundary: cutoff > 23:59 rejected
    expect(
      validateArrivalHoursOrder({
        openScanTime: "22:00",
        arrivalStartTime: "23:30",
        lateToleranceMinutes: 30,
        closeScanTime: "23:59",
      }),
    ).toMatchObject({ ok: false, field: "lateToleranceMinutes" });
  });

  it("applies BR-JAM-01 precedence: todayOverride > special > weekly > legacy", () => {
    // Legacy fallback when no schedules exist
    const legacy = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:05",
    });
    expect(legacy.scheduleSource).toBe("legacy");
    expect(legacy.lateCutoff).toBe("07:05");
    expect(legacy.openScanTime).toBe("00:00");
    expect(legacy.closeScanTime).toBe("23:59");
    expect(legacy.hasTodayOverride).toBe(false);

    // Weekly applies over legacy
    const weekly = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:05",
      weeklySchedules: [BASE_WEEKLY],
    });
    expect(weekly.scheduleSource).toBe("weekly");
    expect(weekly.openScanTime).toBe("06:00");
    expect(weekly.arrivalStartTime).toBe("06:45");
    expect(weekly.lateToleranceMinutes).toBe(15);
    expect(weekly.lateCutoff).toBe("07:00");
    expect(weekly.closeScanTime).toBe("08:00");

    // Special applies over weekly
    const special = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:05",
      weeklySchedules: [BASE_WEEKLY],
      specialSchedules: [BASE_SPECIAL],
    });
    expect(special.scheduleSource).toBe("special");
    expect(special.scheduleName).toBe("Jadwal Ramadan");
    expect(special.lateCutoff).toBe("07:30");

    // Today override applies over special and weekly
    const overridden = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:05",
      weeklySchedules: [BASE_WEEKLY],
      specialSchedules: [BASE_SPECIAL],
      todayOverride: BASE_OVERRIDE,
    });
    expect(overridden.scheduleSource).toBe("today_override");
    expect(overridden.hasTodayOverride).toBe(true);
    expect(overridden.lateCutoff).toBe("07:50");
    expect(overridden.closeScanTime).toBe("09:00");

    // Override does NOT leak onto another date
    const otherDate = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-18",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:05",
      weeklySchedules: [BASE_WEEKLY],
      specialSchedules: [BASE_SPECIAL],
      todayOverride: BASE_OVERRIDE,
    });
    expect(otherDate.scheduleSource).toBe("special");
    expect(otherDate.hasTodayOverride).toBe(false);
    expect(otherDate.lateCutoff).toBe("07:30");

    // Special schedule with opensNonSchoolDays opens a non-effective Saturday,
    // but NOT a school-wide holiday.
    const openSatSpecial: SpecialScheduleRecord = {
      ...BASE_SPECIAL,
      id: "special-open-sat",
      opensNonSchoolDays: true,
    };
    const openedSaturday = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-22",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:00",
      weeklySchedules: [BASE_WEEKLY],
      specialSchedules: [openSatSpecial],
    });
    expect(openedSaturday.isSchoolDay).toBe(true);
    expect(openedSaturday.isForcedOpen).toBe(true);

    const holidayBlocked = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-22",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:00",
      weeklySchedules: [BASE_WEEKLY],
      specialSchedules: [openSatSpecial],
      schoolDay: {
        date: "2026-08-22",
        name: "Libur Bersama Sekolah",
        type: "holiday",
        kind: "school",
        source: "manual",
        groupId: null,
        scope: "school",
        updatedAt: "2026-08-01T00:00:00.000Z",
        updatedBy: "admin-1",
      },
    });
    expect(holidayBlocked.isSchoolDay).toBe(false);
    expect(holidayBlocked.closedReasonType).toBe("holiday");
  });

  it("evaluates scan window and scoped holidays with exact plain-Indonesian messages", () => {
    const weeklySchedule = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:00",
      weeklySchedules: [BASE_WEEKLY],
      schoolDay: {
        date: "2026-08-17",
        name: "Libur Kelas 9",
        type: "holiday",
        kind: "school",
        source: "manual",
        groupId: "grp-9",
        scope: "grade",
        grades: [9],
        updatedAt: "2026-08-10T00:00:00.000Z",
        updatedBy: "admin-1",
      },
    });

    expect(
      evaluateScanWindow({
        timeHHmm: "05:59",
        source: "qr_scan",
        schedule: weeklySchedule,
      }),
    ).toEqual({
      ok: false,
      code: "SCAN_NOT_OPEN",
      message: "Scan masuk dibuka pukul 06.00.",
    });

    expect(
      evaluateScanWindow({
        timeHHmm: "06:00",
        source: "qr_scan",
        schedule: weeklySchedule,
      }),
    ).toEqual({ ok: true });

    expect(
      evaluateScanWindow({
        timeHHmm: "08:00",
        source: "qr_scan",
        schedule: weeklySchedule,
      }),
    ).toEqual({
      ok: false,
      code: "SCAN_CLOSED",
      message: "Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba.",
    });

    // BR-KOR-02: manual entry skips open/close rejection
    expect(
      evaluateScanWindow({
        timeHHmm: "09:15",
        source: "manual",
        schedule: weeklySchedule,
      }),
    ).toEqual({ ok: true });

    // Scoped holiday rejects Grade 9 (both QR and manual) with exact message
    expect(
      evaluateScanWindow({
        timeHHmm: "06:50",
        source: "qr_scan",
        schedule: weeklySchedule,
        student: { classId: "2026-2027_9a", className: "9A", grade: 9 },
      }),
    ).toEqual({
      ok: false,
      code: "SCOPED_HOLIDAY",
      message: "Libur Kelas 9 untuk kelas 9 hari ini.",
    });
    expect(
      evaluateScanWindow({
        timeHHmm: "09:15",
        source: "manual",
        schedule: weeklySchedule,
        student: { classId: "2026-2027_9a", className: "9A", grade: 9 },
      }),
    ).toEqual({
      ok: false,
      code: "SCOPED_HOLIDAY",
      message: "Libur Kelas 9 untuk kelas 9 hari ini.",
    });

    // Non-school day rejects both QR and manual
    expect(
      evaluateScanWindow({
        timeHHmm: "06:50",
        source: "qr_scan",
        schedule: { ...weeklySchedule, isSchoolDay: false },
      }),
    ).toEqual({
      ok: false,
      code: "NOT_SCHOOL_DAY",
      message: "Hari ini bukan hari sekolah.",
    });

    // Legacy schedule skips open/close rejection
    const legacySchedule = resolveEffectiveArrivalSchedule({
      dateKey: "2026-08-17",
      effectiveDays: EFFECTIVE_DAYS,
      legacyLateThresholdTime: "07:00",
    });
    expect(
      evaluateScanWindow({
        timeHHmm: "23:55",
        source: "qr_scan",
        schedule: legacySchedule,
      }),
    ).toEqual({ ok: true });
  });
});
