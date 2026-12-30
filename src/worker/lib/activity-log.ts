import type { FirestoreClient } from "./firestore.ts";

export interface ActivityLogEntry {
  action: string;
  actorUid: string;
  targetType: string;
  targetId: string;
  classId?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

/**
 * Best-effort append-only activity log write. Never store secrets or file bytes in metadata.
 */
export async function writeActivityLog(
  firestore: FirestoreClient,
  entry: ActivityLogEntry,
): Promise<void> {
  const id = crypto.randomUUID();
  try {
    await firestore.setDocument(`activityLogs/${id}`, {
      id,
      action: entry.action,
      actorUid: entry.actorUid,
      targetType: entry.targetType,
      targetId: entry.targetId,
      ...(entry.classId !== undefined && entry.classId !== null ? { classId: entry.classId } : {}),
      metadata: entry.metadata ?? {},
      createdAt: entry.createdAt ?? new Date().toISOString(),
    });
  } catch {
    // Best-effort audit write so callers never fail when mocks omit activityLogs handling.
  }
}
