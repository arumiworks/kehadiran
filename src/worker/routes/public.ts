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

const EDGE_CACHE_CONTROL = "public, max-age=60";

function getEdgeCache(): Cache | null {
  const globalCaches = (globalThis as { caches?: { default?: Cache } }).caches;
  return globalCaches?.default ?? null;
}

function buildCanonicalCacheKey(requestUrl: string, classId?: string): Request {
  const parsed = new URL(requestUrl);
  const canonical = new URL(parsed.pathname, parsed.origin);
  if (classId && classId.length > 0) {
    canonical.searchParams.set("classId", classId);
  }
  return new Request(canonical.toString(), { method: "GET" });
}

function cloneCachedResponse(cached: Response): Response {
  const headers = new Headers(cached.headers);
  headers.set("Cache-Control", PUBLIC_CACHE_CONTROL);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers,
  });
}

async function storeInEdgeCache(
  cache: Cache,
  cacheKey: Request,
  payload: unknown,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<void> {
  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": EDGE_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
  const putPromise = cache.put(cacheKey, response).catch(() => undefined);
  if (waitUntil) {
    try {
      waitUntil(putPromise);
      return;
    } catch {
      // Fallback when executionCtx is unavailable (for example in unit tests).
    }
  }
  await putPromise;
}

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

function tryGetWaitUntil(context: {
  executionCtx?: { waitUntil: (promise: Promise<unknown>) => void };
}): ((promise: Promise<unknown>) => void) | undefined {
  try {
    const ctx = context.executionCtx;
    return ctx ? (promise) => ctx.waitUntil(promise) : undefined;
  } catch {
    return undefined;
  }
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
    const cache = getEdgeCache();
    const cacheKey = cache ? buildCanonicalCacheKey(context.req.url) : null;
    if (cache && cacheKey) {
      const hit = await cache.match(cacheKey);
      if (hit) {
        return cloneCachedResponse(hit);
      }
    }

    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      context.header("Cache-Control", "no-store");
      return context.json({ message: "Layanan data sekolah belum siap." }, 503);
    }

    const overview = await buildPublicOverviewResponse(firestore, new Date());
    if (cache && cacheKey) {
      await storeInEdgeCache(cache, cacheKey, overview, tryGetWaitUntil(context));
    }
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
      const { classId } = context.req.valid("query");
      const normalizedClassId = classId && classId.length > 0 ? classId : undefined;
      const cache = getEdgeCache();
      const cacheKey = cache ? buildCanonicalCacheKey(context.req.url, normalizedClassId) : null;
      if (cache && cacheKey) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          return cloneCachedResponse(hit);
        }
      }

      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        context.header("Cache-Control", "no-store");
        return context.json({ message: "Layanan data sekolah belum siap." }, 503);
      }

      const outcome = await buildPublicSchedulesResponse(firestore, normalizedClassId);
      if (!outcome.ok) {
        context.header("Cache-Control", "no-store");
        return context.json({ message: outcome.message }, outcome.status);
      }

      if (cache && cacheKey) {
        await storeInEdgeCache(cache, cacheKey, outcome.data, tryGetWaitUntil(context));
      }
      context.header("Cache-Control", PUBLIC_CACHE_CONTROL);
      context.header("X-Content-Type-Options", "nosniff");
      return context.json(outcome.data, 200);
    },
  );
