import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceChangeRecord, AttendanceEntryRecord } from "../../shared/attendance.ts";
import type {
  BackupCreateResponse,
  BackupRestorePreview,
  BackupRestoreResponse,
} from "../../shared/backups.ts";
import type { StaffRole } from "../../shared/domain.ts";
import type {
  AttachmentAccessLog,
  LeaveGroupRecord,
  LeaveRequestRecord,
} from "../../shared/leaves.ts";
import {
  DEFAULT_PRIVACY_NOTICE_TEXT,
  DEFAULT_SCHOOL_SETTINGS,
  type HolidayEntry,
  type SchoolSettings,
  type SchoolYearRecord,
} from "../../shared/schemas.ts";
import type { ClassRecord, StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { app } from "../index.ts";
import type { StoredClassAssignmentDoc, StoredStaffDoc } from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { backupLeaveAttachmentStoreKey } from "../lib/leave-attachments.ts";
import { CSRF_HEADER_NAME, createSessionToken, SESSION_COOKIE_NAME } from "../lib/session.ts";

interface MockDoc {
  fields: Record<string, FirestoreValue>;
}

function matchesFilter(data: Record<string, unknown>, where?: StructuredQuery["where"]): boolean {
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

function createMockR2Bucket(): {
  bucket: R2Bucket;
  objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata }>;
} {
  const objects = new Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata }>();

  const bucket = {
    put: async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      opts?: R2PutOptions,
    ) => {
      const buffer =
        value instanceof ArrayBuffer
          ? value.slice(0)
          : typeof value === "string"
            ? new TextEncoder().encode(value).buffer
            : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      objects.set(key, {
        data: buffer as ArrayBuffer,
        metadata: opts?.httpMetadata as R2HTTPMetadata | undefined,
      });
      return { key } as unknown as R2Object;
    },
    get: async (key: string) => {
      const entry = objects.get(key);
      if (!entry) {
        return null;
      }
      return {
        key,
        body: new Blob([entry.data]).stream(),
        httpMetadata: entry.metadata,
        arrayBuffer: async () => entry.data.slice(0),
        text: async () => new TextDecoder().decode(entry.data),
      } as unknown as R2ObjectBody;
    },
    delete: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        objects.delete(key);
      }
    },
    list: async (opts?: R2ListOptions) => {
      const prefix = opts?.prefix ?? "";
      const listed = [...objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key }) as R2Object);
      return {
        objects: listed,
        truncated: false,
        delimitedPrefixes: [],
      } as unknown as R2Objects;
    },
  } as unknown as R2Bucket;

  return { bucket, objects };
}

describe("Restore API (/api/admin/backups/:id/restore) pemulihan data sekolah", () => {
  const PROJECT_ID = "prima-restore-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";
  const SCHOOL_NAME = "SMP Negeri 1 Dawe Kudus";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;
  let r2Objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata }>;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
  }

  async function makeStaffAuthHeaders(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
    allowedGoogleEmail?: string | null;
  }): Promise<Record<string, string>> {
    const nowIso = "2026-08-01T00:00:00.000Z";
    const staffDoc: StoredStaffDoc = {
      uid: staff.uid,
      name: staff.name,
      username: staff.username,
      allowedGoogleEmail: staff.allowedGoogleEmail ?? null,
      hasPassword: true,
      roles: staff.roles,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    putDoc(`staff/${staff.uid}`, staffDoc as unknown as Record<string, unknown>);
    putDoc(`staffUsernames/${staff.username}`, { uid: staff.uid });
    if (staff.allowedGoogleEmail) {
      putDoc(`staffGoogleEmails/${staff.allowedGoogleEmail}`, {
        uid: staff.uid,
        email: staff.allowedGoogleEmail,
        updatedAt: nowIso,
      });
    }

    const csrf = `csrf-${staff.uid}`;
    const { token } = await createSessionToken(SESSION_SECRET, staff.uid, csrf);
    return {
      Origin: ORIGIN,
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
      "Content-Type": "application/json",
    };
  }

  function seedSchoolData(): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: SCHOOL_NAME,
    });
    putDoc("settings/bootstrap", { completed: true });

    const holiday: HolidayEntry = {
      date: "2026-08-17",
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "national",
      source: "manual",
      groupId: null,
      updatedAt: seededAt,
      updatedBy: "staff-admin-rina",
    };
    putDoc("schoolDays/2026-08-17", holiday as unknown as Record<string, unknown>);

    const classRecord: ClassRecord = {
      id: "2026-2027_7a",
      name: "7A",
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    };
    putDoc(`classes/${classRecord.id}`, classRecord as unknown as Record<string, unknown>);

    const assignment: StoredClassAssignmentDoc = {
      id: "2026-2027_7a_wali",
      staffUid: "staff-wali-rina",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-15",
      endDate: null,
      active: true,
    };
    putDoc(`classAssignments/${assignment.id}`, assignment as unknown as Record<string, unknown>);

    const student: StudentRecord = {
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
      lastAttendanceDate: "2026-08-18",
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    const nisnIndex: StudentNisnIndexDoc = {
      nisn: student.nisn,
      studentId: student.id,
      createdAt: seededAt,
      updatedAt: seededAt,
    };
    putDoc(`studentNisns/${student.nisn}`, nisnIndex as unknown as Record<string, unknown>);

    const entry: AttendanceEntryRecord = {
      id: student.id,
      dateKey: "2026-08-18",
      studentId: student.id,
      nisn: student.nisn,
      studentName: student.name,
      classId: student.classId,
      className: student.className,
      academicYear: student.academicYear,
      status: "late",
      arrivalTime: "07:12",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-18T00:12:00.000Z",
      recordedBy: "staff-piket-budi",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-18T00:12:00.000Z",
      updatedBy: "staff-piket-budi",
    };
    putDoc("attendanceDays/2026-08-18", { dateKey: "2026-08-18" });
    putDoc(
      `attendanceDays/2026-08-18/entries/${student.id}`,
      entry as unknown as Record<string, unknown>,
    );

    const change: AttendanceChangeRecord = {
      id: "chg-1",
      dateKey: "2026-08-18",
      studentId: student.id,
      actorUid: "staff-wali-rina",
      actorName: "Rina Kusuma, S.Pd.",
      changedAt: "2026-08-18T02:00:00.000Z",
      reason: "Surat izin dari orang tua sudah diterima wali kelas.",
      before: {
        status: "late",
        arrivalTime: "07:12",
        source: "qr_scan",
        reason: null,
      },
      after: {
        status: "excused",
        arrivalTime: "07:12",
        source: "correction",
        reason: "Surat izin dari orang tua sudah diterima wali kelas.",
      },
    };
    putDoc(
      `attendanceDays/2026-08-18/entries/${student.id}/changes/${change.id}`,
      change as unknown as Record<string, unknown>,
    );
  }

  async function createBackup(headers: Record<string, string>): Promise<BackupCreateResponse> {
    const created = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers },
      env,
    );
    expect(created.status).toBe(201);
    return (await created.json()) as BackupCreateResponse;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T15:04:05.000Z"));
    clearGoogleTokenCache();

    docs = new Map();
    const mockR2 = createMockR2Bucket();
    r2Objects = mockR2.objects;

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);

    env = {
      STORAGE: mockR2.bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-restore-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    seedSchoolData();

    const dbRoot = `projects/${PROJECT_ID}/databases/(default)/documents`;
    const dbPrefix = `${dbRoot}/`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        const method = init?.method ?? "GET";

        if (url.hostname === "oauth2.googleapis.com") {
          return new Response(
            JSON.stringify({ access_token: "mock-google-access-token", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.hostname === "firestore.googleapis.com") {
          const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));

          if (decodedPath.endsWith(":beginTransaction")) {
            return new Response(JSON.stringify({ transaction: `tx-${Math.random()}` }), {
              status: 200,
            });
          }

          if (decodedPath.endsWith(":rollback")) {
            return new Response("{}", { status: 200 });
          }

          if (decodedPath.endsWith(":commit")) {
            const body = JSON.parse(String(init?.body ?? "{}")) as { writes: FirestoreWrite[] };
            for (const write of body.writes ?? []) {
              if (write.delete) {
                docs.delete(write.delete.slice(dbPrefix.length));
              } else if (write.update) {
                const rel = write.update.name.slice(dbPrefix.length);
                docs.set(rel, { fields: write.update.fields });
              }
            }
            return new Response("{}", { status: 200 });
          }

          if (decodedPath.endsWith(":runQuery")) {
            const targetWithoutSuffix = decodedPath.slice(0, -":runQuery".length);
            const parentRel =
              targetWithoutSuffix === dbRoot
                ? ""
                : targetWithoutSuffix.startsWith(dbPrefix)
                  ? targetWithoutSuffix.slice(dbPrefix.length)
                  : "";

            const { structuredQuery } = JSON.parse(String(init?.body ?? "{}")) as {
              structuredQuery: StructuredQuery;
            };
            const collectionId = structuredQuery.from[0]?.collectionId ?? "";
            const allDescendants = Boolean(structuredQuery.from[0]?.allDescendants);
            const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;

            const results: Array<{
              document: { name: string; fields: Record<string, FirestoreValue> };
            }> = [];

            for (const [docPath, doc] of docs.entries()) {
              if (allDescendants) {
                const parts = docPath.split("/");
                const collectionIndex = parts.lastIndexOf(collectionId);
                if (collectionIndex < 0 || collectionIndex !== parts.length - 2) {
                  continue;
                }
                if (parentRel && !docPath.startsWith(`${parentRel}/`)) {
                  continue;
                }
              } else {
                if (!docPath.startsWith(prefix)) {
                  continue;
                }
                const sub = docPath.slice(prefix.length);
                if (sub.includes("/")) {
                  continue;
                }
              }
              const decoded = decodeFirestoreFields(doc.fields);
              if (matchesFilter(decoded, structuredQuery.where)) {
                results.push({
                  document: { name: `${dbPrefix}${docPath}`, fields: doc.fields },
                });
              }
            }

            if (results.length === 0) {
              return new Response(JSON.stringify([{ readTime: new Date().toISOString() }]), {
                status: 200,
              });
            }
            return new Response(JSON.stringify(results), { status: 200 });
          }

          const relPath = decodedPath.slice(dbPrefix.length);
          if (method === "GET") {
            const existing = docs.get(relPath);
            if (!existing) {
              return new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), {
                status: 404,
              });
            }
            return new Response(
              JSON.stringify({ name: `${dbPrefix}${relPath}`, fields: existing.fields }),
              { status: 200 },
            );
          }

          if (method === "PATCH") {
            const exists = docs.has(relPath);
            const requiredExists = url.searchParams.get("currentDocument.exists");
            if (requiredExists === "false" && exists) {
              return new Response(
                JSON.stringify({ error: { code: 409, status: "ALREADY_EXISTS" } }),
                { status: 409 },
              );
            }
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              fields?: Record<string, FirestoreValue>;
            };
            docs.set(relPath, { fields: body.fields ?? {} });
            return new Response(JSON.stringify({ name: `${dbPrefix}${relPath}` }), { status: 200 });
          }

          if (method === "DELETE") {
            docs.delete(relPath);
            return new Response("{}", { status: 200 });
          }
        }

        return new Response("Not mocked", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("menolak pratinjau dan pemulihan untuk TU", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
      allowedGoogleEmail: "rina.admin@contoh.sch.id",
    });
    const created = await createBackup(adminHeaders);

    const tuHeaders = await makeStaffAuthHeaders({
      uid: "staff-tu-siti",
      name: "Siti Rahmawati",
      username: "tu.siti",
      roles: ["tu"],
    });

    const preview = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore-preview`,
      { method: "GET", headers: { Cookie: tuHeaders.Cookie ?? "" } },
      env,
    );
    expect(preview.status).toBe(403);

    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: tuHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restore.status).toBe(403);
  });

  it("menolak pemulihan tanpa CSRF", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const created = await createBackup(adminHeaders);

    const noCsrf = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: adminHeaders.Cookie ?? "",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(noCsrf.status).toBe(403);
  });

  it("menolak konfirmasi nama sekolah yang salah", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const created = await createBackup(adminHeaders);
    vi.setSystemTime(new Date("2026-12-26T15:05:00.000Z"));

    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: "Sekolah Lain" }),
      },
      env,
    );
    expect(restore.status).toBe(400);
    const body = (await restore.json()) as { message: string };
    expect(body.message).toContain("Nama sekolah tidak cocok");
    expect(r2Objects.has("backups/manual-20261226T150500Z/snapshot.json")).toBe(false);
    expect(readDoc<StudentRecord>("students/stu-aisyah")?.name).toBe("Aisyah Putri Ramadhani");
  });

  it("membuat cadangan pengaman, mengganti data sekolah, dan membangun ulang indeks email Google", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
      allowedGoogleEmail: "rina.admin@contoh.sch.id",
    });

    const photoBytes = new TextEncoder().encode("foto-aisyah-fiktif").buffer;
    r2Objects.set("students/stu-aisyah", {
      data: photoBytes,
      metadata: { contentType: "image/jpeg" },
    });

    const created = await createBackup(adminHeaders);
    const manifestJson = JSON.parse(
      new TextDecoder().decode(r2Objects.get(`backups/${created.backup.id}/manifest.json`)?.data),
    ) as { photoRefs?: Array<{ studentId: string; key: string }> };
    const aisyahRef = manifestJson.photoRefs?.find((ref) => ref.studentId === "stu-aisyah");
    expect(aisyahRef?.key.startsWith("backups/photo-store/stu-aisyah__")).toBe(true);
    expect(aisyahRef ? r2Objects.has(aisyahRef.key) : false).toBe(true);

    const preview = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore-preview`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(preview.status).toBe(200);
    const previewBody = (await preview.json()) as BackupRestorePreview;
    expect(previewBody.schoolName).toBe(SCHOOL_NAME);
    expect(previewBody.backupCounts.students).toBe(1);
    expect(previewBody.currentCounts.photos).toBe(1);
    expect(previewBody.backupCounts.photos).toBe(1);

    const bima: StudentRecord = {
      id: "stu-bima",
      nisn: "0091234562",
      nis: "1002",
      name: "Bima Prasetyo",
      nameLower: "bima prasetyo",
      gender: "L",
      birthDate: "2013-08-21",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    putDoc(`students/${bima.id}`, bima as unknown as Record<string, unknown>);
    putDoc(`studentNisns/${bima.nisn}`, {
      nisn: bima.nisn,
      studentId: bima.id,
      createdAt: bima.createdAt,
      updatedAt: bima.updatedAt,
    });
    putDoc("staff/staff-tu-siti", {
      uid: "staff-tu-siti",
      name: "Siti Rahmawati",
      username: "tu.siti",
      allowedGoogleEmail: "siti.tu@contoh.sch.id",
      hasPassword: true,
      roles: ["tu"],
      active: true,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    putDoc("staffGoogleEmails/siti.tu@contoh.sch.id", {
      uid: "staff-tu-siti",
      email: "siti.tu@contoh.sch.id",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    docs.delete("staffGoogleEmails/rina.admin@contoh.sch.id");
    r2Objects.set("students/stu-bima", {
      data: new TextEncoder().encode("foto-bima-fiktif").buffer,
      metadata: { contentType: "image/jpeg" },
    });
    r2Objects.delete("students/stu-aisyah");

    vi.setSystemTime(new Date("2026-12-26T15:06:07.000Z"));
    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: `  ${SCHOOL_NAME}  ` }),
      },
      env,
    );
    expect(restore.status).toBe(200);
    const payload = (await restore.json()) as BackupRestoreResponse;
    expect(payload.restoredBackupId).toBe(created.backup.id);
    expect(payload.safetyBackupId).toBe("manual-20261226T150607Z");
    expect(r2Objects.has(`backups/${payload.safetyBackupId}/snapshot.json`)).toBe(true);

    const safetySnapshot = new TextDecoder().decode(
      r2Objects.get(`backups/${payload.safetyBackupId}/snapshot.json`)?.data,
    );
    expect(safetySnapshot).toContain("Bima Prasetyo");

    expect(readDoc<StudentRecord>("students/stu-aisyah")?.nisn).toBe("0091234561");
    expect(docs.has("students/stu-bima")).toBe(false);
    expect(docs.has("studentNisns/0091234562")).toBe(false);
    expect(docs.has("staff/staff-tu-siti")).toBe(false);
    expect(docs.has("staffGoogleEmails/siti.tu@contoh.sch.id")).toBe(false);
    expect(readDoc<{ uid: string }>("staffGoogleEmails/rina.admin@contoh.sch.id")?.uid).toBe(
      "staff-admin-rina",
    );
    expect(readDoc<StoredStaffDoc>("staff/staff-admin-rina")?.hasPassword).toBe(true);
    expect(docs.has("settings/restore")).toBe(false);
    expect(r2Objects.has("students/stu-aisyah")).toBe(true);
    expect(r2Objects.has("students/stu-bima")).toBe(false);
    expect(new TextDecoder().decode(r2Objects.get("students/stu-aisyah")?.data)).toBe(
      "foto-aisyah-fiktif",
    );
  });

  it("menolak cadangan yang tidak menyisakan admin aktif", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const created = await createBackup(adminHeaders);

    const snapshotKey = `backups/${created.backup.id}/snapshot.json`;
    const snapshot = JSON.parse(new TextDecoder().decode(r2Objects.get(snapshotKey)?.data)) as {
      staff: Array<{ active: boolean; roles: string[] }>;
    };
    for (const person of snapshot.staff) {
      if (person.roles.includes("admin")) {
        person.active = false;
      }
    }
    r2Objects.set(snapshotKey, {
      data: new TextEncoder().encode(`${JSON.stringify(snapshot, null, 2)}\n`).buffer,
    });

    vi.setSystemTime(new Date("2026-12-26T15:07:00.000Z"));
    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restore.status).toBe(400);
    const body = (await restore.json()) as { message: string };
    expect(body.message).toContain("admin aktif");
    expect(r2Objects.has("backups/manual-20261226T150700Z/snapshot.json")).toBe(false);
    expect(readDoc<StoredStaffDoc>("staff/staff-admin-rina")?.active).toBe(true);
  });

  it("menolak tulis data siswa saat kunci pemulihan aktif", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    putDoc("settings/restore", {
      active: true,
      backupId: "manual-20261226T150405Z",
      actorUid: "staff-admin-rina",
      startedAt: "2026-12-26T15:04:05.000Z",
    });

    const blocked = await app.request(
      `${ORIGIN}/api/students`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          nisn: "0091234562",
          name: "Bima Prasetyo",
          gender: "L",
          classId: "2026-2027_7a",
          active: true,
        }),
      },
      env,
    );
    expect(blocked.status).toBe(409);
    const body = (await blocked.json()) as { message: string };
    expect(body.message).toContain("Pemulihan data sekolah sedang berjalan");
    expect(body.message).toContain("Anda");
  });

  it("memulihkan cadangan lama tanpa photoRefs dari backups/{id}/photos/ (ABS-29)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const created = await createBackup(adminHeaders);
    const manifestKey = `backups/${created.backup.id}/manifest.json`;
    const parsedManifest = JSON.parse(
      new TextDecoder().decode(r2Objects.get(manifestKey)?.data),
    ) as Record<string, unknown>;
    delete parsedManifest.photoRefs;
    r2Objects.set(manifestKey, {
      data: new TextEncoder().encode(`${JSON.stringify(parsedManifest)}\n`).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    const legacyPhotoBytes = new TextEncoder().encode("foto-legacy-aisyah").buffer;
    r2Objects.set(`backups/${created.backup.id}/photos/stu-aisyah`, {
      data: legacyPhotoBytes,
      metadata: { contentType: "image/jpeg" },
    });
    r2Objects.delete("students/stu-aisyah");

    const previewRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore-preview`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as BackupRestorePreview;
    expect(previewBody.backupCounts.photos).toBe(1);

    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(r2Objects.has("students/stu-aisyah")).toBe(true);
    expect(new TextDecoder().decode(r2Objects.get("students/stu-aisyah")?.data)).toBe(
      "foto-legacy-aisyah",
    );
  });

  it("membatalkan pemulihan sebelum mengubah dokumen siswa bila berkas foto cadangan hilang", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const current = readDoc<StudentRecord>("students/stu-aisyah");
    expect(current).not.toBeNull();
    putDoc("students/stu-aisyah", {
      ...(current as StudentRecord),
      photoUpdatedAt: "2026-08-01T00:00:00.000Z",
    });
    r2Objects.set("students/stu-aisyah", {
      data: new TextEncoder().encode("foto-aisyah-fiktif").buffer,
      metadata: { contentType: "image/jpeg" },
    });

    const created = await createBackup(adminHeaders);
    const manifest = JSON.parse(
      new TextDecoder().decode(r2Objects.get(`backups/${created.backup.id}/manifest.json`)?.data),
    ) as { photoRefs?: Array<{ studentId: string; key: string }> };
    const aisyahRef = manifest.photoRefs?.find((ref) => ref.studentId === "stu-aisyah");
    expect(aisyahRef?.key).toBeTruthy();
    r2Objects.delete(aisyahRef?.key ?? "");

    putDoc("students/stu-aisyah", {
      ...(readDoc<StudentRecord>("students/stu-aisyah") as StudentRecord),
      name: "Citra Lestari",
      nameLower: "citra lestari",
      photoUpdatedAt: "2026-12-01T00:00:00.000Z",
    });
    const farhan: StudentRecord = {
      id: "stu-farhan",
      nisn: "0091234564",
      nis: "1004",
      name: "Farhan Nugroho",
      nameLower: "farhan nugroho",
      gender: "L",
      birthDate: "2013-03-03",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    putDoc(`students/${farhan.id}`, farhan as unknown as Record<string, unknown>);

    const fetchBefore = globalThis.fetch;
    let studentDocWrites = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        const method = init?.method ?? "GET";
        if (
          url.hostname === "firestore.googleapis.com" &&
          (method === "PATCH" || method === "DELETE") &&
          /\/documents\/students\/[^/]+$/.test(decodeURIComponent(url.pathname))
        ) {
          studentDocWrites += 1;
        }
        return fetchBefore(input, init);
      }),
    );

    vi.setSystemTime(new Date("2026-12-26T15:08:09.000Z"));
    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restore.status).toBe(400);
    const body = (await restore.json()) as { message: string };
    expect(body.message).toContain("Pemulihan dibatalkan");
    expect(body.message).toContain("Data sekolah tidak diubah");
    expect(studentDocWrites).toBe(0);
    expect(readDoc<StudentRecord>("students/stu-aisyah")?.name).toBe("Citra Lestari");
    expect(readDoc<StudentRecord>("students/stu-farhan")?.name).toBe("Farhan Nugroho");
    expect(docs.has("settings/restore")).toBe(false);
    expect(r2Objects.has("backups/manual-20261226T150809Z/snapshot.json")).toBe(true);
    expect(r2Objects.has(aisyahRef?.key ?? "")).toBe(false);
  });

  it("mengembalikan nama siswa dari cadangan pengaman bila pemulihan gagal setelah menulis", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    r2Objects.set("students/stu-aisyah", {
      data: new TextEncoder().encode("foto-aisyah-fiktif").buffer,
      metadata: { contentType: "image/jpeg" },
    });
    const created = await createBackup(adminHeaders);

    putDoc("students/stu-aisyah", {
      ...(readDoc<StudentRecord>("students/stu-aisyah") as StudentRecord),
      name: "Salsa Amelia Putri",
      nameLower: "salsa amelia putri",
    });
    const farhan: StudentRecord = {
      id: "stu-farhan",
      nisn: "0091234564",
      nis: "1004",
      name: "Farhan Nugroho",
      nameLower: "farhan nugroho",
      gender: "L",
      birthDate: "2013-03-03",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    putDoc(`students/${farhan.id}`, farhan as unknown as Record<string, unknown>);

    const r2Bucket = env.STORAGE as R2Bucket;
    const origPut = r2Bucket.put.bind(r2Bucket);
    let studentPhotoPuts = 0;
    r2Bucket.put = async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      opts?: R2PutOptions,
    ) => {
      if (key.startsWith("students/")) {
        studentPhotoPuts += 1;
        if (studentPhotoPuts === 1) {
          throw new Error("forced photo write failure");
        }
      }
      return origPut(key, value, opts);
    };

    vi.setSystemTime(new Date("2026-12-26T15:09:10.000Z"));
    const restore = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restore.status).toBe(503);
    const body = (await restore.json()) as { message: string };
    expect(body.message).toContain("dikembalikan dari cadangan pengaman");
    expect(body.message).toContain("manual-20261226T150910Z");
    expect(readDoc<StudentRecord>("students/stu-aisyah")?.name).toBe("Salsa Amelia Putri");
    expect(readDoc<StudentRecord>("students/stu-farhan")?.name).toBe("Farhan Nugroho");
    expect(docs.has("settings/restore")).toBe(false);
    expect(studentPhotoPuts).toBeGreaterThan(1);
  });

  it("menolak pratinjau dan pemulihan untuk Guru BK dan Wakasek (ADP-P1 RBAC)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const created = await createBackup(adminHeaders);

    const deniedRoles: Array<{ uid: string; name: string; username: string; roles: StaffRole[] }> =
      [
        {
          uid: "staff-bk-dewi",
          name: "Dewi Anggraini, S.Pd.",
          username: "dewi.bk",
          roles: ["counselor"],
        },
        {
          uid: "staff-wakasek-hendra",
          name: "Hendra Gunawan, M.Pd.",
          username: "hendra.wakasek",
          roles: ["vice_headmaster"],
        },
      ];

    for (const staff of deniedRoles) {
      const headers = await makeStaffAuthHeaders(staff);
      const preview = await app.request(
        `${ORIGIN}/api/admin/backups/${created.backup.id}/restore-preview`,
        { method: "GET", headers: { Cookie: headers.Cookie ?? "" } },
        env,
      );
      expect(preview.status).toBe(403);

      const restore = await app.request(
        `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ confirmation: SCHOOL_NAME }),
        },
        env,
      );
      expect(restore.status).toBe(403);
    }
  });

  it("mencadangkan dan memulihkan schoolYears, pengaturan lanjutan, NIP staf, dan kontak/activePeriods siswa (ADP-P1)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Enrich staff with NIP
    const adminDoc = readDoc<StoredStaffDoc>("staff/staff-admin-rina") as StoredStaffDoc;
    putDoc("staff/staff-admin-rina", {
      ...adminDoc,
      nip: "19850101 201001 2 001",
    });

    // Enrich settings/school with extended fields
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: SCHOOL_NAME,
      schoolAddress: "Jl. Piji Dawe No. 10, Kudus",
      schoolCity: "Kabupaten Kudus",
      activeSchoolYearId: "2026-2027",
      privacyNoticeText: "Pemberitahuan privasi sekolah uji coba.",
      retentionPolicyStatus: "hold_until_policy",
    });

    // Seed schoolYears collection
    const schoolYear: SchoolYearRecord = {
      id: "2026-2027",
      name: "2026/2027",
      startDate: "2026-07-13",
      endDate: "2027-06-19",
      oddSemesterStart: "2026-07-13",
      oddSemesterEnd: "2026-12-19",
      evenSemesterStart: "2027-01-04",
      evenSemesterEnd: "2027-06-19",
      isActive: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    };
    putDoc("schoolYears/2026-2027", schoolYear as unknown as Record<string, unknown>);

    // Enrich student with new P1 fields
    const aisyah = readDoc<StudentRecord>("students/stu-aisyah") as StudentRecord;
    putDoc("students/stu-aisyah", {
      ...aisyah,
      parentWhatsapp: "6281234567890",
      parentName: "Ibu Aminah Contoh",
      address: "Desa Dawe RT 02 RW 01",
      activePeriods: [{ startDate: "2026-07-13", endDate: null }],
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.schoolYears).toBe(1);

    const studentsCsv = new TextDecoder().decode(
      r2Objects.get(`backups/${created.backup.id}/students.csv`)?.data,
    );
    expect(studentsCsv).toContain("6281234567890");
    expect(studentsCsv).toContain("Ibu Aminah Contoh");
    expect(studentsCsv).toContain("Desa Dawe RT 02 RW 01");

    const staffCsv = new TextDecoder().decode(
      r2Objects.get(`backups/${created.backup.id}/staff.csv`)?.data,
    );
    expect(staffCsv).toContain("19850101 201001 2 001");

    // Mutate live state
    docs.delete("schoolYears/2026-2027");
    putDoc("schoolYears/2027-2028", {
      ...schoolYear,
      id: "2027-2028",
      name: "2027/2028",
      startDate: "2027-07-12",
      endDate: "2028-06-17",
      oddSemesterStart: "2027-07-12",
      oddSemesterEnd: "2027-12-18",
      evenSemesterStart: "2028-01-03",
      evenSemesterEnd: "2028-06-17",
    });
    putDoc("staff/staff-admin-rina", { ...adminDoc, nip: null });
    putDoc("students/stu-aisyah", {
      ...aisyah,
      parentWhatsapp: null,
      parentName: null,
      address: null,
      activePeriods: [],
    });

    vi.setSystemTime(new Date("2026-12-26T15:10:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as BackupRestoreResponse;
    expect(restoreBody.counts.schoolYears).toBe(1);

    expect(docs.has("schoolYears/2027-2028")).toBe(false);
    expect(readDoc<SchoolYearRecord>("schoolYears/2026-2027")).toMatchObject({
      id: "2026-2027",
      name: "2026/2027",
      isActive: true,
    });
    expect(readDoc<SchoolSettings>("settings/school")).toMatchObject({
      schoolAddress: "Jl. Piji Dawe No. 10, Kudus",
      schoolCity: "Kabupaten Kudus",
      activeSchoolYearId: "2026-2027",
      privacyNoticeText: "Pemberitahuan privasi sekolah uji coba.",
      retentionPolicyStatus: "hold_until_policy",
    });
    expect(readDoc<StoredStaffDoc>("staff/staff-admin-rina")?.nip).toBe("19850101 201001 2 001");
    expect(readDoc<StudentRecord>("students/stu-aisyah")).toMatchObject({
      parentWhatsapp: "6281234567890",
      parentName: "Ibu Aminah Contoh",
      address: "Desa Dawe RT 02 RW 01",
      activePeriods: [{ startDate: "2026-07-13", endDate: null }],
    });
  });

  it("memulihkan cadangan lama pra-P1 tanpa schoolYears, nip, kontak siswa, activePeriods, dan retentionPolicyStatus dengan aman (ADP-P1)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Seed a live P1 schoolYear so we also verify stale schoolYears cleanup on legacy restore
    putDoc("schoolYears/2026-2027", {
      id: "2026-2027",
      name: "2026/2027",
      startDate: "2026-07-13",
      endDate: "2027-06-19",
      oddSemesterStart: "2026-07-13",
      oddSemesterEnd: "2026-12-19",
      evenSemesterStart: "2027-01-04",
      evenSemesterEnd: "2027-06-19",
      isActive: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    const legacyBackupId = "bulanan-2026-07";
    const legacySnapshot = {
      settings: {
        school: {
          schoolName: SCHOOL_NAME,
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:00",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
          academicYear: "2026/2027",
          logoLandscapeKey: null,
          logoSquareKey: null,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [
        {
          id: "2026-2027_7a",
          name: "7A",
          academicYear: "2026/2027",
          createdAt: "2026-07-15T01:00:00.000Z",
          updatedAt: "2026-07-15T01:00:00.000Z",
        },
      ],
      classAssignments: [],
      students: [
        {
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
          createdAt: "2026-07-15T01:00:00.000Z",
          updatedAt: "2026-07-15T01:00:00.000Z",
          createdBy: "staff-admin-rina",
          updatedBy: "staff-admin-rina",
        },
      ],
      studentNisns: [
        {
          id: "0091234561",
          nisn: "0091234561",
          studentId: "stu-aisyah",
          createdAt: "2026-07-15T01:00:00.000Z",
          updatedAt: "2026-07-15T01:00:00.000Z",
        },
      ],
      staffGoogleEmails: [],
      attendanceDays: [],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-07-31T15:00:00.000Z",
      schoolDate: "2026-07-31",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 1,
        classes: 1,
        classAssignments: 0,
        holidays: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    const previewRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore-preview`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as BackupRestorePreview;
    expect(previewBody.backupCounts.schoolYears).toBe(0);
    expect(previewBody.currentCounts.schoolYears).toBe(1);

    vi.setSystemTime(new Date("2026-12-26T15:11:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);

    expect(docs.has("schoolYears/2026-2027")).toBe(false);
    expect(readDoc<SchoolSettings>("settings/school")).toMatchObject({
      schoolName: SCHOOL_NAME,
      schoolAddress: null,
      schoolCity: null,
      activeSchoolYearId: null,
      privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
      retentionPolicyStatus: "hold_until_policy",
    });

    // Legacy staff doc without nip reads cleanly through /api/admin/staff with nip: null
    const staffList = await app.request(
      `${ORIGIN}/api/admin/staff`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(staffList.status).toBe(200);
    const staffBody = (await staffList.json()) as {
      staff: Array<{ uid: string; nip: string | null }>;
    };
    expect(staffBody.staff.find((s) => s.uid === "staff-admin-rina")?.nip).toBeNull();
    expect(readDoc<StudentRecord>("students/stu-aisyah")?.name).toBe("Aisyah Putri Ramadhani");
  });

  it("mencadangkan dan memulihkan jadwal mingguan, jadwal khusus, perubahan jam hari ini, libur berskala, dan classes.grade (ADP-P2)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Seed legacy class without explicit grade -> backup snapshot should normalize grade: 7
    putDoc("classes/2026-2027_7a", {
      id: "2026-2027_7a",
      name: "7A",
      academicYear: "2026/2027",
      createdAt: "2026-07-15T01:00:00.000Z",
      updatedAt: "2026-07-15T01:00:00.000Z",
    });

    putDoc("weeklySchedules/weekly-2026-07-13-abc123", {
      id: "weekly-2026-07-13-abc123",
      effectiveFrom: "2026-07-13",
      days: {
        mon: {
          isSchoolDay: true,
          openScanTime: "06:00",
          arrivalStartTime: "06:45",
          lateToleranceMinutes: 0,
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
      note: "Pola semester ganjil",
      createdBy: "staff-admin-rina",
      createdAt: "2026-07-13T00:00:00.000Z",
    });

    putDoc("specialSchedules/special-2026-12-26-xyz789", {
      id: "special-2026-12-26-xyz789",
      name: "Pekan Evaluasi",
      startDate: "2026-12-21",
      endDate: "2026-12-26",
      openScanTime: "06:30",
      arrivalStartTime: "07:30",
      lateToleranceMinutes: 10,
      closeScanTime: "09:00",
      opensNonSchoolDays: false,
      createdBy: "staff-admin-rina",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });

    putDoc("todayScheduleOverrides/2026-12-26", {
      date: "2026-12-26",
      openScanTime: "06:00",
      arrivalStartTime: "07:15",
      lateToleranceMinutes: 15,
      closeScanTime: "09:00",
      reason: "Hujan deras pagi ini di sekitar sekolah.",
      actorUid: "staff-admin-rina",
      actorName: "Rina Kusuma, S.Pd.",
      actorRole: "admin",
      updatedAt: "2026-12-26T00:10:00.000Z",
    });

    putDoc("schoolDays/2026-09-10", {
      date: "2026-09-10",
      name: "Study tour kelas 9",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: null,
      customized: true,
      scope: "grade",
      grades: [9],
      scopedHolidays: [
        {
          id: "scoped-1",
          name: "Study tour kelas 9",
          kind: "school",
          scope: "grade",
          grades: [9],
          source: "manual",
        },
        {
          id: "scoped-2",
          name: "Perbaikan ruang 7A",
          kind: "school",
          scope: "class",
          classIds: ["2026-2027_7a"],
          classNames: ["7A"],
          source: "manual",
        },
      ],
      updatedAt: "2026-09-01T00:00:00.000Z",
      updatedBy: "staff-admin-rina",
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.weeklySchedules).toBe(1);
    expect(created.backup.counts.specialSchedules).toBe(1);
    expect(created.backup.counts.todayScheduleOverrides).toBe(1);

    // Mutate live state
    docs.delete("weeklySchedules/weekly-2026-07-13-abc123");
    docs.delete("specialSchedules/special-2026-12-26-xyz789");
    docs.delete("todayScheduleOverrides/2026-12-26");
    docs.delete("schoolDays/2026-09-10");
    putDoc("weeklySchedules/weekly-stale", {
      id: "weekly-stale",
      effectiveFrom: "2026-08-01",
    });

    vi.setSystemTime(new Date("2026-12-26T15:12:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    const restoreBody = (await restoreRes.json()) as BackupRestoreResponse;
    expect(restoreBody.counts.weeklySchedules).toBe(1);
    expect(restoreBody.counts.specialSchedules).toBe(1);
    expect(restoreBody.counts.todayScheduleOverrides).toBe(1);

    expect(docs.has("weeklySchedules/weekly-stale")).toBe(false);
    expect(docs.has("weeklySchedules/weekly-2026-07-13-abc123")).toBe(true);
    expect(docs.has("specialSchedules/special-2026-12-26-xyz789")).toBe(true);
    expect(readDoc<{ reason: string }>("todayScheduleOverrides/2026-12-26")?.reason).toBe(
      "Hujan deras pagi ini di sekitar sekolah.",
    );
    expect(readDoc<ClassRecord>("classes/2026-2027_7a")?.grade).toBe(7);
    expect(
      readDoc<{ scopedHolidays?: unknown[] }>("schoolDays/2026-09-10")?.scopedHolidays,
    ).toHaveLength(2);
  });

  it("memulihkan cadangan lama pra-P2 tanpa koleksi jadwal dan menghapus jadwal baru yang tidak ada di cadangan (ADP-P2)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Seed newer P2 schedule docs in live DB
    putDoc("weeklySchedules/weekly-newer", {
      id: "weekly-newer",
      effectiveFrom: "2026-08-01",
    });
    putDoc("specialSchedules/special-newer", {
      id: "special-newer",
      name: "Jadwal baru",
    });
    putDoc("todayScheduleOverrides/2026-12-26", {
      date: "2026-12-26",
      reason: "Override baru",
    });

    const legacyBackupId = "bulanan-2026-08";
    const legacySnapshot = {
      settings: {
        school: {
          ...DEFAULT_SCHOOL_SETTINGS,
          schoolName: SCHOOL_NAME,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      schoolYears: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [
        {
          id: "2026-2027_8b",
          name: "8B",
          academicYear: "2026/2027",
          createdAt: "2026-07-15T01:00:00.000Z",
          updatedAt: "2026-07-15T01:00:00.000Z",
        },
      ],
      classAssignments: [],
      students: [],
      studentNisns: [],
      staffGoogleEmails: [],
      attendanceDays: [],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-08-31T15:00:00.000Z",
      schoolDate: "2026-08-31",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 0,
        classes: 1,
        classAssignments: 0,
        holidays: 0,
        schoolYears: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    const previewRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore-preview`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as BackupRestorePreview;
    expect(previewBody.backupCounts.weeklySchedules).toBe(0);
    expect(previewBody.backupCounts.specialSchedules).toBe(0);
    expect(previewBody.backupCounts.todayScheduleOverrides).toBe(0);
    expect(previewBody.currentCounts.weeklySchedules).toBe(1);
    expect(previewBody.currentCounts.specialSchedules).toBe(1);
    expect(previewBody.currentCounts.todayScheduleOverrides).toBe(1);

    vi.setSystemTime(new Date("2026-12-26T15:13:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(docs.has("weeklySchedules/weekly-newer")).toBe(false);
    expect(docs.has("specialSchedules/special-newer")).toBe(false);
    expect(docs.has("todayScheduleOverrides/2026-12-26")).toBe(false);
    expect(readDoc<ClassRecord>("classes/2026-2027_8b")?.name).toBe("8B");
  });

  it("backs up and restores leaveRequests, leaveGroups, attachmentAccessLogs, activityLogs, leaveAttachmentIndex, and private R2 attachments", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const attachmentId = "att-p3-1";
    const r2Key = `leave-attachments/leave-p3-1/${attachmentId}.pdf`;
    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n% Surat sakit fiktif\n%%EOF\n");
    r2Objects.set(r2Key, {
      data: pdfBytes.buffer,
      metadata: { contentType: "application/pdf", cacheControl: "no-store" },
    });

    const leaveRecord: LeaveRequestRecord = {
      id: "leave-p3-1",
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      type: "sakit",
      startDate: "2026-08-19",
      endDate: "2026-08-20",
      description: "Demam tinggi dan istirahat di rumah.",
      status: "approved",
      groupId: "grp-p3-1",
      attachments: [
        {
          id: attachmentId,
          r2Key,
          originalName: "surat-dokter.pdf",
          mimeType: "application/pdf",
          sizeBytes: pdfBytes.byteLength,
          uploadedBy: "staff-admin-rina",
          uploadedByName: "Rina Kusuma, S.Pd.",
          uploadedAt: "2026-08-19T01:00:00.000Z",
        },
      ],
      createdBy: "staff-admin-rina",
      createdByName: "Rina Kusuma, S.Pd.",
      createdAt: "2026-08-19T01:00:00.000Z",
      verifiedBy: "staff-admin-rina",
      verifiedByName: "Rina Kusuma, S.Pd.",
      verifiedAt: "2026-08-19T01:00:00.000Z",
      decisionNote: null,
      updatedAt: "2026-08-19T01:00:00.000Z",
      history: [
        {
          id: "hist-1",
          action: "approved",
          actorUid: "staff-admin-rina",
          actorName: "Rina Kusuma, S.Pd.",
          note: "Disetujui saat pencatatan.",
          at: "2026-08-19T01:00:00.000Z",
        },
      ],
    };
    putDoc(`leaveRequests/${leaveRecord.id}`, leaveRecord as unknown as Record<string, unknown>);

    const groupRecord: LeaveGroupRecord = {
      id: "grp-p3-1",
      type: "dispensasi",
      scope: "students",
      classId: null,
      className: null,
      grade: null,
      academicYear: "2026/2027",
      startDate: "2026-08-19",
      endDate: "2026-08-20",
      description: "Kegiatan pramuka fiktif.",
      studentCount: 1,
      skippedStudentIds: [],
      skippedDetails: [],
      sharedAttachments: [],
      createdBy: "staff-admin-rina",
      createdByName: "Rina Kusuma, S.Pd.",
      createdAt: "2026-08-19T01:00:00.000Z",
      updatedAt: "2026-08-19T01:00:00.000Z",
    };
    putDoc(`leaveGroups/${groupRecord.id}`, groupRecord as unknown as Record<string, unknown>);

    const accessLog: AttachmentAccessLog = {
      id: "log-att-1",
      attachmentId,
      leaveId: leaveRecord.id,
      groupId: groupRecord.id,
      studentId: leaveRecord.studentId,
      actorUid: "staff-admin-rina",
      actorName: "Rina Kusuma, S.Pd.",
      ipAddress: "203.0.113.10",
      isDownload: false,
      createdAt: "2026-08-19T01:05:00.000Z",
    };
    putDoc(`attachmentAccessLogs/${accessLog.id}`, accessLog as unknown as Record<string, unknown>);
    putDoc("activityLogs/act-p3-1", {
      id: "act-p3-1",
      action: "leave_created",
      actorUid: "staff-admin-rina",
      targetType: "leaveRequest",
      targetId: leaveRecord.id,
      classId: leaveRecord.classId,
      metadata: { type: "sakit" },
      createdAt: "2026-08-19T01:00:00.000Z",
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.leaveRequests).toBe(1);
    expect(created.backup.counts.leaveGroups).toBe(1);
    expect(created.backup.counts.attachmentAccessLogs).toBe(1);
    expect(created.backup.counts.leaveAttachments).toBe(1);
    expect(r2Objects.has(backupLeaveAttachmentStoreKey(attachmentId))).toBe(true);

    // Mutate live DB & R2 to simulate post-backup changes and stale attachment.
    docs.delete(`leaveRequests/${leaveRecord.id}`);
    docs.delete(`leaveGroups/${groupRecord.id}`);
    docs.delete(`leaveAttachmentIndex/${attachmentId}`);
    docs.delete(`attachmentAccessLogs/${accessLog.id}`);
    docs.delete("activityLogs/act-p3-1");
    r2Objects.delete(r2Key);
    r2Objects.set("leave-attachments/stale/stale-att.pdf", {
      data: new TextEncoder().encode("%PDF-1.4\n%%EOF\n").buffer,
    });

    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(readDoc<LeaveRequestRecord>(`leaveRequests/${leaveRecord.id}`)?.description).toBe(
      leaveRecord.description,
    );
    expect(readDoc<LeaveGroupRecord>(`leaveGroups/${groupRecord.id}`)?.studentCount).toBe(1);
    expect(readDoc<AttachmentAccessLog>(`attachmentAccessLogs/${accessLog.id}`)?.attachmentId).toBe(
      attachmentId,
    );
    expect(readDoc(`activityLogs/act-p3-1`)).not.toBeNull();
    expect(readDoc(`leaveAttachmentIndex/${attachmentId}`)).toMatchObject({
      attachmentId,
      leaveId: leaveRecord.id,
      r2Key,
    });
    expect(r2Objects.has(r2Key)).toBe(true);
    expect(r2Objects.has("leave-attachments/stale/stale-att.pdf")).toBe(false);

    // Missing backup attachment object (and absent live copy) aborts restore cleanly with 400 before modifying live data.
    r2Objects.delete(r2Key);
    r2Objects.delete(backupLeaveAttachmentStoreKey(attachmentId));
    putDoc("leaveRequests/keep-me", { ...leaveRecord, id: "keep-me" });
    const abortRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(abortRes.status).toBe(400);
    expect(readDoc("leaveRequests/keep-me")).not.toBeNull();
  });

  it("restores a pre-P3 legacy backup without leave collections or attachment refs", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("leaveRequests/leave-newer", {
      id: "leave-newer",
      studentId: "stu-aisyah",
    });
    putDoc("leaveGroups/grp-newer", { id: "grp-newer" });
    putDoc("attachmentAccessLogs/log-newer", { id: "log-newer" });

    const legacyBackupId = "bulanan-2026-09";
    const legacySnapshot = {
      settings: {
        school: {
          ...DEFAULT_SCHOOL_SETTINGS,
          schoolName: SCHOOL_NAME,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      schoolYears: [],
      weeklySchedules: [],
      specialSchedules: [],
      todayScheduleOverrides: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [],
      classAssignments: [],
      students: [],
      studentNisns: [],
      staffGoogleEmails: [],
      attendanceDays: [],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-09-30T15:00:00.000Z",
      schoolDate: "2026-09-30",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 0,
        classes: 0,
        classAssignments: 0,
        holidays: 0,
        schoolYears: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    vi.setSystemTime(new Date("2026-12-26T15:18:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(docs.has("leaveRequests/leave-newer")).toBe(false);
    expect(docs.has("leaveGroups/grp-newer")).toBe(false);
    expect(docs.has("attachmentAccessLogs/log-newer")).toBe(false);
  });

  it("backs up and restores flaggedScans while excluding ephemeral syncSessions (ADP-P4)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const flaggedDoc = {
      id: "2026-08-18_stu-aisyah_scan-drift-1",
      dateKey: "2026-08-18",
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      arrivalTime: "06:55",
      clientScanId: "scan-drift-1",
      actorUid: "staff-piket-budi",
      actorName: "Budi Santoso, S.Pd.",
      deviceId: "dev-gate-01",
      deviceClockOffsetMs: 185_000,
      rawDeviceTimeIso: "2026-08-17T23:55:00.000Z",
      serverReceivedAt: "2026-08-17T23:58:05.000Z",
      flagReason: "clock_drift",
      status: "pending",
      resolvedBy: null,
      resolvedByName: null,
      resolvedAt: null,
      resolutionNote: null,
      createdAt: "2026-08-17T23:58:05.000Z",
    };
    putDoc(`flaggedScans/${flaggedDoc.id}`, flaggedDoc);
    putDoc("syncSessions/staff-piket-budi_dev-gate-01", {
      uid: "staff-piket-budi",
      deviceId: "dev-gate-01",
      dateKey: "2026-08-18",
      lastSyncAt: "2026-08-17T23:58:05.000Z",
      pendingCount: 0,
      clockOffsetMs: 185_000,
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.flaggedScans).toBe(1);

    const snapshotKey = `backups/${created.backup.id}/snapshot.json`;
    const snapshotRaw = new TextDecoder().decode(r2Objects.get(snapshotKey)?.data);
    expect(snapshotRaw).not.toContain("syncSessions");
    const parsedSnapshot = JSON.parse(snapshotRaw) as Record<string, unknown>;
    expect("syncSessions" in parsedSnapshot).toBe(false);
    expect(Array.isArray(parsedSnapshot.flaggedScans)).toBe(true);

    docs.delete(`flaggedScans/${flaggedDoc.id}`);
    docs.delete("syncSessions/staff-piket-budi_dev-gate-01");

    vi.setSystemTime(new Date("2026-12-26T15:20:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(readDoc(`flaggedScans/${flaggedDoc.id}`)).toMatchObject({
      id: flaggedDoc.id,
      status: "pending",
      deviceClockOffsetMs: 185_000,
    });
    expect(docs.has("syncSessions/staff-piket-budi_dev-gate-01")).toBe(false);
  });

  it("restores a pre-P4 legacy backup without flaggedScans or optional P4 entry fields", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("flaggedScans/flag-newer", {
      id: "flag-newer",
      dateKey: "2026-12-20",
      studentId: "stu-aisyah",
      status: "pending",
    });

    const legacyBackupId = "bulanan-2026-10";
    const legacySnapshot = {
      settings: {
        school: {
          ...DEFAULT_SCHOOL_SETTINGS,
          schoolName: SCHOOL_NAME,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      schoolYears: [],
      weeklySchedules: [],
      specialSchedules: [],
      todayScheduleOverrides: [],
      leaveRequests: [],
      leaveGroups: [],
      attachmentAccessLogs: [],
      activityLogs: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [],
      classAssignments: [],
      students: [],
      studentNisns: [],
      staffGoogleEmails: [],
      attendanceDays: [
        {
          id: "2026-10-14",
          dateKey: "2026-10-14",
          entries: [
            {
              id: "stu-aisyah",
              dateKey: "2026-10-14",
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
              recordedAt: "2026-10-13T23:48:00.000Z",
              recordedBy: "staff-piket-budi",
              recordedByName: "Budi Santoso, S.Pd.",
              updatedAt: "2026-10-13T23:48:00.000Z",
              updatedBy: "staff-piket-budi",
            },
          ],
          changes: [],
        },
      ],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-10-31T15:00:00.000Z",
      schoolDate: "2026-10-31",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 0,
        classes: 0,
        classAssignments: 0,
        holidays: 0,
        schoolYears: 0,
        leaveRequests: 0,
        leaveGroups: 0,
        attachmentAccessLogs: 0,
        attendanceEntries: 1,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    vi.setSystemTime(new Date("2026-12-26T15:22:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(docs.has("flaggedScans/flag-newer")).toBe(false);
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-10-14/entries/stu-aisyah"),
    ).toMatchObject({
      status: "present",
      arrivalTime: "06:48",
      source: "qr_scan",
    });
  });

  it("backs up and restores announcements, subjects, and classSchedules (ADP-P6)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("announcements/ann-p6-1", {
      id: "ann-p6-1",
      title: "Pengumuman Uji Cadangan",
      body: "Isi pengumuman tersimpan di cadangan.",
      isPublished: true,
      publishStartAt: "2026-08-01",
      publishEndAt: "2026-08-31",
      createdBy: "staff-admin-rina",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });
    putDoc("subjects/sub-p6-mtk", {
      id: "sub-p6-mtk",
      code: "MTK",
      name: "Matematika",
      active: true,
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });
    putDoc("classSchedules/2026-2027_7a", {
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      schoolYear: "2026/2027",
      slots: [
        {
          dayOfWeek: 1,
          period: 1,
          startTime: "07:00",
          endTime: "07:40",
          subjectId: "sub-p6-mtk",
          subjectCode: "MTK",
          subjectName: "Matematika",
          teacherName: "Ibu Rina",
        },
      ],
      updatedBy: "staff-admin-rina",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.announcements).toBe(1);
    expect(created.backup.counts.subjects).toBe(1);
    expect(created.backup.counts.classSchedules).toBe(1);

    docs.delete("announcements/ann-p6-1");
    docs.delete("subjects/sub-p6-mtk");
    docs.delete("classSchedules/2026-2027_7a");

    vi.setSystemTime(new Date("2026-12-26T15:24:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(readDoc("announcements/ann-p6-1")).toMatchObject({
      title: "Pengumuman Uji Cadangan",
      isPublished: true,
    });
    expect(readDoc("subjects/sub-p6-mtk")).toMatchObject({
      code: "MTK",
      name: "Matematika",
    });
    expect(readDoc("classSchedules/2026-2027_7a")).toMatchObject({
      classId: "2026-2027_7a",
      className: "7A",
    });
  });

  it("restores a pre-P6 legacy backup without announcements, subjects, classSchedules, or publicRecapEnabled", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("announcements/ann-newer", {
      id: "ann-newer",
      title: "Pengumuman Baru",
      body: "Harus terhapus saat kembali ke cadangan lama.",
      isPublished: true,
      publishStartAt: null,
      publishEndAt: null,
      createdBy: "staff-admin-rina",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    putDoc("subjects/sub-newer", {
      id: "sub-newer",
      code: "IPA",
      name: "IPA Baru",
      active: true,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    putDoc("classSchedules/2026-2027_7a", {
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      schoolYear: "2026/2027",
      slots: [],
      updatedBy: "staff-admin-rina",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });

    const { publicRecapEnabled: _omitPublicFlag, ...legacySchoolSettings } =
      DEFAULT_SCHOOL_SETTINGS;

    const legacyBackupId = "bulanan-2026-11";
    const legacySnapshot = {
      settings: {
        school: {
          ...legacySchoolSettings,
          schoolName: SCHOOL_NAME,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      schoolYears: [],
      weeklySchedules: [],
      specialSchedules: [],
      todayScheduleOverrides: [],
      leaveRequests: [],
      leaveGroups: [],
      attachmentAccessLogs: [],
      activityLogs: [],
      flaggedScans: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [],
      classAssignments: [],
      students: [],
      studentNisns: [],
      staffGoogleEmails: [],
      attendanceDays: [],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-11-30T15:00:00.000Z",
      schoolDate: "2026-11-30",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 0,
        classes: 0,
        classAssignments: 0,
        holidays: 0,
        schoolYears: 0,
        weeklySchedules: 0,
        specialSchedules: 0,
        todayScheduleOverrides: 0,
        leaveRequests: 0,
        leaveGroups: 0,
        attachmentAccessLogs: 0,
        flaggedScans: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    vi.setSystemTime(new Date("2026-12-26T15:26:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(docs.has("announcements/ann-newer")).toBe(false);
    expect(docs.has("subjects/sub-newer")).toBe(false);
    expect(docs.has("classSchedules/2026-2027_7a")).toBe(false);
    expect(readDoc<SchoolSettings>("settings/school")?.publicRecapEnabled).toBe(true);
  });

  it("backs up and restores waTemplates, waOutbox, waHolds, and WA settings (ADP-P7)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: SCHOOL_NAME,
      waEnabled: true,
      waDelayMinutes: 90,
      waArrivalFloorPercent: 65,
    });
    putDoc("waTemplates/scan_masuk", {
      eventType: "scan_masuk",
      enabled: true,
      body: "Halo orang tua {nama} ({kelas}), tiba pukul {jam} WIB.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });
    putDoc("waOutbox/scan_masuk__stu-aisyah__2026-08-18", {
      id: "scan_masuk__stu-aisyah__2026-08-18",
      idempotencyKey: "scan_masuk:stu-aisyah:2026-08-18",
      studentId: "stu-aisyah",
      studentName: "Aisyah Putri Ramadhani",
      className: "7A",
      dateKey: "2026-08-18",
      eventType: "scan_masuk",
      sourceType: "qr_scan",
      sourceId: "stu-aisyah",
      recipientPhone: "6281234567890",
      messageBody: "Halo orang tua Aisyah Putri Ramadhani (7A), tiba pukul 06.50 WIB.",
      status: "sent",
      attempts: 1,
      nextAttemptAt: null,
      sentAt: "2026-08-17T23:50:10.000Z",
      providerMessageId: "fonnte-123",
      lastError: null,
      createdAt: "2026-08-17T23:50:00.000Z",
      updatedAt: "2026-08-17T23:50:10.000Z",
    });
    putDoc("waOutbox/scan_masuk__stu-bima__2026-08-18", {
      id: "scan_masuk__stu-bima__2026-08-18",
      idempotencyKey: "scan_masuk:stu-bima:2026-08-18",
      studentId: "stu-bima",
      studentName: "Bima Prasetyo",
      className: "7A",
      dateKey: "2026-08-18",
      eventType: "scan_masuk",
      sourceType: "qr_scan",
      sourceId: "stu-bima",
      recipientPhone: "6281234567891",
      messageBody: "Halo orang tua Bima Prasetyo (7A), tiba pukul 06.52 WIB.",
      status: "pending",
      attempts: 0,
      nextAttemptAt: "2026-08-17T23:55:00.000Z",
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: "2026-08-17T23:52:00.000Z",
      updatedAt: "2026-08-17T23:52:00.000Z",
    });
    putDoc("waOutbox/tidak_hadir__stu-citra__2026-08-18", {
      id: "tidak_hadir__stu-citra__2026-08-18",
      idempotencyKey: "tidak_hadir:stu-citra:2026-08-18",
      studentId: "stu-citra",
      studentName: "Citra Lestari",
      className: "7A",
      dateKey: "2026-08-18",
      eventType: "tidak_hadir",
      sourceType: "auto_alfa",
      sourceId: "2026-08-18",
      recipientPhone: "6281234567892",
      messageBody: "Ananda Citra Lestari belum hadir.",
      status: "sending",
      attempts: 1,
      claimedAt: "2026-08-18T03:30:00.000Z",
      nextAttemptAt: null,
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: "2026-08-18T03:25:00.000Z",
      updatedAt: "2026-08-18T03:30:00.000Z",
    });
    putDoc("waHolds/2026-08-18_tidak_hadir", {
      id: "2026-08-18_tidak_hadir",
      dateKey: "2026-08-18",
      eventType: "tidak_hadir",
      reason: "unsynced_scanner",
      recordedPercent: 40,
      recordedArrivals: 4,
      requiredStudents: 10,
      unsyncedSessions: 2,
      floorPercent: 65,
      status: "held",
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      createdAt: "2026-08-18T03:00:00.000Z",
      updatedAt: "2026-08-18T03:00:00.000Z",
    });

    const created = await createBackup(adminHeaders);
    expect(created.backup.counts.waTemplates).toBe(1);
    expect(created.backup.counts.waOutbox).toBe(3);
    expect(created.backup.counts.waHolds).toBe(1);

    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: SCHOOL_NAME,
      waEnabled: true,
      waDelayMinutes: 60,
      waArrivalFloorPercent: 50,
    });
    docs.delete("waTemplates/scan_masuk");
    docs.delete("waOutbox/scan_masuk__stu-aisyah__2026-08-18");
    docs.delete("waOutbox/scan_masuk__stu-bima__2026-08-18");
    docs.delete("waOutbox/tidak_hadir__stu-citra__2026-08-18");
    docs.delete("waHolds/2026-08-18_tidak_hadir");

    vi.setSystemTime(new Date("2026-12-26T15:28:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${created.backup.id}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(readDoc<SchoolSettings>("settings/school")).toMatchObject({
      waEnabled: false,
      waDelayMinutes: 90,
      waArrivalFloorPercent: 65,
    });
    expect(readDoc("waTemplates/scan_masuk")).toMatchObject({
      eventType: "scan_masuk",
      enabled: true,
      body: "Halo orang tua {nama} ({kelas}), tiba pukul {jam} WIB.",
    });
    expect(readDoc("waOutbox/scan_masuk__stu-aisyah__2026-08-18")).toMatchObject({
      id: "scan_masuk__stu-aisyah__2026-08-18",
      status: "sent",
      recipientPhone: "6281234567890",
    });
    expect(readDoc("waOutbox/scan_masuk__stu-bima__2026-08-18")).toMatchObject({
      id: "scan_masuk__stu-bima__2026-08-18",
      status: "cancelled",
      nextAttemptAt: null,
      lastError: "Dibatalkan otomatis setelah pemulihan cadangan.",
    });
    expect(readDoc("waOutbox/tidak_hadir__stu-citra__2026-08-18")).toMatchObject({
      id: "tidak_hadir__stu-citra__2026-08-18",
      status: "cancelled",
      nextAttemptAt: null,
      lastError: "Dibatalkan otomatis setelah pemulihan cadangan.",
    });
    expect(readDoc("waHolds/2026-08-18_tidak_hadir")).toMatchObject({
      id: "2026-08-18_tidak_hadir",
      reason: "unsynced_scanner",
      unsyncedSessions: 2,
      status: "held",
    });
  });

  it("restores a pre-P7 legacy backup without waTemplates, waOutbox, waHolds, or WA settings fields", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("waTemplates/tidak_hadir", {
      eventType: "tidak_hadir",
      enabled: true,
      body: "Templat baru yang harus terhapus saat pemulihan.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    putDoc("waOutbox/scan_masuk__stu-newer__2026-12-20", {
      id: "scan_masuk__stu-newer__2026-12-20",
      status: "pending",
      dateKey: "2026-12-20",
    });
    putDoc("waHolds/2026-12-20_tidak_hadir", {
      id: "2026-12-20_tidak_hadir",
      dateKey: "2026-12-20",
      eventType: "tidak_hadir",
      status: "held",
    });

    const {
      waEnabled: _omitWaEnabled,
      waDelayMinutes: _omitWaDelay,
      waArrivalFloorPercent: _omitWaFloor,
      ...legacySchoolSettings
    } = DEFAULT_SCHOOL_SETTINGS;

    const legacyBackupId = "bulanan-2026-12";
    const legacySnapshot = {
      settings: {
        school: {
          ...legacySchoolSettings,
          schoolName: SCHOOL_NAME,
        },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      schoolYears: [],
      weeklySchedules: [],
      specialSchedules: [],
      todayScheduleOverrides: [],
      leaveRequests: [],
      leaveGroups: [],
      attachmentAccessLogs: [],
      activityLogs: [],
      flaggedScans: [],
      announcements: [],
      subjects: [],
      classSchedules: [],
      staff: [
        {
          id: "staff-admin-rina",
          uid: "staff-admin-rina",
          name: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          allowedGoogleEmail: null,
          hasPassword: true,
          roles: ["admin"],
          active: true,
          createdAt: "2026-07-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z",
        },
      ],
      staffUsernames: [{ id: "admin.rina", uid: "staff-admin-rina" }],
      classes: [],
      classAssignments: [],
      students: [],
      studentNisns: [],
      staffGoogleEmails: [],
      attendanceDays: [],
    };
    const legacyManifest = {
      id: legacyBackupId,
      createdAt: "2026-12-01T15:00:00.000Z",
      schoolDate: "2026-12-01",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2026/2027",
      schoolName: SCHOOL_NAME,
      counts: {
        staff: 1,
        students: 0,
        classes: 0,
        classAssignments: 0,
        holidays: 0,
        schoolYears: 0,
        weeklySchedules: 0,
        specialSchedules: 0,
        todayScheduleOverrides: 0,
        leaveRequests: 0,
        leaveGroups: 0,
        attachmentAccessLogs: 0,
        flaggedScans: 0,
        announcements: 0,
        subjects: 0,
        classSchedules: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
      },
      files: [
        { name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 100 },
        { name: "snapshot.json", contentType: "application/json; charset=utf-8", bytes: 500 },
      ],
    };

    r2Objects.set(`backups/${legacyBackupId}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacyManifest)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });
    r2Objects.set(`backups/${legacyBackupId}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(legacySnapshot)).buffer,
      metadata: { contentType: "application/json; charset=utf-8" },
    });

    vi.setSystemTime(new Date("2026-12-26T15:30:00.000Z"));
    const restoreRes = await app.request(
      `${ORIGIN}/api/admin/backups/${legacyBackupId}/restore`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ confirmation: SCHOOL_NAME }),
      },
      env,
    );
    expect(restoreRes.status).toBe(200);
    expect(docs.has("waTemplates/tidak_hadir")).toBe(false);
    expect(docs.has("waOutbox/scan_masuk__stu-newer__2026-12-20")).toBe(false);
    expect(docs.has("waHolds/2026-12-20_tidak_hadir")).toBe(false);
    expect(readDoc<SchoolSettings>("settings/school")).toMatchObject({
      waEnabled: false,
      waDelayMinutes: 60,
      waArrivalFloorPercent: 50,
    });
  });
});
