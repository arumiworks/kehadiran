import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import type {
  AttendanceChangeRecord,
  AttendanceChangeSnapshot,
  AttendanceClosedReasonType,
  AttendanceCorrectionResult,
  AttendanceEntryRecord,
  AttendanceErrorResponse,
  AttendanceRecordResult,
  AttendanceTodayContext,
} from "../../shared/attendance.ts";
import {
  hydrateSchoolDayEntry,
  resolveSchoolDayState,
  type SchoolDayEntry,
  type SchoolDayKind,
} from "../../shared/calendar.ts";
import {
  type AttendanceSource,
  type AttendanceStatus,
  evaluateArrivalStatus,
  normalizeClassGrade,
  type Weekday,
} from "../../shared/domain.ts";
import {
  type EffectiveArrivalSchedule,
  evaluateScanWindow,
  hydrateSpecialScheduleRecord,
  hydrateTodayScheduleOverride,
  hydrateWeeklyScheduleVersion,
  resolveEffectiveArrivalSchedule,
  type SpecialScheduleRecord,
  type TodayScheduleOverride,
  type WeeklyScheduleVersion,
} from "../../shared/schedule.ts";
import type { SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { canCorrectAttendanceClass } from "./attendance-access.ts";
import {
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
} from "./firestore.ts";
import { loadSchoolSettings, loadStaffHomeroomAssignments } from "./school-data.ts";
import { hydrateStudentRecord } from "./students.ts";

const JS_DAY_TO_WEEKDAY: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MAX_ATTENDANCE_TX_ATTEMPTS = 4;
const RECENT_ENTRIES_LIMIT = 20;

export interface SchoolClockSnapshot {
  dateKey: string;
  timeHHmm: string;
  weekday: Weekday;
  nowIso: string;
}

export interface SchoolDayStatus {
  isSchoolDay: boolean;
  isHoliday: boolean;
  isForcedOpen: boolean;
  holidayName: string | null;
  holidayKind: SchoolDayKind | null;
  closedReasonType: AttendanceClosedReasonType | null;
  closedReasonMessage: string | null;
}

export interface ScheduleSources {
  weeklySchedules: WeeklyScheduleVersion[];
  specialSchedules: SpecialScheduleRecord[];
  todayOverride: TodayScheduleOverride | null;
}

export async function loadScheduleSources(
  firestore: FirestoreClient,
  options?: { todayOverrideDateKey?: string },
): Promise<ScheduleSources> {
  const todayOverrideDateKey = options?.todayOverrideDateKey?.trim();
  const [weeklyRows, specialRows, overrideSnap] = await Promise.all([
    firestore.runQuery<Record<string, unknown>>({ from: [{ collectionId: "weeklySchedules" }] }),
    firestore.runQuery<Record<string, unknown>>({ from: [{ collectionId: "specialSchedules" }] }),
    todayOverrideDateKey
      ? firestore.getDocument<Record<string, unknown>>(
          `todayScheduleOverrides/${todayOverrideDateKey}`,
        )
      : Promise.resolve<FirestoreDocumentResult<Record<string, unknown>>>({
          exists: false,
          data: null,
        }),
  ]);

  const weeklySchedules: WeeklyScheduleVersion[] = [];
  for (const row of weeklyRows) {
    const hydrated = hydrateWeeklyScheduleVersion(row.id, row.data);
    if (hydrated) {
      weeklySchedules.push(hydrated);
    }
  }

  const specialSchedules: SpecialScheduleRecord[] = [];
  for (const row of specialRows) {
    const hydrated = hydrateSpecialScheduleRecord(row.id, row.data);
    if (hydrated) {
      specialSchedules.push(hydrated);
    }
  }

  const todayOverride =
    overrideSnap.exists && overrideSnap.data && todayOverrideDateKey
      ? hydrateTodayScheduleOverride(todayOverrideDateKey, overrideSnap.data)
      : null;

  return {
    weeklySchedules,
    specialSchedules,
    todayOverride,
  };
}

export function resolveScheduleForDateFromSources(options: {
  dateKey: string;
  todayDateKey?: string;
  weekday?: Weekday;
  settings: { effectiveDays: readonly Weekday[]; lateThresholdTime: string };
  schoolDay?: SchoolDayEntry | null;
  schoolDaySnap?: FirestoreDocumentResult<Record<string, unknown>>;
  sources: ScheduleSources;
}): EffectiveArrivalSchedule {
  const hydratedSchoolDay =
    options.schoolDay !== undefined
      ? options.schoolDay
      : options.schoolDaySnap?.exists && options.schoolDaySnap.data
        ? hydrateSchoolDayEntry(options.dateKey, options.schoolDaySnap.data)
        : null;

  return resolveEffectiveArrivalSchedule({
    dateKey: options.dateKey,
    todayDateKey: options.todayDateKey,
    weekday: options.weekday,
    effectiveDays: options.settings.effectiveDays,
    legacyLateThresholdTime: options.settings.lateThresholdTime,
    schoolDay: hydratedSchoolDay,
    weeklySchedules: options.sources.weeklySchedules,
    specialSchedules: options.sources.specialSchedules,
    todayOverride: options.sources.todayOverride,
  });
}

export function resolveSchoolClock(now: Date, timeZone: string): SchoolClockSnapshot {
  const tzNow = new TZDate(now, timeZone);
  const weekday = JS_DAY_TO_WEEKDAY[tzNow.getDay()] ?? "mon";

  return {
    dateKey: format(tzNow, "yyyy-MM-dd"),
    timeHHmm: format(tzNow, "HH:mm"),
    weekday,
    nowIso: now.toISOString(),
  };
}

export function resolveSchoolDayStatusFromSnap(
  settings: SchoolSettings,
  clock: SchoolClockSnapshot,
  schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>,
): SchoolDayStatus {
  const hydrated =
    schoolDaySnap.exists && schoolDaySnap.data
      ? hydrateSchoolDayEntry(clock.dateKey, schoolDaySnap.data)
      : null;

  return resolveSchoolDayState({
    dateKey: clock.dateKey,
    weekday: clock.weekday,
    effectiveDays: settings.effectiveDays,
    schoolDay: hydrated,
  });
}

export async function resolveSchoolDayStatus(
  firestore: FirestoreClient,
  settings: SchoolSettings,
  clock: SchoolClockSnapshot,
): Promise<SchoolDayStatus> {
  const holidaySnap = await firestore.getDocument<Record<string, unknown>>(
    `schoolDays/${clock.dateKey}`,
  );
  return resolveSchoolDayStatusFromSnap(settings, clock, holidaySnap);
}

function normalizeAttendanceStatus(raw: unknown): AttendanceStatus {
  if (
    raw === "present" ||
    raw === "late" ||
    raw === "excused" ||
    raw === "sick" ||
    raw === "dispensasi" ||
    raw === "absent"
  ) {
    return raw;
  }
  return "present";
}

function normalizeAttendanceSource(raw: unknown): AttendanceSource {
  if (raw === "qr_scan" || raw === "manual" || raw === "correction" || raw === "leave") {
    return raw;
  }
  return "qr_scan";
}

export function hydrateAttendanceEntry(
  docId: string,
  raw: Partial<AttendanceEntryRecord>,
): AttendanceEntryRecord {
  return {
    id: raw.id ?? docId,
    dateKey: String(raw.dateKey ?? ""),
    studentId: String(raw.studentId ?? docId),
    nisn: String(raw.nisn ?? ""),
    studentName: String(raw.studentName ?? ""),
    classId: String(raw.classId ?? ""),
    className: String(raw.className ?? ""),
    academicYear: String(raw.academicYear ?? ""),
    status: normalizeAttendanceStatus(raw.status),
    arrivalTime:
      raw.arrivalTime && String(raw.arrivalTime).trim().length > 0
        ? String(raw.arrivalTime).trim()
        : null,
    lateThresholdTime: String(raw.lateThresholdTime ?? "07:00"),
    source: normalizeAttendanceSource(raw.source),
    reason: raw.reason && String(raw.reason).trim().length > 0 ? String(raw.reason).trim() : null,
    recordedAt: String(raw.recordedAt ?? ""),
    recordedBy: String(raw.recordedBy ?? ""),
    recordedByName: String(raw.recordedByName ?? ""),
    updatedAt: String(raw.updatedAt ?? raw.recordedAt ?? ""),
    updatedBy: String(raw.updatedBy ?? raw.recordedBy ?? ""),
    ...(raw.serverReceivedAt !== undefined ? { serverReceivedAt: raw.serverReceivedAt } : {}),
    ...(raw.timeSource === "server" || raw.timeSource === "device"
      ? { timeSource: raw.timeSource }
      : {}),
  };
}

export async function getTodayAttendanceContext(
  firestore: FirestoreClient,
  now: Date = new Date(),
  prefetched?: {
    settings: SchoolSettings;
    clock: SchoolClockSnapshot;
    schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
    scheduleSources?: ScheduleSources;
  },
): Promise<AttendanceTodayContext> {
  let settings: SchoolSettings;
  let clock: SchoolClockSnapshot;
  let schoolDaySnapPromise: Promise<FirestoreDocumentResult<Record<string, unknown>>>;
  let scheduleSourcesPromise: Promise<ScheduleSources>;

  if (prefetched) {
    settings = prefetched.settings;
    clock = prefetched.clock;
    schoolDaySnapPromise = Promise.resolve(prefetched.schoolDaySnap);
    scheduleSourcesPromise = prefetched.scheduleSources
      ? Promise.resolve(prefetched.scheduleSources)
      : loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey });
  } else {
    settings = await loadSchoolSettings(firestore);
    clock = resolveSchoolClock(now, settings.timezone);
    schoolDaySnapPromise = firestore.getDocument<Record<string, unknown>>(
      `schoolDays/${clock.dateKey}`,
    );
    scheduleSourcesPromise = loadScheduleSources(firestore, {
      todayOverrideDateKey: clock.dateKey,
    });
  }

  const parentPath = `attendanceDays/${clock.dateKey}`;
  const [schoolDaySnap, scheduleSources, present, late, entryRows] = await Promise.all([
    schoolDaySnapPromise,
    scheduleSourcesPromise,
    firestore.countQuery(
      {
        from: [{ collectionId: "entries" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "present" },
          },
        },
      },
      parentPath,
    ),
    firestore.countQuery(
      {
        from: [{ collectionId: "entries" }],
        where: {
          fieldFilter: {
            field: { fieldPath: "status" },
            op: "EQUAL",
            value: { stringValue: "late" },
          },
        },
      },
      parentPath,
    ),
    firestore.runQuery<Partial<AttendanceEntryRecord>>(
      {
        from: [{ collectionId: "entries" }],
        orderBy: [{ field: { fieldPath: "recordedAt" }, direction: "DESCENDING" }],
        limit: RECENT_ENTRIES_LIMIT,
      },
      parentPath,
    ),
  ]);

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    weekday: clock.weekday,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const entries = entryRows
    .map((row) => hydrateAttendanceEntry(row.id, row.data))
    .sort((a, b) => {
      const byRecordedAt = b.recordedAt.localeCompare(a.recordedAt);
      if (byRecordedAt !== 0) {
        return byRecordedAt;
      }
      return a.studentName.localeCompare(b.studentName, "id");
    });

  return {
    dateKey: clock.dateKey,
    weekday: clock.weekday,
    serverTimeHHmm: clock.timeHHmm,
    timezone: settings.timezone,
    academicYear: settings.academicYear,
    schoolName: settings.schoolName,
    lateThresholdTime: effectiveSchedule.lateCutoff,
    openScanTime: effectiveSchedule.openScanTime,
    arrivalStartTime: effectiveSchedule.arrivalStartTime,
    lateToleranceMinutes: effectiveSchedule.lateToleranceMinutes,
    lateCutoff: effectiveSchedule.lateCutoff,
    closeScanTime: effectiveSchedule.closeScanTime,
    scheduleSource: effectiveSchedule.scheduleSource,
    scheduleName: effectiveSchedule.scheduleName,
    hasTodayOverride: effectiveSchedule.hasTodayOverride,
    scopedHolidays: effectiveSchedule.scopedHolidays,
    isSchoolDay: effectiveSchedule.isSchoolDay,
    closedReasonType: effectiveSchedule.closedReasonType,
    closedReasonMessage: effectiveSchedule.closedReasonMessage,
    holidayName: effectiveSchedule.holidayName,
    counts: {
      present,
      late,
      totalArrivals: present + late,
    },
    recentEntries: entries.slice(0, RECENT_ENTRIES_LIMIT),
  };
}

export interface RecordDailyArrivalParams {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  nisn: string;
  source: "qr_scan" | "manual";
  reason: string | null;
  now?: Date;
  prefetched?: {
    settings: SchoolSettings;
    clock: SchoolClockSnapshot;
    schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
    scheduleSources?: ScheduleSources;
  };
}

export type RecordDailyArrivalOutcome =
  | {
      kind: "recorded";
      httpStatus: 201;
      payload: AttendanceRecordResult;
    }
  | {
      kind: "already_recorded";
      httpStatus: 200;
      payload: AttendanceRecordResult;
    }
  | {
      kind: "rejected";
      httpStatus: 404 | 422;
      error: AttendanceErrorResponse;
    };

export async function recordDailyArrival(
  params: RecordDailyArrivalParams,
): Promise<RecordDailyArrivalOutcome> {
  const { firestore, actor, nisn, source } = params;
  const trimmedReason = source === "manual" && params.reason !== null ? params.reason.trim() : null;

  let settings: SchoolSettings;
  let clock: SchoolClockSnapshot;
  let schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
  let scheduleSources: ScheduleSources;

  if (params.prefetched) {
    settings = params.prefetched.settings;
    clock = params.prefetched.clock;
    schoolDaySnap = params.prefetched.schoolDaySnap;
    scheduleSources = params.prefetched.scheduleSources
      ? params.prefetched.scheduleSources
      : await loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey });
  } else {
    settings = await loadSchoolSettings(firestore);
    clock = resolveSchoolClock(params.now ?? new Date(), settings.timezone);
    [schoolDaySnap, scheduleSources] = await Promise.all([
      firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
      loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
    ]);
  }

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    weekday: clock.weekday,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const windowCheck = evaluateScanWindow({
    timeHHmm: clock.timeHHmm,
    source,
    schedule: effectiveSchedule,
  });
  if (!windowCheck.ok) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: windowCheck.code,
        message: windowCheck.message,
      },
    };
  }

  const hasGradeScopedHoliday = effectiveSchedule.scopedHolidays.some(
    (item) => item.scope === "grade",
  );

  for (let attempt = 1; attempt <= MAX_ATTENDANCE_TX_ATTEMPTS; attempt += 1) {
    try {
      return await firestore.runTransaction<RecordDailyArrivalOutcome>(async (tx) => {
        // Wave 3: read NISN index first to discover studentId.
        const indexSnap = await tx.get<Partial<StudentNisnIndexDoc>>(`studentNisns/${nisn}`);
        if (!indexSnap.exists || !indexSnap.data?.studentId) {
          return {
            kind: "rejected",
            httpStatus: 404,
            error: {
              code: "STUDENT_NOT_FOUND",
              message: "NISN siswa tidak terdaftar.",
            },
          };
        }

        const studentId = indexSnap.data.studentId;
        const entryPath = `attendanceDays/${clock.dateKey}/entries/${studentId}`;

        // Wave 4: read student profile and existing attendance entry in parallel.
        const [studentSnap, existingSnap] = await Promise.all([
          tx.get<Partial<StudentRecord>>(`students/${studentId}`),
          tx.get<Partial<AttendanceEntryRecord>>(entryPath),
        ]);

        if (!studentSnap.exists || !studentSnap.data) {
          return {
            kind: "rejected",
            httpStatus: 404,
            error: {
              code: "STUDENT_NOT_FOUND",
              message: "NISN siswa tidak terdaftar.",
            },
          };
        }

        const student = hydrateStudentRecord(studentId, studentSnap.data);
        if (!student.active) {
          return {
            kind: "rejected",
            httpStatus: 422,
            error: {
              code: "STUDENT_INACTIVE",
              message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
            },
          };
        }

        if (effectiveSchedule.scopedHolidays.length > 0) {
          const classSnap = hasGradeScopedHoliday
            ? await tx.get<Record<string, unknown>>(`classes/${student.classId}`)
            : null;
          const grade = normalizeClassGrade(classSnap?.data?.grade, student.className);
          const studentWindowCheck = evaluateScanWindow({
            timeHHmm: clock.timeHHmm,
            source,
            schedule: effectiveSchedule,
            student: {
              classId: student.classId,
              className: student.className,
              grade,
            },
          });
          if (!studentWindowCheck.ok) {
            return {
              kind: "rejected",
              httpStatus: 422,
              error: {
                code: studentWindowCheck.code,
                message: studentWindowCheck.message,
              },
            };
          }
        }

        if (existingSnap.exists && existingSnap.data) {
          const existing = hydrateAttendanceEntry(student.id, existingSnap.data);
          const isAbsenceRecord = existing.source === "correction" && existing.arrivalTime === null;
          if (!isAbsenceRecord) {
            return {
              kind: "already_recorded",
              httpStatus: 200,
              payload: {
                outcome: "already_recorded",
                entry: existing,
              },
            };
          }

          const status = evaluateArrivalStatus(clock.timeHHmm, effectiveSchedule.lateCutoff);
          const updated: AttendanceEntryRecord = {
            ...existing,
            status,
            arrivalTime: clock.timeHHmm,
            lateThresholdTime: effectiveSchedule.lateCutoff,
            source,
            reason: trimmedReason,
            recordedAt: clock.nowIso,
            recordedBy: actor.uid,
            recordedByName: actor.name,
            updatedAt: clock.nowIso,
            updatedBy: actor.uid,
            serverReceivedAt: clock.nowIso,
            timeSource: "server",
          };
          const changeId = crypto.randomUUID();
          const change: AttendanceChangeRecord = {
            id: changeId,
            dateKey: clock.dateKey,
            studentId: student.id,
            actorUid: actor.uid,
            actorName: actor.name,
            changedAt: clock.nowIso,
            reason: trimmedReason ?? "Siswa datang dan tercatat oleh guru piket.",
            before: snapshotFromEntry(existing),
            after: snapshotFromEntry(updated),
          };
          tx.update(entryPath, {
            status: updated.status,
            arrivalTime: updated.arrivalTime,
            lateThresholdTime: updated.lateThresholdTime,
            source: updated.source,
            reason: updated.reason,
            recordedAt: updated.recordedAt,
            recordedBy: updated.recordedBy,
            recordedByName: updated.recordedByName,
            updatedAt: updated.updatedAt,
            updatedBy: updated.updatedBy,
            serverReceivedAt: updated.serverReceivedAt,
            timeSource: updated.timeSource,
          });
          tx.create(
            `${entryPath}/changes/${changeId}`,
            change as unknown as Record<string, unknown>,
          );
          if (!student.lastAttendanceDate || clock.dateKey > student.lastAttendanceDate) {
            tx.update(`students/${student.id}`, {
              lastAttendanceDate: clock.dateKey,
              updatedAt: clock.nowIso,
            });
          }

          return {
            kind: "recorded",
            httpStatus: 201,
            payload: {
              outcome: "recorded",
              entry: updated,
            },
          };
        }

        const status = evaluateArrivalStatus(clock.timeHHmm, effectiveSchedule.lateCutoff);
        const entry: AttendanceEntryRecord = {
          id: student.id,
          dateKey: clock.dateKey,
          studentId: student.id,
          nisn: student.nisn,
          studentName: student.name,
          classId: student.classId,
          className: student.className,
          academicYear: student.academicYear || settings.academicYear,
          status,
          arrivalTime: clock.timeHHmm,
          lateThresholdTime: effectiveSchedule.lateCutoff,
          source,
          reason: trimmedReason,
          recordedAt: clock.nowIso,
          recordedBy: actor.uid,
          recordedByName: actor.name,
          updatedAt: clock.nowIso,
          updatedBy: actor.uid,
        };

        tx.create(entryPath, entry);
        tx.update(`students/${student.id}`, {
          lastAttendanceDate: clock.dateKey,
          updatedAt: clock.nowIso,
        });

        return {
          kind: "recorded",
          httpStatus: 201,
          payload: {
            outcome: "recorded",
            entry,
          },
        };
      });
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_ATTENDANCE_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  throw new FirestoreConflictError(
    "Gagal menyelesaikan transaksi pencatatan kehadiran setelah beberapa percobaan.",
  );
}

function snapshotFromEntry(entry: AttendanceEntryRecord): AttendanceChangeSnapshot {
  return {
    status: entry.status,
    arrivalTime: entry.arrivalTime,
    source: entry.source,
    reason: entry.reason,
  };
}

export interface CorrectAttendanceEntryParams {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  studentId: string;
  status: AttendanceStatus;
  reason: string;
  now?: Date;
}

export type CorrectAttendanceEntryOutcome =
  | {
      kind: "corrected";
      httpStatus: 200;
      payload: AttendanceCorrectionResult;
    }
  | {
      kind: "rejected";
      httpStatus: 403 | 404 | 409;
      error: {
        code: "FORBIDDEN" | "NOT_FOUND" | "UNCHANGED";
        message: string;
      };
    };

export async function correctAttendanceEntry(
  params: CorrectAttendanceEntryParams,
): Promise<CorrectAttendanceEntryOutcome> {
  const { firestore, actor, dateKey, studentId, status } = params;
  const trimmedReason = params.reason.trim();
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(params.now ?? new Date(), settings.timezone);
  const assignments = actor.roles.includes("admin")
    ? []
    : await loadStaffHomeroomAssignments(firestore, settings.academicYear, actor.uid);

  for (let attempt = 1; attempt <= MAX_ATTENDANCE_TX_ATTEMPTS; attempt += 1) {
    try {
      return await firestore.runTransaction<CorrectAttendanceEntryOutcome>(async (tx) => {
        const entryPath = `attendanceDays/${dateKey}/entries/${studentId}`;
        const existingSnap = await tx.get<Partial<AttendanceEntryRecord>>(entryPath);
        if (!existingSnap.exists || !existingSnap.data) {
          return {
            kind: "rejected",
            httpStatus: 404,
            error: {
              code: "NOT_FOUND",
              message: "Catatan absensi siswa pada tanggal ini tidak ditemukan.",
            },
          };
        }

        const existing = hydrateAttendanceEntry(studentId, existingSnap.data);
        const academicYear = existing.academicYear || settings.academicYear;
        if (
          !canCorrectAttendanceClass({
            staff: actor,
            assignments,
            classId: existing.classId,
            className: existing.className,
            academicYear,
          })
        ) {
          return {
            kind: "rejected",
            httpStatus: 403,
            error: {
              code: "FORBIDDEN",
              message: "Anda tidak memiliki izin untuk mengoreksi catatan absensi ini.",
            },
          };
        }

        if (existing.status === status) {
          return {
            kind: "rejected",
            httpStatus: 409,
            error: {
              code: "UNCHANGED",
              message: "Status absensi yang Anda pilih sama dengan catatan saat ini.",
            },
          };
        }

        const changeId = crypto.randomUUID();
        const before = snapshotFromEntry(existing);
        const updated: AttendanceEntryRecord = {
          ...existing,
          status,
          source: "correction",
          reason: trimmedReason,
          updatedAt: clock.nowIso,
          updatedBy: actor.uid,
        };
        const after = snapshotFromEntry(updated);
        const change: AttendanceChangeRecord = {
          id: changeId,
          dateKey,
          studentId,
          actorUid: actor.uid,
          actorName: actor.name,
          changedAt: clock.nowIso,
          reason: trimmedReason,
          before,
          after,
        };

        tx.update(entryPath, {
          status: updated.status,
          source: updated.source,
          reason: updated.reason,
          updatedAt: updated.updatedAt,
          updatedBy: updated.updatedBy,
        });
        tx.create(`${entryPath}/changes/${changeId}`, change as unknown as Record<string, unknown>);

        return {
          kind: "corrected",
          httpStatus: 200,
          payload: {
            entry: updated,
            change,
          },
        };
      });
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_ATTENDANCE_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  throw new FirestoreConflictError(
    "Gagal menyelesaikan transaksi koreksi absensi setelah beberapa percobaan.",
  );
}
