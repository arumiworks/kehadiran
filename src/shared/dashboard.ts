import { z } from "zod";
import { AttendanceClosedReasonTypeSchema, AttendanceVisibleClassSchema } from "./attendance.ts";
import { SchoolDayKindSchema } from "./calendar.ts";
import { WeekdaySchema } from "./domain.ts";
import { AcademicYearSchema, DateKeySchema, TimeHHmmSchema } from "./schemas.ts";

/** 10:00 UTC = 17:00 WIB (Asia/Jakarta) daily summary job. */
export const SUMMARY_CRON_UTC = "0 10 * * *";

/** Every 5 min during 07:00–17:55 WIB (00:00–10:55 UTC) arrival-close finalizer (ADP-P4). */
export const ARRIVAL_CLOSE_CRON_UTC = "*/5 0-10 * * *";

export const DASHBOARD_STATUS_COLORS = {
  present: "#198038",
  late: "#ba4e00",
  excused: "#00539a",
  sick: "#8a3ffc",
  dispensasi: "#0f766e",
  absent: "#da1e28",
  unrecorded: "#6f6f6f",
} as const;

export const DailySummaryClassBucketSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
  activeStudents: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative().optional(),
  absent: z.number().int().nonnegative(),
  unrecorded: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
});
export type DailySummaryClassBucket = z.infer<typeof DailySummaryClassBucketSchema>;

export const DailyArrivalBucketSchema = z.object({
  startHHmm: TimeHHmmSchema,
  endHHmm: TimeHHmmSchema,
  label: z.string().min(1),
  count: z.number().int().nonnegative(),
  isLateBucket: z.boolean(),
});
export type DailyArrivalBucket = z.infer<typeof DailyArrivalBucketSchema>;

export const DailyAttendanceSummaryDocSchema = z.object({
  dateKey: DateKeySchema,
  academicYear: AcademicYearSchema,
  isSchoolDay: z.boolean(),
  closedReasonType: AttendanceClosedReasonTypeSchema.nullable(),
  holidayName: z.string().nullable(),
  holidayKind: SchoolDayKindSchema.nullable(),
  lateThresholdTime: TimeHHmmSchema,
  classes: z.array(DailySummaryClassBucketSchema),
  arrivalBuckets: z.array(DailyArrivalBucketSchema),
  arrivalBucketsByClass: z.record(z.string(), z.array(DailyArrivalBucketSchema)).optional(),
  scopedClosedClasses: z.record(z.string(), z.string()).optional(),
  dispensasi: z.number().int().nonnegative().optional(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
  isFinal: z.boolean().optional(),
  generatedAt: z.string().min(1),
});
export type DailyAttendanceSummaryDoc = z.infer<typeof DailyAttendanceSummaryDocSchema>;

export const DashboardScopeSchema = z.enum(["school", "homeroom", "duty"]);
export type DashboardScope = z.infer<typeof DashboardScopeSchema>;

export const DashboardTodayOverviewSchema = z.object({
  activeStudents: z.number().int().nonnegative(),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative().optional(),
  absent: z.number().int().nonnegative(),
  unrecorded: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
  attendanceCount: z.number().int().nonnegative().optional(),
  attendancePercent: z.number().min(0).max(100).nullable().optional(),
  arrivedCount: z.number().int().nonnegative(),
  arrivedPercent: z.number().min(0).max(100),
});
export type DashboardTodayOverview = z.infer<typeof DashboardTodayOverviewSchema>;

export const DashboardTrendPointSchema = z.object({
  dateKey: DateKeySchema,
  label: z.string().min(1),
  arrivedCount: z.number().int().nonnegative(),
  activeStudents: z.number().int().nonnegative(),
  arrivedPercent: z.number().min(0).max(100),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  excused: z.number().int().nonnegative(),
  sick: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative().optional(),
  absent: z.number().int().nonnegative(),
  unrecorded: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative().optional(),
  effectiveSchoolStudents: z.number().int().nonnegative().optional(),
  attendanceCount: z.number().int().nonnegative().optional(),
  attendancePercent: z.number().min(0).max(100).nullable().optional(),
});
export type DashboardTrendPoint = z.infer<typeof DashboardTrendPointSchema>;

export const DashboardResponseSchema = z.object({
  scope: DashboardScopeSchema,
  todayDateKey: DateKeySchema,
  todayWeekday: WeekdaySchema,
  academicYear: AcademicYearSchema,
  lateThresholdTime: TimeHHmmSchema,
  closeScanTime: TimeHHmmSchema.optional(),
  isSchoolDay: z.boolean(),
  isFinal: z.boolean().optional(),
  todayNotFinalNotice: z.string().nullable().optional(),
  closedReasonType: AttendanceClosedReasonTypeSchema.nullable(),
  holidayName: z.string().nullable(),
  selectedClassId: z.string().nullable(),
  visibleClasses: z.array(AttendanceVisibleClassSchema),
  today: DashboardTodayOverviewSchema,
  classesToday: z.array(DailySummaryClassBucketSchema),
  trend30Days: z.array(DashboardTrendPointSchema),
  arrivalHistogram: z.array(DailyArrivalBucketSchema),
  hasAnyRecords: z.boolean(),
  /** Past school days left out of the trend because their summary is not rebuilt yet. */
  trendPendingDays: z.number().int().positive().optional(),
  trendUnavailable: z.boolean().optional(),
});
export type DashboardResponse = z.infer<typeof DashboardResponseSchema>;
