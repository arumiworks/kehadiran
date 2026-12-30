import type { AttachmentAccessLog } from "../../shared/leaves.ts";
import {
  type ActivityLogActorOption,
  type ActivityLogListResponse,
  type ActivityLogQuery,
  type ActivityLogRecord,
  type AttachmentAccessLogListResponse,
  type AttachmentAccessLogQuery,
  type AttachmentAccessLogRecord,
  getActivityActionLabel,
} from "../../shared/logs.ts";
import type { StudentRecord } from "../../shared/students.ts";
import type { StoredStaffDoc } from "./auth.ts";
import type { FirestoreClient } from "./firestore.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "./school-data.ts";
import { idCollator, resolvePagedListLimit } from "./student-store.ts";

const DEFAULT_LOG_LIMIT = 25;
const MAX_LOG_LIMIT = 100;
const SENSITIVE_KEY_PATTERN =
  /token|secret|password|authorization|cookie|apikey|api_key|privatekey|private_key|filebytes|content/i;

interface LogCursor {
  createdAt: string;
  id: string;
}

function encodeCursor(cursor: LogCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(raw: string): LogCursor | null {
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<LogCursor>;
    if (
      typeof parsed.createdAt !== "string" ||
      typeof parsed.id !== "string" ||
      !parsed.createdAt ||
      !parsed.id
    ) {
      return null;
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return null;
  }
}

function sanitizeMetadata(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value
        .slice(0, 20)
        .map((item) =>
          typeof item === "string" || typeof item === "number" || typeof item === "boolean"
            ? item
            : String(item),
        );
    }
  }
  return clean;
}

function dateKeyFromIso(iso: string, timeZone: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 10);
  }
  return formatSchoolDateKey(parsed, timeZone);
}

function compareNewestFirst(
  left: { createdAt: string; id: string },
  right: { createdAt: string; id: string },
): number {
  const byTime = right.createdAt.localeCompare(left.createdAt);
  if (byTime !== 0) {
    return byTime;
  }
  return right.id.localeCompare(left.id);
}

async function loadStaffNameMap(firestore: FirestoreClient): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const rows = await firestore.runQuery<Partial<StoredStaffDoc>>({
      from: [{ collectionId: "staff" }],
    });
    for (const row of rows) {
      const uid = typeof row.data.uid === "string" && row.data.uid ? row.data.uid : row.id;
      if (typeof row.data.name === "string" && row.data.name.trim().length > 0) {
        map.set(uid, row.data.name.trim());
      }
    }
  } catch {
    // Best-effort lookup
  }
  return map;
}

async function loadStudentNameMap(firestore: FirestoreClient): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const rows = await firestore.runQuery<Partial<StudentRecord>>({
      from: [{ collectionId: "students" }],
    });
    for (const row of rows) {
      const id = typeof row.data.id === "string" && row.data.id ? row.data.id : row.id;
      if (typeof row.data.name === "string" && row.data.name.trim().length > 0) {
        map.set(id, row.data.name.trim());
      }
    }
  } catch {
    // Best-effort lookup
  }
  return map;
}

export type ActivityLogsBuildResult =
  { ok: true; response: ActivityLogListResponse } | { ok: false; status: 400; message: string };

export async function listActivityLogs(options: {
  firestore: FirestoreClient;
  query: ActivityLogQuery;
}): Promise<ActivityLogsBuildResult> {
  const { firestore, query } = options;
  const fromDate = query.fromDate?.trim() ?? "";
  const toDate = query.toDate?.trim() ?? "";
  if (fromDate && toDate && fromDate > toDate) {
    return {
      ok: false,
      status: 400,
      message: "Tanggal akhir tidak boleh lebih awal dari tanggal awal.",
    };
  }

  const resolvedLimit = resolvePagedListLimit(query.limit, DEFAULT_LOG_LIMIT, MAX_LOG_LIMIT);
  const limit = resolvedLimit.mode === "all" ? MAX_LOG_LIMIT : resolvedLimit.limit;
  let decodedCursor: LogCursor | null = null;
  if (query.cursor?.trim()) {
    decodedCursor = decodeCursor(query.cursor.trim());
    if (!decodedCursor) {
      return {
        ok: false,
        status: 400,
        message: "Penanda halaman log tidak valid. Muat ulang daftar.",
      };
    }
  }

  const [settings, rows, staffNames] = await Promise.all([
    loadSchoolSettings(firestore),
    firestore.runQuery<Record<string, unknown>>({ from: [{ collectionId: "activityLogs" }] }),
    loadStaffNameMap(firestore),
  ]);

  const actionsSet = new Set<string>();
  const actorsMap = new Map<string, string>();
  const allItems: ActivityLogRecord[] = [];

  for (const row of rows) {
    const raw = row.data;
    const action =
      typeof raw.action === "string" && raw.action.trim() ? raw.action.trim() : "unknown";
    const actorUid =
      typeof raw.actorUid === "string" && raw.actorUid.trim() ? raw.actorUid.trim() : "system";
    const metadata = sanitizeMetadata(raw.metadata);
    const metaActorName =
      typeof metadata.actorName === "string" && metadata.actorName.trim()
        ? metadata.actorName.trim()
        : null;
    const actorName =
      actorUid === "system"
        ? "Sistem otomatis"
        : (staffNames.get(actorUid) ?? metaActorName ?? actorUid);
    const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : "";
    if (!createdAt) {
      continue;
    }
    actionsSet.add(action);
    actorsMap.set(actorUid, actorName);

    allItems.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : row.id,
      action,
      actionLabel: getActivityActionLabel(action),
      actorUid,
      actorName,
      targetType: typeof raw.targetType === "string" ? raw.targetType : "",
      targetId: typeof raw.targetId === "string" ? raw.targetId : "",
      classId: typeof raw.classId === "string" && raw.classId.trim() ? raw.classId.trim() : null,
      metadata,
      createdAt,
    });
  }

  const actionFilter = query.action?.trim() ?? "";
  const actorFilter = query.actorUid?.trim() ?? "";

  const filtered = allItems
    .filter((item) => {
      if (actionFilter && item.action !== actionFilter) {
        return false;
      }
      if (actorFilter && item.actorUid !== actorFilter) {
        return false;
      }
      if (fromDate || toDate) {
        const dateKey = dateKeyFromIso(item.createdAt, settings.timezone);
        if (fromDate && dateKey < fromDate) {
          return false;
        }
        if (toDate && dateKey > toDate) {
          return false;
        }
      }
      return true;
    })
    .sort(compareNewestFirst);

  let startIndex = 0;
  if (decodedCursor) {
    const exact = filtered.findIndex(
      (item) => item.id === decodedCursor.id && item.createdAt === decodedCursor.createdAt,
    );
    if (exact >= 0) {
      startIndex = exact + 1;
    } else {
      const fallback = filtered.findIndex((item) => compareNewestFirst(item, decodedCursor) > 0);
      startIndex = fallback >= 0 ? fallback : filtered.length;
    }
  }

  const page = filtered.slice(startIndex, startIndex + limit);
  const last = page[page.length - 1];
  const nextCursor =
    startIndex + limit < filtered.length && last
      ? encodeCursor({ createdAt: last.createdAt, id: last.id })
      : null;

  const availableActors: ActivityLogActorOption[] = [...actorsMap.entries()]
    .map(([uid, name]) => ({ uid, name }))
    .sort((a, b) => idCollator.compare(a.name, b.name));

  return {
    ok: true,
    response: {
      items: page,
      nextCursor,
      totalCount: filtered.length,
      availableActions: [...actionsSet].sort(),
      availableActors,
    },
  };
}

export type AttachmentAccessLogsBuildResult =
  | { ok: true; response: AttachmentAccessLogListResponse }
  | { ok: false; status: 400; message: string };

export async function listAttachmentAccessLogs(options: {
  firestore: FirestoreClient;
  query: AttachmentAccessLogQuery;
}): Promise<AttachmentAccessLogsBuildResult> {
  const { firestore, query } = options;
  const fromDate = query.fromDate?.trim() ?? "";
  const toDate = query.toDate?.trim() ?? "";
  if (fromDate && toDate && fromDate > toDate) {
    return {
      ok: false,
      status: 400,
      message: "Tanggal akhir tidak boleh lebih awal dari tanggal awal.",
    };
  }

  const resolvedLimit = resolvePagedListLimit(query.limit, DEFAULT_LOG_LIMIT, MAX_LOG_LIMIT);
  const limit = resolvedLimit.mode === "all" ? MAX_LOG_LIMIT : resolvedLimit.limit;
  let decodedCursor: LogCursor | null = null;
  if (query.cursor?.trim()) {
    decodedCursor = decodeCursor(query.cursor.trim());
    if (!decodedCursor) {
      return {
        ok: false,
        status: 400,
        message: "Penanda halaman log tidak valid. Muat ulang daftar.",
      };
    }
  }

  const [settings, rows, staffNames, studentNames] = await Promise.all([
    loadSchoolSettings(firestore),
    firestore.runQuery<Partial<AttachmentAccessLog>>({
      from: [{ collectionId: "attachmentAccessLogs" }],
    }),
    loadStaffNameMap(firestore),
    loadStudentNameMap(firestore),
  ]);

  const actorsMap = new Map<string, string>();
  const allItems: AttachmentAccessLogRecord[] = [];

  for (const row of rows) {
    const raw = row.data;
    const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : "";
    if (!createdAt) {
      continue;
    }
    const actorUid =
      typeof raw.actorUid === "string" && raw.actorUid.trim() ? raw.actorUid.trim() : "unknown";
    const actorName =
      (typeof raw.actorName === "string" && raw.actorName.trim() ? raw.actorName.trim() : null) ??
      staffNames.get(actorUid) ??
      actorUid;
    const studentId =
      typeof raw.studentId === "string" && raw.studentId.trim() ? raw.studentId.trim() : null;
    actorsMap.set(actorUid, actorName);

    allItems.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : row.id,
      attachmentId: typeof raw.attachmentId === "string" ? raw.attachmentId : "",
      leaveId: typeof raw.leaveId === "string" && raw.leaveId.trim() ? raw.leaveId.trim() : null,
      groupId: typeof raw.groupId === "string" && raw.groupId.trim() ? raw.groupId.trim() : null,
      studentId,
      studentName: studentId ? (studentNames.get(studentId) ?? null) : null,
      actorUid,
      actorName,
      ipAddress: typeof raw.ipAddress === "string" && raw.ipAddress.trim() ? raw.ipAddress : "-",
      isDownload: Boolean(raw.isDownload),
      createdAt,
    });
  }

  const actorFilter = query.actorUid?.trim() ?? "";
  const isDownloadFilter = query.isDownload;

  const filtered = allItems
    .filter((item) => {
      if (actorFilter && item.actorUid !== actorFilter) {
        return false;
      }
      if (isDownloadFilter === "true" && !item.isDownload) {
        return false;
      }
      if (isDownloadFilter === "false" && item.isDownload) {
        return false;
      }
      if (fromDate || toDate) {
        const dateKey = dateKeyFromIso(item.createdAt, settings.timezone);
        if (fromDate && dateKey < fromDate) {
          return false;
        }
        if (toDate && dateKey > toDate) {
          return false;
        }
      }
      return true;
    })
    .sort(compareNewestFirst);

  let startIndex = 0;
  if (decodedCursor) {
    const exact = filtered.findIndex(
      (item) => item.id === decodedCursor.id && item.createdAt === decodedCursor.createdAt,
    );
    if (exact >= 0) {
      startIndex = exact + 1;
    } else {
      const fallback = filtered.findIndex((item) => compareNewestFirst(item, decodedCursor) > 0);
      startIndex = fallback >= 0 ? fallback : filtered.length;
    }
  }

  const page = filtered.slice(startIndex, startIndex + limit);
  const last = page[page.length - 1];
  const nextCursor =
    startIndex + limit < filtered.length && last
      ? encodeCursor({ createdAt: last.createdAt, id: last.id })
      : null;

  const availableActors: ActivityLogActorOption[] = [...actorsMap.entries()]
    .map(([uid, name]) => ({ uid, name }))
    .sort((a, b) => idCollator.compare(a.name, b.name));

  return {
    ok: true,
    response: {
      items: page,
      nextCursor,
      totalCount: filtered.length,
      availableActors,
    },
  };
}
