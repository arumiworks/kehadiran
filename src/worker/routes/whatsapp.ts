import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { canManageWaHoldsByRole } from "../../shared/domain.ts";
import { DateKeySchema } from "../../shared/schemas.ts";
import {
  UpdateWaSettingsInputSchema,
  UpdateWaTemplateInputSchema,
  WaEventTypeSchema,
  WaOutboxListQuerySchema,
  WaTestSendInputSchema,
} from "../../shared/whatsapp.ts";
import { createWorkerFirestore, requireAuth, requireRole, type WorkerAppEnv } from "../lib/auth.ts";
import { rejectWritesDuringRestore } from "../lib/restore-lock.ts";
import {
  cancelTodayWaHold,
  cancelWaOutboxItem,
  getTodayWaHold,
  getWaSettings,
  listWaOutbox,
  listWaTemplates,
  releaseTodayWaHold,
  retryWaOutboxItem,
  sendWaTestMessage,
  updateWaSettings,
  updateWaTemplate,
} from "../lib/whatsapp-store.ts";

const STORAGE_UNAVAILABLE_MESSAGE =
  "Layanan penyimpanan data sekolah belum siap. Coba lagi sebentar lagi.";

function formatValidationMessage(issues: ReadonlyArray<{ message?: string }>): string {
  return issues[0]?.message || "Data yang dikirim tidak valid.";
}

export const adminWhatsappRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth, requireRole("admin"))
  .use("*", rejectWritesDuringRestore)
  .get("/settings", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const settings = await getWaSettings(firestore, context.env);
    return context.json({ settings });
  })
  .put(
    "/settings",
    zValidator("json", UpdateWaSettingsInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await updateWaSettings({
        firestore,
        env: context.env,
        actor: { uid: authStaff.uid, name: authStaff.name },
        input,
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({ settings: outcome.settings });
    },
  )
  .get("/templates", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const templates = await listWaTemplates(firestore);
    return context.json({ templates });
  })
  .put(
    "/templates/:eventType",
    zValidator("json", UpdateWaTemplateInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
      }

      const eventParsed = WaEventTypeSchema.safeParse(context.req.param("eventType"));
      if (!eventParsed.success) {
        return context.json({ message: "Jenis templat WhatsApp tidak dikenali." }, 400);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const template = await updateWaTemplate({
        firestore,
        actor: { uid: authStaff.uid, name: authStaff.name },
        eventType: eventParsed.data,
        input,
      });
      return context.json({ template });
    },
  )
  .post(
    "/test",
    zValidator("json", WaTestSendInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
      }

      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await sendWaTestMessage({
        firestore,
        env: context.env,
        actor: { uid: authStaff.uid, name: authStaff.name },
        input,
      });

      if (!outcome.ok) {
        return context.json({ message: outcome.message }, outcome.status);
      }
      return context.json({
        maskedPhone: outcome.maskedPhone,
        providerMessageId: outcome.providerMessageId,
      });
    },
  )
  .get(
    "/outbox",
    zValidator("query", WaOutboxListQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
      }

      const query = context.req.valid("query");
      const response = await listWaOutbox({ firestore, query });
      return context.json(response);
    },
  )
  .post("/outbox/:id/retry", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const id = context.req.param("id").trim();
    if (!id) {
      return context.json({ message: "ID pesan antrean tidak valid." }, 400);
    }

    const authStaff = context.get("authStaff");
    const outcome = await retryWaOutboxItem({
      firestore,
      actor: { uid: authStaff.uid, name: authStaff.name },
      id,
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json({ item: outcome.item });
  })
  .post("/outbox/:id/cancel", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const id = context.req.param("id").trim();
    if (!id) {
      return context.json({ message: "ID pesan antrean tidak valid." }, 400);
    }

    const authStaff = context.get("authStaff");
    const outcome = await cancelWaOutboxItem({
      firestore,
      actor: { uid: authStaff.uid, name: authStaff.name },
      id,
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json({ item: outcome.item });
  });

export const waHoldRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth)
  .use("*", async (context, next) => {
    const authStaff = context.get("authStaff");
    if (!canManageWaHoldsByRole(authStaff.roles)) {
      return context.json({ message: "Anda tidak memiliki izin untuk mengakses fitur ini." }, 403);
    }
    await next();
  })
  .use("*", rejectWritesDuringRestore)
  .get("/holds/today", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const data = await getTodayWaHold({ firestore });
    return context.json(data);
  })
  .post("/holds/:date/release", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const parsedDate = DateKeySchema.safeParse(context.req.param("date"));
    if (!parsedDate.success) {
      return context.json({ message: formatValidationMessage(parsedDate.error.issues) }, 400);
    }

    const authStaff = context.get("authStaff");
    const outcome = await releaseTodayWaHold({
      firestore,
      actor: { uid: authStaff.uid, name: authStaff.name },
      dateKey: parsedDate.data,
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json(outcome.data);
  })
  .post("/holds/:date/cancel", async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: STORAGE_UNAVAILABLE_MESSAGE }, 503);
    }

    const parsedDate = DateKeySchema.safeParse(context.req.param("date"));
    if (!parsedDate.success) {
      return context.json({ message: formatValidationMessage(parsedDate.error.issues) }, 400);
    }

    const authStaff = context.get("authStaff");
    const outcome = await cancelTodayWaHold({
      firestore,
      actor: { uid: authStaff.uid, name: authStaff.name },
      dateKey: parsedDate.data,
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }
    return context.json({ hold: outcome.hold });
  });
