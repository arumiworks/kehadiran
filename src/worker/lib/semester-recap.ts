import type { AttendanceEntryRecord, AttendanceVisibleClass } from "../../shared/attendance.ts";
import {
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  isStudentActiveOnDate,
} from "../../shared/attendance-status.ts";
import {
  dateKeyToWeekday,
  listDateKeysInclusive,
  resolveStudentHolidayForDate,
} from "../../shared/calendar.ts";
import {
  hasSchoolWideReportsByRole,
  normalizeClassGrade,
  type SchoolGrade,
} from "../../shared/domain.ts";
import {
  assignmentCoversAttendanceDate,
  assignmentMatchesClass,
} from "../../shared/homeroom-scope.ts";
import type { LeaveRequestRecord } from "../../shared/leaves.ts";
import {
  computeAbsenceTotal,
  computeAttendancePercent,
  formatTodayNotFinalNotice,
  type HomeroomSigner,
  SEMESTER_LABELS,
  type SemesterKind,
  type SemesterRecapQuery,
  type SemesterRecapResponse,
  type SemesterRecapRow,
  type SemesterRecapTotals,
  type SemesterSchoolYearOption,
} from "../../shared/reports.ts";
import type {
  HomeroomAssignment,
  SchoolSettings,
  SchoolYearRecord,
  StaffProfile,
} from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
} from "./attendance-store.ts";
import type { StoredStaffDoc } from "./auth.ts";
import type { FirestoreClient } from "./firestore.ts";
import { hydrateLeaveRecord } from "./leave-store.ts";
import { loadSchoolDaysInRange } from "./school-calendar.ts";
import {
  loadActiveHomeroomAssignments,
  loadSchoolSettings,
  loadSchoolYears,
  loadStaffHomeroomAssignments,
} from "./school-data.ts";
import {
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
} from "./student-store.ts";

const FETCH_CONCURRENCY = 15;

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

export type SemesterRecapBuildResult =
  { ok: true; response: SemesterRecapResponse } | { ok: false; status: 400 | 403; message: string };

function formatIndonesianDate(dateKey: string): string {
  const parts = dateKey.split("-");
  const year = parts[0] ?? "";
  const monthIndex = Number(parts[1] ?? "0") - 1;
  const day = Number(parts[2] ?? "0");
  const monthName = INDONESIAN_MONTHS[monthIndex];
  if (!year || !monthName || !Number.isFinite(day) || day <= 0) {
    return dateKey;
  }
  return `${day} ${monthName} ${year}`;
}

function fallbackSchoolYearOption(academicYear: string): SemesterSchoolYearOption {
  const [startYearRaw, endYearRaw] = academicYear.split("/");
  const startYear = Number(startYearRaw) || 2026;
  const endYear = Number(endYearRaw) || startYear + 1;
  return {
    id: `fallback-${startYear}-${endYear}`,
    name: `${startYear}/${endYear}`,
    isActive: true,
    oddSemesterStart: `${startYear}-07-01`,
    oddSemesterEnd: `${startYear}-12-31`,
    evenSemesterStart: `${endYear}-01-01`,
    evenSemesterEnd: `${endYear}-06-30`,
  };
}

function toSchoolYearOption(record: SchoolYearRecord): SemesterSchoolYearOption {
  return {
    id: record.id,
    name: record.name,
    isActive: record.isActive,
    oddSemesterStart: record.oddSemesterStart,
    oddSemesterEnd: record.oddSemesterEnd,
    evenSemesterStart: record.evenSemesterStart,
    evenSemesterEnd: record.evenSemesterEnd,
  };
}

function resolveSemesterBounds(
  schoolYear: SemesterSchoolYearOption,
  semester: SemesterKind,
): { startDate: string; endDate: string } {
  if (semester === "odd") {
    return { startDate: schoolYear.oddSemesterStart, endDate: schoolYear.oddSemesterEnd };
  }
  return { startDate: schoolYear.evenSemesterStart, endDate: schoolYear.evenSemesterEnd };
}

function emptyTotals(): SemesterRecapTotals {
  return {
    sick: 0,
    excused: 0,
    absent: 0,
    dispensasi: 0,
    present: 0,
    late: 0,
    belumHadir: 0,
    effectiveSchoolDays: 0,
    absences: 0,
    attendancePercent: null,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  for (let start = 0; start < items.length; start += concurrency) {
    const slice = items.slice(start, start + concurrency);
    const chunk = await Promise.all(slice.map(fn));
    for (let idx = 0; idx < chunk.length; idx += 1) {
      results[start + idx] = chunk[idx] as R;
    }
  }
  return results;
}

async function loadApprovedLeaves(firestore: FirestoreClient): Promise<LeaveRequestRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "leaveRequests" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "status" },
        op: "EQUAL",
        value: { stringValue: "approved" },
      },
    },
  });
  return rows
    .map((row) => hydrateLeaveRecord(row.id, row.data))
    .filter((leave) => leave.status === "approved");
}

async function loadHomeroomSigner(
  firestore: FirestoreClient,
  academicYear: string,
  targetClass: ClassRecord,
): Promise<HomeroomSigner | null> {
  try {
    const activeAssignments = await loadActiveHomeroomAssignments(firestore, academicYear);
    const matched = activeAssignments.find((assignment) =>
      assignmentMatchesClass(assignment, targetClass.id, targetClass.name, academicYear),
    );
    if (!matched) {
      return null;
    }
    const staffSnap = await firestore.getDocument<Partial<StoredStaffDoc>>(
      `staff/${matched.staffUid}`,
    );
    if (!staffSnap.exists || !staffSnap.data?.name) {
      return null;
    }
    return {
      name: staffSnap.data.name.trim(),
      nip:
        typeof staffSnap.data.nip === "string" && staffSnap.data.nip.trim().length > 0
          ? staffSnap.data.nip.trim()
          : null,
    };
  } catch {
    return null;
  }
}

function classMatchesFilter(
  filter: string,
  cls: Pick<ClassRecord, "id" | "name">,
  academicYear: string,
): boolean {
  if (cls.id === filter) {
    return true;
  }
  return assignmentMatchesClass(
    { classId: filter, className: filter, academicYear },
    cls.id,
    cls.name,
    academicYear,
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
      const coversAny =
        assignment.active ||
        dateKeys.some((dateKey) =>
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
      }
    }
  }
  return [...visible.values()].sort((left, right) => {
    const cmp = idCollator.compare(left.className, right.className);
    return cmp !== 0 ? cmp : left.classId.localeCompare(right.classId);
  });
}

function isStudentInClass(
  student: StudentRecord,
  selectedClass: ClassRecord,
  academicYear: string,
): boolean {
  return (
    student.classId === selectedClass.id ||
    assignmentMatchesClass(
      { classId: student.classId, className: student.className, academicYear },
      selectedClass.id,
      selectedClass.name,
      academicYear,
    )
  );
}

export async function buildSemesterRecap(options: {
  firestore: FirestoreClient;
  staff: StaffProfile;
  query: SemesterRecapQuery;
  now?: Date;
}): Promise<SemesterRecapBuildResult> {
  const { firestore, staff, query } = options;
  const settings: SchoolSettings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);

  const storedSchoolYears = await loadSchoolYears(firestore);
  const schoolYears: SemesterSchoolYearOption[] =
    storedSchoolYears.length > 0
      ? storedSchoolYears.map(toSchoolYearOption)
      : [fallbackSchoolYearOption(settings.academicYear)];

  const requestedYearId = query.schoolYearId?.trim() ?? "";
  const selectedSchoolYear =
    (requestedYearId ? schoolYears.find((item) => item.id === requestedYearId) : undefined) ??
    (settings.activeSchoolYearId
      ? schoolYears.find((item) => item.id === settings.activeSchoolYearId)
      : undefined) ??
    schoolYears.find((item) => item.isActive) ??
    schoolYears[0];

  if (!selectedSchoolYear) {
    return { ok: false, status: 400, message: "Tahun ajaran tidak ditemukan." };
  }

  const academicYear = selectedSchoolYear.name;
  const semester: SemesterKind =
    query.semester ?? (clock.dateKey <= selectedSchoolYear.oddSemesterEnd ? "odd" : "even");
  const bounds = resolveSemesterBounds(selectedSchoolYear, semester);
  const isOngoing = bounds.endDate > clock.dateKey;
  const effectiveToDate =
    bounds.startDate > clock.dateKey
      ? bounds.startDate
      : isOngoing
        ? clock.dateKey
        : bounds.endDate;
  const ongoingNotice = isOngoing
    ? `Semester belum selesai (s.d. ${formatIndonesianDate(clock.dateKey)})`
    : null;

  const schoolWide = hasSchoolWideReportsByRole(staff.roles);
  const assignments = schoolWide
    ? []
    : await loadStaffHomeroomAssignments(firestore, academicYear, staff.uid);

  const [classes, allStudents, schoolDaysByDate, scheduleSources, approvedLeaves] =
    await Promise.all([
      loadClassesForAcademicYear(firestore, academicYear),
      loadStudentsForAcademicYear(firestore, academicYear),
      loadSchoolDaysInRange(firestore, bounds.startDate, effectiveToDate),
      loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
      loadApprovedLeaves(firestore),
    ]);

  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );

  const dateKeys =
    bounds.startDate <= effectiveToDate
      ? listDateKeysInclusive(bounds.startDate, effectiveToDate).filter(
          (dateKey) => dateKey <= clock.dateKey,
        )
      : [];

  const visibleClasses = resolveVisibleClasses({
    schoolWide,
    classes,
    assignments,
    academicYear,
    dateKeys,
  });

  const requestedClassId = query.classId?.trim() ?? "";
  let selectedVisible: AttendanceVisibleClass | null = null;
  if (requestedClassId) {
    selectedVisible =
      visibleClasses.find((item) =>
        classMatchesFilter(
          requestedClassId,
          { id: item.classId, name: item.className },
          academicYear,
        ),
      ) ?? null;
    if (!selectedVisible) {
      if (!schoolWide) {
        return {
          ok: false,
          status: 403,
          message: "Anda tidak memiliki izin untuk membuka rekap rapor kelas ini.",
        };
      }
      return {
        ok: false,
        status: 400,
        message: "Kelas yang dipilih tidak ditemukan pada tahun ajaran ini.",
      };
    }
  } else {
    selectedVisible = visibleClasses[0] ?? null;
  }

  if (!selectedVisible) {
    return {
      ok: true,
      response: {
        schoolYears,
        selectedSchoolYearId: selectedSchoolYear.id,
        academicYear,
        semester,
        semesterLabel: SEMESTER_LABELS[semester],
        fromDate: bounds.startDate,
        toDate: effectiveToDate,
        semesterEndDate: bounds.endDate,
        isOngoing,
        ongoingNotice,
        isFinal: true,
        todayNotFinalNotice: null,
        selectedClassId: null,
        selectedClassName: null,
        visibleClasses,
        homeroomSigner: null,
        schoolCity: settings.schoolCity ?? null,
        rows: [],
        totals: emptyTotals(),
        closedDaysCount: 0,
      },
    };
  }

  const selectedClass = classes.find((cls) => cls.id === selectedVisible.classId) ?? {
    id: selectedVisible.classId,
    name: selectedVisible.className,
    academicYear,
    createdAt: "",
    updatedAt: "",
  };

  const classStudents = allStudents
    .filter((student) => isStudentInClass(student, selectedClass, academicYear))
    .sort((left, right) => {
      const cmp = idCollator.compare(left.name, right.name);
      return cmp !== 0 ? cmp : left.nisn.localeCompare(right.nisn);
    });

  const homeroomSigner = await loadHomeroomSigner(firestore, academicYear, selectedClass);

  // Resolve schedules across the date range
  const schedulesByDate = dateKeys.map((dateKey) => {
    const weekday = dateKeyToWeekday(dateKey);
    const schoolDay = schoolDaysByDate.get(dateKey) ?? null;
    const schedule = resolveScheduleForDateFromSources({
      dateKey,
      todayDateKey: clock.dateKey,
      weekday,
      settings,
      schoolDay,
      sources: scheduleSources,
    });
    return { dateKey, schedule };
  });

  const closedDaysCount = schedulesByDate.filter((item) => !item.schedule.isSchoolDay).length;
  const openDays = schedulesByDate.filter((item) => item.schedule.isSchoolDay);

  let isFinal = true;
  let todayNotFinalNotice: string | null = null;
  const todayOpen = openDays.find((item) => item.dateKey === clock.dateKey);
  if (todayOpen && clock.timeHHmm < todayOpen.schedule.closeScanTime) {
    isFinal = false;
    todayNotFinalNotice = formatTodayNotFinalNotice(clock.timeHHmm, settings.timezone);
  }

  // Group approved leaves by student ID for fast lookup
  const leavesByStudent = new Map<string, LeaveRequestRecord[]>();
  for (const leave of approvedLeaves) {
    const existing = leavesByStudent.get(leave.studentId);
    if (existing) {
      existing.push(leave);
    } else {
      leavesByStudent.set(leave.studentId, [leave]);
    }
  }

  // Load entries per effective school day with bounded concurrency
  const classStudentIds = new Set(classStudents.map((s) => s.id));
  const entriesByDate = new Map<string, Map<string, AttendanceEntryRecord>>();

  if (classStudents.length > 0 && openDays.length > 0) {
    const loadedDays = await mapWithConcurrency(
      openDays,
      FETCH_CONCURRENCY,
      async ({ dateKey }) => {
        const rows = await firestore.runQuery<Partial<AttendanceEntryRecord>>(
          { from: [{ collectionId: "entries" }] },
          `attendanceDays/${dateKey}`,
        );
        const map = new Map<string, AttendanceEntryRecord>();
        for (const row of rows) {
          const entry = hydrateAttendanceEntry(row.id, row.data);
          if (classStudentIds.has(entry.studentId)) {
            map.set(entry.studentId, entry);
          }
        }
        return { dateKey, map };
      },
    );
    for (const day of loadedDays) {
      entriesByDate.set(day.dateKey, day.map);
    }
  }

  const rows: SemesterRecapRow[] = [];
  const totals = emptyTotals();

  for (const student of classStudents) {
    let sick = 0;
    let excused = 0;
    let absent = 0;
    let dispensasi = 0;
    let present = 0;
    let late = 0;
    let belumHadir = 0;
    const previousClassNamesSet = new Set<string>();
    const studentLeaves = leavesByStudent.get(student.id) ?? [];

    for (const { dateKey, schedule } of openDays) {
      const entry = entriesByDate.get(dateKey)?.get(student.id) ?? null;
      const dayClassId = entry?.classId ?? student.classId;
      const dayClassName = entry?.className ?? student.className;
      const dayGrade = normalizeClassGrade(classGradeById.get(dayClassId), dayClassName);

      if (
        schedule.scopedHolidays.length > 0 &&
        resolveStudentHolidayForDate(schedule.scopedHolidays, {
          classId: dayClassId,
          className: dayClassName,
          grade: dayGrade,
        })
      ) {
        continue;
      }

      if (
        entry &&
        entry.classId !== selectedClass.id &&
        !assignmentMatchesClass(
          { classId: entry.classId, className: entry.className, academicYear },
          selectedClass.id,
          selectedClass.name,
          academicYear,
        )
      ) {
        previousClassNamesSet.add(entry.className);
      }

      const activeOnDate =
        isStudentActiveOnDate(student, dateKey, settings.timezone) || Boolean(entry);
      if (!activeOnDate) {
        continue;
      }

      const approvedLeave =
        studentLeaves.find((leave) => leave.startDate <= dateKey && dateKey <= leave.endDate) ??
        null;
      const facts = extractEntryFacts(entry);

      const evaluated = evaluateDailyAttendanceStatus({
        dateKey,
        todayDateKey: clock.dateKey,
        nowTimeHHmm: clock.timeHHmm,
        closeScanTime: schedule.closeScanTime,
        lateCutoff: schedule.lateCutoff,
        isEffectiveSchoolDay: true,
        isStudentActive: true,
        approvedLeave: approvedLeave
          ? {
              id: approvedLeave.id,
              type: approvedLeave.type,
              description: approvedLeave.description,
            }
          : null,
        scanEvent: facts.scanEvent,
        manualEvent: facts.manualEvent,
        correction: facts.correction,
        legacyAbsenceStatus: facts.legacyAbsenceStatus,
      });

      if (evaluated.kind === "belum_hadir") {
        belumHadir += 1;
      } else if (evaluated.kind === "recorded") {
        if (evaluated.status === "present") {
          present += 1;
        } else if (evaluated.status === "late") {
          late += 1;
        } else if (evaluated.status === "excused") {
          excused += 1;
        } else if (evaluated.status === "sick") {
          sick += 1;
        } else if (evaluated.status === "dispensasi") {
          dispensasi += 1;
        } else if (evaluated.status === "absent") {
          absent += 1;
        }
      }
    }

    const effectiveSchoolDays = present + late + excused + sick + dispensasi + absent;
    const absences = computeAbsenceTotal({ excused, sick, absent });
    const attendancePercent = computeAttendancePercent(
      { present, late, dispensasi },
      effectiveSchoolDays,
    );
    const previousClassNames = [...previousClassNamesSet].sort((a, b) => idCollator.compare(a, b));
    const note =
      previousClassNames.length > 0 ? `Pindah dari ${previousClassNames.join(", ")}` : "";

    rows.push({
      studentId: student.id,
      nisn: student.nisn,
      nis: student.nis ?? null,
      studentName: student.name,
      sick,
      excused,
      absent,
      dispensasi,
      present,
      late,
      belumHadir,
      effectiveSchoolDays,
      absences,
      attendancePercent,
      previousClassNames,
      note,
    });

    totals.sick += sick;
    totals.excused += excused;
    totals.absent += absent;
    totals.dispensasi += dispensasi;
    totals.present += present;
    totals.late += late;
    totals.belumHadir += belumHadir;
    totals.effectiveSchoolDays += effectiveSchoolDays;
    totals.absences += absences;
  }

  totals.attendancePercent = computeAttendancePercent(
    { present: totals.present, late: totals.late, dispensasi: totals.dispensasi },
    totals.effectiveSchoolDays,
  );

  return {
    ok: true,
    response: {
      schoolYears,
      selectedSchoolYearId: selectedSchoolYear.id,
      academicYear,
      semester,
      semesterLabel: SEMESTER_LABELS[semester],
      fromDate: bounds.startDate,
      toDate: effectiveToDate,
      semesterEndDate: bounds.endDate,
      isOngoing,
      ongoingNotice,
      isFinal,
      todayNotFinalNotice,
      selectedClassId: selectedClass.id,
      selectedClassName: selectedClass.name,
      visibleClasses,
      homeroomSigner,
      schoolCity: settings.schoolCity ?? null,
      rows,
      totals,
      closedDaysCount,
    },
  };
}
