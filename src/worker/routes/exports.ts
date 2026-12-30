import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  ArchiveExportQuerySchema,
  EXPORT_FILE_EXTENSIONS,
  isStudentNamedExportKind,
} from "../../shared/exports.ts";
import { writeActivityLog } from "../lib/activity-log.ts";
import { createWorkerFirestore, requireAuth, type WorkerAppEnv } from "../lib/auth.ts";
import { archiveExportFile, assertExportArchiveAccess } from "../lib/export-archive.ts";
import { formatValidationMessage } from "../lib/student-store.ts";

export const exportsRoutes = new Hono<WorkerAppEnv>().use("*", requireAuth).post(
  "/",
  zValidator("query", ArchiveExportQuerySchema, (result, context) => {
    if (!result.success) {
      return context.json({ message: formatValidationMessage(result.error.issues) }, 400);
    }
  }),
  async (context) => {
    const firestore = createWorkerFirestore(context.env);
    if (!firestore) {
      return context.json({ message: "Koneksi data sekolah belum siap." }, 503);
    }

    const staff = context.get("authStaff");
    const query = context.req.valid("query");
    const access = await assertExportArchiveAccess({
      firestore,
      staff,
      query,
      now: new Date(),
    });
    if (!access.ok) {
      return context.json({ message: access.message }, access.status);
    }

    const body = await context.req.arrayBuffer();
    const outcome = await archiveExportFile({
      storage: context.env.STORAGE,
      query,
      contentTypeHeader: context.req.header("content-type"),
      body,
      dateFolder: access.dateFolder,
      now: new Date(),
    });

    if (!outcome.ok) {
      return context.json({ message: outcome.message }, outcome.status);
    }

    if (isStudentNamedExportKind(query.kind)) {
      await writeActivityLog(firestore, {
        action: "export_report",
        actorUid: staff.uid,
        targetType: "export",
        targetId: outcome.result.key,
        classId: query.classId?.trim() || null,
        metadata: {
          actorName: staff.name,
          kind: query.kind,
          format: EXPORT_FILE_EXTENSIONS[query.kind],
          filename: query.filename,
          ...(query.dateKey ? { dateKey: query.dateKey } : {}),
          ...(query.fromDate ? { fromDate: query.fromDate } : {}),
          ...(query.toDate ? { toDate: query.toDate } : {}),
          ...(query.studentId ? { studentId: query.studentId } : {}),
          ...(query.rowCount !== undefined ? { rowCount: query.rowCount } : {}),
          size: outcome.result.size,
        },
        createdAt: outcome.result.archivedAt,
      });
    }

    return context.json(outcome.result, 201);
  },
);
