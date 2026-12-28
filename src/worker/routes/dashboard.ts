import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { buildDashboardResponse } from "../lib/attendance-summary.ts";
import { createWorkerFirestore, requireAuth, type WorkerAppEnv } from "../lib/auth.ts";
import { formatValidationMessage } from "../lib/student-store.ts";

const DashboardQuerySchema = z.object({
  classId: z.string().trim().max(120).optional(),
});

export const dashboardRoutes = new Hono<WorkerAppEnv>().get(
  "/",
  requireAuth,
  zValidator("query", DashboardQuerySchema, (result, context) => {
    if (!result.success) {
      return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
    }
  }),
  async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database belum terkonfigurasi." }, 503);
    }

    const { classId } = context.req.valid("query");
    const outcome = await buildDashboardResponse({
      firestore,
      staff: context.get("authStaff"),
      classId: classId && classId.length > 0 ? classId : undefined,
      now: new Date(),
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }

    return context.json(outcome.response, 200);
  },
);
