import type {
  AttendanceEntryRecord,
  AttendanceListQuery,
  AttendanceListResponse,
  AttendanceListRow,
  AttendanceListSortField,
  AttendanceListStatusFilter,
  AttendanceVisibleClass,
} from "../../shared/attendance.ts";
import { extractEntryFacts, isStudentActiveOnDate } from "../../shared/attendance-status.ts";
import {
  type DayStatusSummary,
  resolveStudentHolidayForDate,
  type ScopedHolidayItem,
} from "../../shared/calendar.ts";
import { normalizeClassGrade, type SchoolGrade, type Weekday } from "../../shared/domain.ts";
import { type LeaveRequestRecord, leaveTypeToAttendanceStatus } from "../../shared/leaves.ts";
import type { HomeroomAssignment, StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, SortDirection, StudentRecord } from "../../shared/students.ts";
import { normalizeStudentName } from "../../shared/students.ts";
import {
  canCorrectAttendanceClass,
  canViewAttendanceClass,
  hasSchoolWideAttendanceList,
  resolveClassIdFilter,
  resolveVisibleClasses,
} from "./attendance-access.ts";
import { loadApprovedLeavesCoveringDate } from "./attendance-engine.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
} from "./attendance-store.ts";
import type { FirestoreClient } from "./firestore.ts";
import {
  decodeStudentCursor,
  encodeStudentCursor,
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
  resolvePagedListLimit,
  type StudentPageCursor,
} from "./student-store.ts";

const DEFAULT_LIST_LIMIT = 25;
const MAX_LIST_LIMIT = 200;

export async function loadAttendanceEntriesForDate(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<AttendanceEntryRecord[]> {
  const rows = await firestore.runQuery<Partial<AttendanceEntryRecord>>(
    { from: [{ collectionId: "entries" }] },
    `attendanceDays/${dateKey}`,
  );
  return rows.map((row) => hydrateAttendanceEntry(row.id, row.data));
}

function getAttendanceSortValue(
  row: AttendanceListRow,
  sortField: AttendanceListSortField,
): string {
  if (sortField === "arrivalTime") {
    return row.arrivalTime ?? "";
  }
  return normalizeStudentName(row.studentName);
}

function compareAttendanceRows(
  left: AttendanceListRow,
  right: AttendanceListRow,
  sortField: AttendanceListSortField,
  direction: SortDirection,
): number {
  const factor = direction === "asc" ? 1 : -1;

  if (sortField === "arrivalTime") {
    const leftMissing = left.arrivalTime === null;
    const rightMissing = right.arrivalTime === null;
    if (leftMissing !== rightMissing) {
      return leftMissing ? 1 : -1;
    }
  }

  const cmp = idCollator.compare(
    getAttendanceSortValue(left, sortField),
    getAttendanceSortValue(right, sortField),
  );
  if (cmp !== 0) {
    return factor * cmp;
  }
  return left.studentId.localeCompare(right.studentId);
}

function rowMatchesStatus(row: AttendanceListRow, status: AttendanceListStatusFilter): boolean {
  if (status === "all") {
    return true;
  }
  if (status === "unrecorded") {
    return row.kind === "unrecorded";
  }
  return row.kind === "recorded" && row.status === status;
}

function computeCanCancelManual(options: {
  entry: AttendanceEntryRecord;
  staff: Pick<StaffProfile, "roles">;
  actorUid?: string;
  dateKey: string;
  todayDateKey?: string;
}): boolean {
  const facts = extractEntryFacts(options.entry);
  if (!facts.manualEvent || facts.manualEvent.cancelledAt) {
    return false;
  }
  if (options.staff.roles.includes("admin")) {
    return true;
  }
  return (
    options.staff.roles.includes("duty_teacher") &&
    Boolean(options.todayDateKey && options.dateKey === options.todayDateKey) &&
    Boolean(options.actorUid && facts.manualEvent.actorUid === options.actorUid)
  );
}

export function buildAttendanceListRows(options: {
  dateKey: string;
  academicYear: string;
  staff: Pick<StaffProfile, "roles">;
  assignments: readonly HomeroomAssignment[];
  students: readonly StudentRecord[];
  entries: readonly AttendanceEntryRecord[];
  approvedLeaves?: ReadonlyMap<string, LeaveRequestRecord>;
  includeUnrecorded?: boolean;
  canRecordAbsenceDay?: boolean;
  scopedHolidays?: readonly ScopedHolidayItem[];
  classGradeById?: ReadonlyMap<string, SchoolGrade | null>;
  isFinal?: boolean;
  todayDateKey?: string;
  lateCutoff?: string;
  actorUid?: string;
}): AttendanceListRow[] {
  const includeUnrecorded = options.includeUnrecorded ?? true;
  const scopedHolidays = options.scopedHolidays ?? [];
  const entriesByStudentId = new Map(options.entries.map((entry) => [entry.studentId, entry]));
  const rows: AttendanceListRow[] = [];
  const seenStudentIds = new Set<string>();
  const lateCutoff = options.lateCutoff ?? "07:00";

  const decorateExistingEntry = (entry: AttendanceEntryRecord): AttendanceListRow => {
    const canCorrect = canCorrectAttendanceClass({
      staff: options.staff,
      assignments: options.assignments,
      classId: entry.classId,
      className: entry.className,
      academicYear: entry.academicYear || options.academicYear,
    });
    const facts = extractEntryFacts(entry);
    const approvedLeave = options.approvedLeaves?.get(entry.studentId);
    const hasEffectiveArrival = Boolean(
      facts.scanEvent || (facts.manualEvent && !facts.manualEvent.cancelledAt),
    );
    const projected: AttendanceEntryRecord =
      approvedLeave && entry.source !== "leave"
        ? {
            ...entry,
            status: leaveTypeToAttendanceStatus(approvedLeave.type),
            source: "leave",
            reason: approvedLeave.description || entry.reason,
            approvedLeaveId: approvedLeave.id,
            approvedLeaveType: approvedLeave.type,
            hasLeaveScanConflict: hasEffectiveArrival,
          }
        : entry;

    return {
      ...projected,
      kind: "recorded",
      canCorrect,
      canCancelManual: computeCanCancelManual({
        entry: projected,
        staff: options.staff,
        actorUid: options.actorUid,
        dateKey: options.dateKey,
        todayDateKey: options.todayDateKey,
      }),
      canDeleteCorrection: Boolean(facts.correction) && canCorrect,
    };
  };

  for (const student of options.students) {
    if (student.academicYear !== options.academicYear) {
      continue;
    }

    const entry = entriesByStudentId.get(student.id);
    if (entry) {
      if (
        !canViewAttendanceClass({
          staff: options.staff,
          assignments: options.assignments,
          classId: entry.classId,
          className: entry.className,
          academicYear: entry.academicYear || options.academicYear,
          dateKey: options.dateKey,
        })
      ) {
        continue;
      }

      rows.push(decorateExistingEntry(entry));
      seenStudentIds.add(student.id);
      continue;
    }

    if (!includeUnrecorded) {
      continue;
    }
    if (!student.active && !student.activePeriods?.length) {
      continue;
    }
    if (!isStudentActiveOnDate(student, options.dateKey)) {
      continue;
    }

    if (scopedHolidays.length > 0) {
      const grade = normalizeClassGrade(
        options.classGradeById?.get(student.classId),
        student.className,
      );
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
      !canViewAttendanceClass({
        staff: options.staff,
        assignments: options.assignments,
        classId: student.classId,
        className: student.className,
        academicYear: student.academicYear,
        dateKey: options.dateKey,
      })
    ) {
      continue;
    }

    const canCorrect = canCorrectAttendanceClass({
      staff: options.staff,
      assignments: options.assignments,
      classId: student.classId,
      className: student.className,
      academicYear: student.academicYear,
    });
    const approvedLeave = options.approvedLeaves?.get(student.id);
    if (approvedLeave) {
      rows.push({
        kind: "recorded",
        id: student.id,
        dateKey: options.dateKey,
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        classId: student.classId,
        className: student.className,
        academicYear: student.academicYear,
        status: leaveTypeToAttendanceStatus(approvedLeave.type),
        arrivalTime: null,
        lateThresholdTime: lateCutoff,
        source: "leave",
        reason: approvedLeave.description,
        recordedAt: approvedLeave.verifiedAt ?? approvedLeave.createdAt,
        recordedBy: approvedLeave.verifiedBy ?? approvedLeave.createdBy,
        recordedByName: approvedLeave.verifiedByName ?? approvedLeave.createdByName,
        updatedAt: approvedLeave.updatedAt,
        updatedBy: approvedLeave.verifiedBy ?? approvedLeave.createdBy,
        approvedLeaveId: approvedLeave.id,
        approvedLeaveType: approvedLeave.type,
        hasLeaveScanConflict: false,
        canCorrect,
        canCancelManual: false,
        canDeleteCorrection: false,
      });
      seenStudentIds.add(student.id);
      continue;
    }

    if (options.isFinal) {
      rows.push({
        kind: "recorded",
        id: student.id,
        dateKey: options.dateKey,
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        classId: student.classId,
        className: student.className,
        academicYear: student.academicYear,
        status: "absent",
        arrivalTime: null,
        lateThresholdTime: lateCutoff,
        source: "auto_alfa",
        reason: null,
        recordedAt: "",
        recordedBy: "system",
        recordedByName: "Sistem otomatis",
        updatedAt: "",
        updatedBy: "system",
        isAutoAlfaVirtual: true,
        canCorrect,
        canCancelManual: false,
        canDeleteCorrection: false,
      });
      seenStudentIds.add(student.id);
      continue;
    }

    rows.push({
      kind: "unrecorded",
      id: student.id,
      dateKey: options.dateKey,
      studentId: student.id,
      nisn: student.nisn,
      studentName: student.name,
      classId: student.classId,
      className: student.className,
      academicYear: student.academicYear,
      status: null,
      arrivalTime: null,
      canCorrect: false,
      canRecordAbsence: Boolean(options.canRecordAbsenceDay && canCorrect),
      pendingState: "belum_hadir",
    });
    seenStudentIds.add(student.id);
  }

  for (const entry of options.entries) {
    if (seenStudentIds.has(entry.studentId)) {
      continue;
    }
    if (
      !canViewAttendanceClass({
        staff: options.staff,
        assignments: options.assignments,
        classId: entry.classId,
        className: entry.className,
        academicYear: entry.academicYear || options.academicYear,
        dateKey: options.dateKey,
      })
    ) {
      continue;
    }

    rows.push(decorateExistingEntry(entry));
  }

  return rows;
}

export function filterSortAndPaginateAttendance(options: {
  rows: readonly AttendanceListRow[];
  query: AttendanceListQuery;
  classes: readonly ClassRecord[];
  academicYear: string;
  dateKey: string;
  visibleClasses: AttendanceVisibleClass[];
  canCorrectAny: boolean;
  dayStatus?: DayStatusSummary;
  isFinal?: boolean;
  closeScanTime?: string;
}): { ok: true; response: AttendanceListResponse } | { ok: false; message: string } {
  const status: AttendanceListStatusFilter = options.query.status ?? "all";
  const sortField: AttendanceListSortField = options.query.sort ?? "studentName";
  const direction: SortDirection = options.query.dir ?? "asc";
  const resolvedLimit = resolvePagedListLimit(
    options.query.limit,
    DEFAULT_LIST_LIMIT,
    MAX_LIST_LIMIT,
  );
  const listAll = resolvedLimit.mode === "all";
  const limit = listAll ? 0 : resolvedLimit.limit;

  const classIdFilter = resolveClassIdFilter(
    options.query.classId ?? "",
    options.classes,
    options.academicYear,
  );

  let decodedCursor: StudentPageCursor | null = null;
  if (!listAll && options.query.cursor && options.query.cursor.trim().length > 0) {
    decodedCursor = decodeStudentCursor(options.query.cursor.trim());
    if (!decodedCursor) {
      return { ok: false, message: "Parameter cursor paginasi tidak valid." };
    }
  }

  const scoped = options.rows.filter((row) => {
    if (classIdFilter && row.classId !== classIdFilter) {
      return false;
    }
    return true;
  });

  const recordedCount = scoped.filter((row) => row.kind === "recorded").length;
  const unrecordedCount = scoped.filter((row) => row.kind === "unrecorded").length;
  const filtered = scoped.filter((row) => rowMatchesStatus(row, status));
  const sorted = [...filtered].sort((left, right) =>
    compareAttendanceRows(left, right, sortField, direction),
  );

  const extraMeta = {
    ...(options.dayStatus ? { dayStatus: options.dayStatus } : {}),
    ...(options.isFinal !== undefined ? { isFinal: options.isFinal } : {}),
    ...(options.closeScanTime ? { closeScanTime: options.closeScanTime } : {}),
  };

  if (listAll) {
    return {
      ok: true,
      response: {
        dateKey: options.dateKey,
        academicYear: options.academicYear,
        rows: sorted,
        nextCursor: null,
        filteredCount: sorted.length,
        recordedCount,
        unrecordedCount,
        visibleClasses: options.visibleClasses,
        canCorrectAny: options.canCorrectAny,
        ...extraMeta,
      },
    };
  }

  let startIndex = 0;
  if (decodedCursor) {
    const exactIndex = sorted.findIndex((item) => item.studentId === decodedCursor.id);
    if (exactIndex >= 0) {
      startIndex = exactIndex + 1;
    } else {
      const factor = direction === "asc" ? 1 : -1;
      const fallbackIndex = sorted.findIndex((item) => {
        if (sortField === "arrivalTime") {
          const itemMissing = item.arrivalTime === null;
          const cursorMissing = decodedCursor.v.length === 0;
          if (itemMissing !== cursorMissing) {
            return itemMissing;
          }
        }
        const cmp = idCollator.compare(getAttendanceSortValue(item, sortField), decodedCursor.v);
        if (cmp !== 0) {
          return factor * cmp > 0;
        }
        return item.studentId.localeCompare(decodedCursor.id) > 0;
      });
      startIndex = fallbackIndex >= 0 ? fallbackIndex : sorted.length;
    }
  }

  const page = sorted.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < sorted.length;
  const lastItem = page[page.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodeStudentCursor({
          v: getAttendanceSortValue(lastItem, sortField),
          id: lastItem.studentId,
        })
      : null;

  return {
    ok: true,
    response: {
      dateKey: options.dateKey,
      academicYear: options.academicYear,
      rows: page,
      nextCursor,
      filteredCount: sorted.length,
      recordedCount,
      unrecordedCount,
      visibleClasses: options.visibleClasses,
      canCorrectAny: options.canCorrectAny,
      ...extraMeta,
    },
  };
}

export async function listAttendanceForViewer(options: {
  firestore: FirestoreClient;
  staff: StaffProfile;
  assignments: readonly HomeroomAssignment[];
  academicYear: string;
  effectiveDays: readonly Weekday[];
  todayDateKey: string;
  nowTimeHHmm?: string;
  dateKey: string;
  query: AttendanceListQuery;
}): Promise<
  { ok: true; response: AttendanceListResponse } | { ok: false; status: 400 | 403; message: string }
> {
  const isFuture = options.dateKey > options.todayDateKey;
  const [classes, students, entries, schoolDaySnap, scheduleSources, approvedLeaves] =
    await Promise.all([
      loadClassesForAcademicYear(options.firestore, options.academicYear),
      loadStudentsForAcademicYear(options.firestore, options.academicYear),
      loadAttendanceEntriesForDate(options.firestore, options.dateKey),
      options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${options.dateKey}`),
      loadScheduleSources(options.firestore, {
        todayOverrideDateKey:
          options.dateKey === options.todayDateKey ? options.todayDateKey : undefined,
      }),
      isFuture
        ? Promise.resolve(new Map<string, LeaveRequestRecord>())
        : loadApprovedLeavesCoveringDate(options.firestore, options.dateKey),
    ]);

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: options.dateKey,
    todayDateKey: options.todayDateKey,
    settings: {
      effectiveDays: options.effectiveDays,
      lateThresholdTime: "07:00",
    },
    schoolDaySnap,
    sources: scheduleSources,
  });
  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );
  const dayStatus: DayStatusSummary = {
    isSchoolDay: effectiveSchedule.isSchoolDay,
    isFuture,
    isForcedOpen: effectiveSchedule.isForcedOpen,
    closedReasonType: effectiveSchedule.closedReasonType,
    holidayName: effectiveSchedule.holidayName,
    holidayKind: effectiveSchedule.holidayKind,
  };
  const isFinal =
    !isFuture &&
    dayStatus.isSchoolDay &&
    (options.dateKey < options.todayDateKey ||
      (options.nowTimeHHmm !== undefined &&
        options.nowTimeHHmm >= effectiveSchedule.closeScanTime));

  const visibleClasses = resolveVisibleClasses({
    staff: options.staff,
    assignments: options.assignments,
    classes,
    academicYear: options.academicYear,
    dateKey: options.dateKey,
  });

  const classIdFilter = resolveClassIdFilter(
    options.query.classId ?? "",
    classes,
    options.academicYear,
  );
  if (classIdFilter) {
    const requestedClass = classes.find((cls) => cls.id === classIdFilter);
    const canViewRequested = requestedClass
      ? canViewAttendanceClass({
          staff: options.staff,
          assignments: options.assignments,
          classId: requestedClass.id,
          className: requestedClass.name,
          academicYear: options.academicYear,
          dateKey: options.dateKey,
        })
      : visibleClasses.some((cls) => cls.classId === classIdFilter);

    if (!canViewRequested && !hasSchoolWideAttendanceList(options.staff)) {
      return {
        ok: false,
        status: 403,
        message: "Anda tidak memiliki izin untuk melihat absensi kelas ini.",
      };
    }
  }

  const rows = buildAttendanceListRows({
    dateKey: options.dateKey,
    academicYear: options.academicYear,
    staff: options.staff,
    assignments: options.assignments,
    students,
    entries,
    approvedLeaves: dayStatus.isSchoolDay && !isFuture ? approvedLeaves : undefined,
    includeUnrecorded: dayStatus.isSchoolDay && !isFuture,
    canRecordAbsenceDay: dayStatus.isSchoolDay && !isFuture,
    scopedHolidays: effectiveSchedule.scopedHolidays,
    classGradeById,
    isFinal,
    todayDateKey: options.todayDateKey,
    lateCutoff: effectiveSchedule.lateCutoff,
    actorUid: options.staff.uid,
  });

  const canCorrectAny =
    visibleClasses.some((cls) =>
      canCorrectAttendanceClass({
        staff: options.staff,
        assignments: options.assignments,
        classId: cls.classId,
        className: cls.className,
        academicYear: options.academicYear,
      }),
    ) ||
    rows.some(
      (row) => row.canCorrect || (row.kind === "unrecorded" && Boolean(row.canRecordAbsence)),
    );

  const paged = filterSortAndPaginateAttendance({
    rows,
    query: options.query,
    classes,
    academicYear: options.academicYear,
    dateKey: options.dateKey,
    visibleClasses,
    canCorrectAny,
    dayStatus,
    isFinal,
    closeScanTime: effectiveSchedule.closeScanTime,
  });

  if (!paged.ok) {
    return { ok: false, status: 400, message: paged.message };
  }

  return paged;
}
