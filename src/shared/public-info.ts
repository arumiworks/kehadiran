import { z } from "zod";
import { SchoolGradeSchema, WeekdaySchema } from "./domain.ts";
import { AcademicYearSchema, DateKeySchema, TimeHHmmSchema } from "./schemas.ts";

export const CLASS_SCHEDULE_DAYS = [1, 2, 3, 4, 5, 6] as const;
export const ClassScheduleDaySchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
export type ClassScheduleDay = z.infer<typeof ClassScheduleDaySchema>;

export const CLASS_SCHEDULE_DAY_LABELS: Record<ClassScheduleDay, string> = {
  1: "Senin",
  2: "Selasa",
  3: "Rabu",
  4: "Kamis",
  5: "Jumat",
  6: "Sabtu",
};

export const MAX_ANNOUNCEMENT_TITLE = 160;
export const MAX_ANNOUNCEMENT_BODY = 4000;
export const MAX_SUBJECT_CODE = 24;
export const MAX_SUBJECT_NAME = 100;
export const MAX_CLASS_SCHEDULE_SLOTS = 96;
export const MAX_CLASS_SCHEDULE_PERIOD = 16;

export const PUBLIC_RATE_LIMIT_MAX_REQUESTS = 300;
export const PUBLIC_RATE_LIMIT_WINDOW_MS = 60_000;
export const PUBLIC_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

export const FORBIDDEN_PUBLIC_PII_KEYS = [
  "nisn",
  "nis",
  "fullName",
  "studentName",
  "parentWhatsapp",
  "parentName",
  "address",
  "photoUpdatedAt",
  "allowedGoogleEmail",
  "leaveDescription",
  "description",
  "reason",
  "nip",
  "username",
  "actorUid",
  "createdBy",
] as const;

const OptionalDateKeyInputSchema = z
  .union([z.null(), z.literal(""), DateKeySchema])
  .transform((value) => (value === null || value === "" ? null : value));

const OptionalTeacherNameInputSchema = z
  .union([z.null(), z.string().trim().max(120, "Nama guru maksimal 120 karakter.")])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

function validatePublishWindow(
  data: { publishStartAt?: string | null; publishEndAt?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (data.publishStartAt && data.publishEndAt && data.publishStartAt > data.publishEndAt) {
    ctx.addIssue({
      code: "custom",
      path: ["publishEndAt"],
      message: "Tanggal akhir tayang harus sama atau setelah tanggal mulai tayang.",
    });
  }
}

export const AnnouncementRecordSchema = z.object({
  id: z.string().min(1),
  title: z
    .string()
    .trim()
    .min(3, "Judul pengumuman minimal 3 karakter.")
    .max(MAX_ANNOUNCEMENT_TITLE, `Judul pengumuman maksimal ${MAX_ANNOUNCEMENT_TITLE} karakter.`),
  body: z
    .string()
    .trim()
    .min(5, "Isi pengumuman minimal 5 karakter.")
    .max(MAX_ANNOUNCEMENT_BODY, `Isi pengumuman maksimal ${MAX_ANNOUNCEMENT_BODY} karakter.`),
  isPublished: z.boolean(),
  publishStartAt: DateKeySchema.nullable(),
  publishEndAt: DateKeySchema.nullable(),
  createdBy: z.string().min(1),
  createdByName: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type AnnouncementRecord = z.infer<typeof AnnouncementRecordSchema>;

export const CreateAnnouncementInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Judul pengumuman minimal 3 karakter.")
      .max(MAX_ANNOUNCEMENT_TITLE, `Judul pengumuman maksimal ${MAX_ANNOUNCEMENT_TITLE} karakter.`),
    body: z
      .string()
      .trim()
      .min(5, "Isi pengumuman minimal 5 karakter.")
      .max(MAX_ANNOUNCEMENT_BODY, `Isi pengumuman maksimal ${MAX_ANNOUNCEMENT_BODY} karakter.`),
    isPublished: z.boolean().default(true),
    publishStartAt: OptionalDateKeyInputSchema.optional().default(null),
    publishEndAt: OptionalDateKeyInputSchema.optional().default(null),
  })
  .superRefine(validatePublishWindow);
export type CreateAnnouncementInput = z.infer<typeof CreateAnnouncementInputSchema>;

export const UpdateAnnouncementInputSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(3, "Judul pengumuman minimal 3 karakter.")
      .max(MAX_ANNOUNCEMENT_TITLE, `Judul pengumuman maksimal ${MAX_ANNOUNCEMENT_TITLE} karakter.`)
      .optional(),
    body: z
      .string()
      .trim()
      .min(5, "Isi pengumuman minimal 5 karakter.")
      .max(MAX_ANNOUNCEMENT_BODY, `Isi pengumuman maksimal ${MAX_ANNOUNCEMENT_BODY} karakter.`)
      .optional(),
    isPublished: z.boolean().optional(),
    publishStartAt: OptionalDateKeyInputSchema.optional(),
    publishEndAt: OptionalDateKeyInputSchema.optional(),
  })
  .superRefine(validatePublishWindow);
export type UpdateAnnouncementInput = z.infer<typeof UpdateAnnouncementInputSchema>;

export function isAnnouncementActiveForDate(
  record: Pick<AnnouncementRecord, "isPublished" | "publishStartAt" | "publishEndAt">,
  todayDateKey: string,
  nowIso?: string,
): boolean {
  if (!record.isPublished) {
    return false;
  }

  const start = record.publishStartAt?.trim() ?? "";
  if (start.length > 0) {
    const compareValue = start.length === 10 ? todayDateKey : (nowIso ?? todayDateKey);
    if (compareValue < start) {
      return false;
    }
  }

  const end = record.publishEndAt?.trim() ?? "";
  if (end.length > 0) {
    const compareValue = end.length === 10 ? todayDateKey : (nowIso ?? todayDateKey);
    if (compareValue > end) {
      return false;
    }
  }

  return true;
}

export function splitAnnouncementParagraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

export const SubjectCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, "Kode mata pelajaran minimal 2 karakter.")
  .max(MAX_SUBJECT_CODE, `Kode mata pelajaran maksimal ${MAX_SUBJECT_CODE} karakter.`)
  .regex(
    /^[A-Z0-9._-]+$/,
    "Kode mata pelajaran hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.",
  );

export const SubjectRecordSchema = z.object({
  id: z.string().min(1),
  code: SubjectCodeSchema,
  name: z
    .string()
    .trim()
    .min(2, "Nama mata pelajaran minimal 2 karakter.")
    .max(MAX_SUBJECT_NAME, `Nama mata pelajaran maksimal ${MAX_SUBJECT_NAME} karakter.`),
  active: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type SubjectRecord = z.infer<typeof SubjectRecordSchema>;

export const CreateSubjectInputSchema = z.object({
  code: SubjectCodeSchema,
  name: z
    .string()
    .trim()
    .min(2, "Nama mata pelajaran minimal 2 karakter.")
    .max(MAX_SUBJECT_NAME, `Nama mata pelajaran maksimal ${MAX_SUBJECT_NAME} karakter.`),
  active: z.boolean().default(true),
});
export type CreateSubjectInput = z.infer<typeof CreateSubjectInputSchema>;

export const UpdateSubjectInputSchema = z.object({
  code: SubjectCodeSchema.optional(),
  name: z
    .string()
    .trim()
    .min(2, "Nama mata pelajaran minimal 2 karakter.")
    .max(MAX_SUBJECT_NAME, `Nama mata pelajaran maksimal ${MAX_SUBJECT_NAME} karakter.`)
    .optional(),
  active: z.boolean().optional(),
});
export type UpdateSubjectInput = z.infer<typeof UpdateSubjectInputSchema>;

export const ClassScheduleSlotSchema = z.object({
  dayOfWeek: ClassScheduleDaySchema,
  period: z
    .number()
    .int("Jam ke harus berupa bilangan bulat.")
    .min(1, "Jam ke minimal 1.")
    .max(MAX_CLASS_SCHEDULE_PERIOD, `Jam ke maksimal ${MAX_CLASS_SCHEDULE_PERIOD}.`),
  startTime: TimeHHmmSchema,
  endTime: TimeHHmmSchema,
  subjectId: z.string().trim().min(1, "Pilih mata pelajaran."),
  subjectCode: z.string().trim().optional(),
  subjectName: z.string().trim().min(1),
  teacherName: z.string().nullable(),
});
export type ClassScheduleSlot = z.infer<typeof ClassScheduleSlotSchema>;

export const ClassScheduleSlotInputSchema = z.object({
  dayOfWeek: ClassScheduleDaySchema,
  period: z
    .number()
    .int("Jam ke harus berupa bilangan bulat.")
    .min(1, "Jam ke minimal 1.")
    .max(MAX_CLASS_SCHEDULE_PERIOD, `Jam ke maksimal ${MAX_CLASS_SCHEDULE_PERIOD}.`),
  startTime: TimeHHmmSchema,
  endTime: TimeHHmmSchema,
  subjectId: z.string().trim().min(1, "Pilih mata pelajaran."),
  teacherName: OptionalTeacherNameInputSchema.optional().default(null),
});
export type ClassScheduleSlotInput = z.infer<typeof ClassScheduleSlotInputSchema>;

export function sortClassScheduleSlots<
  T extends Pick<ClassScheduleSlotInput, "dayOfWeek" | "period" | "startTime">,
>(slots: readonly T[]): T[] {
  return [...slots].sort((left, right) => {
    if (left.dayOfWeek !== right.dayOfWeek) {
      return left.dayOfWeek - right.dayOfWeek;
    }
    if (left.period !== right.period) {
      return left.period - right.period;
    }
    return left.startTime.localeCompare(right.startTime);
  });
}

export const UpsertClassScheduleInputSchema = z
  .object({
    slots: z
      .array(ClassScheduleSlotInputSchema)
      .max(MAX_CLASS_SCHEDULE_SLOTS, `Maksimal ${MAX_CLASS_SCHEDULE_SLOTS} sesi per kelas.`),
  })
  .superRefine((data, ctx) => {
    const seenPeriods = new Set<string>();
    const slotsByDay = new Map<
      ClassScheduleDay,
      Array<{ index: number; startTime: string; endTime: string }>
    >();

    data.slots.forEach((slot, index) => {
      if (slot.startTime >= slot.endTime) {
        ctx.addIssue({
          code: "custom",
          path: ["slots", index, "endTime"],
          message: "Jam selesai harus setelah jam mulai.",
        });
      }

      const periodKey = `${slot.dayOfWeek}:${slot.period}`;
      if (seenPeriods.has(periodKey)) {
        ctx.addIssue({
          code: "custom",
          path: ["slots", index, "period"],
          message: "Jam ke pada hari yang sama tidak boleh ganda.",
        });
      } else {
        seenPeriods.add(periodKey);
      }

      const dayBucket = slotsByDay.get(slot.dayOfWeek) ?? [];
      dayBucket.push({ index, startTime: slot.startTime, endTime: slot.endTime });
      slotsByDay.set(slot.dayOfWeek, dayBucket);
    });

    for (const daySlots of slotsByDay.values()) {
      const sorted = [...daySlots].sort((left, right) => {
        const byStart = left.startTime.localeCompare(right.startTime);
        return byStart !== 0 ? byStart : left.endTime.localeCompare(right.endTime);
      });
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        if (
          prev &&
          curr &&
          prev.startTime < prev.endTime &&
          curr.startTime < curr.endTime &&
          prev.endTime > curr.startTime
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["slots", curr.index, "startTime"],
            message: "Rentang jam pelajaran pada hari yang sama tidak boleh bertabrakan.",
          });
        }
      }
    }
  });
export type UpsertClassScheduleInput = z.infer<typeof UpsertClassScheduleInputSchema>;

export const ClassScheduleRecordSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
  schoolYear: AcademicYearSchema,
  slots: z.array(ClassScheduleSlotSchema),
  updatedBy: z.string().min(1),
  updatedByName: z.string().optional(),
  updatedAt: z.string(),
});
export type ClassScheduleRecord = z.infer<typeof ClassScheduleRecordSchema>;

export const PublicSchoolInfoSchema = z.object({
  schoolName: z.string().min(1),
  schoolAddress: z.string().nullable(),
  schoolCity: z.string().nullable(),
  academicYear: AcademicYearSchema,
  timezone: z.string().min(1),
  logoSquareUrl: z.string().nullable(),
  logoLandscapeUrl: z.string().nullable(),
  privacyNoticeText: z.string().min(1),
});
export type PublicSchoolInfo = z.infer<typeof PublicSchoolInfoSchema>;

export const PublicAnnouncementSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  publishStartAt: DateKeySchema.nullable(),
  publishEndAt: DateKeySchema.nullable(),
  updatedAt: z.string().min(1),
});
export type PublicAnnouncement = z.infer<typeof PublicAnnouncementSchema>;

export const PublicAttendanceCountsSchema = z.object({
  activeStudents: z.number().int().nonnegative(),
  hadir: z.number().int().nonnegative(),
  terlambat: z.number().int().nonnegative(),
  izin: z.number().int().nonnegative(),
  sakit: z.number().int().nonnegative(),
  dispensasi: z.number().int().nonnegative(),
  alfa: z.number().int().nonnegative(),
  belumHadir: z.number().int().nonnegative(),
  effectiveSchoolStudents: z.number().int().nonnegative(),
  attendancePercent: z.number().int().min(0).max(100).nullable(),
});
export type PublicAttendanceCounts = z.infer<typeof PublicAttendanceCountsSchema>;

export const PublicClassAttendanceCountSchema = PublicAttendanceCountsSchema.extend({
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
  isClosed: z.boolean(),
  closedReason: z.string().nullable(),
});
export type PublicClassAttendanceCount = z.infer<typeof PublicClassAttendanceCountSchema>;

export const PublicClosedReasonTypeSchema = z.enum(["holiday", "non_effective_day"]);

export const PublicTodayAttendanceSummarySchema = z.object({
  dateKey: DateKeySchema,
  weekday: WeekdaySchema,
  isSchoolDay: z.boolean(),
  closedReasonType: PublicClosedReasonTypeSchema.nullable(),
  closedReasonMessage: z.string().nullable(),
  holidayName: z.string().nullable(),
  isFinal: z.boolean(),
  todayNotFinalNotice: z.string().nullable(),
  openScanTime: TimeHHmmSchema,
  arrivalStartTime: TimeHHmmSchema,
  lateCutoff: TimeHHmmSchema,
  closeScanTime: TimeHHmmSchema,
  totals: PublicAttendanceCountsSchema,
  classes: z.array(PublicClassAttendanceCountSchema),
  generatedAt: z.string().min(1),
});
export type PublicTodayAttendanceSummary = z.infer<typeof PublicTodayAttendanceSummarySchema>;

export const PublicOverviewSchema = z.object({
  school: PublicSchoolInfoSchema,
  publicRecapEnabled: z.boolean(),
  announcements: z.array(PublicAnnouncementSchema),
  todayAttendance: PublicTodayAttendanceSummarySchema.nullable(),
});
export type PublicOverview = z.infer<typeof PublicOverviewSchema>;

export const PublicScheduleClassOptionSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
});
export type PublicScheduleClassOption = z.infer<typeof PublicScheduleClassOptionSchema>;

export const PublicScheduleSlotSchema = z.object({
  dayOfWeek: ClassScheduleDaySchema,
  period: z.number().int().min(1).max(MAX_CLASS_SCHEDULE_PERIOD),
  startTime: TimeHHmmSchema,
  endTime: TimeHHmmSchema,
  subjectCode: z.string(),
  subjectName: z.string().min(1),
  teacherName: z.string().nullable(),
});
export type PublicScheduleSlot = z.infer<typeof PublicScheduleSlotSchema>;

export const PublicClassScheduleSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
  schoolYear: AcademicYearSchema,
  slots: z.array(PublicScheduleSlotSchema),
  updatedAt: z.string().nullable(),
});
export type PublicClassSchedule = z.infer<typeof PublicClassScheduleSchema>;

export const PublicSchedulesResponseSchema = z.object({
  schoolName: z.string().min(1),
  academicYear: AcademicYearSchema,
  selectedClassId: z.string().nullable(),
  classes: z.array(PublicScheduleClassOptionSchema),
  schedule: PublicClassScheduleSchema.nullable(),
  schedules: z.array(PublicClassScheduleSchema),
});
export type PublicSchedulesResponse = z.infer<typeof PublicSchedulesResponseSchema>;

export const StaffClassSchedulesResponseSchema = z.object({
  academicYear: AcademicYearSchema,
  classes: z.array(PublicScheduleClassOptionSchema),
  selectedClassId: z.string().nullable(),
  schedule: ClassScheduleRecordSchema.nullable(),
  schedules: z.array(ClassScheduleRecordSchema),
});
export type StaffClassSchedulesResponse = z.infer<typeof StaffClassSchedulesResponseSchema>;
