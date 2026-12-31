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
  type ApprovedLeaveFact,
  type AttendanceCorrectionFact,
  type AttendanceManualEvent,
  type AttendanceScanEvent,
  type CorrectionReasonCode,
  type CorrectionTargetStatus,
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  formatStructuredReason,
  getCorrectionReasonLabel,
  getManualReasonLabel,
  isStudentActiveOnDate,
  LEAVE_PRECEDENCE_WARNING_MESSAGE,
  type ManualReasonCode,
  USE_LEAVE_WORKFLOW_MESSAGE,
} from "../../shared/attendance-status.ts";
import {
  hydrateSchoolDayEntry,
  resolveSchoolDayState,
  type SchoolDayEntry,
  type SchoolDayKind,
} from "../../shared/calendar.ts";
import {
  type AttendanceSource,
  type AttendanceStatus,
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
import { writeActivityLog } from "./activity-log.ts";
import { canCorrectAttendanceClass } from "./attendance-access.ts";
import {
  loadApprovedLeaveForStudentOnDate,
  materializeEntryFromFacts,
} from "./attendance-engine.ts";
import {
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
} from "./firestore.ts";
import { loadSchoolSettings, loadStaffHomeroomAssignments } from "./school-data.ts";
import { hydrateStudentRecord } from "./students.ts";
import { cancelPendingAbsentWaNotice, enqueueArrivalWaNotice } from "./whatsapp-store.ts";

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
  if (
    raw === "qr_scan" ||
    raw === "manual" ||
    raw === "correction" ||
    raw === "leave" ||
    raw === "auto_alfa"
  ) {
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
    ...(raw.reasonCode !== undefined ? { reasonCode: raw.reasonCode } : {}),
    ...(raw.reasonNote !== undefined ? { reasonNote: raw.reasonNote } : {}),
    ...(raw.scanEvent !== undefined ? { scanEvent: raw.scanEvent } : {}),
    ...(raw.manualEvent !== undefined ? { manualEvent: raw.manualEvent } : {}),
    ...(raw.correction !== undefined ? { correction: raw.correction } : {}),
    ...(raw.approvedLeaveId !== undefined ? { approvedLeaveId: raw.approvedLeaveId } : {}),
    ...(raw.approvedLeaveType !== undefined ? { approvedLeaveType: raw.approvedLeaveType } : {}),
    ...(raw.hasLeaveScanConflict !== undefined
      ? { hasLeaveScanConflict: Boolean(raw.hasLeaveScanConflict) }
      : {}),
    ...(raw.autoAlfaAt !== undefined ? { autoAlfaAt: raw.autoAlfaAt } : {}),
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
  reasonCode?: ManualReasonCode;
  reasonNote?: string | null;
  arrivalTime?: string;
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

  const effectiveArrivalTime =
    source === "manual" && params.arrivalTime ? params.arrivalTime.trim() : clock.timeHHmm;
  if (source === "manual" && params.arrivalTime && effectiveArrivalTime > clock.timeHHmm) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "INVALID_TIME",
        message: "Jam tiba tidak boleh melewati jam server saat ini.",
      },
    };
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
    timeHHmm: effectiveArrivalTime,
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

  const manualReasonCode: ManualReasonCode = params.reasonCode ?? "lainnya";
  const manualReasonNote =
    source === "manual"
      ? (params.reasonNote !== undefined ? params.reasonNote : params.reason)?.trim() || null
      : null;
  const formattedManualReason =
    source === "manual"
      ? formatStructuredReason(getManualReasonLabel(manualReasonCode), manualReasonNote)
      : null;

  const hasGradeScopedHoliday = effectiveSchedule.scopedHolidays.some(
    (item) => item.scope === "grade",
  );

  for (let attempt = 1; attempt <= MAX_ATTENDANCE_TX_ATTEMPTS; attempt += 1) {
    try {
      const txResult = await firestore.runTransaction<{
        outcome: RecordDailyArrivalOutcome;
        student: StudentRecord | null;
      }>(async (tx) => {
        const indexSnap = await tx.get<Partial<StudentNisnIndexDoc>>(`studentNisns/${nisn}`);
        if (!indexSnap.exists || !indexSnap.data?.studentId) {
          return {
            outcome: {
              kind: "rejected",
              httpStatus: 404,
              error: {
                code: "STUDENT_NOT_FOUND",
                message: "NISN siswa tidak terdaftar.",
              },
            },
            student: null,
          };
        }

        const studentId = indexSnap.data.studentId;
        const entryPath = `attendanceDays/${clock.dateKey}/entries/${studentId}`;

        const [studentSnap, existingSnap, approvedLeave] = await Promise.all([
          tx.get<Partial<StudentRecord>>(`students/${studentId}`),
          tx.get<Partial<AttendanceEntryRecord>>(entryPath),
          loadApprovedLeaveForStudentOnDate(firestore, studentId, clock.dateKey),
        ]);

        if (!studentSnap.exists || !studentSnap.data) {
          return {
            outcome: {
              kind: "rejected",
              httpStatus: 404,
              error: {
                code: "STUDENT_NOT_FOUND",
                message: "NISN siswa tidak terdaftar.",
              },
            },
            student: null,
          };
        }

        const student = hydrateStudentRecord(studentId, studentSnap.data);
        if (!student.active) {
          return {
            outcome: {
              kind: "rejected",
              httpStatus: 422,
              error: {
                code: "STUDENT_INACTIVE",
                message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
              },
            },
            student: null,
          };
        }

        if (effectiveSchedule.scopedHolidays.length > 0) {
          const classSnap = hasGradeScopedHoliday
            ? await tx.get<Record<string, unknown>>(`classes/${student.classId}`)
            : null;
          const grade = normalizeClassGrade(classSnap?.data?.grade, student.className);
          const studentWindowCheck = evaluateScanWindow({
            timeHHmm: effectiveArrivalTime,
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
              outcome: {
                kind: "rejected",
                httpStatus: 422,
                error: {
                  code: studentWindowCheck.code,
                  message: studentWindowCheck.message,
                },
              },
              student: null,
            };
          }
        }

        const approvedLeaveFact: ApprovedLeaveFact | null = approvedLeave
          ? {
              id: approvedLeave.id,
              type: approvedLeave.type,
              description: approvedLeave.description,
            }
          : null;

        const existing =
          existingSnap.exists && existingSnap.data
            ? hydrateAttendanceEntry(student.id, existingSnap.data)
            : null;
        const facts = extractEntryFacts(existing);

        // BR-STS-04: Active correction (including legacy pre-P4 excused/sick) wins over new arrivals when no approved leave dominates.
        if ((facts.correction || facts.legacyAbsenceStatus) && !approvedLeaveFact) {
          if (existing) {
            return {
              outcome: {
                kind: "already_recorded",
                httpStatus: 200,
                payload: {
                  outcome: "already_recorded",
                  entry: existing,
                },
              },
              student: null,
            };
          }
        }

        const hasActiveScan = Boolean(facts.scanEvent);
        const hasActiveManual = Boolean(facts.manualEvent && !facts.manualEvent.cancelledAt);
        const alreadyHasArrival =
          (source === "qr_scan" && hasActiveScan) ||
          (source === "manual" && hasActiveManual) ||
          (!approvedLeaveFact &&
            existing !== null &&
            existing.source !== "auto_alfa" &&
            existing.source !== "leave" &&
            (hasActiveScan || hasActiveManual));

        if (existing && alreadyHasArrival) {
          return {
            outcome: {
              kind: "already_recorded",
              httpStatus: 200,
              payload: {
                outcome: "already_recorded",
                entry: existing,
              },
            },
            student: null,
          };
        }

        const nextScanEvent: AttendanceScanEvent | null =
          source === "qr_scan"
            ? {
                arrivalTime: effectiveArrivalTime,
                serverReceivedAt: clock.nowIso,
                actorUid: actor.uid,
                actorName: actor.name,
              }
            : facts.scanEvent;

        const nextManualEvent: AttendanceManualEvent | null =
          source === "manual"
            ? {
                arrivalTime: effectiveArrivalTime,
                reasonCode: manualReasonCode,
                reasonNote: manualReasonNote,
                actorUid: actor.uid,
                actorName: actor.name,
                recordedAt: clock.nowIso,
              }
            : facts.manualEvent;

        const materialized = materializeEntryFromFacts({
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
          actor,
          existing,
          approvedLeave: approvedLeaveFact,
          scanEvent: nextScanEvent,
          manualEvent: nextManualEvent,
          correction: facts.correction,
          legacyAbsenceStatus: null,
          serverReceivedAt: clock.nowIso,
          timeSource: "server",
        });

        if (materialized.kind !== "write") {
          return {
            outcome: {
              kind: "rejected",
              httpStatus: 422,
              error: {
                code: "NOT_SCHOOL_DAY",
                message: "Hari ini bukan hari sekolah.",
              },
            },
            student: null,
          };
        }

        const nextEntry = materialized.entry;
        if (existing) {
          const changeId = crypto.randomUUID();
          const change: AttendanceChangeRecord = {
            id: changeId,
            dateKey: clock.dateKey,
            studentId: student.id,
            actorUid: actor.uid,
            actorName: actor.name,
            changedAt: clock.nowIso,
            reason:
              formattedManualReason ??
              (approvedLeaveFact
                ? "Pindai masuk tercatat saat siswa memiliki izin disetujui."
                : "Siswa datang dan tercatat oleh guru piket."),
            before: snapshotFromEntry(existing),
            after: snapshotFromEntry(nextEntry),
          };
          tx.update(entryPath, nextEntry as unknown as Record<string, unknown>);
          tx.create(
            `${entryPath}/changes/${changeId}`,
            change as unknown as Record<string, unknown>,
          );
        } else {
          tx.create(entryPath, nextEntry as unknown as Record<string, unknown>);
        }

        if (!student.lastAttendanceDate || clock.dateKey > student.lastAttendanceDate) {
          tx.update(`students/${student.id}`, {
            lastAttendanceDate: clock.dateKey,
            updatedAt: clock.nowIso,
          });
        }

        return {
          outcome: {
            kind: "recorded",
            httpStatus: 201,
            payload: {
              outcome: "recorded",
              entry: nextEntry,
            },
          },
          student,
        };
      });

      if (txResult.outcome.kind === "recorded" && settings.waEnabled && txResult.student) {
        const entry = txResult.outcome.payload.entry;
        if (entry.status === "present" || entry.status === "late") {
          try {
            await cancelPendingAbsentWaNotice({
              firestore,
              studentId: entry.studentId,
              dateKey: entry.dateKey,
              reason: "Dibatalkan otomatis karena siswa tercatat hadir.",
              now: params.now,
            });
          } catch (error) {
            console.error(
              "Gagal membatalkan notifikasi tidak hadir setelah kedatangan.",
              error instanceof Error ? error.message : "unknown",
            );
          }
        }
        try {
          await enqueueArrivalWaNotice({
            firestore,
            settings,
            student: txResult.student,
            entry,
            now: params.now,
          });
        } catch (error) {
          console.error(
            "Gagal memasukkan notifikasi kedatangan ke antrean.",
            error instanceof Error ? error.message : "unknown",
          );
        }
      }

      return txResult.outcome;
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
  status: CorrectionTargetStatus;
  reasonCode: CorrectionReasonCode;
  reasonNote?: string | null;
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
      httpStatus: 403 | 404 | 409 | 422;
      error: {
        code:
          | "FORBIDDEN"
          | "NOT_FOUND"
          | "UNCHANGED"
          | "FUTURE_DATE"
          | "NOT_SCHOOL_DAY"
          | "SCOPED_HOLIDAY"
          | "USE_LEAVE_WORKFLOW";
        message: string;
      };
    };

export async function correctAttendanceEntry(
  params: CorrectAttendanceEntryParams,
): Promise<CorrectAttendanceEntryOutcome> {
  const { firestore, actor, dateKey, studentId, status, reasonCode } = params;
  const rawStatus = status as AttendanceStatus;
  if (rawStatus === "excused" || rawStatus === "sick" || rawStatus === "dispensasi") {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "USE_LEAVE_WORKFLOW",
        message: USE_LEAVE_WORKFLOW_MESSAGE,
      },
    };
  }

  const trimmedNote = params.reasonNote?.trim() || null;
  const formattedReason = formatStructuredReason(getCorrectionReasonLabel(reasonCode), trimmedNote);
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(params.now ?? new Date(), settings.timezone);

  if (dateKey > clock.dateKey) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "FUTURE_DATE",
        message: "Koreksi hanya bisa dicatat untuk hari ini atau tanggal sebelumnya.",
      },
    };
  }

  // No 7-day backdate lock per D-114 / D-22.
  const [assignments, schoolDaySnap, scheduleSources, approvedLeave] = await Promise.all([
    actor.roles.includes("admin")
      ? Promise.resolve([])
      : loadStaffHomeroomAssignments(firestore, settings.academicYear, actor.uid),
    firestore.getDocument<Record<string, unknown>>(`schoolDays/${dateKey}`),
    loadScheduleSources(firestore, {
      todayOverrideDateKey: dateKey === clock.dateKey ? clock.dateKey : undefined,
    }),
    loadApprovedLeaveForStudentOnDate(firestore, studentId, dateKey),
  ]);

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey,
    todayDateKey: clock.dateKey,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  if (!effectiveSchedule.isSchoolDay) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "NOT_SCHOOL_DAY",
        message: "Koreksi tidak bisa dicatat pada hari libur atau di luar hari sekolah.",
      },
    };
  }

  const approvedLeaveFact: ApprovedLeaveFact | null = approvedLeave
    ? {
        id: approvedLeave.id,
        type: approvedLeave.type,
        description: approvedLeave.description,
      }
    : null;

  for (let attempt = 1; attempt <= MAX_ATTENDANCE_TX_ATTEMPTS; attempt += 1) {
    try {
      const outcome = await firestore.runTransaction<CorrectAttendanceEntryOutcome>(async (tx) => {
        const entryPath = `attendanceDays/${dateKey}/entries/${studentId}`;
        const [existingSnap, studentSnap] = await Promise.all([
          tx.get<Partial<AttendanceEntryRecord>>(entryPath),
          tx.get<Partial<StudentRecord>>(`students/${studentId}`),
        ]);

        const existing =
          existingSnap.exists && existingSnap.data
            ? hydrateAttendanceEntry(studentId, existingSnap.data)
            : null;
        const student =
          studentSnap.exists && studentSnap.data
            ? hydrateStudentRecord(studentId, studentSnap.data)
            : null;

        if (!existing && !student) {
          return {
            kind: "rejected",
            httpStatus: 404,
            error: {
              code: "NOT_FOUND",
              message: "Catatan absensi siswa pada tanggal ini tidak ditemukan.",
            },
          };
        }

        const targetClassId = existing?.classId ?? student?.classId ?? "";
        const targetClassName = existing?.className ?? student?.className ?? "";
        const academicYear =
          existing?.academicYear || student?.academicYear || settings.academicYear;

        if (
          !canCorrectAttendanceClass({
            staff: actor,
            assignments,
            classId: targetClassId,
            className: targetClassName,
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

        if (!existing && student) {
          if (!isStudentActiveOnDate(student, dateKey, settings.timezone)) {
            return {
              kind: "rejected",
              httpStatus: 404,
              error: {
                code: "NOT_FOUND",
                message: "Siswa tidak aktif pada tanggal ini.",
              },
            };
          }
          if (effectiveSchedule.scopedHolidays.length > 0) {
            const hasGradeHoliday = effectiveSchedule.scopedHolidays.some(
              (item) => item.scope === "grade",
            );
            const classSnap = hasGradeHoliday
              ? await tx.get<Record<string, unknown>>(`classes/${student.classId}`)
              : null;
            const grade = normalizeClassGrade(classSnap?.data?.grade, student.className);
            const windowCheck = evaluateScanWindow({
              timeHHmm: effectiveSchedule.openScanTime,
              source: "manual",
              schedule: effectiveSchedule,
              student: { classId: student.classId, className: student.className, grade },
            });
            if (!windowCheck.ok && windowCheck.code === "SCOPED_HOLIDAY") {
              return {
                kind: "rejected",
                httpStatus: 422,
                error: {
                  code: "SCOPED_HOLIDAY",
                  message: windowCheck.message,
                },
              };
            }
          }
        }

        if (
          !approvedLeaveFact &&
          existing &&
          existing.status === status &&
          existing.source !== "auto_alfa"
        ) {
          return {
            kind: "rejected",
            httpStatus: 409,
            error: {
              code: "UNCHANGED",
              message: "Status absensi yang Anda pilih sama dengan catatan saat ini.",
            },
          };
        }

        const facts = extractEntryFacts(existing);
        const nextCorrection: AttendanceCorrectionFact = {
          status,
          reasonCode,
          reasonNote: trimmedNote,
          actorUid: actor.uid,
          actorName: actor.name,
          updatedAt: clock.nowIso,
        };

        const fallbackStudent = student ?? {
          id: existing?.studentId ?? studentId,
          nisn: existing?.nisn ?? "",
          name: existing?.studentName ?? "",
          classId: targetClassId,
          className: targetClassName,
          academicYear,
        };

        const materialized = materializeEntryFromFacts({
          dateKey,
          todayDateKey: clock.dateKey,
          nowTimeHHmm: clock.timeHHmm,
          nowIso: clock.nowIso,
          closeScanTime: effectiveSchedule.closeScanTime,
          lateCutoff: effectiveSchedule.lateCutoff,
          isEffectiveSchoolDay: true,
          isStudentActive: true,
          student: fallbackStudent,
          defaultAcademicYear: settings.academicYear,
          actor,
          existing,
          approvedLeave: approvedLeaveFact,
          scanEvent: facts.scanEvent,
          manualEvent: facts.manualEvent,
          correction: nextCorrection,
          legacyAbsenceStatus: null,
        });

        if (materialized.kind !== "write") {
          return {
            kind: "rejected",
            httpStatus: 422,
            error: {
              code: "NOT_SCHOOL_DAY",
              message: "Koreksi tidak dapat diterapkan pada tanggal ini.",
            },
          };
        }

        const updated = materialized.entry;
        const before: AttendanceChangeSnapshot = existing
          ? snapshotFromEntry(existing)
          : {
              status: null,
              arrivalTime: null,
              source: null,
              reason: null,
            };
        const changeId = crypto.randomUUID();
        const change: AttendanceChangeRecord = {
          id: changeId,
          dateKey,
          studentId,
          actorUid: actor.uid,
          actorName: actor.name,
          changedAt: clock.nowIso,
          reason: formattedReason,
          before,
          after: snapshotFromEntry(updated),
        };

        if (existing) {
          tx.update(entryPath, updated as unknown as Record<string, unknown>);
        } else {
          tx.create(entryPath, updated as unknown as Record<string, unknown>);
        }
        tx.create(`${entryPath}/changes/${changeId}`, change as unknown as Record<string, unknown>);

        return {
          kind: "corrected",
          httpStatus: 200,
          payload: {
            entry: updated,
            change,
            ...(approvedLeaveFact
              ? { leavePrecedenceWarning: LEAVE_PRECEDENCE_WARNING_MESSAGE }
              : {}),
          },
        };
      });

      if (outcome.kind === "corrected") {
        const entry = outcome.payload.entry;
        if (
          settings.waEnabled &&
          entry.dateKey === clock.dateKey &&
          (entry.status === "present" || entry.status === "late")
        ) {
          try {
            await cancelPendingAbsentWaNotice({
              firestore,
              studentId: entry.studentId,
              dateKey: entry.dateKey,
              reason: "Dibatalkan otomatis karena koreksi mencatat siswa hadir.",
              now: params.now,
            });
          } catch (error) {
            console.error(
              "Gagal membatalkan notifikasi tidak hadir setelah koreksi.",
              error instanceof Error ? error.message : "unknown",
            );
          }
        }
        await writeActivityLog(firestore, {
          action: "attendance_corrected",
          actorUid: actor.uid,
          targetType: "attendanceEntry",
          targetId: `${dateKey}_${studentId}`,
          classId: entry.classId,
          metadata: { status, reasonCode, hasLeaveWarning: Boolean(approvedLeaveFact) },
          createdAt: clock.nowIso,
        });
      }
      return outcome;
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

export type MutateFactOutcome =
  | {
      kind: "updated";
      httpStatus: 200;
      payload: {
        entry: AttendanceEntryRecord | null;
        deleted: boolean;
      };
    }
  | {
      kind: "rejected";
      httpStatus: 403 | 404 | 422;
      error: {
        code: "FORBIDDEN" | "NOT_FOUND" | "INVALID_STATE";
        message: string;
      };
    };

/**
 * BR-KOR-06: Soft-cancels a manual arrival (never hard-deletes audit history).
 * `duty_teacher` may cancel only their own manual arrival on today; `admin` may cancel any day.
 */
export async function cancelManualArrival(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  studentId: string;
  reason: string;
  now?: Date;
}): Promise<MutateFactOutcome> {
  const isAdmin = options.actor.roles.includes("admin");
  const isDuty = options.actor.roles.includes("duty_teacher");
  if (!isAdmin && !isDuty) {
    return {
      kind: "rejected",
      httpStatus: 403,
      error: {
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk membatalkan input manual.",
      },
    };
  }

  const trimmedReason = options.reason.trim();
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const entryPath = `attendanceDays/${options.dateKey}/entries/${options.studentId}`;

  const [entrySnap, studentSnap, schoolDaySnap, scheduleSources, approvedLeave] = await Promise.all(
    [
      options.firestore.getDocument<Partial<AttendanceEntryRecord>>(entryPath),
      options.firestore.getDocument<Partial<StudentRecord>>(`students/${options.studentId}`),
      options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${options.dateKey}`),
      loadScheduleSources(options.firestore, {
        todayOverrideDateKey: options.dateKey === clock.dateKey ? clock.dateKey : undefined,
      }),
      loadApprovedLeaveForStudentOnDate(options.firestore, options.studentId, options.dateKey),
    ],
  );

  if (!entrySnap.exists || !entrySnap.data) {
    return {
      kind: "rejected",
      httpStatus: 404,
      error: {
        code: "NOT_FOUND",
        message: "Catatan kehadiran tidak ditemukan.",
      },
    };
  }

  const existing = hydrateAttendanceEntry(options.studentId, entrySnap.data);
  const facts = extractEntryFacts(existing);
  if (!facts.manualEvent || facts.manualEvent.cancelledAt) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "INVALID_STATE",
        message: "Tidak ada input manual aktif yang bisa dibatalkan pada catatan ini.",
      },
    };
  }

  if (
    !isAdmin &&
    (options.dateKey !== clock.dateKey || facts.manualEvent.actorUid !== options.actor.uid)
  ) {
    return {
      kind: "rejected",
      httpStatus: 403,
      error: {
        code: "FORBIDDEN",
        message: "Guru piket hanya dapat membatalkan input manual miliknya pada hari ini.",
      },
    };
  }

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: options.dateKey,
    todayDateKey: clock.dateKey,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const cancelledManual: AttendanceManualEvent = {
    ...facts.manualEvent,
    cancelledAt: clock.nowIso,
    cancelReason: trimmedReason,
    cancelActorUid: options.actor.uid,
    cancelActorName: options.actor.name,
  };

  const student =
    studentSnap.exists && studentSnap.data
      ? hydrateStudentRecord(options.studentId, studentSnap.data)
      : {
          id: existing.studentId,
          nisn: existing.nisn,
          name: existing.studentName,
          classId: existing.classId,
          className: existing.className,
          academicYear: existing.academicYear,
        };

  const approvedLeaveFact: ApprovedLeaveFact | null = approvedLeave
    ? { id: approvedLeave.id, type: approvedLeave.type, description: approvedLeave.description }
    : null;

  const evaluated = evaluateDailyAttendanceStatus({
    dateKey: options.dateKey,
    todayDateKey: clock.dateKey,
    nowTimeHHmm: clock.timeHHmm,
    closeScanTime: effectiveSchedule.closeScanTime,
    lateCutoff: effectiveSchedule.lateCutoff,
    isEffectiveSchoolDay: effectiveSchedule.isSchoolDay,
    isStudentActive: true,
    approvedLeave: approvedLeaveFact,
    scanEvent: facts.scanEvent,
    manualEvent: cancelledManual,
    correction: facts.correction,
    legacyAbsenceStatus: facts.legacyAbsenceStatus,
  });

  let nextEntry: AttendanceEntryRecord | null = null;
  let deleted = false;

  if (evaluated.kind === "belum_hadir" || evaluated.kind === "not_applicable") {
    await options.firestore.deleteDocument(entryPath);
    deleted = true;
    const changeId = crypto.randomUUID();
    const change: AttendanceChangeRecord = {
      id: changeId,
      dateKey: options.dateKey,
      studentId: options.studentId,
      actorUid: options.actor.uid,
      actorName: options.actor.name,
      changedAt: clock.nowIso,
      reason: trimmedReason,
      before: snapshotFromEntry(existing),
      after: {
        status: null,
        arrivalTime: null,
        source: null,
        reason: null,
      },
    };
    await options.firestore.setDocument(
      `${entryPath}/changes/${changeId}`,
      change as unknown as Record<string, unknown>,
    );
  } else {
    const materialized = materializeEntryFromFacts({
      dateKey: options.dateKey,
      todayDateKey: clock.dateKey,
      nowTimeHHmm: clock.timeHHmm,
      nowIso: clock.nowIso,
      closeScanTime: effectiveSchedule.closeScanTime,
      lateCutoff: effectiveSchedule.lateCutoff,
      isEffectiveSchoolDay: effectiveSchedule.isSchoolDay,
      isStudentActive: true,
      student,
      defaultAcademicYear: settings.academicYear,
      actor: options.actor,
      existing,
      approvedLeave: approvedLeaveFact,
      scanEvent: facts.scanEvent,
      manualEvent: cancelledManual,
      correction: facts.correction,
      legacyAbsenceStatus: facts.legacyAbsenceStatus,
    });
    if (materialized.kind === "write") {
      nextEntry = materialized.entry;
      await options.firestore.setDocument(
        entryPath,
        nextEntry as unknown as Record<string, unknown>,
      );
      const changeId = crypto.randomUUID();
      const change: AttendanceChangeRecord = {
        id: changeId,
        dateKey: options.dateKey,
        studentId: options.studentId,
        actorUid: options.actor.uid,
        actorName: options.actor.name,
        changedAt: clock.nowIso,
        reason: trimmedReason,
        before: snapshotFromEntry(existing),
        after: snapshotFromEntry(nextEntry),
      };
      await options.firestore.setDocument(
        `${entryPath}/changes/${changeId}`,
        change as unknown as Record<string, unknown>,
      );
    }
  }

  await writeActivityLog(options.firestore, {
    action: "manual_arrival_cancelled",
    actorUid: options.actor.uid,
    targetType: "attendanceEntry",
    targetId: `${options.dateKey}_${options.studentId}`,
    classId: existing.classId,
    metadata: {
      reason: trimmedReason,
      deleted,
      arrivalTime: facts.manualEvent.arrivalTime,
      manualActorUid: facts.manualEvent.actorUid,
    },
    createdAt: clock.nowIso,
  });

  return { kind: "updated", httpStatus: 200, payload: { entry: nextEntry, deleted } };
}

/**
 * BR-KOR-06: Removes an active correction so status recomputes from remaining facts.
 */
export async function deleteAttendanceCorrection(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey: string;
  studentId: string;
  reason: string;
  now?: Date;
}): Promise<MutateFactOutcome> {
  const trimmedReason = options.reason.trim();
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const entryPath = `attendanceDays/${options.dateKey}/entries/${options.studentId}`;

  const [assignments, entrySnap, studentSnap, schoolDaySnap, scheduleSources, approvedLeave] =
    await Promise.all([
      options.actor.roles.includes("admin")
        ? Promise.resolve([])
        : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
      options.firestore.getDocument<Partial<AttendanceEntryRecord>>(entryPath),
      options.firestore.getDocument<Partial<StudentRecord>>(`students/${options.studentId}`),
      options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${options.dateKey}`),
      loadScheduleSources(options.firestore, {
        todayOverrideDateKey: options.dateKey === clock.dateKey ? clock.dateKey : undefined,
      }),
      loadApprovedLeaveForStudentOnDate(options.firestore, options.studentId, options.dateKey),
    ]);

  if (!entrySnap.exists || !entrySnap.data) {
    return {
      kind: "rejected",
      httpStatus: 404,
      error: {
        code: "NOT_FOUND",
        message: "Catatan kehadiran tidak ditemukan.",
      },
    };
  }

  const existing = hydrateAttendanceEntry(options.studentId, entrySnap.data);
  if (
    !canCorrectAttendanceClass({
      staff: options.actor,
      assignments,
      classId: existing.classId,
      className: existing.className,
      academicYear: existing.academicYear || settings.academicYear,
    })
  ) {
    return {
      kind: "rejected",
      httpStatus: 403,
      error: {
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk menghapus koreksi ini.",
      },
    };
  }

  const facts = extractEntryFacts(existing);
  if (!facts.correction) {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "INVALID_STATE",
        message: "Tidak ada koreksi aktif pada catatan ini.",
      },
    };
  }

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: options.dateKey,
    todayDateKey: clock.dateKey,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const student =
    studentSnap.exists && studentSnap.data
      ? hydrateStudentRecord(options.studentId, studentSnap.data)
      : {
          id: existing.studentId,
          nisn: existing.nisn,
          name: existing.studentName,
          classId: existing.classId,
          className: existing.className,
          academicYear: existing.academicYear,
        };

  const approvedLeaveFact: ApprovedLeaveFact | null = approvedLeave
    ? { id: approvedLeave.id, type: approvedLeave.type, description: approvedLeave.description }
    : null;

  const outcome = materializeEntryFromFacts({
    dateKey: options.dateKey,
    todayDateKey: clock.dateKey,
    nowTimeHHmm: clock.timeHHmm,
    nowIso: clock.nowIso,
    closeScanTime: effectiveSchedule.closeScanTime,
    lateCutoff: effectiveSchedule.lateCutoff,
    isEffectiveSchoolDay: effectiveSchedule.isSchoolDay,
    isStudentActive: true,
    student,
    defaultAcademicYear: settings.academicYear,
    actor: options.actor,
    existing,
    approvedLeave: approvedLeaveFact,
    scanEvent: facts.scanEvent,
    manualEvent: facts.manualEvent,
    correction: null,
    legacyAbsenceStatus: null,
  });

  let nextEntry: AttendanceEntryRecord | null = null;
  let deleted = false;
  if (outcome.kind === "delete_entry") {
    await options.firestore.deleteDocument(entryPath);
    deleted = true;
    const changeId = crypto.randomUUID();
    const change: AttendanceChangeRecord = {
      id: changeId,
      dateKey: options.dateKey,
      studentId: options.studentId,
      actorUid: options.actor.uid,
      actorName: options.actor.name,
      changedAt: clock.nowIso,
      reason: trimmedReason,
      before: snapshotFromEntry(existing),
      after: {
        status: null,
        arrivalTime: null,
        source: null,
        reason: null,
      },
    };
    await options.firestore.setDocument(
      `${entryPath}/changes/${changeId}`,
      change as unknown as Record<string, unknown>,
    );
  } else if (outcome.kind === "write") {
    nextEntry = outcome.entry;
    await options.firestore.setDocument(entryPath, nextEntry as unknown as Record<string, unknown>);
    const changeId = crypto.randomUUID();
    const change: AttendanceChangeRecord = {
      id: changeId,
      dateKey: options.dateKey,
      studentId: options.studentId,
      actorUid: options.actor.uid,
      actorName: options.actor.name,
      changedAt: clock.nowIso,
      reason: trimmedReason,
      before: snapshotFromEntry(existing),
      after: snapshotFromEntry(nextEntry),
    };
    await options.firestore.setDocument(
      `${entryPath}/changes/${changeId}`,
      change as unknown as Record<string, unknown>,
    );
  }

  await writeActivityLog(options.firestore, {
    action: "attendance_correction_deleted",
    actorUid: options.actor.uid,
    targetType: "attendanceEntry",
    targetId: `${options.dateKey}_${options.studentId}`,
    classId: existing.classId,
    metadata: { reason: trimmedReason, deleted },
    createdAt: clock.nowIso,
  });

  return { kind: "updated", httpStatus: 200, payload: { entry: nextEntry, deleted } };
}
