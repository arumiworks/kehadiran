import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceChangeRecord, AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  BACKUP_RETENTION_DAYS,
  type BackupCreateResponse,
  type BackupListResponse,
} from "../../shared/backups.ts";
import type { StaffRole } from "../../shared/domain.ts";
import { DEFAULT_SCHOOL_SETTINGS, type HolidayEntry } from "../../shared/schemas.ts";
import type { ClassRecord, StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { app, scheduled } from "../index.ts";
import type { StoredClassAssignmentDoc, StoredStaffDoc } from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreValue,
  type StructuredQuery,
} from "../lib/firestore.ts";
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

describe("Backup API (/api/admin/backups) cadangan data sekolah", () => {
  const PROJECT_ID = "prima-backup-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;
  let r2Objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata }>;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  async function makeStaffAuthHeaders(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
  }): Promise<Record<string, string>> {
    const nowIso = "2026-08-01T00:00:00.000Z";
    const staffDoc: StoredStaffDoc = {
      uid: staff.uid,
      name: staff.name,
      username: staff.username,
      allowedGoogleEmail: null,
      hasPassword: true,
      roles: staff.roles,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    putDoc(`staff/${staff.uid}`, staffDoc as unknown as Record<string, unknown>);

    const csrf = `csrf-${staff.uid}`;
    const { token } = await createSessionToken(SESSION_SECRET, staff.uid, csrf);
    return {
      Origin: ORIGIN,
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
    };
  }

  function seedSchoolData(): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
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
    putDoc("staffUsernames/admin.rina", { uid: "staff-admin-rina" });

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
        client_email: "svc@prima-backup-test.iam.gserviceaccount.com",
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
        }

        return new Response("Not mocked", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("menolak daftar cadangan untuk TU dan mengizinkan admin", async () => {
    const tuHeaders = await makeStaffAuthHeaders({
      uid: "staff-tu-siti",
      name: "Siti Rahmawati",
      username: "tu.siti",
      roles: ["tu"],
    });
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const denied = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "GET", headers: { Cookie: tuHeaders.Cookie ?? "" } },
      env,
    );
    expect(denied.status).toBe(403);

    const allowed = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(allowed.status).toBe(200);
    const body = (await allowed.json()) as BackupListResponse;
    expect(body.backups).toEqual([]);
    expect(body.latest).toBeNull();
    expect(body.retentionDays).toBe(BACKUP_RETENTION_DAYS);
  });

  it("membuat cadangan manual berisi siswa fiktif, NISN teks, dan riwayat koreksi", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const created = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(created.status).toBe(201);
    const payload = (await created.json()) as BackupCreateResponse;
    expect(payload.reusedExisting).toBe(false);
    expect(payload.backup.id).toBe("manual-20261226T150405Z");
    expect(payload.backup.trigger).toBe("manual");
    expect(payload.backup.actorName).toBe("Rina Kusuma, S.Pd.");
    expect(payload.backup.counts.students).toBe(1);
    expect(payload.backup.counts.attendanceEntries).toBe(1);
    expect(payload.backup.counts.attendanceChanges).toBe(1);

    const snapshotKey = `backups/${payload.backup.id}/snapshot.json`;
    const csvKey = `backups/${payload.backup.id}/students.csv`;
    expect(r2Objects.has(snapshotKey)).toBe(true);
    expect(r2Objects.has(csvKey)).toBe(true);

    const snapshotText = new TextDecoder().decode(r2Objects.get(snapshotKey)?.data);
    expect(snapshotText).toContain("Aisyah Putri Ramadhani");
    expect(snapshotText).toContain("0091234561");
    expect(snapshotText).toContain('"hasPassword": true');
    expect(snapshotText).toContain('"staffGoogleEmails"');
    expect(snapshotText).not.toContain("SESSION_SECRET");
    expect(snapshotText).not.toContain(SESSION_SECRET);

    const csvText = new TextDecoder().decode(r2Objects.get(csvKey)?.data);
    expect(csvText).toContain("0091234561");
    expect(csvText).toContain("Aisyah Putri Ramadhani");

    const download = await app.request(
      `${ORIGIN}/api/admin/backups/${payload.backup.id}/students.csv`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toContain("text/csv");
    expect(await download.text()).toContain("0091234561");
  });

  it("menolak pembuatan cadangan tanpa CSRF dan unduhan berkas yang tidak dikenal", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const noCsrf = await app.request(
      `${ORIGIN}/api/admin/backups`,
      {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: adminHeaders.Cookie ?? "",
        },
      },
      env,
    );
    expect(noCsrf.status).toBe(403);

    const created = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    const payload = (await created.json()) as BackupCreateResponse;

    const unknownFile = await app.request(
      `${ORIGIN}/api/admin/backups/${payload.backup.id}/rahasia.txt`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(unknownFile.status).toBe(400);
  });

  it("melewati cadangan otomatis bila hari itu bukan hari terakhir bulan", async () => {
    const controller = {
      scheduledTime: Date.parse("2026-12-26T15:00:00.000Z"),
      cron: "0 15 28-31 * *",
    } as ScheduledController;
    const execution = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;

    await scheduled(controller, env, execution);

    expect(r2Objects.has("backups/bulanan-2026-12/snapshot.json")).toBe(false);
  });

  it("membuat cadangan bulanan sekali pada hari terakhir bulan dan menghapus cadangan yang melewati 3 tahun", async () => {
    const oldManifest = {
      id: "harian-2020-01-01",
      createdAt: "2020-01-01T15:00:00.000Z",
      schoolDate: "2020-01-01",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2019/2020",
      schoolName: "SMP Negeri 1 Dawe Kudus",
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
        {
          name: "manifest.json",
          contentType: "application/json; charset=utf-8",
          bytes: 1,
        },
      ],
    };
    const oldKey = "backups/harian-2020-01-01/manifest.json";
    r2Objects.set(oldKey, {
      data: new TextEncoder().encode(`${JSON.stringify(oldManifest)}\n`).buffer,
    });

    const controller = {
      scheduledTime: Date.parse("2026-12-31T15:00:00.000Z"),
      cron: "0 15 28-31 * *",
    } as ScheduledController;
    const execution = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as ExecutionContext;

    await scheduled(controller, env, execution);

    const monthlyKey = "backups/bulanan-2026-12/snapshot.json";
    expect(r2Objects.has(monthlyKey)).toBe(true);
    const snapshotText = new TextDecoder().decode(r2Objects.get(monthlyKey)?.data);
    expect(snapshotText).toContain("Aisyah Putri Ramadhani");
    expect(r2Objects.has(oldKey)).toBe(false);

    const beforeReuse = r2Objects.get("backups/bulanan-2026-12/manifest.json")?.data.byteLength;
    await scheduled(controller, env, execution);
    expect(r2Objects.get("backups/bulanan-2026-12/manifest.json")?.data.byteLength).toBe(
      beforeReuse,
    );
  });

  it("mencadangkan kehadiran Aisyah meski dokumen hari induk tidak ada", async () => {
    docs.delete("attendanceDays/2026-08-18");
    expect(docs.has("attendanceDays/2026-08-18/entries/stu-aisyah")).toBe(true);

    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const created = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(created.status).toBe(201);
    const payload = (await created.json()) as BackupCreateResponse;
    expect(payload.backup.counts.attendanceEntries).toBe(1);

    const snapshotText = new TextDecoder().decode(
      r2Objects.get(`backups/${payload.backup.id}/snapshot.json`)?.data,
    );
    expect(snapshotText).toContain("Aisyah Putri Ramadhani");
    expect(snapshotText).toContain("0091234561");

    const attendanceCsv = new TextDecoder().decode(
      r2Objects.get(`backups/${payload.backup.id}/attendance.csv`)?.data,
    );
    expect(attendanceCsv).toContain("Aisyah Putri Ramadhani");
    expect(attendanceCsv).toContain("0091234561");
  });

  it("mendeduplikasi 700 foto di backups/photo-store (0 salinan ulang pada backup ke-2) dan hanya menghapus foto yatim saat prune (ABS-29)", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const tinyBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
    const versionIso = "2026-08-01T00:00:00.000Z";
    for (let i = 1; i <= 700; i += 1) {
      const id = `stu-p-${String(i).padStart(3, "0")}`;
      putDoc(`students/${id}`, {
        id,
        nisn: `0096${String(i).padStart(6, "0")}`,
        nis: String(3000 + i),
        name: `Siswa Foto ${String(i).padStart(3, "0")}`,
        nameLower: `siswa foto ${String(i).padStart(3, "0")}`,
        gender: i % 2 === 0 ? "L" : "P",
        birthDate: "2013-01-01",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        photoUpdatedAt: versionIso,
        createdAt: versionIso,
        updatedAt: versionIso,
        createdBy: "staff-admin-rina",
        updatedBy: "staff-admin-rina",
      });
      r2Objects.set(`students/${id}`, {
        data: tinyBytes,
        metadata: { contentType: "image/jpeg" },
      });
    }

    const r2Bucket = env.STORAGE as R2Bucket;
    const origGet = r2Bucket.get.bind(r2Bucket);
    const origPut = r2Bucket.put.bind(r2Bucket);
    let photoGets = 0;
    let photoPuts = 0;
    r2Bucket.get = async (key: string) => {
      if (key.startsWith("students/") || key.startsWith("backups/photo-store/")) {
        photoGets += 1;
      }
      return origGet(key);
    };
    r2Bucket.put = async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      opts?: R2PutOptions,
    ) => {
      if (key.startsWith("backups/photo-store/")) {
        photoPuts += 1;
      }
      return origPut(key, value as ArrayBuffer, opts);
    };

    // Backup #1 copies all 700 photos into backups/photo-store/
    const backup1 = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(backup1.status).toBe(201);
    const b1Body = (await backup1.json()) as BackupCreateResponse;
    expect(photoGets).toBe(700);
    expect(photoPuts).toBe(700);
    expect(b1Body.backup.counts.photos).toBe(700);

    // Backup #2 performs ZERO photo gets or puts because photo-store already has all 700 versions
    vi.setSystemTime(new Date(Date.now() + 60_000));
    photoGets = 0;
    photoPuts = 0;
    const backup2 = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(backup2.status).toBe(201);
    const b2Body = (await backup2.json()) as BackupCreateResponse;
    expect(photoGets).toBe(0);
    expect(photoPuts).toBe(0);
    expect(b2Body.backup.counts.photos).toBe(700);

    // Add an expired backup referencing a shared key and an orphan key; prune keeps shared and removes orphan
    const b1Manifest = JSON.parse(
      new TextDecoder().decode(r2Objects.get(`backups/${b1Body.backup.id}/manifest.json`)?.data),
    ) as { photoRefs: Array<{ studentId: string; key: string; version: string }> };
    const sharedKey = b1Manifest.photoRefs[0]?.key ?? "";
    const orphanKey = "backups/photo-store/stu-orphan__2020-01-01T00-00-00-000Z";
    r2Objects.set(orphanKey, { data: tinyBytes, metadata: { contentType: "image/jpeg" } });
    const expiredManifest = {
      id: "harian-2020-02-01",
      createdAt: "2020-02-01T00:00:00.000Z",
      schoolDate: "2020-02-01",
      trigger: "scheduled",
      actorUid: null,
      actorName: null,
      academicYear: "2019/2020",
      schoolName: "SMP Negeri 1 Dawe Kudus",
      counts: {
        staff: 1,
        students: 1,
        classes: 1,
        classAssignments: 0,
        holidays: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
        photos: 2,
      },
      files: [{ name: "manifest.json", contentType: "application/json; charset=utf-8", bytes: 1 }],
      photoRefs: [
        { studentId: "stu-p-001", key: sharedKey, version: versionIso },
        { studentId: "stu-orphan", key: orphanKey, version: "2020-01-01T00:00:00.000Z" },
      ],
    };
    r2Objects.set("backups/harian-2020-02-01/manifest.json", {
      data: new TextEncoder().encode(`${JSON.stringify(expiredManifest)}\n`).buffer,
    });

    vi.setSystemTime(new Date(Date.now() + 60_000));
    const backup3 = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(backup3.status).toBe(201);
    expect(r2Objects.has("backups/harian-2020-02-01/manifest.json")).toBe(false);
    expect(r2Objects.has(sharedKey)).toBe(true);
    expect(r2Objects.has(orphanKey)).toBe(false);
  });

  it("mengosongkan photoUpdatedAt di snapshot bila berkas foto siswa tidak tersalin", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const versionIso = "2026-08-20T01:00:00.000Z";
    const seededAt = "2026-07-15T01:00:00.000Z";
    const citra: StudentRecord = {
      id: "stu-citra",
      nisn: "0091234563",
      nis: "1003",
      name: "Citra Lestari",
      nameLower: "citra lestari",
      gender: "P",
      birthDate: "2013-02-02",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      photoUpdatedAt: versionIso,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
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
      photoUpdatedAt: versionIso,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    const gina: StudentRecord = {
      id: "stu-gina",
      nisn: "0091234565",
      nis: "1005",
      name: "Gina Maharani",
      nameLower: "gina maharani",
      gender: "P",
      birthDate: "2013-05-05",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      photoUpdatedAt: versionIso,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    };
    putDoc(`students/${citra.id}`, citra as unknown as Record<string, unknown>);
    putDoc(`students/${farhan.id}`, farhan as unknown as Record<string, unknown>);
    putDoc(`students/${gina.id}`, gina as unknown as Record<string, unknown>);
    r2Objects.set(`students/${farhan.id}`, {
      data: new TextEncoder().encode("foto-farhan-fiktif").buffer,
      metadata: { contentType: "image/jpeg" },
    });
    r2Objects.set(`students/${gina.id}`, {
      data: new TextEncoder().encode("foto-gina-fiktif").buffer,
      metadata: { contentType: "image/jpeg" },
    });

    const r2Bucket = env.STORAGE as R2Bucket;
    const origGet = r2Bucket.get.bind(r2Bucket);
    r2Bucket.get = async (key: string) => {
      if (key === `students/${gina.id}`) {
        return null;
      }
      return origGet(key);
    };

    const created = await app.request(
      `${ORIGIN}/api/admin/backups`,
      { method: "POST", headers: adminHeaders },
      env,
    );
    expect(created.status).toBe(201);
    const payload = (await created.json()) as BackupCreateResponse;

    const snapshot = JSON.parse(
      new TextDecoder().decode(r2Objects.get(`backups/${payload.backup.id}/snapshot.json`)?.data),
    ) as { students: Array<{ id: string; photoUpdatedAt: string | null }> };
    expect(snapshot.students.find((student) => student.id === citra.id)?.photoUpdatedAt).toBeNull();
    expect(snapshot.students.find((student) => student.id === gina.id)?.photoUpdatedAt).toBeNull();
    expect(snapshot.students.find((student) => student.id === farhan.id)?.photoUpdatedAt).toBe(
      versionIso,
    );

    const manifest = JSON.parse(
      new TextDecoder().decode(r2Objects.get(`backups/${payload.backup.id}/manifest.json`)?.data),
    ) as { photoRefs: Array<{ studentId: string; key: string }> };
    expect(manifest.photoRefs.some((ref) => ref.studentId === citra.id)).toBe(false);
    expect(manifest.photoRefs.some((ref) => ref.studentId === gina.id)).toBe(false);
    const farhanRef = manifest.photoRefs.find((ref) => ref.studentId === farhan.id);
    expect(farhanRef?.key.startsWith("backups/photo-store/stu-farhan__")).toBe(true);
    expect(farhanRef ? r2Objects.has(farhanRef.key) : false).toBe(true);

    const liveCitra = decodeFirestoreFields(docs.get(`students/${citra.id}`)?.fields ?? {}) as {
      photoUpdatedAt?: string;
    };
    expect(liveCitra.photoUpdatedAt).toBe(versionIso);
  });
});
