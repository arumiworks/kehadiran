import {
  ATTENDANCE_BATCH_MAX_ITEMS,
  type AttendanceRosterResponse,
  AttendanceRosterResponseSchema,
  type BatchScanItemResult,
  BatchScanResponseSchema,
  computeClockOffsetMs,
} from "@shared/scan-offline";
import { readCsrfToken } from "@/lib/api";
import {
  clearLocalRoster,
  deleteQueueItem,
  type LocalScanQueueItem,
  listQueueItems,
  loadLocalRoster,
  markStaleDateItemsForReview,
  saveLocalRoster,
  updateLocalRosterStudentRecorded,
  updateQueueItem,
} from "@/lib/scan-offline-db";

const DEVICE_ID_STORAGE_KEY = "prima-scan-device-id";
let fallbackDeviceId: string | null = null;

export function getScanDeviceId(): string {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY)?.trim();
      if (existing) {
        return existing;
      }
      const created =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `device-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // Fallback to in-memory ID if localStorage is blocked.
  }
  if (!fallbackDeviceId) {
    fallbackDeviceId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `device-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
  return fallbackDeviceId;
}

export async function sendSyncHeartbeat(params: {
  deviceId?: string;
  dateKey: string;
  pendingCount: number;
  clockOffsetMs: number;
  state?: "open" | "closed";
  keepalive?: boolean;
}): Promise<void> {
  const deviceId = params.deviceId ?? getScanDeviceId();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const csrfToken = readCsrfToken();
  if (csrfToken) {
    headers["x-csrf-token"] = csrfToken;
  }
  try {
    await fetch("/api/attendance/sync-heartbeat", {
      method: "POST",
      headers,
      credentials: "include",
      ...(params.keepalive ? { keepalive: true } : {}),
      body: JSON.stringify({
        deviceId,
        dateKey: params.dateKey,
        pendingCount: Math.max(0, Math.round(params.pendingCount)),
        clockOffsetMs: Number.isFinite(params.clockOffsetMs) ? Math.round(params.clockOffsetMs) : 0,
        ...(params.state ? { state: params.state } : {}),
      }),
    });
  } catch {
    // Best-effort heartbeat; never block scanning or syncing on transient failures.
  }
}

export type ScanSyncStatus =
  "idle" | "syncing" | "offline" | "auth_required" | "restore_in_progress";

export type FetchRosterResult =
  | {
      ok: true;
      roster: AttendanceRosterResponse;
      clockOffsetMs: number;
    }
  | {
      ok: false;
      status: number;
    };

export interface FlushScanQueueParams {
  staffUid: string;
  todayDateKey: string;
  onEntryConfirmed?: (result: Extract<BatchScanItemResult, { ok: true }>) => void;
  onEntryRejected?: (
    item: LocalScanQueueItem,
    result: Extract<BatchScanItemResult, { ok: false }>,
  ) => void;
}

export interface FlushScanQueueResult {
  status: Exclude<ScanSyncStatus, "syncing">;
  sentCount: number;
  reviewCount: number;
}

let activeFlushPromise: Promise<FlushScanQueueResult> | null = null;

function currentSessionState(): "open" | "closed" {
  return typeof document !== "undefined" && document.visibilityState === "hidden"
    ? "closed"
    : "open";
}

export async function fetchAttendanceRoster(): Promise<FetchRosterResult> {
  const requestStartMs = Date.now();
  let response: Response;
  try {
    response = await fetch("/api/attendance/roster", {
      method: "GET",
      credentials: "include",
    });
  } catch {
    return { ok: false, status: 0 };
  }
  const responseEndMs = Date.now();

  if (!response.ok) {
    return { ok: false, status: response.status };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { ok: false, status: 502 };
  }

  const parsed = AttendanceRosterResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, status: 502 };
  }

  const roster = parsed.data;
  const clockOffsetMs = computeClockOffsetMs(roster.serverNowIso, requestStartMs, responseEndMs);
  const existing = await loadLocalRoster();
  if (existing && existing.roster.dateKey !== roster.dateKey) {
    await clearLocalRoster();
  }
  await saveLocalRoster({
    roster,
    clockOffsetMs,
    savedAtIso: new Date().toISOString(),
  });

  const queueItems = await listQueueItems();
  const pendingCount = queueItems.filter((item) => item.state === "pending").length;
  void sendSyncHeartbeat({
    dateKey: roster.dateKey,
    pendingCount,
    clockOffsetMs,
    state: currentSessionState(),
  });

  return { ok: true, roster, clockOffsetMs };
}

async function runFlush(params: FlushScanQueueParams): Promise<FlushScanQueueResult> {
  const { staffUid, todayDateKey, onEntryConfirmed, onEntryRejected } = params;
  await markStaleDateItemsForReview(todayDateKey);
  const deviceId = getScanDeviceId();

  let sentCount = 0;
  let reviewCount = 0;

  while (true) {
    const allItems = await listQueueItems();
    const eligible = allItems.filter(
      (item) =>
        item.state === "pending" &&
        item.staffUid === staffUid &&
        item.schoolDateKey === todayDateKey,
    );

    if (eligible.length === 0) {
      return { status: "idle", sentCount, reviewCount };
    }

    const batch = eligible.slice(0, ATTENDANCE_BATCH_MAX_ITEMS);
    const pendingCountAfterBatch = Math.max(0, eligible.length - batch.length);
    const batchById = new Map(batch.map((item) => [item.clientId, item]));
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const csrfToken = readCsrfToken();
    if (csrfToken) {
      headers["x-csrf-token"] = csrfToken;
    }

    const requestStartMs = Date.now();
    let response: Response;
    try {
      response = await fetch("/api/attendance/scans/batch", {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          deviceId,
          pendingCountAfterBatch,
          items: batch.map((item) => ({
            clientId: item.clientId,
            nisn: item.nisn,
            source: item.source,
            reason: item.source === "manual" ? item.reason : null,
            ...(item.source === "manual" && item.reasonCode ? { reasonCode: item.reasonCode } : {}),
            ...(item.source === "manual" && item.reasonNote !== undefined
              ? { reasonNote: item.reasonNote }
              : {}),
            scannedAtIso: item.scannedAtIso,
            schoolDateKey: item.schoolDateKey,
            ...(typeof item.deviceClockOffsetMs === "number"
              ? { deviceClockOffsetMs: item.deviceClockOffsetMs }
              : {}),
            ...(item.rawDeviceTimeIso ? { rawDeviceTimeIso: item.rawDeviceTimeIso } : {}),
          })),
        }),
      });
    } catch {
      return { status: "offline", sentCount, reviewCount };
    }
    const responseEndMs = Date.now();

    if (response.status === 401 || response.status === 403) {
      return { status: "auth_required", sentCount, reviewCount };
    }

    if (response.status === 409) {
      return { status: "restore_in_progress", sentCount, reviewCount };
    }

    if (response.status === 404 || response.status >= 500 || !response.ok) {
      return { status: "offline", sentCount, reviewCount };
    }

    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      return { status: "offline", sentCount, reviewCount };
    }

    const parsed = BatchScanResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return { status: "offline", sentCount, reviewCount };
    }

    let nextOffsetMs = 0;
    const existingRoster = await loadLocalRoster();
    if (existingRoster && existingRoster.roster.dateKey === parsed.data.dateKey) {
      nextOffsetMs = computeClockOffsetMs(parsed.data.serverNowIso, requestStartMs, responseEndMs);
      await saveLocalRoster({
        ...existingRoster,
        clockOffsetMs: nextOffsetMs,
        savedAtIso: new Date().toISOString(),
      });
    }

    let handledInBatch = 0;
    for (const result of parsed.data.results) {
      const queueItem = batchById.get(result.clientId);
      if (!queueItem) {
        continue;
      }
      handledInBatch += 1;

      if (result.ok) {
        await deleteQueueItem(result.clientId);
        await updateLocalRosterStudentRecorded({
          dateKey: result.entry.dateKey,
          nisn: result.entry.nisn,
          status: result.entry.status,
          arrivalTime: result.entry.arrivalTime,
          source: result.entry.source,
          force: true,
        });
        sentCount += 1;
        onEntryConfirmed?.(result);
      } else {
        await updateQueueItem(result.clientId, {
          state: "needs_review",
          reviewReason: result.message,
        });
        reviewCount += 1;
        onEntryRejected?.(queueItem, result);
      }
    }

    const remainingItems = await listQueueItems();
    const remainingPending = remainingItems.filter(
      (item) => item.state === "pending" && item.staffUid === staffUid,
    ).length;
    void sendSyncHeartbeat({
      deviceId,
      dateKey: parsed.data.dateKey,
      pendingCount: remainingPending,
      clockOffsetMs: nextOffsetMs,
      state: currentSessionState(),
    });

    if (handledInBatch === 0) {
      return { status: "offline", sentCount, reviewCount };
    }
  }
}

export function flushScanQueue(params: FlushScanQueueParams): Promise<FlushScanQueueResult> {
  if (activeFlushPromise) {
    return activeFlushPromise;
  }
  activeFlushPromise = runFlush(params).finally(() => {
    activeFlushPromise = null;
  });
  return activeFlushPromise;
}
