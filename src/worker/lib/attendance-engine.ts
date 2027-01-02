import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  type ApprovedLeaveFact,
  type AttendanceCorrectionFact,
  type AttendanceManualEvent,
  type AttendanceScanEvent,
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  isStudentActiveOnDate,
} from "../../shared/attendance-status.ts";
import { addUtcDays, resolveStudentHolidayForDate } from "../../shared/calendar.ts";
import { normalizeClassGrade, type SchoolGrade } from "../../shared/domain.ts";
import type { LeaveRequestRecord } from "../../shared/leaves.ts";
import type { SyncHeartbeatInput } from "../../shared/scan-offline.ts";
import type { EffectiveArrivalSchedule } from "../../shared/schedule.ts";
import type { SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
  type ScheduleSources,
} from "./attendance-store.ts";
import { getOrCreateDailySummary, invalidateAttendanceSummary } from "./attendance-summary.ts";
import {
  type FirestoreBatchOperation,
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
  MAX_COMMIT_WRITES,
} from "./firestore.ts";
import { hydrateLeaveRecord } from "./leave-store.ts";
import { loadSchoolSettings, loadSchoolYears } from "./school-data.ts";
import { loadClassesForAcademicYear, loadStudentsForAcademicYear } from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";

const MAX_SYNC_DATES = 370;
export const FINALIZER_COMMIT_BATCH_SIZE = MAX_COMMIT_WRITES;
const MAX_FINALIZER_CONFLICT_RETRIES = 3;

function sanitizeDocIdPart(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 80) || "device"
  );
}

/** Reads every approved leave once. Callers that need many dates filter this list in memory. */
export async function loadApprovedLeaves(
  firestore: FirestoreClient,
): Promise<LeaveRequestRecord[]> {
  // Single-field EQUAL query avoids composite index requirements.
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

export function selectLeavesCoveringDate(
  leaves: readonly LeaveRequestRecord[],
  dateKey: string,
): Map<string, LeaveRequestRecord> {
  const byStudent = new Map<string, LeaveRequestRecord>();
  for (const leave of leaves) {
    if (leave.startDate <= dateKey && dateKey <= leave.endDate) {
      byStudent.set(leave.studentId, leave);
    }
  }
  return byStudent;
}

export async function loadApprovedLeavesCoveringDate(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<Map<string, LeaveRequestRecord>> {
  return selectLeavesCoveringDate(await loadApprovedLeaves(firestore), dateKey);
}

export async function loadApprovedLeaveForStudentOnDate(
  firestore: FirestoreClient,
  studentId: string,
  dateKey: string,
): Promise<LeaveRequestRecord | null> {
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

  for (const row of rows) {
    const leave = hydrateLeaveRecord(row.id, row.data);
    if (leave.status === "approved" && leave.startDate <= dateKey && dateKey <= leave.endDate) {
      return leave;
    }
  }
  return null;
}

export type MaterializeEntryOutcome =
  { kind: "write"; entry: AttendanceEntryRecord } | { kind: "delete_entry" } | { kind: "noop" };

export function materializeEntryFromFacts(options: {
  dateKey: string;
  todayDateKey: string;
  nowTimeHHmm: string;
  nowIso: string;
  closeScanTime: string;
  lateCutoff: string;
  isEffectiveSchoolDay: boolean;
  isStudentActive: boolean;
  student: Pick<StudentRecord, "id" | "nisn" | "name" | "classId" | "className" | "academicYear">;
  defaultAcademicYear: string;
  actor: Pick<StaffProfile, "uid" | "name">;
  existing: AttendanceEntryRecord | null;
  approvedLeave: ApprovedLeaveFact | null;
  scanEvent: AttendanceScanEvent | null;
  manualEvent: AttendanceManualEvent | null;
  correction: AttendanceCorrectionFact | null;
  legacyAbsenceStatus?: "excused" | "sick" | null;
  serverReceivedAt?: string | null;
  timeSource?: "server" | "device";
  recordedAtOverride?: string;
}): MaterializeEntryOutcome {
  const evaluated = evaluateDailyAttendanceStatus({
    dateKey: options.dateKey,
    todayDateKey: options.todayDateKey,
    nowTimeHHmm: options.nowTimeHHmm,
    closeScanTime: options.closeScanTime,
    lateCutoff: options.lateCutoff,
    isEffectiveSchoolDay: options.isEffectiveSchoolDay,
    isStudentActive: options.isStudentActive,
    approvedLeave: options.approvedLeave,
    scanEvent: options.scanEvent,
    manualEvent: options.manualEvent,
    correction: options.correction,
    legacyAbsenceStatus: options.legacyAbsenceStatus ?? null,
  });

  if (evaluated.kind === "not_applicable") {
    return options.existing ? { kind: "delete_entry" } : { kind: "noop" };
  }

  if (evaluated.kind === "belum_hadir") {
    // Keep entry deleted if no facts remain; if a cancelled manual event exists, still drop active doc
    // because cancellation is persisted in activityLogs/changes.
    return options.existing ? { kind: "delete_entry" } : { kind: "noop" };
  }

  const base = options.existing;
  const recordedBy =
    evaluated.source === "qr_scan" && options.scanEvent
      ? options.scanEvent.actorUid
      : evaluated.source === "manual" && options.manualEvent
        ? options.manualEvent.actorUid
        : evaluated.source === "correction" && options.correction
          ? options.correction.actorUid
          : evaluated.source === "auto_alfa"
            ? "system"
            : (base?.recordedBy ?? options.actor.uid);
  const recordedByName =
    evaluated.source === "qr_scan" && options.scanEvent
      ? options.scanEvent.actorName
      : evaluated.source === "manual" && options.manualEvent
        ? options.manualEvent.actorName
        : evaluated.source === "correction" && options.correction
          ? options.correction.actorName
          : evaluated.source === "auto_alfa"
            ? "Sistem otomatis"
            : (base?.recordedByName ?? options.actor.name);
  const recordedAt =
    evaluated.source === "qr_scan" && options.scanEvent
      ? (options.recordedAtOverride ?? options.scanEvent.serverReceivedAt)
      : evaluated.source === "manual" && options.manualEvent
        ? options.manualEvent.recordedAt
        : evaluated.source === "correction" && options.correction
          ? options.correction.updatedAt
          : (base?.recordedAt ?? options.nowIso);

  const entry: AttendanceEntryRecord = {
    id: options.student.id,
    dateKey: options.dateKey,
    studentId: options.student.id,
    nisn: base?.nisn || options.student.nisn,
    studentName: base?.studentName || options.student.name,
    classId: base?.classId || options.student.classId,
    className: base?.className || options.student.className,
    academicYear: base?.academicYear || options.student.academicYear || options.defaultAcademicYear,
    status: evaluated.status,
    arrivalTime: evaluated.arrivalTime,
    lateThresholdTime: options.lateCutoff,
    source: evaluated.source,
    reason: evaluated.reason,
    recordedAt,
    recordedBy,
    recordedByName,
    updatedAt: options.nowIso,
    updatedBy: evaluated.source === "auto_alfa" ? "system" : options.actor.uid,
    serverReceivedAt: options.serverReceivedAt ?? base?.serverReceivedAt ?? null,
    timeSource: options.timeSource ?? base?.timeSource,
    reasonCode: evaluated.reasonCode,
    reasonNote: evaluated.reasonNote,
    scanEvent: options.scanEvent,
    manualEvent: options.manualEvent,
    correction: options.correction,
    approvedLeaveId: evaluated.approvedLeaveId,
    approvedLeaveType: evaluated.approvedLeaveType,
    hasLeaveScanConflict: evaluated.hasLeaveScanConflict,
    autoAlfaAt: evaluated.isAutoAlfa ? (base?.autoAlfaAt ?? options.nowIso) : null,
  };

  return { kind: "write", entry };
}

function toApprovedLeaveFact(leave: LeaveRequestRecord | null): ApprovedLeaveFact | null {
  if (leave?.status !== "approved") {
    return null;
  }
  return {
    id: leave.id,
    type: leave.type,
    description: leave.description,
  };
}

export async function syncApprovedLeaveToAttendanceEntries(options: {
  firestore: FirestoreClient;
  studentId: string;
  startDate: string;
  endDate: string;
  actor: Pick<StaffProfile, "uid" | "name">;
  now?: Date;
}): Promise<void> {
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  // biome-ignore lint/complexity/useMathMinMax: date strings, Math.min would return NaN
  const effectiveEnd = options.endDate <= clock.dateKey ? options.endDate : clock.dateKey;
  if (options.startDate > effectiveEnd) {
    return;
  }

  const [studentSnap, scheduleSources, classes] = await Promise.all([
    options.firestore.getDocument<Partial<StudentRecord>>(`students/${options.studentId}`),
    loadScheduleSources(options.firestore, { todayOverrideDateKey: clock.dateKey }),
    loadClassesForAcademicYear(options.firestore, settings.academicYear),
  ]);
  if (!studentSnap.exists || !studentSnap.data) {
    return;
  }
  const student = hydrateStudentRecord(options.studentId, studentSnap.data);
  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );
  const grade = normalizeClassGrade(classGradeById.get(student.classId), student.className);

  let cursor = options.startDate;
  let processed = 0;
  while (cursor <= effectiveEnd && processed < MAX_SYNC_DATES) {
    const dateKey = cursor;
    cursor = addUtcDays(cursor, 1);
    processed += 1;

    const entryPath = `attendanceDays/${dateKey}/entries/${student.id}`;
    const [schoolDaySnap, entrySnap, approvedLeave] = await Promise.all([
      options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${dateKey}`),
      options.firestore.getDocument<Partial<AttendanceEntryRecord>>(entryPath),
      loadApprovedLeaveForStudentOnDate(options.firestore, student.id, dateKey),
    ]);

    const effectiveSchedule = resolveScheduleForDateFromSources({
      dateKey,
      todayDateKey: clock.dateKey,
      settings,
      schoolDaySnap,
      sources: scheduleSources,
    });
    const matchedHoliday = resolveStudentHolidayForDate(effectiveSchedule.scopedHolidays, {
      classId: student.classId,
      className: student.className,
      grade,
    });
    const isEffectiveSchoolDay = effectiveSchedule.isSchoolDay && matchedHoliday === null;
    const isStudentActive = isStudentActiveOnDate(student, dateKey, settings.timezone);
    const existing =
      entrySnap.exists && entrySnap.data
        ? hydrateAttendanceEntry(student.id, entrySnap.data)
        : null;
    const facts = extractEntryFacts(existing);

    const outcome = materializeEntryFromFacts({
      dateKey,
      todayDateKey: clock.dateKey,
      nowTimeHHmm: clock.timeHHmm,
      nowIso: clock.nowIso,
      closeScanTime: effectiveSchedule.closeScanTime,
      lateCutoff: effectiveSchedule.lateCutoff,
      isEffectiveSchoolDay,
      isStudentActive,
      student,
      defaultAcademicYear: settings.academicYear,
      actor: options.actor,
      existing,
      approvedLeave: toApprovedLeaveFact(approvedLeave),
      scanEvent: facts.scanEvent,
      manualEvent: facts.manualEvent,
      correction: facts.correction,
      legacyAbsenceStatus: facts.legacyAbsenceStatus,
    });

    if (outcome.kind === "write") {
      await options.firestore.setDocument(
        entryPath,
        outcome.entry as unknown as Record<string, unknown>,
      );
      await invalidateAttendanceSummary(options.firestore, dateKey);
    } else if (outcome.kind === "delete_entry") {
      await options.firestore.deleteDocument(entryPath);
      await invalidateAttendanceSummary(options.firestore, dateKey);
    }
  }
}

async function isDateInsideActiveSchoolYear(
  firestore: FirestoreClient,
  settings: SchoolSettings,
  dateKey: string,
): Promise<boolean> {
  const schoolYears = await loadSchoolYears(firestore);
  const matched =
    (settings.activeSchoolYearId
      ? schoolYears.find((year) => year.id === settings.activeSchoolYearId)
      : undefined) ??
    schoolYears.find((year) => year.isActive) ??
    schoolYears.find((year) => year.name === settings.academicYear);
  if (!matched) {
    return true;
  }
  return matched.startDate <= dateKey && dateKey <= matched.endDate;
}

export interface ArrivalCloseTickContext {
  settings: SchoolSettings;
  insideYear: boolean;
  schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
  scheduleSources: ScheduleSources;
  effectiveSchedule: EffectiveArrivalSchedule;
  classes?: ClassRecord[];
  students?: StudentRecord[];
  entriesByStudent?: Map<string, AttendanceEntryRecord>;
  approvedLeaves?: Map<string, LeaveRequestRecord>;
}

/**
 * BR-JAM-05 / D-107: Runs after today's `closeScanTime` via cron (`* /5 0-10 * * *` UTC).
 * Materializes approved leave entries and idempotent `auto_alfa` entries without ever
 * deleting live school records (D-118).
 */
export async function runArrivalCloseFinalizer(options: {
  firestore: FirestoreClient;
  now?: Date;
  onTickContext?: (ctx: ArrivalCloseTickContext) => void;
}): Promise<{ finalized: boolean; autoAlfaWritten: number; leaveWritten: number }> {
  const { firestore } = options;
  const now = options.now ?? new Date();
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(now, settings.timezone);

  const [schoolDaySnap, scheduleSources, insideYear] = await Promise.all([
    firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
    loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
    isDateInsideActiveSchoolYear(firestore, settings, clock.dateKey),
  ]);

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    weekday: clock.weekday,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  options.onTickContext?.({
    settings,
    insideYear,
    schoolDaySnap,
    scheduleSources,
    effectiveSchedule,
  });

  if (!insideYear) {
    return { finalized: false, autoAlfaWritten: 0, leaveWritten: 0 };
  }

  if (!effectiveSchedule.isSchoolDay || clock.timeHHmm < effectiveSchedule.closeScanTime) {
    return { finalized: false, autoAlfaWritten: 0, leaveWritten: 0 };
  }

  const [classes, students, entryRows, approvedLeaves] = await Promise.all([
    loadClassesForAcademicYear(firestore, settings.academicYear),
    loadStudentsForAcademicYear(firestore, settings.academicYear),
    firestore.runQuery<Partial<AttendanceEntryRecord>>(
      { from: [{ collectionId: "entries" }] },
      `attendanceDays/${clock.dateKey}`,
    ),
    loadApprovedLeavesCoveringDate(firestore, clock.dateKey),
  ]);

  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );
  const entriesByStudent = new Map<string, AttendanceEntryRecord>();
  for (const row of entryRows) {
    const hydrated = hydrateAttendanceEntry(row.id, row.data);
    entriesByStudent.set(hydrated.studentId, hydrated);
  }

  options.onTickContext?.({
    settings,
    insideYear,
    schoolDaySnap,
    scheduleSources,
    effectiveSchedule,
    classes,
    students,
    entriesByStudent,
    approvedLeaves,
  });

  interface PendingFinalizerWrite {
    student: StudentRecord;
    path: string;
    entry: AttendanceEntryRecord;
    hadExisting: boolean;
    kind: "auto_alfa" | "leave";
    approvedLeave: LeaveRequestRecord | null;
  }

  const pendingWrites: PendingFinalizerWrite[] = [];

  for (const student of students) {
    if (!student.active && !student.activePeriods?.length) {
      continue;
    }
    if (!isStudentActiveOnDate(student, clock.dateKey, settings.timezone)) {
      continue;
    }
    const grade = normalizeClassGrade(classGradeById.get(student.classId), student.className);
    const holiday = resolveStudentHolidayForDate(effectiveSchedule.scopedHolidays, {
      classId: student.classId,
      className: student.className,
      grade,
    });
    if (holiday) {
      continue;
    }

    const existing = entriesByStudent.get(student.id) ?? null;
    const approvedLeave = approvedLeaves.get(student.id) ?? null;

    if (existing) {
      if (approvedLeave && existing.approvedLeaveId !== approvedLeave.id) {
        const facts = extractEntryFacts(existing);
        const outcome = materializeEntryFromFacts({
          dateKey: clock.dateKey,
          todayDateKey: clock.dateKey,
          nowTimeHHmm: clock.timeHHmm,
          nowIso: clock.nowIso,
          closeScanTime: effectiveSchedule.closeScanTime,
          lateCutoff: effectiveSchedule.lateCutoff,
          isEffectiveSchoolDay: true,
          isStudentActive: true,
          student,
          defaultAcademicYear: settings.academicYear,
          actor: { uid: "system", name: "Sistem otomatis" },
          existing,
          approvedLeave: toApprovedLeaveFact(approvedLeave),
          scanEvent: facts.scanEvent,
          manualEvent: facts.manualEvent,
          correction: facts.correction,
          legacyAbsenceStatus: facts.legacyAbsenceStatus,
        });
        if (outcome.kind === "write") {
          pendingWrites.push({
            student,
            path: `attendanceDays/${clock.dateKey}/entries/${student.id}`,
            entry: outcome.entry,
            hadExisting: true,
            kind: "leave",
            approvedLeave,
          });
        }
      }
      continue;
    }

    const outcome = materializeEntryFromFacts({
      dateKey: clock.dateKey,
      todayDateKey: clock.dateKey,
      nowTimeHHmm: clock.timeHHmm,
      nowIso: clock.nowIso,
      closeScanTime: effectiveSchedule.closeScanTime,
      lateCutoff: effectiveSchedule.lateCutoff,
      isEffectiveSchoolDay: true,
      isStudentActive: true,
      student,
      defaultAcademicYear: settings.academicYear,
      actor: { uid: "system", name: "Sistem otomatis" },
      existing: null,
      approvedLeave: toApprovedLeaveFact(approvedLeave),
      scanEvent: null,
      manualEvent: null,
      correction: null,
    });
    if (outcome.kind === "write") {
      pendingWrites.push({
        student,
        path: `attendanceDays/${clock.dateKey}/entries/${student.id}`,
        entry: outcome.entry,
        hadExisting: false,
        kind: outcome.entry.source === "leave" ? "leave" : "auto_alfa",
        approvedLeave,
      });
    }
  }

  let autoAlfaWritten = 0;
  let leaveWritten = 0;

  for (let start = 0; start < pendingWrites.length; start += FINALIZER_COMMIT_BATCH_SIZE) {
    let remaining = pendingWrites.slice(start, start + FINALIZER_COMMIT_BATCH_SIZE);
    let committed = false;

    for (let attempt = 1; attempt <= MAX_FINALIZER_CONFLICT_RETRIES; attempt += 1) {
      if (remaining.length === 0) {
        committed = true;
        break;
      }

      const operations: FirestoreBatchOperation[] = remaining.map((item) => ({
        type: "set",
        path: item.path,
        data: item.entry as unknown as Record<string, unknown>,
        currentDocumentExists: item.hadExisting,
      }));

      try {
        await firestore.commitWrites(operations);
        for (const item of remaining) {
          entriesByStudent.set(item.student.id, item.entry);
          if (item.kind === "leave") {
            leaveWritten += 1;
          } else {
            autoAlfaWritten += 1;
          }
        }
        committed = true;
        break;
      } catch (error) {
        if (
          !(error instanceof FirestoreConflictError) ||
          attempt >= MAX_FINALIZER_CONFLICT_RETRIES
        ) {
          throw error;
        }

        const latestDocs = await firestore.getDocuments<Partial<AttendanceEntryRecord>>(
          remaining.map((item) => item.path),
        );
        const nextRemaining: PendingFinalizerWrite[] = [];
        for (const item of remaining) {
          const snap = latestDocs.get(item.path);
          const latestEntry =
            snap?.exists && snap.data ? hydrateAttendanceEntry(item.student.id, snap.data) : null;

          if (!latestEntry) {
            nextRemaining.push({ ...item, hadExisting: false });
            continue;
          }

          entriesByStudent.set(item.student.id, latestEntry);

          // A scan, manual entry, leave, correction, or prior auto_alfa arrived concurrently: let it win.
          if (!item.approvedLeave || latestEntry.approvedLeaveId === item.approvedLeave.id) {
            continue;
          }

          const facts = extractEntryFacts(latestEntry);
          const reEvaluated = materializeEntryFromFacts({
            dateKey: clock.dateKey,
            todayDateKey: clock.dateKey,
            nowTimeHHmm: clock.timeHHmm,
            nowIso: clock.nowIso,
            closeScanTime: effectiveSchedule.closeScanTime,
            lateCutoff: effectiveSchedule.lateCutoff,
            isEffectiveSchoolDay: true,
            isStudentActive: true,
            student: item.student,
            defaultAcademicYear: settings.academicYear,
            actor: { uid: "system", name: "Sistem otomatis" },
            existing: latestEntry,
            approvedLeave: toApprovedLeaveFact(item.approvedLeave),
            scanEvent: facts.scanEvent,
            manualEvent: facts.manualEvent,
            correction: facts.correction,
            legacyAbsenceStatus: facts.legacyAbsenceStatus,
          });
          if (reEvaluated.kind === "write") {
            nextRemaining.push({
              ...item,
              entry: reEvaluated.entry,
              hadExisting: true,
              kind: "leave",
            });
          }
        }
        remaining = nextRemaining;
      }
    }

    if (!committed) {
      throw new FirestoreConflictError(
        "Gagal menyelesaikan batch finalisasi sesi masuk setelah beberapa percobaan.",
      );
    }
  }

  options.onTickContext?.({
    settings,
    insideYear,
    schoolDaySnap,
    scheduleSources,
    effectiveSchedule,
    classes,
    students,
    entriesByStudent,
    approvedLeaves,
  });

  const summary = await getOrCreateDailySummary({
    firestore,
    settings,
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    nowTimeHHmm: clock.timeHHmm,
    useLiveCache: false,
    preloaded: {
      classes,
      students,
      entries: [...entriesByStudent.values()],
      scheduleSources,
      approvedLeaves,
    },
  });
  await firestore.setDocument(`attendanceSummaries/${clock.dateKey}`, {
    ...summary,
    isFinal: true,
  } as unknown as Record<string, unknown>);

  return { finalized: true, autoAlfaWritten, leaveWritten };
}

export async function upsertSyncSessionHeartbeat(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid"> & { name?: string };
  input: SyncHeartbeatInput;
  now?: Date;
}): Promise<{ id: string; lastSyncAt: string }> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const id = `${sanitizeDocIdPart(options.actor.uid)}_${sanitizeDocIdPart(options.input.deviceId)}`;
  await options.firestore.setDocument(`syncSessions/${id}`, {
    uid: options.actor.uid,
    ...(options.actor.name ? { staffName: options.actor.name } : {}),
    deviceId: options.input.deviceId,
    dateKey: options.input.dateKey,
    lastSyncAt: nowIso,
    pendingCount: options.input.pendingCount,
    clockOffsetMs: Math.round(options.input.clockOffsetMs),
    ...(options.input.state ? { state: options.input.state } : {}),
  });
  return { id, lastSyncAt: nowIso };
}
