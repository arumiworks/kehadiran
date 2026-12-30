import { z } from "zod";
import {
  AttendanceCorrectionFactSchema,
  AttendanceManualEventSchema,
  AttendanceScanEventSchema,
  CorrectionReasonCodeSchema,
  CorrectionTargetStatusSchema,
  ManualReasonCodeSchema,
  validateReasonNote,
} from "./attendance-status.ts";
import { DayStatusSummarySchema, ScopedHolidayItemSchema } from "./calendar.ts";
import {
  type AttendanceSource,
  AttendanceSourceSchema,
  type AttendanceStatus,
  AttendanceStatusSchema,
  NisnSchema,
  WeekdaySchema,
} from "./domain.ts";
import { ListLimitQuerySchema } from "./exports.ts";
import { LeaveTypeSchema } from "./leaves.ts";
import { MAX_LATE_TOLERANCE_MINUTES, ScheduleSourceSchema } from "./schedule.ts";
import { AcademicYearSchema, DateKeySchema, TimeHHmmSchema } from "./schemas.ts";
import { SortDirectionSchema } from "./students.ts";

export {
  CORRECTION_REASON_CODES,
  CORRECTION_REASON_LABELS,
  CORRECTION_TARGET_STATUSES,
  type CorrectionReasonCode,
  CorrectionReasonCodeSchema,
  type CorrectionTargetStatus,
  CorrectionTargetStatusSchema,
  formatStructuredReason,
  LEAVE_PRECEDENCE_WARNING_MESSAGE,
  MANUAL_REASON_CODES,
  MANUAL_REASON_LABELS,
  type ManualReasonCode,
  ManualReasonCodeSchema,
  USE_LEAVE_WORKFLOW_MESSAGE,
  validateReasonNote,
} from "./attendance-status.ts";

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Hadir",
  late: "Terlambat",
  excused: "Izin",
  sick: "Sakit",
  dispensasi: "Dispensasi",
  absent: "Alfa",
};

export const ATTENDANCE_SOURCE_LABELS: Record<AttendanceSource, string> = {
  qr_scan: "Pindai QR",
  manual: "Manual NISN",
  correction: "Koreksi wali kelas",
  leave: "Izin dan Dispensasi",
  auto_alfa: "Alfa otomatis",
};

export const AttendanceEntryRecordSchema = z.object({
  id: z.string().min(1),
  dateKey: DateKeySchema,
  studentId: z.string().min(1),
  nisn: NisnSchema,
  studentName: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  academicYear: AcademicYearSchema,
  status: AttendanceStatusSchema,
  arrivalTime: TimeHHmmSchema.nullable(),
  lateThresholdTime: TimeHHmmSchema,
  source: AttendanceSourceSchema,
  reason: z.string().nullable(),
  recordedAt: z.string(),
  recordedBy: z.string().min(1),
  recordedByName: z.string().min(1),
  updatedAt: z.string(),
  updatedBy: z.string().min(1),
  serverReceivedAt: z.string().nullable().optional(),
  timeSource: z.enum(["server", "device"]).optional(),
  reasonCode: z.string().nullable().optional(),
  reasonNote: z.string().nullable().optional(),
  scanEvent: AttendanceScanEventSchema.nullable().optional(),
  manualEvent: AttendanceManualEventSchema.nullable().optional(),
  correction: AttendanceCorrectionFactSchema.nullable().optional(),
  approvedLeaveId: z.string().nullable().optional(),
  approvedLeaveType: LeaveTypeSchema.nullable().optional(),
  hasLeaveScanConflict: z.boolean().optional(),
  autoAlfaAt: z.string().nullable().optional(),
});
export type AttendanceEntryRecord = z.infer<typeof AttendanceEntryRecordSchema>;

export const ScanAttendanceInputSchema = z.object({
  nisn: NisnSchema,
});
export type ScanAttendanceInput = z.infer<typeof ScanAttendanceInputSchema>;

/**
 * Legacy free-text reason schema retained for audit record text compatibility.
 */
export const ManualAttendanceReasonSchema = z
  .string()
  .trim()
  .min(3, "Alasan pencatatan manual minimal 3 karakter.")
  .max(300, "Alasan pencatatan manual maksimal 300 karakter.");

export const ManualAttendanceInputSchema = z
  .object({
    nisn: NisnSchema,
    reasonCode: ManualReasonCodeSchema,
    reasonNote: z.string().trim().max(255, "Catatan alasan maksimal 255 karakter.").optional(),
    arrivalTime: TimeHHmmSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const check = validateReasonNote(value.reasonCode, value.reasonNote);
    if (!check.ok) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonNote"],
        message: check.message,
      });
    }
  });
export type ManualAttendanceInput = z.infer<typeof ManualAttendanceInputSchema>;

export const ATTENDANCE_RECORD_OUTCOMES = ["recorded", "already_recorded"] as const;
export const AttendanceRecordOutcomeSchema = z.enum(ATTENDANCE_RECORD_OUTCOMES);
export type AttendanceRecordOutcome = z.infer<typeof AttendanceRecordOutcomeSchema>;

export const AttendanceRecordResultSchema = z.object({
  outcome: AttendanceRecordOutcomeSchema,
  entry: AttendanceEntryRecordSchema,
});
export type AttendanceRecordResult = z.infer<typeof AttendanceRecordResultSchema>;

export const ATTENDANCE_REJECTION_CODES = [
  "INVALID_NISN",
  "STUDENT_NOT_FOUND",
  "STUDENT_INACTIVE",
  "NOT_SCHOOL_DAY",
  "SCOPED_HOLIDAY",
  "SCAN_NOT_OPEN",
  "SCAN_CLOSED",
  "INVALID_TIME",
  "FORBIDDEN",
] as const;
export const AttendanceRejectionCodeSchema = z.enum(ATTENDANCE_REJECTION_CODES);
export type AttendanceRejectionCode = z.infer<typeof AttendanceRejectionCodeSchema>;

export const AttendanceErrorResponseSchema = z.object({
  code: AttendanceRejectionCodeSchema,
  message: z.string(),
});
export type AttendanceErrorResponse = z.infer<typeof AttendanceErrorResponseSchema>;

export const AttendanceTodayCountsSchema = z.object({
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  totalArrivals: z.number().int().nonnegative(),
});
export type AttendanceTodayCounts = z.infer<typeof AttendanceTodayCountsSchema>;

export const AttendanceClosedReasonTypeSchema = z.enum(["holiday", "non_effective_day"]);
export type AttendanceClosedReasonType = z.infer<typeof AttendanceClosedReasonTypeSchema>;

export const AttendanceTodayContextSchema = z.object({
  dateKey: DateKeySchema,
  weekday: WeekdaySchema,
  serverTimeHHmm: TimeHHmmSchema,
  timezone: z.string().min(1),
  academicYear: AcademicYearSchema,
  schoolName: z.string().min(1),
  lateThresholdTime: TimeHHmmSchema,
  openScanTime: TimeHHmmSchema.optional(),
  arrivalStartTime: TimeHHmmSchema.optional(),
  lateToleranceMinutes: z.number().int().min(0).max(MAX_LATE_TOLERANCE_MINUTES).optional(),
  lateCutoff: TimeHHmmSchema.optional(),
  closeScanTime: TimeHHmmSchema.optional(),
  scheduleSource: ScheduleSourceSchema.optional(),
  scheduleName: z.string().nullable().optional(),
  hasTodayOverride: z.boolean().optional(),
  scopedHolidays: z.array(ScopedHolidayItemSchema).optional(),
  isSchoolDay: z.boolean(),
  closedReasonType: AttendanceClosedReasonTypeSchema.nullable(),
  closedReasonMessage: z.string().nullable(),
  holidayName: z.string().nullable(),
  counts: AttendanceTodayCountsSchema,
  recentEntries: z.array(AttendanceEntryRecordSchema),
});
export type AttendanceTodayContext = z.infer<typeof AttendanceTodayContextSchema>;

export const ATTENDANCE_LIST_ROLES = [
  "homeroom_teacher",
  "tu",
  "headmaster",
  "vice_headmaster",
  "counselor",
  "admin",
] as const;
export const ATTENDANCE_CORRECTION_ROLES = ["homeroom_teacher", "counselor", "admin"] as const;
export const ATTENDANCE_SCAN_ROLES = ["duty_teacher", "admin"] as const;

export const ATTENDANCE_LIST_STATUS_FILTERS = [
  "all",
  "present",
  "late",
  "excused",
  "sick",
  "dispensasi",
  "absent",
  "unrecorded",
] as const;
export const AttendanceListStatusFilterSchema = z.enum(ATTENDANCE_LIST_STATUS_FILTERS);
export type AttendanceListStatusFilter = z.infer<typeof AttendanceListStatusFilterSchema>;

export const ATTENDANCE_LIST_SORT_FIELDS = ["arrivalTime", "studentName"] as const;
export const AttendanceListSortFieldSchema = z.enum(ATTENDANCE_LIST_SORT_FIELDS);
export type AttendanceListSortField = z.infer<typeof AttendanceListSortFieldSchema>;

export const AttendanceListQuerySchema = z.object({
  dateKey: DateKeySchema.optional(),
  classId: z.string().trim().max(120).optional(),
  status: AttendanceListStatusFilterSchema.optional(),
  sort: AttendanceListSortFieldSchema.optional(),
  dir: SortDirectionSchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type AttendanceListQuery = z.infer<typeof AttendanceListQuerySchema>;

export const AttendanceVisibleClassSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
});
export type AttendanceVisibleClass = z.infer<typeof AttendanceVisibleClassSchema>;

export const AttendanceListRecordedRowSchema = AttendanceEntryRecordSchema.extend({
  kind: z.literal("recorded"),
  canCorrect: z.boolean(),
  canCancelManual: z.boolean().optional(),
  canDeleteCorrection: z.boolean().optional(),
  isAutoAlfaVirtual: z.boolean().optional(),
});
export type AttendanceListRecordedRow = z.infer<typeof AttendanceListRecordedRowSchema>;

export const AttendanceListUnrecordedRowSchema = z.object({
  kind: z.literal("unrecorded"),
  id: z.string().min(1),
  dateKey: DateKeySchema,
  studentId: z.string().min(1),
  nisn: NisnSchema,
  studentName: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  academicYear: AcademicYearSchema,
  status: z.null(),
  arrivalTime: z.null(),
  canCorrect: z.literal(false),
  canRecordAbsence: z.boolean().optional(),
  pendingState: z.literal("belum_hadir").optional(),
});
export type AttendanceListUnrecordedRow = z.infer<typeof AttendanceListUnrecordedRowSchema>;

export const AttendanceListRowSchema = z.discriminatedUnion("kind", [
  AttendanceListRecordedRowSchema,
  AttendanceListUnrecordedRowSchema,
]);
export type AttendanceListRow = z.infer<typeof AttendanceListRowSchema>;

export const AttendanceListResponseSchema = z.object({
  dateKey: DateKeySchema,
  academicYear: AcademicYearSchema,
  rows: z.array(AttendanceListRowSchema),
  nextCursor: z.string().nullable(),
  filteredCount: z.number().int().nonnegative(),
  recordedCount: z.number().int().nonnegative(),
  unrecordedCount: z.number().int().nonnegative(),
  visibleClasses: z.array(AttendanceVisibleClassSchema),
  canCorrectAny: z.boolean(),
  dayStatus: DayStatusSummarySchema.optional(),
  isFinal: z.boolean().optional(),
  closeScanTime: TimeHHmmSchema.optional(),
});
export type AttendanceListResponse = z.infer<typeof AttendanceListResponseSchema>;

export const AttendanceCorrectionReasonSchema = z
  .string()
  .trim()
  .min(3, "Alasan koreksi minimal 3 karakter.")
  .max(300, "Alasan koreksi maksimal 300 karakter.");

export const AttendanceCorrectionInputSchema = z
  .object({
    status: CorrectionTargetStatusSchema,
    reasonCode: CorrectionReasonCodeSchema,
    reasonNote: z.string().trim().max(255, "Catatan alasan maksimal 255 karakter.").optional(),
  })
  .superRefine((value, ctx) => {
    const check = validateReasonNote(value.reasonCode, value.reasonNote);
    if (!check.ok) {
      ctx.addIssue({
        code: "custom",
        path: ["reasonNote"],
        message: check.message,
      });
    }
  });
export type AttendanceCorrectionInput = z.infer<typeof AttendanceCorrectionInputSchema>;

const RequiredReason5To255Schema = z
  .string()
  .trim()
  .min(5, "Alasan minimal 5 karakter.")
  .max(255, "Alasan maksimal 255 karakter.");

export const CancelManualArrivalInputSchema = z.object({
  reason: RequiredReason5To255Schema,
});
export type CancelManualArrivalInput = z.infer<typeof CancelManualArrivalInputSchema>;

export const DeleteCorrectionInputSchema = z.object({
  reason: RequiredReason5To255Schema,
});
export type DeleteCorrectionInput = z.infer<typeof DeleteCorrectionInputSchema>;

export const FlaggedScanRecordSchema = z.object({
  id: z.string().min(1),
  dateKey: DateKeySchema,
  studentId: z.string().min(1),
  nisn: NisnSchema,
  studentName: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  academicYear: AcademicYearSchema,
  arrivalTime: TimeHHmmSchema,
  clientScanId: z.string().nullable(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  deviceId: z.string().nullable(),
  deviceClockOffsetMs: z.number().nullable(),
  rawDeviceTimeIso: z.string().nullable(),
  serverReceivedAt: z.string().min(1),
  flagReason: z.enum(["clock_drift"]),
  status: z.enum(["pending", "accepted", "rejected"]),
  resolvedBy: z.string().nullable(),
  resolvedByName: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  resolutionNote: z.string().nullable(),
  createdAt: z.string().min(1),
});
export type FlaggedScanRecord = z.infer<typeof FlaggedScanRecordSchema>;

export const FlaggedScanListResponseSchema = z.object({
  items: z.array(FlaggedScanRecordSchema),
});
export type FlaggedScanListResponse = z.infer<typeof FlaggedScanListResponseSchema>;

export const ResolveFlaggedScanInputSchema = z
  .object({
    decision: z.enum(["accept", "reject"]),
    note: z.string().trim().max(255, "Catatan maksimal 255 karakter.").optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "reject") {
      const trimmed = (value.note ?? "").trim();
      if (trimmed.length < 5) {
        ctx.addIssue({
          code: "custom",
          path: ["note"],
          message: "Alasan penolakan minimal 5 karakter.",
        });
      }
    }
  });
export type ResolveFlaggedScanInput = z.infer<typeof ResolveFlaggedScanInputSchema>;

/**
 * D-82 (ABS-32) + BR-KOR-07: Single/bulk unrecorded absence schema.
 * Worker rejects excused/sick with 422 directing staff to /leaves.
 */
export const ABSENCE_RECORD_STATUSES = ["excused", "sick", "absent"] as const;
export const AbsenceRecordStatusSchema = z.enum(ABSENCE_RECORD_STATUSES);
export type AbsenceRecordStatus = z.infer<typeof AbsenceRecordStatusSchema>;

export const AttendanceAbsenceInputSchema = z.object({
  status: AbsenceRecordStatusSchema,
  reason: AttendanceCorrectionReasonSchema,
});
export type AttendanceAbsenceInput = z.infer<typeof AttendanceAbsenceInputSchema>;

export const AttendanceBulkAbsenceInputSchema = z.object({
  studentIds: z.array(z.string().min(1)).min(1, "Pilih minimal satu siswa.").max(100),
  status: AbsenceRecordStatusSchema,
  reason: AttendanceCorrectionReasonSchema,
});
export type AttendanceBulkAbsenceInput = z.infer<typeof AttendanceBulkAbsenceInputSchema>;

export const AttendanceChangeSnapshotSchema = z.object({
  status: AttendanceStatusSchema.nullable(),
  arrivalTime: TimeHHmmSchema.nullable(),
  source: AttendanceSourceSchema.nullable(),
  reason: z.string().nullable(),
});
export type AttendanceChangeSnapshot = z.infer<typeof AttendanceChangeSnapshotSchema>;

export const AttendanceChangeRecordSchema = z.object({
  id: z.string().min(1),
  dateKey: DateKeySchema,
  studentId: z.string().min(1),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  changedAt: z.string().min(1),
  reason: AttendanceCorrectionReasonSchema,
  before: AttendanceChangeSnapshotSchema,
  after: AttendanceChangeSnapshotSchema,
});
export type AttendanceChangeRecord = z.infer<typeof AttendanceChangeRecordSchema>;

export const AttendanceCorrectionResultSchema = z.object({
  entry: AttendanceEntryRecordSchema,
  change: AttendanceChangeRecordSchema,
  leavePrecedenceWarning: z.string().nullable().optional(),
});
export type AttendanceCorrectionResult = z.infer<typeof AttendanceCorrectionResultSchema>;

export const AttendanceBulkAbsenceResultSchema = z.object({
  recorded: z.array(AttendanceCorrectionResultSchema),
  skippedAlreadyRecorded: z.array(z.string()),
});
export type AttendanceBulkAbsenceResult = z.infer<typeof AttendanceBulkAbsenceResultSchema>;

export const ATTENDANCE_CORRECTION_ERROR_CODES = [
  "FORBIDDEN",
  "NOT_FOUND",
  "UNCHANGED",
  "INVALID_DATE",
  "ALREADY_RECORDED",
  "NOT_SCHOOL_DAY",
  "SCOPED_HOLIDAY",
  "FUTURE_DATE",
  "USE_LEAVE_WORKFLOW",
  "INVALID_STATE",
] as const;
export const AttendanceCorrectionErrorCodeSchema = z.enum(ATTENDANCE_CORRECTION_ERROR_CODES);
export type AttendanceCorrectionErrorCode = z.infer<typeof AttendanceCorrectionErrorCodeSchema>;
