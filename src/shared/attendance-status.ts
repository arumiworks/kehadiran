import { z } from "zod";
import { type AttendanceSource, type AttendanceStatus, evaluateArrivalStatus } from "./domain.ts";
import { type LeaveType, leaveTypeToAttendanceStatus } from "./leaves.ts";
import { DateKeySchema, TimeHHmmSchema } from "./schemas.ts";
import { resolveStudentActivePeriods, type StudentActivePeriod } from "./students.ts";

/**
 * D-120: Standardized manual arrival reason codes (replaces D-35 free-text-only reasons).
 */
export const MANUAL_REASON_CODES = [
  "lupa_kartu",
  "kartu_rusak",
  "qr_tidak_terbaca",
  "perangkat_terganggu",
  "tiba_setelah_tutup",
  "lainnya",
] as const;
export const ManualReasonCodeSchema = z.enum(MANUAL_REASON_CODES);
export type ManualReasonCode = z.infer<typeof ManualReasonCodeSchema>;

export const MANUAL_REASON_LABELS: Record<ManualReasonCode, string> = {
  lupa_kartu: "Lupa membawa kartu",
  kartu_rusak: "Kartu rusak",
  qr_tidak_terbaca: "QR tidak terbaca",
  perangkat_terganggu: "Perangkat scan terganggu",
  tiba_setelah_tutup: "Tiba setelah sesi masuk ditutup",
  lainnya: "Lainnya",
};

/**
 * D-120: Standardized correction reason codes (replaces D-49 free-text-only reasons).
 */
export const CORRECTION_REASON_CODES = [
  "kartu_titipan",
  "kesalahan_scan",
  "keterlambatan_beralasan",
  "salah_input_manual",
  "lainnya",
] as const;
export const CorrectionReasonCodeSchema = z.enum(CORRECTION_REASON_CODES);
export type CorrectionReasonCode = z.infer<typeof CorrectionReasonCodeSchema>;

export const CORRECTION_REASON_LABELS: Record<CorrectionReasonCode, string> = {
  kartu_titipan: "Dugaan kartu dititipkan",
  kesalahan_scan: "Kesalahan scan atau data perangkat",
  keterlambatan_beralasan: "Keterlambatan dengan keterangan sah",
  salah_input_manual: "Perbaikan kesalahan input manual",
  lainnya: "Lainnya",
};

/**
 * BR-KOR-07: Raw status corrections only accept present, late, or absent.
 * Izin, Sakit, and Dispensasi are managed exclusively via /leaves.
 */
export const CORRECTION_TARGET_STATUSES = ["present", "late", "absent"] as const;
export const CorrectionTargetStatusSchema = z.enum(CORRECTION_TARGET_STATUSES);
export type CorrectionTargetStatus = z.infer<typeof CorrectionTargetStatusSchema>;

export const LEAVE_PRECEDENCE_WARNING_MESSAGE =
  "Siswa memiliki izin disetujui pada tanggal ini. Status izin tetap diprioritaskan sampai izin dibatalkan.";

export const USE_LEAVE_WORKFLOW_MESSAGE =
  "Catat Izin, Sakit, atau Dispensasi melalui halaman Izin dan Dispensasi.";

export function validateReasonNote(
  reasonCode: string,
  reasonNote: string | null | undefined,
): { ok: true; note: string | null } | { ok: false; message: string } {
  const trimmed = (reasonNote ?? "").trim();
  if (trimmed.length > 255) {
    return {
      ok: false,
      message: "Catatan alasan maksimal 255 karakter.",
    };
  }
  if (reasonCode === "lainnya" && trimmed.length < 5) {
    return {
      ok: false,
      message: "Catatan wajib diisi minimal 5 karakter saat memilih alasan Lainnya.",
    };
  }
  return {
    ok: true,
    note: trimmed.length > 0 ? trimmed : null,
  };
}

export function formatStructuredReason(
  label: string,
  reasonNote: string | null | undefined,
): string {
  const trimmed = (reasonNote ?? "").trim();
  if (!trimmed) {
    return label;
  }
  return `${label}: ${trimmed}`;
}

export function getManualReasonLabel(code: ManualReasonCode): string {
  return MANUAL_REASON_LABELS[code];
}

export function getCorrectionReasonLabel(code: CorrectionReasonCode): string {
  return CORRECTION_REASON_LABELS[code];
}

export const AttendanceScanEventSchema = z.object({
  arrivalTime: TimeHHmmSchema,
  deviceTime: z.string().nullable().optional(),
  serverReceivedAt: z.string().min(1),
  clientScanId: z.string().nullable().optional(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  flaggedReason: z.enum(["clock_drift"]).nullable().optional(),
});
export type AttendanceScanEvent = z.infer<typeof AttendanceScanEventSchema>;

export const AttendanceManualEventSchema = z.object({
  arrivalTime: TimeHHmmSchema,
  reasonCode: ManualReasonCodeSchema,
  reasonNote: z.string().nullable().optional(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  recordedAt: z.string().min(1),
  cancelledAt: z.string().nullable().optional(),
  cancelReason: z.string().nullable().optional(),
  cancelActorUid: z.string().nullable().optional(),
  cancelActorName: z.string().nullable().optional(),
});
export type AttendanceManualEvent = z.infer<typeof AttendanceManualEventSchema>;

export const AttendanceCorrectionFactSchema = z.object({
  status: CorrectionTargetStatusSchema,
  reasonCode: CorrectionReasonCodeSchema,
  reasonNote: z.string().nullable().optional(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type AttendanceCorrectionFact = z.infer<typeof AttendanceCorrectionFactSchema>;

export const ApprovedLeaveFactSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["izin", "sakit", "dispensasi"]),
  description: z.string().optional(),
});
export type ApprovedLeaveFact = z.infer<typeof ApprovedLeaveFactSchema>;

export interface EntryFacts {
  scanEvent: AttendanceScanEvent | null;
  manualEvent: AttendanceManualEvent | null;
  correction: AttendanceCorrectionFact | null;
  legacyAbsenceStatus: "excused" | "sick" | null;
}

export interface EntryFactsSource {
  status: AttendanceStatus;
  arrivalTime: string | null;
  source: AttendanceSource;
  reason: string | null;
  recordedAt: string;
  recordedBy: string;
  recordedByName: string;
  updatedAt: string;
  serverReceivedAt?: string | null;
  scanEvent?: AttendanceScanEvent | null;
  manualEvent?: AttendanceManualEvent | null;
  correction?: AttendanceCorrectionFact | null;
  approvedLeaveId?: string | null;
  approvedLeaveType?: LeaveType | null;
  reasonCode?: string | null;
  reasonNote?: string | null;
}

/**
 * BR-KAL-06: Checks whether a student has any non-cancelled active period covering `dateKey`.
 * Falls back safely for legacy student docs without `activePeriods`.
 */
export function isStudentActiveOnDate(
  student: {
    active: boolean;
    createdAt?: string;
    updatedAt?: string;
    activePeriods?: readonly StudentActivePeriod[] | null;
    fallbackDate?: string;
  },
  dateKey: string,
  _timeZone?: string,
): boolean {
  const periods = resolveStudentActivePeriods(student);
  return periods.some(
    (period) =>
      !period.cancelled &&
      period.startDate <= dateKey &&
      (period.endDate === null || dateKey <= period.endDate),
  );
}

/**
 * Extracts structured attendance facts from an entry, falling back safely for legacy pre-P4 docs.
 */
export function extractEntryFacts(entry: EntryFactsSource | null | undefined): EntryFacts {
  if (!entry) {
    return {
      scanEvent: null,
      manualEvent: null,
      correction: null,
      legacyAbsenceStatus: null,
    };
  }

  let scanEvent = entry.scanEvent ?? null;
  let manualEvent = entry.manualEvent ?? null;
  let correction = entry.correction ?? null;
  let legacyAbsenceStatus: "excused" | "sick" | null = null;

  const hasAnyStructuredFact = Boolean(scanEvent || manualEvent || correction);
  if (!hasAnyStructuredFact) {
    if (entry.source === "qr_scan" && entry.arrivalTime) {
      scanEvent = {
        arrivalTime: entry.arrivalTime,
        serverReceivedAt: entry.serverReceivedAt || entry.recordedAt || entry.updatedAt,
        actorUid: entry.recordedBy,
        actorName: entry.recordedByName,
      };
    } else if (entry.source === "manual" && entry.arrivalTime) {
      const parsedCode = ManualReasonCodeSchema.safeParse(entry.reasonCode);
      const reasonCode: ManualReasonCode = parsedCode.success ? parsedCode.data : "lainnya";
      manualEvent = {
        arrivalTime: entry.arrivalTime,
        reasonCode,
        reasonNote: entry.reasonNote ?? entry.reason ?? null,
        actorUid: entry.recordedBy,
        actorName: entry.recordedByName,
        recordedAt: entry.recordedAt || entry.updatedAt,
      };
    } else if (entry.source === "correction") {
      if (entry.status === "excused" || entry.status === "sick") {
        legacyAbsenceStatus = entry.status;
      } else if (
        entry.status === "present" ||
        entry.status === "late" ||
        entry.status === "absent"
      ) {
        const parsedCode = CorrectionReasonCodeSchema.safeParse(entry.reasonCode);
        const reasonCode: CorrectionReasonCode = parsedCode.success ? parsedCode.data : "lainnya";
        correction = {
          status: entry.status,
          reasonCode,
          reasonNote: entry.reasonNote ?? entry.reason ?? null,
          actorUid: entry.recordedBy,
          actorName: entry.recordedByName,
          updatedAt: entry.updatedAt || entry.recordedAt,
        };
      }
    }
  }

  return {
    scanEvent,
    manualEvent,
    correction,
    legacyAbsenceStatus,
  };
}

export interface EvaluateDailyStatusInput {
  dateKey: string;
  todayDateKey: string;
  nowTimeHHmm: string;
  closeScanTime: string;
  lateCutoff: string;
  isEffectiveSchoolDay: boolean;
  isStudentActive: boolean;
  approvedLeave?: ApprovedLeaveFact | null;
  scanEvent?: AttendanceScanEvent | null;
  manualEvent?: AttendanceManualEvent | null;
  correction?: AttendanceCorrectionFact | null;
  legacyAbsenceStatus?: "excused" | "sick" | null;
}

export type EvaluatedDailyStatus =
  | {
      kind: "not_applicable";
      hasLeaveScanConflict: false;
    }
  | {
      kind: "belum_hadir";
      hasLeaveScanConflict: false;
    }
  | {
      kind: "recorded";
      status: AttendanceStatus;
      source: AttendanceSource;
      arrivalTime: string | null;
      reason: string | null;
      reasonCode: string | null;
      reasonNote: string | null;
      approvedLeaveId: string | null;
      approvedLeaveType: LeaveType | null;
      hasLeaveScanConflict: boolean;
      effectiveArrivalSource: "qr_scan" | "manual" | null;
      isAutoAlfa: boolean;
    };

function pickEffectiveArrival(
  scanEvent: AttendanceScanEvent | null | undefined,
  manualEvent: AttendanceManualEvent | null | undefined,
): { source: "qr_scan" | "manual"; arrivalTime: string; manual?: AttendanceManualEvent } | null {
  const activeManual = manualEvent && !manualEvent.cancelledAt ? manualEvent : null;
  if (scanEvent && activeManual) {
    if (activeManual.arrivalTime < scanEvent.arrivalTime) {
      return { source: "manual", arrivalTime: activeManual.arrivalTime, manual: activeManual };
    }
    return { source: "qr_scan", arrivalTime: scanEvent.arrivalTime };
  }
  if (scanEvent) {
    return { source: "qr_scan", arrivalTime: scanEvent.arrivalTime };
  }
  if (activeManual) {
    return { source: "manual", arrivalTime: activeManual.arrivalTime, manual: activeManual };
  }
  return null;
}

/**
 * Pure deterministic daily status evaluator implementing BR-STS-01..07.
 * Priority: Approved leave > Active correction > Effective arrival > Legacy excused/sick > Belum hadir / Auto Alfa.
 */
export function evaluateDailyAttendanceStatus(
  input: EvaluateDailyStatusInput,
): EvaluatedDailyStatus {
  if (!input.isEffectiveSchoolDay || !input.isStudentActive || input.dateKey > input.todayDateKey) {
    return {
      kind: "not_applicable",
      hasLeaveScanConflict: false,
    };
  }

  const effectiveArrival = pickEffectiveArrival(input.scanEvent, input.manualEvent);
  const hasLeaveScanConflict = Boolean(input.approvedLeave && effectiveArrival);

  if (input.approvedLeave) {
    return {
      kind: "recorded",
      status: leaveTypeToAttendanceStatus(input.approvedLeave.type),
      source: "leave",
      arrivalTime: effectiveArrival?.arrivalTime ?? null,
      reason: input.approvedLeave.description?.trim() || null,
      reasonCode: null,
      reasonNote: null,
      approvedLeaveId: input.approvedLeave.id,
      approvedLeaveType: input.approvedLeave.type,
      hasLeaveScanConflict,
      effectiveArrivalSource: effectiveArrival?.source ?? null,
      isAutoAlfa: false,
    };
  }

  if (input.correction) {
    const label = getCorrectionReasonLabel(input.correction.reasonCode);
    const note = input.correction.reasonNote?.trim() || null;
    return {
      kind: "recorded",
      status: input.correction.status,
      source: "correction",
      arrivalTime: effectiveArrival?.arrivalTime ?? null,
      reason: formatStructuredReason(label, note),
      reasonCode: input.correction.reasonCode,
      reasonNote: note,
      approvedLeaveId: null,
      approvedLeaveType: null,
      hasLeaveScanConflict: false,
      effectiveArrivalSource: effectiveArrival?.source ?? null,
      isAutoAlfa: false,
    };
  }

  if (effectiveArrival) {
    const arrivalStatus = evaluateArrivalStatus(effectiveArrival.arrivalTime, input.lateCutoff);
    if (effectiveArrival.source === "manual" && effectiveArrival.manual) {
      const label = getManualReasonLabel(effectiveArrival.manual.reasonCode);
      const note = effectiveArrival.manual.reasonNote?.trim() || null;
      return {
        kind: "recorded",
        status: arrivalStatus,
        source: "manual",
        arrivalTime: effectiveArrival.arrivalTime,
        reason: formatStructuredReason(label, note),
        reasonCode: effectiveArrival.manual.reasonCode,
        reasonNote: note,
        approvedLeaveId: null,
        approvedLeaveType: null,
        hasLeaveScanConflict: false,
        effectiveArrivalSource: "manual",
        isAutoAlfa: false,
      };
    }
    return {
      kind: "recorded",
      status: arrivalStatus,
      source: "qr_scan",
      arrivalTime: effectiveArrival.arrivalTime,
      reason: null,
      reasonCode: null,
      reasonNote: null,
      approvedLeaveId: null,
      approvedLeaveType: null,
      hasLeaveScanConflict: false,
      effectiveArrivalSource: "qr_scan",
      isAutoAlfa: false,
    };
  }

  if (input.legacyAbsenceStatus) {
    return {
      kind: "recorded",
      status: input.legacyAbsenceStatus,
      source: "correction",
      arrivalTime: null,
      reason: null,
      reasonCode: null,
      reasonNote: null,
      approvedLeaveId: null,
      approvedLeaveType: null,
      hasLeaveScanConflict: false,
      effectiveArrivalSource: null,
      isAutoAlfa: false,
    };
  }

  if (input.dateKey === input.todayDateKey && input.nowTimeHHmm < input.closeScanTime) {
    return {
      kind: "belum_hadir",
      hasLeaveScanConflict: false,
    };
  }

  return {
    kind: "recorded",
    status: "absent",
    source: "auto_alfa",
    arrivalTime: null,
    reason: null,
    reasonCode: null,
    reasonNote: null,
    approvedLeaveId: null,
    approvedLeaveType: null,
    hasLeaveScanConflict: false,
    effectiveArrivalSource: null,
    isAutoAlfa: true,
  };
}

export const DateKeyStringSchema = DateKeySchema;
