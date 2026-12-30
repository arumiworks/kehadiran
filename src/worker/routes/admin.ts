import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import {
  getSchoolDayScope,
  getScopedHolidays,
  hydrateSchoolDayEntry,
  ImportHolidaysInputSchema,
  listDateKeysInclusive,
  resolveAcademicYearDateRange,
  type SchoolDayEntry,
  type ScopedHolidayItem,
} from "../../shared/calendar.ts";
import { normalizeClassId, normalizeEmail, normalizeUsername } from "../../shared/domain.ts";
import { ActivityLogQuerySchema, AttachmentAccessLogQuerySchema } from "../../shared/logs.ts";
import {
  CreateAnnouncementInputSchema,
  CreateSubjectInputSchema,
  UpdateAnnouncementInputSchema,
  UpdateSubjectInputSchema,
  UpsertClassScheduleInputSchema,
} from "../../shared/public-info.ts";
import {
  CreateSpecialScheduleInputSchema,
  CreateWeeklyScheduleInputSchema,
  hydrateSpecialScheduleRecord,
  type SpecialScheduleRecord,
  UpdateSpecialScheduleInputSchema,
  type WeeklyScheduleVersion,
} from "../../shared/schedule.ts";
import {
  CreateSchoolYearInputSchema,
  CreateStaffInputSchema,
  DateKeySchema,
  DEFAULT_PRIVACY_NOTICE_TEXT,
  makeSchoolYearDocId,
  type SchoolSettings,
  type SchoolYearRecord,
  SchoolYearRecordSchema,
  schoolYearsOverlap,
  UpdateSchoolSettingsSchema,
  UpdateSchoolYearInputSchema,
  UpdateStaffInputSchema,
  UpsertHolidayInputSchema,
} from "../../shared/schemas.ts";
import { listActivityLogs, listAttachmentAccessLogs } from "../lib/admin-logs.ts";
import {
  clearDashboardSummaryCache,
  invalidateAttendanceSummary,
} from "../lib/attendance-summary.ts";
import {
  createWorkerFirestore,
  requireAuth,
  requireRole,
  type StoredStaffDoc,
  toStaffProfile,
  type WorkerAppEnv,
} from "../lib/auth.ts";
import { inspectWorkerEnv } from "../lib/env.ts";
import { internalStaffAuthEmail, upsertIdentityToolkitUser } from "../lib/firebase-auth.ts";
import { FirestoreConflictError } from "../lib/firestore.ts";
import {
  createAnnouncement,
  createSubject,
  deleteAnnouncement,
  deleteSubject,
  loadAnnouncements,
  loadSubjects,
  updateAnnouncement,
  updateSubject,
  upsertClassSchedule,
} from "../lib/public-info-store.ts";
import { buildR2Key, getCacheControlForPrefix } from "../lib/r2.ts";
import { rejectWritesDuringRestore } from "../lib/restore-lock.ts";
import {
  buildKalenderImportPlan,
  countExistingAttendanceInDates,
  loadAllSchoolDays,
  loadSchoolDaysByGroupId,
  loadSchoolDaysInRange,
} from "../lib/school-calendar.ts";
import {
  formatSchoolDateKey,
  hydrateSchoolSettings,
  hydrateSchoolYearRecord,
  loadActiveHomeroomAssignments,
  loadSchoolSettings,
  loadSchoolYears,
} from "../lib/school-data.ts";
import {
  invalidateSummariesUpToToday,
  listDatesUpToTodayBounded,
  loadEffectiveScheduleForDate,
  loadSpecialSchedules,
  loadWeeklySchedules,
  recalculateArrivalStatusesForDate,
  writeScheduleActivityLog,
} from "../lib/school-schedule.ts";
import { loadClassesForAcademicYear } from "../lib/student-store.ts";

const ALLOWED_SCHOOL_ASSET_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);
const MAX_SCHOOL_ASSET_BYTES = 2 * 1024 * 1024;

function formatValidationMessage(issues: ReadonlyArray<{ message?: string }>): string {
  return issues[0]?.message || "Data yang dikirim tidak valid.";
}

function makeAssignmentDocId(academicYear: string, staffUid: string, classId: string): string {
  return `${academicYear.replace("/", "-")}_${classId}_${staffUid.slice(0, 8)}`;
}

function normalizeOptionalSettingText(
  incoming: string | null | undefined,
  fallback: string | null | undefined,
): string | null {
  if (incoming === undefined) {
    return fallback && fallback.trim().length > 0 ? fallback.trim() : null;
  }
  if (incoming === null) {
    return null;
  }
  const trimmed = incoming.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export const adminRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth, requireRole("admin"))
  .use("*", rejectWritesDuringRestore)
  .get("/settings", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const settings = await loadSchoolSettings(firestore);
    return context.json({ settings });
  })
  .put(
    "/settings",
    zValidator("json", UpdateSchoolSettingsSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const current = await loadSchoolSettings(firestore);
      const input = context.req.valid("json");
      const uniqueEffectiveDays = Array.from(new Set(input.effectiveDays));

      const updated: SchoolSettings = {
        schoolName: input.schoolName,
        timezone: input.timezone,
        lateThresholdTime: input.lateThresholdTime,
        effectiveDays: uniqueEffectiveDays,
        academicYear: input.academicYear,
        logoLandscapeKey:
          input.logoLandscapeKey !== undefined ? input.logoLandscapeKey : current.logoLandscapeKey,
        logoSquareKey:
          input.logoSquareKey !== undefined ? input.logoSquareKey : current.logoSquareKey,
        schoolAddress: normalizeOptionalSettingText(input.schoolAddress, current.schoolAddress),
        schoolCity: normalizeOptionalSettingText(input.schoolCity, current.schoolCity),
        activeSchoolYearId: normalizeOptionalSettingText(
          input.activeSchoolYearId,
          current.activeSchoolYearId,
        ),
        privacyNoticeText:
          normalizeOptionalSettingText(input.privacyNoticeText, current.privacyNoticeText) ??
          DEFAULT_PRIVACY_NOTICE_TEXT,
        retentionPolicyStatus: "hold_until_policy",
        publicRecapEnabled:
          input.publicRecapEnabled !== undefined
            ? input.publicRecapEnabled
            : (current.publicRecapEnabled ?? true),
        waEnabled: input.waEnabled !== undefined ? input.waEnabled : (current.waEnabled ?? false),
        waDelayMinutes:
          input.waDelayMinutes !== undefined
            ? input.waDelayMinutes
            : (current.waDelayMinutes ?? 60),
        waArrivalFloorPercent:
          input.waArrivalFloorPercent !== undefined
            ? input.waArrivalFloorPercent
            : (current.waArrivalFloorPercent ?? 50),
      };

      await firestore.setDocument("settings/school", updated as unknown as Record<string, unknown>);
      clearDashboardSummaryCache();
      return context.json({ settings: updated });
    },
  )
  .get("/school-years", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const schoolYears = await loadSchoolYears(firestore);
    return context.json({ schoolYears });
  })
  .post(
    "/school-years",
    zValidator("json", CreateSchoolYearInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const input = context.req.valid("json");
      const id = makeSchoolYearDocId(input.name);
      const existingList = await loadSchoolYears(firestore);

      const duplicate = existingList.find(
        (item) =>
          item.id === id || item.name.trim().toLowerCase() === input.name.trim().toLowerCase(),
      );
      if (duplicate) {
        return context.json({ message: "Tahun ajaran dengan nama ini sudah terdaftar." }, 409);
      }

      const overlapping = existingList.find((item) => schoolYearsOverlap(input, item));
      if (overlapping) {
        return context.json(
          { message: `Rentang tanggal bertabrakan dengan tahun ajaran ${overlapping.name}.` },
          409,
        );
      }

      const nowIso = new Date().toISOString();
      const record: SchoolYearRecord = {
        id,
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        oddSemesterStart: input.oddSemesterStart,
        oddSemesterEnd: input.oddSemesterEnd,
        evenSemesterStart: input.evenSemesterStart,
        evenSemesterEnd: input.evenSemesterEnd,
        isActive: Boolean(input.isActive),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await firestore.runTransaction(async (tx) => {
          const existingDoc = await tx.get(`schoolYears/${id}`);
          if (existingDoc.exists) {
            throw new FirestoreConflictError("Tahun ajaran dengan nama ini sudah terdaftar.");
          }

          const schoolSnap = record.isActive
            ? await tx.get<Partial<SchoolSettings>>("settings/school")
            : null;

          tx.create(`schoolYears/${id}`, record as unknown as Record<string, unknown>);

          if (record.isActive) {
            for (const other of existingList) {
              if (other.isActive && other.id !== id) {
                tx.update(`schoolYears/${other.id}`, {
                  isActive: false,
                  updatedAt: nowIso,
                });
              }
            }

            const hydrated = hydrateSchoolSettings(schoolSnap ?? { exists: false, data: null });
            tx.set("settings/school", {
              ...hydrated,
              academicYear: record.name,
              activeSchoolYearId: record.id,
              retentionPolicyStatus: "hold_until_policy",
            });
          }
        });
      } catch (error) {
        if (error instanceof FirestoreConflictError) {
          return context.json({ message: error.message }, 409);
        }
        throw error;
      }

      if (record.isActive) {
        clearDashboardSummaryCache();
      }

      return context.json({ schoolYear: record }, 201);
    },
  )
  .patch(
    "/school-years/:id",
    zValidator("json", UpdateSchoolYearInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const id = context.req.param("id").trim();
      const existingSnap = await firestore.getDocument<Partial<SchoolYearRecord>>(
        `schoolYears/${id}`,
      );
      if (!existingSnap.exists || !existingSnap.data) {
        return context.json({ message: "Tahun ajaran tidak ditemukan." }, 404);
      }

      const existing = hydrateSchoolYearRecord(id, existingSnap.data);
      if (!existing) {
        return context.json({ message: "Tahun ajaran tidak ditemukan." }, 404);
      }

      const input = context.req.valid("json");
      const nowIso = new Date().toISOString();
      const mergedCandidate = {
        id: existing.id,
        name: input.name ?? existing.name,
        startDate: input.startDate ?? existing.startDate,
        endDate: input.endDate ?? existing.endDate,
        oddSemesterStart: input.oddSemesterStart ?? existing.oddSemesterStart,
        oddSemesterEnd: input.oddSemesterEnd ?? existing.oddSemesterEnd,
        evenSemesterStart: input.evenSemesterStart ?? existing.evenSemesterStart,
        evenSemesterEnd: input.evenSemesterEnd ?? existing.evenSemesterEnd,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        createdAt: existing.createdAt,
        updatedAt: nowIso,
      };

      const parsed = SchoolYearRecordSchema.safeParse(mergedCandidate);
      if (!parsed.success) {
        return context.json({ message: formatValidationMessage(parsed.error.issues) }, 400);
      }

      const updated = parsed.data;
      const existingList = await loadSchoolYears(firestore);
      const others = existingList.filter((item) => item.id !== existing.id);

      const duplicate = others.find(
        (item) =>
          item.name.trim().toLowerCase() === updated.name.trim().toLowerCase() ||
          makeSchoolYearDocId(item.name) === makeSchoolYearDocId(updated.name),
      );
      if (duplicate) {
        return context.json({ message: "Tahun ajaran dengan nama ini sudah terdaftar." }, 409);
      }

      const overlapping = others.find((item) => schoolYearsOverlap(updated, item));
      if (overlapping) {
        return context.json(
          { message: `Rentang tanggal bertabrakan dengan tahun ajaran ${overlapping.name}.` },
          409,
        );
      }

      const needsSettingsRead = updated.isActive || existing.isActive;
      await firestore.runTransaction(async (tx) => {
        const schoolSnap = needsSettingsRead
          ? await tx.get<Partial<SchoolSettings>>("settings/school")
          : null;

        tx.set(`schoolYears/${updated.id}`, updated as unknown as Record<string, unknown>);

        if (updated.isActive) {
          for (const other of others) {
            if (other.isActive) {
              tx.update(`schoolYears/${other.id}`, {
                isActive: false,
                updatedAt: nowIso,
              });
            }
          }

          const hydrated = hydrateSchoolSettings(schoolSnap ?? { exists: false, data: null });
          tx.set("settings/school", {
            ...hydrated,
            academicYear: updated.name,
            activeSchoolYearId: updated.id,
            retentionPolicyStatus: "hold_until_policy",
          });
        } else if (existing.isActive) {
          const hydrated = hydrateSchoolSettings(schoolSnap ?? { exists: false, data: null });
          if (hydrated.activeSchoolYearId === updated.id) {
            tx.set("settings/school", {
              ...hydrated,
              activeSchoolYearId: null,
              retentionPolicyStatus: "hold_until_policy",
            });
          }
        }
      });

      if (updated.isActive) {
        clearDashboardSummaryCache();
      }

      return context.json({ schoolYear: updated }, 200);
    },
  )
  .get("/schedules/weekly", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const weeklySchedules = await loadWeeklySchedules(firestore);
    return context.json({ weeklySchedules }, 200);
  })
  .post(
    "/schedules/weekly",
    zValidator("json", CreateWeeklyScheduleInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const nowIso = new Date().toISOString();
      const id = `weekly-${input.effectiveFrom}-${crypto.randomUUID().slice(0, 6)}`;
      const weeklySchedule: WeeklyScheduleVersion = {
        id,
        effectiveFrom: input.effectiveFrom,
        days: input.days,
        note: input.note && input.note.length > 0 ? input.note : null,
        createdBy: authStaff.uid,
        createdAt: nowIso,
      };

      await firestore.setDocument(
        `weeklySchedules/${id}`,
        weeklySchedule as unknown as Record<string, unknown>,
      );

      const settings = await loadSchoolSettings(firestore);
      const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
      if (input.effectiveFrom <= todayDateKey) {
        const affectedDates = listDatesUpToTodayBounded(
          input.effectiveFrom,
          todayDateKey,
          todayDateKey,
        );
        await invalidateSummariesUpToToday(firestore, affectedDates, todayDateKey);
        const effectiveToday = await loadEffectiveScheduleForDate(firestore, {
          dateKey: todayDateKey,
          todayDateKey,
          settings,
        });
        if (effectiveToday.scheduleSource === "weekly") {
          await recalculateArrivalStatusesForDate(firestore, todayDateKey, effectiveToday);
        }
      }

      await writeScheduleActivityLog(firestore, {
        action: "weekly_schedule_created",
        actorUid: authStaff.uid,
        targetType: "weeklySchedule",
        targetId: id,
        metadata: {
          effectiveFrom: weeklySchedule.effectiveFrom,
          note: weeklySchedule.note,
        },
      });

      return context.json({ weeklySchedule }, 201);
    },
  )
  .get("/schedules/special", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const specialSchedules = await loadSpecialSchedules(firestore);
    return context.json({ specialSchedules }, 200);
  })
  .post(
    "/schedules/special",
    zValidator("json", CreateSpecialScheduleInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const nowIso = new Date().toISOString();
      const id = `special-${input.startDate}-${crypto.randomUUID().slice(0, 6)}`;
      const specialSchedule: SpecialScheduleRecord = {
        id,
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        openScanTime: input.openScanTime,
        arrivalStartTime: input.arrivalStartTime,
        lateToleranceMinutes: input.lateToleranceMinutes,
        closeScanTime: input.closeScanTime,
        opensNonSchoolDays: Boolean(input.opensNonSchoolDays),
        createdBy: authStaff.uid,
        updatedAt: nowIso,
      };

      await firestore.setDocument(
        `specialSchedules/${id}`,
        specialSchedule as unknown as Record<string, unknown>,
      );

      const settings = await loadSchoolSettings(firestore);
      const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
      const affectedDates = listDatesUpToTodayBounded(input.startDate, input.endDate, todayDateKey);
      await invalidateSummariesUpToToday(firestore, affectedDates, todayDateKey);

      if (input.startDate <= todayDateKey && todayDateKey <= input.endDate) {
        const effectiveToday = await loadEffectiveScheduleForDate(firestore, {
          dateKey: todayDateKey,
          todayDateKey,
          settings,
        });
        if (effectiveToday.scheduleSource === "special") {
          await recalculateArrivalStatusesForDate(firestore, todayDateKey, effectiveToday);
        }
      }

      await writeScheduleActivityLog(firestore, {
        action: "special_schedule_created",
        actorUid: authStaff.uid,
        targetType: "specialSchedule",
        targetId: id,
        metadata: {
          name: specialSchedule.name,
          startDate: specialSchedule.startDate,
          endDate: specialSchedule.endDate,
          opensNonSchoolDays: specialSchedule.opensNonSchoolDays,
        },
      });

      return context.json({ specialSchedule }, 201);
    },
  )
  .patch(
    "/schedules/special/:id",
    zValidator("json", UpdateSpecialScheduleInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const id = context.req.param("id").trim();
      const existingSnap = await firestore.getDocument<Record<string, unknown>>(
        `specialSchedules/${id}`,
      );
      if (!existingSnap.exists || !existingSnap.data) {
        return context.json({ message: "Jadwal khusus tidak ditemukan." }, 404);
      }
      const existing = hydrateSpecialScheduleRecord(id, existingSnap.data);
      if (!existing) {
        return context.json({ message: "Jadwal khusus tidak ditemukan." }, 404);
      }

      const input = context.req.valid("json");
      const mergedCandidate = {
        name: input.name ?? existing.name,
        startDate: input.startDate ?? existing.startDate,
        endDate: input.endDate ?? existing.endDate,
        openScanTime: input.openScanTime ?? existing.openScanTime,
        arrivalStartTime: input.arrivalStartTime ?? existing.arrivalStartTime,
        lateToleranceMinutes: input.lateToleranceMinutes ?? existing.lateToleranceMinutes,
        closeScanTime: input.closeScanTime ?? existing.closeScanTime,
        opensNonSchoolDays:
          input.opensNonSchoolDays !== undefined
            ? input.opensNonSchoolDays
            : existing.opensNonSchoolDays,
      };

      const parsed = CreateSpecialScheduleInputSchema.safeParse(mergedCandidate);
      if (!parsed.success) {
        return context.json({ message: formatValidationMessage(parsed.error.issues) }, 400);
      }

      const authStaff = context.get("authStaff");
      const specialSchedule: SpecialScheduleRecord = {
        id: existing.id,
        ...parsed.data,
        createdBy: existing.createdBy,
        updatedAt: new Date().toISOString(),
      };

      await firestore.setDocument(
        `specialSchedules/${id}`,
        specialSchedule as unknown as Record<string, unknown>,
      );

      const settings = await loadSchoolSettings(firestore);
      const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
      const affectedDates = [
        ...listDatesUpToTodayBounded(existing.startDate, existing.endDate, todayDateKey),
        ...listDatesUpToTodayBounded(
          specialSchedule.startDate,
          specialSchedule.endDate,
          todayDateKey,
        ),
      ];
      await invalidateSummariesUpToToday(firestore, affectedDates, todayDateKey);

      const coversToday =
        (existing.startDate <= todayDateKey && todayDateKey <= existing.endDate) ||
        (specialSchedule.startDate <= todayDateKey && todayDateKey <= specialSchedule.endDate);
      if (coversToday) {
        const effectiveToday = await loadEffectiveScheduleForDate(firestore, {
          dateKey: todayDateKey,
          todayDateKey,
          settings,
        });
        await recalculateArrivalStatusesForDate(firestore, todayDateKey, effectiveToday);
      }

      await writeScheduleActivityLog(firestore, {
        action: "special_schedule_updated",
        actorUid: authStaff.uid,
        targetType: "specialSchedule",
        targetId: id,
        metadata: {
          name: specialSchedule.name,
          startDate: specialSchedule.startDate,
          endDate: specialSchedule.endDate,
          opensNonSchoolDays: specialSchedule.opensNonSchoolDays,
        },
      });

      return context.json({ specialSchedule }, 200);
    },
  )
  .delete("/schedules/special/:id", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const id = context.req.param("id").trim();
    const existingSnap = await firestore.getDocument<Record<string, unknown>>(
      `specialSchedules/${id}`,
    );
    if (!existingSnap.exists || !existingSnap.data) {
      return context.json({ message: "Jadwal khusus tidak ditemukan." }, 404);
    }
    const existing = hydrateSpecialScheduleRecord(id, existingSnap.data);
    if (!existing) {
      return context.json({ message: "Jadwal khusus tidak ditemukan." }, 404);
    }

    await firestore.deleteDocument(`specialSchedules/${id}`);

    const authStaff = context.get("authStaff");
    const settings = await loadSchoolSettings(firestore);
    const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
    const affectedDates = listDatesUpToTodayBounded(
      existing.startDate,
      existing.endDate,
      todayDateKey,
    );
    await invalidateSummariesUpToToday(firestore, affectedDates, todayDateKey);

    if (existing.startDate <= todayDateKey && todayDateKey <= existing.endDate) {
      const effectiveToday = await loadEffectiveScheduleForDate(firestore, {
        dateKey: todayDateKey,
        todayDateKey,
        settings,
      });
      await recalculateArrivalStatusesForDate(firestore, todayDateKey, effectiveToday);
    }

    await writeScheduleActivityLog(firestore, {
      action: "special_schedule_deleted",
      actorUid: authStaff.uid,
      targetType: "specialSchedule",
      targetId: id,
      metadata: {
        name: existing.name,
        startDate: existing.startDate,
        endDate: existing.endDate,
      },
    });

    return context.json({ ok: true as const, id }, 200);
  })
  .get("/holidays", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const academicYearParam = context.req.query("academicYear")?.trim();
    const kindParam = context.req.query("kind")?.trim();
    const scopeParam = context.req.query("scope")?.trim();
    const settings = await loadSchoolSettings(firestore);
    const activeAcademicYear = academicYearParam || settings.academicYear;
    const range = resolveAcademicYearDateRange(activeAcademicYear);

    const rows = academicYearParam
      ? Array.from((await loadSchoolDaysInRange(firestore, range.fromDate, range.toDate)).values())
      : await loadAllSchoolDays(firestore);

    const holidays = rows
      .filter((entry) => {
        if (scopeParam === "school") {
          if (!(entry.type === "holiday" && getSchoolDayScope(entry) === "school")) {
            return false;
          }
        } else if (scopeParam === "grade" || scopeParam === "class") {
          const matchingScoped = getScopedHolidays(entry).filter(
            (item) => item.scope === scopeParam,
          );
          if (matchingScoped.length === 0) {
            return false;
          }
          if (kindParam && kindParam !== "all") {
            return kindParam === "open"
              ? false
              : matchingScoped.some((item) => item.kind === kindParam);
          }
          return true;
        }

        if (!kindParam || kindParam === "all") {
          return true;
        }
        if (kindParam === "open") {
          return entry.type === "open";
        }
        return entry.type === "holiday" && entry.kind === kindParam;
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    return context.json({
      holidays,
      academicYear: activeAcademicYear,
      range,
    });
  })
  .post(
    "/holidays",
    zValidator("json", UpsertHolidayInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const startDate = input.startDate ?? input.date;
      const endDate = input.endDate ?? startDate;
      if (!startDate || !endDate) {
        return context.json({ message: "Pilih tanggal mulai." }, 400);
      }

      const dates = listDateKeysInclusive(startDate, endDate);
      const entryType = input.type ?? "holiday";
      const entryKind = input.kind ?? "school";
      const entryScope = entryType === "open" ? "school" : (input.scope ?? "school");
      const groupId = dates.length > 1 ? `manual-${crypto.randomUUID().slice(0, 8)}` : null;
      const nowIso = new Date().toISOString();

      const grades =
        entryType === "holiday" && entryScope === "grade"
          ? Array.from(new Set(input.grades ?? [])).sort((a, b) => a - b)
          : [];

      const resolvedClassIds: string[] = [];
      const resolvedClassNames: string[] = [];
      if (entryType === "holiday" && entryScope === "class") {
        const settings = await loadSchoolSettings(firestore);
        const classes = await loadClassesForAcademicYear(firestore, settings.academicYear);
        const classById = new Map(classes.map((cls) => [cls.id, cls]));
        const classByNormalizedName = new Map(
          classes.map((cls) => [normalizeClassId(cls.name), cls]),
        );
        const seenIds = new Set<string>();
        const seenNames = new Set<string>();
        for (const rawId of input.classIds ?? []) {
          const trimmed = rawId.trim();
          if (!trimmed) {
            continue;
          }
          const matched =
            classById.get(trimmed) ?? classByNormalizedName.get(normalizeClassId(trimmed)) ?? null;
          const canonicalId = matched ? matched.id : trimmed;
          if (!seenIds.has(canonicalId)) {
            seenIds.add(canonicalId);
            resolvedClassIds.push(canonicalId);
          }
          if (matched && !seenNames.has(matched.name)) {
            seenNames.add(matched.name);
            resolvedClassNames.push(matched.name);
          }
        }
      }

      const existingSnaps = await Promise.all(
        dates.map((date) => firestore.getDocument<Record<string, unknown>>(`schoolDays/${date}`)),
      );

      const saved: SchoolDayEntry[] = [];
      for (let index = 0; index < dates.length; index += 1) {
        const date = dates[index];
        if (!date) {
          continue;
        }
        const snap = existingSnaps[index];
        const existing = snap?.exists && snap.data ? hydrateSchoolDayEntry(date, snap.data) : null;
        const existingScoped = existing ? getScopedHolidays(existing) : [];

        if (entryType === "open") {
          saved.push({
            date,
            name: input.name,
            type: "open",
            kind: entryKind,
            source: "manual",
            groupId,
            customized: true,
            scope: "school",
            ...(existingScoped.length > 0 ? { scopedHolidays: existingScoped } : {}),
            updatedAt: nowIso,
            updatedBy: authStaff.uid,
          });
          continue;
        }

        if (entryScope === "school") {
          saved.push({
            date,
            name: input.name,
            type: "holiday",
            kind: entryKind,
            source: "manual",
            groupId,
            customized: true,
            scope: "school",
            updatedAt: nowIso,
            updatedBy: authStaff.uid,
          });
          continue;
        }

        const scopedItem: ScopedHolidayItem = {
          id: `scoped-${crypto.randomUUID().slice(0, 8)}`,
          name: input.name,
          kind: entryKind,
          scope: entryScope,
          ...(entryScope === "grade" && grades.length > 0 ? { grades } : {}),
          ...(entryScope === "class" && resolvedClassIds.length > 0
            ? { classIds: resolvedClassIds }
            : {}),
          ...(entryScope === "class" && resolvedClassNames.length > 0
            ? { classNames: resolvedClassNames }
            : {}),
          groupId,
          source: "manual",
          updatedAt: nowIso,
          updatedBy: authStaff.uid,
        };
        const nextScoped = [...existingScoped, scopedItem];
        const existingIsSchoolWide =
          existing !== null &&
          (existing.type === "open" ||
            (existing.type === "holiday" && getSchoolDayScope(existing) === "school"));

        if (existingIsSchoolWide && existing) {
          saved.push({
            date,
            name: existing.name,
            type: existing.type,
            kind: existing.kind,
            source: existing.source,
            groupId: existing.groupId,
            customized: true,
            scope: "school",
            scopedHolidays: nextScoped,
            updatedAt: nowIso,
            updatedBy: authStaff.uid,
          });
        } else {
          saved.push({
            date,
            name: input.name,
            type: "holiday",
            kind: entryKind,
            source: "manual",
            groupId,
            customized: true,
            scope: entryScope,
            ...(entryScope === "grade" && grades.length > 0 ? { grades } : {}),
            ...(entryScope === "class" && resolvedClassIds.length > 0
              ? { classIds: resolvedClassIds }
              : {}),
            ...(entryScope === "class" && resolvedClassNames.length > 0
              ? { classNames: resolvedClassNames }
              : {}),
            scopedHolidays: nextScoped,
            updatedAt: nowIso,
            updatedBy: authStaff.uid,
          });
        }
      }

      await Promise.all(
        saved.map((holiday) =>
          firestore.setDocument(
            `schoolDays/${holiday.date}`,
            holiday as unknown as Record<string, unknown>,
          ),
        ),
      );
      await Promise.all(dates.map((date) => invalidateAttendanceSummary(firestore, date)));

      await writeScheduleActivityLog(firestore, {
        action: entryType === "open" ? "school_day_forced_open" : "holiday_created",
        actorUid: authStaff.uid,
        targetType: "schoolDay",
        targetId: startDate,
        metadata: {
          startDate,
          endDate,
          name: input.name,
          type: entryType,
          kind: entryKind,
          scope: entryScope,
          ...(grades.length > 0 ? { grades } : {}),
          ...(resolvedClassIds.length > 0 ? { classIds: resolvedClassIds } : {}),
        },
      });

      let existingAttendanceCount = 0;
      let affectedAttendanceDates: string[] = [];
      if (entryType === "holiday") {
        const counted = await countExistingAttendanceInDates(firestore, dates);
        existingAttendanceCount = counted.total;
        affectedAttendanceDates = counted.affectedDates;
      }

      const firstHoliday = saved[0];
      if (!firstHoliday) {
        return context.json({ message: "Pilih tanggal mulai." }, 400);
      }

      return context.json(
        {
          holiday: firstHoliday,
          holidays: saved,
          existingAttendanceCount,
          affectedAttendanceDates,
        },
        201,
      );
    },
  )
  .post(
    "/holidays/import",
    zValidator("json", ImportHolidaysInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const settings = await loadSchoolSettings(firestore);
      const academicYear = input.academicYear ?? settings.academicYear;
      const existingList = await loadAllSchoolDays(firestore);
      const existingDays = new Map(existingList.map((entry) => [entry.date, entry]));

      const plan = buildKalenderImportPlan({
        academicYear,
        effectiveDays: settings.effectiveDays,
        existingDays,
      });

      if (input.preview !== false) {
        return context.json(plan.preview, 200);
      }

      const requestedDates = input.includeDates
        ? Array.from(new Set(input.includeDates))
        : [
            ...plan.preview.toAdd,
            ...plan.preview.alreadyPresent,
            ...plan.preview.adminModified,
          ].map((item) => item.date);

      const nowIso = new Date().toISOString();
      const toWrite: SchoolDayEntry[] = [];
      let skippedExistingCount = 0;
      let skippedAdminModifiedCount = 0;

      for (const date of requestedDates.sort()) {
        if (plan.adminModifiedDates.has(date)) {
          skippedAdminModifiedCount += 1;
          continue;
        }
        if (plan.alreadyPresentDates.has(date)) {
          skippedExistingCount += 1;
          continue;
        }
        const candidate = plan.allNewCandidatesByDate.get(date);
        if (!candidate) {
          continue;
        }
        toWrite.push({
          date,
          name: candidate.name,
          type: "holiday",
          kind: candidate.kind,
          scope: "school",
          source: "kalender",
          groupId: candidate.groupKey,
          updatedAt: nowIso,
          updatedBy: authStaff.uid,
        });
      }

      await Promise.all(
        toWrite.map((entry) =>
          firestore.setDocument(
            `schoolDays/${entry.date}`,
            entry as unknown as Record<string, unknown>,
          ),
        ),
      );
      if (toWrite.length > 0) {
        await Promise.all(
          toWrite.map((entry) => invalidateAttendanceSummary(firestore, entry.date)),
        );
      }

      const counted =
        toWrite.length > 0
          ? await countExistingAttendanceInDates(
              firestore,
              toWrite.map((entry) => entry.date),
            )
          : { total: 0, affectedDates: [] };

      return context.json(
        {
          addedCount: toWrite.length,
          skippedExistingCount,
          skippedAdminModifiedCount,
          existingAttendanceCount: counted.total,
          affectedAttendanceDates: counted.affectedDates,
          holidays: toWrite,
        },
        200,
      );
    },
  )
  .delete(
    "/holidays/:date",
    zValidator(
      "query",
      z.object({
        group: z.string().optional(),
        scopedId: z.string().optional(),
      }),
    ),
    async (context) => {
      const rawDate = context.req.param("date");
      const parsedDate = DateKeySchema.safeParse(rawDate);
      if (!parsedDate.success) {
        return context.json({ message: "Format tanggal hari libur tidak valid." }, 400);
      }

      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const query = context.req.valid("query");
      const deleteGroup = query.group === "true";
      const scopedId = query.scopedId?.trim() || "";

      if (scopedId) {
        const targetSnap = await firestore.getDocument<Record<string, unknown>>(
          `schoolDays/${parsedDate.data}`,
        );
        if (!targetSnap.exists || !targetSnap.data) {
          return context.json({ message: "Data hari libur tidak ditemukan." }, 404);
        }
        const hydrated = hydrateSchoolDayEntry(parsedDate.data, targetSnap.data);
        const targetItem = getScopedHolidays(hydrated).find((item) => item.id === scopedId);
        if (!targetItem) {
          return context.json({ message: "Libur khusus yang dipilih tidak ditemukan." }, 404);
        }

        const removeByGroup = deleteGroup && Boolean(targetItem.groupId);
        const targetEntries = removeByGroup
          ? (await loadAllSchoolDays(firestore)).filter((entry) =>
              getScopedHolidays(entry).some((item) => item.groupId === targetItem.groupId),
            )
          : [hydrated];
        const nowIso = new Date().toISOString();
        const affectedDates: string[] = [];

        await Promise.all(
          targetEntries.map(async (entry) => {
            affectedDates.push(entry.date);
            const remaining = getScopedHolidays(entry).filter((item) =>
              removeByGroup ? item.groupId !== targetItem.groupId : item.id !== scopedId,
            );
            const isSchoolWide =
              entry.type === "open" ||
              (entry.type === "holiday" && getSchoolDayScope(entry) === "school");

            if (isSchoolWide) {
              const nextDoc: SchoolDayEntry = {
                date: entry.date,
                name: entry.name,
                type: entry.type,
                kind: entry.kind,
                source: entry.source,
                groupId: entry.groupId,
                ...(entry.customized ? { customized: true } : {}),
                scope: "school",
                ...(remaining.length > 0 ? { scopedHolidays: remaining } : {}),
                updatedAt: nowIso,
                updatedBy: authStaff.uid,
              };
              await firestore.setDocument(
                `schoolDays/${entry.date}`,
                nextDoc as unknown as Record<string, unknown>,
              );
              return;
            }

            const first = remaining[0];
            if (first) {
              const nextDoc: SchoolDayEntry = {
                date: entry.date,
                name: first.name,
                type: "holiday",
                kind: first.kind,
                source: first.source ?? entry.source,
                groupId: first.groupId ?? null,
                customized: true,
                scope: first.scope,
                ...(first.scope === "grade" && first.grades && first.grades.length > 0
                  ? { grades: first.grades }
                  : {}),
                ...(first.scope === "class" && first.classIds && first.classIds.length > 0
                  ? { classIds: first.classIds }
                  : {}),
                ...(first.scope === "class" && first.classNames && first.classNames.length > 0
                  ? { classNames: first.classNames }
                  : {}),
                scopedHolidays: remaining,
                updatedAt: nowIso,
                updatedBy: authStaff.uid,
              };
              await firestore.setDocument(
                `schoolDays/${entry.date}`,
                nextDoc as unknown as Record<string, unknown>,
              );
              return;
            }

            await firestore.deleteDocument(`schoolDays/${entry.date}`);
          }),
        );

        affectedDates.sort();
        await Promise.all(
          affectedDates.map((date) => invalidateAttendanceSummary(firestore, date)),
        );
        await writeScheduleActivityLog(firestore, {
          action: "scoped_holiday_deleted",
          actorUid: authStaff.uid,
          targetType: "schoolDay",
          targetId: parsedDate.data,
          metadata: {
            scopedId,
            deletedDates: affectedDates,
            group: removeByGroup,
          },
        });

        return context.json({
          ok: true as const,
          date: parsedDate.data,
          deletedDates: affectedDates,
          deletedCount: affectedDates.length,
        });
      }

      let deletedDates: string[] = [parsedDate.data];

      if (deleteGroup) {
        const targetSnap = await firestore.getDocument<Record<string, unknown>>(
          `schoolDays/${parsedDate.data}`,
        );
        if (targetSnap.exists && targetSnap.data) {
          const hydrated = hydrateSchoolDayEntry(parsedDate.data, targetSnap.data);
          if (hydrated.groupId) {
            const groupEntries = await loadSchoolDaysByGroupId(firestore, hydrated.groupId);
            if (groupEntries.length > 0) {
              deletedDates = groupEntries.map((item) => item.date);
            }
          }
        }
      }

      await Promise.all(deletedDates.map((date) => firestore.deleteDocument(`schoolDays/${date}`)));
      await Promise.all(deletedDates.map((date) => invalidateAttendanceSummary(firestore, date)));
      await writeScheduleActivityLog(firestore, {
        action: "holiday_deleted",
        actorUid: authStaff.uid,
        targetType: "schoolDay",
        targetId: parsedDate.data,
        metadata: { deletedDates, group: deleteGroup },
      });

      return context.json({
        ok: true as const,
        date: parsedDate.data,
        deletedDates,
        deletedCount: deletedDates.length,
      });
    },
  )
  .get("/staff", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const school = await loadSchoolSettings(firestore);
    const [staffRows, activeAssignments] = await Promise.all([
      firestore.runQuery<StoredStaffDoc>({ from: [{ collectionId: "staff" }] }),
      loadActiveHomeroomAssignments(firestore, school.academicYear),
    ]);

    const assignmentByStaffUid = new Map<string, string>();
    for (const assignment of activeAssignments) {
      if (!assignmentByStaffUid.has(assignment.staffUid)) {
        assignmentByStaffUid.set(assignment.staffUid, assignment.className);
      }
    }

    const collator = new Intl.Collator("id", { numeric: true, sensitivity: "base" });
    const staff = staffRows
      .map((row) =>
        toStaffProfile(
          {
            ...row.data,
            uid: row.data.uid ?? row.id,
          },
          assignmentByStaffUid.get(row.data.uid ?? row.id) ?? null,
        ),
      )
      .sort((a, b) => collator.compare(a.name, b.name));

    return context.json({ staff });
  })
  .post(
    "/staff",
    zValidator("json", CreateStaffInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const resolved = inspectWorkerEnv(context.env);
      const firestore = createWorkerFirestore(context.env);
      if (!firestore || !resolved.firebaseProjectId) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const input = context.req.valid("json");
      const username = normalizeUsername(input.username);
      const allowedGoogleEmail = input.allowedGoogleEmail
        ? normalizeEmail(input.allowedGoogleEmail)
        : null;
      const roles = Array.from(new Set(input.roles));
      const hasPassword = input.password.length > 0;
      const homeroomClassName =
        roles.includes("homeroom_teacher") && input.homeroomClassName.trim()
          ? input.homeroomClassName.trim()
          : null;

      // Periksa duplikasi sebelum membuat akun pada Identity Toolkit agar tidak ada akun yatim.
      const [existingUsername, existingEmail] = await Promise.all([
        firestore.getDocument(`staffUsernames/${username}`),
        allowedGoogleEmail
          ? firestore.getDocument(`staffGoogleEmails/${allowedGoogleEmail}`)
          : Promise.resolve({ exists: false, data: null }),
      ]);

      if (existingUsername.exists) {
        return context.json({ message: "Username sudah digunakan oleh staf lain." }, 409);
      }
      if (existingEmail.exists) {
        return context.json(
          { message: "Email Google tersebut sudah ditautkan ke akun staf lain." },
          409,
        );
      }

      const uid = crypto.randomUUID();
      const authEmail = internalStaffAuthEmail(uid);
      const nowIso = new Date().toISOString();

      if (hasPassword) {
        const accessToken = await firestore.getAccessToken();
        await upsertIdentityToolkitUser({
          projectId: resolved.firebaseProjectId,
          accessToken,
          uid,
          email: authEmail,
          password: input.password,
          disabled: !input.active,
          emulatorHost: resolved.firebaseAuthEmulatorHost,
        });
      }

      const school = await loadSchoolSettings(firestore);
      const todayKey = formatSchoolDateKey(new Date(), school.timezone);

      const staffDoc: StoredStaffDoc = {
        uid,
        name: input.name,
        username,
        nip: input.nip ?? null,
        allowedGoogleEmail,
        hasPassword,
        roles,
        active: input.active,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await firestore.runTransaction(async (tx) => {
          const usernameCheck = await tx.get(`staffUsernames/${username}`);
          if (usernameCheck.exists) {
            throw new FirestoreConflictError("Username sudah digunakan oleh staf lain.");
          }
          if (allowedGoogleEmail) {
            const emailCheck = await tx.get(`staffGoogleEmails/${allowedGoogleEmail}`);
            if (emailCheck.exists) {
              throw new FirestoreConflictError(
                "Email Google tersebut sudah ditautkan ke akun staf lain.",
              );
            }
          }

          tx.create(`staffUsernames/${username}`, {
            uid,
            authEmail,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          if (allowedGoogleEmail) {
            tx.create(`staffGoogleEmails/${allowedGoogleEmail}`, {
              uid,
              email: allowedGoogleEmail,
              updatedAt: nowIso,
            });
          }
          tx.create(`staff/${uid}`, staffDoc as unknown as Record<string, unknown>);

          if (homeroomClassName) {
            const classId = normalizeClassId(homeroomClassName);
            if (classId) {
              const assignmentId = makeAssignmentDocId(school.academicYear, uid, classId);
              tx.set(`classAssignments/${assignmentId}`, {
                id: assignmentId,
                staffUid: uid,
                classId,
                className: homeroomClassName,
                academicYear: school.academicYear,
                startDate: todayKey,
                endDate: null,
                active: true,
              });
            }
          }
        });
      } catch (error) {
        if (error instanceof FirestoreConflictError) {
          return context.json({ message: error.message }, 409);
        }
        throw error;
      }

      return context.json({ staff: toStaffProfile(staffDoc, homeroomClassName) }, 201);
    },
  )
  .patch(
    "/staff/:uid",
    zValidator("json", UpdateStaffInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const targetUid = context.req.param("uid");
      const resolved = inspectWorkerEnv(context.env);
      const firestore = createWorkerFirestore(context.env);
      if (!firestore || !resolved.firebaseProjectId) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const existingSnap = await firestore.getDocument<StoredStaffDoc>(`staff/${targetUid}`);
      if (!existingSnap.exists || !existingSnap.data) {
        return context.json({ message: "Akun staf tidak ditemukan." }, 404);
      }

      const current = existingSnap.data;
      const input = context.req.valid("json");

      const nextName = input.name ?? current.name;
      const nextUsername = input.username ? normalizeUsername(input.username) : current.username;
      const nextNip =
        input.nip !== undefined
          ? input.nip
          : typeof current.nip === "string" && current.nip.trim().length > 0
            ? current.nip.trim()
            : null;
      const nextAllowedEmail =
        input.allowedGoogleEmail !== undefined
          ? input.allowedGoogleEmail
            ? normalizeEmail(input.allowedGoogleEmail)
            : null
          : current.allowedGoogleEmail;
      const nextRoles = input.roles ? Array.from(new Set(input.roles)) : current.roles;
      const nextActive = input.active !== undefined ? input.active : current.active;
      const newPassword = input.password && input.password.length > 0 ? input.password : undefined;
      const nextHasPassword = Boolean(current.hasPassword || newPassword);

      if (!nextHasPassword && !nextAllowedEmail) {
        return context.json(
          {
            message:
              "Akun staf harus memiliki kata sandi atau email Google yang diizinkan agar tetap bisa masuk.",
          },
          400,
        );
      }

      if (targetUid === authStaff.uid && (!nextActive || !nextRoles.includes("admin"))) {
        return context.json(
          {
            message:
              "Admin tidak dapat menonaktifkan akun sendiri atau mencabut peran Admin miliknya sendiri.",
          },
          400,
        );
      }

      const usernameChanged = nextUsername !== current.username;
      const emailChanged = nextAllowedEmail !== current.allowedGoogleEmail;

      if (usernameChanged) {
        const usernameTaken = await firestore.getDocument(`staffUsernames/${nextUsername}`);
        if (usernameTaken.exists) {
          return context.json({ message: "Username baru sudah digunakan oleh staf lain." }, 409);
        }
      }

      if (emailChanged && nextAllowedEmail) {
        const emailTaken = await firestore.getDocument(`staffGoogleEmails/${nextAllowedEmail}`);
        if (emailTaken.exists) {
          return context.json(
            { message: "Email Google tersebut sudah ditautkan ke akun staf lain." },
            409,
          );
        }
      }

      const school = await loadSchoolSettings(firestore);
      const currentAssignments = await loadActiveHomeroomAssignments(
        firestore,
        school.academicYear,
        targetUid,
      );
      const requestedClassName =
        input.homeroomClassName !== undefined
          ? input.homeroomClassName.trim() || null
          : (currentAssignments[0]?.className ?? null);
      const nextHomeroomClassName = nextRoles.includes("homeroom_teacher")
        ? requestedClassName
        : null;

      if (newPassword || (current.hasPassword && nextActive !== current.active)) {
        const accessToken = await firestore.getAccessToken();
        await upsertIdentityToolkitUser({
          projectId: resolved.firebaseProjectId,
          accessToken,
          uid: targetUid,
          email: internalStaffAuthEmail(targetUid),
          password: newPassword,
          disabled: !nextActive,
          emulatorHost: resolved.firebaseAuthEmulatorHost,
        });
      }

      const nowIso = new Date().toISOString();
      const todayKey = formatSchoolDateKey(new Date(), school.timezone);
      const updatedDoc: StoredStaffDoc = {
        uid: targetUid,
        name: nextName,
        username: nextUsername,
        nip: nextNip,
        allowedGoogleEmail: nextAllowedEmail,
        hasPassword: nextHasPassword,
        roles: nextRoles,
        active: nextActive,
        createdAt: current.createdAt,
        updatedAt: nowIso,
      };

      try {
        await firestore.runTransaction(async (tx) => {
          if (usernameChanged) {
            const check = await tx.get(`staffUsernames/${nextUsername}`);
            if (check.exists) {
              throw new FirestoreConflictError("Username baru sudah digunakan oleh staf lain.");
            }
            tx.delete(`staffUsernames/${current.username}`);
            tx.create(`staffUsernames/${nextUsername}`, {
              uid: targetUid,
              authEmail: internalStaffAuthEmail(targetUid),
              createdAt: current.createdAt,
              updatedAt: nowIso,
            });
          }

          if (emailChanged) {
            if (nextAllowedEmail) {
              const check = await tx.get(`staffGoogleEmails/${nextAllowedEmail}`);
              if (check.exists) {
                throw new FirestoreConflictError(
                  "Email Google tersebut sudah ditautkan ke akun staf lain.",
                );
              }
            }
            if (current.allowedGoogleEmail) {
              tx.delete(`staffGoogleEmails/${current.allowedGoogleEmail}`);
            }
            if (nextAllowedEmail) {
              tx.create(`staffGoogleEmails/${nextAllowedEmail}`, {
                uid: targetUid,
                email: nextAllowedEmail,
                updatedAt: nowIso,
              });
            }
          }

          tx.update(`staff/${targetUid}`, {
            name: updatedDoc.name,
            username: updatedDoc.username,
            nip: updatedDoc.nip ?? null,
            allowedGoogleEmail: updatedDoc.allowedGoogleEmail,
            hasPassword: updatedDoc.hasPassword,
            roles: updatedDoc.roles,
            active: updatedDoc.active,
            updatedAt: updatedDoc.updatedAt,
          });

          const nextClassId = nextHomeroomClassName ? normalizeClassId(nextHomeroomClassName) : "";
          for (const existing of currentAssignments) {
            if (!nextClassId || existing.classId !== nextClassId) {
              tx.update(`classAssignments/${existing.id}`, {
                active: false,
                endDate: todayKey,
              });
            }
          }

          if (nextHomeroomClassName && nextClassId) {
            const matching = currentAssignments.find((item) => item.classId === nextClassId);
            if (!matching) {
              const assignmentId = makeAssignmentDocId(school.academicYear, targetUid, nextClassId);
              tx.set(`classAssignments/${assignmentId}`, {
                id: assignmentId,
                staffUid: targetUid,
                classId: nextClassId,
                className: nextHomeroomClassName,
                academicYear: school.academicYear,
                startDate: todayKey,
                endDate: null,
                active: true,
              });
            }
          }
        });
      } catch (error) {
        if (error instanceof FirestoreConflictError) {
          return context.json({ message: error.message }, 409);
        }
        throw error;
      }

      return context.json({
        staff: toStaffProfile(updatedDoc, nextHomeroomClassName),
      });
    },
  )
  .put("/assets/school/:filename", async (context) => {
    const storage = context.env.STORAGE;
    if (!storage) {
      return context.json({ message: "Penyimpanan Cloudflare R2 belum terikat." }, 503);
    }

    const filename = context.req.param("filename");
    let key: string;
    try {
      key = buildR2Key("schoolAssets", filename);
    } catch {
      return context.json({ message: "Nama berkas aset sekolah tidak valid." }, 400);
    }

    const contentTypeHeader = context.req.header("content-type")?.split(";")[0]?.trim() ?? "";
    if (!ALLOWED_SCHOOL_ASSET_TYPES.has(contentTypeHeader)) {
      return context.json({ message: "Format berkas harus PNG, JPEG, WebP, atau SVG." }, 400);
    }

    const bodyBuffer = await context.req.arrayBuffer();
    if (bodyBuffer.byteLength === 0) {
      return context.json({ message: "Berkas aset sekolah tidak boleh kosong." }, 400);
    }
    if (bodyBuffer.byteLength > MAX_SCHOOL_ASSET_BYTES) {
      return context.json({ message: "Ukuran berkas maksimal 2 MB." }, 413);
    }

    await storage.put(key, bodyBuffer, {
      httpMetadata: {
        contentType: contentTypeHeader,
        cacheControl: getCacheControlForPrefix("schoolAssets"),
      },
    });

    return context.json({
      key,
      filename,
      url: `/api/assets/school/${encodeURIComponent(filename)}`,
      contentType: contentTypeHeader,
      size: bodyBuffer.byteLength,
    });
  })
  .get(
    "/logs/activity",
    zValidator("query", ActivityLogQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const outcome = await listActivityLogs({
        firestore,
        query: context.req.valid("query"),
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }

      return context.json(outcome.response, 200);
    },
  )
  .get(
    "/logs/attachments",
    zValidator("query", AttachmentAccessLogQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const outcome = await listAttachmentAccessLogs({
        firestore,
        query: context.req.valid("query"),
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }

      return context.json(outcome.response, 200);
    },
  )
  .get("/announcements", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const announcements = await loadAnnouncements(firestore);
    return context.json({ announcements }, 200);
  })
  .post(
    "/announcements",
    zValidator("json", CreateAnnouncementInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const outcome = await createAnnouncement(firestore, context.req.valid("json"), authStaff);
      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ announcement: outcome.data }, 201);
    },
  )
  .patch(
    "/announcements/:id",
    zValidator("json", UpdateAnnouncementInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const outcome = await updateAnnouncement(
        firestore,
        context.req.param("id"),
        context.req.valid("json"),
        authStaff,
      );
      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ announcement: outcome.data }, 200);
    },
  )
  .delete("/announcements/:id", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const authStaff = context.get("authStaff");
    const outcome = await deleteAnnouncement(firestore, context.req.param("id"), authStaff);
    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json({ ok: true as const, id: outcome.data.id }, 200);
  })
  .get("/subjects", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const subjects = await loadSubjects(firestore);
    return context.json({ subjects }, 200);
  })
  .post(
    "/subjects",
    zValidator("json", CreateSubjectInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const outcome = await createSubject(firestore, context.req.valid("json"), authStaff);
      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ subject: outcome.data }, 201);
    },
  )
  .patch(
    "/subjects/:id",
    zValidator("json", UpdateSubjectInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const outcome = await updateSubject(
        firestore,
        context.req.param("id"),
        context.req.valid("json"),
        authStaff,
      );
      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ subject: outcome.data }, 200);
    },
  )
  .delete("/subjects/:id", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const authStaff = context.get("authStaff");
    const outcome = await deleteSubject(firestore, context.req.param("id"), authStaff);
    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json({ ok: true as const, id: outcome.data.id }, 200);
  })
  .put(
    "/schedules/classes/:classId",
    zValidator("json", UpsertClassScheduleInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
      }

      const authStaff = context.get("authStaff");
      const outcome = await upsertClassSchedule(
        firestore,
        context.req.param("classId"),
        context.req.valid("json"),
        authStaff,
      );
      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ schedule: outcome.data }, 200);
    },
  );
