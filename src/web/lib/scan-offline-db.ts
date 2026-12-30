import type { ManualReasonCode } from "@shared/attendance-status";
import type { AttendanceSource, AttendanceStatus } from "@shared/domain";
import type { AttendanceRosterResponse } from "@shared/scan-offline";

const DB_NAME = "prima-absensi-scan-v1";
const DB_VERSION = 1;
const ROSTER_STORE = "roster";
const ROSTER_KEY = "current";
const QUEUE_STORE = "queue";

export const STALE_DATE_REVIEW_REASON =
  "Catatan dari hari sekolah sebelumnya tidak dikirim otomatis. Periksa di halaman Absensi kelas.";

export interface StoredLocalRoster {
  roster: AttendanceRosterResponse;
  clockOffsetMs: number;
  savedAtIso: string;
}

export interface LocalScanQueueItem {
  clientId: string;
  staffUid: string;
  staffName: string;
  nisn: string;
  studentId: string;
  studentName: string;
  className: string;
  source: "qr_scan" | "manual";
  reason: string | null;
  reasonCode?: ManualReasonCode;
  reasonNote?: string | null;
  scannedAtIso: string;
  schoolDateKey: string;
  localStatus: "present" | "late";
  localArrivalTime: string;
  deviceClockOffsetMs?: number;
  rawDeviceTimeIso?: string;
  state: "pending" | "needs_review";
  reviewReason: string | null;
  createdAtIso: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let useMemoryFallback = false;
let memoryRoster: StoredLocalRoster | null = null;
const memoryQueue = new Map<string, LocalScanQueueItem>();
const subscribers = new Set<() => void>();

function notifySubscribers(): void {
  for (const listener of subscribers) {
    try {
      listener();
    } catch {
      // Keep notifying other subscribers even if one listener throws.
    }
  }
}

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

function canUseIndexedDb(): boolean {
  return !useMemoryFallback && typeof indexedDB !== "undefined";
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!canUseIndexedDb()) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(ROSTER_STORE)) {
            db.createObjectStore(ROSTER_STORE);
          }
          if (!db.objectStoreNames.contains(QUEUE_STORE)) {
            db.createObjectStore(QUEUE_STORE, { keyPath: "clientId" });
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        request.onerror = () => {
          useMemoryFallback = true;
          dbPromise = null;
          reject(request.error ?? new Error("IndexedDB tidak bisa dibuka."));
        };
        request.onblocked = () => {
          useMemoryFallback = true;
          dbPromise = null;
          reject(new Error("IndexedDB sedang diblokir tab lain."));
        };
      } catch (error) {
        useMemoryFallback = true;
        dbPromise = null;
        reject(error);
      }
    });
  }
  return dbPromise.catch(() => null);
}

function awaitRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Operasi IndexedDB gagal."));
  });
}

function awaitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Transaksi IndexedDB gagal."));
    tx.onabort = () => reject(tx.error ?? new Error("Transaksi IndexedDB dibatalkan."));
  });
}

function sortQueueItems(items: LocalScanQueueItem[]): LocalScanQueueItem[] {
  return items.sort((left, right) => {
    const byCreated = left.createdAtIso.localeCompare(right.createdAtIso);
    if (byCreated !== 0) {
      return byCreated;
    }
    return left.clientId.localeCompare(right.clientId);
  });
}

export async function loadLocalRoster(): Promise<StoredLocalRoster | null> {
  const db = await openDatabase();
  if (!db) {
    return memoryRoster ? cloneValue(memoryRoster) : null;
  }
  try {
    const tx = db.transaction(ROSTER_STORE, "readonly");
    const result = await awaitRequest<StoredLocalRoster | undefined>(
      tx.objectStore(ROSTER_STORE).get(ROSTER_KEY),
    );
    await awaitTransaction(tx);
    return result ? cloneValue(result) : null;
  } catch {
    return memoryRoster ? cloneValue(memoryRoster) : null;
  }
}

export async function saveLocalRoster(record: StoredLocalRoster): Promise<void> {
  const snapshot = cloneValue(record);
  const db = await openDatabase();
  if (!db) {
    memoryRoster = snapshot;
    notifySubscribers();
    return;
  }
  try {
    const tx = db.transaction(ROSTER_STORE, "readwrite");
    tx.objectStore(ROSTER_STORE).put(snapshot, ROSTER_KEY);
    await awaitTransaction(tx);
  } catch {
    memoryRoster = snapshot;
  }
  notifySubscribers();
}

export async function clearLocalRoster(): Promise<void> {
  const db = await openDatabase();
  memoryRoster = null;
  if (db) {
    try {
      const tx = db.transaction(ROSTER_STORE, "readwrite");
      tx.objectStore(ROSTER_STORE).delete(ROSTER_KEY);
      await awaitTransaction(tx);
    } catch {
      // Memory copy already cleared above.
    }
  }
  notifySubscribers();
}

export async function updateLocalRosterStudentRecorded(params: {
  dateKey: string;
  nisn: string;
  status: AttendanceStatus;
  arrivalTime: string | null;
  source: AttendanceSource;
  force?: boolean;
}): Promise<void> {
  const existing = await loadLocalRoster();
  if (!existing || existing.roster.dateKey !== params.dateKey) {
    return;
  }

  let changed = false;
  const nextStudents = existing.roster.students.map((student) => {
    if (student.nisn !== params.nisn) {
      return student;
    }

    const canOverwrite =
      params.force === true ||
      student.recordedStatus === null ||
      student.recordedSource === "auto_alfa" ||
      (student.recordedSource === "leave" && student.recordedArrivalTime === null) ||
      (student.recordedSource !== "correction" &&
        student.recordedSource !== "leave" &&
        params.arrivalTime !== null &&
        student.recordedArrivalTime !== null &&
        params.arrivalTime < student.recordedArrivalTime);

    if (!canOverwrite) {
      return student;
    }

    changed = true;
    return {
      ...student,
      recordedStatus: params.status,
      recordedArrivalTime: params.arrivalTime,
      recordedSource: params.source,
    };
  });

  if (!changed) {
    return;
  }

  await saveLocalRoster({
    ...existing,
    roster: {
      ...existing.roster,
      students: nextStudents,
    },
  });
}

export async function enqueueLocalScan(item: LocalScanQueueItem): Promise<void> {
  const snapshot = cloneValue(item);
  const db = await openDatabase();
  if (!db) {
    memoryQueue.set(snapshot.clientId, snapshot);
    notifySubscribers();
    return;
  }
  const tx = db.transaction(QUEUE_STORE, "readwrite");
  tx.objectStore(QUEUE_STORE).put(snapshot);
  await awaitTransaction(tx);
  notifySubscribers();
}

export async function listQueueItems(): Promise<LocalScanQueueItem[]> {
  const db = await openDatabase();
  if (!db) {
    return sortQueueItems([...memoryQueue.values()].map((item) => cloneValue(item)));
  }
  try {
    const tx = db.transaction(QUEUE_STORE, "readonly");
    const items = await awaitRequest<LocalScanQueueItem[]>(tx.objectStore(QUEUE_STORE).getAll());
    await awaitTransaction(tx);
    return sortQueueItems(items.map((item) => cloneValue(item)));
  } catch {
    return sortQueueItems([...memoryQueue.values()].map((item) => cloneValue(item)));
  }
}

export async function updateQueueItem(
  clientId: string,
  patch: Partial<Omit<LocalScanQueueItem, "clientId">>,
): Promise<LocalScanQueueItem | null> {
  const db = await openDatabase();
  if (!db) {
    const current = memoryQueue.get(clientId);
    if (!current) {
      return null;
    }
    const updated: LocalScanQueueItem = cloneValue({ ...current, ...patch, clientId });
    memoryQueue.set(clientId, updated);
    notifySubscribers();
    return cloneValue(updated);
  }

  const tx = db.transaction(QUEUE_STORE, "readwrite");
  const store = tx.objectStore(QUEUE_STORE);
  const current = await awaitRequest<LocalScanQueueItem | undefined>(store.get(clientId));
  if (!current) {
    await awaitTransaction(tx);
    return null;
  }
  const updated: LocalScanQueueItem = cloneValue({ ...current, ...patch, clientId });
  store.put(updated);
  await awaitTransaction(tx);
  notifySubscribers();
  return cloneValue(updated);
}

export async function deleteQueueItem(clientId: string): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    const existed = memoryQueue.delete(clientId);
    if (existed) {
      notifySubscribers();
    }
    return;
  }
  const tx = db.transaction(QUEUE_STORE, "readwrite");
  tx.objectStore(QUEUE_STORE).delete(clientId);
  await awaitTransaction(tx);
  notifySubscribers();
}

export async function getPendingCountForStaff(staffUid: string): Promise<number> {
  const items = await listQueueItems();
  return items.filter((item) => item.state === "pending" && item.staffUid === staffUid).length;
}

export async function markStaleDateItemsForReview(todayDateKey: string): Promise<number> {
  const items = await listQueueItems();
  const staleItems = items.filter(
    (item) => item.state === "pending" && item.schoolDateKey !== todayDateKey,
  );
  if (staleItems.length === 0) {
    return 0;
  }

  const db = await openDatabase();
  if (!db) {
    for (const item of staleItems) {
      memoryQueue.set(item.clientId, {
        ...item,
        state: "needs_review",
        reviewReason: STALE_DATE_REVIEW_REASON,
      });
    }
    notifySubscribers();
    return staleItems.length;
  }

  const tx = db.transaction(QUEUE_STORE, "readwrite");
  const store = tx.objectStore(QUEUE_STORE);
  for (const item of staleItems) {
    store.put({
      ...item,
      state: "needs_review",
      reviewReason: STALE_DATE_REVIEW_REASON,
    });
  }
  await awaitTransaction(tx);
  notifySubscribers();
  return staleItems.length;
}

export function subscribeScanQueue(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function resetScanOfflineMemoryStoreForTests(): void {
  memoryRoster = null;
  memoryQueue.clear();
  useMemoryFallback = false;
  dbPromise = null;
  notifySubscribers();
}
