import { describe, expect, it } from "vitest";
import { canManageWaHoldsByRole, getRoleCapabilities } from "../domain.ts";
import {
  computeWaNextRetryIso,
  DEFAULT_WA_TEMPLATES,
  evaluateAbsentNoticeGuards,
  formatWaDateIndonesian,
  formatWaDateRangeIndonesian,
  formatWaTimeIndonesian,
  makeWaHoldDocId,
  makeWaIdempotencyKey,
  makeWaOutboxDocId,
  maskWhatsappPhone,
  parseHHmmToMinutes,
  renderWaTemplate,
  WA_EVENT_TYPES,
  WaTestSendInputSchema,
} from "../whatsapp.ts";

describe("shared whatsapp contract (ADP-P7)", () => {
  it("keeps scan_masuk enabled by default and all other event types disabled", () => {
    expect(WA_EVENT_TYPES).toEqual(["scan_masuk", "terlambat", "tidak_hadir", "izin"]);
    expect(DEFAULT_WA_TEMPLATES.scan_masuk.enabled).toBe(true);
    expect(DEFAULT_WA_TEMPLATES.terlambat.enabled).toBe(false);
    expect(DEFAULT_WA_TEMPLATES.tidak_hadir.enabled).toBe(false);
    expect(DEFAULT_WA_TEMPLATES.izin.enabled).toBe(false);
    for (const eventType of WA_EVENT_TYPES) {
      expect(DEFAULT_WA_TEMPLATES[eventType].body).not.toContain("—");
    }
  });

  it("renders all 6 template placeholders safely without touching unknown text", () => {
    const rendered = renderWaTemplate(
      "Halo {nama} ({kelas}) di {sekolah}, {tanggal} pukul {jam} WIB: {status} ({nama})",
      {
        nama: "Aisyah Putri",
        kelas: "7A",
        tanggal: "15 Juli 2026",
        jam: "06.55",
        status: "Hadir",
        sekolah: "SMP Negeri 1 Dawe Kudus",
      },
    );
    expect(rendered).toBe(
      "Halo Aisyah Putri (7A) di SMP Negeri 1 Dawe Kudus, 15 Juli 2026 pukul 06.55 WIB: Hadir (Aisyah Putri)",
    );
  });

  it("masks phone numbers and short inputs safely", () => {
    expect(maskWhatsappPhone("6281234567890")).toBe("628****7890");
    expect(maskWhatsappPhone("+62 812-3456-7890")).toBe("628****7890");
    expect(maskWhatsappPhone("12345")).toBe("****");
  });

  it("formats Indonesian dates, date ranges, and times without em-dashes", () => {
    expect(formatWaDateIndonesian("2026-07-15")).toBe("15 Juli 2026");
    expect(formatWaDateRangeIndonesian("2026-07-15", "2026-07-15")).toBe("15 Juli 2026");
    expect(formatWaDateRangeIndonesian("2026-07-15", "2026-07-17")).toBe(
      "15 Juli 2026 sampai 17 Juli 2026",
    );
    expect(formatWaTimeIndonesian("07:15")).toBe("07.15");
  });

  it("builds deterministic idempotency keys, outbox doc IDs, and hold doc IDs", () => {
    const scanKey = makeWaIdempotencyKey({
      eventType: "scan_masuk",
      studentId: "stu-1",
      dateKey: "2026-07-15",
    });
    expect(scanKey).toBe("scan_masuk:stu-1:2026-07-15");
    expect(makeWaOutboxDocId(scanKey)).toBe("scan_masuk__stu-1__2026-07-15");

    const leaveKey = makeWaIdempotencyKey({
      eventType: "izin",
      leaveId: "lv/abc:1",
    });
    expect(leaveKey).toBe("izin:lv/abc:1");
    expect(makeWaOutboxDocId(leaveKey)).toBe("izin__lv_abc__1");

    expect(makeWaHoldDocId("2026-07-15")).toBe("2026-07-15_tidak_hadir");
  });

  it("validates and normalizes test-send phone numbers", () => {
    expect(WaTestSendInputSchema.parse({ phone: "0812-3456-7890" }).phone).toBe("6281234567890");
    expect(WaTestSendInputSchema.parse({ phone: "+62 812 3456 7890" }).phone).toBe("6281234567890");
    expect(WaTestSendInputSchema.safeParse({ phone: "12345" }).success).toBe(false);
    expect(WaTestSendInputSchema.safeParse({ phone: "" }).success).toBe(false);
  });

  it("evaluates all four BR-WA-05 absent-notice guards accurately", () => {
    expect(parseHHmmToMinutes("08:00")).toBe(480);
    expect(parseHHmmToMinutes("invalid")).toBe(-1);

    // Guard 4: same-day cutoff at 23:59
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "23:59",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        recordedArrivals: 10,
        requiredStudents: 10,
      }),
    ).toEqual({ outcome: "past_cutoff" });

    // Guard 1: before delay elapsed (08:59 < 08:00 + 60)
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "08:59",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        recordedArrivals: 10,
        requiredStudents: 10,
      }),
    ).toEqual({ outcome: "before_delay" });

    // Delay pushed past midnight never triggers same day
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "23:58",
        closeScanTime: "22:30",
        waDelayMinutes: 120,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        recordedArrivals: 10,
        requiredStudents: 10,
      }),
    ).toEqual({ outcome: "before_delay" });

    // No required students
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "09:00",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        recordedArrivals: 0,
        requiredStudents: 0,
      }),
    ).toEqual({ outcome: "no_required_students" });

    // Guard 2a: unsynced scanner holds even when arrival ratio >= floor
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "09:00",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 1,
        recordedArrivals: 8,
        requiredStudents: 10,
      }),
    ).toEqual({ outcome: "hold", reason: "unsynced_scanner", recordedPercent: 80 });

    // Guard 2b: stale open scanner holds even when pendingCount is 0 and arrival ratio >= floor
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "09:00",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        offlineScannersCount: 1,
        recordedArrivals: 8,
        requiredStudents: 10,
      }),
    ).toEqual({ outcome: "hold", reason: "offline_scanner", recordedPercent: 80 });

    // Guard 3: strictly below floor (49/100 < 50%)
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "09:00",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        offlineScannersCount: 0,
        recordedArrivals: 49,
        requiredStudents: 100,
      }),
    ).toEqual({ outcome: "hold", reason: "below_floor", recordedPercent: 49 });

    // Exact 50% boundary passes
    expect(
      evaluateAbsentNoticeGuards({
        nowTimeHHmm: "09:00",
        closeScanTime: "08:00",
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        unsyncedSessions: 0,
        offlineScannersCount: 0,
        recordedArrivals: 50,
        requiredStudents: 100,
      }),
    ).toEqual({ outcome: "allow", recordedPercent: 50 });
  });

  it("computes exponential retry timestamps up to max attempts", () => {
    const base = new Date("2026-07-15T02:00:00.000Z");
    expect(computeWaNextRetryIso(base, 1)).toBe("2026-07-15T02:02:00.000Z");
    expect(computeWaNextRetryIso(base, 2)).toBe("2026-07-15T02:10:00.000Z");
    expect(computeWaNextRetryIso(base, 3)).toBeNull();
    expect(computeWaNextRetryIso(base, 0)).toBeNull();
  });

  it("restricts manageWaHolds capability to admin and duty_teacher", () => {
    expect(canManageWaHoldsByRole(["admin"])).toBe(true);
    expect(canManageWaHoldsByRole(["duty_teacher"])).toBe(true);
    expect(getRoleCapabilities(["duty_teacher"]).canManageWaHolds).toBe(true);
    for (const role of [
      "headmaster",
      "vice_headmaster",
      "tu",
      "counselor",
      "homeroom_teacher",
    ] as const) {
      expect(canManageWaHoldsByRole([role])).toBe(false);
    }
  });
});
