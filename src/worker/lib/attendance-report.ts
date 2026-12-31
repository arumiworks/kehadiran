import type { AttendanceVisibleClass } from "../../shared/attendance.ts";
import {
  type ClosedDaySummary,
  dateKeyToWeekday,
  inclusiveDayCount,
  listDateKeysInclusive,
} from "../../shared/calendar.ts";
import {
  hasSchoolWideReportsByRole,
  normalizeClassGrade,
  type StaffRole,
  WEEKDAY_LABELS,
} from "../../shared/domain.ts";
import {
  assignmentCoversAttendanceDate,
  assignmentMatchesClass,
} from "../../shared/homeroom-scope.ts";
import type {
  AttendanceReportQuery,
  AttendanceReportResponse,
  AttendanceReportRow,
  AttendanceReportSortField,
  AttendanceReportTotals,
  HomeroomSigner,
} from "../../shared/reports.ts";
import {
  computeAbsenceTotal,
  computeAttendancePercent,
  formatTodayNotFinalNotice,
  REPORT_MAX_RANGE_DAYS,
} from "../../shared/reports.ts";
import type { HomeroomAssignment, SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, SortDirection } from "../../shared/students.ts";
import { loadApprovedLeaves, selectLeavesCoveringDate } from "./attendance-engine.ts";
import {
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
} from "./attendance-store.ts";
import {
  getOrCreateDailySummary,
  loadStoredSummariesInRange,
  MAX_SUMMARY_REBUILDS_PER_REQUEST,
  persistRebuiltSummariesBestEffort,
} from "./attendance-summary.ts";
import type { StoredStaffDoc } from "./auth.ts";
import type { FirestoreClient } from "./firestore.ts";
import { loadSchoolDaysInRange } from "./school-calendar.ts";
import {
  loadActiveHomeroomAssignments,
  loadSchoolSettings,
  loadStaffHomeroomAssignments,
} from "./school-data.ts";
import {
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
  resolvePagedListLimit,
} from "./student-store.ts";

const DEFAULT_REPORT_LIMIT = 25;
const MAX_REPORT_LIMIT = 200;

export interface AttendanceReportCursor {
  v: string;
  dateKey: string;
  classId: string;
}

export type AttendanceReportBuildResult =
  | { ok: true; response: AttendanceReportResponse }
  | { ok: false; status: 400 | 403; message: string };

function emptyTotals(): AttendanceReportTotals {
  return {
    present: 0,
    late: 0,
    excused: 0,
    sick: 0,
    dispensasi: 0,
    absent: 0,
    unrecorded: 0,
    belumHadir: 0,
    effectiveSchoolStudents: 0,
    absences: 0,
    attendancePercent: null,
    recordedCount: 0,
    totalArrivals: 0,
  };
}

function hasSchoolWideReportAccess(roles: readonly StaffRole[]): boolean {
  return hasSchoolWideReportsByRole(roles);
}

function encodeReportCursor(cursor: AttendanceReportCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeReportCursor(raw: string): AttendanceReportCursor | null {
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<AttendanceReportCursor>;
    if (
      typeof parsed.v !== "string" ||
      typeof parsed.dateKey !== "string" ||
      typeof parsed.classId !== "string" ||
      !parsed.dateKey ||
      !parsed.classId
    ) {
      return null;
    }
    return { v: parsed.v, dateKey: parsed.dateKey, classId: parsed.classId };
  } catch {
    return null;
  }
}

function resolveDateRange(
  query: AttendanceReportQuery,
  todayKey: string,
): { ok: true; fromDate: string; toDate: string } | { ok: false; message: string } {
  const dateKey = query.dateKey?.trim() ?? "";
  const fromRaw = query.fromDate?.trim() ?? "";
  const toRaw = query.toDate?.trim() ?? "";

  let fromDate = todayKey;
  let toDate = todayKey;

  if (dateKey) {
    fromDate = dateKey;
    toDate = dateKey;
  } else if (fromRaw || toRaw) {
    fromDate = fromRaw || toRaw;
    toDate = toRaw || fromRaw;
  }

  if (fromDate > toDate) {
    return {
      ok: false,
      message:
        "Tanggal akhir tidak boleh lebih awal dari tanggal awal. Periksa rentang, lalu coba lagi.",
    };
  }

  const dayCount = inclusiveDayCount(fromDate, toDate);
  if (dayCount > REPORT_MAX_RANGE_DAYS) {
    return {
      ok: false,
      message: `Rentang tanggal rekap maksimal ${REPORT_MAX_RANGE_DAYS} hari. Persempit tanggal awal dan akhir, lalu coba lagi.`,
    };
  }

  return { ok: true, fromDate, toDate };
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

function assignmentCoversClassInRange(
  assignment: HomeroomAssignment,
  dateKeys: readonly string[],
  academicYear: string,
): boolean {
  return dateKeys.some((dateKey) =>
    assignmentCoversAttendanceDate(assignment, dateKey, academicYear),
  );
}

function resolveVisibleClasses(options: {
  schoolWide: boolean;
  classes: readonly ClassRecord[];
  assignments: readonly HomeroomAssignment[];
  academicYear: string;
  dateKeys: readonly string[];
}): AttendanceVisibleClass[] {
  const { schoolWide, classes, assignments, academicYear, dateKeys } = options;
  const visible = new Map<string, AttendanceVisibleClass>();

  if (schoolWide) {
    for (const cls of classes) {
      visible.set(cls.id, { classId: cls.id, className: cls.name });
    }
  } else {
    for (const assignment of assignments) {
      if (!assignmentCoversClassInRange(assignment, dateKeys, academicYear)) {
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

async function loadHomeroomSignerMap(
  firestore: FirestoreClient,
  academicYear: string,
  classes: readonly ClassRecord[],
): Promise<Map<string, HomeroomSigner>> {
  const signerByClassId = new Map<string, HomeroomSigner>();
  try {
    const [activeAssignments, staffRows] = await Promise.all([
      loadActiveHomeroomAssignments(firestore, academicYear),
      firestore.runQuery<Partial<StoredStaffDoc>>({ from: [{ collectionId: "staff" }] }),
    ]);
    const staffByUid = new Map<string, { name: string; nip: string | null }>();
    for (const row of staffRows) {
      const uid = row.data.uid ?? row.id;
      if (typeof row.data.name === "string" && row.data.name.trim().length > 0) {
        staffByUid.set(uid, {
          name: row.data.name.trim(),
          nip:
            typeof row.data.nip === "string" && row.data.nip.trim().length > 0
              ? row.data.nip.trim()
              : null,
        });
      }
    }
    for (const assignment of activeAssignments) {
      const staff = staffByUid.get(assignment.staffUid);
      if (!staff) {
        continue;
      }
      const matchedClass = classes.find((cls) =>
        assignmentMatchesClass(assignment, cls.id, cls.name, academicYear),
      );
      if (matchedClass && !signerByClassId.has(matchedClass.id)) {
        signerByClassId.set(matchedClass.id, staff);
      }
      if (!signerByClassId.has(assignment.classId)) {
        signerByClassId.set(assignment.classId, staff);
      }
    }
  } catch {
    // Best-effort lookup so mocks without staff/assignment queries keep working.
  }
  return signerByClassId;
}

function addRowToTotals(totals: AttendanceReportTotals, row: AttendanceReportRow): void {
  const dispensasi = row.dispensasi ?? 0;
  const belumHadir = row.belumHadir ?? row.unrecorded;
  const effectiveSchoolStudents =
    row.effectiveSchoolStudents ??
    row.present + row.late + row.excused + row.sick + dispensasi + row.absent;
  const absences = row.absences ?? computeAbsenceTotal(row);

  totals.present += row.present;
  totals.late += row.late;
  totals.excused += row.excused;
  totals.sick += row.sick;
  totals.dispensasi = (totals.dispensasi ?? 0) + dispensasi;
  totals.absent += row.absent;
  totals.unrecorded += row.unrecorded;
  totals.belumHadir = (totals.belumHadir ?? 0) + belumHadir;
  totals.effectiveSchoolStudents = (totals.effectiveSchoolStudents ?? 0) + effectiveSchoolStudents;
  totals.absences = (totals.absences ?? 0) + absences;
  totals.recordedCount += row.recordedCount;
  totals.totalArrivals += row.totalArrivals;
}

function getReportSortValue(
  row: AttendanceReportRow,
  sortField: AttendanceReportSortField,
): string {
  if (sortField === "dateKey") {
    return row.dateKey;
  }
  if (sortField === "className") {
    return row.className;
  }
  return String(row[sortField] ?? 0);
}

function compareReportRows(
  left: AttendanceReportRow,
  right: AttendanceReportRow,
  sortField: AttendanceReportSortField,
  direction: SortDirection,
): number {
  const factor = direction === "asc" ? 1 : -1;

  if (sortField === "dateKey" || sortField === "className") {
    const primary =
      sortField === "dateKey"
        ? left.dateKey.localeCompare(right.dateKey)
        : idCollator.compare(left.className, right.className);
    if (primary !== 0) {
      return factor * primary;
    }
  } else {
    const primary = (left[sortField] ?? 0) - (right[sortField] ?? 0);
    if (primary !== 0) {
      return factor * primary;
    }
  }

  if (sortField !== "dateKey") {
    const byDate = right.dateKey.localeCompare(left.dateKey);
    if (byDate !== 0) {
      return byDate;
    }
  }

  if (sortField !== "className") {
    const byClassName = idCollator.compare(left.className, right.className);
    if (byClassName !== 0) {
      return byClassName;
    }
  }

  const byDateKey = left.dateKey.localeCompare(right.dateKey);
  if (byDateKey !== 0) {
    return byDateKey;
  }
  return left.classId.localeCompare(right.classId);
}

function paginateReportRows(options: {
  rows: readonly AttendanceReportRow[];
  sortField: AttendanceReportSortField;
  direction: SortDirection;
  limit: number;
  cursor: AttendanceReportCursor | null;
}): { page: AttendanceReportRow[]; nextCursor: string | null } {
  const { rows, sortField, direction, limit, cursor } = options;
  let startIndex = 0;

  if (cursor) {
    const exactIndex = rows.findIndex(
      (row) => row.dateKey === cursor.dateKey && row.classId === cursor.classId,
    );
    if (exactIndex >= 0) {
      startIndex = exactIndex + 1;
    } else {
      const fallbackIndex = rows.findIndex((row) => {
        const compared = compareReportRows(
          row,
          {
            dateKey: cursor.dateKey,
            classId: cursor.classId,
            className: sortField === "className" ? cursor.v : row.className,
            present: sortField === "present" ? Number(cursor.v) : row.present,
            late: sortField === "late" ? Number(cursor.v) : row.late,
            excused: sortField === "excused" ? Number(cursor.v) : row.excused,
            sick: sortField === "sick" ? Number(cursor.v) : row.sick,
            dispensasi: sortField === "dispensasi" ? Number(cursor.v) : (row.dispensasi ?? 0),
            absent: sortField === "absent" ? Number(cursor.v) : row.absent,
            unrecorded: sortField === "unrecorded" ? Number(cursor.v) : row.unrecorded,
            recordedCount: row.recordedCount,
            totalArrivals: row.totalArrivals,
          },
          sortField,
          direction,
        );
        return compared > 0;
      });
      startIndex = fallbackIndex >= 0 ? fallbackIndex : rows.length;
    }
  }

  const page = rows.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < rows.length;
  const lastItem = page[page.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodeReportCursor({
          v: getReportSortValue(lastItem, sortField),
          dateKey: lastItem.dateKey,
          classId: lastItem.classId,
        })
      : null;

  return { page: [...page], nextCursor };
}

export async function buildAttendanceReport(options: {
  firestore: FirestoreClient;
  staff: StaffProfile;
  query: AttendanceReportQuery;
  now?: Date;
}): Promise<AttendanceReportBuildResult> {
  const { firestore, staff, query } = options;
  const settings: SchoolSettings = await loadSchoolSettings(firestore);
  const todayClock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const range = resolveDateRange(query, todayClock.dateKey);
  if (!range.ok) {
    return { ok: false, status: 400, message: range.message };
  }

  const schoolWide = hasSchoolWideReportAccess(staff.roles);
  const assignments = schoolWide
    ? []
    : await loadStaffHomeroomAssignments(firestore, settings.academicYear, staff.uid);

  const dateKeys = listDateKeysInclusive(range.fromDate, range.toDate);
  // biome-ignore lint/complexity/useMathMinMax: YYYY-MM-DD strings; Math.min would return NaN.
  const effectiveToDate = range.toDate <= todayClock.dateKey ? range.toDate : todayClock.dateKey;

  const [classes, schoolDaysByDate, scheduleSources, storedSummariesByDate] = await Promise.all([
    loadClassesForAcademicYear(firestore, settings.academicYear),
    loadSchoolDaysInRange(firestore, range.fromDate, range.toDate),
    loadScheduleSources(firestore, { todayOverrideDateKey: todayClock.dateKey }),
    range.fromDate <= effectiveToDate
      ? loadStoredSummariesInRange(firestore, range.fromDate, effectiveToDate)
      : Promise.resolve(new Map()),
  ]);

  const classById = new Map<string, ClassRecord>(classes.map((cls) => [cls.id, cls]));
  const signerByClassId = await loadHomeroomSignerMap(firestore, settings.academicYear, classes);

  let studentsPromise: ReturnType<typeof loadStudentsForAcademicYear> | null = null;
  const loadStudentsLazy = () => {
    if (!studentsPromise) {
      studentsPromise = loadStudentsForAcademicYear(firestore, settings.academicYear);
    }
    return studentsPromise;
  };

  let leavesPromise: ReturnType<typeof loadApprovedLeaves> | null = null;
  const loadLeavesLazy = async (dateKey: string) => {
    leavesPromise ??= loadApprovedLeaves(firestore);
    return selectLeavesCoveringDate(await leavesPromise, dateKey);
  };

  const visibleClasses = resolveVisibleClasses({
    schoolWide,
    classes,
    assignments,
    academicYear: settings.academicYear,
    dateKeys,
  });

  const classIdFilter = (query.classId ?? "").trim();
  if (classIdFilter && !schoolWide) {
    const allowed = visibleClasses.some((item) =>
      classFilterMatches(classIdFilter, item.classId, item.className, settings.academicYear),
    );
    if (!allowed) {
      return {
        ok: false,
        status: 403,
        message: "Anda tidak memiliki izin untuk membuka rekap kelas ini.",
      };
    }
  }

  const matchedFilterClass = classIdFilter
    ? (visibleClasses.find((item) =>
        classFilterMatches(classIdFilter, item.classId, item.className, settings.academicYear),
      ) ?? null)
    : null;

  const sortField: AttendanceReportSortField = query.sort ?? "dateKey";
  const direction: SortDirection = query.dir ?? (sortField === "dateKey" ? "desc" : "asc");
  const resolvedLimit = resolvePagedListLimit(query.limit, DEFAULT_REPORT_LIMIT, MAX_REPORT_LIMIT);
  const listAll = resolvedLimit.mode === "all";
  const limit = listAll ? 0 : resolvedLimit.limit;

  let decodedCursor: AttendanceReportCursor | null = null;
  if (!listAll && query.cursor && query.cursor.trim().length > 0) {
    decodedCursor = decodeReportCursor(query.cursor.trim());
    if (!decodedCursor) {
      return {
        ok: false,
        status: 400,
        message: "Penanda halaman rekap tidak valid. Muat ulang rekap dari awal.",
      };
    }
  }

  const activeDateKeys = dateKeys.filter((dateKey) => dateKey <= todayClock.dateKey);
  const rebuiltSummaries: Awaited<ReturnType<typeof getOrCreateDailySummary>>[] = [];
  const dayResults: Array<{
    dateKey: string;
    weekday: ReturnType<typeof dateKeyToWeekday>;
    effectiveSchedule: ReturnType<typeof resolveScheduleForDateFromSources>;
    summary: Awaited<ReturnType<typeof getOrCreateDailySummary>>;
  }> = new Array(activeDateKeys.length);

  // Bounded concurrency of 6 matches Cloudflare Workers' simultaneous outgoing connection limit.
  const REPORT_FETCH_CONCURRENCY = 6;
  for (let start = 0; start < activeDateKeys.length; start += REPORT_FETCH_CONCURRENCY) {
    const slice = activeDateKeys.slice(start, start + REPORT_FETCH_CONCURRENCY);
    const chunk = await Promise.all(
      slice.map(async (dateKey) => {
        const weekday = dateKeyToWeekday(dateKey);
        const schoolDay = schoolDaysByDate.get(dateKey) ?? null;
        const effectiveSchedule = resolveScheduleForDateFromSources({
          dateKey,
          todayDateKey: todayClock.dateKey,
          weekday,
          settings,
          schoolDay,
          sources: scheduleSources,
        });
        const summary = await getOrCreateDailySummary({
          firestore,
          settings,
          dateKey,
          todayDateKey: todayClock.dateKey,
          nowTimeHHmm: todayClock.timeHHmm,
          useLiveCache: false,
          persistSummary: false,
          onRebuilt: (rebuilt) => {
            rebuiltSummaries.push(rebuilt);
          },
          preloaded: {
            classes,
            loadStudents: loadStudentsLazy,
            loadApprovedLeaves: () => loadLeavesLazy(dateKey),
            schoolDay,
            scheduleSources,
            storedSummary: storedSummariesByDate.get(dateKey) ?? null,
          },
        });
        return { dateKey, weekday, effectiveSchedule, summary };
      }),
    );
    for (let idx = 0; idx < chunk.length; idx += 1) {
      dayResults[start + idx] = chunk[idx] as (typeof dayResults)[number];
    }
  }

  // Persist at most 8 newest rebuilt days in a single batch commit to stay under the 50-call limit.
  if (rebuiltSummaries.length > 0) {
    const toPersist = [...rebuiltSummaries]
      .sort((left, right) => right.dateKey.localeCompare(left.dateKey))
      .slice(0, MAX_SUMMARY_REBUILDS_PER_REQUEST);
    await persistRebuiltSummariesBestEffort(firestore, toPersist);
  }

  const rows: AttendanceReportRow[] = [];
  const closedDays: ClosedDaySummary[] = [];
  let isFinal = true;
  let todayNotFinalNotice: string | null = null;
  let scopedClosedReason: string | null = null;

  for (const { dateKey, weekday, effectiveSchedule, summary } of dayResults) {
    if (!effectiveSchedule.isSchoolDay && effectiveSchedule.closedReasonType) {
      closedDays.push({
        dateKey,
        reasonType: effectiveSchedule.closedReasonType,
        name: effectiveSchedule.holidayName ?? `Hari ${WEEKDAY_LABELS[weekday]} bukan hari sekolah`,
        kind: effectiveSchedule.holidayKind,
      });
    }

    if (
      dateKey === todayClock.dateKey &&
      effectiveSchedule.isSchoolDay &&
      summary.isFinal === false
    ) {
      isFinal = false;
      todayNotFinalNotice = formatTodayNotFinalNotice(todayClock.timeHHmm, settings.timezone);
    }

    if (
      range.fromDate === range.toDate &&
      matchedFilterClass &&
      effectiveSchedule.isSchoolDay &&
      summary.scopedClosedClasses?.[matchedFilterClass.classId]
    ) {
      scopedClosedReason = summary.scopedClosedClasses[matchedFilterClass.classId] ?? null;
      if (scopedClosedReason && closedDays.length === 0) {
        closedDays.push({
          dateKey,
          reasonType: "holiday",
          name: scopedClosedReason,
          kind: "school",
        });
      }
    }

    if (!effectiveSchedule.isSchoolDay && summary.classes.length === 0) {
      continue;
    }

    for (const bucket of summary.classes) {
      if (
        !schoolWide &&
        !assignmentCoversClassOnDate(
          assignments,
          bucket.classId,
          bucket.className,
          dateKey,
          settings.academicYear,
        )
      ) {
        continue;
      }

      const dispensasi = bucket.dispensasi ?? 0;
      const recordedCount =
        bucket.present + bucket.late + bucket.excused + bucket.sick + dispensasi + bucket.absent;
      if (recordedCount === 0 && bucket.unrecorded === 0) {
        continue;
      }
      const belumHadir = bucket.belumHadir ?? bucket.unrecorded;
      const effectiveSchoolStudents = bucket.effectiveSchoolStudents ?? recordedCount;
      const absences = computeAbsenceTotal(bucket);
      const attendancePercent = computeAttendancePercent(
        { present: bucket.present, late: bucket.late, dispensasi },
        effectiveSchoolStudents,
      );
      const clsRecord = classById.get(bucket.classId);
      const grade = normalizeClassGrade(clsRecord?.grade, bucket.className);
      const homeroomTeacherName = signerByClassId.get(bucket.classId)?.name ?? null;

      rows.push({
        dateKey,
        classId: bucket.classId,
        className: bucket.className,
        grade,
        homeroomTeacherName,
        activeStudentCount: bucket.activeStudents,
        present: bucket.present,
        late: bucket.late,
        excused: bucket.excused,
        sick: bucket.sick,
        dispensasi,
        absent: bucket.absent,
        unrecorded: bucket.unrecorded,
        belumHadir,
        effectiveSchoolStudents,
        absences,
        attendancePercent,
        recordedCount,
        totalArrivals: bucket.present + bucket.late,
      });
    }
  }

  const filtered = rows
    .filter((row) =>
      classFilterMatches(classIdFilter, row.classId, row.className, settings.academicYear),
    )
    .sort((left, right) => compareReportRows(left, right, sortField, direction));

  const totals = emptyTotals();
  for (const row of filtered) {
    addRowToTotals(totals, row);
  }
  totals.attendancePercent = computeAttendancePercent(
    { present: totals.present, late: totals.late, dispensasi: totals.dispensasi ?? 0 },
    totals.effectiveSchoolStudents ?? 0,
  );

  const paged = listAll
    ? { page: filtered, nextCursor: null }
    : paginateReportRows({
        rows: filtered,
        sortField,
        direction,
        limit,
        cursor: decodedCursor,
      });

  const homeroomSigner = matchedFilterClass
    ? (signerByClassId.get(matchedFilterClass.classId) ?? null)
    : null;

  return {
    ok: true,
    response: {
      fromDate: range.fromDate,
      toDate: range.toDate,
      academicYear: settings.academicYear,
      rows: paged.page,
      nextCursor: paged.nextCursor,
      filteredCount: filtered.length,
      totals,
      visibleClasses,
      closedDays,
      isFinal,
      todayNotFinalNotice,
      schoolCity: settings.schoolCity ?? null,
      homeroomSigner,
      scopedClosedReason,
    },
  };
}
