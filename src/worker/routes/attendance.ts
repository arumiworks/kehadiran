import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import {
  AttendanceAbsenceInputSchema,
  AttendanceBulkAbsenceInputSchema,
  AttendanceCorrectionInputSchema,
  AttendanceListQuerySchema,
  CancelManualArrivalInputSchema,
  DeleteCorrectionInputSchema,
  ManualAttendanceInputSchema,
  ResolveFlaggedScanInputSchema,
  ScanAttendanceInputSchema,
} from "../../shared/attendance.ts";
import { BatchScanRequestSchema, SyncHeartbeatInputSchema } from "../../shared/scan-offline.ts";
import { hydrateTodayScheduleOverride } from "../../shared/schedule.ts";
import {
  DateKeySchema,
  DEFAULT_SCHOOL_SETTINGS,
  type SchoolSettings,
} from "../../shared/schemas.ts";
import {
  recordAbsenceForUnrecordedStudent,
  recordBulkAbsenceForUnrecordedStudents,
} from "../lib/attendance-absence.ts";
import {
  canCorrectAttendanceRole,
  canListAttendance,
  canScanAttendance,
} from "../lib/attendance-access.ts";
import { upsertSyncSessionHeartbeat } from "../lib/attendance-engine.ts";
import { listAttendanceForViewer } from "../lib/attendance-list.ts";
import {
  cancelManualArrival,
  correctAttendanceEntry,
  deleteAttendanceCorrection,
  getTodayAttendanceContext,
  loadScheduleSources,
  recordDailyArrival,
  resolveSchoolClock,
  type ScheduleSources,
} from "../lib/attendance-store.ts";
import {
  clearDashboardSummaryCache,
  invalidateAttendanceSummary,
} from "../lib/attendance-summary.ts";
import {
  createWorkerFirestore,
  requireAuth,
  type StoredStaffDoc,
  toStaffProfile,
  verifySessionAndCsrf,
  type WorkerAppEnv,
} from "../lib/auth.ts";
import type { FirestoreDocumentResult } from "../lib/firestore.ts";
import {
  RESTORE_IN_PROGRESS_MESSAGE,
  RESTORE_LOCK_PATH,
  type RestoreLockDoc,
  rejectWritesDuringRestore,
} from "../lib/restore-lock.ts";
import {
  getAttendanceRoster,
  listFlaggedScans,
  recordAttendanceBatch,
  resolveFlaggedScan,
} from "../lib/scan-batch.ts";
import {
  formatSchoolDateKey,
  hydrateSchoolSettings,
  loadSchoolSettings,
  loadStaffHomeroomAssignments,
} from "../lib/school-data.ts";
import { clearAuthCookies } from "../lib/session.ts";

const scanScheduleSourcesMap = new WeakMap<Request, ScheduleSources>();

function formatValidationMessage(issues: ReadonlyArray<{ message?: string }>): string {
  return issues[0]?.message || "Data kehadiran yang dikirim tidak valid.";
}

function createScanPrefetchMiddleware(options: { checkRestoreLock: boolean }) {
  return createMiddleware<WorkerAppEnv>(async (context, next) => {
    const sessionCheck = await verifySessionAndCsrf(context);
    if (!sessionCheck.ok) {
      return context.json({ message: sessionCheck.message }, sessionCheck.status);
    }

    const now = new Date();
    const speculativeDateKey = formatSchoolDateKey(now, DEFAULT_SCHOOL_SETTINGS.timezone);

    // Wave 1 (ABS-27 + ADP-P2): read staff profile, restore lock, school settings, school day, and schedule sources in parallel.
    const [staffSnap, restoreLockSnap, settingsSnap, speculativeDaySnap, scheduleSources] =
      await Promise.all([
        sessionCheck.firestore.getDocument<StoredStaffDoc>(`staff/${sessionCheck.uid}`),
        options.checkRestoreLock
          ? sessionCheck.firestore.getDocument<Partial<RestoreLockDoc>>(RESTORE_LOCK_PATH)
          : Promise.resolve<FirestoreDocumentResult<Partial<RestoreLockDoc>>>({
              exists: false,
              data: null,
            }),
        sessionCheck.firestore.getDocument<Partial<SchoolSettings>>("settings/school"),
        sessionCheck.firestore.getDocument<Record<string, unknown>>(
          `schoolDays/${speculativeDateKey}`,
        ),
        loadScheduleSources(sessionCheck.firestore, { todayOverrideDateKey: speculativeDateKey }),
      ]);

    if (!staffSnap.exists || !staffSnap.data?.active) {
      clearAuthCookies(context);
      return context.json({ message: "Akun staf tidak aktif atau akses telah dicabut." }, 403);
    }

    const authStaff = toStaffProfile(staffSnap.data);
    if (options.checkRestoreLock && restoreLockSnap.exists && restoreLockSnap.data?.active) {
      return context.json({ message: RESTORE_IN_PROGRESS_MESSAGE }, 409);
    }

    if (!canScanAttendance(authStaff)) {
      return context.json(
        {
          code: "FORBIDDEN" as const,
          message: "Anda tidak memiliki izin untuk mencatat atau membuka pemindai kehadiran.",
        },
        403,
      );
    }

    context.set("authStaff", authStaff);
    context.set("csrfToken", sessionCheck.csrf);

    const settings = hydrateSchoolSettings(settingsSnap);
    const clock = resolveSchoolClock(now, settings.timezone);
    let schoolDaySnap = speculativeDaySnap;
    let resolvedSources = scheduleSources;
    if (clock.dateKey !== speculativeDateKey) {
      const [actualDaySnap, actualOverrideSnap] = await Promise.all([
        sessionCheck.firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
        sessionCheck.firestore.getDocument<Record<string, unknown>>(
          `todayScheduleOverrides/${clock.dateKey}`,
        ),
      ]);
      schoolDaySnap = actualDaySnap;
      resolvedSources = {
        ...scheduleSources,
        todayOverride:
          actualOverrideSnap.exists && actualOverrideSnap.data
            ? hydrateTodayScheduleOverride(clock.dateKey, actualOverrideSnap.data)
            : null,
      };
    }

    scanScheduleSourcesMap.set(context.req.raw, resolvedSources);
    context.set("scanPrefetch", {
      firestore: sessionCheck.firestore,
      settings,
      clock,
      schoolDaySnap,
    });
    await next();
  });
}

const requireTodayScanPrefetch = createScanPrefetchMiddleware({ checkRestoreLock: false });
const requireWriteScanPrefetch = createScanPrefetchMiddleware({ checkRestoreLock: true });

const requireAttendanceListAccess = createMiddleware<WorkerAppEnv>(async (context, next) => {
  const authStaff = context.get("authStaff");
  if (!canListAttendance(authStaff)) {
    return context.json(
      {
        code: "FORBIDDEN" as const,
        message: "Anda tidak memiliki izin untuk melihat daftar absensi.",
      },
      403,
    );
  }
  await next();
});

const requireAttendanceCorrectionAccess = createMiddleware<WorkerAppEnv>(async (context, next) => {
  const authStaff = context.get("authStaff");
  if (!canCorrectAttendanceRole(authStaff)) {
    return context.json(
      {
        code: "FORBIDDEN" as const,
        message: "Anda tidak memiliki izin untuk mengoreksi catatan absensi.",
      },
      403,
    );
  }
  await next();
});

const requireAttendanceScanRole = createMiddleware<WorkerAppEnv>(async (context, next) => {
  const authStaff = context.get("authStaff");
  if (!canScanAttendance(authStaff)) {
    return context.json(
      {
        code: "FORBIDDEN" as const,
        message: "Anda tidak memiliki izin untuk mencatat atau membatalkan kehadiran manual.",
      },
      403,
    );
  }
  await next();
});

export const attendanceRoutes = new Hono<WorkerAppEnv>()
  .get("/today", requireTodayScanPrefetch, async (context) => {
    const prefetched = context.get("scanPrefetch");
    if (!prefetched) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }

    const todayContext = await getTodayAttendanceContext(prefetched.firestore, new Date(), {
      settings: prefetched.settings,
      clock: prefetched.clock,
      schoolDaySnap: prefetched.schoolDaySnap,
      scheduleSources: scanScheduleSourcesMap.get(context.req.raw),
    });
    return context.json(todayContext, 200);
  })
  .get("/roster", requireTodayScanPrefetch, async (context) => {
    const prefetched = context.get("scanPrefetch");
    if (!prefetched) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }

    const roster = await getAttendanceRoster(prefetched.firestore, new Date(), {
      settings: prefetched.settings,
      clock: prefetched.clock,
      schoolDaySnap: prefetched.schoolDaySnap,
      scheduleSources: scanScheduleSourcesMap.get(context.req.raw),
    });
    return context.json(roster, 200);
  })
  .post(
    "/sync-heartbeat",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceScanRole,
    zValidator("json", SyncHeartbeatInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const saved = await upsertSyncSessionHeartbeat({
        firestore,
        actor: authStaff,
        input,
        now: new Date(),
      });
      return context.json(saved, 200);
    },
  )
  .get("/flagged-scans", requireAuth, requireAttendanceCorrectionAccess, async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }
    const rawDate = context.req.query("dateKey")?.trim();
    let dateKey: string | undefined;
    if (rawDate) {
      const parsedDate = DateKeySchema.safeParse(rawDate);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }
      dateKey = parsedDate.data;
    }

    const authStaff = context.get("authStaff");
    const items = await listFlaggedScans({ firestore, actor: authStaff, dateKey });
    return context.json({ items }, 200);
  })
  .post(
    "/flagged-scans/:scanId/resolve",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceCorrectionAccess,
    zValidator("json", ResolveFlaggedScanInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const scanId = context.req.param("scanId")?.trim() ?? "";
      if (!scanId) {
        return context.json(
          { code: "NOT_FOUND" as const, message: "Catatan pindai tidak ditemukan." },
          404,
        );
      }
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await resolveFlaggedScan({
        firestore,
        actor: authStaff,
        scanId,
        input,
        now: new Date(),
      });
      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }
      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .post(
    "/scans",
    requireWriteScanPrefetch,
    zValidator("json", ScanAttendanceInputSchema, (result, context) => {
      if (!result.success) {
        return context.json(
          {
            code: "INVALID_NISN" as const,
            message: formatValidationMessage(result.error.issues),
          },
          400,
        );
      }
    }),
    async (context) => {
      const prefetched = context.get("scanPrefetch");
      if (!prefetched) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await recordDailyArrival({
        firestore: prefetched.firestore,
        actor: authStaff,
        nisn: input.nisn,
        source: "qr_scan",
        reason: null,
        prefetched: {
          settings: prefetched.settings,
          clock: prefetched.clock,
          schoolDaySnap: prefetched.schoolDaySnap,
          scheduleSources: scanScheduleSourcesMap.get(context.req.raw),
        },
      });

      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }

      if (outcome.kind === "recorded") {
        clearDashboardSummaryCache(outcome.payload.entry.dateKey);
      }

      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .post(
    "/scans/batch",
    requireWriteScanPrefetch,
    zValidator("json", BatchScanRequestSchema, (result, context) => {
      if (!result.success) {
        return context.json(
          {
            message: formatValidationMessage(result.error.issues),
          },
          400,
        );
      }
    }),
    async (context) => {
      const prefetched = context.get("scanPrefetch");
      if (!prefetched) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const { response, anyRecorded } = await recordAttendanceBatch({
        firestore: prefetched.firestore,
        actor: authStaff,
        items: input.items,
        deviceId: input.deviceId,
        pendingCountAfterBatch: input.pendingCountAfterBatch,
        now: new Date(),
        prefetched: {
          settings: prefetched.settings,
          clock: prefetched.clock,
          schoolDaySnap: prefetched.schoolDaySnap,
          scheduleSources: scanScheduleSourcesMap.get(context.req.raw),
        },
      });

      if (anyRecorded) {
        clearDashboardSummaryCache(response.dateKey);
      }

      return context.json(response, 200);
    },
  )
  .post(
    "/manual",
    requireWriteScanPrefetch,
    zValidator("json", ManualAttendanceInputSchema, (result, context) => {
      if (!result.success) {
        const firstIssue = result.error.issues[0];
        const message = formatValidationMessage(result.error.issues);
        if (firstIssue?.path[0] === "nisn") {
          return context.json(
            {
              code: "INVALID_NISN" as const,
              message,
            },
            400,
          );
        }
        return context.json({ message }, 400);
      }
    }),
    async (context) => {
      const prefetched = context.get("scanPrefetch");
      if (!prefetched) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await recordDailyArrival({
        firestore: prefetched.firestore,
        actor: authStaff,
        nisn: input.nisn,
        source: "manual",
        reason: null,
        reasonCode: input.reasonCode,
        reasonNote: input.reasonNote ?? null,
        arrivalTime: input.arrivalTime,
        prefetched: {
          settings: prefetched.settings,
          clock: prefetched.clock,
          schoolDaySnap: prefetched.schoolDaySnap,
          scheduleSources: scanScheduleSourcesMap.get(context.req.raw),
        },
      });

      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }

      if (outcome.kind === "recorded") {
        clearDashboardSummaryCache(outcome.payload.entry.dateKey);
      }

      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .get(
    "/",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceListAccess,
    zValidator("query", AttendanceListQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const settings = await loadSchoolSettings(firestore);
      const clock = resolveSchoolClock(new Date(), settings.timezone);
      const query = context.req.valid("query");
      const dateKey = query.dateKey ?? clock.dateKey;
      const authStaff = context.get("authStaff");
      const assignments = authStaff.roles.includes("homeroom_teacher")
        ? await loadStaffHomeroomAssignments(firestore, settings.academicYear, authStaff.uid)
        : [];

      const outcome = await listAttendanceForViewer({
        firestore,
        staff: authStaff,
        assignments,
        academicYear: settings.academicYear,
        effectiveDays: settings.effectiveDays,
        todayDateKey: clock.dateKey,
        nowTimeHHmm: clock.timeHHmm,
        dateKey,
        query,
      });

      if (!outcome.ok) {
        if (outcome.status === 403) {
          return context.json(
            {
              code: "FORBIDDEN" as const,
              message: outcome.message,
            },
            403,
          );
        }
        return context.json({ message: outcome.message }, 400);
      }

      return context.json(outcome.response, 200);
    },
  )
  .post(
    "/:date/absences",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceCorrectionAccess,
    zValidator("json", AttendanceBulkAbsenceInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const dateParam = context.req.param("date");
      const parsedDate = DateKeySchema.safeParse(dateParam);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal absensi tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await recordBulkAbsenceForUnrecordedStudents({
        firestore,
        actor: authStaff,
        dateKey: parsedDate.data,
        studentIds: input.studentIds,
        status: input.status,
        reason: input.reason,
        now: new Date(),
      });

      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }

      if (outcome.payload.recorded.length > 0) {
        await invalidateAttendanceSummary(firestore, parsedDate.data);
      }

      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .post(
    "/:date/:studentId/manual/cancel",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceScanRole,
    zValidator("json", CancelManualArrivalInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const dateParam = context.req.param("date");
      const studentId = context.req.param("studentId")?.trim() ?? "";
      const parsedDate = DateKeySchema.safeParse(dateParam);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal absensi tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }
      if (!studentId) {
        return context.json(
          { code: "NOT_FOUND" as const, message: "Catatan kehadiran tidak ditemukan." },
          404,
        );
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await cancelManualArrival({
        firestore,
        actor: authStaff,
        dateKey: parsedDate.data,
        studentId,
        reason: input.reason,
        now: new Date(),
      });
      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }
      await invalidateAttendanceSummary(firestore, parsedDate.data);
      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .delete(
    "/:date/:studentId/correction",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceCorrectionAccess,
    zValidator("json", DeleteCorrectionInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const dateParam = context.req.param("date");
      const studentId = context.req.param("studentId")?.trim() ?? "";
      const parsedDate = DateKeySchema.safeParse(dateParam);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal absensi tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }
      if (!studentId) {
        return context.json(
          { code: "NOT_FOUND" as const, message: "Catatan kehadiran tidak ditemukan." },
          404,
        );
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await deleteAttendanceCorrection({
        firestore,
        actor: authStaff,
        dateKey: parsedDate.data,
        studentId,
        reason: input.reason,
        now: new Date(),
      });
      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }
      await invalidateAttendanceSummary(firestore, parsedDate.data);
      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .post(
    "/:date/:studentId/absence",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceCorrectionAccess,
    zValidator("json", AttendanceAbsenceInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const dateParam = context.req.param("date");
      const studentId = context.req.param("studentId")?.trim() ?? "";
      const parsedDate = DateKeySchema.safeParse(dateParam);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal absensi tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }
      if (!studentId) {
        return context.json(
          {
            code: "NOT_FOUND" as const,
            message: "Data siswa tidak ditemukan.",
          },
          404,
        );
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await recordAbsenceForUnrecordedStudent({
        firestore,
        actor: authStaff,
        dateKey: parsedDate.data,
        studentId,
        status: input.status,
        reason: input.reason,
        now: new Date(),
      });

      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }

      await invalidateAttendanceSummary(firestore, parsedDate.data);
      return context.json(outcome.payload, outcome.httpStatus);
    },
  )
  .patch(
    "/:date/:studentId",
    requireAuth,
    rejectWritesDuringRestore,
    requireAttendanceCorrectionAccess,
    zValidator("json", AttendanceCorrectionInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }

      const dateParam = context.req.param("date");
      const studentId = context.req.param("studentId")?.trim() ?? "";
      const parsedDate = DateKeySchema.safeParse(dateParam);
      if (!parsedDate.success) {
        return context.json(
          {
            code: "INVALID_DATE" as const,
            message: "Tanggal absensi tidak valid. Gunakan format YYYY-MM-DD.",
          },
          400,
        );
      }
      if (!studentId) {
        return context.json(
          {
            code: "NOT_FOUND" as const,
            message: "Catatan absensi siswa pada tanggal ini tidak ditemukan.",
          },
          404,
        );
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await correctAttendanceEntry({
        firestore,
        actor: authStaff,
        dateKey: parsedDate.data,
        studentId,
        status: input.status,
        reasonCode: input.reasonCode,
        reasonNote: input.reasonNote ?? null,
        now: new Date(),
      });

      if (outcome.kind === "rejected") {
        return context.json(outcome.error, outcome.httpStatus);
      }

      await invalidateAttendanceSummary(firestore, parsedDate.data);
      return context.json(outcome.payload, outcome.httpStatus);
    },
  );
