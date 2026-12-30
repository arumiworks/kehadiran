import { describe, expect, it } from "vitest";
import {
  BulkDispensasiInputSchema,
  CreateLeaveInputSchema,
  dateRangesOverlap,
  isLeaveActiveStatus,
  LEAVE_BULK_MAX_STUDENTS,
  leaveTypeToAttendanceStatus,
  sanitizeAttachmentFilename,
  UpdateLeaveDecisionInputSchema,
  UpdateLeaveGroupDecisionInputSchema,
  VerifyLeaveInputSchema,
} from "../leaves.ts";

describe("shared leaves helpers and schemas (ADP-P3)", () => {
  it("maps leave types to attendance statuses correctly", () => {
    expect(leaveTypeToAttendanceStatus("izin")).toBe("excused");
    expect(leaveTypeToAttendanceStatus("sakit")).toBe("sick");
    expect(leaveTypeToAttendanceStatus("dispensasi")).toBe("dispensasi");
  });

  it("detects inclusive date-range overlaps", () => {
    expect(dateRangesOverlap("2026-07-10", "2026-07-12", "2026-07-12", "2026-07-15")).toBe(true);
    expect(dateRangesOverlap("2026-07-10", "2026-07-12", "2026-07-13", "2026-07-15")).toBe(false);
    expect(dateRangesOverlap("2026-07-10", "2026-07-15", "2026-07-11", "2026-07-12")).toBe(true);
  });

  it("identifies active leave statuses", () => {
    expect(isLeaveActiveStatus("pending")).toBe(true);
    expect(isLeaveActiveStatus("approved")).toBe(true);
    expect(isLeaveActiveStatus("rejected")).toBe(false);
    expect(isLeaveActiveStatus("cancelled")).toBe(false);
  });

  it("sanitizes uploaded attachment filenames safely", () => {
    expect(sanitizeAttachmentFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeAttachmentFilename('C:\\fakepath\\surat "dokter";v1.pdf')).toBe(
      "surat _dokter__v1.pdf",
    );
    expect(sanitizeAttachmentFilename("..")).toBe("lampiran");
    expect(sanitizeAttachmentFilename(`${"a".repeat(200)}.pdf`).length).toBe(120);
  });

  it("validates single leave creation input", () => {
    const valid = CreateLeaveInputSchema.safeParse({
      studentId: "student-1",
      type: "sakit",
      startDate: "2026-07-15",
      endDate: "2026-07-16",
      description: "Surat keterangan sakit dari puskesmas",
      initialStatus: "approved",
    });
    expect(valid.success).toBe(true);

    const reversed = CreateLeaveInputSchema.safeParse({
      studentId: "student-1",
      type: "izin",
      startDate: "2026-07-18",
      endDate: "2026-07-16",
      description: "Acara keluarga di luar kota",
    });
    expect(reversed.success).toBe(false);

    const shortDesc = CreateLeaveInputSchema.safeParse({
      studentId: "student-1",
      type: "izin",
      startDate: "2026-07-15",
      endDate: "2026-07-15",
      description: "izin",
    });
    expect(shortDesc.success).toBe(false);
  });

  it("validates bulk dispensasi scopes and max student limit", () => {
    expect(
      BulkDispensasiInputSchema.safeParse({
        scope: "students",
        studentIds: ["s1", "s2"],
        startDate: "2026-07-15",
        endDate: "2026-07-15",
        description: "Lomba cerdas cermat kabupaten",
      }).success,
    ).toBe(true);

    expect(
      BulkDispensasiInputSchema.safeParse({
        scope: "students",
        studentIds: Array.from({ length: LEAVE_BULK_MAX_STUDENTS + 1 }, (_, i) => `s${i}`),
        startDate: "2026-07-15",
        endDate: "2026-07-15",
        description: "Kegiatan OSIS tingkat kabupaten",
      }).success,
    ).toBe(false);

    expect(
      BulkDispensasiInputSchema.safeParse({
        scope: "grade",
        startDate: "2026-07-15",
        endDate: "2026-07-15",
        description: "Kemah bersama kelas 8",
      }).success,
    ).toBe(false);

    expect(
      BulkDispensasiInputSchema.safeParse({
        scope: "class",
        classId: "2026-2027_7a",
        startDate: "2026-07-15",
        endDate: "2026-07-15",
        description: "Kunjungan edukatif kelas 7A",
      }).success,
    ).toBe(true);
  });

  it("requires note when rejecting verification and newEndDate when shortening", () => {
    expect(VerifyLeaveInputSchema.safeParse({ decision: "approved" }).success).toBe(true);
    expect(VerifyLeaveInputSchema.safeParse({ decision: "rejected" }).success).toBe(false);
    expect(
      VerifyLeaveInputSchema.safeParse({
        decision: "rejected",
        decisionNote: "Belum ada bukti surat dari orang tua",
      }).success,
    ).toBe(true);

    expect(
      UpdateLeaveDecisionInputSchema.safeParse({
        action: "shorten",
        reason: "Siswa sudah kembali masuk lebih awal",
      }).success,
    ).toBe(false);
    expect(
      UpdateLeaveDecisionInputSchema.safeParse({
        action: "shorten",
        reason: "Siswa sudah kembali masuk lebih awal",
        newEndDate: "2026-07-15",
      }).success,
    ).toBe(true);

    expect(
      UpdateLeaveGroupDecisionInputSchema.safeParse({
        action: "cancel",
        reason: "Kegiatan lomba ditunda sekolah",
      }).success,
    ).toBe(true);
  });
});
