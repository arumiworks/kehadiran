import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceEntryRecord,
  CORRECTION_REASON_LABELS,
} from "../../shared/attendance.ts";
import {
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  formatStructuredReason,
  isStudentActiveOnDate,
} from "../../shared/attendance-status.ts";
import {
  addUtcDays,
  type ClosedDaySummary,
  dateKeyToWeekday,
  inclusiveDayCount,
  listDateKeysInclusive,
  resolveStudentHolidayForDate,
} from "../../shared/calendar.ts";
import {
  hasSchoolWideReportsByRole,
  normalizeClassGrade,
  type SchoolGrade,
  WEEKDAY_LABELS,
} from "../../shared/domain.ts";
import {
  assignmentCoversAttendanceDate,
  assignmentMatchesClass,
} from "../../shared/homeroom-scope.ts";
import {
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  type LeaveRequestRecord,
} from "../../shared/leaves.ts";
import {
  computeAbsenceTotal,
  computeAttendancePercent,
  formatTodayNotFinalNotice,
  type HomeroomSigner,
  STUDENT_HISTORY_MAX_RANGE_DAYS,
  type StudentHistoryDayRow,
  type StudentHistoryQuery,
  type StudentHistoryResponse,
  type StudentHistoryTotals,
} from "../../shared/reports.ts";
import type { HomeroomAssignment, StaffProfile } from "../../shared/schemas.ts";
import type { StudentRecord } from "../../shared/students.ts";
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
  loadStaffHomeroomAssignments,
} from "./school-data.ts";
import { loadClassesForAcademicYear } from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";

const FETCH_CONCURRENCY = 15;
const DEFAULT_HISTORY_DAYS = 30;

export type StudentHistoryBuildResult =
  | { ok: true; response: StudentHistoryResponse }
  | { ok: false; status: 400 | 403 | 404; message: string };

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

function homeroomCanViewStudent(
  assignments: readonly HomeroomAssignment[],
  academicYear: string,
  student: Pick<StudentRecord, "classId" | "className">,
  fromDate: string,
  toDate: string,
): boolean {
  return assignments.some((assignment) => {
    if (!assignmentMatchesClass(assignment, student.classId, student.className, academicYear)) {
      return false;
    }
    return (
      assignment.active ||
      assignmentCoversAttendanceDate(assignment, toDate, academicYear) ||
      assignmentCoversAttendanceDate(assignment, fromDate, academicYear)
    );
  });
}

async function loadHomeroomSigner(
  firestore: FirestoreClient,
  academicYear: string,
  classId: string,
  className: string,
): Promise<HomeroomSigner | null> {
  try {
    const activeAssignments = await loadActiveHomeroomAssignments(firestore, academicYear);
    const matched = activeAssignments.find((assignment) =>
      assignmentMatchesClass(assignment, classId, className, academicYear),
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

export async function buildStudentHistory(options: {
  firestore: FirestoreClient;
  staff: StaffProfile;
  studentId: string;
  query: StudentHistoryQuery;
  now?: Date;
}): Promise<StudentHistoryBuildResult> {
  const { firestore, staff, studentId, query } = options;
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);

  const fromDate = query.fromDate?.trim() || addUtcDays(clock.dateKey, -(DEFAULT_HISTORY_DAYS - 1));
  const toDate = query.toDate?.trim() || clock.dateKey;

  if (fromDate > toDate) {
    return {
      ok: false,
      status: 400,
      message:
        "Tanggal akhir tidak boleh lebih awal dari tanggal awal. Periksa rentang, lalu coba lagi.",
    };
  }

  if (inclusiveDayCount(fromDate, toDate) > STUDENT_HISTORY_MAX_RANGE_DAYS) {
    return {
      ok: false,
      status: 400,
      message: `Rentang riwayat siswa maksimal ${STUDENT_HISTORY_MAX_RANGE_DAYS} hari. Persempit tanggal, lalu coba lagi.`,
    };
  }

  const studentSnap = await firestore.getDocument<Partial<StudentRecord>>(`students/${studentId}`);
  if (!studentSnap.exists || !studentSnap.data) {
    return { ok: false, status: 404, message: "Data siswa tidak ditemukan." };
  }
  const student = hydrateStudentRecord(studentId, studentSnap.data);

  const schoolWide = hasSchoolWideReportsByRole(staff.roles);
  const assignments = schoolWide
    ? []
    : await loadStaffHomeroomAssignments(firestore, settings.academicYear, staff.uid);

  const dateKeys = listDateKeysInclusive(fromDate, toDate).filter(
    (dateKey) => dateKey <= clock.dateKey,
  );

  const [classes, schoolDaysByDate, scheduleSources, leaveRows, homeroomSigner] = await Promise.all(
    [
      loadClassesForAcademicYear(firestore, settings.academicYear),
      loadSchoolDaysInRange(firestore, fromDate, toDate),
      loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
      firestore.runQuery<Record<string, unknown>>({
        from: [{ collectionId: "leaveRequests" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "studentId" },
            op: "EQUAL",
            value: { stringValue: student.id },
          },
        },
      }),
      loadHomeroomSigner(firestore, settings.academicYear, student.classId, student.className),
    ],
  );

  const studentLeaves = leaveRows.map((row) => hydrateLeaveRecord(row.id, row.data));
  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );

  const entryResults = await mapWithConcurrency(dateKeys, FETCH_CONCURRENCY, async (dateKey) => {
    const snap = await firestore.getDocument<Partial<AttendanceEntryRecord>>(
      `attendanceDays/${dateKey}/entries/${student.id}`,
    );
    return {
      dateKey,
      entry: snap.exists && snap.data ? hydrateAttendanceEntry(student.id, snap.data) : null,
    };
  });
  const entryByDate = new Map<string, AttendanceEntryRecord | null>(
    entryResults.map((item) => [item.dateKey, item.entry]),
  );

  if (!schoolWide) {
    const allowedCurrent = homeroomCanViewStudent(
      assignments,
      settings.academicYear,
      student,
      fromDate,
      toDate,
    );
    const allowedViaHistory = entryResults.some(
      ({ dateKey, entry }) =>
        entry &&
        assignments.some(
          (assignment) =>
            assignmentMatchesClass(
              assignment,
              entry.classId,
              entry.className,
              settings.academicYear,
            ) && assignmentCoversAttendanceDate(assignment, dateKey, settings.academicYear),
        ),
    );
    if (!allowedCurrent && !allowedViaHistory) {
      return {
        ok: false,
        status: 403,
        message: "Anda tidak memiliki izin untuk membuka riwayat siswa ini.",
      };
    }
  }

  const rows: StudentHistoryDayRow[] = [];
  const closedDays: ClosedDaySummary[] = [];
  let present = 0;
  let late = 0;
  let excused = 0;
  let sick = 0;
  let dispensasi = 0;
  let absent = 0;
  let belumHadir = 0;
  let isFinal = true;
  let todayNotFinalNotice: string | null = null;

  for (const dateKey of dateKeys) {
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
    const entry = entryByDate.get(dateKey) ?? null;
    const dayClassId = entry?.classId ?? student.classId;
    const dayClassName = entry?.className ?? student.className;
    const dayGrade = normalizeClassGrade(classGradeById.get(dayClassId), dayClassName);

    if (!schedule.isSchoolDay && schedule.closedReasonType) {
      closedDays.push({
        dateKey,
        reasonType: schedule.closedReasonType,
        name: schedule.holidayName ?? `Hari ${WEEKDAY_LABELS[weekday]} bukan hari sekolah`,
        kind: schedule.holidayKind,
      });
      continue;
    }

    const scopedHoliday =
      schedule.scopedHolidays.length > 0
        ? resolveStudentHolidayForDate(schedule.scopedHolidays, {
            classId: dayClassId,
            className: dayClassName,
            grade: dayGrade,
          })
        : null;
    if (scopedHoliday) {
      closedDays.push({
        dateKey,
        reasonType: "holiday",
        name: scopedHoliday.name,
        kind: "school",
      });
      continue;
    }

    const activeOnDate =
      isStudentActiveOnDate(student, dateKey, settings.timezone) || Boolean(entry);
    if (!activeOnDate) {
      continue;
    }

    const approvedLeave: LeaveRequestRecord | null =
      studentLeaves.find(
        (leave) =>
          leave.status === "approved" && leave.startDate <= dateKey && dateKey <= leave.endDate,
      ) ?? null;
    const nonApprovedLeave: LeaveRequestRecord | null = !approvedLeave
      ? (studentLeaves.find((leave) => leave.startDate <= dateKey && dateKey <= leave.endDate) ??
        null)
      : null;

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

    if (dateKey === clock.dateKey && clock.timeHHmm < schedule.closeScanTime) {
      isFinal = false;
      todayNotFinalNotice = formatTodayNotFinalNotice(clock.timeHHmm, settings.timezone);
    }

    const leaveSummarySource = approvedLeave ?? nonApprovedLeave;
    const leaveSummary = leaveSummarySource
      ? `${LEAVE_TYPE_LABELS[leaveSummarySource.type]} (${LEAVE_STATUS_LABELS[leaveSummarySource.status]}): ${leaveSummarySource.description}`
      : null;

    const correctionSummary = facts.correction
      ? `${ATTENDANCE_STATUS_LABELS[facts.correction.status]}: ${formatStructuredReason(
          CORRECTION_REASON_LABELS[facts.correction.reasonCode],
          facts.correction.reasonNote,
        )}`
      : null;

    if (evaluated.kind === "belum_hadir") {
      belumHadir += 1;
      rows.push({
        dateKey,
        weekday,
        classId: dayClassId,
        className: dayClassName,
        status: "belum_hadir",
        arrivalTime: null,
        source: "belum_hadir",
        leaveSummary,
        correctionSummary,
        reason: null,
        hasLeaveScanConflict: false,
      });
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

      rows.push({
        dateKey,
        weekday,
        classId: dayClassId,
        className: dayClassName,
        status: evaluated.status,
        arrivalTime: evaluated.arrivalTime,
        source: evaluated.source,
        leaveSummary,
        correctionSummary,
        reason: evaluated.reason,
        hasLeaveScanConflict: evaluated.hasLeaveScanConflict,
      });
    }
  }

  const effectiveSchoolDays = present + late + excused + sick + dispensasi + absent;
  const totals: StudentHistoryTotals = {
    effectiveSchoolDays,
    present,
    late,
    excused,
    sick,
    dispensasi,
    absent,
    belumHadir,
    absences: computeAbsenceTotal({ excused, sick, absent }),
    attendancePercent: computeAttendancePercent({ present, late, dispensasi }, effectiveSchoolDays),
  };

  return {
    ok: true,
    response: {
      student: {
        id: student.id,
        nisn: student.nisn,
        nis: student.nis ?? null,
        name: student.name,
        classId: student.classId,
        className: student.className,
        active: student.active,
      },
      fromDate,
      toDate,
      isFinal,
      todayNotFinalNotice,
      homeroomSigner,
      schoolCity: settings.schoolCity ?? null,
      totals,
      rows,
      closedDays,
    },
  };
}
