import type { AttendanceEntryRecord, AttendanceVisibleClass } from "../../shared/attendance.ts";
import { isStudentActiveOnDate } from "../../shared/attendance-status.ts";
import {
  addUtcDays,
  dateKeyToWeekday,
  hydrateSchoolDayEntry,
  type ResolvedSchoolDayState,
  resolveStudentHolidayForDate,
  type SchoolDayEntry,
  type ScopedHolidayItem,
} from "../../shared/calendar.ts";
import {
  type DailyArrivalBucket,
  type DailyAttendanceSummaryDoc,
  DailyAttendanceSummaryDocSchema,
  type DailySummaryClassBucket,
  type DashboardResponse,
  type DashboardScope,
  type DashboardTodayOverview,
  type DashboardTrendPoint,
} from "../../shared/dashboard.ts";
import { normalizeClassGrade, type SchoolGrade, type StaffRole } from "../../shared/domain.ts";
import {
  assignmentCoversAttendanceDate,
  assignmentMatchesClass,
} from "../../shared/homeroom-scope.ts";
import { type LeaveRequestRecord, leaveTypeToAttendanceStatus } from "../../shared/leaves.ts";
import {
  computeAttendancePercent,
  computeEffectiveAttendanceCount,
  formatTodayNotFinalNotice,
} from "../../shared/reports.ts";
import type { HomeroomAssignment, SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import {
  loadApprovedLeaves,
  loadApprovedLeavesCoveringDate,
  selectLeavesCoveringDate,
} from "./attendance-engine.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
  type ScheduleSources,
} from "./attendance-store.ts";
import { type FirestoreClient, registerTokenCacheResetHook } from "./firestore.ts";
import { loadSchoolDaysInRange } from "./school-calendar.ts";
import {
  formatSchoolDateKey,
  loadSchoolSettings,
  loadStaffHomeroomAssignments,
} from "./school-data.ts";
import {
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
} from "./student-store.ts";

const SCHOOL_WIDE_DASHBOARD_ROLES: readonly StaffRole[] = [
  "headmaster",
  "vice_headmaster",
  "counselor",
  "tu",
  "admin",
];
const TODAY_CACHE_TTL_MS = 60_000;
const TREND_SCHOOL_DAY_COUNT = 30;
const MAX_TREND_LOOKBACK_DAYS = 90;
/** Past days rebuilt per request. Each one costs one entries query, persisted together in one batch commit. */
export const MAX_SUMMARY_REBUILDS_PER_REQUEST = 8;
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const SHORT_MONTHS_ID = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agt",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

interface CachedSummary {
  expiresAtMs: number;
  summary: DailyAttendanceSummaryDoc;
}

const todaySummaryCache = new Map<string, CachedSummary>();

export type DashboardBuildResult =
  { ok: true; response: DashboardResponse } | { ok: false; status: 400 | 403; message: string };

export function clearDashboardSummaryCache(dateKey?: string): void {
  if (dateKey) {
    todaySummaryCache.delete(dateKey);
    return;
  }
  todaySummaryCache.clear();
}

registerTokenCacheResetHook(() => clearDashboardSummaryCache());

export async function invalidateAttendanceSummary(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<void> {
  clearDashboardSummaryCache(dateKey);
  try {
    await firestore.deleteDocument(`attendanceSummaries/${dateKey}`);
  } catch {
    // Best-effort so tests or mock environments without DELETE handlers still succeed.
  }
}

function parseTimeMinutes(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const match = TIME_HHMM_REGEX.exec(value.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatMinutesHHmm(totalMinutes: number): string {
  const clamped = Math.min(Math.max(totalMinutes, 0), 1439);
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatTrendLabel(dateKey: string): string {
  const [, monthRaw, dayRaw] = dateKey.split("-");
  const monthIndex = Math.max(0, Math.min(11, Number(monthRaw) - 1));
  const day = Number(dayRaw);
  return `${day} ${SHORT_MONTHS_ID[monthIndex] ?? ""}`.trim();
}

function computeArrivedPercent(arrivedCount: number, activeStudents: number): number {
  if (activeStudents <= 0) {
    return 0;
  }
  const pct = (arrivedCount / activeStudents) * 100;
  return Math.round(Math.min(100, Math.max(0, pct)) * 10) / 10;
}

function parseCreatedDateKey(createdAt: string | undefined, timeZone: string): string | null {
  if (!createdAt || createdAt.trim().length === 0) {
    return null;
  }
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return formatSchoolDateKey(parsed, timeZone);
}

function isStudentJoinedOnOrBeforeDate(
  student: StudentRecord,
  dateKey: string,
  timeZone: string,
): boolean {
  const createdDateKey = parseCreatedDateKey(student.createdAt, timeZone);
  if (!createdDateKey) {
    return true;
  }
  return createdDateKey <= dateKey;
}

function buildArrivalBuckets(
  entries: readonly AttendanceEntryRecord[],
  lateThresholdTime: string,
): DailyArrivalBucket[] {
  const counts = new Map<number, { count: number; hasLate: boolean }>();

  for (const entry of entries) {
    if (entry.status !== "present" && entry.status !== "late") {
      continue;
    }
    const minutes = parseTimeMinutes(entry.arrivalTime);
    if (minutes === null) {
      continue;
    }
    const slot = Math.floor(minutes / 10) * 10;
    const isLateEntry =
      entry.arrivalTime !== null &&
      (entry.arrivalTime > lateThresholdTime || entry.status === "late");
    const existing = counts.get(slot);
    if (existing) {
      existing.count += 1;
      existing.hasLate = existing.hasLate || isLateEntry;
    } else {
      counts.set(slot, { count: 1, hasLate: isLateEntry });
    }
  }

  if (counts.size === 0) {
    return [];
  }

  const slots = [...counts.keys()].sort((a, b) => a - b);
  const minSlot = slots[0] ?? 0;
  const maxSlot = slots[slots.length - 1] ?? 0;
  const buckets: DailyArrivalBucket[] = [];

  for (let slot = minSlot; slot <= maxSlot; slot += 10) {
    const startHHmm = formatMinutesHHmm(slot);
    const endHHmm = slot + 10 >= 1440 ? "23:59" : formatMinutesHHmm(slot + 10);
    const cell = counts.get(slot);
    const isLateBucket =
      startHHmm > lateThresholdTime ||
      (startHHmm <= lateThresholdTime && endHHmm > lateThresholdTime && Boolean(cell?.hasLate));

    buckets.push({
      startHHmm,
      endHHmm,
      label: startHHmm.replace(":", "."),
      count: cell?.count ?? 0,
      isLateBucket,
    });
  }

  return buckets;
}

function mergeArrivalBucketLists(
  lists: readonly (readonly DailyArrivalBucket[])[],
  lateThresholdTime: string,
): DailyArrivalBucket[] {
  const counts = new Map<number, { count: number; isLateBucket: boolean }>();

  for (const list of lists) {
    for (const bucket of list) {
      const slot = parseTimeMinutes(bucket.startHHmm);
      if (slot === null) {
        continue;
      }
      const existing = counts.get(slot);
      if (existing) {
        existing.count += bucket.count;
        existing.isLateBucket = existing.isLateBucket || bucket.isLateBucket;
      } else {
        counts.set(slot, { count: bucket.count, isLateBucket: bucket.isLateBucket });
      }
    }
  }

  if (counts.size === 0) {
    return [];
  }

  const slots = [...counts.keys()].sort((a, b) => a - b);
  const minSlot = slots[0] ?? 0;
  const maxSlot = slots[slots.length - 1] ?? 0;
  const merged: DailyArrivalBucket[] = [];

  for (let slot = minSlot; slot <= maxSlot; slot += 10) {
    const startHHmm = formatMinutesHHmm(slot);
    const endHHmm = slot + 10 >= 1440 ? "23:59" : formatMinutesHHmm(slot + 10);
    const cell = counts.get(slot);
    merged.push({
      startHHmm,
      endHHmm,
      label: startHHmm.replace(":", "."),
      count: cell?.count ?? 0,
      isLateBucket: cell ? cell.isLateBucket : startHHmm > lateThresholdTime,
    });
  }

  return merged;
}

function compareClassBuckets(
  left: DailySummaryClassBucket,
  right: DailySummaryClassBucket,
): number {
  const cmp = idCollator.compare(left.className, right.className);
  return cmp !== 0 ? cmp : left.classId.localeCompare(right.classId);
}

function computeScopedClosedClasses(
  classes: readonly ClassRecord[],
  students: readonly StudentRecord[],
  scopedHolidays: readonly ScopedHolidayItem[],
): Record<string, string> {
  if (scopedHolidays.length === 0) {
    return {};
  }
  const closed: Record<string, string> = {};
  const seen = new Set<string>();

  for (const cls of classes) {
    seen.add(cls.id);
    const match = resolveStudentHolidayForDate(scopedHolidays, {
      classId: cls.id,
      className: cls.name,
      grade: normalizeClassGrade(cls.grade, cls.name),
    });
    if (match) {
      closed[cls.id] = match.name;
    }
  }
  for (const student of students) {
    if (seen.has(student.classId)) {
      continue;
    }
    seen.add(student.classId);
    const match = resolveStudentHolidayForDate(scopedHolidays, {
      classId: student.classId,
      className: student.className,
      grade: normalizeClassGrade(undefined, student.className),
    });
    if (match) {
      closed[student.classId] = match.name;
    }
  }
  return closed;
}

function canonicalScopedClosedClassesKey(
  map: Readonly<Record<string, string>> | undefined,
): string {
  if (!map) {
    return "";
  }
  return Object.keys(map)
    .sort()
    .map((key) => `${key}=${map[key] ?? ""}`)
    .join("|");
}

export function computeDailyAttendanceSummary(options: {
  dateKey: string;
  settings: SchoolSettings;
  dayStatus: ResolvedSchoolDayState;
  classes: readonly ClassRecord[];
  students: readonly StudentRecord[];
  entries: readonly AttendanceEntryRecord[];
  approvedLeaves?: ReadonlyMap<string, LeaveRequestRecord>;
  generatedAt?: string;
  scopedHolidays?: readonly ScopedHolidayItem[];
  lateCutoff?: string;
  isSchoolDayOverride?: boolean;
  isFinal?: boolean;
}): DailyAttendanceSummaryDoc {
  const { dateKey, settings, dayStatus, entries, approvedLeaves } = options;
  const effectiveIsSchoolDay = options.isSchoolDayOverride ?? dayStatus.isSchoolDay;
  const effectiveLateCutoff = options.lateCutoff ?? settings.lateThresholdTime;
  const isFinal = Boolean(options.isFinal);
  const scopedHolidays = options.scopedHolidays ?? [];
  const classGradeById = new Map<string, SchoolGrade | null>(
    options.classes.map((cls) => [cls.id, cls.grade ?? null]),
  );
  const scopedClosedClasses = computeScopedClosedClasses(
    options.classes,
    options.students,
    scopedHolidays,
  );
  const buckets = new Map<string, DailySummaryClassBucket>();
  const recordedStudentIds = new Set<string>();
  const entriesByClass = new Map<string, AttendanceEntryRecord[]>();

  const ensureBucket = (classId: string, className: string): DailySummaryClassBucket => {
    const existing = buckets.get(classId);
    if (existing) {
      return existing;
    }
    const created: DailySummaryClassBucket = {
      classId,
      className,
      activeStudents: 0,
      present: 0,
      late: 0,
      excused: 0,
      sick: 0,
      dispensasi: 0,
      absent: 0,
      unrecorded: 0,
      belumHadir: 0,
      effectiveSchoolStudents: 0,
    };
    buckets.set(classId, created);
    return created;
  };

  for (const entry of entries) {
    recordedStudentIds.add(entry.studentId);
    const bucket = ensureBucket(entry.classId, entry.className);
    bucket.activeStudents += 1;

    const approvedLeave = approvedLeaves?.get(entry.studentId);
    const effectiveStatus =
      approvedLeave && entry.source !== "leave"
        ? leaveTypeToAttendanceStatus(approvedLeave.type)
        : entry.status;

    if (effectiveStatus === "present") {
      bucket.present += 1;
    } else if (effectiveStatus === "late") {
      bucket.late += 1;
    } else if (effectiveStatus === "excused") {
      bucket.excused += 1;
    } else if (effectiveStatus === "sick") {
      bucket.sick += 1;
    } else if (effectiveStatus === "dispensasi") {
      bucket.dispensasi = (bucket.dispensasi ?? 0) + 1;
    } else if (effectiveStatus === "absent") {
      bucket.absent += 1;
    }

    const effectiveEntry =
      effectiveStatus === entry.status ? entry : { ...entry, status: effectiveStatus };
    const classEntries = entriesByClass.get(entry.classId);
    if (classEntries) {
      classEntries.push(effectiveEntry);
    } else {
      entriesByClass.set(entry.classId, [effectiveEntry]);
    }
  }

  if (effectiveIsSchoolDay) {
    for (const student of options.students) {
      if (recordedStudentIds.has(student.id)) {
        continue;
      }
      if (!isStudentActiveOnDate(student, dateKey, settings.timezone)) {
        continue;
      }
      if (!student.active && !student.activePeriods?.length) {
        continue;
      }
      if (scopedHolidays.length > 0) {
        const grade = normalizeClassGrade(classGradeById.get(student.classId), student.className);
        if (
          resolveStudentHolidayForDate(scopedHolidays, {
            classId: student.classId,
            className: student.className,
            grade,
          })
        ) {
          continue;
        }
      }
      if (
        !student.activePeriods?.length &&
        !isStudentJoinedOnOrBeforeDate(student, dateKey, settings.timezone)
      ) {
        continue;
      }
      const bucket = ensureBucket(student.classId, student.className);
      bucket.activeStudents += 1;
      const approvedLeave = approvedLeaves?.get(student.id);
      if (approvedLeave) {
        const leaveStatus = leaveTypeToAttendanceStatus(approvedLeave.type);
        if (leaveStatus === "excused") {
          bucket.excused += 1;
        } else if (leaveStatus === "sick") {
          bucket.sick += 1;
        } else {
          bucket.dispensasi = (bucket.dispensasi ?? 0) + 1;
        }
      } else if (isFinal) {
        bucket.absent += 1;
      } else {
        bucket.unrecorded += 1;
      }
    }
  }

  let totalDispensasi = 0;
  let totalBelumHadir = 0;
  let totalEffectiveSchoolStudents = 0;
  const sortedClasses = [...buckets.values()].sort(compareClassBuckets).map((bucket) => {
    const dispensasi = bucket.dispensasi ?? 0;
    const belumHadir = bucket.unrecorded;
    const effectiveSchoolStudents =
      bucket.present + bucket.late + bucket.excused + bucket.sick + dispensasi + bucket.absent;
    totalDispensasi += dispensasi;
    totalBelumHadir += belumHadir;
    totalEffectiveSchoolStudents += effectiveSchoolStudents;
    return {
      ...bucket,
      dispensasi,
      belumHadir,
      effectiveSchoolStudents,
    };
  });

  const arrivalBucketsByClass: Record<string, DailyArrivalBucket[]> = {};
  for (const [classId, classEntries] of entriesByClass.entries()) {
    const classBuckets = buildArrivalBuckets(classEntries, effectiveLateCutoff);
    if (classBuckets.length > 0) {
      arrivalBucketsByClass[classId] = classBuckets;
    }
  }

  return {
    dateKey,
    academicYear: settings.academicYear,
    isSchoolDay: effectiveIsSchoolDay,
    closedReasonType: dayStatus.closedReasonType,
    holidayName: dayStatus.holidayName,
    holidayKind: dayStatus.holidayKind,
    lateThresholdTime: effectiveLateCutoff,
    classes: sortedClasses,
    arrivalBuckets: buildArrivalBuckets(entries, effectiveLateCutoff),
    arrivalBucketsByClass,
    scopedClosedClasses,
    dispensasi: totalDispensasi,
    belumHadir: totalBelumHadir,
    effectiveSchoolStudents: totalEffectiveSchoolStudents,
    ...(isFinal ? { isFinal: true } : { isFinal: false }),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
  };
}

function hydrateDailySummaryDoc(doc: DailyAttendanceSummaryDoc): DailyAttendanceSummaryDoc {
  let totalDispensasi = 0;
  let totalBelumHadir = 0;
  let totalEffectiveSchoolStudents = 0;
  const classes = doc.classes.map((bucket) => {
    const dispensasi = bucket.dispensasi ?? 0;
    const belumHadir = bucket.belumHadir ?? bucket.unrecorded;
    const effectiveSchoolStudents =
      bucket.effectiveSchoolStudents ??
      bucket.present + bucket.late + bucket.excused + bucket.sick + dispensasi + bucket.absent;
    totalDispensasi += dispensasi;
    totalBelumHadir += belumHadir;
    totalEffectiveSchoolStudents += effectiveSchoolStudents;
    return {
      ...bucket,
      dispensasi,
      belumHadir,
      effectiveSchoolStudents,
    };
  });
  return {
    ...doc,
    classes,
    dispensasi: doc.dispensasi ?? totalDispensasi,
    belumHadir: doc.belumHadir ?? totalBelumHadir,
    effectiveSchoolStudents: doc.effectiveSchoolStudents ?? totalEffectiveSchoolStudents,
  };
}

async function loadDayEntries(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<AttendanceEntryRecord[]> {
  const rows = await firestore.runQuery<Partial<AttendanceEntryRecord>>(
    { from: [{ collectionId: "entries" }] },
    `attendanceDays/${dateKey}`,
  );
  return rows.map((row) => hydrateAttendanceEntry(row.id, row.data));
}

async function loadSchoolDayEntryForDate(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<SchoolDayEntry | null> {
  const snap = await firestore.getDocument<Record<string, unknown>>(`schoolDays/${dateKey}`);
  if (!snap.exists || !snap.data) {
    return null;
  }
  return hydrateSchoolDayEntry(dateKey, snap.data);
}

/** Loads stored daily summaries for a date range in one Firestore call (single-field range, no composite index). */
export async function loadStoredSummariesInRange(
  firestore: FirestoreClient,
  fromDate: string,
  toDate: string,
): Promise<Map<string, DailyAttendanceSummaryDoc>> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "attendanceSummaries" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "dateKey" },
              op: "GREATER_THAN_OR_EQUAL",
              value: { stringValue: fromDate },
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: "dateKey" },
              op: "LESS_THAN_OR_EQUAL",
              value: { stringValue: toDate },
            },
          },
        ],
      },
    },
  });
  const byDate = new Map<string, DailyAttendanceSummaryDoc>();
  for (const row of rows) {
    const parsed = DailyAttendanceSummaryDocSchema.safeParse(row.data);
    if (parsed.success) {
      byDate.set(row.id, parsed.data);
    }
  }
  return byDate;
}

/** Persists freshly rebuilt past summaries in a single best-effort batch commit. */
export async function persistRebuiltSummariesBestEffort(
  firestore: FirestoreClient,
  summaries: readonly DailyAttendanceSummaryDoc[],
): Promise<void> {
  if (summaries.length === 0) {
    return;
  }
  try {
    await firestore.commitWrites(
      summaries.map((summary) => ({
        type: "set" as const,
        path: `attendanceSummaries/${summary.dateKey}`,
        data: summary as unknown as Record<string, unknown>,
      })),
    );
  } catch {
    // Best-effort persistence so read-only mocks still succeed.
  }
}

/** Counts how many past days one request may still rebuild. */
export interface SummaryRebuildBudget {
  remaining: number;
}

function cachedSummaryMatchesState(
  summary: DailyAttendanceSummaryDoc,
  settings: SchoolSettings,
  effective: {
    isSchoolDay: boolean;
    holidayName: string | null;
    lateCutoff: string;
    scopedClosedClasses: Readonly<Record<string, string>>;
    isFinal: boolean;
  },
): boolean {
  return (
    summary.academicYear === settings.academicYear &&
    summary.isSchoolDay === effective.isSchoolDay &&
    summary.holidayName === effective.holidayName &&
    summary.lateThresholdTime === effective.lateCutoff &&
    Boolean(summary.isFinal) === effective.isFinal &&
    canonicalScopedClosedClassesKey(summary.scopedClosedClasses) ===
      canonicalScopedClosedClassesKey(effective.scopedClosedClasses)
  );
}

export interface GetOrCreateDailySummaryOptions {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  dateKey: string;
  todayDateKey: string;
  nowTimeHHmm?: string;
  useLiveCache: boolean;
  persistSummary?: boolean;
  onRebuilt?: (summary: DailyAttendanceSummaryDoc) => void;
  preloaded?: {
    classes?: readonly ClassRecord[];
    students?: readonly StudentRecord[];
    loadStudents?: () => Promise<readonly StudentRecord[]>;
    schoolDay?: SchoolDayEntry | null;
    entries?: readonly AttendanceEntryRecord[];
    scheduleSources?: ScheduleSources;
    approvedLeaves?: ReadonlyMap<string, LeaveRequestRecord>;
    loadApprovedLeaves?: () => Promise<ReadonlyMap<string, LeaveRequestRecord>>;
    /** `null` means the range query already ran and found no stored summary. */
    storedSummary?: DailyAttendanceSummaryDoc | null;
  };
}

// Keep the default non-null overload LAST so `ReturnType<typeof getOrCreateDailySummary>` stays non-null.
export async function getOrCreateDailySummary(
  options: GetOrCreateDailySummaryOptions & { rebuildBudget: SummaryRebuildBudget },
): Promise<DailyAttendanceSummaryDoc | null>;
export async function getOrCreateDailySummary(
  options: GetOrCreateDailySummaryOptions,
): Promise<DailyAttendanceSummaryDoc>;
export async function getOrCreateDailySummary(
  options: GetOrCreateDailySummaryOptions & { rebuildBudget?: SummaryRebuildBudget },
): Promise<DailyAttendanceSummaryDoc | null> {
  const { firestore, settings, dateKey, todayDateKey, useLiveCache, preloaded } = options;

  let schoolDay: SchoolDayEntry | null;
  let scheduleSources: ScheduleSources;
  if (preloaded && "schoolDay" in preloaded && preloaded.scheduleSources) {
    // Resolve synchronously when preloaded so rebuildBudget decrements deterministically in caller order.
    schoolDay = preloaded.schoolDay ?? null;
    scheduleSources = preloaded.scheduleSources;
  } else {
    [schoolDay, scheduleSources] = await Promise.all([
      preloaded && "schoolDay" in preloaded
        ? Promise.resolve(preloaded.schoolDay ?? null)
        : loadSchoolDayEntryForDate(firestore, dateKey),
      preloaded?.scheduleSources
        ? Promise.resolve(preloaded.scheduleSources)
        : loadScheduleSources(firestore, {
            todayOverrideDateKey: dateKey === todayDateKey ? todayDateKey : undefined,
          }),
    ]);
  }

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey,
    todayDateKey,
    weekday: dateKeyToWeekday(dateKey),
    settings,
    schoolDay,
    sources: scheduleSources,
  });

  const dayStatus: ResolvedSchoolDayState = {
    isSchoolDay: effectiveSchedule.isSchoolDay,
    isHoliday: effectiveSchedule.closedReasonType === "holiday",
    isForcedOpen: effectiveSchedule.isForcedOpen,
    holidayName: effectiveSchedule.holidayName,
    holidayKind: effectiveSchedule.holidayKind,
    closedReasonType: effectiveSchedule.closedReasonType,
    closedReasonMessage: effectiveSchedule.closedReasonMessage,
  };

  let preloadedClasses: readonly ClassRecord[] | undefined = preloaded?.classes;
  if (!preloadedClasses && effectiveSchedule.scopedHolidays.length > 0) {
    preloadedClasses = await loadClassesForAcademicYear(firestore, settings.academicYear);
  }
  const cacheScopedClosedClasses = computeScopedClosedClasses(
    preloadedClasses ?? [],
    preloaded?.students ?? [],
    effectiveSchedule.scopedHolidays,
  );
  const isFinal =
    effectiveSchedule.isSchoolDay &&
    (dateKey < todayDateKey ||
      (dateKey === todayDateKey &&
        options.nowTimeHHmm !== undefined &&
        options.nowTimeHHmm >= effectiveSchedule.closeScanTime));
  const expectedState = {
    isSchoolDay: effectiveSchedule.isSchoolDay,
    holidayName: effectiveSchedule.holidayName,
    lateCutoff: effectiveSchedule.lateCutoff,
    scopedClosedClasses: cacheScopedClosedClasses,
    isFinal,
  };

  if (dateKey < todayDateKey && preloaded && "storedSummary" in preloaded) {
    const stored = preloaded.storedSummary;
    if (stored && cachedSummaryMatchesState(stored, settings, expectedState)) {
      return hydrateDailySummaryDoc(stored);
    }
  } else if (dateKey < todayDateKey) {
    try {
      const snap = await firestore.getDocument<Record<string, unknown>>(
        `attendanceSummaries/${dateKey}`,
      );
      if (snap.exists && snap.data) {
        const parsed = DailyAttendanceSummaryDocSchema.safeParse(snap.data);
        if (parsed.success && cachedSummaryMatchesState(parsed.data, settings, expectedState)) {
          return hydrateDailySummaryDoc(parsed.data);
        }
      }
    } catch {
      // Fallback to live computation if reading summary doc fails.
    }
  } else if (dateKey === todayDateKey && useLiveCache) {
    const cached = todaySummaryCache.get(dateKey);
    if (
      cached &&
      cached.expiresAtMs > Date.now() &&
      cachedSummaryMatchesState(cached.summary, settings, expectedState)
    ) {
      return cached.summary;
    }
  }

  if (dateKey < todayDateKey && options.rebuildBudget) {
    if (options.rebuildBudget.remaining <= 0) {
      return null;
    }
    options.rebuildBudget.remaining -= 1;
  }

  const [classes, students, entries, approvedLeaves] = await Promise.all([
    preloadedClasses
      ? Promise.resolve(preloadedClasses)
      : loadClassesForAcademicYear(firestore, settings.academicYear),
    preloaded?.students
      ? Promise.resolve(preloaded.students)
      : preloaded?.loadStudents
        ? preloaded.loadStudents()
        : loadStudentsForAcademicYear(firestore, settings.academicYear),
    preloaded?.entries ? Promise.resolve(preloaded.entries) : loadDayEntries(firestore, dateKey),
    preloaded?.approvedLeaves
      ? Promise.resolve(preloaded.approvedLeaves)
      : effectiveSchedule.isSchoolDay
        ? preloaded?.loadApprovedLeaves
          ? preloaded.loadApprovedLeaves()
          : loadApprovedLeavesCoveringDate(firestore, dateKey)
        : Promise.resolve(new Map<string, LeaveRequestRecord>()),
  ]);

  const summary = computeDailyAttendanceSummary({
    dateKey,
    settings,
    dayStatus,
    classes,
    students,
    entries,
    approvedLeaves,
    scopedHolidays: effectiveSchedule.scopedHolidays,
    lateCutoff: effectiveSchedule.lateCutoff,
    isSchoolDayOverride: effectiveSchedule.isSchoolDay,
    isFinal,
  });

  if (dateKey < todayDateKey) {
    options.onRebuilt?.(summary);
    if (options.persistSummary !== false) {
      try {
        await firestore.setDocument(
          `attendanceSummaries/${dateKey}`,
          summary as unknown as Record<string, unknown>,
        );
      } catch {
        // Best-effort persistence so read-only mocks still succeed.
      }
    }
  } else if (dateKey === todayDateKey && useLiveCache) {
    todaySummaryCache.set(dateKey, {
      expiresAtMs: Date.now() + TODAY_CACHE_TTL_MS,
      summary,
    });
  }

  return summary;
}

export async function writeScheduledDailySummary(options: {
  firestore: FirestoreClient;
  now?: Date;
}): Promise<DailyAttendanceSummaryDoc> {
  const now = options.now ?? new Date();
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(now, settings.timezone);
  const lookbackStart = addUtcDays(clock.dateKey, -(MAX_TREND_LOOKBACK_DAYS - 1));
  const yesterday = addUtcDays(clock.dateKey, -1);

  const [schoolDaysByDate, scheduleSources, classes, students, entries, allApprovedLeaves] =
    await Promise.all([
      loadSchoolDaysInRange(options.firestore, lookbackStart, clock.dateKey),
      loadScheduleSources(options.firestore, { todayOverrideDateKey: clock.dateKey }),
      loadClassesForAcademicYear(options.firestore, settings.academicYear),
      loadStudentsForAcademicYear(options.firestore, settings.academicYear),
      loadDayEntries(options.firestore, clock.dateKey),
      loadApprovedLeaves(options.firestore),
    ]);

  const todaySchoolDay = schoolDaysByDate.get(clock.dateKey) ?? null;
  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    weekday: clock.weekday,
    settings,
    schoolDay: todaySchoolDay,
    sources: scheduleSources,
  });
  const dayStatus: ResolvedSchoolDayState = {
    isSchoolDay: effectiveSchedule.isSchoolDay,
    isHoliday: effectiveSchedule.closedReasonType === "holiday",
    isForcedOpen: effectiveSchedule.isForcedOpen,
    holidayName: effectiveSchedule.holidayName,
    holidayKind: effectiveSchedule.holidayKind,
    closedReasonType: effectiveSchedule.closedReasonType,
    closedReasonMessage: effectiveSchedule.closedReasonMessage,
  };
  const isFinal =
    effectiveSchedule.isSchoolDay && clock.timeHHmm >= effectiveSchedule.closeScanTime;
  const approvedLeavesToday = effectiveSchedule.isSchoolDay
    ? selectLeavesCoveringDate(allApprovedLeaves, clock.dateKey)
    : new Map<string, LeaveRequestRecord>();

  const summary = computeDailyAttendanceSummary({
    dateKey: clock.dateKey,
    settings,
    dayStatus,
    classes,
    students,
    entries,
    approvedLeaves: approvedLeavesToday,
    generatedAt: now.toISOString(),
    scopedHolidays: effectiveSchedule.scopedHolidays,
    lateCutoff: effectiveSchedule.lateCutoff,
    isSchoolDayOverride: effectiveSchedule.isSchoolDay,
    isFinal,
  });

  await options.firestore.setDocument(
    `attendanceSummaries/${clock.dateKey}`,
    summary as unknown as Record<string, unknown>,
  );

  todaySummaryCache.set(clock.dateKey, {
    expiresAtMs: Date.now() + TODAY_CACHE_TTL_MS,
    summary,
  });

  // Backfill up to MAX_SUMMARY_REBUILDS_PER_REQUEST missing or outdated summaries from the last 90 days, newest first.
  const storedPastByDate = await loadStoredSummariesInRange(
    options.firestore,
    lookbackStart,
    yesterday,
  );
  const rebuildBudget: SummaryRebuildBudget = { remaining: MAX_SUMMARY_REBUILDS_PER_REQUEST };
  const rebuiltSummaries: DailyAttendanceSummaryDoc[] = [];

  const candidateDatesDesc: string[] = [];
  for (let offset = 1; offset < MAX_TREND_LOOKBACK_DAYS; offset += 1) {
    const dateKey = addUtcDays(clock.dateKey, -offset);
    const daySchedule = resolveScheduleForDateFromSources({
      dateKey,
      todayDateKey: clock.dateKey,
      weekday: dateKeyToWeekday(dateKey),
      settings,
      schoolDay: schoolDaysByDate.get(dateKey) ?? null,
      sources: scheduleSources,
    });
    if (daySchedule.isSchoolDay) {
      candidateDatesDesc.push(dateKey);
    }
  }

  for (const dateKey of candidateDatesDesc) {
    if (rebuildBudget.remaining <= 0) {
      break;
    }
    await getOrCreateDailySummary({
      firestore: options.firestore,
      settings,
      dateKey,
      todayDateKey: clock.dateKey,
      useLiveCache: false,
      rebuildBudget,
      persistSummary: false,
      onRebuilt: (rebuilt) => {
        rebuiltSummaries.push(rebuilt);
      },
      preloaded: {
        classes,
        students,
        schoolDay: schoolDaysByDate.get(dateKey) ?? null,
        scheduleSources,
        approvedLeaves: selectLeavesCoveringDate(allApprovedLeaves, dateKey),
        storedSummary: storedPastByDate.get(dateKey) ?? null,
      },
    });
  }

  if (rebuiltSummaries.length > 0) {
    await options.firestore.commitWrites(
      rebuiltSummaries.map((item) => ({
        type: "set" as const,
        path: `attendanceSummaries/${item.dateKey}`,
        data: item as unknown as Record<string, unknown>,
      })),
    );
  }

  return summary;
}

function resolveDashboardScope(roles: readonly StaffRole[]): DashboardScope | null {
  if (roles.some((role) => SCHOOL_WIDE_DASHBOARD_ROLES.includes(role))) {
    return "school";
  }
  if (roles.includes("homeroom_teacher")) {
    return "homeroom";
  }
  if (roles.includes("duty_teacher")) {
    return "duty";
  }
  return null;
}

function classFilterMatches(
  filter: string,
  classId: string,
  className: string,
  academicYear: string,
): boolean {
  if (!filter) {
    return true;
  }
  if (classId === filter) {
    return true;
  }
  return assignmentMatchesClass(
    { classId: filter, className: filter, academicYear },
    classId,
    className,
    academicYear,
  );
}

function assignmentCoversClassOnDate(
  assignments: readonly HomeroomAssignment[],
  classId: string,
  className: string,
  dateKey: string,
  academicYear: string,
): boolean {
  return assignments.some(
    (assignment) =>
      assignmentMatchesClass(assignment, classId, className, academicYear) &&
      assignmentCoversAttendanceDate(assignment, dateKey, academicYear),
  );
}

function resolveVisibleClassesForDashboard(options: {
  scope: DashboardScope;
  classes: readonly ClassRecord[];
  assignments: readonly HomeroomAssignment[];
  academicYear: string;
  dateKeys: readonly string[];
}): AttendanceVisibleClass[] {
  const { scope, classes, assignments, academicYear, dateKeys } = options;
  const visible = new Map<string, AttendanceVisibleClass>();

  if (scope === "school") {
    for (const cls of classes) {
      visible.set(cls.id, { classId: cls.id, className: cls.name });
    }
  } else if (scope === "homeroom") {
    for (const assignment of assignments) {
      const coversAny = dateKeys.some((dateKey) =>
        assignmentCoversAttendanceDate(assignment, dateKey, academicYear),
      );
      if (!coversAny) {
        continue;
      }
      const matched = classes.find((cls) =>
        assignmentMatchesClass(assignment, cls.id, cls.name, academicYear),
      );
      if (matched) {
        visible.set(matched.id, { classId: matched.id, className: matched.name });
      } else {
        visible.set(assignment.classId, {
          classId: assignment.classId,
          className: assignment.className,
        });
      }
    }
  }

  return [...visible.values()].sort((left, right) => {
    const cmp = idCollator.compare(left.className, right.className);
    return cmp !== 0 ? cmp : left.classId.localeCompare(right.classId);
  });
}

function resolveClassIdFilter(options: {
  scope: DashboardScope;
  requestedClassId: string;
  visibleClasses: readonly AttendanceVisibleClass[];
  academicYear: string;
}):
  | { ok: true; selectedClassId: string | null }
  | { ok: false; status: 400 | 403; message: string } {
  const { scope, requestedClassId, visibleClasses, academicYear } = options;
  if (!requestedClassId) {
    return { ok: true, selectedClassId: null };
  }

  if (scope === "duty") {
    return {
      ok: false,
      status: 403,
      message: "Anda tidak memiliki izin untuk membuka ringkasan kelas ini.",
    };
  }

  const matched = visibleClasses.find((item) =>
    classFilterMatches(requestedClassId, item.classId, item.className, academicYear),
  );
  if (!matched) {
    if (scope === "homeroom") {
      return {
        ok: false,
        status: 403,
        message: "Anda tidak memiliki izin untuk membuka ringkasan kelas ini.",
      };
    }
    return {
      ok: false,
      status: 400,
      message: "Kelas yang dipilih tidak ditemukan.",
    };
  }

  return { ok: true, selectedClassId: matched.classId };
}

function sumClassBuckets(buckets: readonly DailySummaryClassBucket[]): DashboardTodayOverview {
  let activeStudents = 0;
  let present = 0;
  let late = 0;
  let excused = 0;
  let sick = 0;
  let dispensasi = 0;
  let absent = 0;
  let unrecorded = 0;
  let belumHadir = 0;
  let effectiveSchoolStudents = 0;

  for (const bucket of buckets) {
    const bucketDisp = bucket.dispensasi ?? 0;
    const bucketBelumHadir = bucket.belumHadir ?? bucket.unrecorded;
    const bucketEffective =
      bucket.effectiveSchoolStudents ??
      bucket.present + bucket.late + bucket.excused + bucket.sick + bucketDisp + bucket.absent;

    activeStudents += bucket.activeStudents;
    present += bucket.present;
    late += bucket.late;
    excused += bucket.excused;
    sick += bucket.sick;
    dispensasi += bucketDisp;
    absent += bucket.absent;
    unrecorded += bucket.unrecorded;
    belumHadir += bucketBelumHadir;
    effectiveSchoolStudents += bucketEffective;
  }

  const arrivedCount = present + late;
  const attendanceCount = computeEffectiveAttendanceCount({ present, late, dispensasi });
  const attendancePercent = computeAttendancePercent(
    { present, late, dispensasi },
    effectiveSchoolStudents,
  );
  return {
    activeStudents,
    present,
    late,
    excused,
    sick,
    dispensasi,
    absent,
    unrecorded,
    belumHadir,
    effectiveSchoolStudents,
    attendanceCount,
    attendancePercent,
    arrivedCount,
    arrivedPercent:
      attendancePercent !== null
        ? attendancePercent
        : computeArrivedPercent(arrivedCount, activeStudents),
  };
}

function emptyTodayOverview(): DashboardTodayOverview {
  return {
    activeStudents: 0,
    present: 0,
    late: 0,
    excused: 0,
    sick: 0,
    dispensasi: 0,
    absent: 0,
    unrecorded: 0,
    belumHadir: 0,
    effectiveSchoolStudents: 0,
    attendanceCount: 0,
    attendancePercent: null,
    arrivedCount: 0,
    arrivedPercent: 0,
  };
}

function filterBucketsForDate(options: {
  buckets: readonly DailySummaryClassBucket[];
  scope: DashboardScope;
  selectedClassId: string | null;
  assignments: readonly HomeroomAssignment[];
  dateKey: string;
  academicYear: string;
}): DailySummaryClassBucket[] {
  const { buckets, scope, selectedClassId, assignments, dateKey, academicYear } = options;
  return buckets.filter((bucket) => {
    if (
      scope === "homeroom" &&
      !assignmentCoversClassOnDate(
        assignments,
        bucket.classId,
        bucket.className,
        dateKey,
        academicYear,
      )
    ) {
      return false;
    }
    if (
      selectedClassId &&
      !classFilterMatches(selectedClassId, bucket.classId, bucket.className, academicYear)
    ) {
      return false;
    }
    return true;
  });
}

function recordedCountOf(overview: {
  present: number;
  late: number;
  excused: number;
  sick: number;
  dispensasi?: number;
  absent: number;
}): number {
  return (
    overview.present +
    overview.late +
    overview.excused +
    overview.sick +
    (overview.dispensasi ?? 0) +
    overview.absent
  );
}

export async function buildDashboardResponse(options: {
  firestore: FirestoreClient;
  staff: StaffProfile;
  classId?: string;
  now?: Date;
  maxSummaryRebuilds?: number;
}): Promise<DashboardBuildResult> {
  const { firestore, staff } = options;
  const scope = resolveDashboardScope(staff.roles);
  if (!scope) {
    return {
      ok: false,
      status: 403,
      message: "Anda tidak memiliki izin untuk membuka ringkasan kehadiran.",
    };
  }

  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const todayDateKey = clock.dateKey;
  const requestedClassId = (options.classId ?? "").trim();

  if (scope === "duty" && requestedClassId) {
    return {
      ok: false,
      status: 403,
      message: "Anda tidak memiliki izin untuk membuka ringkasan kelas ini.",
    };
  }

  const lookbackStart = addUtcDays(todayDateKey, -(MAX_TREND_LOOKBACK_DAYS - 1));
  const [classes, assignments, schoolDaysByDate, scheduleSources] = await Promise.all([
    scope === "duty"
      ? Promise.resolve([] as ClassRecord[])
      : loadClassesForAcademicYear(firestore, settings.academicYear),
    scope === "homeroom"
      ? loadStaffHomeroomAssignments(firestore, settings.academicYear, staff.uid)
      : Promise.resolve([] as HomeroomAssignment[]),
    loadSchoolDaysInRange(firestore, scope === "duty" ? todayDateKey : lookbackStart, todayDateKey),
    loadScheduleSources(firestore, { todayOverrideDateKey: todayDateKey }),
  ]);

  const todaySchoolDay = schoolDaysByDate.get(todayDateKey) ?? null;
  const todaySchedule = resolveScheduleForDateFromSources({
    dateKey: todayDateKey,
    todayDateKey,
    weekday: clock.weekday,
    settings,
    schoolDay: todaySchoolDay,
    sources: scheduleSources,
  });

  const trendSchoolDateKeysDesc: string[] = [];
  if (scope !== "duty") {
    for (let offset = 0; offset < MAX_TREND_LOOKBACK_DAYS; offset += 1) {
      const dateKey = addUtcDays(todayDateKey, -offset);
      const daySchedule = resolveScheduleForDateFromSources({
        dateKey,
        todayDateKey,
        weekday: dateKeyToWeekday(dateKey),
        settings,
        schoolDay: schoolDaysByDate.get(dateKey) ?? null,
        sources: scheduleSources,
      });
      if (daySchedule.isSchoolDay) {
        trendSchoolDateKeysDesc.push(dateKey);
        if (trendSchoolDateKeysDesc.length >= TREND_SCHOOL_DAY_COUNT) {
          break;
        }
      }
    }
  }
  const trendSchoolDateKeys = trendSchoolDateKeysDesc.reverse();

  const scopeDateKeys =
    scope === "homeroom" ? [todayDateKey, ...trendSchoolDateKeys] : [todayDateKey];
  const visibleClasses = resolveVisibleClassesForDashboard({
    scope,
    classes,
    assignments,
    academicYear: settings.academicYear,
    dateKeys: scopeDateKeys,
  });

  const resolvedFilter = resolveClassIdFilter({
    scope,
    requestedClassId,
    visibleClasses,
    academicYear: settings.academicYear,
  });
  if (!resolvedFilter.ok) {
    return resolvedFilter;
  }
  const { selectedClassId } = resolvedFilter;

  let studentsPromise: Promise<readonly StudentRecord[]> | null = null;
  const loadStudentsLazy = (): Promise<readonly StudentRecord[]> => {
    if (!studentsPromise) {
      studentsPromise = loadStudentsForAcademicYear(firestore, settings.academicYear);
    }
    return studentsPromise;
  };

  let leavesPromise: Promise<readonly LeaveRequestRecord[]> | null = null;
  const loadLeavesLazy = async (dateKey: string) => {
    leavesPromise ??= loadApprovedLeaves(firestore);
    return selectLeavesCoveringDate(await leavesPromise, dateKey);
  };

  const todaySummary = await getOrCreateDailySummary({
    firestore,
    settings,
    dateKey: todayDateKey,
    todayDateKey,
    nowTimeHHmm: clock.timeHHmm,
    useLiveCache: true,
    preloaded: {
      classes: scope === "duty" ? undefined : classes,
      loadStudents: loadStudentsLazy,
      loadApprovedLeaves: () => loadLeavesLazy(todayDateKey),
      schoolDay: todaySchoolDay,
      scheduleSources,
    },
  });

  const todayIsFinal = !todaySchedule.isSchoolDay || Boolean(todaySummary.isFinal);
  const todayNotFinalNotice =
    todaySchedule.isSchoolDay && !todayIsFinal
      ? formatTodayNotFinalNotice(clock.timeHHmm, settings.timezone)
      : null;

  if (scope === "duty") {
    const todayOverview = todaySchedule.isSchoolDay
      ? sumClassBuckets(todaySummary.classes)
      : emptyTodayOverview();
    const arrivalHistogram = todaySchedule.isSchoolDay ? todaySummary.arrivalBuckets : [];

    return {
      ok: true,
      response: {
        scope,
        todayDateKey,
        todayWeekday: clock.weekday,
        academicYear: settings.academicYear,
        lateThresholdTime: todaySchedule.lateCutoff,
        closeScanTime: todaySchedule.closeScanTime,
        isSchoolDay: todaySchedule.isSchoolDay,
        isFinal: todayIsFinal,
        todayNotFinalNotice,
        closedReasonType: todaySchedule.closedReasonType,
        holidayName: todaySchedule.holidayName,
        selectedClassId: null,
        visibleClasses: [],
        today: todayOverview,
        classesToday: [],
        trend30Days: [],
        arrivalHistogram,
        hasAnyRecords: recordedCountOf(todayOverview) > 0,
      },
    };
  }

  const classesToday = todaySchedule.isSchoolDay
    ? filterBucketsForDate({
        buckets: todaySummary.classes,
        scope,
        selectedClassId,
        assignments,
        dateKey: todayDateKey,
        academicYear: settings.academicYear,
      })
    : [];

  const todayOverview = todaySchedule.isSchoolDay
    ? sumClassBuckets(classesToday)
    : emptyTodayOverview();

  let arrivalHistogram: DailyArrivalBucket[] = [];
  if (todaySchedule.isSchoolDay) {
    if (scope === "school" && !selectedClassId) {
      arrivalHistogram = todaySummary.arrivalBuckets;
    } else if (selectedClassId) {
      arrivalHistogram = todaySummary.arrivalBucketsByClass?.[selectedClassId] ?? [];
    } else {
      const lists = classesToday
        .map((bucket) => todaySummary.arrivalBucketsByClass?.[bucket.classId] ?? [])
        .filter((list) => list.length > 0);
      arrivalHistogram = mergeArrivalBucketLists(lists, todaySchedule.lateCutoff);
    }
  }

  const summariesByDate = new Map<string, DailyAttendanceSummaryDoc>();
  summariesByDate.set(todayDateKey, todaySummary);

  // Newest first, so the most useful days are rebuilt first when the budget is short.
  const pastDateKeys = trendSchoolDateKeys.filter((dateKey) => dateKey !== todayDateKey).reverse();
  let trendPendingDays = 0;
  let trendUnavailable = false;
  try {
    const oldest = pastDateKeys[pastDateKeys.length - 1];
    const newest = pastDateKeys[0];
    const storedByDate =
      oldest && newest
        ? await loadStoredSummariesInRange(firestore, oldest, newest)
        : new Map<string, DailyAttendanceSummaryDoc>();
    const rebuildBudget: SummaryRebuildBudget = {
      remaining: options.maxSummaryRebuilds ?? MAX_SUMMARY_REBUILDS_PER_REQUEST,
    };
    const rebuiltSummaries: DailyAttendanceSummaryDoc[] = [];
    const pastSummaries = await Promise.all(
      pastDateKeys.map((dateKey) =>
        getOrCreateDailySummary({
          firestore,
          settings,
          dateKey,
          todayDateKey,
          useLiveCache: false,
          rebuildBudget,
          persistSummary: false,
          onRebuilt: (rebuilt) => {
            rebuiltSummaries.push(rebuilt);
          },
          preloaded: {
            classes,
            loadStudents: loadStudentsLazy,
            loadApprovedLeaves: () => loadLeavesLazy(dateKey),
            schoolDay: schoolDaysByDate.get(dateKey) ?? null,
            scheduleSources,
            storedSummary: storedByDate.get(dateKey) ?? null,
          },
        }),
      ),
    );
    for (const summary of pastSummaries) {
      if (summary) {
        summariesByDate.set(summary.dateKey, summary);
      } else {
        trendPendingDays += 1;
      }
    }
    await persistRebuiltSummariesBestEffort(firestore, rebuiltSummaries);
  } catch (error) {
    // Today's figures must survive a failing trend.
    trendUnavailable = true;
    console.error("Dashboard trend failed:", error instanceof Error ? error.message : "unknown");
  }

  const trend30Days: DashboardTrendPoint[] = [];
  if (!trendUnavailable) {
    for (const dateKey of trendSchoolDateKeys) {
      const summary = summariesByDate.get(dateKey);
      if (!summary) {
        continue;
      }
      const dayBuckets = filterBucketsForDate({
        buckets: summary.classes,
        scope,
        selectedClassId,
        assignments,
        dateKey,
        academicYear: settings.academicYear,
      });
      const overview = sumClassBuckets(dayBuckets);
      trend30Days.push({
        dateKey,
        label: formatTrendLabel(dateKey),
        arrivedCount: overview.arrivedCount,
        activeStudents: overview.activeStudents,
        arrivedPercent: overview.arrivedPercent,
        present: overview.present,
        late: overview.late,
        excused: overview.excused,
        sick: overview.sick,
        dispensasi: overview.dispensasi,
        absent: overview.absent,
        unrecorded: overview.unrecorded,
        belumHadir: overview.belumHadir,
        effectiveSchoolStudents: overview.effectiveSchoolStudents,
        attendanceCount: overview.attendanceCount,
        attendancePercent: overview.attendancePercent,
      });
    }
  }

  const hasAnyRecords =
    recordedCountOf(todayOverview) > 0 || trend30Days.some((point) => recordedCountOf(point) > 0);

  return {
    ok: true,
    response: {
      scope,
      todayDateKey,
      todayWeekday: clock.weekday,
      academicYear: settings.academicYear,
      lateThresholdTime: todaySchedule.lateCutoff,
      closeScanTime: todaySchedule.closeScanTime,
      isSchoolDay: todaySchedule.isSchoolDay,
      isFinal: todayIsFinal,
      todayNotFinalNotice,
      closedReasonType: todaySchedule.closedReasonType,
      holidayName: todaySchedule.holidayName,
      selectedClassId,
      visibleClasses,
      today: todayOverview,
      classesToday,
      trend30Days,
      arrivalHistogram,
      hasAnyRecords,
      ...(trendPendingDays > 0 ? { trendPendingDays } : {}),
      ...(trendUnavailable ? { trendUnavailable } : {}),
    },
  };
}
