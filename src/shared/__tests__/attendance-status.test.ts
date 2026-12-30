import { describe, expect, it } from "vitest";
import {
  CORRECTION_REASON_CODES,
  CORRECTION_TARGET_STATUSES,
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  formatStructuredReason,
  isStudentActiveOnDate,
  MANUAL_REASON_CODES,
  validateReasonNote,
} from "../attendance-status.ts";

describe("attendance-status shared engine (ADP-P4)", () => {
  describe("D-120 reason codes and validation", () => {
    it("exports standardized Spensada reason enums and correction targets", () => {
      expect(MANUAL_REASON_CODES).toEqual([
        "lupa_kartu",
        "kartu_rusak",
        "qr_tidak_terbaca",
        "perangkat_terganggu",
        "tiba_setelah_tutup",
        "lainnya",
      ]);
      expect(CORRECTION_REASON_CODES).toEqual([
        "kartu_titipan",
        "kesalahan_scan",
        "keterlambatan_beralasan",
        "salah_input_manual",
        "lainnya",
      ]);
      expect(CORRECTION_TARGET_STATUSES).toEqual(["present", "late", "absent"]);
    });

    it("enforces optional note for named reasons and mandatory 5-255 chars for lainnya", () => {
      expect(validateReasonNote("lupa_kartu", undefined)).toEqual({ ok: true, note: null });
      expect(validateReasonNote("lupa_kartu", "   ")).toEqual({ ok: true, note: null });
      expect(validateReasonNote("lupa_kartu", "Kartu di rumah")).toEqual({
        ok: true,
        note: "Kartu di rumah",
      });
      expect(validateReasonNote("lainnya", "abc").ok).toBe(false);
      expect(validateReasonNote("lainnya", "Izin keluarga mendadak")).toEqual({
        ok: true,
        note: "Izin keluarga mendadak",
      });
      expect(validateReasonNote("lupa_kartu", "x".repeat(256)).ok).toBe(false);
    });

    it("formats structured reasons cleanly", () => {
      expect(formatStructuredReason("Lupa membawa kartu", null)).toBe("Lupa membawa kartu");
      expect(formatStructuredReason("Lainnya", "Kartu baru dicetak")).toBe(
        "Lainnya: Kartu baru dicetak",
      );
    });
  });

  describe("isStudentActiveOnDate (BR-KAL-06)", () => {
    it("respects active periods, cancelled periods, and legacy fallback", () => {
      const studentWithPeriods = {
        active: true,
        activePeriods: [
          { startDate: "2026-07-13", endDate: "2026-08-01" },
          { startDate: "2026-08-05", endDate: "2026-08-08", cancelled: true },
          { startDate: "2026-08-10", endDate: null },
        ],
      };

      expect(isStudentActiveOnDate(studentWithPeriods, "2026-07-12")).toBe(false);
      expect(isStudentActiveOnDate(studentWithPeriods, "2026-07-20")).toBe(true);
      expect(isStudentActiveOnDate(studentWithPeriods, "2026-08-03")).toBe(false);
      expect(isStudentActiveOnDate(studentWithPeriods, "2026-08-06")).toBe(false);
      expect(isStudentActiveOnDate(studentWithPeriods, "2026-08-17")).toBe(true);

      const legacyActive = { active: true, createdAt: "2026-07-15T01:00:00.000Z" };
      expect(isStudentActiveOnDate(legacyActive, "2026-07-14")).toBe(false);
      expect(isStudentActiveOnDate(legacyActive, "2026-07-15")).toBe(true);
    });
  });

  describe("evaluateDailyAttendanceStatus (BR-STS-01..07)", () => {
    const base = {
      dateKey: "2026-08-17",
      todayDateKey: "2026-08-17",
      nowTimeHHmm: "07:30",
      closeScanTime: "08:00",
      lateCutoff: "07:00",
      isEffectiveSchoolDay: true,
      isStudentActive: true,
    };

    it("returns not_applicable on holidays, inactive students, or future dates", () => {
      expect(evaluateDailyAttendanceStatus({ ...base, isEffectiveSchoolDay: false }).kind).toBe(
        "not_applicable",
      );
      expect(evaluateDailyAttendanceStatus({ ...base, isStudentActive: false }).kind).toBe(
        "not_applicable",
      );
      expect(evaluateDailyAttendanceStatus({ ...base, dateKey: "2026-08-18" }).kind).toBe(
        "not_applicable",
      );
    });

    it("prioritizes approved leave over correction and arrival, and flags conflict when arrival exists", () => {
      const result = evaluateDailyAttendanceStatus({
        ...base,
        approvedLeave: { id: "leave-1", type: "sakit", description: "Demam" },
        correction: {
          status: "absent",
          reasonCode: "kesalahan_scan",
          actorUid: "u-admin",
          actorName: "Admin",
          updatedAt: "2026-08-17T01:00:00.000Z",
        },
        scanEvent: {
          arrivalTime: "06:50",
          serverReceivedAt: "2026-08-16T23:50:00.000Z",
          actorUid: "u-duty",
          actorName: "Guru Piket",
        },
      });

      expect(result).toMatchObject({
        kind: "recorded",
        status: "sick",
        source: "leave",
        arrivalTime: "06:50",
        approvedLeaveId: "leave-1",
        approvedLeaveType: "sakit",
        hasLeaveScanConflict: true,
        isAutoAlfa: false,
      });
    });

    it("prioritizes active correction over arrivals when no leave exists", () => {
      const result = evaluateDailyAttendanceStatus({
        ...base,
        correction: {
          status: "present",
          reasonCode: "keterlambatan_beralasan",
          reasonNote: "Ban bocor",
          actorUid: "u-wali",
          actorName: "Wali 7A",
          updatedAt: "2026-08-17T01:00:00.000Z",
        },
        scanEvent: {
          arrivalTime: "07:20",
          serverReceivedAt: "2026-08-17T00:20:00.000Z",
          actorUid: "u-duty",
          actorName: "Guru Piket",
        },
      });

      expect(result).toMatchObject({
        kind: "recorded",
        status: "present",
        source: "correction",
        arrivalTime: "07:20",
        reasonCode: "keterlambatan_beralasan",
        reason: "Keterlambatan dengan keterangan sah: Ban bocor",
        hasLeaveScanConflict: false,
      });
    });

    it("picks earliest non-cancelled arrival across scan and manual events", () => {
      const manualEarlier = evaluateDailyAttendanceStatus({
        ...base,
        scanEvent: {
          arrivalTime: "07:10",
          serverReceivedAt: "2026-08-17T00:10:00.000Z",
          actorUid: "u-duty",
          actorName: "Guru Piket",
        },
        manualEvent: {
          arrivalTime: "06:55",
          reasonCode: "lupa_kartu",
          actorUid: "u-duty",
          actorName: "Guru Piket",
          recordedAt: "2026-08-16T23:55:00.000Z",
        },
      });
      expect(manualEarlier).toMatchObject({
        kind: "recorded",
        status: "present",
        source: "manual",
        arrivalTime: "06:55",
        reason: "Lupa membawa kartu",
      });

      const cancelledManual = evaluateDailyAttendanceStatus({
        ...base,
        scanEvent: {
          arrivalTime: "07:10",
          serverReceivedAt: "2026-08-17T00:10:00.000Z",
          actorUid: "u-duty",
          actorName: "Guru Piket",
        },
        manualEvent: {
          arrivalTime: "06:55",
          reasonCode: "lupa_kartu",
          actorUid: "u-duty",
          actorName: "Guru Piket",
          recordedAt: "2026-08-16T23:55:00.000Z",
          cancelledAt: "2026-08-17T00:30:00.000Z",
        },
      });
      expect(cancelledManual).toMatchObject({
        kind: "recorded",
        status: "late",
        source: "qr_scan",
        arrivalTime: "07:10",
      });
    });

    it("evaluates belum_hadir before closeScanTime and auto_alfa at/after closeScanTime or past dates", () => {
      expect(evaluateDailyAttendanceStatus(base)).toEqual({
        kind: "belum_hadir",
        hasLeaveScanConflict: false,
      });

      expect(evaluateDailyAttendanceStatus({ ...base, nowTimeHHmm: "08:00" })).toMatchObject({
        kind: "recorded",
        status: "absent",
        source: "auto_alfa",
        isAutoAlfa: true,
      });

      expect(
        evaluateDailyAttendanceStatus({ ...base, dateKey: "2026-08-15", nowTimeHHmm: "06:30" }),
      ).toMatchObject({
        kind: "recorded",
        status: "absent",
        source: "auto_alfa",
        isAutoAlfa: true,
      });
    });

    it("preserves legacy pre-P4 excused/sick entries safely via extractEntryFacts", () => {
      const legacyFacts = extractEntryFacts({
        status: "sick",
        arrivalTime: null,
        source: "correction",
        reason: "Surat dokter",
        recordedAt: "2026-08-17T00:00:00.000Z",
        recordedBy: "u-wali",
        recordedByName: "Wali 7A",
        updatedAt: "2026-08-17T00:00:00.000Z",
      });
      expect(legacyFacts.legacyAbsenceStatus).toBe("sick");
      expect(
        evaluateDailyAttendanceStatus({
          ...base,
          legacyAbsenceStatus: legacyFacts.legacyAbsenceStatus,
        }),
      ).toMatchObject({
        kind: "recorded",
        status: "sick",
        source: "correction",
        isAutoAlfa: false,
      });
    });
  });
});
