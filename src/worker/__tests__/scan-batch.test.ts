import { beforeEach, describe, expect, it } from "vitest";
import type { AttendanceChangeRecord, AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  computeClockOffsetMs,
  computeCorrectedDate,
  DEVICE_FUTURE_TOLERANCE_MS,
} from "../../shared/scan-offline.ts";
import { DEFAULT_SCHOOL_SETTINGS, type HolidayEntry } from "../../shared/schemas.ts";
import type { StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { resolveSchoolClock } from "../lib/attendance-store.ts";
import {
  type FirestoreClient,
  FirestoreConflictError,
  type FirestoreDocumentResult,
  type FirestoreTransactionContext,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { getAttendanceRoster, recordAttendanceBatch } from "../lib/scan-batch.ts";

function matchesFilter(data: Record<string, unknown>, where?: StructuredQuery["where"]): boolean {
  if (!where) {
    return true;
  }
  if (where.fieldFilter) {
    const fieldValue = data[where.fieldFilter.field.fieldPath];
    const rawVal = where.fieldFilter.value;
    const target =
      "stringValue" in rawVal
        ? rawVal.stringValue
        : "booleanValue" in rawVal
          ? rawVal.booleanValue
          : "integerValue" in rawVal
            ? Number(rawVal.integerValue)
            : null;
    if (where.fieldFilter.op === "EQUAL") {
      return fieldValue === target;
    }
    return false;
  }
  if (where.compositeFilter) {
    if (where.compositeFilter.op === "AND") {
      return where.compositeFilter.filters.every((filter) => matchesFilter(data, filter));
    }
    return where.compositeFilter.filters.some((filter) => matchesFilter(data, filter));
  }
  return true;
}

function createMemoryFirestore(options?: { failFirstCommitConflicts?: number }) {
  const docs = new Map<string, Record<string, unknown>>();
  let remainingConflicts = options?.failFirstCommitConflicts ?? 0;

  const client: FirestoreClient = {
    async getAccessToken() {
      return "test-token";
    },
    async getDocument<T>(path: string): Promise<FirestoreDocumentResult<T>> {
      const value = docs.get(path);
      if (!value) {
        return { exists: false, data: null };
      }
      return { exists: true, data: structuredClone(value) as T };
    },
    async getDocuments<T>(paths: readonly string[]) {
      const results = new Map<string, FirestoreDocumentResult<T>>();
      for (const path of paths) {
        const value = docs.get(path);
        results.set(
          path,
          value
            ? { exists: true, data: structuredClone(value) as T }
            : { exists: false, data: null },
        );
      }
      return results;
    },
    async setDocument(path, data) {
      docs.set(path, structuredClone(data));
    },
    async patchDocument(path, partialData) {
      const current = docs.get(path) ?? {};
      docs.set(path, { ...current, ...structuredClone(partialData) });
    },
    async deleteDocument(path) {
      docs.delete(path);
    },
    async runQuery<T>(structuredQuery: StructuredQuery, parentPath?: string) {
      const collectionId = structuredQuery.from[0]?.collectionId ?? "";
      const prefix = parentPath ? `${parentPath}/${collectionId}/` : `${collectionId}/`;
      const results: Array<{ id: string; path: string; data: T }> = [];
      for (const [docPath, value] of docs.entries()) {
        if (!docPath.startsWith(prefix)) {
          continue;
        }
        const sub = docPath.slice(prefix.length);
        if (sub.includes("/")) {
          continue;
        }
        if (matchesFilter(value, structuredQuery.where)) {
          results.push({ id: sub, path: docPath, data: structuredClone(value) as T });
        }
      }
      return results;
    },
    async countQuery(structuredQuery, parentPath) {
      const rows = await client.runQuery(structuredQuery, parentPath);
      return rows.length;
    },
    async beginTransaction() {
      return "tx-1";
    },
    async commitTransaction() {
      // No-op for direct runTransaction mock.
    },
    async commitWrites(operations) {
      for (const op of operations) {
        if (op.type === "delete") {
          docs.delete(op.path);
        } else {
          docs.set(op.path, structuredClone(op.data));
        }
      }
    },
    async runTransaction<T>(fn: (tx: FirestoreTransactionContext) => Promise<T>): Promise<T> {
      const staged: Array<
        | { op: "create" | "set" | "update"; path: string; data: Record<string, unknown> }
        | { op: "delete"; path: string }
      > = [];
      const tx: FirestoreTransactionContext = {
        async get<D>(path: string) {
          return client.getDocument<D>(path);
        },
        create(path, data) {
          staged.push({ op: "create", path, data: structuredClone(data) });
        },
        set(path, data) {
          staged.push({ op: "set", path, data: structuredClone(data) });
        },
        update(path, partialData) {
          staged.push({ op: "update", path, data: structuredClone(partialData) });
        },
        delete(path) {
          staged.push({ op: "delete", path });
        },
      };
      const result = await fn(tx);
      if (remainingConflicts > 0) {
        remainingConflicts -= 1;
        throw new FirestoreConflictError("Simulated conflict");
      }
      for (const write of staged) {
        if (write.op === "delete") {
          docs.delete(write.path);
        } else if (write.op === "create") {
          if (docs.has(write.path)) {
            throw new FirestoreConflictError(`Already exists: ${write.path}`);
          }
          docs.set(write.path, write.data);
        } else if (write.op === "set") {
          docs.set(write.path, write.data);
        } else {
          const existing = docs.get(write.path) ?? {};
          docs.set(write.path, { ...existing, ...write.data });
        }
      }
      return result;
    },
  };

  return { docs, client };
}

describe("scan-batch worker logic (ABS-28)", () => {
  const actor = { uid: "staff-duty-1", name: "Rina Kusuma, S.Pd." };
  // Monday 17 Aug 2026 07:20 WIB = 2026-08-17T00:20:00.000Z
  const serverNow = new Date("2026-08-17T00:20:00.000Z");

  let docs: Map<string, Record<string, unknown>>;
  let firestore: FirestoreClient;

  function seedStudent(student: StudentRecord) {
    docs.set(`students/${student.id}`, student as unknown as Record<string, unknown>);
    const indexDoc: StudentNisnIndexDoc = {
      nisn: student.nisn,
      studentId: student.id,
      createdAt: student.createdAt,
      updatedAt: student.updatedAt,
    };
    docs.set(`studentNisns/${student.nisn}`, indexDoc as unknown as Record<string, unknown>);
  }

  beforeEach(() => {
    const memory = createMemoryFirestore();
    docs = memory.docs;
    firestore = memory.client;

    docs.set("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });

    const at = "2026-07-15T01:00:00.000Z";
    seedStudent({
      id: "stu-aisyah",
      nisn: "0091234561",
      nis: "1001",
      name: "Aisyah Putri Ramadhani",
      nameLower: "aisyah putri ramadhani",
      gender: "P",
      birthDate: "2013-04-12",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      photoUpdatedAt: "2026-07-15T02:00:00.000Z",
      createdAt: at,
      updatedAt: at,
      createdBy: "tu-1",
      updatedBy: "tu-1",
    });
    seedStudent({
      id: "stu-bima",
      nisn: "0091234562",
      nis: "1002",
      name: "Bima Prasetyo",
      nameLower: "bima prasetyo",
      gender: "L",
      birthDate: "2013-09-21",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: at,
      updatedAt: at,
      createdBy: "tu-1",
      updatedBy: "tu-1",
    });
    seedStudent({
      id: "stu-citra",
      nisn: "0081234563",
      nis: "1003",
      name: "Citra Lestari",
      nameLower: "citra lestari",
      gender: "P",
      birthDate: "2012-06-05",
      classId: "2026-2027_8b",
      className: "8B",
      academicYear: "2026/2027",
      active: false,
      lastAttendanceDate: null,
      createdAt: at,
      updatedAt: at,
      createdBy: "tu-1",
      updatedBy: "tu-1",
    });
  });

  it("getAttendanceRoster returns active students only with minimal projected fields", async () => {
    const existingEntry: AttendanceEntryRecord = {
      id: "stu-bima",
      dateKey: "2026-08-17",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:54",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-16T23:54:00.000Z",
      recordedBy: actor.uid,
      recordedByName: actor.name,
      updatedAt: "2026-08-16T23:54:00.000Z",
      updatedBy: actor.uid,
    };
    docs.set(
      "attendanceDays/2026-08-17/entries/stu-bima",
      existingEntry as unknown as Record<string, unknown>,
    );

    const roster = await getAttendanceRoster(firestore, serverNow);
    expect(roster.dateKey).toBe("2026-08-17");
    expect(roster.serverNowIso).toBe(serverNow.toISOString());
    expect(roster.serverTimeHHmm).toBe("07:20");
    expect(roster.isSchoolDay).toBe(true);
    expect(roster.students.map((s) => s.id)).toEqual(["stu-aisyah", "stu-bima"]);

    const aisyah = roster.students[0];
    expect(aisyah).toEqual({
      id: "stu-aisyah",
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      recordedStatus: null,
      recordedArrivalTime: null,
      recordedSource: null,
      hasApprovedLeave: false,
      approvedLeaveType: null,
    });
    expect(aisyah).not.toHaveProperty("birthDate");
    expect(aisyah).not.toHaveProperty("nis");
    expect(aisyah).not.toHaveProperty("photoUpdatedAt");

    const bima = roster.students[1];
    expect(bima?.recordedStatus).toBe("present");
    expect(bima?.recordedArrivalTime).toBe("06:54");
    expect(bima?.recordedSource).toBe("qr_scan");
  });

  it("handles a 10-minute outage across the late threshold using corrected scan time", async () => {
    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "scan-0655",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          // 06:55 WIB
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "scan-0705",
          nisn: "0091234562",
          source: "manual",
          reason: "Kartu tertinggal di rumah",
          // 07:05 WIB
          scannedAtIso: "2026-08-17T00:05:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(true);
    expect(out.response.results).toHaveLength(2);

    const r1 = out.response.results[0];
    expect(r1?.ok).toBe(true);
    if (r1?.ok) {
      expect(r1.outcome).toBe("recorded");
      expect(r1.entry.status).toBe("present");
      expect(r1.entry.arrivalTime).toBe("06:55");
      expect(r1.entry.recordedAt).toBe("2026-08-16T23:55:00.000Z");
      expect(r1.entry.serverReceivedAt).toBe(serverNow.toISOString());
      expect(r1.entry.timeSource).toBe("device");
    }

    const r2 = out.response.results[1];
    expect(r2?.ok).toBe(true);
    if (r2?.ok) {
      expect(r2.outcome).toBe("recorded");
      expect(r2.entry.status).toBe("late");
      expect(r2.entry.arrivalTime).toBe("07:05");
      expect(r2.entry.source).toBe("manual");
      expect(r2.entry.reason).toBe("Lainnya: Kartu tertinggal di rumah");
      expect(r2.entry.timeSource).toBe("device");
    }

    expect(docs.get("students/stu-aisyah")?.lastAttendanceDate).toBe("2026-08-17");
  });

  it("gives the right status when client clock was 20 minutes fast or slow", async () => {
    const actualPresentMs = Date.parse("2026-08-16T23:58:00.000Z"); // 06:58 WIB
    const actualLateMs = Date.parse("2026-08-17T00:02:00.000Z"); // 07:02 WIB

    const fastOffset = computeClockOffsetMs(
      serverNow.toISOString(),
      serverNow.getTime() + 20 * 60_000,
      serverNow.getTime() + 20 * 60_000,
    );
    const slowOffset = computeClockOffsetMs(
      serverNow.toISOString(),
      serverNow.getTime() - 20 * 60_000,
      serverNow.getTime() - 20 * 60_000,
    );

    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "fast-device",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: computeCorrectedDate(
            actualPresentMs + 20 * 60_000,
            fastOffset,
          ).toISOString(),
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "slow-device",
          nisn: "0091234562",
          source: "qr_scan",
          reason: null,
          scannedAtIso: computeCorrectedDate(actualLateMs - 20 * 60_000, slowOffset).toISOString(),
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    const r1 = out.response.results[0];
    const r2 = out.response.results[1];
    expect(r1?.ok && r1.entry.status).toBe("present");
    expect(r2?.ok && r2.entry.status).toBe("late");
  });

  it("keeps first scan when duplicate arrives later, and lets earlier device scan win", async () => {
    // Device A initially sends 07:05 (late)
    const first = await recordAttendanceBatch({
      firestore,
      actor: { uid: "duty-a", name: "Guru A" },
      now: serverNow,
      items: [
        {
          clientId: "dev-a",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-17T00:05:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });
    expect(first.anyRecorded).toBe(true);

    // Device B sends an even later scan 07:12 -> already_recorded, keeps 07:05
    const later = await recordAttendanceBatch({
      firestore,
      actor: { uid: "duty-b", name: "Guru B" },
      now: serverNow,
      items: [
        {
          clientId: "dev-b-later",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-17T00:12:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });
    expect(later.anyRecorded).toBe(false);
    expect(later.response.results[0]).toMatchObject({
      ok: true,
      outcome: "already_recorded",
      entry: { arrivalTime: "07:05", status: "late" },
    });

    // Device C reconnects with earlier scan 06:55 -> earlier wins!
    const earlier = await recordAttendanceBatch({
      firestore,
      actor: { uid: "duty-c", name: "Guru C" },
      now: serverNow,
      items: [
        {
          clientId: "dev-c-earlier",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });
    expect(earlier.anyRecorded).toBe(true);
    expect(earlier.response.results[0]).toMatchObject({
      ok: true,
      outcome: "recorded",
      entry: {
        arrivalTime: "06:55",
        status: "present",
        recordedBy: "duty-c",
        serverReceivedAt: serverNow.toISOString(),
        timeSource: "device",
      },
    });
  });

  it("preserves active absence correction over late offline scan (BR-STS-04) and replaces auto_alfa", async () => {
    const absenceEntry: AttendanceEntryRecord = {
      id: "stu-aisyah",
      dateKey: "2026-08-17",
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "absent",
      arrivalTime: null,
      lateThresholdTime: "07:00",
      source: "correction",
      reason: "Belum ada kabar dari orang tua",
      correction: {
        status: "absent",
        reasonCode: "lainnya",
        reasonNote: "Belum ada kabar dari orang tua",
        actorUid: "wali-7a",
        actorName: "Sari Wulandari",
        updatedAt: "2026-08-17T00:10:00.000Z",
      },
      recordedAt: "2026-08-17T00:10:00.000Z",
      recordedBy: "wali-7a",
      recordedByName: "Sari Wulandari",
      updatedAt: "2026-08-17T00:10:00.000Z",
      updatedBy: "wali-7a",
    };
    docs.set(
      "attendanceDays/2026-08-17/entries/stu-aisyah",
      absenceEntry as unknown as Record<string, unknown>,
    );

    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "late-after-correction",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:57:00.000Z", // 06:57 WIB
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(false);
    expect(out.response.results[0]).toMatchObject({
      ok: true,
      outcome: "already_recorded",
      entry: { status: "absent", source: "correction", arrivalTime: null },
    });

    // auto_alfa IS replaced when a valid arrival scan arrives later.
    const autoAlfaEntry: AttendanceEntryRecord = {
      id: "stu-bima",
      dateKey: "2026-08-17",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "absent",
      arrivalTime: null,
      lateThresholdTime: "07:00",
      source: "auto_alfa",
      reason: null,
      recordedAt: "2026-08-17T01:05:00.000Z",
      recordedBy: "system",
      recordedByName: "Sistem otomatis",
      updatedAt: "2026-08-17T01:05:00.000Z",
      updatedBy: "system",
      autoAlfaAt: "2026-08-17T01:05:00.000Z",
    };
    docs.set(
      "attendanceDays/2026-08-17/entries/stu-bima",
      autoAlfaEntry as unknown as Record<string, unknown>,
    );

    const replaced = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "replace-auto-alfa",
          nisn: "0091234562",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:57:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });
    expect(replaced.anyRecorded).toBe(true);
    expect(replaced.response.results[0]).toMatchObject({
      ok: true,
      outcome: "recorded",
      entry: { status: "present", arrivalTime: "06:57", source: "qr_scan" },
    });
    const changeDocs = [...docs.entries()].filter(([key]) =>
      key.startsWith("attendanceDays/2026-08-17/entries/stu-bima/changes/"),
    );
    expect(changeDocs).toHaveLength(1);
    const change = changeDocs[0]?.[1] as unknown as AttendanceChangeRecord;
    expect(change.before.source).toBe("auto_alfa");
    expect(change.after.source).toBe("qr_scan");
    expect(docs.get("students/stu-bima")?.lastAttendanceDate).toBe("2026-08-17");
  });

  it("preserves homeroom correction when arrivalTime is already set", async () => {
    const correctedEntry: AttendanceEntryRecord = {
      id: "stu-aisyah",
      dateKey: "2026-08-17",
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "excused",
      arrivalTime: "07:10",
      lateThresholdTime: "07:00",
      source: "correction",
      reason: "Dispensasi lomba",
      recordedAt: "2026-08-17T00:10:00.000Z",
      recordedBy: "wali-7a",
      recordedByName: "Sari Wulandari",
      updatedAt: "2026-08-17T00:15:00.000Z",
      updatedBy: "wali-7a",
    };
    docs.set(
      "attendanceDays/2026-08-17/entries/stu-aisyah",
      correctedEntry as unknown as Record<string, unknown>,
    );

    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "earlier-ignored",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:50:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(false);
    expect(out.response.results[0]).toMatchObject({
      ok: true,
      outcome: "already_recorded",
      entry: { status: "excused", source: "correction", arrivalTime: "07:10" },
    });
  });

  it("rejects future timestamps, wrong school dates, inactive students, unknown NISN, and invalid manual reason", async () => {
    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "future",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: new Date(
            serverNow.getTime() + DEVICE_FUTURE_TOLERANCE_MS + 10_000,
          ).toISOString(),
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "wrong-date",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T00:00:00.000Z",
          schoolDateKey: "2026-08-16",
        },
        {
          clientId: "inactive",
          nisn: "0081234563",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "missing",
          nisn: "9999999999",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "bad-reason",
          nisn: "0091234561",
          source: "manual",
          reason: "x",
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(false);
    expect(out.response.results).toEqual([
      expect.objectContaining({ clientId: "future", ok: false, code: "FUTURE_TIME" }),
      expect.objectContaining({ clientId: "wrong-date", ok: false, code: "WRONG_SCHOOL_DATE" }),
      expect.objectContaining({ clientId: "inactive", ok: false, code: "STUDENT_INACTIVE" }),
      expect.objectContaining({ clientId: "missing", ok: false, code: "STUDENT_NOT_FOUND" }),
      expect.objectContaining({ clientId: "bad-reason", ok: false, code: "INVALID_REASON" }),
    ]);
  });

  it("rejects scans when day is declared a holiday after roster loaded", async () => {
    const holiday: HolidayEntry = {
      date: "2026-08-17",
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "national",
      source: "manual",
      groupId: null,
      updatedAt: "2026-08-17T00:00:00.000Z",
      updatedBy: "admin-1",
    };
    docs.set("schoolDays/2026-08-17", holiday as unknown as Record<string, unknown>);

    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "holiday-scan",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(false);
    expect(out.response.results[0]).toMatchObject({
      clientId: "holiday-scan",
      ok: false,
      code: "NOT_SCHOOL_DAY",
    });
  });

  it("retries Firestore conflict errors and works with prefetched context", async () => {
    const conflictMem = createMemoryFirestore({ failFirstCommitConflicts: 1 });
    conflictMem.docs.set("settings/school", docs.get("settings/school") ?? {});
    conflictMem.docs.set("students/stu-aisyah", docs.get("students/stu-aisyah") ?? {});
    conflictMem.docs.set("studentNisns/0091234561", docs.get("studentNisns/0091234561") ?? {});

    const settings = {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"] as const,
      academicYear: "2026/2027",
    };
    const mutableSettings = { ...settings, effectiveDays: [...settings.effectiveDays] };
    const clock = resolveSchoolClock(serverNow, mutableSettings.timezone);

    const out = await recordAttendanceBatch({
      firestore: conflictMem.client,
      actor,
      items: [
        {
          clientId: "retry-ok",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          scannedAtIso: new Date(
            serverNow.getTime() + DEVICE_FUTURE_TOLERANCE_MS - 1_000,
          ).toISOString(),
          schoolDateKey: "2026-08-17",
        },
      ],
      prefetched: {
        settings: mutableSettings,
        clock,
        schoolDaySnap: { exists: false, data: null },
      },
    });

    expect(out.anyRecorded).toBe(true);
    expect(out.response.results[0]).toMatchObject({
      clientId: "retry-ok",
      ok: true,
      outcome: "recorded",
    });
  });

  it("exposes arrival window, scopedHolidays, and stored class grade on roster (ADP-P2)", async () => {
    const seededAt = "2026-07-15T01:00:00.000Z";
    docs.set("classes/2026-2027_7a", {
      id: "2026-2027_7a",
      name: "7A",
      grade: 8, // explicit stored grade takes precedence over inferred "7"
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    docs.set("weeklySchedules/w-2026-07", {
      id: "w-2026-07",
      effectiveFrom: "2026-07-13",
      days: {
        mon: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "06:45",
          lateToleranceMinutes: 15,
          closeScanTime: "08:00",
        },
        tue: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        wed: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        thu: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        fri: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        sat: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        sun: { isSchoolDay: false },
      },
      createdBy: "admin-1",
      createdAt: seededAt,
    });
    docs.set("schoolDays/2026-08-17", {
      date: "2026-08-17",
      name: "Persiapan Ujian Kelas 9",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: "grp-9",
      scope: "grade",
      grades: [9],
      scopedHolidays: [
        {
          id: "h-9",
          name: "Persiapan Ujian Kelas 9",
          kind: "school",
          scope: "grade",
          grades: [9],
        },
      ],
      updatedAt: seededAt,
      updatedBy: "admin-1",
    });

    const roster = await getAttendanceRoster(firestore, serverNow);
    expect(roster.scheduleSource).toBe("weekly");
    expect(roster.openScanTime).toBe("06:00");
    expect(roster.arrivalStartTime).toBe("06:45");
    expect(roster.lateToleranceMinutes).toBe(15);
    expect(roster.lateCutoff).toBe("07:00");
    expect(roster.closeScanTime).toBe("08:00");
    expect(roster.lateThresholdTime).toBe("07:00");
    expect(roster.isSchoolDay).toBe(true);
    expect(roster.scopedHolidays).toEqual([
      {
        id: "h-9",
        name: "Persiapan Ujian Kelas 9",
        kind: "school",
        scope: "grade",
        grades: [9],
      },
    ]);
    expect(roster.students[0]?.grade).toBe(8);
  });

  it("evaluates offline batch window using device capture time and rejects Grade 9 holiday while allowing Grade 7 (ADP-P2)", async () => {
    const seededAt = "2026-07-15T01:00:00.000Z";
    seedStudent({
      id: "stu-raka-9a",
      nisn: "0071234569",
      nis: "1009",
      name: "Raka Pratama",
      nameLower: "raka pratama",
      gender: "L",
      birthDate: "2011-04-02",
      classId: "2026-2027_9a",
      className: "9A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "tu-1",
      updatedBy: "tu-1",
    });
    docs.set("classes/2026-2027_9a", {
      id: "2026-2027_9a",
      name: "9A",
      grade: 9,
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    docs.set("weeklySchedules/w-2026-07", {
      id: "w-2026-07",
      effectiveFrom: "2026-07-13",
      days: {
        mon: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "06:45",
          lateToleranceMinutes: 15,
          closeScanTime: "08:00",
        },
        tue: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        wed: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        thu: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        fri: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        sat: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
        },
        sun: { isSchoolDay: false },
      },
      createdBy: "admin-1",
      createdAt: seededAt,
    });
    docs.set("schoolDays/2026-08-17", {
      date: "2026-08-17",
      name: "Istirahat Kelas 9",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: "grp-9",
      scope: "grade",
      grades: [9],
      scopedHolidays: [
        {
          id: "h-9",
          name: "Istirahat Kelas 9",
          kind: "school",
          scope: "grade",
          grades: [9],
        },
      ],
      updatedAt: seededAt,
      updatedBy: "admin-1",
    });

    // Server syncs AFTER close at 09:00 WIB (02:00 UTC)
    const afterCloseSyncNow = new Date("2026-08-17T02:00:00.000Z");
    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: afterCloseSyncNow,
      items: [
        {
          clientId: "inside-window",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          // 06:55 WIB (inside [06:00, 08:00))
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "before-open",
          nisn: "0091234562",
          source: "qr_scan",
          reason: null,
          // 05:50 WIB
          scannedAtIso: "2026-08-16T22:50:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "after-close",
          nisn: "0091234562",
          source: "qr_scan",
          reason: null,
          // 08:05 WIB
          scannedAtIso: "2026-08-17T01:05:00.000Z",
          schoolDateKey: "2026-08-17",
        },
        {
          clientId: "grade-9-holiday",
          nisn: "0071234569",
          source: "qr_scan",
          reason: null,
          // 06:55 WIB
          scannedAtIso: "2026-08-16T23:55:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(true);
    expect(out.response.results).toEqual([
      expect.objectContaining({
        clientId: "inside-window",
        ok: true,
        outcome: "recorded",
        entry: expect.objectContaining({ status: "present", arrivalTime: "06:55" }),
      }),
      {
        clientId: "before-open",
        ok: false,
        code: "SCAN_NOT_OPEN",
        message: "Scan masuk dibuka pukul 06.00.",
      },
      {
        clientId: "after-close",
        ok: false,
        code: "SCAN_CLOSED",
        message: "Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba.",
      },
      {
        clientId: "grade-9-holiday",
        ok: false,
        code: "SCOPED_HOLIDAY",
        message: "Istirahat Kelas 9 untuk kelas 9 hari ini.",
      },
    ]);
  });

  it("scores offline batch scans using authoritative server todayOverride cutoff (BR-JAM-07)", async () => {
    // Device thought cutoff was 07:00 (making 07:10 late), but server has todayOverride cutoff 07:30.
    docs.set("todayScheduleOverrides/2026-08-17", {
      date: "2026-08-17",
      openScanTime: "06:00",
      arrivalStartTime: "07:15",
      lateToleranceMinutes: 15,
      closeScanTime: "09:00",
      reason: "Penyesuaian jam masuk karena hujan lebat.",
      actorUid: actor.uid,
      actorName: actor.name,
      actorRole: "duty_teacher",
      updatedAt: "2026-08-16T23:00:00.000Z",
    });

    const out = await recordAttendanceBatch({
      firestore,
      actor,
      now: serverNow,
      items: [
        {
          clientId: "override-present",
          nisn: "0091234561",
          source: "qr_scan",
          reason: null,
          // 07:10 WIB -> present under server cutoff 07:30
          scannedAtIso: "2026-08-17T00:10:00.000Z",
          schoolDateKey: "2026-08-17",
        },
      ],
    });

    expect(out.anyRecorded).toBe(true);
    expect(out.response.results[0]).toMatchObject({
      clientId: "override-present",
      ok: true,
      outcome: "recorded",
      entry: {
        status: "present",
        arrivalTime: "07:10",
        lateThresholdTime: "07:30",
      },
    });
  });
});
