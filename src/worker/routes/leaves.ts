import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { ROLE_CAPABILITY_GROUPS } from "../../shared/domain.ts";
import {
  BulkDispensasiInputSchema,
  CreateLeaveInputSchema,
  LEAVE_MAX_ATTACHMENTS,
  LeaveListQuerySchema,
  UpdateLeaveDecisionInputSchema,
  UpdateLeaveGroupDecisionInputSchema,
  VerifyLeaveInputSchema,
} from "../../shared/leaves.ts";
import { createWorkerFirestore, requireAuth, requireRole, type WorkerAppEnv } from "../lib/auth.ts";
import { leaveAttachmentResponseHeaders } from "../lib/leave-attachments.ts";
import {
  createBulkDispensasi,
  createSingleLeave,
  deleteLeaveAttachment,
  getLeaveAttachmentForStream,
  getLeaveOptions,
  listLeaves,
  updateLeaveDecision,
  updateLeaveGroupDecision,
  uploadLeaveAttachments,
  verifyLeaveRequest,
} from "../lib/leave-store.ts";
import { rejectWritesDuringRestore } from "../lib/restore-lock.ts";

function firstIssueMessage(issues: ReadonlyArray<{ message?: string }>): string {
  return issues[0]?.message || "Data izin yang dikirim tidak valid.";
}

function readClientIp(context: { req: { header: (name: string) => string | undefined } }): string {
  const cfIp = context.req.header("cf-connecting-ip")?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = context.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function readUploadedFiles(context: {
  req: {
    parseBody: (options?: { all?: boolean }) => Promise<Record<string, unknown>>;
  };
}): Promise<
  | {
      ok: true;
      files: Array<{ bytes: ArrayBuffer; filename: string; declaredContentType: string }>;
    }
  | { ok: false; status: 400; message: string }
> {
  const body = await context.req.parseBody({ all: true });
  const collected: File[] = [];
  for (const value of Object.values(body)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item instanceof File) {
          collected.push(item);
        }
      }
    } else if (value instanceof File) {
      collected.push(value);
    }
  }

  if (collected.length === 0) {
    return {
      ok: false,
      status: 400,
      message: "Pilih minimal satu file untuk diunggah.",
    };
  }
  if (collected.length > LEAVE_MAX_ATTACHMENTS) {
    return {
      ok: false,
      status: 400,
      message: "Lampiran paling banyak 3 file.",
    };
  }

  const files: Array<{ bytes: ArrayBuffer; filename: string; declaredContentType: string }> = [];
  for (const file of collected) {
    files.push({
      bytes: await file.arrayBuffer(),
      filename: file.name || "lampiran",
      declaredContentType: file.type || "",
    });
  }
  return { ok: true, files };
}

export const leavesRoutes = new Hono<WorkerAppEnv>()
  .use("*", requireAuth)
  .use("*", rejectWritesDuringRestore)
  .get("/options", requireRole(...ROLE_CAPABILITY_GROUPS.viewLeaves), async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }
    const authStaff = context.get("authStaff");
    const options = await getLeaveOptions({ firestore, actor: authStaff, now: new Date() });
    return context.json(options, 200);
  })
  .get(
    "/",
    requireRole(...ROLE_CAPABILITY_GROUPS.viewLeaves),
    zValidator("query", LeaveListQuerySchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const authStaff = context.get("authStaff");
      const query = context.req.valid("query");
      const outcome = await listLeaves({ firestore, actor: authStaff, query });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json(outcome.data, 200);
    },
  )
  .post(
    "/",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    zValidator("json", CreateLeaveInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await createSingleLeave({
        firestore,
        actor: authStaff,
        input,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json({ leave: outcome.data }, 201);
    },
  )
  .post(
    "/bulk-dispensasi",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    zValidator("json", BulkDispensasiInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await createBulkDispensasi({
        firestore,
        actor: authStaff,
        input,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json(outcome.data, 201);
    },
  )
  .post(
    "/:id/verify",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    zValidator("json", VerifyLeaveInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const leaveId = context.req.param("id").trim();
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await verifyLeaveRequest({
        firestore,
        actor: authStaff,
        leaveId,
        input,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json({ leave: outcome.data }, 200);
    },
  )
  .patch(
    "/:id/decision",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    zValidator("json", UpdateLeaveDecisionInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const leaveId = context.req.param("id").trim();
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await updateLeaveDecision({
        firestore,
        actor: authStaff,
        leaveId,
        input,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json({ leave: outcome.data }, 200);
    },
  )
  .patch(
    "/groups/:groupId/decision",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    zValidator("json", UpdateLeaveGroupDecisionInputSchema, (result, context) => {
      if (!result.success) {
        return context.json({ message: firstIssueMessage(result.error.issues) }, 400);
      }
    }),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const groupId = context.req.param("groupId").trim();
      const authStaff = context.get("authStaff");
      const input = context.req.valid("json");
      const outcome = await updateLeaveGroupDecision({
        firestore,
        actor: authStaff,
        groupId,
        input,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json(outcome.data, 200);
    },
  )
  .post("/:id/attachments", requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave), async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }
    const parsed = await readUploadedFiles(context);
    if (!parsed.ok) {
      return context.json({ message: parsed.message }, parsed.status);
    }
    const outcome = await uploadLeaveAttachments({
      firestore,
      storage: context.env.STORAGE,
      actor: context.get("authStaff"),
      target: { kind: "leave", id: context.req.param("id").trim() },
      files: parsed.files,
      now: new Date(),
    });
    if (!outcome.ok) {
      return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
    }
    return context.json({ attachments: outcome.data }, 201);
  })
  .post(
    "/groups/:groupId/attachments",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const parsed = await readUploadedFiles(context);
      if (!parsed.ok) {
        return context.json({ message: parsed.message }, parsed.status);
      }
      const outcome = await uploadLeaveAttachments({
        firestore,
        storage: context.env.STORAGE,
        actor: context.get("authStaff"),
        target: { kind: "group", id: context.req.param("groupId").trim() },
        files: parsed.files,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json({ attachments: outcome.data }, 201);
    },
  )
  .get(
    "/attachments/:attachmentId",
    requireRole(...ROLE_CAPABILITY_GROUPS.viewLeaves),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const attachmentId = context.req.param("attachmentId").trim();
      const isDownload = context.req.query("download") === "1";
      const outcome = await getLeaveAttachmentForStream({
        firestore,
        storage: context.env.STORAGE,
        actor: context.get("authStaff"),
        attachmentId,
        ipAddress: readClientIp(context),
        isDownload,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      const headers = leaveAttachmentResponseHeaders({
        mimeType: outcome.data.index.mimeType,
        originalName: outcome.data.index.originalName,
        isDownload,
      });
      return new Response(outcome.data.body, { status: 200, headers });
    },
  )
  .delete(
    "/attachments/:attachmentId",
    requireRole(...ROLE_CAPABILITY_GROUPS.verifyLeave),
    async (context) => {
      const firestore = createWorkerFirestore(context.env);
      if (!firestore) {
        return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
      }
      const attachmentId = context.req.param("attachmentId").trim();
      const outcome = await deleteLeaveAttachment({
        firestore,
        storage: context.env.STORAGE,
        actor: context.get("authStaff"),
        attachmentId,
        now: new Date(),
      });
      if (!outcome.ok) {
        return context.json({ code: outcome.code, message: outcome.message }, outcome.status);
      }
      return context.json(outcome.data, 200);
    },
  );
