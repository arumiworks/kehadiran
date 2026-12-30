import { z } from "zod";
import rawKalenderJson from "./calendar/kalender.json" with { type: "json" };
import {
  inferGradeFromClassName,
  normalizeClassId,
  type SchoolGrade,
  SchoolGradeSchema,
  WEEKDAY_LABELS,
  type Weekday,
} from "./domain.ts";

export const SCHOOL_DAY_TYPES = ["holiday", "open"] as const;
export const SchoolDayTypeSchema = z.enum(SCHOOL_DAY_TYPES);
export type SchoolDayType = z.infer<typeof SchoolDayTypeSchema>;

export const SCHOOL_DAY_KINDS = ["national", "joint_leave", "regional", "school"] as const;
export const SchoolDayKindSchema = z.enum(SCHOOL_DAY_KINDS);
export type SchoolDayKind = z.infer<typeof SchoolDayKindSchema>;

export const SCHOOL_DAY_SOURCES = ["kalender", "manual"] as const;
export const SchoolDaySourceSchema = z.enum(SCHOOL_DAY_SOURCES);
export type SchoolDaySource = z.infer<typeof SchoolDaySourceSchema>;

export const HOLIDAY_SCOPES = ["school", "grade", "class"] as const;
export const HolidayScopeSchema = z.enum(HOLIDAY_SCOPES);
export type HolidayScope = z.infer<typeof HolidayScopeSchema>;

export const HOLIDAY_SCOPE_LABELS: Record<HolidayScope, string> = {
  school: "Seluruh sekolah",
  grade: "Tingkat kelas",
  class: "Kelas tertentu",
};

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

export const ScopedHolidayItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  kind: SchoolDayKindSchema,
  scope: z.enum(["grade", "class"]),
  grades: z.array(SchoolGradeSchema).optional(),
  classIds: z.array(z.string().trim().min(1)).optional(),
  classNames: z.array(z.string().trim().min(1)).optional(),
  groupId: z.string().nullable().optional(),
  source: SchoolDaySourceSchema.optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().optional(),
});
export type ScopedHolidayItem = z.infer<typeof ScopedHolidayItemSchema>;

export const SchoolDayEntrySchema = z.object({
  date: CalendarDateKeySchema,
  name: z.string().trim().min(2).max(120),
  type: SchoolDayTypeSchema,
  kind: SchoolDayKindSchema,
  source: SchoolDaySourceSchema,
  groupId: z.string().nullable(),
  customized: z.boolean().optional(),
  scope: HolidayScopeSchema.optional(),
  grades: z.array(SchoolGradeSchema).optional(),
  classIds: z.array(z.string().trim().min(1)).optional(),
  classNames: z.array(z.string().trim().min(1)).optional(),
  scopedHolidays: z.array(ScopedHolidayItemSchema).optional(),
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
    scope: HolidayScopeSchema.optional(),
    grades: z.array(SchoolGradeSchema).optional(),
    classIds: z.array(z.string().trim().min(1)).optional(),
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
    const resolvedType = data.type ?? "holiday";
    const resolvedScope = data.scope ?? "school";
    if (resolvedType === "open" && resolvedScope !== "school") {
      ctx.addIssue({
        code: "custom",
        path: ["scope"],
        message: "Tanda tetap masuk hanya berlaku untuk seluruh sekolah.",
      });
    }
    if (resolvedType === "holiday" && resolvedScope === "grade") {
      if (!data.grades || data.grades.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["grades"],
          message: "Pilih minimal satu tingkat kelas (7, 8, atau 9).",
        });
      }
    }
    if (resolvedType === "holiday" && resolvedScope === "class") {
      if (!data.classIds || data.classIds.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["classIds"],
          message: "Pilih minimal satu kelas.",
        });
      }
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

function normalizeGradeList(raw: unknown): SchoolGrade[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<SchoolGrade>();
  for (const item of raw) {
    if (item === 7 || item === 8 || item === 9) {
      seen.add(item);
    } else if (typeof item === "string") {
      const num = Number(item.trim());
      if (num === 7 || num === 8 || num === 9) {
        seen.add(num);
      }
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length > 0) {
        seen.add(trimmed);
      }
    }
  }
  return Array.from(seen);
}

function normalizeScopedHolidaysArray(raw: unknown): ScopedHolidayItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: ScopedHolidayItem[] = [];
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== "object") {
      continue;
    }
    const obj = candidate as Record<string, unknown>;
    const scope = obj.scope === "grade" || obj.scope === "class" ? obj.scope : null;
    if (!scope) {
      continue;
    }
    const id = typeof obj.id === "string" && obj.id.trim().length > 0 ? obj.id.trim() : "";
    const name = typeof obj.name === "string" && obj.name.trim().length > 0 ? obj.name.trim() : "";
    if (!id || !name) {
      continue;
    }
    const kind: SchoolDayKind =
      obj.kind === "national" ||
      obj.kind === "joint_leave" ||
      obj.kind === "regional" ||
      obj.kind === "school"
        ? obj.kind
        : "school";
    const grades = normalizeGradeList(obj.grades);
    const classIds = normalizeStringList(obj.classIds);
    const classNames = normalizeStringList(obj.classNames);
    const groupId =
      typeof obj.groupId === "string" && obj.groupId.trim().length > 0
        ? obj.groupId.trim()
        : obj.groupId === null
          ? null
          : undefined;
    const source: SchoolDaySource | undefined =
      obj.source === "kalender" ? "kalender" : obj.source === "manual" ? "manual" : undefined;

    items.push({
      id,
      name,
      kind,
      scope,
      ...(grades.length > 0 ? { grades } : {}),
      ...(classIds.length > 0 ? { classIds } : {}),
      ...(classNames.length > 0 ? { classNames } : {}),
      ...(groupId !== undefined ? { groupId } : {}),
      ...(source !== undefined ? { source } : {}),
      ...(typeof obj.updatedAt === "string" ? { updatedAt: obj.updatedAt } : {}),
      ...(typeof obj.updatedBy === "string" ? { updatedBy: obj.updatedBy } : {}),
    });
  }
  return items;
}

/**
 * Normalizes legacy `schoolDays/{date}` documents (which may omit `kind`, `source`, `groupId`, `type`, or scoped fields).
 * Omits scoped properties when absent on legacy documents so legacy hydration stays exact.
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

  const rawScope =
    raw.scope === "school" || raw.scope === "grade" || raw.scope === "class"
      ? raw.scope
      : undefined;
  const grades = normalizeGradeList(raw.grades);
  const classIds = normalizeStringList(raw.classIds);
  const classNames = normalizeStringList(raw.classNames);
  const scopedHolidays = normalizeScopedHolidaysArray(raw.scopedHolidays);

  return {
    date: rawDate,
    name: rawName.length >= 2 ? rawName : type === "open" ? "Tetap masuk" : "Hari libur sekolah",
    type,
    kind,
    source,
    groupId,
    ...(customized ? { customized: true } : {}),
    ...(rawScope !== undefined ? { scope: rawScope } : {}),
    ...(grades.length > 0 ? { grades } : {}),
    ...(classIds.length > 0 ? { classIds } : {}),
    ...(classNames.length > 0 ? { classNames } : {}),
    ...(scopedHolidays.length > 0 ? { scopedHolidays } : {}),
    updatedAt,
    updatedBy,
  };
}

export function getSchoolDayScope(
  entry: Pick<SchoolDayEntry, "scope"> | null | undefined,
): HolidayScope {
  return entry?.scope ?? "school";
}

export function getScopedHolidays(entry: SchoolDayEntry | null | undefined): ScopedHolidayItem[] {
  if (!entry) {
    return [];
  }
  if (entry.scopedHolidays && entry.scopedHolidays.length > 0) {
    return entry.scopedHolidays;
  }
  if (entry.type === "holiday" && (entry.scope === "grade" || entry.scope === "class")) {
    return [
      {
        id: entry.groupId ?? entry.date,
        name: entry.name,
        kind: entry.kind,
        scope: entry.scope,
        ...(entry.grades && entry.grades.length > 0 ? { grades: entry.grades } : {}),
        ...(entry.classIds && entry.classIds.length > 0 ? { classIds: entry.classIds } : {}),
        ...(entry.classNames && entry.classNames.length > 0
          ? { classNames: entry.classNames }
          : {}),
        groupId: entry.groupId,
        source: entry.source,
        updatedAt: entry.updatedAt,
        updatedBy: entry.updatedBy,
      },
    ];
  }
  return [];
}

export interface StudentHolidayTarget {
  classId: string;
  className: string;
  grade?: SchoolGrade | null;
}

export interface ResolvedStudentHoliday {
  name: string;
  scope: HolidayScope;
  scopeLabel: string;
  kind: SchoolDayKind;
}

export function formatHolidayScopeTargetLabel(input: {
  scope: HolidayScope;
  grades?: readonly SchoolGrade[];
  classIds?: readonly string[];
  classNames?: readonly string[];
  matchedGrade?: SchoolGrade | null;
  matchedClassName?: string;
}): string {
  if (input.scope === "school") {
    return "seluruh sekolah";
  }
  if (input.scope === "grade") {
    const sortedGrades = Array.from(new Set(input.grades ?? [])).sort((a, b) => a - b);
    if (sortedGrades.length > 0) {
      return `kelas ${sortedGrades.join(", ")}`;
    }
    return input.matchedGrade ? `kelas ${input.matchedGrade}` : "tingkat terpilih";
  }
  const names = (input.classNames ?? []).map((item) => item.trim()).filter(Boolean);
  if (names.length > 0) {
    return `kelas ${names.join(", ")}`;
  }
  if (input.matchedClassName && input.matchedClassName.trim().length > 0) {
    return `kelas ${input.matchedClassName.trim()}`;
  }
  const ids = (input.classIds ?? []).map((item) => item.trim()).filter(Boolean);
  return ids.length > 0 ? `kelas ${ids.join(", ")}` : "kelas terpilih";
}

function matchesClassHolidayTarget(
  item: Pick<ScopedHolidayItem, "classIds" | "classNames">,
  student: Pick<StudentHolidayTarget, "classId" | "className">,
): boolean {
  const studentClassKey = normalizeClassId(student.className);
  const studentClassId = student.classId.trim();
  const classIds = item.classIds ?? [];
  const classNames = item.classNames ?? [];

  if (classIds.some((id) => id === studentClassId)) {
    return true;
  }
  if (studentClassKey.length > 0) {
    if (classNames.some((name) => normalizeClassId(name) === studentClassKey)) {
      return true;
    }
    if (classIds.some((id) => normalizeClassId(id) === studentClassKey)) {
      return true;
    }
  }
  return false;
}

/**
 * BR-KAL-02: Checks whether a student is covered by a school-wide, grade-level, or class-level holiday.
 */
export function resolveStudentHolidayForDate(
  schoolDayOrScoped: SchoolDayEntry | readonly ScopedHolidayItem[] | null | undefined,
  student: StudentHolidayTarget,
): ResolvedStudentHoliday | null {
  if (!schoolDayOrScoped) {
    return null;
  }

  let scopedItems: readonly ScopedHolidayItem[];
  if (Array.isArray(schoolDayOrScoped)) {
    scopedItems = schoolDayOrScoped;
  } else {
    const entry = schoolDayOrScoped as SchoolDayEntry;
    if (entry.type === "holiday" && getSchoolDayScope(entry) === "school") {
      return {
        name: entry.name && entry.name.trim().length > 0 ? entry.name.trim() : "Hari libur sekolah",
        scope: "school",
        scopeLabel: "seluruh sekolah",
        kind: entry.kind,
      };
    }
    scopedItems = getScopedHolidays(entry);
  }

  const studentGrade = student.grade ?? inferGradeFromClassName(student.className);
  for (const item of scopedItems) {
    if (item.scope === "grade") {
      if (studentGrade !== null && (item.grades ?? []).includes(studentGrade)) {
        return {
          name: item.name,
          scope: "grade",
          scopeLabel: formatHolidayScopeTargetLabel({
            scope: "grade",
            grades: item.grades,
            matchedGrade: studentGrade,
          }),
          kind: item.kind,
        };
      }
      continue;
    }
    if (item.scope === "class" && matchesClassHolidayTarget(item, student)) {
      return {
        name: item.name,
        scope: "class",
        scopeLabel: formatHolidayScopeTargetLabel({
          scope: "class",
          classIds: item.classIds,
          classNames: item.classNames,
          matchedClassName: student.className,
        }),
        kind: item.kind,
      };
    }
  }

  return null;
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
 * Single shared rule deciding whether a school date is open or closed (ABS-23, D-74, D-111):
 * 1. Explicit `open` wins (works on joint-leave days or Sundays).
 * 2. Explicit school-wide `holiday` (`scope === "school"` or omitted legacy) closes the day.
 *    Grade-only or class-only holidays leave the school day open for unaffected students.
 * 3. Otherwise, effective weekdays decide.
 */
export function resolveSchoolDayState(options: {
  dateKey: string;
  weekday?: Weekday;
  effectiveDays: readonly Weekday[];
  schoolDay?: Pick<SchoolDayEntry, "type" | "name" | "kind" | "scope"> | null;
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

  if (entry?.type === "holiday" && getSchoolDayScope(entry) === "school") {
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
