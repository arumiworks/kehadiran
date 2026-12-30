import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffRole } from "../../shared/domain.ts";
import type {
  AttachmentAccessLog,
  BulkDispensasiResult,
  LeaveAttachmentUploadResponse,
  LeaveListResponse,
  LeaveOptionsResponse,
  LeaveRequestRecord,
} from "../../shared/leaves.ts";
import { DEFAULT_SCHOOL_SETTINGS } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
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
import { resetAllLoginRateLimits } from "../lib/rate-limit.ts";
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
    if (where.fieldFilter.op === "GREATER_THAN_OR_EQUAL") {
      return String(fieldValue ?? "") >= String(target ?? "");
    }
    if (where.fieldFilter.op === "LESS_THAN_OR_EQUAL") {
      return String(fieldValue ?? "") <= String(target ?? "");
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

function makeJpegWithExif(options: {
  width: number;
  height: number;
  exifText?: string;
}): Uint8Array<ArrayBuffer> {
  const soi = [0xff, 0xd8];
  const app0 = [
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01,
    0x00, 0x00,
  ];
  const app1: number[] = [];
  if (options.exifText) {
    const payload = [
      ...new TextEncoder().encode("Exif\0\0"),
      ...new TextEncoder().encode(options.exifText),
    ];
    const segLen = payload.length + 2;
    app1.push(0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff, ...payload);
  }
  const sof0 = [
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (options.height >> 8) & 0xff,
    options.height & 0xff,
    (options.width >> 8) & 0xff,
    options.width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00];
  const eoi = [0xff, 0xd9];
  return new Uint8Array([...soi, ...app0, ...app1, ...sof0, ...sos, ...eoi]);
}

function makeMinimalPdf(text = "Surat izin fiktif"): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);
  return new Uint8Array(encoded);
}

describe("Leaves & Dispensasi API (ADP-P3)", () => {
  const PROJECT_ID = "prima-leaves-test";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";
  const FIXED_NOW = new Date("2026-08-19T01:00:00.000Z");

  let docs: Map<string, MockDoc>;
  let r2Objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata }>;
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
  }

  function listCollection<T>(collectionName: string): T[] {
    const prefix = `${collectionName}/`;
    const out: T[] = [];
    for (const [key, value] of docs.entries()) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes("/")) {
        out.push(decodeFirestoreFields(value.fields) as T);
      }
    }
    return out;
  }

  async function makeStaffAuthHeaders(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
  }): Promise<Record<string, string>> {
    const nowIso = FIXED_NOW.toISOString();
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
      "Content-Type": "application/json",
    };
  }

  function makeMultipartHeaders(base: Record<string, string>): Record<string, string> {
    const { "Content-Type": _contentType, ...rest } = base;
    return rest;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    resetAllLoginRateLimits();
    clearGoogleTokenCache();

    docs = new Map();
    const mockR2 = createMockR2Bucket();
    r2Objects = mockR2.objects;

    const nowIso = FIXED_NOW.toISOString();
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      activeSchoolYearId: "2026-2027",
    });
    putDoc("schoolYears/2026-2027", {
      id: "2026-2027",
      name: "2026/2027",
      startDate: "2026-07-13",
      endDate: "2027-06-30",
      oddSemesterStart: "2026-07-13",
      oddSemesterEnd: "2026-12-19",
      evenSemesterStart: "2027-01-04",
      evenSemesterEnd: "2027-06-30",
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const classes: ClassRecord[] = [
      {
        id: "2026-2027_7a",
        name: "7A",
        grade: 7,
        academicYear: "2026/2027",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: "2026-2027_7b",
        name: "7B",
        grade: 7,
        academicYear: "2026/2027",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: "2026-2027_8a",
        name: "8A",
        grade: 8,
        academicYear: "2026/2027",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
    for (const cls of classes) {
      putDoc(`classes/${cls.id}`, cls as unknown as Record<string, unknown>);
    }

    const students: StudentRecord[] = [
      {
        id: "stu-aisyah",
        nisn: "0091234561",
        nis: null,
        name: "Aisyah Putri Ramadhani",
        nameLower: "aisyah putri ramadhani",
        gender: "P",
        birthDate: "2013-04-12",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
      {
        id: "stu-bima",
        nisn: "0091234562",
        nis: null,
        name: "Bima Adi Nugraha",
        nameLower: "bima adi nugraha",
        gender: "L",
        birthDate: "2013-05-01",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
      {
        id: "stu-citra",
        nisn: "0091234563",
        nis: null,
        name: "Citra Lestari",
        nameLower: "citra lestari",
        gender: "P",
        birthDate: "2013-06-15",
        classId: "2026-2027_7b",
        className: "7B",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
      {
        id: "stu-dimas",
        nisn: "0091234564",
        nis: null,
        name: "Dimas Pratama",
        nameLower: "dimas pratama",
        gender: "L",
        birthDate: "2012-03-20",
        classId: "2026-2027_8a",
        className: "8A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
    ];
    for (const student of students) {
      putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    }

    const homeroomAssignment: StoredClassAssignmentDoc = {
      id: "assign-wali-7a",
      staffUid: "staff-wali-7a",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-13",
      endDate: null,
      active: true,
    };
    putDoc(
      `classAssignments/${homeroomAssignment.id}`,
      homeroomAssignment as unknown as Record<string, unknown>,
    );

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    env = {
      STORAGE: mockR2.bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-leaves-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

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
                const existing = docs.get(rel)?.fields ?? {};
                if (write.updateMask) {
                  const nextFields = { ...existing };
                  for (const fieldPath of write.updateMask.fieldPaths) {
                    const nextVal = write.update.fields[fieldPath];
                    if (nextVal !== undefined) {
                      nextFields[fieldPath] = nextVal;
                    }
                  }
                  docs.set(rel, { fields: nextFields });
                } else {
                  docs.set(rel, { fields: write.update.fields });
                }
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
            const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;
            const results: Array<{
              document: { name: string; fields: Record<string, FirestoreValue> };
            }> = [];
            for (const [docPath, doc] of docs.entries()) {
              if (!docPath.startsWith(prefix)) {
                continue;
              }
              const sub = docPath.slice(prefix.length);
              if (sub.includes("/")) {
                continue;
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
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              fields?: Record<string, FirestoreValue>;
            };
            const maskFields = url.searchParams.getAll("updateMask.fieldPaths");
            const existing = docs.get(relPath)?.fields ?? {};
            if (maskFields.length > 0) {
              const nextFields = { ...existing };
              for (const key of maskFields) {
                const value = body.fields?.[key];
                if (value !== undefined) {
                  nextFields[key] = value;
                }
              }
              docs.set(relPath, { fields: nextFields });
            } else {
              docs.set(relPath, { fields: body.fields ?? {} });
            }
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

  it("enforces full RBAC matrix across all roles on /api/leaves/*", async () => {
    const admin = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const counselor = await makeStaffAuthHeaders({
      uid: "staff-bk",
      name: "Diah Wulandari, S.Pd.",
      username: "bk.diah",
      roles: ["counselor"],
    });
    const wali7a = await makeStaffAuthHeaders({
      uid: "staff-wali-7a",
      name: "Sari Hartati, S.Pd.",
      username: "wali.7a",
      roles: ["homeroom_teacher"],
    });
    const headmaster = await makeStaffAuthHeaders({
      uid: "staff-kepsek",
      name: "Drs. Ahmad Hidayat",
      username: "kepsek",
      roles: ["headmaster"],
    });
    const vice = await makeStaffAuthHeaders({
      uid: "staff-wakasek",
      name: "Hendra Pratama, M.Pd.",
      username: "wakasek",
      roles: ["vice_headmaster"],
    });
    const tu = await makeStaffAuthHeaders({
      uid: "staff-tu",
      name: "Eko Saputra",
      username: "tu.eko",
      roles: ["tu"],
    });
    const duty = await makeStaffAuthHeaders({
      uid: "staff-piket",
      name: "Budi Santoso",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    // TU and duty_teacher are rejected on all /api/leaves/* routes.
    for (const headers of [tu, duty]) {
      const optRes = await app.request(`${ORIGIN}/api/leaves/options`, { headers }, env);
      expect(optRes.status).toBe(403);
      const listRes = await app.request(`${ORIGIN}/api/leaves`, { headers }, env);
      expect(listRes.status).toBe(403);
      const postRes = await app.request(
        `${ORIGIN}/api/leaves`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            studentId: "stu-aisyah",
            type: "izin",
            startDate: "2026-08-19",
            endDate: "2026-08-19",
            description: "Izin acara keluarga di Kudus.",
          }),
        },
        env,
      );
      expect(postRes.status).toBe(403);
    }

    // Counselor can create school-wide leave (class 8A).
    const bkCreate = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: counselor,
        body: JSON.stringify({
          studentId: "stu-dimas",
          type: "sakit",
          startDate: "2026-08-19",
          endDate: "2026-08-20",
          description: "Demam tinggi dan istirahat di rumah.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(bkCreate.status).toBe(201);
    const bkLeave = ((await bkCreate.json()) as { leave: LeaveRequestRecord }).leave;

    // Homeroom teacher sees only class 7A in options and cannot write class 7B or bulk grade.
    const waliOptRes = await app.request(`${ORIGIN}/api/leaves/options`, { headers: wali7a }, env);
    expect(waliOptRes.status).toBe(200);
    const waliOptions = (await waliOptRes.json()) as LeaveOptionsResponse;
    expect(waliOptions.visibleClasses.map((cls) => cls.className)).toEqual(["7A"]);
    expect(waliOptions.canBulkAllClasses).toBe(false);
    expect(waliOptions.students.every((stu) => stu.classId === "2026-2027_7a")).toBe(true);

    const waliOtherClass = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: wali7a,
        body: JSON.stringify({
          studentId: "stu-citra",
          type: "izin",
          startDate: "2026-08-19",
          endDate: "2026-08-19",
          description: "Acara keluarga di luar kota.",
        }),
      },
      env,
    );
    expect(waliOtherClass.status).toBe(403);

    const waliGradeBulk = await app.request(
      `${ORIGIN}/api/leaves/bulk-dispensasi`,
      {
        method: "POST",
        headers: wali7a,
        body: JSON.stringify({
          scope: "grade",
          grade: 7,
          startDate: "2026-08-22",
          endDate: "2026-08-22",
          description: "Lomba tingkat kabupaten.",
        }),
      },
      env,
    );
    expect(waliGradeBulk.status).toBe(403);

    const waliListOtherClass = await app.request(
      `${ORIGIN}/api/leaves?classId=2026-2027_7b`,
      { headers: wali7a },
      env,
    );
    expect(waliListOtherClass.status).toBe(403);

    const waliCreate7a = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: wali7a,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "izin",
          startDate: "2026-08-21",
          endDate: "2026-08-21",
          description: "Keperluan keluarga penting.",
          initialStatus: "pending",
        }),
      },
      env,
    );
    expect(waliCreate7a.status).toBe(201);
    const pendingLeave = ((await waliCreate7a.json()) as { leave: LeaveRequestRecord }).leave;

    // Headmaster and vice_headmaster can read all leaves, cannot perform any writes.
    for (const headers of [headmaster, vice]) {
      const listRes = await app.request(`${ORIGIN}/api/leaves`, { headers }, env);
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as LeaveListResponse;
      expect(listBody.totalCount).toBe(2);
      expect(listBody.canManage).toBe(false);

      const createRes = await app.request(
        `${ORIGIN}/api/leaves`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            studentId: "stu-bima",
            type: "izin",
            startDate: "2026-08-24",
            endDate: "2026-08-24",
            description: "Keperluan keluarga siswa.",
          }),
        },
        env,
      );
      expect(createRes.status).toBe(403);

      const verifyRes = await app.request(
        `${ORIGIN}/api/leaves/${pendingLeave.id}/verify`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ decision: "approved" }),
        },
        env,
      );
      expect(verifyRes.status).toBe(403);

      const decisionRes = await app.request(
        `${ORIGIN}/api/leaves/${bkLeave.id}/decision`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({ action: "cancel", reason: "Alasan pembatalan." }),
        },
        env,
      );
      expect(decisionRes.status).toBe(403);

      const form = new FormData();
      form.append("files", new File([makeMinimalPdf()], "surat.pdf", { type: "application/pdf" }));
      const uploadRes = await app.request(
        `${ORIGIN}/api/leaves/${bkLeave.id}/attachments`,
        { method: "POST", headers: makeMultipartHeaders(headers), body: form },
        env,
      );
      expect(uploadRes.status).toBe(403);
    }

    // Admin uploads an attachment and headmaster can read/download it (logged).
    const form = new FormData();
    form.append("files", new File([makeMinimalPdf()], "surat.pdf", { type: "application/pdf" }));
    const uploadRes = await app.request(
      `${ORIGIN}/api/leaves/${bkLeave.id}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: form },
      env,
    );
    expect(uploadRes.status).toBe(201);
    const uploaded = (await uploadRes.json()) as LeaveAttachmentUploadResponse;
    const attachmentId = uploaded.attachments[0]?.id ?? "";

    const headView = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachmentId}`,
      { headers: headmaster },
      env,
    );
    expect(headView.status).toBe(200);
    const headDelete = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachmentId}`,
      { method: "DELETE", headers: headmaster },
      env,
    );
    expect(headDelete.status).toBe(403);

    // Homeroom teacher cannot read attachment from class 8A.
    const waliRead8a = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachmentId}`,
      { headers: wali7a },
      env,
    );
    expect(waliRead8a.status).toBe(403);
  });

  it("rejects overlapping dates (BR-IZN-05), skips conflicts in bulk Dispensasi (BR-IZN-04), and handles dates outside school year", async () => {
    const admin = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const outsideYear = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "izin",
          startDate: "2026-07-01",
          endDate: "2026-07-02",
          description: "Sebelum tahun ajaran mulai.",
        }),
      },
      env,
    );
    expect(outsideYear.status).toBe(422);

    const first = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "sakit",
          startDate: "2026-08-20",
          endDate: "2026-08-22",
          description: "Sakit flu dan istirahat.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(first.status).toBe(201);

    const overlap = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "izin",
          startDate: "2026-08-22",
          endDate: "2026-08-23",
          description: "Tumpang tindih tanggal.",
        }),
      },
      env,
    );
    expect(overlap.status).toBe(409);

    // Bulk Dispensasi for grade 7 (Aisyah, Bima, Citra) skips Aisyah due to conflict.
    const bulkRes = await app.request(
      `${ORIGIN}/api/leaves/bulk-dispensasi`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          scope: "grade",
          grade: 7,
          startDate: "2026-08-21",
          endDate: "2026-08-22",
          description: "Lomba pramuka tingkat kecamatan.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(bulkRes.status).toBe(201);
    const bulkBody = (await bulkRes.json()) as BulkDispensasiResult;
    expect(bulkBody.createdCount).toBe(2);
    expect(bulkBody.skippedCount).toBe(1);
    expect(bulkBody.skippedDetails[0]?.studentId).toBe("stu-aisyah");

    // Shared group attachment shows up in listLeaves as groupAttachments.
    const form = new FormData();
    form.append(
      "files",
      new File([makeMinimalPdf("Surat tugas lomba")], "surat-tugas.pdf", {
        type: "application/pdf",
      }),
    );
    const grpAttach = await app.request(
      `${ORIGIN}/api/leaves/groups/${bulkBody.group.id}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: form },
      env,
    );
    expect(grpAttach.status).toBe(201);

    const listRes = await app.request(
      `${ORIGIN}/api/leaves?type=dispensasi`,
      { headers: admin },
      env,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as LeaveListResponse;
    expect(listBody.leaves).toHaveLength(2);
    expect(listBody.leaves[0]?.groupAttachments).toHaveLength(1);
  });

  it("enforces transactional verification (BR-IZN-06), reject notes, overturn, and group cancel/shorten", async () => {
    const admin = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const createRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "izin",
          startDate: "2026-08-24",
          endDate: "2026-08-26",
          description: "Acara keluarga di luar kota.",
          initialStatus: "pending",
        }),
      },
      env,
    );
    const leave = ((await createRes.json()) as { leave: LeaveRequestRecord }).leave;

    // Reject requires 5–500 note.
    const shortReject = await app.request(
      `${ORIGIN}/api/leaves/${leave.id}/verify`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ decision: "rejected", decisionNote: "No" }),
      },
      env,
    );
    expect(shortReject.status).toBe(400);

    const validReject = await app.request(
      `${ORIGIN}/api/leaves/${leave.id}/verify`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          decision: "rejected",
          decisionNote: "Bukti surat belum dilengkapi orang tua.",
        }),
      },
      env,
    );
    expect(validReject.status).toBe(200);

    // Second verify returns 409.
    const secondVerify = await app.request(
      `${ORIGIN}/api/leaves/${leave.id}/verify`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ decision: "approved" }),
      },
      env,
    );
    expect(secondVerify.status).toBe(409);

    // Overturn rejected -> approved works and writes history.
    const overturn = await app.request(
      `${ORIGIN}/api/leaves/${leave.id}/decision`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          action: "approve",
          reason: "Surat asli sudah diserahkan ke guru BK.",
        }),
      },
      env,
    );
    expect(overturn.status).toBe(200);
    const overturned = ((await overturn.json()) as { leave: LeaveRequestRecord }).leave;
    expect(overturned.status).toBe("approved");
    expect(overturned.history.some((evt) => evt.action === "overturned_approved")).toBe(true);

    // Overturn blocked if another active leave now overlaps the date range.
    const secondLeaveRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-bima",
          type: "izin",
          startDate: "2026-08-24",
          endDate: "2026-08-25",
          description: "Urusan keluarga di Kudus.",
          initialStatus: "pending",
        }),
      },
      env,
    );
    const secondLeave = ((await secondLeaveRes.json()) as { leave: LeaveRequestRecord }).leave;
    await app.request(
      `${ORIGIN}/api/leaves/${secondLeave.id}/verify`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ decision: "rejected", decisionNote: "Data belum lengkap." }),
      },
      env,
    );
    await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-bima",
          type: "sakit",
          startDate: "2026-08-25",
          endDate: "2026-08-25",
          description: "Demam tinggi saat pagi hari.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    const blockedOverturn = await app.request(
      `${ORIGIN}/api/leaves/${secondLeave.id}/decision`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({ action: "approve", reason: "Mencoba setujui ulang." }),
      },
      env,
    );
    expect(blockedOverturn.status).toBe(409);

    // Group shorten and cancel.
    const bulkRes = await app.request(
      `${ORIGIN}/api/leaves/bulk-dispensasi`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          scope: "students",
          studentIds: ["stu-citra", "stu-dimas"],
          startDate: "2026-08-27",
          endDate: "2026-08-29",
          description: "Pelatihan olimpiade sains.",
        }),
      },
      env,
    );
    const groupId = ((await bulkRes.json()) as BulkDispensasiResult).group.id;

    const groupShorten = await app.request(
      `${ORIGIN}/api/leaves/groups/${groupId}/decision`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          action: "shorten",
          newEndDate: "2026-08-28",
          reason: "Kegiatan selesai lebih cepat.",
        }),
      },
      env,
    );
    expect(groupShorten.status).toBe(200);
    const groupLeavesAfterShorten = listCollection<LeaveRequestRecord>("leaveRequests").filter(
      (item) => item.groupId === groupId,
    );
    expect(groupLeavesAfterShorten.every((item) => item.endDate === "2026-08-28")).toBe(true);

    const groupCancel = await app.request(
      `${ORIGIN}/api/leaves/groups/${groupId}/decision`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          action: "cancel",
          reason: "Jadwal pelatihan ditunda panitia.",
        }),
      },
      env,
    );
    expect(groupCancel.status).toBe(200);
    const groupLeavesAfterCancel = listCollection<LeaveRequestRecord>("leaveRequests").filter(
      (item) => item.groupId === groupId,
    );
    expect(groupLeavesAfterCancel.every((item) => item.status === "cancelled")).toBe(true);
  });

  it("enforces attachment security (D-119) and deduplicated access logs (BR-IZN-08)", async () => {
    const admin = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const createRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "sakit",
          startDate: "2026-08-19",
          endDate: "2026-08-19",
          description: "Kontrol ke klinik pagi.",
        }),
      },
      env,
    );
    const leaveId = ((await createRes.json()) as { leave: LeaveRequestRecord }).leave.id;

    // Reject disguised SVG renamed to .jpg (400).
    const fakeForm = new FormData();
    fakeForm.append(
      "files",
      new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], "surat.jpg", {
        type: "image/jpeg",
      }),
    );
    const fakeRes = await app.request(
      `${ORIGIN}/api/leaves/${leaveId}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: fakeForm },
      env,
    );
    expect(fakeRes.status).toBe(400);

    // Reject >10 MB (413).
    const bigForm = new FormData();
    bigForm.append(
      "files",
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], "besar.pdf", { type: "application/pdf" }),
    );
    const bigRes = await app.request(
      `${ORIGIN}/api/leaves/${leaveId}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: bigForm },
      env,
    );
    expect(bigRes.status).toBe(413);

    // Reject >24 MP image (400).
    const hugeJpeg = makeJpegWithExif({ width: 6000, height: 5000 });
    const hugeForm = new FormData();
    hugeForm.append("files", new File([hugeJpeg], "huge.jpg", { type: "image/jpeg" }));
    const hugeRes = await app.request(
      `${ORIGIN}/api/leaves/${leaveId}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: hugeForm },
      env,
    );
    expect(hugeRes.status).toBe(400);

    // Reject 4th file (400).
    const fourForm = new FormData();
    for (let i = 1; i <= 4; i += 1) {
      fourForm.append(
        "files",
        new File([makeMinimalPdf(`PDF ${i}`)], `surat-${i}.pdf`, { type: "application/pdf" }),
      );
    }
    const fourRes = await app.request(
      `${ORIGIN}/api/leaves/${leaveId}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: fourForm },
      env,
    );
    expect(fourRes.status).toBe(400);

    // Upload JPEG with APP1 EXIF marker -> verify EXIF stripped in R2.
    const exifSecret = "GPS-SECRET-COORDINATE-123";
    const jpegWithExif = makeJpegWithExif({ width: 1200, height: 900, exifText: exifSecret });
    const exifForm = new FormData();
    exifForm.append("files", new File([jpegWithExif], "surat-dokter.jpg", { type: "image/jpeg" }));
    const exifUpload = await app.request(
      `${ORIGIN}/api/leaves/${leaveId}/attachments`,
      { method: "POST", headers: makeMultipartHeaders(admin), body: exifForm },
      env,
    );
    expect(exifUpload.status).toBe(201);
    const exifBody = (await exifUpload.json()) as LeaveAttachmentUploadResponse;
    const attachment = exifBody.attachments[0];
    expect(attachment).toBeTruthy();

    const storedR2 = r2Objects.get(attachment?.r2Key ?? "");
    expect(storedR2).toBeTruthy();
    const storedText = new TextDecoder("latin1").decode(storedR2?.data);
    expect(storedText).not.toContain(exifSecret);
    expect(storedText).not.toContain("Exif");

    // Verify serving headers (inline vs ?download=1) and access log dedup.
    const reqHeaders = { ...admin, "cf-connecting-ip": "203.0.113.10" };
    const view1 = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachment?.id}`,
      { headers: reqHeaders },
      env,
    );
    expect(view1.status).toBe(200);
    expect(view1.headers.get("Cache-Control")).toBe("no-store");
    expect(view1.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(view1.headers.get("Content-Disposition")).toContain("inline;");
    expect(view1.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(listCollection<AttachmentAccessLog>("attachmentAccessLogs")).toHaveLength(1);

    // Repeat inline view within 10 minutes does NOT add a second log.
    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 5 * 60_000));
    const view2 = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachment?.id}`,
      { headers: reqHeaders },
      env,
    );
    expect(view2.status).toBe(200);
    expect(listCollection<AttachmentAccessLog>("attachmentAccessLogs")).toHaveLength(1);

    // Download (?download=1) ALWAYS logs.
    const downloadRes = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachment?.id}?download=1`,
      { headers: reqHeaders },
      env,
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("Content-Disposition")).toContain("attachment;");
    expect(listCollection<AttachmentAccessLog>("attachmentAccessLogs")).toHaveLength(2);

    // Inline view after >10 minutes logs again.
    vi.setSystemTime(new Date(FIXED_NOW.getTime() + 11 * 60_000));
    const view3 = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachment?.id}`,
      { headers: reqHeaders },
      env,
    );
    expect(view3.status).toBe(200);
    expect(listCollection<AttachmentAccessLog>("attachmentAccessLogs")).toHaveLength(3);

    // Confirm no 4th attachment can be added after reaching 3.
    const twoMore = new FormData();
    twoMore.append("files", new File([makeMinimalPdf("A")], "a.pdf", { type: "application/pdf" }));
    twoMore.append("files", new File([makeMinimalPdf("B")], "b.pdf", { type: "application/pdf" }));
    expect(
      (
        await app.request(
          `${ORIGIN}/api/leaves/${leaveId}/attachments`,
          { method: "POST", headers: makeMultipartHeaders(admin), body: twoMore },
          env,
        )
      ).status,
    ).toBe(201);

    const overflow = new FormData();
    overflow.append("files", new File([makeMinimalPdf("C")], "c.pdf", { type: "application/pdf" }));
    expect(
      (
        await app.request(
          `${ORIGIN}/api/leaves/${leaveId}/attachments`,
          { method: "POST", headers: makeMultipartHeaders(admin), body: overflow },
          env,
        )
      ).status,
    ).toBe(400);

    // Delete attachment removes R2 object and index doc.
    const delRes = await app.request(
      `${ORIGIN}/api/leaves/attachments/${attachment?.id}`,
      { method: "DELETE", headers: admin },
      env,
    );
    expect(delRes.status).toBe(200);
    expect(r2Objects.has(attachment?.r2Key ?? "")).toBe(false);
    expect(readDoc(`leaveAttachmentIndex/${attachment?.id}`)).toBeNull();
  });
});
