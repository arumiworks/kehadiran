import { z } from "zod";
import { AttendanceVisibleClassSchema } from "./attendance.ts";
import { ClosedDaySummarySchema } from "./calendar.ts";
import { AttendanceSourceSchema, AttendanceStatusSchema, WeekdaySchema } from "./domain.ts";
import { ListLimitQuerySchema } from "./exports.ts";
import { AcademicYearSchema, DateKeySchema, TimeHHmmSchema } from "./schemas.ts";
import { SortDirectionSchema } from "./students.ts";

export const REPORTS_ACCESS_ROLES = [
  "headmaster",
  "vice_headmaster",
  "counselor",
  "tu",
  "homeroom_teacher",
  "admin",
] as const;

export const REPORT_MAX_RANGE_DAYS = 31;
export const STUDENT_HISTORY_MAX_RANGE_DAYS = 185;

/**
 * Half-up rounding for non-negative and general real numbers (`87.5 -> 88`, `87.4 -> 87`).
 */
export function roundHalfUp(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.floor(value + 0.5);
}

/**
 * Effective attendance numerator per D-109 (`Hadir + Terlambat + Dispensasi`).
 */
export function computeEffectiveAttendanceCount(counts: {
  present: number;
  late: number;
  dispensasi?: number;
}): number {
  return (counts.present ?? 0) + (counts.late ?? 0) + (counts.dispensasi ?? 0);
}

/**
 * Total absences per D-109 / BR-REK-01 (`Izin + Sakit + Alfa`). `Dispensasi` is excluded.
 */
export function computeAbsenceTotal(counts: {
  excused: number;
  sick: number;
  absent: number;
}): number {
  return (counts.excused ?? 0) + (counts.sick ?? 0) + (counts.absent ?? 0);
}

/**
 * Exact integer half-up percentage `roundHalfUp(((present + late + dispensasi) / effectiveSchoolDays) * 100)`.
 * Uses integer arithmetic to avoid IEEE-754 drift at half boundaries (`87.5% -> 88`, `87.4% -> 87`).
 * Returns `null` when `effectiveSchoolDays <= 0`.
 */
export function computeAttendancePercent(
  counts: { present: number; late: number; dispensasi?: number },
  effectiveSchoolDays: number,
): number | null {
  if (!Number.isFinite(effectiveSchoolDays) || effectiveSchoolDays <= 0) {
    return null;
  }
  const denom = Math.trunc(effectiveSchoolDays);
  const attended = Math.max(0, Math.trunc(computeEffectiveAttendanceCount(counts)));
  const clamped = Math.min(attended, denom);
  return Math.floor((clamped * 200 + denom) / (2 * denom));
}

export function resolveIndonesianTzSuffix(timezone: string): string {
  if (timezone === "Asia/Jakarta") {
    return "WIB";
  }
  if (timezone === "Asia/Makassar") {
    return "WITA";
  }
  if (timezone === "Asia/Jayapura") {
    return "WIT";
  }
  return "";
}

/**
 * Plain Indonesian notice per BR-REK-03 when today's attendance has not closed yet.
 */
export function formatTodayNotFinalNotice(timeHHmm: string, timezone = "Asia/Jakarta"): string {
  const formattedTime = timeHHmm.replace(":", ".");
  const suffix = resolveIndonesianTzSuffix(timezone);
  return suffix
    ? `Data hari ini belum final (pukul ${formattedTime} ${suffix})`
    : `Data hari ini belum final (pukul ${formattedTime})`;
}

export const HomeroomSignerSchema = z.object({
  name: z.string().min(1),
  nip: z.string().nullable(),
});
export type HomeroomSigner = z.infer<typeof HomeroomSignerSchema>;

export const ATTENDANCE_REPORT_SORT_FIELDS = [
  "dateKey",
  "className",
  "present",
  "late",
  "excused",
  "sick",
  "dispensasi",
  "absent",
  "unrecorded",
] as const;
export const AttendanceReportSortFieldSchema = z.enum(ATTENDANCE_REPORT_SORT_FIELDS);
export type AttendanceReportSortField = z.infer<typeof AttendanceReportSortFieldSchema>;

export const AttendanceReportQuerySchema = z.object({
  dateKey: DateKeySchema.optional(),
  fromDate: DateKeySchema.optional(),
  toDate: DateKeySchema.optional(),
  classId: z.string().trim().max(120).optional(),
  sort: AttendanceReportSortFieldSchema.optional(),
  dir: SortDirectionSchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type AttendanceReportQuery = z.infer<typeof AttendanceReportQuerySchema>;

export const AttendanceReportRowSchema = z.object({
  dateKey: DateKeySchema,
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: z.number().int().nullable().optional(),
  homeroomTeacherName: z.string().nullable().optional(),
  activeStudentCount: z.number().int().nonnegative().optional(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative().default(0),
  absent: z.number().int().nonnegative(),
  unrecorded: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
  absences: z.number().int().nonnegative().optional(),
  attendancePercent: z.number().int().min(0).max(100).nullable().optional(),
  recordedCount: z.number().int().nonnegative(),
  totalArrivals: z.number().int().nonnegative(),
});
export type AttendanceReportRow = z.infer<typeof AttendanceReportRowSchema>;

export const AttendanceReportTotalsSchema = z.object({
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative().default(0),
  absent: z.number().int().nonnegative(),
  unrecorded: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
  absences: z.number().int().nonnegative().optional(),
  attendancePercent: z.number().int().min(0).max(100).nullable().optional(),
  recordedCount: z.number().int().nonnegative(),
  totalArrivals: z.number().int().nonnegative(),
});
export type AttendanceReportTotals = z.infer<typeof AttendanceReportTotalsSchema>;

export const AttendanceReportResponseSchema = z.object({
  fromDate: DateKeySchema,
  toDate: DateKeySchema,
  academicYear: AcademicYearSchema,
  rows: z.array(AttendanceReportRowSchema),
  nextCursor: z.string().nullable(),
  filteredCount: z.number().int().nonnegative(),
  totals: AttendanceReportTotalsSchema,
  visibleClasses: z.array(AttendanceVisibleClassSchema),
  closedDays: z.array(ClosedDaySummarySchema).optional(),
  isFinal: z.boolean().optional(),
  todayNotFinalNotice: z.string().nullable().optional(),
  schoolCity: z.string().nullable().optional(),
  homeroomSigner: HomeroomSignerSchema.nullable().optional(),
  scopedClosedReason: z.string().nullable().optional(),
});
export type AttendanceReportResponse = z.infer<typeof AttendanceReportResponseSchema>;

export const SEMESTER_KINDS = ["odd", "even"] as const;
export const SemesterKindSchema = z.enum(SEMESTER_KINDS);
export type SemesterKind = z.infer<typeof SemesterKindSchema>;

export const SEMESTER_LABELS: Record<SemesterKind, string> = {
  odd: "Ganjil",
  even: "Genap",
};

export const SemesterSchoolYearOptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  isActive: z.boolean(),
  oddSemesterStart: DateKeySchema,
  oddSemesterEnd: DateKeySchema,
  evenSemesterStart: DateKeySchema,
  evenSemesterEnd: DateKeySchema,
});
export type SemesterSchoolYearOption = z.infer<typeof SemesterSchoolYearOptionSchema>;

export const SemesterRecapQuerySchema = z.object({
  schoolYearId: z.string().trim().max(80).optional(),
  semester: SemesterKindSchema.optional(),
  classId: z.string().trim().max(120).optional(),
});
export type SemesterRecapQuery = z.infer<typeof SemesterRecapQuerySchema>;

export const SemesterRecapRowSchema = z.object({
  studentId: z.string().min(1),
  nisn: z.string(),
  nis: z.string().nullable(),
  studentName: z.string().min(1),
  sick: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative(),
  effectiveSchoolDays: z.number().int().nonnegative(),
  absences: z.number().int().nonnegative(),
  attendancePercent: z.number().int().min(0).max(100).nullable(),
  previousClassNames: z.array(z.string()),
  note: z.string(),
});
export type SemesterRecapRow = z.infer<typeof SemesterRecapRowSchema>;

export const SemesterRecapTotalsSchema = z.object({
  sick: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative(),
  effectiveSchoolDays: z.number().int().nonnegative(),
  absences: z.number().int().nonnegative(),
  attendancePercent: z.number().int().min(0).max(100).nullable(),
});
export type SemesterRecapTotals = z.infer<typeof SemesterRecapTotalsSchema>;

export const SemesterRecapResponseSchema = z.object({
  schoolYears: z.array(SemesterSchoolYearOptionSchema),
  selectedSchoolYearId: z.string().min(1),
  academicYear: AcademicYearSchema,
  semester: SemesterKindSchema,
  semesterLabel: z.string().min(1),
  fromDate: DateKeySchema,
  toDate: DateKeySchema,
  semesterEndDate: DateKeySchema,
  isOngoing: z.boolean(),
  ongoingNotice: z.string().nullable(),
  isFinal: z.boolean(),
  todayNotFinalNotice: z.string().nullable(),
  selectedClassId: z.string().nullable(),
  selectedClassName: z.string().nullable(),
  visibleClasses: z.array(AttendanceVisibleClassSchema),
  homeroomSigner: HomeroomSignerSchema.nullable(),
  schoolCity: z.string().nullable(),
  rows: z.array(SemesterRecapRowSchema),
  totals: SemesterRecapTotalsSchema,
  closedDaysCount: z.number().int().nonnegative(),
});
export type SemesterRecapResponse = z.infer<typeof SemesterRecapResponseSchema>;

export const StudentHistoryQuerySchema = z.object({
  fromDate: DateKeySchema.optional(),
  toDate: DateKeySchema.optional(),
});
export type StudentHistoryQuery = z.infer<typeof StudentHistoryQuerySchema>;

export const StudentHistoryStatusSchema = z.union([
  AttendanceStatusSchema,
  z.literal("belum_hadir"),
]);
export type StudentHistoryStatus = z.infer<typeof StudentHistoryStatusSchema>;

export const StudentHistorySourceSchema = z.union([
  AttendanceSourceSchema,
  z.literal("belum_hadir"),
]);
export type StudentHistorySource = z.infer<typeof StudentHistorySourceSchema>;

export const StudentHistoryDayRowSchema = z.object({
  dateKey: DateKeySchema,
  weekday: WeekdaySchema,
  classId: z.string().min(1),
  className: z.string().min(1),
  status: StudentHistoryStatusSchema,
  arrivalTime: TimeHHmmSchema.nullable(),
  source: StudentHistorySourceSchema,
  leaveSummary: z.string().nullable(),
  correctionSummary: z.string().nullable(),
  reason: z.string().nullable(),
  hasLeaveScanConflict: z.boolean(),
});
export type StudentHistoryDayRow = z.infer<typeof StudentHistoryDayRowSchema>;

export const StudentHistoryTotalsSchema = z.object({
  effectiveSchoolDays: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative(),
  absences: z.number().int().nonnegative(),
  attendancePercent: z.number().int().min(0).max(100).nullable(),
});
export type StudentHistoryTotals = z.infer<typeof StudentHistoryTotalsSchema>;

export const StudentHistoryResponseSchema = z.object({
  student: z.object({
    id: z.string().min(1),
    nisn: z.string(),
    nis: z.string().nullable(),
    name: z.string().min(1),
    classId: z.string().min(1),
    className: z.string().min(1),
    active: z.boolean(),
  }),
  fromDate: DateKeySchema,
  toDate: DateKeySchema,
  isFinal: z.boolean(),
  todayNotFinalNotice: z.string().nullable(),
  homeroomSigner: HomeroomSignerSchema.nullable(),
  schoolCity: z.string().nullable(),
  totals: StudentHistoryTotalsSchema,
  rows: z.array(StudentHistoryDayRowSchema),
  closedDays: z.array(ClosedDaySummarySchema),
});
export type StudentHistoryResponse = z.infer<typeof StudentHistoryResponseSchema>;
