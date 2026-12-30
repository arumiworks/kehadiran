import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffRole } from "../../shared/domain.ts";
import { DEFAULT_SCHOOL_SETTINGS } from "../../shared/schemas.ts";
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

describe("Mounted routes integration for ABS-28, ABS-30, and ABS-32", () => {
  const PROJECT_ID = "prima-routes-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  async function authHeaders(uid: string, roles: StaffRole[]): Promise<Record<string, string>> {
    const nowIso = "2026-08-01T00:00:00.000Z";
    const staffDoc: StoredStaffDoc = {
      uid,
      name: `Staf ${uid}`,
      username: uid,
      allowedGoogleEmail: null,
      hasPassword: true,
      roles,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    putDoc(`staff/${uid}`, staffDoc as unknown as Record<string, unknown>);
    const csrf = `csrf-${uid}`;
    const { token } = await createSessionToken(SESSION_SECRET, uid, csrf);
    return {
      Origin: ORIGIN,
      "Content-Type": "application/json",
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
    };
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Monday 2026-08-17 06:55 WIB
    vi.setSystemTime(new Date("2026-08-16T23:55:00.000Z"));
    clearGoogleTokenCache();
    docs = new Map();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);

    env = {
      STORAGE: {} as R2Bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-routes-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });

    const cls: ClassRecord = {
      id: "2026-2027_7a",
      name: "7A",
      academicYear: "2026/2027",
      createdAt: "2026-07-15T00:00:00.000Z",
      updatedAt: "2026-07-15T00:00:00.000Z",
    };
    putDoc(`classes/${cls.id}`, cls as unknown as Record<string, unknown>);

    const student: StudentRecord = {
      id: "stu-1",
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
      createdAt: "2026-07-15T00:00:00.000Z",
      updatedAt: "2026-07-15T00:00:00.000Z",
      createdBy: "admin-1",
      updatedBy: "admin-1",
    };
    putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    const nisnDoc: StudentNisnIndexDoc = {
      nisn: student.nisn,
      studentId: student.id,
      createdAt: "2026-07-15T00:00:00.000Z",
      updatedAt: "2026-07-15T00:00:00.000Z",
    };
    putDoc(`studentNisns/${student.nisn}`, nisnDoc as unknown as Record<string, unknown>);

    const assignment: StoredClassAssignmentDoc = {
      id: "asg-wali-7a",
      staffUid: "wali-7a",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-15",
      endDate: null,
      active: true,
    };
    putDoc(`classAssignments/${assignment.id}`, assignment as unknown as Record<string, unknown>);

    const dbRoot = `projects/${PROJECT_ID}/databases/(default)/documents`;
    const dbPrefix = `${dbRoot}/`;
    let txCounter = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        const method = init?.method ?? "GET";

        if (url.hostname === "oauth2.googleapis.com") {
          return new Response(JSON.stringify({ access_token: "mock-token", expires_in: 3600 }), {
            status: 200,
          });
        }

        if (url.hostname === "firestore.googleapis.com") {
          const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));
          if (decodedPath.endsWith(":beginTransaction")) {
            txCounter += 1;
            return new Response(JSON.stringify({ transaction: `tx-${txCounter}` }), {
              status: 200,
            });
          }
          if (decodedPath.endsWith(":rollback")) {
            return new Response("{}", { status: 200 });
          }
          if (decodedPath.endsWith(":commit")) {
            const body = JSON.parse(String(init?.body ?? "{}")) as { writes?: FirestoreWrite[] };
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
              if (!docPath.startsWith(prefix) || docPath.slice(prefix.length).includes("/")) {
                continue;
              }
              if (matchesFilter(decodeFirestoreFields(doc.fields), structuredQuery.where)) {
                results.push({ document: { name: `${dbPrefix}${docPath}`, fields: doc.fields } });
              }
            }
            return new Response(
              JSON.stringify(
                results.length > 0 ? results : [{ readTime: new Date().toISOString() }],
              ),
              { status: 200 },
            );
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

  it("refuses homeroom_teacher, tu, and headmaster on GET /api/attendance/roster and allows duty_teacher and admin", async () => {
    for (const role of ["homeroom_teacher", "tu", "headmaster"] as const) {
      const res = await app.request(
        `${ORIGIN}/api/attendance/roster`,
        { headers: await authHeaders(`u-${role}`, [role]) },
        env,
      );
      expect(res.status).toBe(403);
    }

    for (const role of ["duty_teacher", "admin"] as const) {
      const res = await app.request(
        `${ORIGIN}/api/attendance/roster`,
        { headers: await authHeaders(`u-ok-${role}`, [role]) },
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { students: Array<Record<string, unknown>> };
      expect(body.students).toHaveLength(1);
      expect(body.students[0]).not.toHaveProperty("birthDate");
      expect(body.students[0]).not.toHaveProperty("nis");
      expect(body.students[0]).not.toHaveProperty("photoUpdatedAt");
    }
  });

  it("records absence via /absence, overrides it on later /scans arrival preserving audit change, and reflects immediately on /api/dashboard", async () => {
    const waliHeaders = await authHeaders("wali-7a", ["homeroom_teacher"]);
    const dutyHeaders = await authHeaders("piket-1", ["duty_teacher"]);

    const absenceRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-17/stu-1/absence`,
      {
        method: "POST",
        headers: waliHeaders,
        body: JSON.stringify({ status: "sick", reason: "Orang tua mengirim pesan pagi" }),
      },
      env,
    );
    expect(absenceRes.status).toBe(201);

    const dashAfterAbsence = (await (
      await app.request(`${ORIGIN}/api/dashboard`, { headers: waliHeaders }, env)
    ).json()) as { today: { sick: number; arrivedCount: number } };
    expect(dashAfterAbsence.today.sick).toBe(1);
    expect(dashAfterAbsence.today.arrivedCount).toBe(0);

    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);
    const scanBody = (await scanRes.json()) as { entry: { status: string; arrivalTime: string } };
    expect(scanBody.entry.status).toBe("present");
    expect(scanBody.entry.arrivalTime).toBe("06:55");

    const changeDocs = [...docs.keys()].filter((k) =>
      k.startsWith("attendanceDays/2026-08-17/entries/stu-1/changes/"),
    );
    expect(changeDocs).toHaveLength(2);

    const dashAfterScan = (await (
      await app.request(`${ORIGIN}/api/dashboard`, { headers: waliHeaders }, env)
    ).json()) as { today: { sick: number; present: number; arrivedCount: number } };
    expect(dashAfterScan.today.sick).toBe(0);
    expect(dashAfterScan.today.present).toBe(1);
    expect(dashAfterScan.today.arrivedCount).toBe(1);
  });

  it("syncs offline batch via POST /api/attendance/scans/batch and supports bulk absence via POST /api/attendance/:date/absences", async () => {
    const dutyHeaders = await authHeaders("piket-2", ["duty_teacher"]);
    const adminHeaders = await authHeaders("admin-2", ["admin"]);

    const batchRes = await app.request(
      `${ORIGIN}/api/attendance/scans/batch`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({
          items: [
            {
              clientId: "c1",
              nisn: "0091234561",
              source: "qr_scan",
              reason: null,
              scannedAtIso: "2026-08-16T23:50:00.000Z",
              schoolDateKey: "2026-08-17",
            },
          ],
        }),
      },
      env,
    );
    expect(batchRes.status).toBe(200);
    const batchBody = (await batchRes.json()) as {
      results: Array<{ ok: boolean; outcome?: string }>;
    };
    expect(batchBody.results[0]).toMatchObject({ ok: true, outcome: "recorded" });

    const bulkRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-17/absences`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          studentIds: ["stu-1"],
          status: "excused",
          reason: "Kegiatan lomba mewakili sekolah",
        }),
      },
      env,
    );
    expect(bulkRes.status).toBe(200);
    const bulkBody = (await bulkRes.json()) as {
      recorded: unknown[];
      skippedAlreadyRecorded: string[];
    };
    expect(bulkBody.recorded).toHaveLength(0);
    expect(bulkBody.skippedAlreadyRecorded).toEqual(["stu-1"]);
  });

  it("excludes Grade 9 from /api/attendance, /api/dashboard, /api/reports/attendance and rejects POST /absence on a Grade 9 holiday (ADP-P2)", async () => {
    const adminHeaders = await authHeaders("admin-p2", ["admin"]);
    const seededAt = "2026-07-15T00:00:00.000Z";
    putDoc("classes/2026-2027_9a", {
      id: "2026-2027_9a",
      name: "9A",
      grade: 9,
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    const grade9Student: StudentRecord = {
      id: "stu-9a",
      nisn: "0071234569",
      nis: "1009",
      name: "Raka Pratama",
      nameLower: "raka pratama",
      gender: "L",
      birthDate: "2011-03-10",
      classId: "2026-2027_9a",
      className: "9A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "admin-1",
      updatedBy: "admin-1",
    };
    putDoc(`students/${grade9Student.id}`, grade9Student as unknown as Record<string, unknown>);
    putDoc("schoolDays/2026-08-17", {
      date: "2026-08-17",
      name: "Libur Persiapan Ujian",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: "grp-9",
      scope: "grade",
      grades: [9],
      scopedHolidays: [
        {
          id: "h-9",
          name: "Libur Persiapan Ujian",
          kind: "school",
          scope: "grade",
          grades: [9],
        },
      ],
      updatedAt: seededAt,
      updatedBy: "admin-1",
    });

    // /api/attendance omits Grade 9 unrecorded row while keeping Grade 7
    const listRes = await app.request(
      `${ORIGIN}/api/attendance?dateKey=2026-08-17`,
      { headers: adminHeaders },
      env,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      rows: Array<{ studentId: string }>;
      unrecordedCount: number;
      dayStatus?: { isSchoolDay: boolean };
    };
    expect(listBody.dayStatus?.isSchoolDay).toBe(true);
    expect(listBody.rows.map((row) => row.studentId)).toEqual(["stu-1"]);
    expect(listBody.unrecordedCount).toBe(1);

    // /api/dashboard excludes Grade 9 from denominators
    const dashRes = await app.request(`${ORIGIN}/api/dashboard`, { headers: adminHeaders }, env);
    expect(dashRes.status).toBe(200);
    const dashBody = (await dashRes.json()) as {
      isSchoolDay: boolean;
      today: { activeStudents: number; unrecorded: number };
      classesToday: Array<{ classId: string }>;
    };
    expect(dashBody.isSchoolDay).toBe(true);
    expect(dashBody.today.activeStudents).toBe(1);
    expect(dashBody.today.unrecorded).toBe(1);
    expect(dashBody.classesToday.map((item) => item.classId)).toEqual(["2026-2027_7a"]);

    // /api/reports/attendance omits Grade 9 while keeping Grade 7
    const reportRes = await app.request(
      `${ORIGIN}/api/reports/attendance?dateKey=2026-08-17`,
      { headers: adminHeaders },
      env,
    );
    expect(reportRes.status).toBe(200);
    const reportBody = (await reportRes.json()) as {
      rows: Array<{ classId: string; unrecorded: number }>;
      totals: { unrecorded: number };
      closedDays: unknown[];
    };
    expect(reportBody.closedDays).toEqual([]);
    expect(reportBody.rows.map((row) => row.classId)).toEqual(["2026-2027_7a"]);
    expect(reportBody.totals.unrecorded).toBe(1);

    // POST /absence rejects Grade 9 with 422 SCOPED_HOLIDAY
    const grade9AbsRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-17/stu-9a/absence`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ status: "sick", reason: "Sakit demam sejak pagi" }),
      },
      env,
    );
    expect(grade9AbsRes.status).toBe(422);
    expect(await grade9AbsRes.json()).toEqual({
      code: "SCOPED_HOLIDAY",
      message: "Libur Persiapan Ujian untuk kelas 9 hari ini.",
    });

    // POST /absence still works normally for Grade 7
    const grade7AbsRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-17/stu-1/absence`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ status: "sick", reason: "Surat sakit dari orang tua" }),
      },
      env,
    );
    expect(grade7AbsRes.status).toBe(201);
  });
});
