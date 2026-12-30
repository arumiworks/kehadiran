import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_BATCH_MAX_ITEMS,
  AttendanceRosterStudentSchema,
  BatchScanItemResultSchema,
  BatchScanItemSchema,
  BatchScanRequestSchema,
  computeClockOffsetMs,
  computeCorrectedDate,
  rosterArrivalIsAlreadyFinal,
} from "../scan-offline.ts";

describe("scan-offline shared schemas and clock helpers", () => {
  it("validates minimal roster student projection without sensitive fields", () => {
    const parsed = AttendanceRosterStudentSchema.safeParse({
      id: "stu-1",
      nisn: "0091234561",
      name: "Aisyah Putri",
      classId: "2026-2027_7a",
      className: "7A",
      recordedStatus: null,
      recordedArrivalTime: null,
      recordedSource: null,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).not.toHaveProperty("birthDate");
      expect(parsed.data).not.toHaveProperty("nis");
      expect(parsed.data).not.toHaveProperty("photoUpdatedAt");
    }
  });

  it("enforces manual reason length on BatchScanItemSchema", () => {
    expect(
      BatchScanItemSchema.safeParse({
        clientId: "c-1",
        nisn: "0091234561",
        source: "qr_scan",
        reason: null,
        scannedAtIso: "2026-07-15T00:00:00.000Z",
        schoolDateKey: "2026-07-15",
      }).success,
    ).toBe(true);

    expect(
      BatchScanItemSchema.safeParse({
        clientId: "c-2",
        nisn: "0091234561",
        source: "manual",
        reason: "ab",
        scannedAtIso: "2026-07-15T00:00:00.000Z",
        schoolDateKey: "2026-07-15",
      }).success,
    ).toBe(false);

    expect(
      BatchScanItemSchema.safeParse({
        clientId: "c-3",
        nisn: "0091234561",
        source: "manual",
        reason: null,
        scannedAtIso: "2026-07-15T00:00:00.000Z",
        schoolDateKey: "2026-07-15",
      }).success,
    ).toBe(false);

    expect(
      BatchScanItemSchema.safeParse({
        clientId: "c-4",
        nisn: "0091234561",
        source: "manual",
        reason: "  Kartu tertinggal di rumah  ",
        scannedAtIso: "2026-07-15T00:00:00.000Z",
        schoolDateKey: "2026-07-15",
      }).success,
    ).toBe(true);
  });

  it("enforces batch request item limits", () => {
    const makeItem = (idx: number) => ({
      clientId: `c-${idx}`,
      nisn: "0091234561",
      source: "qr_scan" as const,
      reason: null,
      scannedAtIso: "2026-07-15T00:00:00.000Z",
      schoolDateKey: "2026-07-15",
    });

    expect(BatchScanRequestSchema.safeParse({ items: [] }).success).toBe(false);
    expect(
      BatchScanRequestSchema.safeParse({
        items: Array.from({ length: ATTENDANCE_BATCH_MAX_ITEMS }, (_, i) => makeItem(i)),
      }).success,
    ).toBe(true);
    expect(
      BatchScanRequestSchema.safeParse({
        items: Array.from({ length: ATTENDANCE_BATCH_MAX_ITEMS + 1 }, (_, i) => makeItem(i)),
      }).success,
    ).toBe(false);
  });

  it("validates discriminated batch result codes", () => {
    expect(
      BatchScanItemResultSchema.safeParse({
        clientId: "c-err",
        ok: false,
        code: "FUTURE_TIME",
        message: "Waktu pindai melewati jam server. Periksa jam perangkat Anda.",
      }).success,
    ).toBe(true);

    expect(
      BatchScanItemResultSchema.safeParse({
        clientId: "c-err2",
        ok: false,
        code: "WRONG_SCHOOL_DATE",
        message: "Tanggal pindai berbeda.",
      }).success,
    ).toBe(true);

    expect(
      BatchScanItemResultSchema.safeParse({
        clientId: "c-err3",
        ok: false,
        code: "INVALID_REASON",
        message: "Alasan tidak valid.",
      }).success,
    ).toBe(true);
  });

  it("keeps active corrections final while allowing auto_alfa and leave-without-arrival scans (BR-STS-03, BR-STS-04)", () => {
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: null,
        recordedSource: null,
        recordedArrivalTime: null,
      }),
    ).toBe(false);
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: "absent",
        recordedSource: "auto_alfa",
        recordedArrivalTime: null,
      }),
    ).toBe(false);
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: "sick",
        recordedSource: "leave",
        recordedArrivalTime: null,
      }),
    ).toBe(false);
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: "excused",
        recordedSource: "correction",
        recordedArrivalTime: "07:10",
      }),
    ).toBe(true);
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: "present",
        recordedSource: "qr_scan",
        recordedArrivalTime: "06:50",
      }),
    ).toBe(true);
    expect(
      rosterArrivalIsAlreadyFinal({
        recordedStatus: "absent",
        recordedSource: "correction",
        recordedArrivalTime: null,
      }),
    ).toBe(true);
  });

  it("computes midpoint RTT clock offset for fast and slow devices", () => {
    const serverMs = Date.parse("2026-07-15T00:00:00.000Z");
    const serverIso = new Date(serverMs).toISOString();

    // Device clock is 20 minutes fast with 200ms RTT.
    const fastStart = serverMs + 20 * 60_000 - 100;
    const fastEnd = serverMs + 20 * 60_000 + 100;
    const fastOffset = computeClockOffsetMs(serverIso, fastStart, fastEnd);
    expect(fastOffset).toBe(-20 * 60_000);
    expect(computeCorrectedDate(serverMs + 20 * 60_000, fastOffset).toISOString()).toBe(serverIso);

    // Device clock is 20 minutes slow with 200ms RTT.
    const slowStart = serverMs - 20 * 60_000 - 100;
    const slowEnd = serverMs - 20 * 60_000 + 100;
    const slowOffset = computeClockOffsetMs(serverIso, slowStart, slowEnd);
    expect(slowOffset).toBe(20 * 60_000);
    expect(computeCorrectedDate(serverMs - 20 * 60_000, slowOffset).toISOString()).toBe(serverIso);

    // Invalid timestamp safely returns 0.
    expect(computeClockOffsetMs("not-a-date", 1000, 1200)).toBe(0);
  });
});
