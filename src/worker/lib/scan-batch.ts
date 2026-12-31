import {
  type AttendanceChangeRecord,
  type AttendanceEntryRecord,
  type FlaggedScanRecord,
  FlaggedScanRecordSchema,
  type ResolveFlaggedScanInput,
} from "../../shared/attendance.ts";
import {
  type ApprovedLeaveFact,
  type AttendanceManualEvent,
  type AttendanceScanEvent,
  extractEntryFacts,
  formatStructuredReason,
  getManualReasonLabel,
  type ManualReasonCode,
  validateReasonNote,
} from "../../shared/attendance-status.ts";
import { normalizeClassGrade } from "../../shared/domain.ts";
import { leaveTypeToAttendanceStatus } from "../../shared/leaves.ts";
import {
  ATTENDANCE_BATCH_MAX_ITEMS,
  type AttendanceRosterResponse,
  type AttendanceRosterStudent,
  type BatchScanItem,
  type BatchScanItemResult,
  type BatchScanResponse,
  CLOCK_DRIFT_FLAG_THRESHOLD_MS,
  DEVICE_FUTURE_TOLERANCE_MS,
} from "../../shared/scan-offline.ts";
import { type EffectiveArrivalSchedule, evaluateScanWindow } from "../../shared/schedule.ts";
import type { SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { writeActivityLog } from "./activity-log.ts";
import { canCorrectAttendanceClass } from "./attendance-access.ts";
import {
  loadApprovedLeaveForStudentOnDate,
  loadApprovedLeavesCoveringDate,
  materializeEntryFromFacts,
  upsertSyncSessionHeartbeat,
} from "./attendance-engine.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
  type ScheduleSources,
  type SchoolClockSnapshot,
} from "./attendance-store.ts";
import { invalidateAttendanceSummary } from "./attendance-summary.ts";
import {
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
} from "./firestore.ts";
import { loadSchoolSettings, loadStaffHomeroomAssignments } from "./school-data.ts";
import {
  idCollator,
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
} from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";
import { cancelPendingAbsentWaNotice, enqueueArrivalWaNotice } from "./whatsapp-store.ts";

const MAX_BATCH_TX_ATTEMPTS = 4;

export interface AttendancePrefetchedContext {
  settings: SchoolSettings;
  clock: SchoolClockSnapshot;
  schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
  scheduleSources?: ScheduleSources;
}

function sanitizeDocId(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 120) || "scan"
  );
}

function hydrateEntryWithTimeMeta(
  docId: string,
  raw: Partial<AttendanceEntryRecord>,
): AttendanceEntryRecord {
  const base = hydrateAttendanceEntry(docId, raw);
  const serverReceivedAt =
    typeof raw.serverReceivedAt === "string" && raw.serverReceivedAt.trim().length > 0
      ? raw.serverReceivedAt.trim()
      : raw.serverReceivedAt === null
        ? null
        : undefined;
  const timeSource =
    raw.timeSource === "server" || raw.timeSource === "device" ? raw.timeSource : undefined;

  return {
    ...base,
    ...(serverReceivedAt !== undefined ? { serverReceivedAt } : {}),
    ...(timeSource !== undefined ? { timeSource } : {}),
  };
}

function isEarlierTimestamp(candidateIso: string, existingIso: string): boolean {
  const candidateMs = Date.parse(candidateIso);
  const existingMs = Date.parse(existingIso);
  if (Number.isFinite(candidateMs) && Number.isFinite(existingMs)) {
    return candidateMs < existingMs;
  }
  return candidateIso < existingIso;
}

function hydrateFlaggedScan(docId: string, raw: Record<string, unknown>): FlaggedScanRecord | null {
  const parsed = FlaggedScanRecordSchema.safeParse({
    id: raw.id ?? docId,
    ...raw,
  });
  return parsed.success ? parsed.data : null;
}

export async function getAttendanceRoster(
  firestore: FirestoreClient,
  now: Date = new Date(),
  prefetched?: AttendancePrefetchedContext,
): Promise<AttendanceRosterResponse> {
  const settings = prefetched ? prefetched.settings : await loadSchoolSettings(firestore);
  const clock = prefetched ? prefetched.clock : resolveSchoolClock(now, settings.timezone);

  const [schoolDaySnap, scheduleSources, classes, allStudents, entryRows, approvedLeaves] =
    await Promise.all([
      prefetched
        ? Promise.resolve(prefetched.schoolDaySnap)
        : firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
      prefetched?.scheduleSources
        ? Promise.resolve(prefetched.scheduleSources)
        : loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
      loadClassesForAcademicYear(firestore, settings.academicYear),
      loadStudentsForAcademicYear(firestore, settings.academicYear),
      firestore.runQuery<Partial<AttendanceEntryRecord>>(
        { from: [{ collectionId: "entries" }] },
        `attendanceDays/${clock.dateKey}`,
      ),
      loadApprovedLeavesCoveringDate(firestore, clock.dateKey),
    ]);

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: clock.dateKey,
    todayDateKey: clock.dateKey,
    weekday: clock.weekday,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const classGradeById = new Map(classes.map((cls) => [cls.id, cls.grade ?? null]));
  const entriesByStudentId = new Map<string, AttendanceEntryRecord>();
  for (const row of entryRows) {
    const hydrated = hydrateEntryWithTimeMeta(row.id, row.data);
    entriesByStudentId.set(hydrated.studentId, hydrated);
  }

  // Strictly project minimal fields so birthDate, nis, and photoUpdatedAt never leave the server.
  const students: AttendanceRosterStudent[] = allStudents
    .filter((student) => student.active === true)
    .sort((left, right) => {
      const cmp = idCollator.compare(left.name, right.name);
      return cmp !== 0 ? cmp : left.id.localeCompare(right.id);
    })
    .map((student) => {
      const existing = entriesByStudentId.get(student.id);
      const approvedLeave = approvedLeaves.get(student.id);
      if (approvedLeave) {
        return {
          id: student.id,
          nisn: student.nisn,
          name: student.name,
          classId: student.classId,
          className: student.className,
          grade: normalizeClassGrade(classGradeById.get(student.classId), student.className),
          recordedStatus: leaveTypeToAttendanceStatus(approvedLeave.type),
          recordedArrivalTime: existing?.arrivalTime ?? null,
          recordedSource: "leave",
          hasApprovedLeave: true,
          approvedLeaveType: approvedLeave.type,
        };
      }
      return {
        id: student.id,
        nisn: student.nisn,
        name: student.name,
        classId: student.classId,
        className: student.className,
        grade: normalizeClassGrade(classGradeById.get(student.classId), student.className),
        recordedStatus: existing?.status ?? null,
        recordedArrivalTime: existing?.arrivalTime ?? null,
        recordedSource: existing?.source ?? null,
        hasApprovedLeave: false,
        approvedLeaveType: null,
      };
    });

  return {
    dateKey: clock.dateKey,
    weekday: clock.weekday,
    serverNowIso: clock.nowIso,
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
    students,
  };
}

export interface RecordAttendanceBatchParams {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  items: readonly BatchScanItem[];
  deviceId?: string;
  pendingCountAfterBatch?: number;
  now?: Date;
  prefetched?: AttendancePrefetchedContext;
}

export interface RecordAttendanceBatchOutput {
  response: BatchScanResponse;
  anyRecorded: boolean;
}

async function processSingleBatchItem(params: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  item: BatchScanItem;
  deviceId?: string;
  settings: SchoolSettings;
  serverClock: SchoolClockSnapshot;
  serverNowMs: number;
  effectiveSchedule: EffectiveArrivalSchedule;
}): Promise<BatchScanItemResult> {
  const { firestore, actor, item, settings, serverClock, serverNowMs, effectiveSchedule } = params;

  let manualReasonCode: ManualReasonCode = "lainnya";
  let manualReasonNote: string | null = null;
  let formattedManualReason: string | null = null;

  if (item.source === "manual") {
    if (item.reasonCode) {
      const check = validateReasonNote(item.reasonCode, item.reasonNote);
      if (!check.ok) {
        return {
          clientId: item.clientId,
          ok: false,
          code: "INVALID_REASON",
          message: check.message,
        };
      }
      manualReasonCode = item.reasonCode;
      manualReasonNote = check.note;
      formattedManualReason = formatStructuredReason(
        getManualReasonLabel(manualReasonCode),
        manualReasonNote,
      );
    } else {
      const trimmedReason = item.reason !== null ? item.reason.trim() : "";
      if (trimmedReason.length < 3 || trimmedReason.length > 300) {
        return {
          clientId: item.clientId,
          ok: false,
          code: "INVALID_REASON",
          message: "Alasan pencatatan manual wajib diisi 3 hingga 300 karakter.",
        };
      }
      manualReasonCode = "lainnya";
      manualReasonNote = trimmedReason;
      formattedManualReason = formatStructuredReason(
        getManualReasonLabel(manualReasonCode),
        manualReasonNote,
      );
    }
  }

  const scannedAt = new Date(item.scannedAtIso);
  if (
    Number.isNaN(scannedAt.getTime()) ||
    scannedAt.getTime() > serverNowMs + DEVICE_FUTURE_TOLERANCE_MS
  ) {
    return {
      clientId: item.clientId,
      ok: false,
      code: "FUTURE_TIME",
      message: "Waktu pindai melewati jam server. Periksa jam perangkat Anda.",
    };
  }

  const scanClock = resolveSchoolClock(scannedAt, settings.timezone);
  if (scanClock.dateKey !== serverClock.dateKey || item.schoolDateKey !== serverClock.dateKey) {
    return {
      clientId: item.clientId,
      ok: false,
      code: "WRONG_SCHOOL_DATE",
      message:
        "Tanggal pindai berbeda dengan hari sekolah hari ini. Periksa di halaman Absensi kelas.",
    };
  }

  // Evaluate open/close window using device capture time (`scanClock.timeHHmm`), not sync time.
  const windowCheck = evaluateScanWindow({
    timeHHmm: scanClock.timeHHmm,
    source: item.source,
    schedule: effectiveSchedule,
  });
  if (!windowCheck.ok) {
    return {
      clientId: item.clientId,
      ok: false,
      code: windowCheck.code,
      message: windowCheck.message,
    };
  }

  const rawDeviceMs = item.rawDeviceTimeIso ? Date.parse(item.rawDeviceTimeIso) : Number.NaN;
  const rawDeviceMsFinite = Number.isFinite(rawDeviceMs);
  const hasClockDrift =
    (typeof item.deviceClockOffsetMs === "number" &&
      Math.abs(item.deviceClockOffsetMs) > CLOCK_DRIFT_FLAG_THRESHOLD_MS) ||
    (rawDeviceMsFinite &&
      (Math.abs(rawDeviceMs - scannedAt.getTime()) > CLOCK_DRIFT_FLAG_THRESHOLD_MS ||
        rawDeviceMs - serverNowMs > CLOCK_DRIFT_FLAG_THRESHOLD_MS));

  const hasGradeScopedHoliday = effectiveSchedule.scopedHolidays.some(
    (entry) => entry.scope === "grade",
  );

  for (let attempt = 1; attempt <= MAX_BATCH_TX_ATTEMPTS; attempt += 1) {
    try {
      const txResult = await firestore.runTransaction<{
        result: BatchScanItemResult;
        student: StudentRecord | null;
      }>(async (tx) => {
        const indexSnap = await tx.get<Partial<StudentNisnIndexDoc>>(`studentNisns/${item.nisn}`);
        if (!indexSnap.exists || !indexSnap.data?.studentId) {
          return {
            result: {
              clientId: item.clientId,
              ok: false,
              code: "STUDENT_NOT_FOUND",
              message: "NISN siswa tidak terdaftar.",
            },
            student: null,
          };
        }

        const studentId = indexSnap.data.studentId;
        const entryPath = `attendanceDays/${serverClock.dateKey}/entries/${studentId}`;

        const [studentSnap, existingSnap] = await Promise.all([
          tx.get<Partial<StudentRecord>>(`students/${studentId}`),
          tx.get<Partial<AttendanceEntryRecord>>(entryPath),
        ]);

        if (!studentSnap.exists || !studentSnap.data) {
          return {
            result: {
              clientId: item.clientId,
              ok: false,
              code: "STUDENT_NOT_FOUND",
              message: "NISN siswa tidak terdaftar.",
            },
            student: null,
          };
        }

        const student = hydrateStudentRecord(studentId, studentSnap.data);
        if (!student.active) {
          return {
            result: {
              clientId: item.clientId,
              ok: false,
              code: "STUDENT_INACTIVE",
              message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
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
            timeHHmm: scanClock.timeHHmm,
            source: item.source,
            schedule: effectiveSchedule,
            student: {
              classId: student.classId,
              className: student.className,
              grade,
            },
          });
          if (!studentWindowCheck.ok) {
            return {
              result: {
                clientId: item.clientId,
                ok: false,
                code: studentWindowCheck.code,
                message: studentWindowCheck.message,
              },
              student: null,
            };
          }
        }

        const approvedLeave = await loadApprovedLeaveForStudentOnDate(
          firestore,
          student.id,
          serverClock.dateKey,
        );
        const approvedLeaveFact: ApprovedLeaveFact | null = approvedLeave
          ? {
              id: approvedLeave.id,
              type: approvedLeave.type,
              description: approvedLeave.description,
            }
          : null;

        const existing =
          existingSnap.exists && existingSnap.data
            ? hydrateEntryWithTimeMeta(student.id, existingSnap.data)
            : null;
        const facts = extractEntryFacts(existing);

        // BR-SCN-03: Idempotency by clientScanId.
        if (existing && facts.scanEvent?.clientScanId === item.clientId) {
          return {
            result: {
              clientId: item.clientId,
              ok: true,
              outcome: "already_recorded",
              entry: existing,
            },
            student: null,
          };
        }

        // BR-STS-04: Active correction (including legacy pre-P4 excused/sick) wins over late offline scans when no approved leave dominates.
        if (existing && (facts.correction || facts.legacyAbsenceStatus) && !approvedLeaveFact) {
          return {
            result: {
              clientId: item.clientId,
              ok: true,
              outcome: "already_recorded",
              entry: existing,
            },
            student: null,
          };
        }

        // Earliest arrival wins within the same arrival source.
        if (existing && item.source === "qr_scan" && facts.scanEvent) {
          if (!isEarlierTimestamp(scanClock.nowIso, existing.recordedAt)) {
            return {
              result: {
                clientId: item.clientId,
                ok: true,
                outcome: "already_recorded",
                entry: existing,
              },
              student: null,
            };
          }
        }
        if (
          existing &&
          item.source === "manual" &&
          facts.manualEvent &&
          !facts.manualEvent.cancelledAt
        ) {
          if (!isEarlierTimestamp(scanClock.nowIso, existing.recordedAt)) {
            return {
              result: {
                clientId: item.clientId,
                ok: true,
                outcome: "already_recorded",
                entry: existing,
              },
              student: null,
            };
          }
        }

        const nextScanEvent: AttendanceScanEvent | null =
          item.source === "qr_scan"
            ? {
                arrivalTime: scanClock.timeHHmm,
                deviceTime: item.rawDeviceTimeIso ?? scanClock.nowIso,
                serverReceivedAt: serverClock.nowIso,
                clientScanId: item.clientId,
                actorUid: actor.uid,
                actorName: actor.name,
                flaggedReason: hasClockDrift ? "clock_drift" : null,
              }
            : facts.scanEvent;

        const nextManualEvent: AttendanceManualEvent | null =
          item.source === "manual"
            ? {
                arrivalTime: scanClock.timeHHmm,
                reasonCode: manualReasonCode,
                reasonNote: manualReasonNote,
                actorUid: actor.uid,
                actorName: actor.name,
                recordedAt: scanClock.nowIso,
              }
            : facts.manualEvent;

        const materialized = materializeEntryFromFacts({
          dateKey: serverClock.dateKey,
          todayDateKey: serverClock.dateKey,
          nowTimeHHmm: scanClock.timeHHmm,
          nowIso: serverClock.nowIso,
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
          serverReceivedAt: serverClock.nowIso,
          timeSource: "device",
          recordedAtOverride: scanClock.nowIso,
        });

        if (materialized.kind !== "write") {
          return {
            result: {
              clientId: item.clientId,
              ok: false,
              code: "NOT_SCHOOL_DAY",
              message: "Hari ini bukan hari sekolah.",
            },
            student: null,
          };
        }

        const updated = materialized.entry;
        if (existing) {
          const changeId = crypto.randomUUID();
          const change: AttendanceChangeRecord = {
            id: changeId,
            dateKey: serverClock.dateKey,
            studentId: student.id,
            actorUid: actor.uid,
            actorName: actor.name,
            changedAt: serverClock.nowIso,
            reason:
              formattedManualReason ??
              (approvedLeaveFact
                ? "Pindai masuk tercatat saat siswa memiliki izin disetujui."
                : "Kedatangan tercatat melalui sinkronisasi pemindaian."),
            before: {
              status: existing.status,
              arrivalTime: existing.arrivalTime,
              source: existing.source,
              reason: existing.reason,
            },
            after: {
              status: updated.status,
              arrivalTime: updated.arrivalTime,
              source: updated.source,
              reason: updated.reason,
            },
          };
          tx.update(entryPath, updated as unknown as Record<string, unknown>);
          tx.create(
            `${entryPath}/changes/${changeId}`,
            change as unknown as Record<string, unknown>,
          );
        } else {
          tx.create(entryPath, updated as unknown as Record<string, unknown>);
        }

        if (!student.lastAttendanceDate || serverClock.dateKey > student.lastAttendanceDate) {
          tx.update(`students/${student.id}`, {
            lastAttendanceDate: serverClock.dateKey,
            updatedAt: serverClock.nowIso,
          });
        }

        return {
          result: {
            clientId: item.clientId,
            ok: true,
            outcome: "recorded",
            entry: updated,
          },
          student,
        };
      });

      if (
        txResult.result.ok &&
        txResult.result.outcome === "recorded" &&
        item.source === "qr_scan" &&
        hasClockDrift
      ) {
        const flagId = sanitizeDocId(
          `${serverClock.dateKey}_${txResult.result.entry.studentId}_${item.clientId}`,
        );
        const flagRecord: FlaggedScanRecord = {
          id: flagId,
          dateKey: serverClock.dateKey,
          studentId: txResult.result.entry.studentId,
          nisn: txResult.result.entry.nisn,
          studentName: txResult.result.entry.studentName,
          classId: txResult.result.entry.classId,
          className: txResult.result.entry.className,
          academicYear: txResult.result.entry.academicYear,
          arrivalTime: scanClock.timeHHmm,
          clientScanId: item.clientId,
          actorUid: actor.uid,
          actorName: actor.name,
          deviceId: params.deviceId ?? null,
          deviceClockOffsetMs:
            typeof item.deviceClockOffsetMs === "number"
              ? Math.round(item.deviceClockOffsetMs)
              : null,
          rawDeviceTimeIso: item.rawDeviceTimeIso ?? null,
          serverReceivedAt: serverClock.nowIso,
          flagReason: "clock_drift",
          status: "pending",
          resolvedBy: null,
          resolvedByName: null,
          resolvedAt: null,
          resolutionNote: null,
          createdAt: serverClock.nowIso,
        };
        await firestore.setDocument(
          `flaggedScans/${flagId}`,
          flagRecord as unknown as Record<string, unknown>,
        );
      }

      if (
        settings.waEnabled &&
        txResult.result.ok &&
        txResult.result.outcome === "recorded" &&
        txResult.student
      ) {
        const entry = txResult.result.entry;
        if (entry.status === "present" || entry.status === "late") {
          try {
            await cancelPendingAbsentWaNotice({
              firestore,
              studentId: entry.studentId,
              dateKey: entry.dateKey,
              reason: "Dibatalkan otomatis karena siswa tercatat hadir.",
              now: new Date(serverNowMs),
            });
          } catch (error) {
            console.error(
              "Gagal membatalkan notifikasi tidak hadir setelah kedatangan batch.",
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
            now: new Date(serverNowMs),
          });
        } catch (error) {
          console.error(
            "Gagal memasukkan notifikasi kedatangan batch ke antrean.",
            error instanceof Error ? error.message : "unknown",
          );
        }
      }

      return txResult.result;
    } catch (error) {
      if (error instanceof FirestoreConflictError && attempt < MAX_BATCH_TX_ATTEMPTS) {
        continue;
      }
      throw error;
    }
  }

  throw new FirestoreConflictError(
    "Gagal menyelesaikan transaksi batch kehadiran setelah beberapa percobaan.",
  );
}

export async function recordAttendanceBatch(
  params: RecordAttendanceBatchParams,
): Promise<RecordAttendanceBatchOutput> {
  const { firestore, actor, items, now = new Date(), prefetched } = params;

  let settings: SchoolSettings;
  let serverClock: SchoolClockSnapshot;
  let schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
  let scheduleSources: ScheduleSources;

  if (prefetched) {
    settings = prefetched.settings;
    serverClock = prefetched.clock;
    schoolDaySnap = prefetched.schoolDaySnap;
    scheduleSources = prefetched.scheduleSources
      ? prefetched.scheduleSources
      : await loadScheduleSources(firestore, { todayOverrideDateKey: serverClock.dateKey });
  } else {
    settings = await loadSchoolSettings(firestore);
    serverClock = resolveSchoolClock(now, settings.timezone);
    [schoolDaySnap, scheduleSources] = await Promise.all([
      firestore.getDocument<Record<string, unknown>>(`schoolDays/${serverClock.dateKey}`),
      loadScheduleSources(firestore, { todayOverrideDateKey: serverClock.dateKey }),
    ]);
  }

  const effectiveSchedule = resolveScheduleForDateFromSources({
    dateKey: serverClock.dateKey,
    todayDateKey: serverClock.dateKey,
    weekday: serverClock.weekday,
    settings,
    schoolDaySnap,
    sources: scheduleSources,
  });

  const serverNowMs = Date.parse(serverClock.nowIso);
  const boundedItems = items.slice(0, ATTENDANCE_BATCH_MAX_ITEMS);
  const results: BatchScanItemResult[] = [];

  for (const item of boundedItems) {
    const result = await processSingleBatchItem({
      firestore,
      actor,
      item,
      deviceId: params.deviceId,
      settings,
      serverClock,
      serverNowMs,
      effectiveSchedule,
    });
    results.push(result);
  }

  if (params.deviceId) {
    const firstOffset = boundedItems.find(
      (item) =>
        typeof item.deviceClockOffsetMs === "number" && Number.isFinite(item.deviceClockOffsetMs),
    )?.deviceClockOffsetMs;
    await upsertSyncSessionHeartbeat({
      firestore,
      actor,
      input: {
        deviceId: params.deviceId,
        dateKey: serverClock.dateKey,
        pendingCount: params.pendingCountAfterBatch ?? 0,
        clockOffsetMs: firstOffset ?? 0,
        state: "open",
      },
      now: new Date(serverNowMs),
    });
  }

  const anyRecorded = results.some((item) => item.ok && item.outcome === "recorded");

  return {
    response: {
      serverNowIso: serverClock.nowIso,
      dateKey: serverClock.dateKey,
      results,
    },
    anyRecorded,
  };
}

export async function listFlaggedScans(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  dateKey?: string;
}): Promise<FlaggedScanRecord[]> {
  const settings = await loadSchoolSettings(options.firestore);
  const schoolWide =
    options.actor.roles.includes("admin") || options.actor.roles.includes("counselor");
  const [rows, assignments] = await Promise.all([
    options.firestore.runQuery<Record<string, unknown>>({
      from: [{ collectionId: "flaggedScans" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "status" },
          op: "EQUAL",
          value: { stringValue: "pending" },
        },
      },
    }),
    schoolWide
      ? Promise.resolve([])
      : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
  ]);

  const items: FlaggedScanRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateFlaggedScan(row.id, row.data);
    if (hydrated?.status !== "pending") {
      continue;
    }
    if (options.dateKey && hydrated.dateKey !== options.dateKey) {
      continue;
    }
    if (
      !canCorrectAttendanceClass({
        staff: options.actor,
        assignments,
        classId: hydrated.classId,
        className: hydrated.className,
        academicYear: hydrated.academicYear || settings.academicYear,
      })
    ) {
      continue;
    }
    items.push(hydrated);
  }

  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items;
}

export type ResolveFlaggedScanOutcome =
  | { kind: "resolved"; httpStatus: 200; payload: FlaggedScanRecord }
  | {
      kind: "rejected";
      httpStatus: 403 | 404 | 422;
      error: { code: "FORBIDDEN" | "NOT_FOUND" | "INVALID_STATE"; message: string };
    };

export async function resolveFlaggedScan(options: {
  firestore: FirestoreClient;
  actor: StaffProfile;
  scanId: string;
  input: ResolveFlaggedScanInput;
  now?: Date;
}): Promise<ResolveFlaggedScanOutcome> {
  const settings = await loadSchoolSettings(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const schoolWide =
    options.actor.roles.includes("admin") || options.actor.roles.includes("counselor");
  const [flagSnap, assignments] = await Promise.all([
    options.firestore.getDocument<Record<string, unknown>>(`flaggedScans/${options.scanId}`),
    schoolWide
      ? Promise.resolve([])
      : loadStaffHomeroomAssignments(options.firestore, settings.academicYear, options.actor.uid),
  ]);

  if (!flagSnap.exists || !flagSnap.data) {
    return {
      kind: "rejected",
      httpStatus: 404,
      error: {
        code: "NOT_FOUND",
        message: "Catatan pindai perlu diperiksa tidak ditemukan.",
      },
    };
  }

  const record = hydrateFlaggedScan(options.scanId, flagSnap.data);
  if (!record) {
    return {
      kind: "rejected",
      httpStatus: 404,
      error: {
        code: "NOT_FOUND",
        message: "Catatan pindai perlu diperiksa tidak valid.",
      },
    };
  }

  if (
    !canCorrectAttendanceClass({
      staff: options.actor,
      assignments,
      classId: record.classId,
      className: record.className,
      academicYear: record.academicYear || settings.academicYear,
    })
  ) {
    return {
      kind: "rejected",
      httpStatus: 403,
      error: {
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk memeriksa catatan pindai ini.",
      },
    };
  }

  if (record.status !== "pending") {
    return {
      kind: "rejected",
      httpStatus: 422,
      error: {
        code: "INVALID_STATE",
        message: "Catatan pindai ini sudah diputuskan sebelumnya.",
      },
    };
  }

  const note = options.input.note?.trim() || null;
  const nextStatus = options.input.decision === "accept" ? "accepted" : "rejected";
  const updatedFlag: FlaggedScanRecord = {
    ...record,
    status: nextStatus,
    resolvedBy: options.actor.uid,
    resolvedByName: options.actor.name,
    resolvedAt: clock.nowIso,
    resolutionNote: note,
  };

  await options.firestore.setDocument(
    `flaggedScans/${record.id}`,
    updatedFlag as unknown as Record<string, unknown>,
  );

  const entryPath = `attendanceDays/${record.dateKey}/entries/${record.studentId}`;
  const [entrySnap, studentSnap, schoolDaySnap, scheduleSources, approvedLeave] = await Promise.all(
    [
      options.firestore.getDocument<Partial<AttendanceEntryRecord>>(entryPath),
      options.firestore.getDocument<Partial<StudentRecord>>(`students/${record.studentId}`),
      options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${record.dateKey}`),
      loadScheduleSources(options.firestore, {
        todayOverrideDateKey: record.dateKey === clock.dateKey ? clock.dateKey : undefined,
      }),
      loadApprovedLeaveForStudentOnDate(options.firestore, record.studentId, record.dateKey),
    ],
  );

  if (entrySnap.exists && entrySnap.data) {
    const existing = hydrateEntryWithTimeMeta(record.studentId, entrySnap.data);
    const facts = extractEntryFacts(existing);

    if (options.input.decision === "accept") {
      if (facts.scanEvent?.flaggedReason === "clock_drift") {
        const clearedScan: AttendanceScanEvent = {
          ...facts.scanEvent,
          flaggedReason: null,
        };
        await options.firestore.setDocument(entryPath, {
          ...existing,
          scanEvent: clearedScan,
          updatedAt: clock.nowIso,
          updatedBy: options.actor.uid,
        } as unknown as Record<string, unknown>);
      }
    } else if (
      facts.scanEvent &&
      (!facts.scanEvent.clientScanId || facts.scanEvent.clientScanId === record.clientScanId)
    ) {
      const effectiveSchedule = resolveScheduleForDateFromSources({
        dateKey: record.dateKey,
        todayDateKey: clock.dateKey,
        settings,
        schoolDaySnap,
        sources: scheduleSources,
      });
      const student =
        studentSnap.exists && studentSnap.data
          ? hydrateStudentRecord(record.studentId, studentSnap.data)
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
        dateKey: record.dateKey,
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
        scanEvent: null,
        manualEvent: facts.manualEvent,
        correction: facts.correction,
        legacyAbsenceStatus: facts.legacyAbsenceStatus,
      });

      const changeId = crypto.randomUUID();
      if (outcome.kind === "delete_entry") {
        await options.firestore.deleteDocument(entryPath);
        const change: AttendanceChangeRecord = {
          id: changeId,
          dateKey: record.dateKey,
          studentId: record.studentId,
          actorUid: options.actor.uid,
          actorName: options.actor.name,
          changedAt: clock.nowIso,
          reason: note ?? "Pindai ditolak karena selisih jam perangkat.",
          before: {
            status: existing.status,
            arrivalTime: existing.arrivalTime,
            source: existing.source,
            reason: existing.reason,
          },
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
        await options.firestore.setDocument(
          entryPath,
          outcome.entry as unknown as Record<string, unknown>,
        );
        const change: AttendanceChangeRecord = {
          id: changeId,
          dateKey: record.dateKey,
          studentId: record.studentId,
          actorUid: options.actor.uid,
          actorName: options.actor.name,
          changedAt: clock.nowIso,
          reason: note ?? "Pindai ditolak karena selisih jam perangkat.",
          before: {
            status: existing.status,
            arrivalTime: existing.arrivalTime,
            source: existing.source,
            reason: existing.reason,
          },
          after: {
            status: outcome.entry.status,
            arrivalTime: outcome.entry.arrivalTime,
            source: outcome.entry.source,
            reason: outcome.entry.reason,
          },
        };
        await options.firestore.setDocument(
          `${entryPath}/changes/${changeId}`,
          change as unknown as Record<string, unknown>,
        );
      }
      await invalidateAttendanceSummary(options.firestore, record.dateKey);
    }
  }

  await writeActivityLog(options.firestore, {
    action: options.input.decision === "accept" ? "flagged_scan_accepted" : "flagged_scan_rejected",
    actorUid: options.actor.uid,
    targetType: "flaggedScan",
    targetId: record.id,
    classId: record.classId,
    metadata: { dateKey: record.dateKey, studentId: record.studentId, note },
    createdAt: clock.nowIso,
  });

  return { kind: "resolved", httpStatus: 200, payload: updatedFlag };
}
