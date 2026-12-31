import { Hono } from "hono";
import type { WorkerAppEnv } from "./lib/auth.ts";
import { getBuildCommit } from "./lib/build-info.ts";
import { inspectWorkerEnv, type WorkerEnvInput } from "./lib/env.ts";
import { FirestoreConflictError, FirestoreError } from "./lib/firestore.ts";
import { handleScheduledBackup } from "./lib/scheduled.ts";
import { adminRoutes } from "./routes/admin.ts";
import { assetsRoutes } from "./routes/assets.ts";
import { attendanceRoutes } from "./routes/attendance.ts";
import { authRoutes } from "./routes/auth.ts";
import { backupsRoutes } from "./routes/backups.ts";
import { classesRoutes } from "./routes/classes.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { exportsRoutes } from "./routes/exports.ts";
import { leavesRoutes } from "./routes/leaves.ts";
import { meRoutes } from "./routes/me.ts";
import { publicRoutes } from "./routes/public.ts";
import { reportsRoutes } from "./routes/reports.ts";
import { scheduleRoutes } from "./routes/schedule.ts";
import { classSchedulesRoutes } from "./routes/schedules.ts";
import { studentsRoutes } from "./routes/students.ts";
import { adminWhatsappRoutes, waHoldRoutes } from "./routes/whatsapp.ts";

const app = new Hono<WorkerAppEnv>()
  .basePath("/api")
  .get("/health", (context) => {
    const { checks } = inspectWorkerEnv(context.env);
    const status = Object.values(checks).every(Boolean) ? ("ok" as const) : ("degraded" as const);

    return context.json({
      status,
      commit: getBuildCommit(),
      runtime: "cloudflare-workers" as const,
      timestamp: new Date().toISOString(),
      checks,
    });
  })
  .route("/public", publicRoutes)
  .route("/auth", authRoutes)
  .route("/me", meRoutes)
  .route("/dashboard", dashboardRoutes)
  .route("/schedule", scheduleRoutes)
  .route("/schedules", classSchedulesRoutes)
  .route("/admin/backups", backupsRoutes)
  .route("/admin/wa", adminWhatsappRoutes)
  .route("/admin", adminRoutes)
  .route("/assets", assetsRoutes)
  .route("/classes", classesRoutes)
  .route("/students", studentsRoutes)
  .route("/attendance", attendanceRoutes)
  .route("/leaves", leavesRoutes)
  .route("/reports", reportsRoutes)
  .route("/exports", exportsRoutes)
  .route("/wa", waHoldRoutes)
  .notFound((context) => {
    return context.json({ message: "Rute API tidak tersedia." }, 404);
  })
  .onError((error, context) => {
    const path = context.req.path;
    console.error(
      JSON.stringify({
        event: "unhandled_api_error",
        method: context.req.method,
        path,
        errorName: error.name || "Error",
        message: error.message,
      }),
    );
    if (/too many subrequests/i.test(error.message)) {
      return context.json(
        {
          code: "SUBREQUEST_LIMIT",
          message:
            "Data yang diminta terlalu banyak untuk sekali muat. Pilih rentang yang lebih pendek.",
        },
        503,
      );
    }
    if (error instanceof FirestoreConflictError) {
      return context.json({ message: error.message, code: error.code }, 409);
    }
    if (error instanceof FirestoreError) {
      return context.json({ message: error.message, code: error.code }, 502);
    }
    return context.json({ message: "Terjadi kesalahan internal pada server." }, 500);
  });

export type AppType = typeof app;
export { app };

export async function scheduled(
  controller: ScheduledController,
  env: WorkerEnvInput,
  ctx: ExecutionContext,
): Promise<void> {
  await handleScheduledBackup(controller, env, ctx);
}

export default {
  fetch: app.fetch.bind(app),
  scheduled,
};
