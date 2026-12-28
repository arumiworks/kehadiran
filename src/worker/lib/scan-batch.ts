import type { AttendanceChangeRecord, AttendanceEntryRecord } from "../../shared/attendance.ts";
import { evaluateArrivalStatus } from "../../shared/domain.ts";
import {
  ATTENDANCE_BATCH_MAX_ITEMS,
  type AttendanceRosterResponse,
  type AttendanceRosterStudent,
  type BatchScanItem,
  type BatchScanItemResult,
  type BatchScanResponse,
  DEVICE_FUTURE_TOLERANCE_MS,
} from "../../shared/scan-offline.ts";
import type { SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import type { StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import {
  hydrateAttendanceEntry,
  resolveSchoolClock,
  resolveSchoolDayStatus,
  resolveSchoolDayStatusFromSnap,
  type SchoolClockSnapshot,
  type SchoolDayStatus,
} from "./attendance-store.ts";
import {
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
} from "./firestore.ts";
import { loadSchoolSettings } from "./school-data.ts";
import { idCollator, loadStudentsForAcademicYear } from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";

const MAX_BATCH_TX_ATTEMPTS = 4;

export interface AttendancePrefetchedContext {
  settings: SchoolSettings;
  clock: SchoolClockSnapshot;
  schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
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

export async function getAttendanceRoster(
  firestore: FirestoreClient,
  now: Date = new Date(),
  prefetched?: AttendancePrefetchedContext,
): Promise<AttendanceRosterResponse> {
  const settings = prefetched ? prefetched.settings : await loadSchoolSettings(firestore);
  const clock = prefetched ? prefetched.clock : resolveSchoolClock(now, settings.timezone);

  const [dayStatus, allStudents, entryRows] = await Promise.all([
    prefetched
      ? Promise.resolve(resolveSchoolDayStatusFromSnap(settings, clock, prefetched.schoolDaySnap))
      : resolveSchoolDayStatus(firestore, settings, clock),
    loadStudentsForAcademicYear(firestore, settings.academicYear),
    firestore.runQuery<Partial<AttendanceEntryRecord>>(
      { from: [{ collectionId: "entries" }] },
      `attendanceDays/${clock.dateKey}`,
    ),
  ]);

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
      return {
        id: student.id,
        nisn: student.nisn,
        name: student.name,
        classId: student.classId,
        className: student.className,
        recordedStatus: existing?.status ?? null,
        recordedArrivalTime: existing?.arrivalTime ?? null,
        recordedSource: existing?.source ?? null,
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
    lateThresholdTime: settings.lateThresholdTime,
    isSchoolDay: dayStatus.isSchoolDay,
    closedReasonType: dayStatus.closedReasonType,
    closedReasonMessage: dayStatus.closedReasonMessage,
    holidayName: dayStatus.holidayName,
    students,
  };
}

export interface RecordAttendanceBatchParams {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  items: readonly BatchScanItem[];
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
  settings: SchoolSettings;
  serverClock: SchoolClockSnapshot;
  serverNowMs: number;
  dayStatus: SchoolDayStatus;
}): Promise<BatchScanItemResult> {
  const { firestore, actor, item, settings, serverClock, serverNowMs, dayStatus } = params;
  const trimmedReason =
    item.source === "manual" && item.reason !== null ? item.reason.trim() : null;

  if (
    item.source === "manual" &&
    (!trimmedReason || trimmedReason.length < 3 || trimmedReason.length > 300)
  ) {
    return {
      clientId: item.clientId,
      ok: false,
      code: "INVALID_REASON",
      message: "Alasan pencatatan manual wajib diisi 3 hingga 300 karakter.",
    };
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

  if (!dayStatus.isSchoolDay) {
    return {
      clientId: item.clientId,
      ok: false,
      code: "NOT_SCHOOL_DAY",
      message:
        dayStatus.closedReasonMessage ??
        "Pencatatan kehadiran ditolak karena hari ini bukan hari sekolah aktif.",
    };
  }

  for (let attempt = 1; attempt <= MAX_BATCH_TX_ATTEMPTS; attempt += 1) {
    try {
      return await firestore.runTransaction<BatchScanItemResult>(async (tx) => {
        const indexSnap = await tx.get<Partial<StudentNisnIndexDoc>>(`studentNisns/${item.nisn}`);
        if (!indexSnap.exists || !indexSnap.data?.studentId) {
          return {
            clientId: item.clientId,
            ok: false,
            code: "STUDENT_NOT_FOUND",
            message: "NISN siswa tidak terdaftar.",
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
            clientId: item.clientId,
            ok: false,
            code: "STUDENT_NOT_FOUND",
            message: "NISN siswa tidak terdaftar.",
          };
        }

        const student = hydrateStudentRecord(studentId, studentSnap.data);
        if (!student.active) {
          return {
            clientId: item.clientId,
            ok: false,
            code: "STUDENT_INACTIVE",
            message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
          };
        }

        const status = evaluateArrivalStatus(scanClock.timeHHmm, settings.lateThresholdTime);

        if (existingSnap.exists && existingSnap.data) {
          const existing = hydrateEntryWithTimeMeta(student.id, existingSnap.data);

          // ABS-32: an actual arrival overrides a prior homeroom absence record without arrivalTime.
          if (existing.source === "correction" && existing.arrivalTime === null) {
            const updated: AttendanceEntryRecord = {
              ...existing,
              nisn: student.nisn,
              studentName: student.name,
              classId: student.classId,
              className: student.className,
              academicYear: student.academicYear || settings.academicYear,
              status,
              arrivalTime: scanClock.timeHHmm,
              lateThresholdTime: settings.lateThresholdTime,
              source: item.source,
              reason: trimmedReason,
              recordedAt: scanClock.nowIso,
              recordedBy: actor.uid,
              recordedByName: actor.name,
              serverReceivedAt: serverClock.nowIso,
              timeSource: "device",
              updatedAt: serverClock.nowIso,
              updatedBy: actor.uid,
            };

            const changeId = crypto.randomUUID();
            const change: AttendanceChangeRecord = {
              id: changeId,
              dateKey: serverClock.dateKey,
              studentId: student.id,
              actorUid: actor.uid,
              actorName: actor.name,
              changedAt: serverClock.nowIso,
              reason:
                trimmedReason ??
                "Kedatangan tercatat melalui pemindaian setelah catatan ketidakhadiran.",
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

            tx.update(entryPath, {
              nisn: updated.nisn,
              studentName: updated.studentName,
              classId: updated.classId,
              className: updated.className,
              academicYear: updated.academicYear,
              status: updated.status,
              arrivalTime: updated.arrivalTime,
              lateThresholdTime: updated.lateThresholdTime,
              source: updated.source,
              reason: updated.reason,
              recordedAt: updated.recordedAt,
              recordedBy: updated.recordedBy,
              recordedByName: updated.recordedByName,
              serverReceivedAt: updated.serverReceivedAt,
              timeSource: updated.timeSource,
              updatedAt: updated.updatedAt,
              updatedBy: updated.updatedBy,
            });
            tx.create(
              `${entryPath}/changes/${changeId}`,
              change as unknown as Record<string, unknown>,
            );
            if (!student.lastAttendanceDate || serverClock.dateKey > student.lastAttendanceDate) {
              tx.update(`students/${student.id}`, {
                lastAttendanceDate: serverClock.dateKey,
                updatedAt: serverClock.nowIso,
              });
            }

            return {
              clientId: item.clientId,
              ok: true,
              outcome: "recorded",
              entry: updated,
            };
          }

          // Earlier device scan arriving later wins over a non-correction arrival.
          if (
            existing.source !== "correction" &&
            existing.arrivalTime !== null &&
            isEarlierTimestamp(scanClock.nowIso, existing.recordedAt)
          ) {
            const updated: AttendanceEntryRecord = {
              ...existing,
              status,
              arrivalTime: scanClock.timeHHmm,
              lateThresholdTime: settings.lateThresholdTime,
              source: item.source,
              reason: trimmedReason,
              recordedAt: scanClock.nowIso,
              recordedBy: actor.uid,
              recordedByName: actor.name,
              serverReceivedAt: serverClock.nowIso,
              timeSource: "device",
              updatedAt: serverClock.nowIso,
              updatedBy: actor.uid,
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
              serverReceivedAt: updated.serverReceivedAt,
              timeSource: updated.timeSource,
              updatedAt: updated.updatedAt,
              updatedBy: updated.updatedBy,
            });

            return {
              clientId: item.clientId,
              ok: true,
              outcome: "recorded",
              entry: updated,
            };
          }

          return {
            clientId: item.clientId,
            ok: true,
            outcome: "already_recorded",
            entry: existing,
          };
        }

        const entry: AttendanceEntryRecord = {
          id: student.id,
          dateKey: serverClock.dateKey,
          studentId: student.id,
          nisn: student.nisn,
          studentName: student.name,
          classId: student.classId,
          className: student.className,
          academicYear: student.academicYear || settings.academicYear,
          status,
          arrivalTime: scanClock.timeHHmm,
          lateThresholdTime: settings.lateThresholdTime,
          source: item.source,
          reason: trimmedReason,
          recordedAt: scanClock.nowIso,
          recordedBy: actor.uid,
          recordedByName: actor.name,
          updatedAt: serverClock.nowIso,
          updatedBy: actor.uid,
          serverReceivedAt: serverClock.nowIso,
          timeSource: "device",
        };

        tx.create(entryPath, entry as unknown as Record<string, unknown>);
        if (!student.lastAttendanceDate || serverClock.dateKey > student.lastAttendanceDate) {
          tx.update(`students/${student.id}`, {
            lastAttendanceDate: serverClock.dateKey,
            updatedAt: serverClock.nowIso,
          });
        }

        return {
          clientId: item.clientId,
          ok: true,
          outcome: "recorded",
          entry,
        };
      });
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
  let dayStatus: SchoolDayStatus;

  if (prefetched) {
    settings = prefetched.settings;
    serverClock = prefetched.clock;
    dayStatus = resolveSchoolDayStatusFromSnap(settings, serverClock, prefetched.schoolDaySnap);
  } else {
    settings = await loadSchoolSettings(firestore);
    serverClock = resolveSchoolClock(now, settings.timezone);
    dayStatus = await resolveSchoolDayStatus(firestore, settings, serverClock);
  }

  const serverNowMs = Date.parse(serverClock.nowIso);
  const boundedItems = items.slice(0, ATTENDANCE_BATCH_MAX_ITEMS);
  const results: BatchScanItemResult[] = [];

  for (const item of boundedItems) {
    const result = await processSingleBatchItem({
      firestore,
      actor,
      item,
      settings,
      serverClock,
      serverNowMs,
      dayStatus,
    });
    results.push(result);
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
