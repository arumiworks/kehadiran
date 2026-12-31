import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import type { StaffRole } from "../../shared/domain.ts";
import type {
  ActivityLogListResponse,
  AttachmentAccessLogListResponse,
} from "../../shared/logs.ts";
import type { SemesterRecapResponse, StudentHistoryResponse } from "../../shared/reports.ts";
import { DEFAULT_WEEKLY_SCHEDULE_DAYS } from "../../shared/schedule.ts";
import { DEFAULT_SCHOOL_SETTINGS } from "../../shared/schemas.ts";
import { app } from "../index.ts";
import type { StoredStaffDoc } from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreValue,
  type FirestoreWrite,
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
      return where.compositeFilter.filters.every((f) => matchesFilter(data, f));
    }
    return where.compositeFilter.filters.some((f) => matchesFilter(data, f));
  }
  return true;
}

function createMockR2Bucket() {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    put: async (key: string, value: ArrayBuffer | Uint8Array) => {
      const bytes =
        value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value.slice(0));
      objects.set(key, bytes);
    },
    get: async (key: string) => {
      const data = objects.get(key);
      if (!data) {
        return null;
      }
      return {
        arrayBuffer: async () =>
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      };
    },
    delete: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        objects.delete(key);
      }
    },
  } as unknown as R2Bucket;
  return { bucket, objects };
}

function makeEntry(
  partial: Pick<
    AttendanceEntryRecord,
    "dateKey" | "studentId" | "nisn" | "studentName" | "classId" | "className" | "status"
  > &
    Partial<AttendanceEntryRecord>,
): AttendanceEntryRecord {
  const recordedAt = partial.recordedAt ?? `${partial.dateKey}T00:00:00.000Z`;
  return {
    id: partial.studentId,
    dateKey: partial.dateKey,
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
          ? "07:10"
          : partial.status === "present"
            ? "06:50"
            : null,
    lateThresholdTime: partial.lateThresholdTime ?? "07:00",
    source: partial.source ?? "qr_scan",
    reason: partial.reason ?? null,
    recordedAt,
    recordedBy: partial.recordedBy ?? "staff-duty",
    recordedByName: partial.recordedByName ?? "Budi Piket",
    updatedAt: partial.updatedAt ?? recordedAt,
    updatedBy: partial.updatedBy ?? "staff-duty",
    scanEvent: partial.scanEvent,
    manualEvent: partial.manualEvent,
    correction: partial.correction,
  };
}

describe("ADP-P5 semester recap (LP-03), student history (LP-05), export audit, and admin logs", () => {
  const PROJECT_ID = "prima-adp-p5-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let r2: ReturnType<typeof createMockR2Bucket>;
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function listDocs(collection: string): Array<{ id: string; data: Record<string, unknown> }> {
    const prefix = `${collection}/`;
    const items: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const [docPath, doc] of docs.entries()) {
      if (docPath.startsWith(prefix) && !docPath.slice(prefix.length).includes("/")) {
        items.push({ id: docPath.slice(prefix.length), data: decodeFirestoreFields(doc.fields) });
      }
    }
    return items;
  }

  async function makeAuthHeaders(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
    nip?: string | null;
  }): Promise<Record<string, string>> {
    const nowIso = "2026-07-01T00:00:00.000Z";
    const staffDoc: StoredStaffDoc = {
      uid: staff.uid,
      name: staff.name,
      username: staff.username,
      nip: staff.nip ?? null,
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

  function seedBaseSchool(): void {
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      schoolCity: "Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
      activeSchoolYearId: "2026-2027",
    });

    putDoc("weeklySchedules/v1", {
      id: "v1",
      effectiveFrom: "2026-07-01",
      days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
      note: "Jadwal default uji",
      createdBy: "staff-admin",
      createdAt: "2026-07-01T00:00:00.000Z",
    });

    putDoc("classes/2026-2027_7a", {
      id: "2026-2027_7a",
      name: "7A",
      grade: 7,
      academicYear: "2026/2027",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });
    putDoc("classes/2026-2027_7b", {
      id: "2026-2027_7b",
      name: "7B",
      grade: 7,
      academicYear: "2026/2027",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    // Bima moved from 7A to 7B mid-semester
    putDoc("students/stu-bima", {
      id: "stu-bima",
      nisn: "0091234562",
      nis: "2607002",
      name: "Bima Prasetyo",
      nameLower: "bima prasetyo",
      gender: "L",
      birthDate: "2013-08-21",
      classId: "2026-2027_7b",
      className: "7B",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: "2026-08-19",
      activePeriods: [{ startDate: "2026-08-17", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });

    putDoc("students/stu-aisyah", {
      id: "stu-aisyah",
      nisn: "0091234561",
      nis: "2607001",
      name: "Aisyah Putri",
      nameLower: "aisyah putri",
      gender: "P",
      birthDate: "2013-05-14",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: "2026-08-19",
      activePeriods: [{ startDate: "2026-08-17", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });

    putDoc("classAssignments/asg-wali-7b", {
      id: "asg-wali-7b",
      staffUid: "staff-wali-7b",
      classId: "2026-2027_7b",
      className: "7B",
      academicYear: "2026/2027",
      startDate: "2026-07-15",
      endDate: null,
      active: true,
    });
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Wednesday, 2026-08-19 at 07:30 WIB (00:30 UTC), before default 08:00 closeScanTime
    vi.setSystemTime(new Date("2026-08-19T00:30:00.000Z"));
    clearGoogleTokenCache();
    docs = new Map();
    r2 = createMockR2Bucket();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const serviceAccount = {
      type: "service_account",
      project_id: PROJECT_ID,
      client_email: "svc@prima-adp-p5-test.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    };

    env = {
      STORAGE: r2.bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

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

          if (decodedPath.endsWith(":batchGet")) {
            const body = JSON.parse(String(init?.body ?? "{}")) as { documents?: string[] };
            const readTime = new Date().toISOString();
            const results = (body.documents ?? []).map((fullName) => {
              const rel = fullName.startsWith(dbPrefix)
                ? fullName.slice(dbPrefix.length)
                : fullName;
              const existing = docs.get(rel);
              return existing
                ? { found: { name: `${dbPrefix}${rel}`, fields: existing.fields }, readTime }
                : { missing: `${dbPrefix}${rel}`, readTime };
            });
            return new Response(JSON.stringify(results), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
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
              if (!docPath.startsWith(prefix) || docPath.slice(prefix.length).includes("/")) {
                continue;
              }
              const decoded = decodeFirestoreFields(doc.fields);
              if (matchesFilter(decoded, structuredQuery.where)) {
                results.push({ document: { name: `${dbPrefix}${docPath}`, fields: doc.fields } });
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
  });

  it("LP-03 semester recap aggregates intra-school transfer days, counts Dispensasi as attended, and handles ongoing & legacy schoolYears fallback", async () => {
    const adminHeaders = await makeAuthHeaders({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });
    const waliHeaders = await makeAuthHeaders({
      uid: "staff-wali-7b",
      name: "Hendro Wali 7B",
      username: "hendro.7b",
      roles: ["homeroom_teacher"],
      nip: "19850101 201001 1 001",
    });

    // No schoolYears docs seeded -> fallback handles legacy cleanly
    // Seed entries:
    // 2026-08-17 (Mon): Bima was in 7A, present
    putDoc(
      "attendanceDays/2026-08-17/entries/stu-bima",
      makeEntry({
        dateKey: "2026-08-17",
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Prasetyo",
        classId: "2026-2027_7a",
        className: "7A",
        status: "present",
        arrivalTime: "06:40",
      }) as unknown as Record<string, unknown>,
    );
    // 2026-08-18 (Tue): Bima moved to 7B, approved dispensasi
    putDoc("leaveRequests/lv-disp-bima", {
      id: "lv-disp-bima",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7b",
      className: "7B",
      academicYear: "2026/2027",
      type: "dispensasi",
      startDate: "2026-08-18",
      endDate: "2026-08-18",
      description: "Lomba matematika tingkat kabupaten",
      status: "approved",
      attachments: [],
      createdBy: "staff-admin",
      createdByName: "Rina Admin",
      createdAt: "2026-08-18T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
      history: [],
    });
    // 2026-08-19 (Wed, today at 07:30 before 08:00 close): Bima has no entry -> belum_hadir (excluded from effectiveSchoolDays!)

    const res = await app.request(
      `${ORIGIN}/api/reports/semester-recap?semester=odd&classId=2026-2027_7b`,
      { method: "GET", headers: adminHeaders },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SemesterRecapResponse;
    expect(body.isOngoing).toBe(true);
    expect(body.ongoingNotice).toBe("Semester belum selesai (s.d. 19 Agustus 2026)");
    expect(body.isFinal).toBe(false);
    expect(body.todayNotFinalNotice).toBe("Data hari ini belum final (pukul 07.30 WIB)");
    expect(body.schoolCity).toBe("Kudus");
    expect(body.homeroomSigner).toEqual({
      name: "Hendro Wali 7B",
      nip: "19850101 201001 1 001",
    });

    expect(body.rows).toHaveLength(1);
    const bima = body.rows[0];
    expect(bima?.studentName).toBe("Bima Prasetyo");
    expect(bima?.present).toBe(1);
    expect(bima?.dispensasi).toBe(1);
    expect(bima?.absent).toBe(0);
    expect(bima?.belumHadir).toBe(1);
    expect(bima?.effectiveSchoolDays).toBe(2);
    expect(bima?.absences).toBe(0);
    expect(bima?.attendancePercent).toBe(100);
    expect(bima?.previousClassNames).toEqual(["7A"]);
    expect(bima?.note).toBe("Pindah dari 7A");

    // Homeroom 7B denied for 7A
    const forbidden = await app.request(
      `${ORIGIN}/api/reports/semester-recap?semester=odd&classId=2026-2027_7a`,
      { method: "GET", headers: waliHeaders },
      env,
    );
    expect(forbidden.status).toBe(403);
  });

  it("LP-05 student history exposes leave+scan conflict, belum_hadir before close, auto_alfa after close, and enforces RBAC", async () => {
    const counselorHeaders = await makeAuthHeaders({
      uid: "staff-bk",
      name: "Siti Guru BK",
      username: "siti.bk",
      roles: ["counselor"],
    });
    const waliHeaders = await makeAuthHeaders({
      uid: "staff-wali-7b",
      name: "Hendro Wali 7B",
      username: "hendro.7b",
      roles: ["homeroom_teacher"],
    });
    const dutyHeaders = await makeAuthHeaders({
      uid: "staff-duty",
      name: "Budi Piket",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    // Seed sick leave + arrival scan conflict on 2026-08-18 for Bima
    putDoc("leaveRequests/lv-sick-bima", {
      id: "lv-sick-bima",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7b",
      className: "7B",
      academicYear: "2026/2027",
      type: "sakit",
      startDate: "2026-08-18",
      endDate: "2026-08-18",
      description: "Surat keterangan sakit",
      status: "approved",
      attachments: [],
      createdBy: "staff-bk",
      createdByName: "Siti Guru BK",
      createdAt: "2026-08-18T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
      history: [],
    });
    putDoc(
      "attendanceDays/2026-08-18/entries/stu-bima",
      makeEntry({
        dateKey: "2026-08-18",
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Prasetyo",
        classId: "2026-2027_7b",
        className: "7B",
        status: "present",
        arrivalTime: "06:50",
        source: "qr_scan",
      }) as unknown as Record<string, unknown>,
    );

    const resBeforeClose = await app.request(
      `${ORIGIN}/api/reports/student-history/stu-bima?fromDate=2026-08-17&toDate=2026-08-19`,
      { method: "GET", headers: counselorHeaders },
      env,
    );
    expect(resBeforeClose.status).toBe(200);
    const body = (await resBeforeClose.json()) as StudentHistoryResponse;
    expect(body.isFinal).toBe(false);
    expect(body.rows.map((r) => `${r.dateKey}:${r.status}`)).toEqual([
      "2026-08-17:absent",
      "2026-08-18:sick",
      "2026-08-19:belum_hadir",
    ]);
    expect(body.rows[0]?.source).toBe("auto_alfa");
    expect(body.rows[1]?.hasLeaveScanConflict).toBe(true);
    expect(body.rows[1]?.leaveSummary).toContain("Surat keterangan sakit");

    // Advance clock past closeScanTime (08:30 WIB) -> 2026-08-19 becomes auto_alfa
    vi.setSystemTime(new Date("2026-08-19T01:30:00.000Z"));
    const resAfterClose = await app.request(
      `${ORIGIN}/api/reports/student-history/stu-bima?fromDate=2026-08-17&toDate=2026-08-19`,
      { method: "GET", headers: waliHeaders },
      env,
    );
    expect(resAfterClose.status).toBe(200);
    const bodyAfter = (await resAfterClose.json()) as StudentHistoryResponse;
    expect(bodyAfter.isFinal).toBe(true);
    expect(bodyAfter.rows[2]?.status).toBe("absent");
    expect(bodyAfter.rows[2]?.source).toBe("auto_alfa");

    // Homeroom 7B denied for 7A student Aisyah; duty teacher denied always
    const outOfScope = await app.request(
      `${ORIGIN}/api/reports/student-history/stu-aisyah?fromDate=2026-08-17&toDate=2026-08-19`,
      { method: "GET", headers: waliHeaders },
      env,
    );
    expect(outOfScope.status).toBe(403);

    const dutyDenied = await app.request(
      `${ORIGIN}/api/reports/student-history/stu-bima`,
      { method: "GET", headers: dutyHeaders },
      env,
    );
    expect(dutyDenied.status).toBe(403);
  });

  it("writes export_report activityLogs for student-named exports without file bytes, and skips non-named flyers", async () => {
    const adminHeaders = await makeAuthHeaders({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });

    const namedRes = await app.request(
      `${ORIGIN}/api/exports?kind=student_history_pdf&filename=riwayat-bima.pdf&fromDate=2026-08-17&toDate=2026-08-19&studentId=stu-bima&rowCount=3`,
      {
        method: "POST",
        headers: { ...adminHeaders, "Content-Type": "application/pdf" },
        body: new Uint8Array([37, 80, 68, 70, 45]),
      },
      env,
    );
    expect(namedRes.status).toBe(201);

    const flyerRes = await app.request(
      `${ORIGIN}/api/exports?kind=flyer_jpg&filename=flyer-2026-08-18.jpg&dateKey=2026-08-18`,
      {
        method: "POST",
        headers: { ...adminHeaders, "Content-Type": "image/jpeg" },
        body: new Uint8Array([255, 216, 255, 224]),
      },
      env,
    );
    expect(flyerRes.status).toBe(201);

    const logs = listDocs("activityLogs");
    expect(logs).toHaveLength(1);
    expect(logs[0]?.data.action).toBe("export_report");
    expect(logs[0]?.data.metadata).toMatchObject({
      kind: "student_history_pdf",
      format: "pdf",
      filename: "riwayat-bima.pdf",
      studentId: "stu-bima",
      rowCount: 3,
      size: 5,
    });
  });

  it("serves admin-only activity and attachment logs with filtering, secret redaction, and pagination", async () => {
    const adminHeaders = await makeAuthHeaders({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });
    const bkHeaders = await makeAuthHeaders({
      uid: "staff-bk",
      name: "Siti Guru BK",
      username: "siti.bk",
      roles: ["counselor"],
    });
    const wakasekHeaders = await makeAuthHeaders({
      uid: "staff-wakasek",
      name: "Dwi Wakasek",
      username: "dwi.wakasek",
      roles: ["vice_headmaster"],
    });

    putDoc("activityLogs/act-1", {
      id: "act-1",
      action: "export_report",
      actorUid: "staff-admin",
      targetType: "export",
      targetId: "exports/2026-08-18/rekap.pdf",
      classId: "2026-2027_7b",
      metadata: {
        filename: "rekap.pdf",
        format: "pdf",
        apiToken: "SHOULD_NOT_APPEAR",
        secretKey: "HIDDEN",
      },
      createdAt: "2026-08-18T02:00:00.000Z",
    });
    putDoc("activityLogs/act-2", {
      id: "act-2",
      action: "leave_verified",
      actorUid: "staff-bk",
      targetType: "leaveRequest",
      targetId: "lv-1",
      classId: "2026-2027_7b",
      metadata: { status: "approved" },
      createdAt: "2026-08-18T03:00:00.000Z",
    });

    putDoc("attachmentAccessLogs/att-1", {
      id: "att-1",
      attachmentId: "file-1",
      leaveId: "lv-1",
      groupId: null,
      studentId: "stu-bima",
      actorUid: "staff-bk",
      actorName: "Siti Guru BK",
      ipAddress: "203.0.113.10",
      isDownload: false,
      createdAt: "2026-08-18T04:00:00.000Z",
    });
    putDoc("attachmentAccessLogs/att-2", {
      id: "att-2",
      attachmentId: "file-1",
      leaveId: "lv-1",
      groupId: null,
      studentId: "stu-bima",
      actorUid: "staff-admin",
      actorName: "Rina Admin",
      ipAddress: "203.0.113.11",
      isDownload: true,
      createdAt: "2026-08-18T05:00:00.000Z",
    });

    // Non-admin roles rejected
    for (const headers of [bkHeaders, wakasekHeaders]) {
      const r1 = await app.request(`${ORIGIN}/api/admin/logs/activity`, { headers }, env);
      const r2 = await app.request(`${ORIGIN}/api/admin/logs/attachments`, { headers }, env);
      expect(r1.status).toBe(403);
      expect(r2.status).toBe(403);
    }

    // Activity logs page 1 (limit=1) + secret redaction + cursor page 2
    const page1Res = await app.request(
      `${ORIGIN}/api/admin/logs/activity?limit=1`,
      { headers: adminHeaders },
      env,
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as ActivityLogListResponse;
    expect(page1.totalCount).toBe(2);
    expect(page1.items[0]?.id).toBe("act-2");
    expect(page1.items[0]?.actorName).toBe("Siti Guru BK");
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await app.request(
      `${ORIGIN}/api/admin/logs/activity?limit=1&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
      { headers: adminHeaders },
      env,
    );
    const page2 = (await page2Res.json()) as ActivityLogListResponse;
    expect(page2.items[0]?.id).toBe("act-1");
    expect(page2.items[0]?.metadata).toEqual({ filename: "rekap.pdf", format: "pdf" });
    expect(page2.nextCursor).toBeNull();

    // Attachment logs filtered by isDownload=true
    const attRes = await app.request(
      `${ORIGIN}/api/admin/logs/attachments?isDownload=true`,
      { headers: adminHeaders },
      env,
    );
    expect(attRes.status).toBe(200);
    const attBody = (await attRes.json()) as AttachmentAccessLogListResponse;
    expect(attBody.totalCount).toBe(1);
    expect(attBody.items[0]?.id).toBe("att-2");
    expect(attBody.items[0]?.studentName).toBe("Bima Prasetyo");
  });
});
