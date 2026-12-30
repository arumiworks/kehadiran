import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  type TodayScheduleOverride,
  UpsertTodayScheduleOverrideInputSchema,
} from "../../shared/schedule.ts";
import { DateKeySchema } from "../../shared/schemas.ts";
import { createWorkerFirestore, requireAuth, requireRole, type WorkerAppEnv } from "../lib/auth.ts";
import { rejectWritesDuringRestore } from "../lib/restore-lock.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "../lib/school-data.ts";
import {
  loadEffectiveScheduleForDate,
  recalculateArrivalStatusesForDate,
  writeScheduleActivityLog,
} from "../lib/school-schedule.ts";
import { formatValidationMessage } from "../lib/student-store.ts";

const DUTY_TEACHER_NON_TODAY_MESSAGE = "Guru piket hanya dapat mengubah jam masuk untuk hari ini.";
const ADMIN_NON_TODAY_MESSAGE =
  "Perubahan cepat jam masuk hanya berlaku untuk hari ini. Gunakan Jadwal Khusus untuk tanggal lain.";

export const scheduleRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth)
  .use("*", rejectWritesDuringRestore)
  .get("/effective", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const settings = await loadSchoolSettings(firestore);
    const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
    const rawDate = context.req.query("date")?.trim();

    let dateKey = todayDateKey;
    if (rawDate) {
      const parsedDate = DateKeySchema.safeParse(rawDate);
      if (!parsedDate.success) {
        return context.json(
          { message: "Format tanggal tidak valid. Gunakan format YYYY-MM-DD." },
          400,
        );
      }
      dateKey = parsedDate.data;
    }

    const schedule = await loadEffectiveScheduleForDate(firestore, {
      dateKey,
      todayDateKey,
      settings,
    });

    return context.json({ schedule, todayDateKey }, 200);
  })
  .get("/today-override", requireRole("admin", "duty_teacher"), async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const settings = await loadSchoolSettings(firestore);
    const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
    const effectiveSchedule = await loadEffectiveScheduleForDate(firestore, {
      dateKey: todayDateKey,
      todayDateKey,
      settings,
    });

    return context.json(
      {
        dateKey: todayDateKey,
        override: effectiveSchedule.todayOverride,
        effectiveSchedule,
      },
      200,
    );
  })
  .put(
    "/today-override",
    requireRole("admin", "duty_teacher"),
    zValidator("json", UpsertTodayScheduleOverrideInputSchema, (result, context) => {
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
      const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
      const isAdmin = authStaff.roles.includes("admin");

      if (input.date && input.date !== todayDateKey) {
        if (!isAdmin) {
          return context.json({ message: DUTY_TEACHER_NON_TODAY_MESSAGE }, 403);
        }
        return context.json({ message: ADMIN_NON_TODAY_MESSAGE }, 422);
      }

      const nowIso = new Date().toISOString();
      const override: TodayScheduleOverride = {
        date: todayDateKey,
        openScanTime: input.openScanTime,
        arrivalStartTime: input.arrivalStartTime,
        lateToleranceMinutes: input.lateToleranceMinutes,
        closeScanTime: input.closeScanTime,
        reason: input.reason,
        actorUid: authStaff.uid,
        actorName: authStaff.name,
        actorRole: isAdmin ? "admin" : "duty_teacher",
        updatedAt: nowIso,
      };

      await firestore.setDocument(
        `todayScheduleOverrides/${todayDateKey}`,
        override as unknown as Record<string, unknown>,
      );

      const effectiveSchedule = await loadEffectiveScheduleForDate(firestore, {
        dateKey: todayDateKey,
        todayDateKey,
        settings,
      });
      const recalculatedCount = await recalculateArrivalStatusesForDate(
        firestore,
        todayDateKey,
        effectiveSchedule,
      );

      await writeScheduleActivityLog(firestore, {
        action: "schedule_override",
        actorUid: authStaff.uid,
        targetType: "todayScheduleOverride",
        targetId: todayDateKey,
        metadata: {
          openScanTime: override.openScanTime,
          arrivalStartTime: override.arrivalStartTime,
          lateToleranceMinutes: override.lateToleranceMinutes,
          lateCutoff: effectiveSchedule.lateCutoff,
          closeScanTime: override.closeScanTime,
          reason: override.reason,
          actorRole: override.actorRole,
          recalculatedCount,
        },
      });

      return context.json({ override, effectiveSchedule, recalculatedCount }, 200);
    },
  )
  .delete("/today-override", requireRole("admin", "duty_teacher"), async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const authStaff = context.get("authStaff");
    const settings = await loadSchoolSettings(firestore);
    const todayDateKey = formatSchoolDateKey(new Date(), settings.timezone);
    const isAdmin = authStaff.roles.includes("admin");
    const rawDate = context.req.query("date")?.trim();

    if (rawDate) {
      const parsedDate = DateKeySchema.safeParse(rawDate);
      if (!parsedDate.success) {
        return context.json(
          { message: "Format tanggal tidak valid. Gunakan format YYYY-MM-DD." },
          400,
        );
      }
      if (parsedDate.data !== todayDateKey) {
        if (!isAdmin) {
          return context.json({ message: DUTY_TEACHER_NON_TODAY_MESSAGE }, 403);
        }
        return context.json({ message: ADMIN_NON_TODAY_MESSAGE }, 422);
      }
    }

    await firestore.deleteDocument(`todayScheduleOverrides/${todayDateKey}`);

    const effectiveSchedule = await loadEffectiveScheduleForDate(firestore, {
      dateKey: todayDateKey,
      todayDateKey,
      settings,
    });
    const recalculatedCount = await recalculateArrivalStatusesForDate(
      firestore,
      todayDateKey,
      effectiveSchedule,
    );

    await writeScheduleActivityLog(firestore, {
      action: "schedule_override_reverted",
      actorUid: authStaff.uid,
      targetType: "todayScheduleOverride",
      targetId: todayDateKey,
      metadata: {
        revertedToSource: effectiveSchedule.scheduleSource,
        lateCutoff: effectiveSchedule.lateCutoff,
        recalculatedCount,
      },
    });

    return context.json(
      {
        ok: true as const,
        dateKey: todayDateKey,
        effectiveSchedule,
        recalculatedCount,
      },
      200,
    );
  });
