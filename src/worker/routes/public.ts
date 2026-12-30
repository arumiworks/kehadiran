import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { PUBLIC_CACHE_CONTROL } from "../../shared/public-info.ts";
import { createWorkerFirestore, type WorkerAppEnv } from "../lib/auth.ts";
import {
  buildPublicOverviewResponse,
  buildPublicSchedulesResponse,
} from "../lib/public-info-store.ts";
import { checkPublicRateLimit } from "../lib/rate-limit.ts";

const PublicScheduleQuerySchema = z.object({
  classId: z.string().trim().max(120).optional(),
});

function getClientIp(context: { req: { header: (name: string) => string | undefined } }): string {
  const cfIp = context.req.header("cf-connecting-ip")?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = context.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) {
    return forwarded;
  }
  return "local";
}

export const publicRoutes = new Hono<WorkerAppEnv>()
  .use("*", async (context, next) => {
    const rate = checkPublicRateLimit(getClientIp(context));
    if (!rate.allowed) {
      context.header("Retry-After", String(rate.retryAfterSeconds));
      context.header("Cache-Control", "no-store");
      context.header("X-Content-Type-Options", "nosniff");
      return context.json({ message: "Terlalu banyak permintaan. Coba lagi sebentar lagi." }, 429);
    }
    await next();
  })
  .get("/overview", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      context.header("Cache-Control", "no-store");
      return context.json({ message: "Layanan data sekolah belum siap." }, 503);
    }

    const overview = await buildPublicOverviewResponse(firestore, new Date());
    context.header("Cache-Control", PUBLIC_CACHE_CONTROL);
    context.header("X-Content-Type-Options", "nosniff");
    return context.json(overview, 200);
  })
  .get(
    "/schedules",
    zValidator("query", PublicScheduleQuerySchema, (result, context) => {
      if (!result.success) {
        context.header("Cache-Control", "no-store");
        return context.json({ message: "Parameter kelas tidak valid." }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        context.header("Cache-Control", "no-store");
        return context.json({ message: "Layanan data sekolah belum siap." }, 503);
      }

      const { classId } = context.req.valid("query");
      const outcome = await buildPublicSchedulesResponse(
        firestore,
        classId && classId.length > 0 ? classId : undefined,
      );
      if (!outcome.ok) {
        context.header("Cache-Control", "no-store");
        return context.json({ message: outcome.message }, outcome.status);
      }

      context.header("Cache-Control", PUBLIC_CACHE_CONTROL);
      context.header("X-Content-Type-Options", "nosniff");
      return context.json(outcome.data, 200);
    },
  );
