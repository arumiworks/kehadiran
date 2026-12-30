import { z } from "zod";
import {
  ATTENDANCE_REJECTION_CODES,
  AttendanceClosedReasonTypeSchema,
  AttendanceEntryRecordSchema,
  AttendanceRecordOutcomeSchema,
} from "./attendance.ts";
import { ScopedHolidayItemSchema } from "./calendar.ts";
import {
  AttendanceSourceSchema,
  AttendanceStatusSchema,
  NisnSchema,
  SchoolGradeSchema,
  WeekdaySchema,
} from "./domain.ts";
import { MAX_LATE_TOLERANCE_MINUTES, ScheduleSourceSchema } from "./schedule.ts";
import { AcademicYearSchema, DateKeySchema, TimeHHmmSchema } from "./schemas.ts";

export const ATTENDANCE_BATCH_MAX_ITEMS = 25;
export const DEVICE_FUTURE_TOLERANCE_MS = 60_000;

export const AttendanceRosterStudentSchema = z.object({
  id: z.string().min(1),
  nisn: NisnSchema,
  name: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable().optional(),
  recordedStatus: AttendanceStatusSchema.nullable(),
  recordedArrivalTime: TimeHHmmSchema.nullable(),
  recordedSource: AttendanceSourceSchema.nullable(),
});
export type AttendanceRosterStudent = z.infer<typeof AttendanceRosterStudentSchema>;

/**
 * A new scan may replace only an ABS-32 absence: source `correction` and no arrival time.
 * Any other existing status, including a homeroom correction that already has an arrival time,
 * stays as the record for the day.
 */
export function rosterArrivalIsAlreadyFinal<
  T extends Pick<
    AttendanceRosterStudent,
    "recordedStatus" | "recordedSource" | "recordedArrivalTime"
  >,
>(
  student: T,
): student is T & {
  recordedStatus: NonNullable<AttendanceRosterStudent["recordedStatus"]>;
} {
  if (student.recordedStatus === null) {
    return false;
  }
  return !(student.recordedSource === "correction" && student.recordedArrivalTime === null);
}

export const AttendanceRosterResponseSchema = z.object({
  dateKey: DateKeySchema,
  weekday: WeekdaySchema,
  serverNowIso: z.string().min(1),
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
  students: z.array(AttendanceRosterStudentSchema),
});
export type AttendanceRosterResponse = z.infer<typeof AttendanceRosterResponseSchema>;

export const BatchScanItemSchema = z
  .object({
    clientId: z.string().min(1).max(120),
    nisn: NisnSchema,
    source: z.enum(["qr_scan", "manual"]),
    reason: z.string().trim().max(300).nullable(),
    scannedAtIso: z.string().min(1),
    schoolDateKey: DateKeySchema,
  })
  .superRefine((value, ctx) => {
    if (value.source === "manual") {
      const trimmed = value.reason?.trim() ?? "";
      if (trimmed.length < 3) {
        ctx.addIssue({
          code: "custom",
          path: ["reason"],
          message: "Alasan pencatatan manual minimal 3 karakter.",
        });
      } else if (trimmed.length > 300) {
        ctx.addIssue({
          code: "custom",
          path: ["reason"],
          message: "Alasan pencatatan manual maksimal 300 karakter.",
        });
      }
    }
  });
export type BatchScanItem = z.infer<typeof BatchScanItemSchema>;

export const BatchScanRequestSchema = z.object({
  items: z.array(BatchScanItemSchema).min(1).max(ATTENDANCE_BATCH_MAX_ITEMS),
});
export type BatchScanRequest = z.infer<typeof BatchScanRequestSchema>;

export const BATCH_SCAN_ERROR_CODES = [
  ...ATTENDANCE_REJECTION_CODES,
  "FUTURE_TIME",
  "WRONG_SCHOOL_DATE",
  "INVALID_REASON",
] as const;
export const BatchScanErrorCodeSchema = z.enum(BATCH_SCAN_ERROR_CODES);
export type BatchScanErrorCode = z.infer<typeof BatchScanErrorCodeSchema>;

export const BatchScanItemResultSchema = z.discriminatedUnion("ok", [
  z.object({
    clientId: z.string().min(1),
    ok: z.literal(true),
    outcome: AttendanceRecordOutcomeSchema,
    entry: AttendanceEntryRecordSchema,
  }),
  z.object({
    clientId: z.string().min(1),
    ok: z.literal(false),
    code: BatchScanErrorCodeSchema,
    message: z.string(),
  }),
]);
export type BatchScanItemResult = z.infer<typeof BatchScanItemResultSchema>;

export const BatchScanResponseSchema = z.object({
  serverNowIso: z.string().min(1),
  dateKey: DateKeySchema,
  results: z.array(BatchScanItemResultSchema),
});
export type BatchScanResponse = z.infer<typeof BatchScanResponseSchema>;

/**
 * Estimates clock skew between the device and server using midpoint RTT correction.
 */
export function computeClockOffsetMs(
  serverNowIso: string,
  requestStartMs: number,
  responseEndMs: number,
): number {
  const serverMs = Date.parse(serverNowIso);
  if (
    !Number.isFinite(serverMs) ||
    !Number.isFinite(requestStartMs) ||
    !Number.isFinite(responseEndMs)
  ) {
    return 0;
  }
  return serverMs - (requestStartMs + responseEndMs) / 2;
}

export function computeCorrectedDate(nowMs: number, clockOffsetMs: number): Date {
  return new Date(nowMs + clockOffsetMs);
}
