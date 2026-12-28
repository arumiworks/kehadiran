import type {
  AbsenceRecordStatus,
  AttendanceBulkAbsenceResult,
  AttendanceChangeRecord,
  AttendanceCorrectionResult,
  AttendanceEntryRecord,
} from "../../shared/attendance.ts";
import { hydrateSchoolDayEntry, resolveSchoolDayState } from "../../shared/calendar.ts";
import type { HomeroomAssignment, SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { StudentRecord } from "../../shared/students.ts";
import { canCorrectAttendanceClass } from "./attendance-access.ts";
import { resolveSchoolClock, type SchoolClockSnapshot } from "./attendance-store.ts";
import { type FirestoreClient, FirestoreConflictError } from "./firestore.ts";
import { loadSchoolSettings, loadStaffHomeroomAssignments } from "./school-data.ts";
import { hydrateStudentRecord } from "./students.ts";

const MAX_ABSENCE_TX_ATTEMPTS = 4;

export type AbsenceRejectionCode =
  "FORBIDDEN" | "NOT_FOUND" | "ALREADY_RECORDED" | "NOT_SCHOOL_DAY" | "FUTURE_DATE";

export interface AbsenceRejection {
  kind: "rejected";
  httpStatus: 403 | 404 | 409 | 422;
  error: {
    code: AbsenceRejectionCode;
    message: string;
  };
}

export interface RecordAbsenceParams {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  studentId: string;
  status: AbsenceRecordStatus;
  reason: string;
  now?: Date;
}

export type RecordAbsenceOutcome =
  | {
      kind: "recorded";
      httpStatus: 201;
      payload: AttendanceCorrectionResult;
    }
  | AbsenceRejection;

export interface RecordBulkAbsenceParams {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  studentIds: readonly string[];
  status: AbsenceRecordStatus;
  reason: string;
  now?: Date;
}

export type RecordBulkAbsenceOutcome =
  | {
      kind: "recorded";
      httpStatus: 200;
      payload: AttendanceBulkAbsenceResult;
    }
  | AbsenceRejection;

interface AbsenceWriteContext {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  status: AbsenceRecordStatus;
  trimmedReason: string;
  settings: SchoolSettings;
  clock: SchoolClockSnapshot;
  assignments: HomeroomAssignment[];
}

async function prepareAbsenceWriteContext(params: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  status: AbsenceRecordStatus;
  reason: string;
  now?: Date;
}): Promise<AbsenceWriteContext | AbsenceRejection> {
  const { firestore, actor, dateKey, status } = params;
  const trimmedReason = params.reason.trim();
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(params.now ?? new Date(), settings.timezone);

  if (dateKey > clock.dateKey) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "FUTURE_DATE",
        message: "Status ketidakhadiran hanya bisa dicatat untuk hari ini atau tanggal sebelumnya.",
      },
    };
  }

  const schoolDaySnap = await firestore.getDocument<Record<string, unknown>>(
    `schoolDays/${dateKey}`,
  );
  const hydratedDay =
    schoolDaySnap.exists && schoolDaySnap.data
      ? hydrateSchoolDayEntry(dateKey, schoolDaySnap.data)
      : null;
  const dayStatus = resolveSchoolDayState({
    dateKey,
    effectiveDays: settings.effectiveDays,
    schoolDay: hydratedDay,
  });

  if (!dayStatus.isSchoolDay) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "NOT_SCHOOL_DAY",
        message:
          "Status ketidakhadiran tidak bisa dicatat pada hari libur atau di luar hari sekolah.",
      },
    };
  }

  const assignments = actor.roles.includes("admin")
    ? []
    : await loadStaffHomeroomAssignments(firestore, settings.academicYear, actor.uid);

  return {
    firestore,
    actor,
    dateKey,
    status,
    trimmedReason,
    settings,
    clock,
    assignments,
  };
}

function validateStudentForAbsence(
  ctx: AbsenceWriteContext,
  studentId: string,
  studentData: Partial<StudentRecord> | null,
  exists: boolean,
): { ok: true; student: StudentRecord } | { ok: false; rejection: AbsenceRejection } {
  if (!exists || !studentData) {
    return {
      ok: false,
      rejection: {
        kind: "rejected",
        httpStatus: 404,
        error: {
          code: "NOT_FOUND",
          message: "Data siswa tidak ditemukan.",
        },
      },
    };
  }

  const student = hydrateStudentRecord(studentId, studentData);
  if (!student.active) {
    return {
      ok: false,
      rejection: {
        kind: "rejected",
        httpStatus: 404,
        error: {
          code: "NOT_FOUND",
          message: "Siswa berstatus nonaktif sehingga ketidakhadiran tidak bisa dicatat.",
        },
      },
    };
  }

  const academicYear = student.academicYear || ctx.settings.academicYear;
  if (
    !canCorrectAttendanceClass({
      staff: ctx.actor,
      assignments: ctx.assignments,
      classId: student.classId,
      className: student.className,
      academicYear,
    })
  ) {
    return {
      ok: false,
      rejection: {
        kind: "rejected",
        httpStatus: 403,
        error: {
          code: "FORBIDDEN",
          message: "Anda tidak memiliki izin untuk mencatat status siswa di kelas ini.",
        },
      },
    };
  }

  return { ok: true, student };
}

async function writeAbsenceForStudent(
  ctx: AbsenceWriteContext,
  studentId: string,
): Promise<RecordAbsenceOutcome> {
  const entryPath = `attendanceDays/${ctx.dateKey}/entries/${studentId}`;

  for (let attempt = 1; attempt <= MAX_ABSENCE_TX_ATTEMPTS; attempt += 1) {
    try {
      return await ctx.firestore.runTransaction<RecordAbsenceOutcome>(async (tx) => {
        const [studentSnap, existingSnap] = await Promise.all([
          tx.get<Partial<StudentRecord>>(`students/${studentId}`),
          tx.get<Partial<AttendanceEntryRecord>>(entryPath),
        ]);

        const validation = validateStudentForAbsence(
          ctx,
          studentId,
          studentSnap.data,
          studentSnap.exists,
        );
        if (!validation.ok) {
          return validation.rejection;
        }

        if (existingSnap.exists && existingSnap.data) {
          return {
            kind: "rejected",
            httpStatus: 409,
            error: {
              code: "ALREADY_RECORDED",
              message:
                "Siswa ini sudah memiliki catatan pada tanggal ini. Gunakan Koreksi untuk mengubah status.",
            },
          };
        }

        const { student } = validation;
        const entry: AttendanceEntryRecord = {
          id: student.id,
          dateKey: ctx.dateKey,
          studentId: student.id,
          nisn: student.nisn,
          studentName: student.name,
          classId: student.classId,
          className: student.className,
          academicYear: student.academicYear || ctx.settings.academicYear,
          status: ctx.status,
          arrivalTime: null,
          lateThresholdTime: ctx.settings.lateThresholdTime,
          source: "correction",
          reason: ctx.trimmedReason,
          recordedAt: ctx.clock.nowIso,
          recordedBy: ctx.actor.uid,
          recordedByName: ctx.actor.name,
          updatedAt: ctx.clock.nowIso,
          updatedBy: ctx.actor.uid,
        };

        const changeId = crypto.randomUUID();
        const change: AttendanceChangeRecord = {
          id: changeId,
          dateKey: ctx.dateKey,
          studentId: student.id,
          actorUid: ctx.actor.uid,
          actorName: ctx.actor.name,
          changedAt: ctx.clock.nowIso,
          reason: ctx.trimmedReason,
          before: {
            status: null,
            arrivalTime: null,
            source: null,
            reason: null,
          },
          after: {
            status: ctx.status,
            arrivalTime: null,
            source: "correction",
            reason: ctx.trimmedReason,
          },
        };

        tx.create(entryPath, entry as unknown as Record<string, unknown>);
        tx.create(`${entryPath}/changes/${changeId}`, change as unknown as Record<string, unknown>);

        if (!student.lastAttendanceDate || ctx.dateKey > student.lastAttendanceDate) {
          tx.update(`students/${student.id}`, {
            lastAttendanceDate: ctx.dateKey,
            updatedAt: ctx.clock.nowIso,
          });
        }

        return {
          kind: "recorded",
          httpStatus: 201,
          payload: {
            entry,
            change,
          },
        };
      });
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_ABSENCE_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  throw new FirestoreConflictError(
    "Gagal menyelesaikan transaksi pencatatan ketidakhadiran setelah beberapa percobaan.",
  );
}

export async function recordAbsenceForUnrecordedStudent(
  params: RecordAbsenceParams,
): Promise<RecordAbsenceOutcome> {
  const ctx = await prepareAbsenceWriteContext(params);
  if ("kind" in ctx) {
    return ctx;
  }
  return writeAbsenceForStudent(ctx, params.studentId);
}

export async function recordBulkAbsenceForUnrecordedStudents(
  params: RecordBulkAbsenceParams,
): Promise<RecordBulkAbsenceOutcome> {
  const ctx = await prepareAbsenceWriteContext(params);
  if ("kind" in ctx) {
    return ctx;
  }

  const uniqueStudentIds = [...new Set(params.studentIds.map((id) => id.trim()).filter(Boolean))];

  // Check every student upfront so no document is written if any target is outside scope (D-48).
  const studentSnaps = await Promise.all(
    uniqueStudentIds.map(async (studentId) => ({
      studentId,
      snap: await ctx.firestore.getDocument<Partial<StudentRecord>>(`students/${studentId}`),
    })),
  );
  for (const { studentId, snap } of studentSnaps) {
    const validation = validateStudentForAbsence(ctx, studentId, snap.data, snap.exists);
    if (!validation.ok) {
      return validation.rejection;
    }
  }

  const recorded: AttendanceCorrectionResult[] = [];
  const skippedAlreadyRecorded: string[] = [];

  for (const studentId of uniqueStudentIds) {
    const outcome = await writeAbsenceForStudent(ctx, studentId);
    if (outcome.kind === "recorded") {
      recorded.push(outcome.payload);
    } else if (outcome.error.code === "ALREADY_RECORDED") {
      skippedAlreadyRecorded.push(studentId);
    } else {
      return outcome;
    }
  }

  return {
    kind: "recorded",
    httpStatus: 200,
    payload: {
      recorded,
      skippedAlreadyRecorded,
    },
  };
}
