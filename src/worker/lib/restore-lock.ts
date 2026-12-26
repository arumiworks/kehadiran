import { createMiddleware } from "hono/factory";
import { createWorkerFirestore, type WorkerAppEnv } from "./auth.ts";
import type { FirestoreClient } from "./firestore.ts";

export const RESTORE_LOCK_PATH = "settings/restore";
export const RESTORE_IN_PROGRESS_MESSAGE =
  "Pemulihan data sekolah sedang berjalan. Anda dapat mencoba lagi setelah proses selesai.";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type RestoreLockDoc = {
  active: boolean;
  backupId: string;
  actorUid: string;
  startedAt: string;
};

export async function isRestoreInProgress(firestore: FirestoreClient): Promise<boolean> {
  const snap = await firestore.getDocument<Partial<RestoreLockDoc>>(RESTORE_LOCK_PATH);
  return Boolean(snap.exists && snap.data?.active);
}

export async function acquireRestoreLock(
  firestore: FirestoreClient,
  lock: RestoreLockDoc,
): Promise<void> {
  if (await isRestoreInProgress(firestore)) {
    throw new Error(RESTORE_IN_PROGRESS_MESSAGE);
  }

  await firestore.setDocument(RESTORE_LOCK_PATH, lock as unknown as Record<string, unknown>, {
    currentDocumentExists: false,
  });
}

export async function releaseRestoreLock(firestore: FirestoreClient): Promise<void> {
  await firestore.deleteDocument(RESTORE_LOCK_PATH);
}

export const rejectWritesDuringRestore = createMiddleware<WorkerAppEnv>(async (context, next) => {
  if (!MUTATING_METHODS.has(context.req.method.toUpperCase())) {
    await next();
    return;
  }

  const firestore = createWorkerFirestore(context.env);
  if (firestore && (await isRestoreInProgress(firestore))) {
    return context.json({ message: RESTORE_IN_PROGRESS_MESSAGE }, 409);
  }

  await next();
});
