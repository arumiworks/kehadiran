import { describe, expect, it } from "vitest";
import type { AttendanceChangeRecord, AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  DEFAULT_SCHOOL_SETTINGS,
  type HomeroomAssignment,
  type StaffProfile,
} from "../../shared/schemas.ts";
import type { StudentRecord } from "../../shared/students.ts";
import {
  recordAbsenceForUnrecordedStudent,
  recordBulkAbsenceForUnrecordedStudents,
} from "../lib/attendance-absence.ts";
import {
  decodeFirestoreFields,
  type FirestoreClient,
  type FirestoreFilter,
  type FirestoreTransactionContext,
  type StructuredQuery,
} from "../lib/firestore.ts";

const SCHOOL_DATE = "2026-08-18"; // Tuesday (effective day)
const HOLIDAY_DATE = "2026-08-17"; // Monday marked holiday
const SUNDAY_DATE = "2026-08-16"; // Non-effective day (Sun)
const FUTURE_DATE = "2026-08-19"; // Tomorrow relative to `NOW`
const NOW = new Date("2026-08-18T02:00:00.000Z"); // 09:00 Asia/Jakarta on 2026-08-18

function matchesFilter(data: Record<string, unknown>, where?: FirestoreFilter): boolean {
  if (!where) {
    return true;
  }
  if (where.fieldFilter) {
    const fieldValue = data[where.fieldFilter.field.fieldPath];
    const target = decodeFirestoreFields({ v: where.fieldFilter.value }).v;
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

function createMemoryFirestore(initialDocs: Record<string, Record<string, unknown>>) {
  const docs = new Map<string, Record<string, unknown>>(
    Object.entries(initialDocs).map(([path, data]) => [path, structuredClone(data)]),
  );
  const writtenPaths: string[] = [];

  const client: FirestoreClient = {
    getAccessToken: async () => "mock-token",
    getDocument: async <T>(path: string) => {
      const value = docs.get(path);
      if (!value) {
        return { exists: false, data: null };
      }
      return { exists: true, data: structuredClone(value) as T };
    },
    setDocument: async (path, data) => {
      docs.set(path, structuredClone(data));
      writtenPaths.push(path);
    },
    patchDocument: async (path, partialData) => {
      const existing = docs.get(path) ?? {};
      docs.set(path, { ...existing, ...structuredClone(partialData) });
      writtenPaths.push(path);
    },
    deleteDocument: async (path) => {
      docs.delete(path);
    },
    runQuery: async <T>(structuredQuery: StructuredQuery, parentPath = "") => {
      const collectionId = structuredQuery.from[0]?.collectionId ?? "";
      const prefix = parentPath ? `${parentPath}/${collectionId}/` : `${collectionId}/`;
      const rows: Array<{ id: string; path: string; data: T }> = [];
      for (const [docPath, data] of docs.entries()) {
        if (!docPath.startsWith(prefix)) {
          continue;
        }
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes("/")) {
          continue;
        }
        if (matchesFilter(data, structuredQuery.where)) {
          rows.push({ id: remainder, path: docPath, data: structuredClone(data) as T });
        }
      }
      return rows;
    },
    countQuery: async () => 0,
    beginTransaction: async () => "tx-mock",
    commitTransaction: async () => undefined,
    runTransaction: async <T>(fn: (tx: FirestoreTransactionContext) => Promise<T>) => {
      const pendingOps: Array<() => void> = [];
      const tx: FirestoreTransactionContext = {
        get: async <U>(path: string) => {
          const value = docs.get(path);
          if (!value) {
            return { exists: false, data: null };
          }
          return { exists: true, data: structuredClone(value) as U };
        },
        create: (path, data) => {
          pendingOps.push(() => {
            docs.set(path, structuredClone(data));
            writtenPaths.push(path);
          });
        },
        set: (path, data) => {
          pendingOps.push(() => {
            docs.set(path, structuredClone(data));
            writtenPaths.push(path);
          });
        },
        update: (path, partialData) => {
          pendingOps.push(() => {
            const existing = docs.get(path) ?? {};
            docs.set(path, { ...existing, ...structuredClone(partialData) });
            writtenPaths.push(path);
          });
        },
        delete: (path) => {
          pendingOps.push(() => {
            docs.delete(path);
          });
        },
      };
      const result = await fn(tx);
      for (const op of pendingOps) {
        op();
      }
      return result;
    },
  };

  return {
    firestore: client,
    docs,
    writtenPaths,
    readDoc: <T>(path: string): T | null => (docs.get(path) as T | undefined) ?? null,
    listSubdocs: <T>(prefix: string): T[] => {
      const items: T[] = [];
      for (const [path, data] of docs.entries()) {
        if (path.startsWith(prefix)) {
          items.push(data as T);
        }
      }
      return items;
    },
  };
}

function makeStaff(
  overrides: Partial<StaffProfile> & Pick<StaffProfile, "uid" | "roles">,
): StaffProfile {
  return {
    name: overrides.name ?? "Staf Uji",
    username: overrides.username ?? "staf.uji",
    allowedGoogleEmail: null,
    hasPassword: true,
    active: true,
    homeroomClassName: null,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeStudent(
  overrides: Partial<StudentRecord> &
    Pick<StudentRecord, "id" | "nisn" | "name" | "classId" | "className">,
): StudentRecord {
  return {
    nis: null,
    nameLower: overrides.name.toLowerCase(),
    gender: "L",
    birthDate: "2013-05-10",
    academicYear: "2026/2027",
    active: true,
    lastAttendanceDate: null,
    photoUpdatedAt: null,
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z",
    createdBy: "staff-admin",
    updatedBy: "staff-admin",
    ...overrides,
  };
}

function seedBaseDocs(extra: Record<string, Record<string, unknown>> = {}) {
  const activeAssignment: HomeroomAssignment = {
    id: "asg-hendro-7a",
    staffUid: "staff-wali-hendro",
    classId: "7a",
    className: "7A",
    academicYear: "2026/2027",
    startDate: "2026-07-15",
    endDate: null,
    active: true,
  };
  const formerAssignment: HomeroomAssignment = {
    id: "asg-sari-7a-old",
    staffUid: "staff-wali-lama",
    classId: "7a",
    className: "7A",
    academicYear: "2026/2027",
    startDate: "2026-07-15",
    endDate: "2026-08-10",
    active: false,
  };

  return {
    "settings/school": {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    },
    [`schoolDays/${HOLIDAY_DATE}`]: {
      date: HOLIDAY_DATE,
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "national",
      source: "kalender",
      groupId: null,
      updatedAt: "2026-07-01T00:00:00.000Z",
      updatedBy: "staff-admin",
    },
    "classAssignments/asg-hendro-7a": activeAssignment as unknown as Record<string, unknown>,
    "classAssignments/asg-sari-7a-old": formerAssignment as unknown as Record<string, unknown>,
    "students/stu-aisyah": makeStudent({
      id: "stu-aisyah",
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      classId: "2026-2027_7a",
      className: "7A",
      lastAttendanceDate: "2026-08-14",
    }) as unknown as Record<string, unknown>,
    "students/stu-bima": makeStudent({
      id: "stu-bima",
      nisn: "0091234562",
      name: "Bima Prasetyo",
      classId: "2026-2027_7a",
      className: "7A",
      lastAttendanceDate: "2026-08-20",
    }) as unknown as Record<string, unknown>,
    "students/stu-dimas": makeStudent({
      id: "stu-dimas",
      nisn: "0081234564",
      name: "Dimas Saputra",
      classId: "2026-2027_8b",
      className: "8B",
      lastAttendanceDate: null,
    }) as unknown as Record<string, unknown>,
    "students/stu-nonaktif": makeStudent({
      id: "stu-nonaktif",
      nisn: "0081234565",
      name: "Citra Lestari",
      gender: "P",
      classId: "2026-2027_7a",
      className: "7A",
      active: false,
    }) as unknown as Record<string, unknown>,
    ...extra,
  };
}

describe("attendance-absence helpers (ABS-32)", () => {
  it("mengizinkan wali kelas aktif mencatat Sakit dan menulis jejak changes before.status = null", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const homeroom = makeStaff({
      uid: "staff-wali-hendro",
      name: "Hendro Wijaya, S.Pd.",
      roles: ["homeroom_teacher"],
    });

    const outcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: homeroom,
      dateKey: SCHOOL_DATE,
      studentId: "stu-aisyah",
      status: "sick",
      reason: "  Surat sakit dari orang tua sudah diterima.  ",
      now: NOW,
    });

    expect(outcome.kind).toBe("recorded");
    if (outcome.kind !== "recorded") {
      return;
    }
    expect(outcome.httpStatus).toBe(201);
    expect(outcome.payload.entry).toMatchObject({
      studentId: "stu-aisyah",
      dateKey: SCHOOL_DATE,
      status: "sick",
      arrivalTime: null,
      source: "correction",
      reason: "Surat sakit dari orang tua sudah diterima.",
      recordedBy: homeroom.uid,
      recordedByName: homeroom.name,
    });
    expect(outcome.payload.change).toMatchObject({
      dateKey: SCHOOL_DATE,
      studentId: "stu-aisyah",
      actorUid: homeroom.uid,
      before: { status: null, arrivalTime: null, source: null, reason: null },
      after: {
        status: "sick",
        arrivalTime: null,
        source: "correction",
        reason: "Surat sakit dari orang tua sudah diterima.",
      },
    });

    const storedChanges = store.listSubdocs<AttendanceChangeRecord>(
      `attendanceDays/${SCHOOL_DATE}/entries/stu-aisyah/changes/`,
    );
    expect(storedChanges).toHaveLength(1);
    expect(storedChanges[0]?.before.status).toBeNull();

    const updatedStudent = store.readDoc<StudentRecord>("students/stu-aisyah");
    expect(updatedStudent?.lastAttendanceDate).toBe(SCHOOL_DATE);
  });

  it("tidak menimpa lastAttendanceDate jika nilai siswa sudah lebih baru", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const admin = makeStaff({ uid: "staff-admin", name: "Rina Kusuma", roles: ["admin"] });

    const outcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: SCHOOL_DATE,
      studentId: "stu-bima",
      status: "excused",
      reason: "Izin mengikuti lomba daerah.",
      now: NOW,
    });

    expect(outcome.kind).toBe("recorded");
    const student = store.readDoc<StudentRecord>("students/stu-bima");
    expect(student?.lastAttendanceDate).toBe("2026-08-20");
  });

  it("mengizinkan admin mencatat ketidakhadiran di kelas mana saja", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const admin = makeStaff({ uid: "staff-admin", name: "Rina Kusuma", roles: ["admin"] });

    const outcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: SCHOOL_DATE,
      studentId: "stu-dimas",
      status: "absent",
      reason: "Tidak ada kabar dari keluarga sampai siang.",
      now: NOW,
    });

    expect(outcome.kind).toBe("recorded");
    const updatedStudent = store.readDoc<StudentRecord>("students/stu-dimas");
    expect(updatedStudent?.lastAttendanceDate).toBe(SCHOOL_DATE);
  });

  it("menolak wali kelas lama, TU, dan kepala sekolah dengan 403", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const actors = [
      makeStaff({ uid: "staff-wali-lama", roles: ["homeroom_teacher"] }),
      makeStaff({ uid: "staff-tu", roles: ["tu"] }),
      makeStaff({ uid: "staff-kepsek", roles: ["headmaster"] }),
    ];

    for (const actor of actors) {
      const outcome = await recordAbsenceForUnrecordedStudent({
        firestore: store.firestore,
        actor,
        dateKey: SCHOOL_DATE,
        studentId: "stu-aisyah",
        status: "sick",
        reason: "Sakit demam sejak pagi.",
        now: NOW,
      });
      expect(outcome).toMatchObject({
        kind: "rejected",
        httpStatus: 403,
        error: { code: "FORBIDDEN" },
      });
    }
    expect(store.writtenPaths).toEqual([]);
  });

  it("menolak hari libur, hari non-efektif, dan tanggal masa depan dengan 422", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const admin = makeStaff({ uid: "staff-admin", roles: ["admin"] });

    const holidayOutcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: HOLIDAY_DATE,
      studentId: "stu-aisyah",
      status: "sick",
      reason: "Sakit demam.",
      now: NOW,
    });
    expect(holidayOutcome).toMatchObject({
      kind: "rejected",
      httpStatus: 422,
      error: { code: "NOT_SCHOOL_DAY" },
    });

    const sundayOutcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: SUNDAY_DATE,
      studentId: "stu-aisyah",
      status: "excused",
      reason: "Izin keluarga.",
      now: NOW,
    });
    expect(sundayOutcome).toMatchObject({
      kind: "rejected",
      httpStatus: 422,
      error: { code: "NOT_SCHOOL_DAY" },
    });

    const futureOutcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: FUTURE_DATE,
      studentId: "stu-aisyah",
      status: "excused",
      reason: "Izin acara keluarga besok.",
      now: NOW,
    });
    expect(futureOutcome).toMatchObject({
      kind: "rejected",
      httpStatus: 422,
      error: { code: "FUTURE_DATE" },
    });
  });

  it("menolak siswa nonaktif dengan 404 dan catatan yang sudah ada dengan 409", async () => {
    const existingEntry: AttendanceEntryRecord = {
      id: "stu-aisyah",
      dateKey: SCHOOL_DATE,
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:50",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-17T23:50:00.000Z",
      recordedBy: "staff-piket",
      recordedByName: "Budi Santoso",
      updatedAt: "2026-08-17T23:50:00.000Z",
      updatedBy: "staff-piket",
    };
    const store = createMemoryFirestore(
      seedBaseDocs({
        [`attendanceDays/${SCHOOL_DATE}/entries/stu-aisyah`]: existingEntry as unknown as Record<
          string,
          unknown
        >,
      }),
    );
    const admin = makeStaff({ uid: "staff-admin", roles: ["admin"] });

    const inactiveOutcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: SCHOOL_DATE,
      studentId: "stu-nonaktif",
      status: "absent",
      reason: "Sudah pindah sekolah.",
      now: NOW,
    });
    expect(inactiveOutcome).toMatchObject({
      kind: "rejected",
      httpStatus: 404,
      error: { code: "NOT_FOUND" },
    });

    const alreadyOutcome = await recordAbsenceForUnrecordedStudent({
      firestore: store.firestore,
      actor: admin,
      dateKey: SCHOOL_DATE,
      studentId: "stu-aisyah",
      status: "sick",
      reason: "Surat sakit datang terlambat.",
      now: NOW,
    });
    expect(alreadyOutcome).toMatchObject({
      kind: "rejected",
      httpStatus: 409,
      error: { code: "ALREADY_RECORDED" },
    });
  });

  it("bulk menolak seluruh batch dengan 403 sebelum menulis jika ada satu siswa di luar kelas wali", async () => {
    const store = createMemoryFirestore(seedBaseDocs());
    const homeroom = makeStaff({
      uid: "staff-wali-hendro",
      name: "Hendro Wijaya, S.Pd.",
      roles: ["homeroom_teacher"],
    });

    const outcome = await recordBulkAbsenceForUnrecordedStudents({
      firestore: store.firestore,
      actor: homeroom,
      dateKey: SCHOOL_DATE,
      studentIds: ["stu-aisyah", "stu-dimas"],
      status: "absent",
      reason: "Tidak ada keterangan sampai batas akhir.",
      now: NOW,
    });

    expect(outcome).toMatchObject({
      kind: "rejected",
      httpStatus: 403,
      error: { code: "FORBIDDEN" },
    });
    expect(store.writtenPaths).toEqual([]);
  });

  it("bulk melewati siswa yang sudah tercatat, menghapus duplikat ID, dan mencatat sisanya", async () => {
    const existingEntry: AttendanceEntryRecord = {
      id: "stu-aisyah",
      dateKey: SCHOOL_DATE,
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:48",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-17T23:48:00.000Z",
      recordedBy: "staff-piket",
      recordedByName: "Budi Santoso",
      updatedAt: "2026-08-17T23:48:00.000Z",
      updatedBy: "staff-piket",
    };
    const store = createMemoryFirestore(
      seedBaseDocs({
        [`attendanceDays/${SCHOOL_DATE}/entries/stu-aisyah`]: existingEntry as unknown as Record<
          string,
          unknown
        >,
      }),
    );
    const homeroom = makeStaff({
      uid: "staff-wali-hendro",
      name: "Hendro Wijaya, S.Pd.",
      roles: ["homeroom_teacher"],
    });

    const outcome = await recordBulkAbsenceForUnrecordedStudents({
      firestore: store.firestore,
      actor: homeroom,
      dateKey: SCHOOL_DATE,
      studentIds: ["stu-aisyah", "stu-bima", "stu-bima"],
      status: "excused",
      reason: "Izin kegiatan OSIS di luar sekolah.",
      now: NOW,
    });

    expect(outcome.kind).toBe("recorded");
    if (outcome.kind !== "recorded") {
      return;
    }
    expect(outcome.httpStatus).toBe(200);
    expect(outcome.payload.skippedAlreadyRecorded).toEqual(["stu-aisyah"]);
    expect(outcome.payload.recorded).toHaveLength(1);
    expect(outcome.payload.recorded[0]?.entry).toMatchObject({
      studentId: "stu-bima",
      status: "excused",
      source: "correction",
      arrivalTime: null,
    });
  });
});
