import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import {
  AttendanceReportQuerySchema,
  REPORTS_ACCESS_ROLES,
  SemesterRecapQuerySchema,
  StudentHistoryQuerySchema,
} from "../../shared/reports.ts";
import { buildAttendanceReport } from "../lib/attendance-report.ts";
import { createWorkerFirestore, requireAuth, type WorkerAppEnv } from "../lib/auth.ts";
import { buildSemesterRecap } from "../lib/semester-recap.ts";
import { buildStudentHistory } from "../lib/student-history.ts";
import { formatValidationMessage } from "../lib/student-store.ts";

const requireReportsAccess = createMiddleware<WorkerAppEnv>(async (context, next) => {
  const authStaff = context.get("authStaff");
  const permitted = authStaff.roles.some((role) =>
    (REPORTS_ACCESS_ROLES as readonly string[]).includes(role),
  );
  if (!permitted) {
    return context.json(
      { message: "Anda tidak memiliki izin untuk membuka rekap kehadiran." },
      403,
    );
  }
  await next();
});

export const reportsRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth, requireReportsAccess)
  .get(
    "/attendance",
    zValidator("query", AttendanceReportQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database belum terkonfigurasi." }, 503);
      }

      const outcome = await buildAttendanceReport({
        firestore,
        staff: context.get("authStaff"),
        query: context.req.valid("query"),
        now: new Date(),
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }

      return context.json(outcome.response, 200);
    },
  )
  .get(
    "/semester-recap",
    zValidator("query", SemesterRecapQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database belum terkonfigurasi." }, 503);
      }

      const outcome = await buildSemesterRecap({
        firestore,
        staff: context.get("authStaff"),
        query: context.req.valid("query"),
        now: new Date(),
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }

      return context.json(outcome.response, 200);
    },
  )
  .get(
    "/student-history/:studentId",
    zValidator("query", StudentHistoryQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi database belum terkonfigurasi." }, 503);
      }

      const studentId = context.req.param("studentId").trim();
      if (!studentId) {
        return context.json({ message: "ID siswa tidak valid." }, 400);
      }

      const outcome = await buildStudentHistory({
        firestore,
        staff: context.get("authStaff"),
        studentId,
        query: context.req.valid("query"),
        now: new Date(),
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }

      return context.json(outcome.response, 200);
    },
  );
