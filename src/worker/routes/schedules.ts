import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { createWorkerFirestore, requireAuth, type WorkerAppEnv } from "../lib/auth.ts";
import { buildStaffClassSchedulesResponse } from "../lib/public-info-store.ts";

const ClassSchedulesQuerySchema = z.object({
  classId: z.string().trim().max(120).optional(),
});

export const classSchedulesRoutes = new Hono<WorkerAppEnv>().use("*", requireAuth).get(
  "/classes",
  zValidator("query", ClassSchedulesQuerySchema, (result, context) => {
    if (!result.success) {
      return context.json({ message: "Parameter kelas tidak valid." }, 400);
    }
  }),
  async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi database Firestore belum terkonfigurasi." }, 503);
    }

    const { classId } = context.req.valid("query");
    const outcome = await buildStaffClassSchedulesResponse(
      firestore,
      classId && classId.length > 0 ? classId : undefined,
    );
    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }

    return context.json(outcome.data, 200);
  },
);
