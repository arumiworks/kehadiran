import {
  hasSchoolWideLeaveVerifyByRole,
  normalizeClassGrade,
  type SchoolGrade,
} from "../../shared/domain.ts";
import { assignmentMatchesClass } from "../../shared/homeroom-scope.ts";
import {
  type BulkDispensasiInput,
  type BulkDispensasiResult,
  type CreateLeaveInput,
  dateRangesOverlap,
  isLeaveActiveStatus,
  LEAVE_BULK_MAX_STUDENTS,
  LEAVE_MAX_ATTACHMENTS,
  LEAVE_TYPE_LABELS,
  type LeaveAttachment,
  type LeaveGroupRecord,
  type LeaveGroupSkippedStudent,
  type LeaveHistoryEvent,
  type LeaveListQuery,
  type LeaveListResponse,
  type LeaveOptionsClass,
  type LeaveOptionsResponse,
  type LeavePickerStudent,
  type LeaveRequestRecord,
  type LeaveStatus,
  type UpdateLeaveDecisionInput,
  type UpdateLeaveGroupDecisionInput,
  type VerifyLeaveInput,
} from "../../shared/leaves.ts";
import type { HomeroomAssignment, SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import { writeActivityLog } from "./activity-log.ts";
import { canCorrectAttendanceClass } from "./attendance-access.ts";
import { syncApprovedLeaveToAttendanceEntries } from "./attendance-engine.ts";
import { resolveSchoolClock } from "./attendance-store.ts";
import { type FirestoreClient, FirestoreConflictError } from "./firestore.ts";
import {
  type LeaveAttachmentIndexDoc,
  leaveAttachmentR2Key,
  logAttachmentAccess,
  validateAndSanitizeLeaveAttachment,
} from "./leave-attachments.ts";
import {
  loadSchoolSettings,
  loadSchoolYears,
  loadStaffHomeroomAssignments,
} from "./school-data.ts";
import {
  decodeStudentCursor,
  encodeStudentCursor,
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
  resolvePagedListLimit,
} from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";
import { cancelPendingAbsentWaNotice, enqueueLeaveApprovedWaNotice } from "./whatsapp-store.ts";

const DEFAULT_LEAVE_LIMIT = 25;
const MAX_LEAVE_LIMIT = 200;
const MAX_TX_ATTEMPTS = 4;

export type LeaveStoreErrorStatus = 400 | 403 | 404 | 409 | 413 | 422 | 503;

export type LeaveStoreRejection = {
  ok: false;
  status: LeaveStoreErrorStatus;
  code: string;
  message: string;
};

export type LeaveStoreResult<T> = { ok: true; data: T } | LeaveStoreRejection;

function hasSchoolWideLeaveRead(staff: Pick<StaffProfile, "roles">): boolean {
  return staff.roles.some(
    (role) =>
      role === "admin" ||
      role === "counselor" ||
      role === "headmaster" ||
      role === "vice_headmaster",
  );
}

function canManageLeaves(staff: Pick<StaffProfile, "roles">): boolean {
  return staff.roles.some(
    (role) => role === "admin" || role === "counselor" || role === "homeroom_teacher",
  );
}

function hasSchoolWideLeaveWrite(staff: Pick<StaffProfile, "roles">): boolean {
  return hasSchoolWideLeaveVerifyByRole(staff.roles);
}

function assignmentCoversDateRange(
  assignment: HomeroomAssignment,
  startDate: string,
  endDate: string,
  academicYear: string,
): boolean {
  if (assignment.academicYear !== academicYear) {
    return false;
  }
  const assignmentEnd = assignment.endDate ?? "9999-12-31";
  return dateRangesOverlap(assignment.startDate, assignmentEnd, startDate, endDate);
}

export function canReadLeaveClass(options: {
  staff: Pick<StaffProfile, "roles">;
  assignments: readonly HomeroomAssignment[];
  classId: string;
  className: string;
  academicYear: string;
  startDate?: string;
  endDate?: string;
}): boolean {
  if (hasSchoolWideLeaveRead(options.staff)) {
    return true;
  }
  if (!options.staff.roles.includes("homeroom_teacher")) {
    return false;
  }
  return options.assignments.some((assignment) => {
    if (
      !assignmentMatchesClass(assignment, options.classId, options.className, options.academicYear)
    ) {
      return false;
    }
    if (options.startDate && options.endDate) {
      return assignmentCoversDateRange(
        assignment,
        options.startDate,
        options.endDate,
        options.academicYear,
      );
    }
    return true;
  });
}

export function canWriteLeaveClass(options: {
  staff: Pick<StaffProfile, "roles">;
  assignments: readonly HomeroomAssignment[];
  classId: string;
  className: string;
  academicYear: string;
}): boolean {
  return canCorrectAttendanceClass(options);
}

export function hydrateLeaveRecord(
  docId: string,
  raw: Record<string, unknown>,
): LeaveRequestRecord {
  const attachments = Array.isArray(raw.attachments) ? (raw.attachments as LeaveAttachment[]) : [];
  const history = Array.isArray(raw.history) ? (raw.history as LeaveHistoryEvent[]) : [];
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : docId,
    studentId: String(raw.studentId ?? ""),
    nisn: String(raw.nisn ?? ""),
    studentName: String(raw.studentName ?? ""),
    classId: String(raw.classId ?? ""),
    className: String(raw.className ?? ""),
    academicYear: String(raw.academicYear ?? ""),
    type:
      raw.type === "sakit" || raw.type === "dispensasi" || raw.type === "izin" ? raw.type : "izin",
    startDate: String(raw.startDate ?? ""),
    endDate: String(raw.endDate ?? ""),
    description: String(raw.description ?? ""),
    status:
      raw.status === "pending" ||
      raw.status === "approved" ||
      raw.status === "rejected" ||
      raw.status === "cancelled"
        ? raw.status
        : "pending",
    groupId: typeof raw.groupId === "string" && raw.groupId ? raw.groupId : null,
    attachments,
    createdBy: String(raw.createdBy ?? ""),
    createdByName: String(raw.createdByName ?? ""),
    createdAt: String(raw.createdAt ?? ""),
    verifiedBy: typeof raw.verifiedBy === "string" && raw.verifiedBy ? raw.verifiedBy : null,
    verifiedByName:
      typeof raw.verifiedByName === "string" && raw.verifiedByName ? raw.verifiedByName : null,
    verifiedAt: typeof raw.verifiedAt === "string" && raw.verifiedAt ? raw.verifiedAt : null,
    decisionNote:
      typeof raw.decisionNote === "string" && raw.decisionNote ? raw.decisionNote : null,
    updatedAt: String(raw.updatedAt ?? raw.createdAt ?? ""),
    history,
  };
}

export function hydrateLeaveGroupRecord(
  docId: string,
  raw: Record<string, unknown>,
): LeaveGroupRecord {
  const sharedAttachments = Array.isArray(raw.sharedAttachments)
    ? (raw.sharedAttachments as LeaveAttachment[])
    : [];
  const skippedStudentIds = Array.isArray(raw.skippedStudentIds)
    ? (raw.skippedStudentIds as string[])
    : [];
  const skippedDetails = Array.isArray(raw.skippedDetails)
    ? (raw.skippedDetails as LeaveGroupSkippedStudent[])
    : [];
  const rawGrade = raw.grade;
  const grade: SchoolGrade | null =
    rawGrade === 7 || rawGrade === 8 || rawGrade === 9 ? rawGrade : null;

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : docId,
    type: "dispensasi",
    scope:
      raw.scope === "students" || raw.scope === "class" || raw.scope === "grade"
        ? raw.scope
        : "students",
    classId: typeof raw.classId === "string" && raw.classId ? raw.classId : null,
    className: typeof raw.className === "string" && raw.className ? raw.className : null,
    grade,
    academicYear: String(raw.academicYear ?? ""),
    startDate: String(raw.startDate ?? ""),
    endDate: String(raw.endDate ?? ""),
    description: String(raw.description ?? ""),
    studentCount: Number(raw.studentCount ?? 0),
    skippedStudentIds,
    skippedDetails,
    sharedAttachments,
    createdBy: String(raw.createdBy ?? ""),
    createdByName: String(raw.createdByName ?? ""),
    createdAt: String(raw.createdAt ?? ""),
    updatedAt: String(raw.updatedAt ?? raw.createdAt ?? ""),
  };
}

async function resolveActiveSchoolYearBounds(
  firestore: FirestoreClient,
  settings: SchoolSettings,
): Promise<{ startDate: string; endDate: string; name: string } | null> {
  const schoolYears = await loadSchoolYears(firestore);
  const matched =
    (settings.activeSchoolYearId
      ? schoolYears.find((year) => year.id === settings.activeSchoolYearId)
      : undefined) ??
    schoolYears.find((year) => year.isActive) ??
    schoolYears.find((year) => year.name === settings.academicYear);

  if (!matched) {
    return null;
  }
  return {
    startDate: matched.startDate,
    endDate: matched.endDate,
    name: matched.name,
  };
}

async function checkDatesWithinSchoolYear(
  firestore: FirestoreClient,
  settings: SchoolSettings,
  startDate: string,
  endDate: string,
): Promise<LeaveStoreRejection | null> {
  const bounds = await resolveActiveSchoolYearBounds(firestore, settings);
  if (!bounds) {
    return null;
  }
  if (startDate < bounds.startDate || endDate > bounds.endDate) {
    return {
      ok: false,
      status: 422,
      code: "OUTSIDE_SCHOOL_YEAR",
      message: `Tanggal izin harus berada di dalam tahun ajaran aktif (${bounds.startDate} sampai ${bounds.endDate}).`,
    };
  }
  return null;
}

async function loadLeavesForStudent(
  firestore: FirestoreClient,
  studentId: string,
): Promise<LeaveRequestRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "leaveRequests" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "studentId" },
        op: "EQUAL",
        value: { stringValue: studentId },
      },
    },
  });
  return rows.map((row) => hydrateLeaveRecord(row.id, row.data));
}

function findOverlappingLeave(
  leaves: readonly LeaveRequestRecord[],
  startDate: string,
  endDate: string,
  excludeLeaveId?: string,
): LeaveRequestRecord | null {
  for (const leave of leaves) {
    if (excludeLeaveId && leave.id === excludeLeaveId) {
      continue;
    }
    if (!isLeaveActiveStatus(leave.status)) {
      continue;
    }
    if (dateRangesOverlap(leave.startDate, leave.endDate, startDate, endDate)) {
      return leave;
    }
  }
  return null;
}

function overlapMessage(conflict: LeaveRequestRecord): string {
  const rangeText =
    conflict.startDate === conflict.endDate
      ? conflict.startDate
      : `${conflict.startDate} sampai ${conflict.endDate}`;
  return `Siswa sudah memiliki ${LEAVE_TYPE_LABELS[conflict.type]} pada tanggal ${rangeText}.`;
}

async function loadAssignmentsForActor(
  firestore: FirestoreClient,
  academicYear: string,
  actor: StaffProfile,
): Promise<HomeroomAssignment[]> {
  if (hasSchoolWideLeaveRead(actor)) {
    return [];
  }
  return loadStaffHomeroomAssignments(firestore, academicYear, actor.uid);
}

function makeHistoryEvent(params: {
  action: LeaveHistoryEvent["action"];
  actor: Pick<StaffProfile, "uid" | "name">;
  note: string | null;
  at: string;
  previousEndDate?: string | null;
  newEndDate?: string | null;
}): LeaveHistoryEvent {
  return {
    id: crypto.randomUUID(),
    action: params.action,
    actorUid: params.actor.uid,
    actorName: params.actor.name,
    note: params.note,
    at: params.at,
    ...(params.previousEndDate !== undefined ? { previousEndDate: params.previousEndDate } : {}),
    ...(params.newEndDate !== undefined ? { newEndDate: params.newEndDate } : {}),
  };
}

export async function getLeaveOptions(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  now?: Date;
}): Promise<LeaveOptionsResponse> {
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const [classes, allStudents, assignments, schoolYearBounds] = await Promise.all([
    loadClassesForAcademicYear(options.firestore, settings.academicYear),
    loadStudentsForAcademicYear(options.firestore, settings.academicYear),
    loadAssignmentsForActor(options.firestore, settings.academicYear, options.actor),
    resolveActiveSchoolYearBounds(options.firestore, settings),
  ]);

  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, normalizeClassGrade(cls.grade, cls.name)]),
  );

  const visibleClasses: LeaveOptionsClass[] = classes
    .filter((cls) =>
      canReadLeaveClass({
        staff: options.actor,
        assignments,
        classId: cls.id,
        className: cls.name,
        academicYear: settings.academicYear,
      }),
    )
    .map((cls) => ({
      classId: cls.id,
      className: cls.name,
      grade: normalizeClassGrade(cls.grade, cls.name),
    }))
    .sort((a, b) => idCollator.compare(a.className, b.className));

  const students: LeavePickerStudent[] = allStudents
    .filter(
      (student) =>
        student.active &&
        canReadLeaveClass({
          staff: options.actor,
          assignments,
          classId: student.classId,
          className: student.className,
          academicYear: student.academicYear || settings.academicYear,
        }),
    )
    .map((student) => ({
      id: student.id,
      nisn: student.nisn,
      name: student.name,
      classId: student.classId,
      className: student.className,
      grade: normalizeClassGrade(classGradeById.get(student.classId), student.className),
    }))
    .sort((a, b) => {
      const cmp = idCollator.compare(a.name, b.name);
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });

  return {
    todayDateKey: clock.dateKey,
    academicYear: settings.academicYear,
    visibleClasses,
    students,
    canManage: canManageLeaves(options.actor),
    canBulkAllClasses: hasSchoolWideLeaveWrite(options.actor),
    schoolYearBounds,
  };
}

export async function listLeaves(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  query: LeaveListQuery;
}): Promise<LeaveStoreResult<LeaveListResponse>> {
  const settings = await loadSchoolSettings(options.firestore);
  const [classes, assignments, leaveRows, groupRows] = await Promise.all([
    loadClassesForAcademicYear(options.firestore, settings.academicYear),
    loadAssignmentsForActor(options.firestore, settings.academicYear, options.actor),
    options.firestore.runQuery<Record<string, unknown>>({
      from: [{ collectionId: "leaveRequests" }],
    }),
    options.firestore.runQuery<Record<string, unknown>>({
      from: [{ collectionId: "leaveGroups" }],
    }),
  ]);

  const groupAttachmentsById = new Map<string, LeaveAttachment[]>();
  for (const row of groupRows) {
    const group = hydrateLeaveGroupRecord(row.id, row.data);
    groupAttachmentsById.set(group.id, group.sharedAttachments);
  }

  const visibleClasses = classes
    .filter((cls) =>
      canReadLeaveClass({
        staff: options.actor,
        assignments,
        classId: cls.id,
        className: cls.name,
        academicYear: settings.academicYear,
      }),
    )
    .map((cls) => ({ classId: cls.id, className: cls.name }))
    .sort((a, b) => idCollator.compare(a.className, b.className));

  const scopedLeaves = leaveRows
    .map((row) => hydrateLeaveRecord(row.id, row.data))
    .filter((leave) =>
      canReadLeaveClass({
        staff: options.actor,
        assignments,
        classId: leave.classId,
        className: leave.className,
        academicYear: leave.academicYear || settings.academicYear,
        startDate: leave.startDate,
        endDate: leave.endDate,
      }),
    )
    .map((leave) =>
      leave.groupId
        ? { ...leave, groupAttachments: groupAttachmentsById.get(leave.groupId) ?? [] }
        : leave,
    );

  const pendingCount = scopedLeaves.filter((leave) => leave.status === "pending").length;

  const statusFilter = options.query.status ?? "all";
  const typeFilter = options.query.type ?? "all";
  const classFilter = options.query.classId?.trim() ?? "";
  const studentFilter = options.query.studentId?.trim() ?? "";
  const fromFilter = options.query.from?.trim() ?? "";
  const toFilter = options.query.to?.trim() ?? "";

  if (
    classFilter &&
    !hasSchoolWideLeaveRead(options.actor) &&
    !visibleClasses.some((cls) => cls.classId === classFilter)
  ) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk melihat izin kelas ini.",
    };
  }

  const filtered = scopedLeaves.filter((leave) => {
    if (statusFilter !== "all" && leave.status !== statusFilter) {
      return false;
    }
    if (typeFilter !== "all" && leave.type !== typeFilter) {
      return false;
    }
    if (classFilter && leave.classId !== classFilter) {
      return false;
    }
    if (studentFilter && leave.studentId !== studentFilter) {
      return false;
    }
    if (fromFilter && toFilter) {
      if (!dateRangesOverlap(leave.startDate, leave.endDate, fromFilter, toFilter)) {
        return false;
      }
    } else if (fromFilter && leave.endDate < fromFilter) {
      return false;
    } else if (toFilter && leave.startDate > toFilter) {
      return false;
    }
    return true;
  });

  filtered.sort((left, right) => {
    const byStart = right.startDate.localeCompare(left.startDate);
    if (byStart !== 0) {
      return byStart;
    }
    const byCreated = right.createdAt.localeCompare(left.createdAt);
    if (byCreated !== 0) {
      return byCreated;
    }
    return right.id.localeCompare(left.id);
  });

  const resolvedLimit = resolvePagedListLimit(
    options.query.limit,
    DEFAULT_LEAVE_LIMIT,
    MAX_LEAVE_LIMIT,
  );
  if (resolvedLimit.mode === "all") {
    return {
      ok: true,
      data: {
        leaves: filtered,
        nextCursor: null,
        totalCount: filtered.length,
        pendingCount,
        visibleClasses,
        canManage: canManageLeaves(options.actor),
      },
    };
  }

  let startIndex = 0;
  if (options.query.cursor && options.query.cursor.trim().length > 0) {
    const decoded = decodeStudentCursor(options.query.cursor.trim());
    if (!decoded) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_CURSOR",
        message: "Penanda halaman tidak valid.",
      };
    }
    const exactIndex = filtered.findIndex((item) => item.id === decoded.id);
    if (exactIndex >= 0) {
      startIndex = exactIndex + 1;
    } else {
      startIndex = filtered.findIndex(
        (item) =>
          item.startDate < decoded.v || (item.startDate === decoded.v && item.id < decoded.id),
      );
      if (startIndex < 0) {
        startIndex = filtered.length;
      }
    }
  }

  const page = filtered.slice(startIndex, startIndex + resolvedLimit.limit);
  const hasMore = startIndex + resolvedLimit.limit < filtered.length;
  const lastItem = page[page.length - 1];
  const nextCursor =
    hasMore && lastItem ? encodeStudentCursor({ v: lastItem.startDate, id: lastItem.id }) : null;

  return {
    ok: true,
    data: {
      leaves: page,
      nextCursor,
      totalCount: filtered.length,
      pendingCount,
      visibleClasses,
      canManage: canManageLeaves(options.actor),
    },
  };
}

export async function createSingleLeave(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  input: CreateLeaveInput;
  now?: Date;
}): Promise<LeaveStoreResult<LeaveRequestRecord>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mencatat izin siswa.",
    };
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const yearCheck = await checkDatesWithinSchoolYear(
    options.firestore,
    settings,
    options.input.startDate,
    options.input.endDate,
  );
  if (yearCheck) {
    return yearCheck;
  }

  const [studentSnap, assignments] = await Promise.all([
    options.firestore.getDocument<Partial<StudentRecord>>(`students/${options.input.studentId}`),
    hasSchoolWideLeaveWrite(options.actor)
      ? Promise.resolve([] as HomeroomAssignment[])
      : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
  ]);

  if (!studentSnap.exists || !studentSnap.data) {
    return {
      ok: false,
      status: 404,
      code: "STUDENT_NOT_FOUND",
      message: "Data siswa tidak ditemukan.",
    };
  }

  const student = hydrateStudentRecord(options.input.studentId, studentSnap.data);
  if (!student.active) {
    return {
      ok: false,
      status: 422,
      code: "STUDENT_INACTIVE",
      message: "Siswa berstatus nonaktif sehingga izin tidak dapat dicatat.",
    };
  }

  const academicYear = student.academicYear || settings.academicYear;
  if (
    !canWriteLeaveClass({
      staff: options.actor,
      assignments,
      classId: student.classId,
      className: student.className,
      academicYear,
    })
  ) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mencatat izin siswa di kelas ini.",
    };
  }

  const existingLeaves = await loadLeavesForStudent(options.firestore, student.id);
  const conflict = findOverlappingLeave(
    existingLeaves,
    options.input.startDate,
    options.input.endDate,
  );
  if (conflict) {
    return {
      ok: false,
      status: 409,
      code: "OVERLAPPING_LEAVE",
      message: overlapMessage(conflict),
    };
  }

  const isApproved = options.input.initialStatus === "approved";
  const leaveId = crypto.randomUUID();
  const record: LeaveRequestRecord = {
    id: leaveId,
    studentId: student.id,
    nisn: student.nisn,
    studentName: student.name,
    classId: student.classId,
    className: student.className,
    academicYear,
    type: options.input.type,
    startDate: options.input.startDate,
    endDate: options.input.endDate,
    description: options.input.description.trim(),
    status: options.input.initialStatus,
    groupId: null,
    attachments: [],
    createdBy: options.actor.uid,
    createdByName: options.actor.name,
    createdAt: nowIso,
    verifiedBy: isApproved ? options.actor.uid : null,
    verifiedByName: isApproved ? options.actor.name : null,
    verifiedAt: isApproved ? nowIso : null,
    decisionNote: null,
    updatedAt: nowIso,
    history: [
      makeHistoryEvent({
        action: isApproved ? "approved" : "created",
        actor: options.actor,
        note: options.input.description.trim(),
        at: nowIso,
      }),
    ],
  };

  await options.firestore.setDocument(
    `leaveRequests/${leaveId}`,
    record as unknown as Record<string, unknown>,
  );

  if (record.status === "approved") {
    await syncApprovedLeaveToAttendanceEntries({
      firestore: options.firestore,
      studentId: record.studentId,
      startDate: record.startDate,
      endDate: record.endDate,
      actor: options.actor,
      now,
    });
    if (settings.waEnabled) {
      const clock = resolveSchoolClock(now, settings.timezone);
      if (record.startDate <= clock.dateKey && clock.dateKey <= record.endDate) {
        try {
          await cancelPendingAbsentWaNotice({
            firestore: options.firestore,
            studentId: record.studentId,
            dateKey: clock.dateKey,
            reason: "Dibatalkan otomatis karena siswa memiliki izin yang disetujui.",
            now,
          });
        } catch (error) {
          console.error(
            "Gagal membatalkan notifikasi tidak hadir setelah izin disetujui.",
            error instanceof Error ? error.message : "unknown",
          );
        }
      }
      if (student.parentWhatsapp) {
        try {
          await enqueueLeaveApprovedWaNotice({
            firestore: options.firestore,
            settings,
            student,
            leave: record,
            now,
          });
        } catch (error) {
          console.error(
            "Gagal memasukkan notifikasi izin ke antrean.",
            error instanceof Error ? error.message : "unknown",
          );
        }
      }
    }
  }

  await writeActivityLog(options.firestore, {
    action: "leave_created",
    actorUid: options.actor.uid,
    targetType: "leaveRequest",
    targetId: leaveId,
    classId: student.classId,
    metadata: {
      type: record.type,
      status: record.status,
      startDate: record.startDate,
      endDate: record.endDate,
    },
    createdAt: nowIso,
  });

  return { ok: true, data: record };
}

export async function createBulkDispensasi(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  input: BulkDispensasiInput;
  now?: Date;
}): Promise<LeaveStoreResult<BulkDispensasiResult>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mencatat Dispensasi massal.",
    };
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const yearCheck = await checkDatesWithinSchoolYear(
    options.firestore,
    settings,
    options.input.startDate,
    options.input.endDate,
  );
  if (yearCheck) {
    return yearCheck;
  }

  const schoolWideWrite = hasSchoolWideLeaveWrite(options.actor);
  if (options.input.scope === "grade" && !schoolWideWrite) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Hanya admin dan Guru BK yang boleh mencatat Dispensasi untuk satu tingkat.",
    };
  }

  const [classes, allStudents, assignments] = await Promise.all([
    loadClassesForAcademicYear(options.firestore, settings.academicYear),
    loadStudentsForAcademicYear(options.firestore, settings.academicYear),
    schoolWideWrite
      ? Promise.resolve([] as HomeroomAssignment[])
      : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
  ]);

  const classById = new Map<string, ClassRecord>(classes.map((cls) => [cls.id, cls]));
  let targetStudents: StudentRecord[] = [];
  let groupClassId: string | null = null;
  let groupClassName: string | null = null;
  let groupGrade: SchoolGrade | null = null;

  if (options.input.scope === "students") {
    const requestedIds = new Set(options.input.studentIds ?? []);
    targetStudents = allStudents.filter(
      (student) => student.active && requestedIds.has(student.id),
    );
    if (targetStudents.length === 0) {
      return {
        ok: false,
        status: 404,
        code: "NO_STUDENTS",
        message: "Tidak ada siswa aktif yang ditemukan dari pilihan Anda.",
      };
    }
    if (targetStudents.length > LEAVE_BULK_MAX_STUDENTS) {
      return {
        ok: false,
        status: 400,
        code: "TOO_MANY_STUDENTS",
        message: `Dispensasi massal maksimal ${LEAVE_BULK_MAX_STUDENTS} siswa.`,
      };
    }
    for (const student of targetStudents) {
      if (
        !canWriteLeaveClass({
          staff: options.actor,
          assignments,
          classId: student.classId,
          className: student.className,
          academicYear: student.academicYear || settings.academicYear,
        })
      ) {
        return {
          ok: false,
          status: 403,
          code: "FORBIDDEN",
          message: "Anda tidak memiliki izin untuk mencatat Dispensasi di luar kelas binaan Anda.",
        };
      }
    }
  } else if (options.input.scope === "class" && options.input.classId) {
    const targetClass = classById.get(options.input.classId);
    if (!targetClass) {
      return {
        ok: false,
        status: 404,
        code: "CLASS_NOT_FOUND",
        message: "Kelas tidak ditemukan.",
      };
    }
    if (
      !canWriteLeaveClass({
        staff: options.actor,
        assignments,
        classId: targetClass.id,
        className: targetClass.name,
        academicYear: settings.academicYear,
      })
    ) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mencatat Dispensasi kelas ini.",
      };
    }
    groupClassId = targetClass.id;
    groupClassName = targetClass.name;
    groupGrade = normalizeClassGrade(targetClass.grade, targetClass.name);
    targetStudents = allStudents.filter(
      (student) => student.active && student.classId === targetClass.id,
    );
  } else if (options.input.scope === "grade" && options.input.grade !== undefined) {
    groupGrade = options.input.grade;
    targetStudents = allStudents.filter((student) => {
      if (!student.active) {
        return false;
      }
      const cls = classById.get(student.classId);
      return normalizeClassGrade(cls?.grade, student.className) === options.input.grade;
    });
  }

  if (targetStudents.length === 0) {
    return {
      ok: false,
      status: 422,
      code: "NO_STUDENTS",
      message: "Tidak ada siswa aktif pada cakupan yang dipilih.",
    };
  }

  // Load all existing leaves once so conflict detection scales smoothly without N+1 queries.
  const allLeaveRows = await options.firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "leaveRequests" }],
  });
  const leavesByStudent = new Map<string, LeaveRequestRecord[]>();
  for (const row of allLeaveRows) {
    const leave = hydrateLeaveRecord(row.id, row.data);
    const list = leavesByStudent.get(leave.studentId) ?? [];
    list.push(leave);
    leavesByStudent.set(leave.studentId, list);
  }

  const groupId = crypto.randomUUID();
  const isApproved = options.input.initialStatus === "approved";
  const createdRecords: LeaveRequestRecord[] = [];
  const skippedDetails: LeaveGroupSkippedStudent[] = [];

  for (const student of targetStudents) {
    const conflict = findOverlappingLeave(
      leavesByStudent.get(student.id) ?? [],
      options.input.startDate,
      options.input.endDate,
    );
    if (conflict) {
      skippedDetails.push({
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        className: student.className,
        reason: overlapMessage(conflict),
      });
      continue;
    }

    const leaveId = crypto.randomUUID();
    const record: LeaveRequestRecord = {
      id: leaveId,
      studentId: student.id,
      nisn: student.nisn,
      studentName: student.name,
      classId: student.classId,
      className: student.className,
      academicYear: student.academicYear || settings.academicYear,
      type: "dispensasi",
      startDate: options.input.startDate,
      endDate: options.input.endDate,
      description: options.input.description.trim(),
      status: options.input.initialStatus,
      groupId,
      attachments: [],
      createdBy: options.actor.uid,
      createdByName: options.actor.name,
      createdAt: nowIso,
      verifiedBy: isApproved ? options.actor.uid : null,
      verifiedByName: isApproved ? options.actor.name : null,
      verifiedAt: isApproved ? nowIso : null,
      decisionNote: null,
      updatedAt: nowIso,
      history: [
        makeHistoryEvent({
          action: isApproved ? "approved" : "created",
          actor: options.actor,
          note: options.input.description.trim(),
          at: nowIso,
        }),
      ],
    };
    createdRecords.push(record);
  }

  const group: LeaveGroupRecord = {
    id: groupId,
    type: "dispensasi",
    scope: options.input.scope,
    classId: groupClassId,
    className: groupClassName,
    grade: groupGrade,
    academicYear: settings.academicYear,
    startDate: options.input.startDate,
    endDate: options.input.endDate,
    description: options.input.description.trim(),
    studentCount: createdRecords.length,
    skippedStudentIds: skippedDetails.map((item) => item.studentId),
    skippedDetails,
    sharedAttachments: [],
    createdBy: options.actor.uid,
    createdByName: options.actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await options.firestore.setDocument(
    `leaveGroups/${groupId}`,
    group as unknown as Record<string, unknown>,
  );
  await Promise.all(
    createdRecords.map((record) =>
      options.firestore.setDocument(
        `leaveRequests/${record.id}`,
        record as unknown as Record<string, unknown>,
      ),
    ),
  );

  if (options.input.initialStatus === "approved") {
    await Promise.all(
      createdRecords.map((record) =>
        syncApprovedLeaveToAttendanceEntries({
          firestore: options.firestore,
          studentId: record.studentId,
          startDate: record.startDate,
          endDate: record.endDate,
          actor: options.actor,
          now,
        }),
      ),
    );
    if (settings.waEnabled) {
      const clock = resolveSchoolClock(now, settings.timezone);
      const studentById = new Map(targetStudents.map((student) => [student.id, student]));
      await Promise.all(
        createdRecords.map(async (record) => {
          if (record.startDate <= clock.dateKey && clock.dateKey <= record.endDate) {
            try {
              await cancelPendingAbsentWaNotice({
                firestore: options.firestore,
                studentId: record.studentId,
                dateKey: clock.dateKey,
                reason: "Dibatalkan otomatis karena siswa memiliki Dispensasi yang disetujui.",
                now,
              });
            } catch (error) {
              console.error(
                "Gagal membatalkan notifikasi tidak hadir setelah dispensasi disetujui.",
                error instanceof Error ? error.message : "unknown",
              );
            }
          }
          const student = studentById.get(record.studentId);
          if (!student?.parentWhatsapp) {
            return;
          }
          try {
            await enqueueLeaveApprovedWaNotice({
              firestore: options.firestore,
              settings,
              student,
              leave: record,
              now,
            });
          } catch (error) {
            console.error(
              "Gagal memasukkan notifikasi dispensasi ke antrean.",
              error instanceof Error ? error.message : "unknown",
            );
          }
        }),
      );
    }
  }

  await writeActivityLog(options.firestore, {
    action: "leave_bulk_dispensasi_created",
    actorUid: options.actor.uid,
    targetType: "leaveGroup",
    targetId: groupId,
    classId: groupClassId,
    metadata: {
      scope: group.scope,
      grade: group.grade,
      createdCount: createdRecords.length,
      skippedCount: skippedDetails.length,
      startDate: group.startDate,
      endDate: group.endDate,
    },
    createdAt: nowIso,
  });

  return {
    ok: true,
    data: {
      group,
      createdCount: createdRecords.length,
      skippedCount: skippedDetails.length,
      skippedDetails,
    },
  };
}

export async function verifyLeaveRequest(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  leaveId: string;
  input: VerifyLeaveInput;
  now?: Date;
}): Promise<LeaveStoreResult<LeaveRequestRecord>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk memverifikasi izin siswa.",
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const assignments = hasSchoolWideLeaveWrite(options.actor)
    ? []
    : await loadStaffHomeroomAssignments(
        options.firestore,
        settings.academicYear,
        options.actor.uid,
      );

  for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt += 1) {
    try {
      const txResult = await options.firestore.runTransaction<LeaveStoreResult<LeaveRequestRecord>>(
        async (tx) => {
          const snap = await tx.get<Record<string, unknown>>(`leaveRequests/${options.leaveId}`);
          if (!snap.exists || !snap.data) {
            return {
              ok: false,
              status: 404,
              code: "NOT_FOUND",
              message: "Catatan izin tidak ditemukan.",
            };
          }
          const existing = hydrateLeaveRecord(options.leaveId, snap.data);
          if (
            !canWriteLeaveClass({
              staff: options.actor,
              assignments,
              classId: existing.classId,
              className: existing.className,
              academicYear: existing.academicYear || settings.academicYear,
            })
          ) {
            return {
              ok: false,
              status: 403,
              code: "FORBIDDEN",
              message: "Anda tidak memiliki izin untuk memverifikasi izin di kelas ini.",
            };
          }
          if (existing.status !== "pending") {
            return {
              ok: false,
              status: 409,
              code: "ALREADY_DECIDED",
              message: "Catatan izin ini sudah diputuskan sebelumnya. Muat ulang daftar.",
            };
          }

          const note = options.input.decisionNote?.trim() || null;
          const updated: LeaveRequestRecord = {
            ...existing,
            status: options.input.decision,
            verifiedBy: options.actor.uid,
            verifiedByName: options.actor.name,
            verifiedAt: nowIso,
            decisionNote: note,
            updatedAt: nowIso,
            history: [
              ...existing.history,
              makeHistoryEvent({
                action: options.input.decision,
                actor: options.actor,
                note,
                at: nowIso,
              }),
            ],
          };

          tx.update(`leaveRequests/${options.leaveId}`, {
            status: updated.status,
            verifiedBy: updated.verifiedBy,
            verifiedByName: updated.verifiedByName,
            verifiedAt: updated.verifiedAt,
            decisionNote: updated.decisionNote,
            updatedAt: updated.updatedAt,
            history: updated.history,
          });
          return { ok: true, data: updated };
        },
      );

      if (txResult.ok) {
        if (txResult.data.status === "approved") {
          await syncApprovedLeaveToAttendanceEntries({
            firestore: options.firestore,
            studentId: txResult.data.studentId,
            startDate: txResult.data.startDate,
            endDate: txResult.data.endDate,
            actor: options.actor,
            now: options.now,
          });
          if (settings.waEnabled) {
            const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
            if (
              txResult.data.startDate <= clock.dateKey &&
              clock.dateKey <= txResult.data.endDate
            ) {
              try {
                await cancelPendingAbsentWaNotice({
                  firestore: options.firestore,
                  studentId: txResult.data.studentId,
                  dateKey: clock.dateKey,
                  reason: "Dibatalkan otomatis karena siswa memiliki izin yang disetujui.",
                  now: options.now,
                });
              } catch (error) {
                console.error(
                  "Gagal membatalkan notifikasi tidak hadir setelah verifikasi izin.",
                  error instanceof Error ? error.message : "unknown",
                );
              }
            }
            try {
              const studentSnap = await options.firestore.getDocument<Partial<StudentRecord>>(
                `students/${txResult.data.studentId}`,
              );
              if (studentSnap.exists && studentSnap.data) {
                const student = hydrateStudentRecord(txResult.data.studentId, studentSnap.data);
                if (student.parentWhatsapp) {
                  await enqueueLeaveApprovedWaNotice({
                    firestore: options.firestore,
                    settings,
                    student,
                    leave: txResult.data,
                    now: options.now,
                  });
                }
              }
            } catch (error) {
              console.error(
                "Gagal memasukkan notifikasi verifikasi izin ke antrean.",
                error instanceof Error ? error.message : "unknown",
              );
            }
          }
        }
        await writeActivityLog(options.firestore, {
          action: "leave_verified",
          actorUid: options.actor.uid,
          targetType: "leaveRequest",
          targetId: options.leaveId,
          classId: txResult.data.classId,
          metadata: { decision: options.input.decision },
          createdAt: nowIso,
        });
      }
      return txResult;
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  return {
    ok: false,
    status: 409,
    code: "CONFLICT",
    message: "Gagal menyelesaikan verifikasi karena ada perubahan bersamaan. Coba lagi.",
  };
}

export async function updateLeaveDecision(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  leaveId: string;
  input: UpdateLeaveDecisionInput;
  now?: Date;
}): Promise<LeaveStoreResult<LeaveRequestRecord>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mengubah keputusan izin.",
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const assignments = hasSchoolWideLeaveWrite(options.actor)
    ? []
    : await loadStaffHomeroomAssignments(
        options.firestore,
        settings.academicYear,
        options.actor.uid,
      );

  // Preload student's leaves before tx when overturning rejected -> approved to validate non-overlap (BR-IZN-05).
  let existingForOverlapCheck: LeaveRequestRecord[] = [];
  if (options.input.action === "approve") {
    const initialSnap = await options.firestore.getDocument<Record<string, unknown>>(
      `leaveRequests/${options.leaveId}`,
    );
    if (initialSnap.exists && initialSnap.data) {
      const target = hydrateLeaveRecord(options.leaveId, initialSnap.data);
      existingForOverlapCheck = await loadLeavesForStudent(options.firestore, target.studentId);
    }
  }

  for (let attempt = 1; attempt <= MAX_TX_ATTEMPTS; attempt += 1) {
    try {
      const txResult = await options.firestore.runTransaction<LeaveStoreResult<LeaveRequestRecord>>(
        async (tx) => {
          const snap = await tx.get<Record<string, unknown>>(`leaveRequests/${options.leaveId}`);
          if (!snap.exists || !snap.data) {
            return {
              ok: false,
              status: 404,
              code: "NOT_FOUND",
              message: "Catatan izin tidak ditemukan.",
            };
          }
          const existing = hydrateLeaveRecord(options.leaveId, snap.data);
          if (
            !canWriteLeaveClass({
              staff: options.actor,
              assignments,
              classId: existing.classId,
              className: existing.className,
              academicYear: existing.academicYear || settings.academicYear,
            })
          ) {
            return {
              ok: false,
              status: 403,
              code: "FORBIDDEN",
              message: "Anda tidak memiliki izin untuk mengubah keputusan izin di kelas ini.",
            };
          }

          const reason = options.input.reason.trim();
          let nextStatus: LeaveStatus = existing.status;
          let nextEndDate = existing.endDate;
          let historyAction: LeaveHistoryEvent["action"];
          let previousEndDate: string | null = null;
          let newEndDate: string | null = null;

          if (options.input.action === "cancel") {
            if (existing.status !== "approved" && existing.status !== "pending") {
              return {
                ok: false,
                status: 422,
                code: "INVALID_STATE",
                message: "Hanya izin menunggu verifikasi atau disetujui yang bisa dibatalkan.",
              };
            }
            nextStatus = "cancelled";
            historyAction = "cancelled";
          } else if (options.input.action === "shorten") {
            if (existing.status !== "approved") {
              return {
                ok: false,
                status: 422,
                code: "INVALID_STATE",
                message: "Hanya izin yang sudah disetujui yang tanggalnya bisa dipersingkat.",
              };
            }
            const candidateEnd = options.input.newEndDate ?? "";
            if (candidateEnd < existing.startDate || candidateEnd >= existing.endDate) {
              return {
                ok: false,
                status: 422,
                code: "INVALID_SHORTEN_DATE",
                message:
                  "Tanggal selesai baru harus berada di antara tanggal mulai dan sebelum tanggal selesai saat ini.",
              };
            }
            previousEndDate = existing.endDate;
            newEndDate = candidateEnd;
            nextEndDate = candidateEnd;
            historyAction = "shortened";
          } else {
            if (existing.status !== "rejected") {
              return {
                ok: false,
                status: 422,
                code: "INVALID_STATE",
                message: "Hanya izin berstatus ditolak yang bisa diubah menjadi disetujui.",
              };
            }
            const conflict = findOverlappingLeave(
              existingForOverlapCheck,
              existing.startDate,
              existing.endDate,
              existing.id,
            );
            if (conflict) {
              return {
                ok: false,
                status: 409,
                code: "OVERLAPPING_LEAVE",
                message: overlapMessage(conflict),
              };
            }
            nextStatus = "approved";
            historyAction = "overturned_approved";
          }

          const updated: LeaveRequestRecord = {
            ...existing,
            status: nextStatus,
            endDate: nextEndDate,
            verifiedBy: options.actor.uid,
            verifiedByName: options.actor.name,
            verifiedAt: nowIso,
            decisionNote: reason,
            updatedAt: nowIso,
            history: [
              ...existing.history,
              makeHistoryEvent({
                action: historyAction,
                actor: options.actor,
                note: reason,
                at: nowIso,
                previousEndDate,
                newEndDate,
              }),
            ],
          };

          tx.update(`leaveRequests/${options.leaveId}`, {
            status: updated.status,
            endDate: updated.endDate,
            verifiedBy: updated.verifiedBy,
            verifiedByName: updated.verifiedByName,
            verifiedAt: updated.verifiedAt,
            decisionNote: updated.decisionNote,
            updatedAt: updated.updatedAt,
            history: updated.history,
          });
          return { ok: true, data: updated };
        },
      );

      if (txResult.ok) {
        const syncEnd =
          options.input.action === "shorten" &&
          txResult.data.history[txResult.data.history.length - 1]?.previousEndDate
            ? (txResult.data.history[txResult.data.history.length - 1]?.previousEndDate as string)
            : txResult.data.endDate;
        await syncApprovedLeaveToAttendanceEntries({
          firestore: options.firestore,
          studentId: txResult.data.studentId,
          startDate: txResult.data.startDate,
          endDate: syncEnd,
          actor: options.actor,
          now: options.now,
        });
        if (
          options.input.action === "approve" &&
          txResult.data.status === "approved" &&
          settings.waEnabled
        ) {
          const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
          if (txResult.data.startDate <= clock.dateKey && clock.dateKey <= txResult.data.endDate) {
            try {
              await cancelPendingAbsentWaNotice({
                firestore: options.firestore,
                studentId: txResult.data.studentId,
                dateKey: clock.dateKey,
                reason: "Dibatalkan otomatis karena siswa memiliki izin yang disetujui.",
                now: options.now,
              });
            } catch (error) {
              console.error(
                "Gagal membatalkan notifikasi tidak hadir setelah perubahan keputusan izin.",
                error instanceof Error ? error.message : "unknown",
              );
            }
          }
          try {
            const studentSnap = await options.firestore.getDocument<Partial<StudentRecord>>(
              `students/${txResult.data.studentId}`,
            );
            if (studentSnap.exists && studentSnap.data) {
              const student = hydrateStudentRecord(txResult.data.studentId, studentSnap.data);
              if (student.parentWhatsapp) {
                await enqueueLeaveApprovedWaNotice({
                  firestore: options.firestore,
                  settings,
                  student,
                  leave: txResult.data,
                  now: options.now,
                });
              }
            }
          } catch (error) {
            console.error(
              "Gagal memasukkan notifikasi perubahan keputusan izin ke antrean.",
              error instanceof Error ? error.message : "unknown",
            );
          }
        }
        await writeActivityLog(options.firestore, {
          action: "leave_decision_updated",
          actorUid: options.actor.uid,
          targetType: "leaveRequest",
          targetId: options.leaveId,
          classId: txResult.data.classId,
          metadata: {
            action: options.input.action,
            status: txResult.data.status,
            endDate: txResult.data.endDate,
          },
          createdAt: nowIso,
        });
      }
      return txResult;
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  return {
    ok: false,
    status: 409,
    code: "CONFLICT",
    message: "Gagal mengubah keputusan karena ada perubahan bersamaan. Coba lagi.",
  };
}

export async function updateLeaveGroupDecision(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  groupId: string;
  input: UpdateLeaveGroupDecisionInput;
  now?: Date;
}): Promise<LeaveStoreResult<{ group: LeaveGroupRecord; updatedCount: number }>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mengubah keputusan kelompok Dispensasi.",
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const [groupSnap, memberRows, assignments] = await Promise.all([
    options.firestore.getDocument<Record<string, unknown>>(`leaveGroups/${options.groupId}`),
    options.firestore.runQuery<Record<string, unknown>>({
      from: [{ collectionId: "leaveRequests" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "groupId" },
          op: "EQUAL",
          value: { stringValue: options.groupId },
        },
      },
    }),
    hasSchoolWideLeaveWrite(options.actor)
      ? Promise.resolve([] as HomeroomAssignment[])
      : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
  ]);

  if (!groupSnap.exists || !groupSnap.data) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Kelompok Dispensasi tidak ditemukan.",
    };
  }

  const group = hydrateLeaveGroupRecord(options.groupId, groupSnap.data);
  const members = memberRows.map((row) => hydrateLeaveRecord(row.id, row.data));

  for (const member of members) {
    if (
      !canWriteLeaveClass({
        staff: options.actor,
        assignments,
        classId: member.classId,
        className: member.className,
        academicYear: member.academicYear || settings.academicYear,
      })
    ) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mengubah seluruh anggota kelompok Dispensasi ini.",
      };
    }
  }

  if (options.input.action === "shorten") {
    const candidateEnd = options.input.newEndDate ?? "";
    if (candidateEnd < group.startDate || candidateEnd >= group.endDate) {
      return {
        ok: false,
        status: 422,
        code: "INVALID_SHORTEN_DATE",
        message:
          "Tanggal selesai baru harus berada di antara tanggal mulai dan sebelum tanggal selesai saat ini.",
      };
    }
  }

  const reason = options.input.reason.trim();
  const updatedMembers: LeaveRequestRecord[] = [];
  for (const member of members) {
    if (options.input.action === "cancel") {
      if (member.status !== "approved" && member.status !== "pending") {
        continue;
      }
      updatedMembers.push({
        ...member,
        status: "cancelled",
        decisionNote: reason,
        updatedAt: nowIso,
        history: [
          ...member.history,
          makeHistoryEvent({
            action: "cancelled",
            actor: options.actor,
            note: reason,
            at: nowIso,
          }),
        ],
      });
    } else if (options.input.action === "shorten" && options.input.newEndDate) {
      if (member.status !== "approved" || options.input.newEndDate >= member.endDate) {
        continue;
      }
      const nextEnd = options.input.newEndDate;
      if (nextEnd < member.startDate) {
        continue;
      }
      updatedMembers.push({
        ...member,
        endDate: nextEnd,
        decisionNote: reason,
        updatedAt: nowIso,
        history: [
          ...member.history,
          makeHistoryEvent({
            action: "shortened",
            actor: options.actor,
            note: reason,
            at: nowIso,
            previousEndDate: member.endDate,
            newEndDate: nextEnd,
          }),
        ],
      });
    }
  }

  await Promise.all(
    updatedMembers.map((member) =>
      options.firestore.patchDocument(`leaveRequests/${member.id}`, {
        status: member.status,
        endDate: member.endDate,
        decisionNote: member.decisionNote,
        updatedAt: member.updatedAt,
        history: member.history,
      }),
    ),
  );

  await Promise.all(
    updatedMembers.map((member) => {
      const prevEnd =
        options.input.action === "shorten"
          ? (member.history[member.history.length - 1]?.previousEndDate ?? member.endDate)
          : member.endDate;
      return syncApprovedLeaveToAttendanceEntries({
        firestore: options.firestore,
        studentId: member.studentId,
        startDate: member.startDate,
        endDate: prevEnd,
        actor: options.actor,
        now: options.now,
      });
    }),
  );

  const nextGroup: LeaveGroupRecord = {
    ...group,
    endDate:
      options.input.action === "shorten" && options.input.newEndDate
        ? options.input.newEndDate
        : group.endDate,
    updatedAt: nowIso,
  };
  await options.firestore.patchDocument(`leaveGroups/${options.groupId}`, {
    endDate: nextGroup.endDate,
    updatedAt: nextGroup.updatedAt,
  });

  await writeActivityLog(options.firestore, {
    action: "leave_group_decision_updated",
    actorUid: options.actor.uid,
    targetType: "leaveGroup",
    targetId: options.groupId,
    classId: nextGroup.classId,
    metadata: {
      action: options.input.action,
      updatedCount: updatedMembers.length,
    },
    createdAt: nowIso,
  });

  return {
    ok: true,
    data: {
      group: nextGroup,
      updatedCount: updatedMembers.length,
    },
  };
}

export async function uploadLeaveAttachments(options: {
  firestore: FirestoreClient;
  storage: R2Bucket | null | undefined;
  actor: StaffProfile;
  target: { kind: "leave"; id: string } | { kind: "group"; id: string };
  files: ReadonlyArray<{ bytes: ArrayBuffer; filename: string; declaredContentType: string }>;
  now?: Date;
}): Promise<LeaveStoreResult<LeaveAttachment[]>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mengunggah lampiran izin.",
    };
  }
  if (!options.storage) {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "Penyimpanan berkas sekolah belum siap. Hubungi admin sekolah.",
    };
  }
  if (options.files.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "NO_FILES",
      message: "Pilih minimal satu file untuk diunggah.",
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const settings = await loadSchoolSettings(options.firestore);
  const assignments = hasSchoolWideLeaveWrite(options.actor)
    ? []
    : await loadStaffHomeroomAssignments(
        options.firestore,
        settings.academicYear,
        options.actor.uid,
      );

  let existingAttachments: LeaveAttachment[] = [];
  let ownerClassId: string | null = null;
  let ownerClassName: string | null = null;
  let ownerStudentId: string | null = null;
  let ownerAcademicYear = settings.academicYear;
  let leaveDoc: LeaveRequestRecord | null = null;
  let groupDoc: LeaveGroupRecord | null = null;

  if (options.target.kind === "leave") {
    const snap = await options.firestore.getDocument<Record<string, unknown>>(
      `leaveRequests/${options.target.id}`,
    );
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "Catatan izin tidak ditemukan.",
      };
    }
    leaveDoc = hydrateLeaveRecord(options.target.id, snap.data);
    if (
      !canWriteLeaveClass({
        staff: options.actor,
        assignments,
        classId: leaveDoc.classId,
        className: leaveDoc.className,
        academicYear: leaveDoc.academicYear || settings.academicYear,
      })
    ) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mengunggah lampiran izin di kelas ini.",
      };
    }
    existingAttachments = leaveDoc.attachments;
    ownerClassId = leaveDoc.classId;
    ownerClassName = leaveDoc.className;
    ownerStudentId = leaveDoc.studentId;
    ownerAcademicYear = leaveDoc.academicYear || settings.academicYear;
  } else {
    const snap = await options.firestore.getDocument<Record<string, unknown>>(
      `leaveGroups/${options.target.id}`,
    );
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        code: "NOT_FOUND",
        message: "Kelompok Dispensasi tidak ditemukan.",
      };
    }
    groupDoc = hydrateLeaveGroupRecord(options.target.id, snap.data);
    if (groupDoc.classId && groupDoc.className) {
      if (
        !canWriteLeaveClass({
          staff: options.actor,
          assignments,
          classId: groupDoc.classId,
          className: groupDoc.className,
          academicYear: groupDoc.academicYear || settings.academicYear,
        })
      ) {
        return {
          ok: false,
          status: 403,
          code: "FORBIDDEN",
          message: "Anda tidak memiliki izin untuk mengunggah lampiran kelompok ini.",
        };
      }
    } else if (!hasSchoolWideLeaveWrite(options.actor)) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: "Hanya admin dan Guru BK yang boleh mengunggah lampiran kelompok lintas kelas.",
      };
    }
    existingAttachments = groupDoc.sharedAttachments;
    ownerClassId = groupDoc.classId;
    ownerClassName = groupDoc.className;
    ownerAcademicYear = groupDoc.academicYear || settings.academicYear;
  }

  if (existingAttachments.length + options.files.length > LEAVE_MAX_ATTACHMENTS) {
    return {
      ok: false,
      status: 400,
      code: "TOO_MANY_ATTACHMENTS",
      message: "Lampiran paling banyak 3 file.",
    };
  }

  // Validate and sanitize every file BEFORE writing anything to R2 or Firestore.
  const validated: Array<{
    mimeType: LeaveAttachment["mimeType"];
    originalName: string;
    sanitizedBytes: Uint8Array;
  }> = [];
  for (const file of options.files) {
    const check = validateAndSanitizeLeaveAttachment(file);
    if (!check.ok) {
      return {
        ok: false,
        status: check.status,
        code: "INVALID_ATTACHMENT",
        message: check.message,
      };
    }
    validated.push({
      mimeType: check.mimeType,
      originalName: check.originalName,
      sanitizedBytes: check.sanitizedBytes,
    });
  }

  const created: LeaveAttachment[] = [];
  for (const item of validated) {
    const attachmentId = crypto.randomUUID();
    const r2Key = leaveAttachmentR2Key(options.target.id, attachmentId, item.mimeType);
    await options.storage.put(r2Key, item.sanitizedBytes, {
      httpMetadata: {
        contentType: item.mimeType,
        cacheControl: "no-store",
      },
    });
    const metadata: LeaveAttachment = {
      id: attachmentId,
      r2Key,
      originalName: item.originalName,
      mimeType: item.mimeType,
      sizeBytes: item.sanitizedBytes.byteLength,
      uploadedBy: options.actor.uid,
      uploadedByName: options.actor.name,
      uploadedAt: nowIso,
    };
    const indexDoc: LeaveAttachmentIndexDoc = {
      attachmentId,
      ownerType: options.target.kind,
      ownerId: options.target.id,
      leaveId: options.target.kind === "leave" ? options.target.id : null,
      groupId: options.target.kind === "group" ? options.target.id : null,
      studentId: ownerStudentId,
      classId: ownerClassId,
      className: ownerClassName,
      academicYear: ownerAcademicYear,
      r2Key,
      originalName: item.originalName,
      mimeType: item.mimeType,
      sizeBytes: item.sanitizedBytes.byteLength,
      uploadedBy: options.actor.uid,
      uploadedByName: options.actor.name,
      uploadedAt: nowIso,
    };
    await options.firestore.setDocument(
      `leaveAttachmentIndex/${attachmentId}`,
      indexDoc as unknown as Record<string, unknown>,
    );
    created.push(metadata);
  }

  const nextAttachments = [...existingAttachments, ...created];
  if (leaveDoc) {
    const nextHistory = [
      ...leaveDoc.history,
      ...created.map((att) =>
        makeHistoryEvent({
          action: "attachment_added",
          actor: options.actor,
          note: att.originalName,
          at: nowIso,
        }),
      ),
    ];
    await options.firestore.patchDocument(`leaveRequests/${leaveDoc.id}`, {
      attachments: nextAttachments,
      history: nextHistory,
      updatedAt: nowIso,
    });
  } else if (groupDoc) {
    await options.firestore.patchDocument(`leaveGroups/${groupDoc.id}`, {
      sharedAttachments: nextAttachments,
      updatedAt: nowIso,
    });
  }

  await writeActivityLog(options.firestore, {
    action: "leave_attachment_uploaded",
    actorUid: options.actor.uid,
    targetType: options.target.kind === "leave" ? "leaveRequest" : "leaveGroup",
    targetId: options.target.id,
    classId: ownerClassId,
    metadata: { count: created.length },
    createdAt: nowIso,
  });

  return { ok: true, data: nextAttachments };
}

export async function getLeaveAttachmentForStream(options: {
  firestore: FirestoreClient;
  storage: R2Bucket | null | undefined;
  actor: StaffProfile;
  attachmentId: string;
  ipAddress: string;
  isDownload: boolean;
  now?: Date;
}): Promise<
  LeaveStoreResult<{
    body: ReadableStream | null;
    index: LeaveAttachmentIndexDoc;
  }>
> {
  if (!options.storage) {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "Penyimpanan berkas sekolah belum siap.",
    };
  }

  const indexSnap = await options.firestore.getDocument<LeaveAttachmentIndexDoc>(
    `leaveAttachmentIndex/${options.attachmentId}`,
  );
  if (!indexSnap.exists || !indexSnap.data) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Lampiran tidak ditemukan.",
    };
  }
  const index = indexSnap.data;
  const settings = await loadSchoolSettings(options.firestore);
  const assignments = hasSchoolWideLeaveRead(options.actor)
    ? []
    : await loadStaffHomeroomAssignments(
        options.firestore,
        settings.academicYear,
        options.actor.uid,
      );

  const allowed =
    hasSchoolWideLeaveRead(options.actor) ||
    (index.classId &&
      index.className &&
      canReadLeaveClass({
        staff: options.actor,
        assignments,
        classId: index.classId,
        className: index.className,
        academicYear: index.academicYear || settings.academicYear,
      }));

  if (!allowed) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk membuka lampiran ini.",
    };
  }

  const object = await options.storage.get(index.r2Key);
  if (!object) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Berkas lampiran tidak ditemukan di penyimpanan.",
    };
  }

  await logAttachmentAccess({
    firestore: options.firestore,
    attachmentIndex: index,
    actor: options.actor,
    ipAddress: options.ipAddress,
    isDownload: options.isDownload,
    now: options.now,
  });

  return {
    ok: true,
    data: {
      body: object.body,
      index,
    },
  };
}

export async function deleteLeaveAttachment(options: {
  firestore: FirestoreClient;
  storage: R2Bucket | null | undefined;
  actor: StaffProfile;
  attachmentId: string;
  now?: Date;
}): Promise<LeaveStoreResult<{ deleted: true }>> {
  if (!canManageLeaves(options.actor)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk menghapus lampiran izin.",
    };
  }
  if (!options.storage) {
    return {
      ok: false,
      status: 503,
      code: "STORAGE_UNAVAILABLE",
      message: "Penyimpanan berkas sekolah belum siap.",
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const indexSnap = await options.firestore.getDocument<LeaveAttachmentIndexDoc>(
    `leaveAttachmentIndex/${options.attachmentId}`,
  );
  if (!indexSnap.exists || !indexSnap.data) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Lampiran tidak ditemukan.",
    };
  }

  const index = indexSnap.data;
  const settings = await loadSchoolSettings(options.firestore);
  const assignments = hasSchoolWideLeaveWrite(options.actor)
    ? []
    : await loadStaffHomeroomAssignments(
        options.firestore,
        settings.academicYear,
        options.actor.uid,
      );

  const allowed =
    hasSchoolWideLeaveWrite(options.actor) ||
    (index.classId &&
      index.className &&
      canWriteLeaveClass({
        staff: options.actor,
        assignments,
        classId: index.classId,
        className: index.className,
        academicYear: index.academicYear || settings.academicYear,
      }));

  if (!allowed) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk menghapus lampiran ini.",
    };
  }

  if (index.ownerType === "leave") {
    const leaveSnap = await options.firestore.getDocument<Record<string, unknown>>(
      `leaveRequests/${index.ownerId}`,
    );
    if (leaveSnap.exists && leaveSnap.data) {
      const leave = hydrateLeaveRecord(index.ownerId, leaveSnap.data);
      const nextAttachments = leave.attachments.filter((att) => att.id !== options.attachmentId);
      const nextHistory = [
        ...leave.history,
        makeHistoryEvent({
          action: "attachment_deleted",
          actor: options.actor,
          note: index.originalName,
          at: nowIso,
        }),
      ];
      await options.firestore.patchDocument(`leaveRequests/${leave.id}`, {
        attachments: nextAttachments,
        history: nextHistory,
        updatedAt: nowIso,
      });
    }
  } else {
    const groupSnap = await options.firestore.getDocument<Record<string, unknown>>(
      `leaveGroups/${index.ownerId}`,
    );
    if (groupSnap.exists && groupSnap.data) {
      const group = hydrateLeaveGroupRecord(index.ownerId, groupSnap.data);
      const nextAttachments = group.sharedAttachments.filter(
        (att) => att.id !== options.attachmentId,
      );
      await options.firestore.patchDocument(`leaveGroups/${group.id}`, {
        sharedAttachments: nextAttachments,
        updatedAt: nowIso,
      });
    }
  }

  await options.firestore.deleteDocument(`leaveAttachmentIndex/${options.attachmentId}`);
  if (typeof options.storage.delete === "function") {
    await options.storage.delete(index.r2Key);
  }

  await writeActivityLog(options.firestore, {
    action: "leave_attachment_deleted",
    actorUid: options.actor.uid,
    targetType: index.ownerType === "leave" ? "leaveRequest" : "leaveGroup",
    targetId: index.ownerId,
    classId: index.classId,
    metadata: { attachmentId: options.attachmentId },
    createdAt: nowIso,
  });

  return { ok: true, data: { deleted: true } };
}
