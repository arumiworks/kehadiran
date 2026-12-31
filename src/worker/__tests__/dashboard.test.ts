import { Hono } from "hono";
import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  type DailyAttendanceSummaryDoc,
  type DashboardResponse,
  SUMMARY_CRON_UTC,
} from "../../shared/dashboard.ts";
import type { StaffRole } from "../../shared/domain.ts";
import { DEFAULT_SCHOOL_SETTINGS, type HomeroomAssignment } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import { buildAttendanceReport } from "../lib/attendance-report.ts";
import {
  clearDashboardSummaryCache,
  invalidateAttendanceSummary,
  writeScheduledDailySummary,
} from "../lib/attendance-summary.ts";
import {
  createWorkerFirestore,
  type StoredClassAssignmentDoc,
  type StoredStaffDoc,
} from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreClient,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { restoreBackupSnapshot } from "../lib/restore-store.ts";
import { handleScheduledBackup } from "../lib/scheduled.ts";
import { CSRF_HEADER_NAME, createSessionToken, SESSION_COOKIE_NAME } from "../lib/session.ts";
import { dashboardRoutes } from "../routes/dashboard.ts";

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

function makeEntry(
  partial: Pick<
    AttendanceEntryRecord,
    "studentId" | "nisn" | "studentName" | "classId" | "className" | "status"
  > &
    Partial<AttendanceEntryRecord>,
): AttendanceEntryRecord {
  const recordedAt = partial.recordedAt ?? "2026-08-16T23:50:00.000Z";
  return {
    id: partial.studentId,
    dateKey: partial.dateKey ?? "2026-08-17",
    studentId: partial.studentId,
    nisn: partial.nisn,
    studentName: partial.studentName,
    classId: partial.classId,
    className: partial.className,
    academicYear: partial.academicYear ?? "2026/2027",
    status: partial.status,
    arrivalTime:
      partial.arrivalTime !== undefined
        ? partial.arrivalTime
        : partial.status === "late"
          ? "07:12"
          : partial.status === "present"
            ? "06:54"
            : null,
    lateThresholdTime: partial.lateThresholdTime ?? "07:00",
    source: partial.source ?? "qr_scan",
    reason: partial.reason ?? null,
    recordedAt,
    recordedBy: partial.recordedBy ?? "staff-duty-budi",
    recordedByName: partial.recordedByName ?? "Budi Santoso, S.Pd.",
    updatedAt: partial.updatedAt ?? recordedAt,
    updatedBy: partial.updatedBy ?? "staff-duty-budi",
  };
}

function createMockR2Bucket() {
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
      return {
        objects: [...objects.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key }) as R2Object),
        truncated: false,
        delimitedPrefixes: [],
      } as unknown as R2Objects;
    },
  } as unknown as R2Bucket;

  return { bucket, objects };
}

describe("Dashboard API (/api/dashboard) & daily summaries (ABS-30)", () => {
  const PROJECT_ID = "prima-dashboard-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;
  let firestore: FirestoreClient;
  let testApp: Hono<{ Bindings: Cloudflare.Env }>;
  let entryQueryCount: number;
  let todayEntryQueryCount: number;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
  }

  async function makeStaffAuth(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
  }) {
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
      profile: {
        uid: staff.uid,
        name: staff.name,
        username: staff.username,
        allowedGoogleEmail: null,
        hasPassword: true,
        roles: staff.roles,
        active: true,
        homeroomClassName: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      headers: {
        Origin: ORIGIN,
        Cookie: `${SESSION_COOKIE_NAME}=${token}`,
        [CSRF_HEADER_NAME]: csrf,
      },
    };
  }

  function seedBaseSchool(): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });

    const classes: ClassRecord[] = [
      {
        id: "2026-2027_7a",
        name: "7A",
        academicYear: "2026/2027",
        createdAt: seededAt,
        updatedAt: seededAt,
      },
      {
        id: "2026-2027_8b",
        name: "8B",
        academicYear: "2026/2027",
        createdAt: seededAt,
        updatedAt: seededAt,
      },
    ];
    for (const cls of classes) {
      putDoc(`classes/${cls.id}`, cls as unknown as Record<string, unknown>);
    }

    const students: StudentRecord[] = [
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
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin-rina",
        updatedBy: "staff-admin-rina",
      },
      {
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
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin-rina",
        updatedBy: "staff-admin-rina",
      },
      {
        id: "stu-dimas",
        nisn: "0081234564",
        nis: "1004",
        name: "Dimas Saputra",
        nameLower: "dimas saputra",
        gender: "L",
        birthDate: "2012-11-18",
        classId: "2026-2027_8b",
        className: "8B",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: null,
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin-rina",
        updatedBy: "staff-admin-rina",
      },
    ];
    for (const student of students) {
      putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    }
  }

  function seedAssignment(assignment: HomeroomAssignment): void {
    const doc: StoredClassAssignmentDoc = { ...assignment };
    putDoc(`classAssignments/${assignment.id}`, doc as unknown as Record<string, unknown>);
  }

  async function getDashboard(headers: Record<string, string>, query = "") {
    const response = await testApp.request(
      `${ORIGIN}/api/dashboard${query ? `?${query}` : ""}`,
      { method: "GET", headers: { Cookie: headers.Cookie ?? "" } },
      env,
    );
    return {
      status: response.status,
      body: (await response.json()) as DashboardResponse | { message: string },
    };
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Selasa, 18 Agustus 2026 pukul 08:00 WIB (Asia/Jakarta = UTC+7)
    vi.setSystemTime(new Date("2026-08-18T01:00:00.000Z"));
    clearGoogleTokenCache();
    clearDashboardSummaryCache();
    entryQueryCount = 0;
    todayEntryQueryCount = 0;

    docs = new Map();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const serviceAccount = {
      type: "service_account",
      project_id: PROJECT_ID,
      client_email: "svc@prima-dashboard-test.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    };

    env = {
      STORAGE: createMockR2Bucket().bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    const createdFirestore = createWorkerFirestore(env);
    if (!createdFirestore) {
      throw new Error("Expected mock Firestore client to be created.");
    }
    firestore = createdFirestore;

    testApp = new Hono<{ Bindings: Cloudflare.Env }>()
      .basePath("/api")
      .route("/dashboard", dashboardRoutes as never);

    seedBaseSchool();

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

          if (decodedPath.endsWith(":commit")) {
            const body = JSON.parse(String(init?.body ?? "{}")) as { writes?: FirestoreWrite[] };
            for (const write of body.writes ?? []) {
              if (write.delete) {
                docs.delete(write.delete.slice(dbPrefix.length));
              } else if (write.update) {
                docs.set(write.update.name.slice(dbPrefix.length), {
                  fields: write.update.fields,
                });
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
            if (collectionId === "entries") {
              entryQueryCount += 1;
              if (parentRel === "attendanceDays/2026-08-18") {
                todayEntryQueryCount += 1;
              }
            }
            const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;

            const results: Array<{
              document: { name: string; fields: Record<string, FirestoreValue> };
            }> = [];

            for (const [docPath, doc] of docs.entries()) {
              if (allDescendants) {
                const segments = docPath.split("/");
                if (segments.length < 2 || segments[segments.length - 2] !== collectionId) {
                  continue;
                }
              } else {
                if (!docPath.startsWith(prefix)) {
                  continue;
                }
                if (docPath.slice(prefix.length).includes("/")) {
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
    clearDashboardSummaryCache();
  });

  it("memberi total yang sama dengan rekap untuk hari dan kelas yang sama, dan koreksi mengubah keduanya", async () => {
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-aisyah",
      makeEntry({
        studentId: "stu-aisyah",
        nisn: "0091234561",
        studentName: "Aisyah Putri Ramadhani",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "06:54",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-bima",
      makeEntry({
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Prasetyo",
        classId: "2026-2027_7a",
        className: "7A",
        status: "late",
        arrivalTime: "07:03",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );

    const admin = await makeStaffAuth({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    const dashBefore = await getDashboard(admin.headers, "classId=2026-2027_7a");
    expect(dashBefore.status).toBe(200);
    const dashBody = dashBefore.body as DashboardResponse;

    const reportBefore = await buildAttendanceReport({
      firestore,
      staff: admin.profile,
      query: { dateKey: "2026-08-18", classId: "2026-2027_7a" },
      now: new Date(),
    });
    expect(reportBefore.ok).toBe(true);
    if (!reportBefore.ok) return;

    expect(dashBody.today.present).toBe(reportBefore.response.totals.present);
    expect(dashBody.today.late).toBe(reportBefore.response.totals.late);
    expect(dashBody.today.excused).toBe(reportBefore.response.totals.excused);
    expect(dashBody.today.sick).toBe(reportBefore.response.totals.sick);
    expect(dashBody.today.absent).toBe(reportBefore.response.totals.absent);
    expect(dashBody.today.unrecorded).toBe(reportBefore.response.totals.unrecorded);
    expect(dashBody.today.arrivedCount).toBe(reportBefore.response.totals.totalArrivals);

    // Simulasikan koreksi status Bima menjadi Sakit + invalidasi ringkasan
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-bima",
      makeEntry({
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Prasetyo",
        classId: "2026-2027_7a",
        className: "7A",
        status: "sick",
        arrivalTime: null,
        source: "correction",
        reason: "Surat sakit dari orang tua.",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );
    await invalidateAttendanceSummary(firestore, "2026-08-18");

    const dashAfter = await getDashboard(admin.headers, "classId=2026-2027_7a");
    expect(dashAfter.status).toBe(200);
    const dashAfterBody = dashAfter.body as DashboardResponse;

    const reportAfter = await buildAttendanceReport({
      firestore,
      staff: admin.profile,
      query: { dateKey: "2026-08-18", classId: "2026-2027_7a" },
      now: new Date(),
    });
    expect(reportAfter.ok).toBe(true);
    if (!reportAfter.ok) return;

    expect(dashAfterBody.today.late).toBe(0);
    expect(dashAfterBody.today.sick).toBe(1);
    expect(dashAfterBody.today.arrivedCount).toBe(1);
    expect(dashAfterBody.today.sick).toBe(reportAfter.response.totals.sick);
    expect(dashAfterBody.today.arrivedCount).toBe(reportAfter.response.totals.totalArrivals);
  });

  it("membatasi cakupan wali kelas (D-24), guru piket, dan memvalidasi filter kelas", async () => {
    seedAssignment({
      id: "asg-hendro-7a",
      staffUid: "staff-wali-hendro",
      classId: "7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-15",
      endDate: null,
      active: true,
    });
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-aisyah",
      makeEntry({
        studentId: "stu-aisyah",
        nisn: "0091234561",
        studentName: "Aisyah Putri Ramadhani",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "06:50",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-dimas",
      makeEntry({
        studentId: "stu-dimas",
        nisn: "0081234564",
        studentName: "Dimas Saputra",
        classId: "2026-2027_8b",
        className: "8B",
        status: "present",
        arrivalTime: "06:55",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );

    const homeroom = await makeStaffAuth({
      uid: "staff-wali-hendro",
      name: "Hendro Wijaya, S.Pd.",
      username: "hendro.wali",
      roles: ["homeroom_teacher"],
    });

    const own = await getDashboard(homeroom.headers);
    expect(own.status).toBe(200);
    const ownBody = own.body as DashboardResponse;
    expect(ownBody.scope).toBe("homeroom");
    expect(ownBody.visibleClasses).toEqual([{ classId: "2026-2027_7a", className: "7A" }]);
    expect(ownBody.classesToday.map((cls) => cls.classId)).toEqual(["2026-2027_7a"]);
    expect(ownBody.today.arrivedCount).toBe(1);

    const forbidden = await getDashboard(homeroom.headers, "classId=2026-2027_8b");
    expect(forbidden.status).toBe(403);

    const duty = await makeStaffAuth({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    const dutyRes = await getDashboard(duty.headers);
    expect(dutyRes.status).toBe(200);
    const dutyBody = dutyRes.body as DashboardResponse;
    expect(dutyBody.scope).toBe("duty");
    expect(dutyBody.today.arrivedCount).toBe(2);
    expect(dutyBody.classesToday).toEqual([]);
    expect(dutyBody.trend30Days).toEqual([]);
    expect(dutyBody.visibleClasses).toEqual([]);

    const dutyClass = await getDashboard(duty.headers, "classId=2026-2027_7a");
    expect(dutyClass.status).toBe(403);

    const admin = await makeStaffAuth({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });
    const unknownClass = await getDashboard(admin.headers, "classId=tidak-ada");
    expect(unknownClass.status).toBe(400);
  });

  it("melewati hari libur di tengah 30 hari sekolah tanpa membuat celah bernilai nol", async () => {
    putDoc("schoolDays/2026-08-17", {
      date: "2026-08-17",
      name: "Hari Kemerdekaan",
      type: "holiday",
      kind: "national",
      source: "manual",
      groupId: null,
      updatedAt: "2026-08-01T00:00:00.000Z",
      updatedBy: "staff-admin-rina",
    });

    const admin = await makeStaffAuth({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    const result = await getDashboard(admin.headers);
    expect(result.status).toBe(200);
    const firstBody = result.body as DashboardResponse;
    expect(firstBody.hasAnyRecords).toBe(true);
    expect(firstBody.trend30Days.length).toBe(9);
    expect(firstBody.trendPendingDays).toBe(21);
    expect(firstBody.trend30Days.some((point) => point.dateKey === "2026-08-17")).toBe(false);
    // Minggu 2026-08-16 juga bukan hari efektif sekolah
    expect(firstBody.trend30Days.some((point) => point.dateKey === "2026-08-16")).toBe(false);
    expect(firstBody.trend30Days[firstBody.trend30Days.length - 1]?.dateKey).toBe("2026-08-18");
    expect(docs.has("attendanceSummaries/2026-08-15")).toBe(true);
    expect(docs.has("attendanceSummaries/2026-08-17")).toBe(false);

    let body = firstBody;
    for (let i = 0; i < 3; i += 1) {
      const next = await getDashboard(admin.headers);
      expect(next.status).toBe(200);
      body = next.body as DashboardResponse;
    }
    expect(body.trend30Days.length).toBe(30);
    expect(body.trendPendingDays).toBeUndefined();
    expect(body.trend30Days.some((point) => point.dateKey === "2026-08-17")).toBe(false);
    expect(body.trend30Days.some((point) => point.dateKey === "2026-08-16")).toBe(false);
    expect(body.trend30Days[body.trend30Days.length - 1]?.dateKey).toBe("2026-08-18");
    expect(docs.has("attendanceSummaries/2026-08-17")).toBe(false);
  });

  it("mengecualikan siswa baru sebelum tanggal bergabung dan membentuk ember 10 menit dengan batas tepat", async () => {
    putDoc("students/stu-baru", {
      id: "stu-baru",
      nisn: "0099999999",
      nis: "1999",
      name: "Siswa Baru Contoh",
      nameLower: "siswa baru contoh",
      gender: "L",
      birthDate: "2013-01-01",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: "2026-08-18T00:30:00.000Z", // 2026-08-18 WIB
      updatedAt: "2026-08-18T00:30:00.000Z",
      createdBy: "staff-admin-rina",
      updatedBy: "staff-admin-rina",
    });

    putDoc(
      "attendanceDays/2026-08-18/entries/stu-aisyah",
      makeEntry({
        studentId: "stu-aisyah",
        nisn: "0091234561",
        studentName: "Aisyah Putri Ramadhani",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "06:54",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-bima",
      makeEntry({
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Prasetyo",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "07:00",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-dimas",
      makeEntry({
        studentId: "stu-dimas",
        nisn: "0081234564",
        studentName: "Dimas Saputra",
        classId: "2026-2027_8b",
        className: "8B",
        status: "late",
        arrivalTime: "07:22",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );

    const admin = await makeStaffAuth({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    const result = await getDashboard(admin.headers);
    expect(result.status).toBe(200);
    const body = result.body as DashboardResponse;
    expect(body.hasAnyRecords).toBe(true);

    // Pada 2026-08-18 siswa baru ikut dihitung aktif (total 4), sedangkan 2026-08-17 tetap 3
    expect(body.today.activeStudents).toBe(4);
    expect(body.today.unrecorded).toBe(1);
    const aug17 = body.trend30Days.find((point) => point.dateKey === "2026-08-17");
    expect(aug17?.activeStudents).toBe(3);

    // Slot 06.50, 07.00 (tepat 07:00 -> tidak terlambat!), 07.10 (kosong -> terlambat), 07.20 (terlambat)
    expect(body.arrivalHistogram).toEqual([
      { startHHmm: "06:50", endHHmm: "07:00", label: "06.50", count: 1, isLateBucket: false },
      { startHHmm: "07:00", endHHmm: "07:10", label: "07.00", count: 1, isLateBucket: false },
      { startHHmm: "07:10", endHHmm: "07:20", label: "07.10", count: 0, isLateBucket: true },
      { startHHmm: "07:20", endHHmm: "07:30", label: "07.20", count: 1, isLateBucket: true },
    ]);

    // Cache hari ini bertahan 60 detik sehingga kueri entries hari ini tidak diulang
    const countAfterFirst = todayEntryQueryCount;
    expect(entryQueryCount).toBeGreaterThanOrEqual(todayEntryQueryCount);
    await getDashboard(admin.headers);
    expect(todayEntryQueryCount).toBe(countAfterFirst);
  });

  it("menjalankan cron ringkasan harian 10:00 UTC tanpa R2 dan restore menghapus attendanceSummaries", async () => {
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-aisyah",
      makeEntry({
        studentId: "stu-aisyah",
        nisn: "0091234561",
        studentName: "Aisyah Putri Ramadhani",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "06:48",
        dateKey: "2026-08-18",
      }) as unknown as Record<string, unknown>,
    );

    const envWithoutStorage = {
      ...env,
      STORAGE: undefined,
    } as unknown as Cloudflare.Env;

    await handleScheduledBackup(
      {
        cron: SUMMARY_CRON_UTC,
        scheduledTime: Date.parse("2026-08-18T10:00:00.000Z"),
        noRetry: () => undefined,
      } as ScheduledController,
      envWithoutStorage,
      {} as ExecutionContext,
    );

    const written = readDoc<DailyAttendanceSummaryDoc>("attendanceSummaries/2026-08-18");
    expect(written?.dateKey).toBe("2026-08-18");
    expect(written?.classes.find((cls) => cls.classId === "2026-2027_7a")?.present).toBe(1);

    // Pastikan restore menghapus dokumen attendanceSummaries
    const admin = await makeStaffAuth({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });
    const r2 = createMockR2Bucket();
    const manifest = {
      id: "manual-20260818T010000Z",
      createdAt: "2026-08-18T01:00:00.000Z",
      schoolDate: "2026-08-18",
      trigger: "manual",
      actorUid: admin.profile.uid,
      actorName: admin.profile.name,
      academicYear: "2026/2027",
      schoolName: "SMP Negeri 1 Dawe Kudus",
      counts: {
        staff: 1,
        students: 1,
        classes: 1,
        classAssignments: 0,
        holidays: 0,
        attendanceEntries: 0,
        attendanceChanges: 0,
        photos: 0,
      },
      files: [],
      photoRefs: [],
    };
    const snapshot = {
      settings: {
        school: { ...DEFAULT_SCHOOL_SETTINGS, schoolName: "SMP Negeri 1 Dawe Kudus" },
        bootstrap: { completed: true },
      },
      schoolDays: [],
      staff: [{ ...admin.profile, id: admin.profile.uid }],
      staffUsernames: [{ id: admin.profile.username, uid: admin.profile.uid }],
      staffGoogleEmails: [],
      classes: [{ id: "2026-2027_7a", name: "7A", academicYear: "2026/2027" }],
      classAssignments: [],
      students: [],
      studentNisns: [],
      attendanceDays: [],
    };
    r2.objects.set(`backups/${manifest.id}/manifest.json`, {
      data: new TextEncoder().encode(JSON.stringify(manifest)).buffer,
    });
    r2.objects.set(`backups/${manifest.id}/snapshot.json`, {
      data: new TextEncoder().encode(JSON.stringify(snapshot)).buffer,
    });

    await restoreBackupSnapshot({
      firestore,
      storage: r2.bucket,
      backupId: manifest.id,
      confirmation: "SMP Negeri 1 Dawe Kudus",
      actor: { uid: admin.profile.uid, name: admin.profile.name },
      now: new Date("2026-08-18T02:00:00.000Z"),
    });

    expect(docs.has("attendanceSummaries/2026-08-18")).toBe(false);

    // Pastikan helper writeScheduledDailySummary mengembalikan ringkasan valid
    const rebuilt = await writeScheduledDailySummary({
      firestore,
      now: new Date("2026-08-18T10:00:00.000Z"),
    });
    expect(rebuilt.dateKey).toBe("2026-08-18");
  });
});
