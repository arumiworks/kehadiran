import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AttendanceEntryRecord,
  AttendanceErrorResponse,
  AttendanceRecordResult,
  AttendanceTodayContext,
} from "../../shared/attendance.ts";
import type { StaffRole } from "../../shared/domain.ts";
import { DEFAULT_SCHOOL_SETTINGS, type HolidayEntry } from "../../shared/schemas.ts";
import type { StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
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

describe("Attendance API (/api/attendance) integration & Firestore transactions", () => {
  const PROJECT_ID = "prima-attendance-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;
  let commitConflict409Count: number;
  let holdFirstTxReadBarrier: {
    targetPath: string;
    expectedReaders: number;
    arrived: number;
    releaseAll: Array<() => void>;
  } | null;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const raw = docs.get(path);
    if (!raw) {
      return null;
    }
    return decodeFirestoreFields(raw.fields) as T;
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
      "Content-Type": "application/json",
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
    };
  }

  function seedSampleStudents(): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    const sampleStudents: StudentRecord[] = [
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
        createdBy: "staff-tu-siti",
        updatedBy: "staff-tu-siti",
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
        createdBy: "staff-tu-siti",
        updatedBy: "staff-tu-siti",
      },
      {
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
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-tu-siti",
        updatedBy: "staff-tu-siti",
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
        createdBy: "staff-tu-siti",
        updatedBy: "staff-tu-siti",
      },
    ];

    for (const student of sampleStudents) {
      putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
      const indexDoc: StudentNisnIndexDoc = {
        nisn: student.nisn,
        studentId: student.id,
        createdAt: seededAt,
        updatedAt: seededAt,
      };
      putDoc(`studentNisns/${student.nisn}`, indexDoc as unknown as Record<string, unknown>);
    }
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Senin, 17 Agustus 2026 pukul 06:50 WIB (Asia/Jakarta = UTC+7)
    vi.setSystemTime(new Date("2026-08-16T23:50:00.000Z"));
    clearGoogleTokenCache();

    docs = new Map();
    commitConflict409Count = 0;
    holdFirstTxReadBarrier = null;

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);

    env = {
      STORAGE: {} as R2Bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-attendance-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });

    seedSampleStudents();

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
          return new Response(
            JSON.stringify({ access_token: "mock-google-access-token", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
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
            const writes = body.writes ?? [];

            for (const write of writes) {
              if (write.update) {
                const rel = write.update.name.slice(dbPrefix.length);
                const exists = docs.has(rel);
                if (write.currentDocument?.exists === false && exists) {
                  commitConflict409Count += 1;
                  return new Response(
                    JSON.stringify({
                      error: {
                        code: 409,
                        status: "ALREADY_EXISTS",
                        message: `Document already exists: ${rel}`,
                      },
                    }),
                    { status: 409 },
                  );
                }
                if (write.currentDocument?.exists === true && !exists) {
                  return new Response(
                    JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }),
                    { status: 404 },
                  );
                }
              }
            }

            for (const write of writes) {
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

          if (decodedPath.endsWith(":runQuery") || decodedPath.endsWith(":runAggregationQuery")) {
            const isAggregation = decodedPath.endsWith(":runAggregationQuery");
            const suffix = isAggregation ? ":runAggregationQuery" : ":runQuery";
            const targetWithoutSuffix = decodedPath.slice(0, -suffix.length);
            const parentRel =
              targetWithoutSuffix === dbRoot
                ? ""
                : targetWithoutSuffix.startsWith(dbPrefix)
                  ? targetWithoutSuffix.slice(dbPrefix.length)
                  : "";

            const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
              structuredQuery?: StructuredQuery;
              structuredAggregationQuery?: {
                structuredQuery: StructuredQuery;
                aggregations: Array<{ alias: string; count?: Record<string, never> }>;
              };
            };
            const structuredQuery = isAggregation
              ? parsedBody.structuredAggregationQuery?.structuredQuery
              : parsedBody.structuredQuery;
            const collectionId = structuredQuery?.from[0]?.collectionId ?? "";
            const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;

            const matched: Array<{
              docPath: string;
              fields: Record<string, FirestoreValue>;
              decoded: Record<string, unknown>;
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
              if (matchesFilter(decoded, structuredQuery?.where)) {
                matched.push({ docPath, fields: doc.fields, decoded });
              }
            }

            if (isAggregation) {
              const alias =
                parsedBody.structuredAggregationQuery?.aggregations[0]?.alias ?? "total";
              return new Response(
                JSON.stringify([
                  {
                    result: {
                      aggregateFields: {
                        [alias]: { integerValue: String(matched.length) },
                      },
                    },
                  },
                ]),
                { status: 200 },
              );
            }

            if (structuredQuery?.orderBy && structuredQuery.orderBy.length > 0) {
              matched.sort((left, right) => {
                for (const order of structuredQuery.orderBy ?? []) {
                  const key = order.field.fieldPath;
                  const a = String(left.decoded[key] ?? "");
                  const b = String(right.decoded[key] ?? "");
                  const cmp = a.localeCompare(b);
                  if (cmp !== 0) {
                    return order.direction === "DESCENDING" ? -cmp : cmp;
                  }
                }
                return 0;
              });
            }

            const limited =
              structuredQuery?.limit !== undefined
                ? matched.slice(0, structuredQuery.limit)
                : matched;

            if (limited.length === 0) {
              return new Response(JSON.stringify([{ readTime: new Date().toISOString() }]), {
                status: 200,
              });
            }
            return new Response(
              JSON.stringify(
                limited.map((item) => ({
                  document: { name: `${dbPrefix}${item.docPath}`, fields: item.fields },
                })),
              ),
              { status: 200 },
            );
          }

          const relPath = decodedPath.slice(dbPrefix.length);

          if (method === "GET") {
            if (
              holdFirstTxReadBarrier &&
              url.searchParams.has("transaction") &&
              relPath === holdFirstTxReadBarrier.targetPath
            ) {
              const barrier = holdFirstTxReadBarrier;
              barrier.arrived += 1;
              if (barrier.arrived < barrier.expectedReaders) {
                await new Promise<void>((resolve) => {
                  barrier.releaseAll.push(resolve);
                });
              } else {
                holdFirstTxReadBarrier = null;
                for (const release of barrier.releaseAll) {
                  release();
                }
              }
            }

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
        }

        return new Response("Not mocked", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("menetapkan tepat 07:00 sebagai Hadir dan 07:01 sebagai Terlambat serta memperbarui ringkasan hari ini (D-23)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    // Senin 17 Agustus 2026 pukul tepat 07:00 WIB (00:00 UTC)
    vi.setSystemTime(new Date("2026-08-17T00:00:00.000Z"));
    const onTimeRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(onTimeRes.status).toBe(201);
    const onTimeBody = (await onTimeRes.json()) as AttendanceRecordResult;
    expect(onTimeBody.outcome).toBe("recorded");
    expect(onTimeBody.entry).toMatchObject({
      studentName: "Aisyah Putri Ramadhani",
      nisn: "0091234561",
      className: "7A",
      dateKey: "2026-08-17",
      status: "present",
      arrivalTime: "07:00",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedBy: "staff-duty-budi",
      recordedByName: "Budi Santoso, S.Pd.",
    });

    // Pastikan students/{id}.lastAttendanceDate diperbarui dalam transaksi yang sama
    const updatedAisyah = readDoc<StudentRecord>("students/stu-aisyah");
    expect(updatedAisyah?.lastAttendanceDate).toBe("2026-08-17");

    // Senin 17 Agustus 2026 pukul 07:01 WIB (00:01 UTC) -> Terlambat
    vi.setSystemTime(new Date("2026-08-17T00:01:00.000Z"));
    const lateRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234562" }),
      },
      env,
    );
    expect(lateRes.status).toBe(201);
    const lateBody = (await lateRes.json()) as AttendanceRecordResult;
    expect(lateBody.outcome).toBe("recorded");
    expect(lateBody.entry).toMatchObject({
      studentName: "Bima Prasetyo",
      nisn: "0091234562",
      className: "7A",
      status: "late",
      arrivalTime: "07:01",
    });

    // GET /api/attendance/today membaca subkoleksi attendanceDays/2026-08-17/entries
    const todayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    expect(todayRes.status).toBe(200);
    const todayBody = (await todayRes.json()) as AttendanceTodayContext;
    expect(todayBody.isSchoolDay).toBe(true);
    expect(todayBody.dateKey).toBe("2026-08-17");
    expect(todayBody.counts).toEqual({
      present: 1,
      late: 1,
      totalArrivals: 2,
    });
    expect(todayBody.recentEntries.map((item) => item.studentName)).toEqual([
      "Bima Prasetyo",
      "Aisyah Putri Ramadhani",
    ]);
  });

  it("mengikuti pergantian hari zona waktu sekolah Asia/Jakarta (16:59Z vs 17:01Z)", async () => {
    // 16:59 UTC = 23:59 WIB pada Senin 2026-08-17
    vi.setSystemTime(new Date("2026-08-17T16:59:00.000Z"));
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    const firstDayScan = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0081234564" }),
      },
      env,
    );
    expect(firstDayScan.status).toBe(201);
    const firstDayBody = (await firstDayScan.json()) as AttendanceRecordResult;
    expect(firstDayBody.entry.dateKey).toBe("2026-08-17");

    // 17:01 UTC = 00:01 WIB pada Selasa 2026-08-18 (hari baru di Asia/Jakarta!)
    vi.setSystemTime(new Date("2026-08-17T17:01:00.000Z"));
    const nextDayTodayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    const nextDayToday = (await nextDayTodayRes.json()) as AttendanceTodayContext;
    expect(nextDayToday.dateKey).toBe("2026-08-18");
    expect(nextDayToday.weekday).toBe("tue");
    expect(nextDayToday.counts.totalArrivals).toBe(0);

    const secondDayScan = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0081234564" }),
      },
      env,
    );
    expect(secondDayScan.status).toBe(201);
    const secondDayBody = (await secondDayScan.json()) as AttendanceRecordResult;
    expect(secondDayBody.outcome).toBe("recorded");
    expect(secondDayBody.entry.dateKey).toBe("2026-08-18");
    expect(secondDayBody.entry.arrivalTime).toBe("00:01");
    expect(secondDayBody.entry.status).toBe("present");
  });

  it("menolak pencatatan 422 NOT_SCHOOL_DAY pada hari libur dan hari di luar effectiveDays", async () => {
    // 1) Hari libur sekolah pada Senin 2026-08-17
    const holiday: HolidayEntry = {
      date: "2026-08-17",
      name: "Hari Kemerdekaan Republik Indonesia",
      type: "holiday",
      kind: "national",
      source: "manual",
      groupId: null,
      updatedAt: "2026-08-01T00:00:00.000Z",
      updatedBy: "staff-admin-rina",
    };
    putDoc("schoolDays/2026-08-17", holiday as unknown as Record<string, unknown>);
    vi.setSystemTime(new Date("2026-08-16T23:55:00.000Z")); // 06:55 WIB Senin 2026-08-17
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    const holidayTodayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const holidayToday = (await holidayTodayRes.json()) as AttendanceTodayContext;
    expect(holidayToday.isSchoolDay).toBe(false);
    expect(holidayToday.closedReasonType).toBe("holiday");
    expect(holidayToday.holidayName).toBe("Hari Kemerdekaan Republik Indonesia");
    expect(holidayToday.closedReasonMessage).toContain("Hari Kemerdekaan Republik Indonesia");

    const holidayScanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(holidayScanRes.status).toBe(422);
    expect((await holidayScanRes.json()) as AttendanceErrorResponse).toMatchObject({
      code: "NOT_SCHOOL_DAY",
    });

    // 2) Hari Minggu (di luar effectiveDays Senin-Sabtu) pada 2026-08-16
    vi.setSystemTime(new Date("2026-08-15T23:55:00.000Z")); // 06:55 WIB Minggu 2026-08-16
    const sundayAdminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });
    const sundayTodayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: sundayAdminHeaders.Cookie ?? "" } },
      env,
    );
    const sundayToday = (await sundayTodayRes.json()) as AttendanceTodayContext;
    expect(sundayToday.isSchoolDay).toBe(false);
    expect(sundayToday.closedReasonType).toBe("non_effective_day");
    expect(sundayToday.holidayName).toBeNull();

    const sundayManualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: sundayAdminHeaders,
        body: JSON.stringify({
          nisn: "0091234561",
          reasonCode: "lainnya",
          reasonNote: "Kegiatan latihan upacara di sekolah.",
        }),
      },
      env,
    );
    expect(sundayManualRes.status).toBe(422);
    expect((await sundayManualRes.json()) as AttendanceErrorResponse).toMatchObject({
      code: "NOT_SCHOOL_DAY",
    });
  });

  it("menolak NISN tidak dikenal (404 STUDENT_NOT_FOUND) dan siswa nonaktif Citra Lestari (422 STUDENT_INACTIVE)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    const invalidNisnRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "12345" }),
      },
      env,
    );
    expect(invalidNisnRes.status).toBe(400);
    expect(await invalidNisnRes.json()).toMatchObject({ code: "INVALID_NISN" });

    const unknownNisnRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0099999999" }),
      },
      env,
    );
    expect(unknownNisnRes.status).toBe(404);
    expect((await unknownNisnRes.json()) as AttendanceErrorResponse).toEqual({
      code: "STUDENT_NOT_FOUND",
      message: "NISN siswa tidak terdaftar.",
    });

    // Citra Lestari (0081234563, 8B, nonaktif)
    const inactiveRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0081234563" }),
      },
      env,
    );
    expect(inactiveRes.status).toBe(422);
    expect((await inactiveRes.json()) as AttendanceErrorResponse).toEqual({
      code: "STUDENT_INACTIVE",
      message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
    });
  });

  it("menjaga 1 catatan per siswa per hari saat pindai ulang maupun balapan bersamaan QR + manual (409 retry)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    // 1) Pindai awal pukul 06:50 WIB -> Hadir, pindai ulang pukul 07:20 WIB -> already_recorded (tetap 06:50 Hadir)
    vi.setSystemTime(new Date("2026-08-16T23:50:00.000Z"));
    const initialRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(initialRes.status).toBe(201);

    vi.setSystemTime(new Date("2026-08-17T00:20:00.000Z")); // 07:20 WIB
    const repeatRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(repeatRes.status).toBe(200);
    const repeatBody = (await repeatRes.json()) as AttendanceRecordResult;
    expect(repeatBody.outcome).toBe("already_recorded");
    expect(repeatBody.entry.arrivalTime).toBe("06:50");
    expect(repeatBody.entry.status).toBe("present");

    // 2) Balapan bersamaan (Promise.all) QR scan + input manual untuk Dimas Saputra (0081234564)
    // Pasang barrier pada pembacaan tx pertama agar kedua transaksi dijamin membaca exists=false
    // secara bersamaan, sehingga transaksi kedua ditolak 409 ALREADY_EXISTS pada :commit dan me-retry.
    vi.setSystemTime(new Date("2026-08-16T23:58:00.000Z")); // 06:58 WIB
    holdFirstTxReadBarrier = {
      targetPath: "attendanceDays/2026-08-17/entries/stu-dimas",
      expectedReaders: 2,
      arrived: 0,
      releaseAll: [],
    };

    const [qrRaceRes, manualRaceRes] = await Promise.all([
      app.request(
        `${ORIGIN}/api/attendance/scans`,
        {
          method: "POST",
          headers: dutyHeaders,
          body: JSON.stringify({ nisn: "0081234564" }),
        },
        env,
      ),
      app.request(
        `${ORIGIN}/api/attendance/manual`,
        {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({
            nisn: "0081234564",
            reasonCode: "kartu_rusak",
            reasonNote: "Kartu QR basah terkena hujan saat masuk gerbang.",
          }),
        },
        env,
      ),
    ]);

    expect(commitConflict409Count).toBe(1);

    const statuses = [qrRaceRes.status, manualRaceRes.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 201]);

    const qrRaceBody = (await qrRaceRes.json()) as AttendanceRecordResult;
    const manualRaceBody = (await manualRaceRes.json()) as AttendanceRecordResult;
    const outcomes = [qrRaceBody.outcome, manualRaceBody.outcome].sort();
    expect(outcomes).toEqual(["already_recorded", "recorded"]);

    // Keduanya mengembalikan dokumen catatan yang persis sama (tepat 1 catatan di Firestore)
    expect(qrRaceBody.entry).toEqual(manualRaceBody.entry);

    const dimasEntries = Array.from(docs.keys()).filter((key) =>
      key.startsWith("attendanceDays/2026-08-17/entries/stu-dimas"),
    );
    expect(dimasEntries).toHaveLength(1);

    const updatedDimas = readDoc<StudentRecord>("students/stu-dimas");
    expect(updatedDimas?.lastAttendanceDate).toBe("2026-08-17");
  });

  it("memvalidasi alasan wajib input manual (D-12 & D-120) dan menyimpan metadata pencatat lengkap", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    const emptyReasonRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234562", reasonCode: "lainnya", reasonNote: "" }),
      },
      env,
    );
    expect(emptyReasonRes.status).toBe(400);

    const shortReasonRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234562", reasonCode: "lainnya", reasonNote: "ab" }),
      },
      env,
    );
    expect(shortReasonRes.status).toBe(400);

    const validManualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({
          nisn: "0091234562",
          reasonCode: "lupa_kartu",
          reasonNote: "  Kartu QR siswa tertinggal di rumah.  ",
        }),
      },
      env,
    );
    expect(validManualRes.status).toBe(201);
    const manualBody = (await validManualRes.json()) as AttendanceRecordResult;
    expect(manualBody.outcome).toBe("recorded");
    expect(manualBody.entry).toMatchObject({
      studentId: "stu-bima",
      studentName: "Bima Prasetyo",
      nisn: "0091234562",
      className: "7A",
      source: "manual",
      reasonCode: "lupa_kartu",
      reason: "Lupa membawa kartu: Kartu QR siswa tertinggal di rumah.",
      recordedBy: "staff-duty-budi",
      recordedByName: "Budi Santoso, S.Pd.",
    });

    const storedEntry = readDoc<AttendanceEntryRecord>(
      "attendanceDays/2026-08-17/entries/stu-bima",
    );
    expect(storedEntry?.source).toBe("manual");
    expect(storedEntry?.reason).toBe("Lupa membawa kartu: Kartu QR siswa tertinggal di rumah.");
  });

  it("menolak staf peran TU (Siti Rahmawati) dan staf khusus homeroom_teacher dengan 403 FORBIDDEN", async () => {
    const tuHeaders = await makeStaffAuthHeaders({
      uid: "staff-tu-siti",
      name: "Siti Rahmawati",
      username: "siti.tu",
      roles: ["tu"],
    });
    const homeroomHeaders = await makeStaffAuthHeaders({
      uid: "staff-wali-hendro",
      name: "Hendro Wijaya, S.Pd.",
      username: "hendro.wali",
      roles: ["homeroom_teacher"],
    });

    for (const headers of [tuHeaders, homeroomHeaders]) {
      const todayRes = await app.request(
        `${ORIGIN}/api/attendance/today`,
        { method: "GET", headers: { Cookie: headers.Cookie ?? "" } },
        env,
      );
      expect(todayRes.status).toBe(403);
      expect((await todayRes.json()) as AttendanceErrorResponse).toEqual({
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mencatat atau membuka pemindai kehadiran.",
      });

      const scanRes = await app.request(
        `${ORIGIN}/api/attendance/scans`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ nisn: "0091234561" }),
        },
        env,
      );
      expect(scanRes.status).toBe(403);
      expect((await scanRes.json()) as AttendanceErrorResponse).toEqual({
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mencatat atau membuka pemindai kehadiran.",
      });

      const manualRes = await app.request(
        `${ORIGIN}/api/attendance/manual`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            nisn: "0091234561",
            reasonCode: "lupa_kartu",
          }),
        },
        env,
      );
      expect(manualRes.status).toBe(403);
      expect((await manualRes.json()) as AttendanceErrorResponse).toEqual({
        code: "FORBIDDEN",
        message: "Anda tidak memiliki izin untuk mencatat atau membuka pemindai kehadiran.",
      });
    }
  });

  it("membatasi recentEntries maksimal 20 catatan terbaru sambil tetap menghitung seluruh counts hari ini", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    for (let i = 1; i <= 25; i += 1) {
      const id = `stu-extra-${String(i).padStart(2, "0")}`;
      const isLate = i > 18;
      const entry: AttendanceEntryRecord = {
        id,
        dateKey: "2026-08-17",
        studentId: id,
        nisn: `00988888${String(i).padStart(2, "0")}`,
        studentName: `Siswa Contoh ${String(i).padStart(2, "0")}`,
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        status: isLate ? "late" : "present",
        arrivalTime: isLate ? "07:05" : "06:45",
        lateThresholdTime: "07:00",
        source: "qr_scan",
        reason: null,
        recordedAt: `2026-08-16T23:${String(30 + i).padStart(2, "0")}:00.000Z`,
        recordedBy: "staff-admin-rina",
        recordedByName: "Rina Kusuma, S.Pd.",
        updatedAt: `2026-08-16T23:${String(30 + i).padStart(2, "0")}:00.000Z`,
        updatedBy: "staff-admin-rina",
      };
      putDoc(
        `attendanceDays/2026-08-17/entries/${id}`,
        entry as unknown as Record<string, unknown>,
      );
    }

    const todayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(todayRes.status).toBe(200);
    const todayBody = (await todayRes.json()) as AttendanceTodayContext;
    expect(todayBody.counts).toEqual({
      present: 18,
      late: 7,
      totalArrivals: 25,
    });
    expect(todayBody.recentEntries).toHaveLength(20);
    expect(todayBody.recentEntries[0]?.studentName).toBe("Siswa Contoh 25");
    expect(todayBody.recentEntries[19]?.studentName).toBe("Siswa Contoh 06");
  });

  it("menjalankan pindai dalam 5 gelombang paralel (~200ms pada latensi 40ms) dan /today 700 siswa dengan agregasi count + limit 20 (ABS-27)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-16T23:50:00.000Z"));

    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "rina.admin",
      roles: ["admin"],
    });

    // 700 entries seeded for today (550 present, 150 late)
    for (let i = 1; i <= 700; i += 1) {
      const id = `stu-bulk-${String(i).padStart(3, "0")}`;
      const isLate = i > 550;
      const entry: AttendanceEntryRecord = {
        id,
        dateKey: "2026-08-17",
        studentId: id,
        nisn: `0097${String(i).padStart(6, "0")}`,
        studentName: `Siswa Uji ${String(i).padStart(3, "0")}`,
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        status: isLate ? "late" : "present",
        arrivalTime: isLate ? "07:05" : "06:45",
        lateThresholdTime: "07:00",
        source: "qr_scan",
        reason: null,
        recordedAt: `2026-08-16T23:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
        recordedBy: "staff-admin-rina",
        recordedByName: "Rina Kusuma, S.Pd.",
        updatedAt: `2026-08-16T23:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
        updatedBy: "staff-admin-rina",
      };
      putDoc(
        `attendanceDays/2026-08-17/entries/${id}`,
        entry as unknown as Record<string, unknown>,
      );
    }

    const baseFetch = globalThis.fetch;
    let aggregationCalls = 0;
    let entryRunQueryLimit: number | undefined;
    let firestoreCallsOnScan = 0;
    let measuringScan = false;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        if (url.hostname === "firestore.googleapis.com") {
          const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));
          if (decodedPath.endsWith(":runAggregationQuery")) {
            aggregationCalls += 1;
          }
          if (decodedPath.endsWith(":runQuery")) {
            const parsed = JSON.parse(String(init?.body ?? "{}")) as {
              structuredQuery?: StructuredQuery;
            };
            if (parsed.structuredQuery?.from[0]?.collectionId === "entries") {
              entryRunQueryLimit = parsed.structuredQuery.limit;
            }
          }
          if (measuringScan) {
            firestoreCallsOnScan += 1;
            await sleep(40);
          }
        }
        return baseFetch(input, init);
      }),
    );

    const todayRes = await app.request(
      `${ORIGIN}/api/attendance/today`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(todayRes.status).toBe(200);
    const todayBody = (await todayRes.json()) as AttendanceTodayContext;
    expect(todayBody.counts).toEqual({
      present: 550,
      late: 150,
      totalArrivals: 700,
    });
    expect(todayBody.recentEntries).toHaveLength(20);
    expect(aggregationCalls).toBe(2);
    expect(entryRunQueryLimit).toBe(20);

    // Measure scan POST latency with 40ms per Firestore call (expected 5 waves ~ 200ms).
    // Wave 1 (parallel): staff, restoreLock, settings, schoolDay, weeklySchedules, specialSchedules, todayOverride
    // Wave 2: beginTransaction
    // Wave 3: studentNisns/{nisn}
    // Wave 4 (parallel): students/{id}, entries/{id}, leaveRequests query (ADP-P4)
    // Wave 5: commit
    measuringScan = true;
    const t0 = performance.now();
    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    const elapsedMs = Math.round(performance.now() - t0);
    measuringScan = false;
    expect(scanRes.status).toBe(201);
    expect(firestoreCallsOnScan).toBe(13);
    expect(elapsedMs).toBeGreaterThanOrEqual(180);
    expect(elapsedMs).toBeLessThan(320);
    console.info(
      `[ABS-27] scan elapsed=${elapsedMs}ms (13 Firestore calls at 40ms simulated latency, 5 waves); /today aggregationCalls=${aggregationCalls}, limit=${entryRunQueryLimit}`,
    );
  });

  it("menolak siswa kelas 9 pada libur tingkat kelas 9 sementara kelas 7 dan 8 tetap bisa dipindai (ADP-P2)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    const seededAt = "2026-07-15T01:00:00.000Z";
    const grade9Student: StudentRecord = {
      id: "stu-nadia-9a",
      nisn: "0071234569",
      nis: "1009",
      name: "Nadia Kusuma",
      nameLower: "nadia kusuma",
      gender: "P",
      birthDate: "2011-05-11",
      classId: "2026-2027_9a",
      className: "9A",
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      createdAt: seededAt,
      updatedAt: seededAt,
      createdBy: "staff-tu-siti",
      updatedBy: "staff-tu-siti",
    };
    putDoc(`classes/2026-2027_9a`, {
      id: "2026-2027_9a",
      name: "9A",
      grade: 9,
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    putDoc(`students/${grade9Student.id}`, grade9Student as unknown as Record<string, unknown>);
    putDoc(`studentNisns/${grade9Student.nisn}`, {
      nisn: grade9Student.nisn,
      studentId: grade9Student.id,
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    putDoc("schoolDays/2026-08-17", {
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
      updatedBy: "staff-admin-rina",
    });

    vi.setSystemTime(new Date("2026-08-16T23:55:00.000Z")); // 06:55 WIB

    const qrRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0071234569" }),
      },
      env,
    );
    expect(qrRes.status).toBe(422);
    expect(await qrRes.json()).toEqual({
      code: "SCOPED_HOLIDAY",
      message: "Istirahat Kelas 9 untuk kelas 9 hari ini.",
    });

    const manualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({
          nisn: "0071234569",
          reasonCode: "lainnya",
          reasonNote: "Datang mengambil buku pelajaran.",
        }),
      },
      env,
    );
    expect(manualRes.status).toBe(422);
    expect(await manualRes.json()).toEqual({
      code: "SCOPED_HOLIDAY",
      message: "Istirahat Kelas 9 untuk kelas 9 hari ini.",
    });

    // Grade 7 (Aisyah) and Grade 8 (Dimas) scan normally
    for (const nisn of ["0091234561", "0081234564"]) {
      const okRes = await app.request(
        `${ORIGIN}/api/attendance/scans`,
        {
          method: "POST",
          headers: dutyHeaders,
          body: JSON.stringify({ nisn }),
        },
        env,
      );
      expect(okRes.status).toBe(201);
    }
  });

  it("menolak QR di luar jendela jam mingguan tetapi tetap mengizinkan input manual setelah tutup (BR-KOR-02)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    putDoc("weeklySchedules/w-2026-07", {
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
      createdBy: "staff-admin-rina",
      createdAt: "2026-07-01T00:00:00.000Z",
    });

    // 05:55 WIB (22:55 UTC prev day) -> SCAN_NOT_OPEN
    vi.setSystemTime(new Date("2026-08-16T22:55:00.000Z"));
    const earlyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    const earlyRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: earlyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(earlyRes.status).toBe(422);
    expect(await earlyRes.json()).toEqual({
      code: "SCAN_NOT_OPEN",
      message: "Scan masuk dibuka pukul 06.00.",
    });

    // 08:00 WIB (01:00 UTC) -> SCAN_CLOSED for QR
    vi.setSystemTime(new Date("2026-08-17T01:00:00.000Z"));
    const closedRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(closedRes.status).toBe(422);
    expect(await closedRes.json()).toEqual({
      code: "SCAN_CLOSED",
      message: "Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba.",
    });

    // Manual entry after close succeeds as late (BR-KOR-02)
    const manualLateRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({
          nisn: "0091234561",
          reasonCode: "tiba_setelah_tutup",
          reasonNote: "Siswa baru tiba dari dokter gigi.",
        }),
      },
      env,
    );
    expect(manualLateRes.status).toBe(201);
    const manualBody = (await manualLateRes.json()) as AttendanceRecordResult;
    expect(manualBody.entry.status).toBe("late");
    expect(manualBody.entry.arrivalTime).toBe("08:00");
    expect(manualBody.entry.lateThresholdTime).toBe("07:00");
  });

  it("menerapkan todayOverride untuk batas tepat waktu hari ini tanpa mengubah tanggal lain (ADP-P2)", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    putDoc("todayScheduleOverrides/2026-08-17", {
      date: "2026-08-17",
      openScanTime: "06:00",
      arrivalStartTime: "07:15",
      lateToleranceMinutes: 15,
      closeScanTime: "09:00",
      reason: "Cuaca hujan deras di pagi hari.",
      actorUid: "staff-duty-budi",
      actorName: "Budi Santoso, S.Pd.",
      actorRole: "duty_teacher",
      updatedAt: "2026-08-16T23:00:00.000Z",
    });

    // 07:25 WIB on 2026-08-17 -> present (cutoff is 07:30)
    vi.setSystemTime(new Date("2026-08-17T00:25:00.000Z"));
    const todayScanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: dutyHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(todayScanRes.status).toBe(201);
    const todayScanBody = (await todayScanRes.json()) as AttendanceRecordResult;
    expect(todayScanBody.entry.status).toBe("present");
    expect(todayScanBody.entry.lateThresholdTime).toBe("07:30");

    // 07:25 WIB on 2026-08-18 -> late (cutoff reverts to legacy 07:00)
    vi.setSystemTime(new Date("2026-08-18T00:25:00.000Z"));
    const nextDayHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty-budi",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });
    const nextDayScanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: nextDayHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(nextDayScanRes.status).toBe(201);
    const nextDayScanBody = (await nextDayScanRes.json()) as AttendanceRecordResult;
    expect(nextDayScanBody.entry.status).toBe("late");
    expect(nextDayScanBody.entry.lateThresholdTime).toBe("07:00");
  });
});
