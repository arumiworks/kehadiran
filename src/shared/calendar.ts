import { z } from "zod";
import rawKalenderJson from "./calendar/kalender.json" with { type: "json" };
import { WEEKDAY_LABELS, type Weekday } from "./domain.ts";

export const SCHOOL_DAY_TYPES = ["holiday", "open"] as const;
export const SchoolDayTypeSchema = z.enum(SCHOOL_DAY_TYPES);
export type SchoolDayType = z.infer<typeof SchoolDayTypeSchema>;

export const SCHOOL_DAY_KINDS = ["national", "joint_leave", "regional", "school"] as const;
export const SchoolDayKindSchema = z.enum(SCHOOL_DAY_KINDS);
export type SchoolDayKind = z.infer<typeof SchoolDayKindSchema>;

export const SCHOOL_DAY_SOURCES = ["kalender", "manual"] as const;
export const SchoolDaySourceSchema = z.enum(SCHOOL_DAY_SOURCES);
export type SchoolDaySource = z.infer<typeof SchoolDaySourceSchema>;

export const SCHOOL_DAY_KIND_LABELS: Record<SchoolDayKind, string> = {
  national: "Libur nasional",
  joint_leave: "Cuti bersama",
  regional: "Libur daerah",
  school: "Libur sekolah",
};

export const MAX_HOLIDAY_RANGE_DAYS = 62;

const JS_DAY_TO_WEEKDAY: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const CalendarDateKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Gunakan format tanggal YYYY-MM-DD.")
  .refine((value) => {
    const [yearRaw, monthRaw, dayRaw] = value.split("-");
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "Tanggal kalender tidak valid.");

const CalendarAcademicYearSchema = z
  .string()
  .trim()
  .regex(/^\d{4}\/\d{4}$/, "Gunakan format tahun ajaran YYYY/YYYY (contoh: 2026/2027).")
  .refine((value) => {
    const [startRaw, endRaw] = value.split("/");
    return Number(endRaw) === Number(startRaw) + 1;
  }, "Tahun akhir harus tepat 1 tahun setelah tahun awal.");

export const SchoolDayEntrySchema = z.object({
  date: CalendarDateKeySchema,
  name: z.string().trim().min(2).max(120),
  type: SchoolDayTypeSchema,
  kind: SchoolDayKindSchema,
  source: SchoolDaySourceSchema,
  groupId: z.string().nullable(),
  customized: z.boolean().optional(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});
export type SchoolDayEntry = z.infer<typeof SchoolDayEntrySchema>;

export const KalenderNationalEntrySchema = z.object({
  date: CalendarDateKeySchema,
  name: z.string().min(1),
  kind: z.enum(["national", "joint_leave"]),
  year: z.number().int(),
  estimate: z.boolean(),
  source: z.string().nullable(),
  legal: z.string().nullable(),
});
export type KalenderNationalEntry = z.infer<typeof KalenderNationalEntrySchema>;

export const KalenderRegionalEntrySchema = z.object({
  code: z.string().min(1),
  year: z.number().int(),
  date: CalendarDateKeySchema,
  name: z.string().min(1),
  kind: z.literal("regional"),
  estimate: z.boolean(),
  source: z.string().nullable(),
});
export type KalenderRegionalEntry = z.infer<typeof KalenderRegionalEntrySchema>;

export const KalenderSchoolPeriodSchema = z.object({
  from: CalendarDateKeySchema,
  until: CalendarDateKeySchema,
  name: z.string().min(1),
  week: z.union([z.literal(5), z.literal(6)]).optional(),
  estimate: z.boolean().optional(),
});
export type KalenderSchoolPeriod = z.infer<typeof KalenderSchoolPeriodSchema>;

export const KalenderSchoolCalendarSchema = z.object({
  code: z.string().min(1),
  schoolYear: CalendarAcademicYearSchema,
  from: CalendarDateKeySchema,
  until: CalendarDateKeySchema,
  applies: z.string().nullable(),
  note: z.string().nullable(),
  periods: z.array(KalenderSchoolPeriodSchema),
});
export type KalenderSchoolCalendar = z.infer<typeof KalenderSchoolCalendarSchema>;

export const KalenderBundleSchema = z.object({
  sourceRepo: z.string().min(1),
  commit: z.string().regex(/^[a-f0-9]{7,40}$/i),
  pulledAt: CalendarDateKeySchema,
  regionCodes: z.array(z.string().min(1)),
  provinceCode: z.string().min(1),
  national: z.array(KalenderNationalEntrySchema),
  regional: z.array(KalenderRegionalEntrySchema),
  schoolCalendars: z.array(KalenderSchoolCalendarSchema),
});
export type KalenderBundle = z.infer<typeof KalenderBundleSchema>;

export const KALENDER_DATA: KalenderBundle = KalenderBundleSchema.parse(rawKalenderJson);

export const ClosedDaySummarySchema = z.object({
  dateKey: CalendarDateKeySchema,
  reasonType: z.enum(["holiday", "non_effective_day"]),
  name: z.string().min(1),
  kind: SchoolDayKindSchema.nullable(),
});
export type ClosedDaySummary = z.infer<typeof ClosedDaySummarySchema>;

export const DayStatusSummarySchema = z.object({
  isSchoolDay: z.boolean(),
  isFuture: z.boolean(),
  isForcedOpen: z.boolean(),
  closedReasonType: z.enum(["holiday", "non_effective_day"]).nullable(),
  holidayName: z.string().nullable(),
  holidayKind: SchoolDayKindSchema.nullable(),
});
export type DayStatusSummary = z.infer<typeof DayStatusSummarySchema>;

export const UpsertSchoolDayInputSchema = z
  .object({
    date: CalendarDateKeySchema.optional(),
    startDate: CalendarDateKeySchema.optional(),
    endDate: CalendarDateKeySchema.optional(),
    name: z.string().trim().min(2, "Nama hari minimal 2 karakter.").max(120),
    type: SchoolDayTypeSchema.optional(),
    kind: SchoolDayKindSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const start = data.startDate ?? data.date;
    const end = data.endDate ?? start;
    if (!start || !end) {
      ctx.addIssue({
        code: "custom",
        path: ["startDate"],
        message: "Pilih tanggal mulai.",
      });
      return;
    }
    if (start > end) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "Tanggal akhir tidak boleh lebih awal dari tanggal mulai.",
      });
      return;
    }
    if (inclusiveDayCount(start, end) > MAX_HOLIDAY_RANGE_DAYS) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: `Rentang hari libur paling lama ${MAX_HOLIDAY_RANGE_DAYS} hari.`,
      });
    }
  });
export type UpsertSchoolDayInput = z.infer<typeof UpsertSchoolDayInputSchema>;

export const ImportHolidaysInputSchema = z.object({
  academicYear: CalendarAcademicYearSchema.optional(),
  preview: z.boolean().optional(),
  includeDates: z.array(CalendarDateKeySchema).optional(),
});
export type ImportHolidaysInput = z.infer<typeof ImportHolidaysInputSchema>;

export const KalenderImportCandidateSchema = z.object({
  date: CalendarDateKeySchema,
  name: z.string().min(1),
  kind: SchoolDayKindSchema,
  estimate: z.boolean(),
  defaultSelected: z.boolean(),
  existingName: z.string().nullable().optional(),
  existingType: SchoolDayTypeSchema.nullable().optional(),
  existingSource: SchoolDaySourceSchema.nullable().optional(),
});
export type KalenderImportCandidate = z.infer<typeof KalenderImportCandidateSchema>;

export const KalenderBreakSuggestionSchema = z.object({
  groupKey: z.string().min(1),
  name: z.string().min(1),
  from: CalendarDateKeySchema,
  until: CalendarDateKeySchema,
  estimate: z.boolean(),
  dates: z.array(KalenderImportCandidateSchema),
  alreadyPresentCount: z.number().int().nonnegative(),
  adminModifiedCount: z.number().int().nonnegative(),
});
export type KalenderBreakSuggestion = z.infer<typeof KalenderBreakSuggestionSchema>;

export const KalenderImportPreviewSchema = z.object({
  academicYear: CalendarAcademicYearSchema,
  range: z.object({
    fromDate: CalendarDateKeySchema,
    toDate: CalendarDateKeySchema,
  }),
  kalenderMeta: z.object({
    sourceRepo: z.string(),
    commit: z.string(),
    pulledAt: z.string(),
    appliesNote: z.string().nullable(),
    calendarNote: z.string().nullable(),
    effectiveWeekDays: z.union([z.literal(5), z.literal(6)]),
  }),
  toAdd: z.array(KalenderImportCandidateSchema),
  alreadyPresent: z.array(KalenderImportCandidateSchema),
  adminModified: z.array(KalenderImportCandidateSchema),
  suggestedSchoolBreaks: z.array(KalenderBreakSuggestionSchema),
});
export type KalenderImportPreview = z.infer<typeof KalenderImportPreviewSchema>;

export const KalenderImportSaveResponseSchema = z.object({
  addedCount: z.number().int().nonnegative(),
  skippedExistingCount: z.number().int().nonnegative(),
  skippedAdminModifiedCount: z.number().int().nonnegative(),
  existingAttendanceCount: z.number().int().nonnegative(),
  affectedAttendanceDates: z.array(CalendarDateKeySchema),
  holidays: z.array(SchoolDayEntrySchema),
});
export type KalenderImportSaveResponse = z.infer<typeof KalenderImportSaveResponseSchema>;

export function parseDateKeyParts(dateKey: string): { year: number; month: number; day: number } {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split("-");
  return {
    year: Number(yearRaw),
    month: Number(monthRaw),
    day: Number(dayRaw),
  };
}

export function inclusiveDayCount(fromDate: string, toDate: string): number {
  const from = parseDateKeyParts(fromDate);
  const to = parseDateKeyParts(toDate);
  const fromUtc = Date.UTC(from.year, from.month - 1, from.day);
  const toUtc = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtc - fromUtc) / 86_400_000) + 1;
}

export function addUtcDays(dateKey: string, days: number): string {
  const parts = parseDateKeyParts(dateKey);
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return next.toISOString().slice(0, 10);
}

export function listDateKeysInclusive(fromDate: string, toDate: string): string[] {
  const keys: string[] = [];
  let current = fromDate;
  while (current <= toDate) {
    keys.push(current);
    current = addUtcDays(current, 1);
  }
  return keys;
}

export function dateKeyToWeekday(dateKey: string): Weekday {
  const parts = parseDateKeyParts(dateKey);
  const utcDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return JS_DAY_TO_WEEKDAY[utcDay] ?? "mon";
}

export function resolveAcademicYearDateRange(academicYear: string): {
  fromDate: string;
  toDate: string;
} {
  const matching = KALENDER_DATA.schoolCalendars.find(
    (calendar) => calendar.schoolYear === academicYear,
  );
  if (matching) {
    return {
      fromDate: matching.from,
      toDate: matching.until,
    };
  }
  const [startRaw, endRaw] = academicYear.split("/");
  const startYear = Number(startRaw);
  const endYear = Number(endRaw);
  if (Number.isInteger(startYear) && Number.isInteger(endYear)) {
    return {
      fromDate: `${startYear}-07-01`,
      toDate: `${endYear}-06-30`,
    };
  }
  return {
    fromDate: "2026-07-13",
    toDate: "2027-07-11",
  };
}

/**
 * Normalizes legacy `schoolDays/{date}` documents (which may omit `kind`, `source`, `groupId`, or `type`).
 */
export function hydrateSchoolDayEntry(docId: string, raw: Record<string, unknown>): SchoolDayEntry {
  const rawDate =
    typeof raw.date === "string" && raw.date.trim().length > 0 ? raw.date.trim() : docId;
  const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
  const type: SchoolDayType = raw.type === "open" ? "open" : "holiday";
  const kind: SchoolDayKind =
    raw.kind === "national" ||
    raw.kind === "joint_leave" ||
    raw.kind === "regional" ||
    raw.kind === "school"
      ? raw.kind
      : "school";
  const source: SchoolDaySource = raw.source === "kalender" ? "kalender" : "manual";
  const groupId =
    typeof raw.groupId === "string" && raw.groupId.trim().length > 0 ? raw.groupId.trim() : null;
  const customized = raw.customized === true;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  const updatedBy = typeof raw.updatedBy === "string" ? raw.updatedBy : "";

  return {
    date: rawDate,
    name: rawName.length >= 2 ? rawName : type === "open" ? "Tetap masuk" : "Hari libur sekolah",
    type,
    kind,
    source,
    groupId,
    ...(customized ? { customized: true } : {}),
    updatedAt,
    updatedBy,
  };
}

export interface ResolvedSchoolDayState {
  isSchoolDay: boolean;
  isHoliday: boolean;
  isForcedOpen: boolean;
  holidayName: string | null;
  holidayKind: SchoolDayKind | null;
  closedReasonType: "holiday" | "non_effective_day" | null;
  closedReasonMessage: string | null;
}

/**
 * Single shared rule deciding whether a school date is open or closed (ABS-23, D-74):
 * 1. Explicit `open` wins (works on joint-leave days or Sundays).
 * 2. Explicit `holiday` closes the day.
 * 3. Otherwise, effective weekdays decide.
 */
export function resolveSchoolDayState(options: {
  dateKey: string;
  weekday?: Weekday;
  effectiveDays: readonly Weekday[];
  schoolDay?: Pick<SchoolDayEntry, "type" | "name" | "kind"> | null;
}): ResolvedSchoolDayState {
  const weekday = options.weekday ?? dateKeyToWeekday(options.dateKey);
  const entry = options.schoolDay ?? null;

  if (entry?.type === "open") {
    return {
      isSchoolDay: true,
      isHoliday: false,
      isForcedOpen: true,
      holidayName: null,
      holidayKind: null,
      closedReasonType: null,
      closedReasonMessage: null,
    };
  }

  if (entry?.type === "holiday") {
    const holidayName =
      entry.name && entry.name.trim().length > 0 ? entry.name.trim() : "Hari libur sekolah";
    return {
      isSchoolDay: false,
      isHoliday: true,
      isForcedOpen: false,
      holidayName,
      holidayKind: entry.kind,
      closedReasonType: "holiday",
      closedReasonMessage: `Pencatatan kehadiran ditutup karena hari ini terdaftar sebagai hari libur sekolah (${holidayName}).`,
    };
  }

  if (!options.effectiveDays.includes(weekday)) {
    return {
      isSchoolDay: false,
      isHoliday: false,
      isForcedOpen: false,
      holidayName: null,
      holidayKind: null,
      closedReasonType: "non_effective_day",
      closedReasonMessage: `Pencatatan kehadiran ditutup karena hari ${WEEKDAY_LABELS[weekday]} bukan hari efektif sekolah.`,
    };
  }

  return {
    isSchoolDay: true,
    isHoliday: false,
    isForcedOpen: false,
    holidayName: null,
    holidayKind: null,
    closedReasonType: null,
    closedReasonMessage: null,
  };
}
