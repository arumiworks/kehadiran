import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AttendanceChangeRecord,
  AttendanceCorrectionResult,
  AttendanceEntryRecord,
  AttendanceRecordResult,
  FlaggedScanListResponse,
  FlaggedScanRecord,
} from "../../shared/attendance.ts";
import { ARRIVAL_CLOSE_CRON_UTC, type DailyAttendanceSummaryDoc } from "../../shared/dashboard.ts";
import type { StaffRole } from "../../shared/domain.ts";
import type { LeaveRequestRecord } from "../../shared/leaves.ts";
import type { BatchScanResponse } from "../../shared/scan-offline.ts";
import { DEFAULT_WEEKLY_SCHEDULE_DAYS } from "../../shared/schedule.ts";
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
import { handleScheduledBackup } from "../lib/scheduled.ts";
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

describe("Attendance status engine, auto-Alfa, reasons & flagged scans (ADP-P4)", () => {
  const PROJECT_ID = "prima-engine-test";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";
  // Wednesday 2026-08-19 06:50 WIB (open 06:00, lateCutoff 07:00, close 08:00)
  const FIXED_MORNING = new Date("2026-08-18T23:50:00.000Z");
  // Wednesday 2026-08-19 08:15 WIB (after 08:00 closeScanTime)
  const FIXED_AFTER_CLOSE = new Date("2026-08-19T01:15:00.000Z");

  let docs: Map<string, MockDoc>;
  let writeCounts: { commits: number; patches: number };
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
  }

  function listDocsWithPrefix<T>(prefix: string): T[] {
    const out: T[] = [];
    for (const [key, value] of docs.entries()) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes("/")) {
        out.push(decodeFirestoreFields(value.fields) as T);
      }
    }
    return out;
  }

  async function makeStaffHeaders(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
  }): Promise<Record<string, string>> {
    const nowIso = FIXED_MORNING.toISOString();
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

  function seedStudent(student: StudentRecord): void {
    putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    putDoc(`studentNisns/${student.nisn}`, {
      nisn: student.nisn,
      studentId: student.id,
      createdAt: student.createdAt,
      updatedAt: student.updatedAt,
    });
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_MORNING);
    resetAllLoginRateLimits();
    clearGoogleTokenCache();

    docs = new Map();
    writeCounts = { commits: 0, patches: 0 };

    const nowIso = "2026-07-13T00:00:00.000Z";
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
    putDoc("weeklySchedules/v1", {
      id: "v1",
      effectiveFrom: "2026-07-01",
      days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
      note: "Jadwal normal semester ganjil",
      updatedAt: nowIso,
      updatedBy: "staff-admin",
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
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });
    seedStudent({
      id: "stu-bima",
      nisn: "0091234562",
      nis: "1002",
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
    });
    seedStudent({
      id: "stu-dimas",
      nisn: "0091234563",
      nis: "1003",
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
    });

    const assignment: StoredClassAssignmentDoc = {
      id: "assign-wali-7a",
      staffUid: "staff-wali-7a",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-13",
      endDate: null,
      active: true,
    };
    putDoc(`classAssignments/${assignment.id}`, assignment as unknown as Record<string, unknown>);

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    env = {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-engine-test.iam.gserviceaccount.com",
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
            writeCounts.commits += 1;
            const body = JSON.parse(String(init?.body ?? "{}")) as { writes: FirestoreWrite[] };
            for (const write of body.writes ?? []) {
              if (write.delete) {
                docs.delete(write.delete.slice(dbPrefix.length));
              } else if (write.update) {
                const rel = write.update.name.slice(dbPrefix.length);
                const exists = docs.has(rel);
                if (write.currentDocument?.exists === false && exists) {
                  return new Response(
                    JSON.stringify({ error: { code: 409, status: "ALREADY_EXISTS" } }),
                    { status: 409 },
                  );
                }
                if (write.currentDocument?.exists === true && !exists) {
                  return new Response(
                    JSON.stringify({ error: { code: 409, status: "FAILED_PRECONDITION" } }),
                    { status: 409 },
                  );
                }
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
            writeCounts.patches += 1;
            const exists = docs.has(relPath);
            if (url.searchParams.get("currentDocument.exists") === "false" && exists) {
              return new Response(
                JSON.stringify({ error: { code: 409, status: "ALREADY_EXISTS" } }),
                { status: 409 },
              );
            }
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

  it("keeps approved sakit leave dominant after QR scan, flags conflict, and promotes scan when cancelled", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const createLeaveRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "sakit",
          startDate: "2026-08-19",
          endDate: "2026-08-19",
          description: "Surat sakit dari orang tua sudah diterima.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(createLeaveRes.status).toBe(201);
    const { leave } = (await createLeaveRes.json()) as { leave: LeaveRequestRecord };
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah"),
    ).toMatchObject({
      status: "sick",
      source: "leave",
      approvedLeaveId: leave.id,
      hasLeaveScanConflict: false,
    });

    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);
    const scanned = (await scanRes.json()) as AttendanceRecordResult;
    expect(scanned.entry.status).toBe("sick");
    expect(scanned.entry.source).toBe("leave");
    expect(scanned.entry.hasLeaveScanConflict).toBe(true);
    expect(scanned.entry.scanEvent?.arrivalTime).toBe("06:50");

    const cancelRes = await app.request(
      `${ORIGIN}/api/leaves/${leave.id}/decision`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          action: "cancel",
          reason: "Siswa sehat dan hadir langsung ke sekolah.",
        }),
      },
      env,
    );
    expect(cancelRes.status).toBe(200);
    const afterCancel = readDoc<AttendanceEntryRecord>(
      "attendanceDays/2026-08-19/entries/stu-aisyah",
    );
    expect(afterCancel).toMatchObject({
      status: "present",
      source: "qr_scan",
      arrivalTime: "06:50",
      approvedLeaveId: null,
      hasLeaveScanConflict: false,
    });
  });

  it("preserves an active correction over a late-arriving offline batch scan (BR-STS-04)", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const piket = await makeStaffHeaders({
      uid: "staff-piket",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    vi.setSystemTime(FIXED_AFTER_CLOSE);
    const absenceRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah/absence`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ status: "absent", reason: "Siswa belum terlihat di kelas." }),
      },
      env,
    );
    expect(absenceRes.status).toBe(201);

    const correctRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          status: "late",
          reasonCode: "keterlambatan_beralasan",
          reasonNote: "Tercatat hadir terlambat di buku piket.",
        }),
      },
      env,
    );
    expect(correctRes.status).toBe(200);

    const batchRes = await app.request(
      `${ORIGIN}/api/attendance/scans/batch`,
      {
        method: "POST",
        headers: piket,
        body: JSON.stringify({
          items: [
            {
              clientId: "late-offline-qr-1",
              nisn: "0091234561",
              source: "qr_scan",
              reason: null,
              scannedAtIso: FIXED_MORNING.toISOString(),
              schoolDateKey: "2026-08-19",
              deviceClockOffsetMs: 0,
              rawDeviceTimeIso: FIXED_MORNING.toISOString(),
            },
          ],
        }),
      },
      env,
    );
    expect(batchRes.status).toBe(200);
    const batch = (await batchRes.json()) as BatchScanResponse;
    expect(batch.results[0]).toMatchObject({ ok: true, outcome: "already_recorded" });
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah"),
    ).toMatchObject({
      status: "late",
      source: "correction",
    });
  });

  it("finalizes auto_alfa idempotently after closeScanTime while skipping holidays, inactive students, and out-of-period students", async () => {
    const nowIso = "2026-07-13T00:00:00.000Z";
    seedStudent({
      id: "stu-inactive",
      nisn: "0091234564",
      nis: "1004",
      name: "Eka Saputra",
      nameLower: "eka saputra",
      gender: "L",
      birthDate: "2013-07-01",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: false,
      lastAttendanceDate: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });
    seedStudent({
      id: "stu-future-join",
      nisn: "0091234565",
      nis: "1005",
      name: "Fajar Kurniawan",
      nameLower: "fajar kurniawan",
      gender: "L",
      birthDate: "2013-08-01",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      activePeriods: [{ startDate: "2026-09-01", endDate: null }],
      lastAttendanceDate: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });
    // Grade 8 scoped holiday on 2026-08-19 skips stu-dimas (8A) while keeping 7A active.
    putDoc("schoolDays/2026-08-19", {
      date: "2026-08-19",
      type: "open",
      kind: "school",
      source: "manual",
      groupId: null,
      name: "Belajar di rumah kelas 8",
      scopedHolidays: [
        {
          id: "sh-g8",
          name: "Belajar di rumah",
          kind: "school",
          scope: "grade",
          grades: [8],
        },
      ],
      updatedAt: nowIso,
      updatedBy: "staff-admin",
    });

    const controller = {
      cron: ARRIVAL_CLOSE_CRON_UTC,
      scheduledTime: FIXED_AFTER_CLOSE.getTime(),
      noRetry: () => {},
    } as ScheduledController;

    await handleScheduledBackup(controller, env, {} as ExecutionContext);

    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah"),
    ).toMatchObject({ status: "absent", source: "auto_alfa" });
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-bima"),
    ).toMatchObject({ status: "absent", source: "auto_alfa" });
    expect(readDoc("attendanceDays/2026-08-19/entries/stu-dimas")).toBeNull();
    expect(readDoc("attendanceDays/2026-08-19/entries/stu-inactive")).toBeNull();
    expect(readDoc("attendanceDays/2026-08-19/entries/stu-future-join")).toBeNull();
    expect(readDoc<DailyAttendanceSummaryDoc>("attendanceSummaries/2026-08-19")?.isFinal).toBe(
      true,
    );

    const patchesAfterFirstTick = writeCounts.patches;
    await handleScheduledBackup(controller, env, {} as ExecutionContext);
    // Only the summary document refresh runs; no duplicate auto_alfa entry writes occur.
    expect(writeCounts.patches - patchesAfterFirstTick).toBeLessThanOrEqual(2);
    expect(docs.has("attendanceDays/2026-08-19/entries/stu-dimas")).toBe(false);

    // Full holiday day skips finalization completely.
    putDoc("schoolDays/2026-08-20", {
      date: "2026-08-20",
      type: "holiday",
      kind: "school",
      name: "Libur sekolah",
      source: "manual",
      groupId: null,
      updatedAt: nowIso,
      updatedBy: "staff-admin",
    });
    const holidayTick = {
      cron: ARRIVAL_CLOSE_CRON_UTC,
      scheduledTime: new Date("2026-08-20T01:15:00.000Z").getTime(),
      noRetry: () => {},
    } as ScheduledController;
    await handleScheduledBackup(holidayTick, env, {} as ExecutionContext);
    expect(readDoc("attendanceDays/2026-08-20/entries/stu-aisyah")).toBeNull();
  });

  it("replaces auto_alfa with late manual arrival after closeScanTime (tiba_setelah_tutup)", async () => {
    const piket = await makeStaffHeaders({
      uid: "staff-piket",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    const controller = {
      cron: ARRIVAL_CLOSE_CRON_UTC,
      scheduledTime: FIXED_AFTER_CLOSE.getTime(),
      noRetry: () => {},
    } as ScheduledController;
    await handleScheduledBackup(controller, env, {} as ExecutionContext);
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah")?.source,
    ).toBe("auto_alfa");

    vi.setSystemTime(FIXED_AFTER_CLOSE);
    const manualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: piket,
        body: JSON.stringify({
          nisn: "0091234561",
          reasonCode: "tiba_setelah_tutup",
          reasonNote: "Siswa diantar orang tua setelah jam tutup.",
          arrivalTime: "08:10",
        }),
      },
      env,
    );
    expect(manualRes.status).toBe(201);
    const result = (await manualRes.json()) as AttendanceRecordResult;
    expect(result.outcome).toBe("recorded");
    expect(result.entry).toMatchObject({
      status: "late",
      source: "manual",
      arrivalTime: "08:10",
      reasonCode: "tiba_setelah_tutup",
    });
  });

  it("enforces manual arrival cancel RBAC and logs changes and activityLogs even when entry is deleted", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const piketA = await makeStaffHeaders({
      uid: "staff-piket-a",
      name: "Budi Santoso, S.Pd.",
      username: "piket.a",
      roles: ["duty_teacher"],
    });
    const piketB = await makeStaffHeaders({
      uid: "staff-piket-b",
      name: "Wati Suryani, S.Pd.",
      username: "piket.b",
      roles: ["duty_teacher"],
    });

    const recordRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: piketA,
        body: JSON.stringify({
          nisn: "0091234561",
          reasonCode: "lupa_kartu",
          reasonNote: "Kartu tertinggal di rumah.",
        }),
      },
      env,
    );
    expect(recordRes.status).toBe(201);

    // Different duty teacher cannot cancel piketA's manual arrival.
    const forbiddenOther = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah/manual/cancel`,
      {
        method: "POST",
        headers: piketB,
        body: JSON.stringify({ reason: "Salah pilih nama siswa di layar." }),
      },
      env,
    );
    expect(forbiddenOther.status).toBe(403);

    // Owner duty teacher can cancel own manual arrival today -> reverts to belum_hadir (doc deleted) with audit trail.
    const cancelOwn = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah/manual/cancel`,
      {
        method: "POST",
        headers: piketA,
        body: JSON.stringify({ reason: "Salah input siswa saat antre gerbang." }),
      },
      env,
    );
    expect(cancelOwn.status).toBe(200);
    expect(readDoc("attendanceDays/2026-08-19/entries/stu-aisyah")).toBeNull();
    const changes = listDocsWithPrefix<AttendanceChangeRecord>(
      "attendanceDays/2026-08-19/entries/stu-aisyah/changes/",
    );
    expect(changes.length).toBeGreaterThanOrEqual(1);
    expect(changes.some((c) => c.after.status === null && c.before.source === "manual")).toBe(true);
    const activity = listDocsWithPrefix<{ action: string }>("activityLogs/");
    expect(activity.some((a) => a.action === "manual_arrival_cancelled")).toBe(true);

    // Past-date manual entry: duty_teacher gets 403, admin gets 200.
    putDoc("attendanceDays/2026-08-18/entries/stu-bima", {
      id: "stu-bima",
      dateKey: "2026-08-18",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Adi Nugraha",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:45",
      lateThresholdTime: "07:00",
      source: "manual",
      reason: "Lupa membawa kartu",
      recordedAt: "2026-08-17T23:45:00.000Z",
      recordedBy: "staff-piket-a",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-17T23:45:00.000Z",
      updatedBy: "staff-piket-a",
      manualEvent: {
        arrivalTime: "06:45",
        reasonCode: "lupa_kartu",
        reasonNote: null,
        actorUid: "staff-piket-a",
        actorName: "Budi Santoso, S.Pd.",
        recordedAt: "2026-08-17T23:45:00.000Z",
      },
    });
    const forbiddenPast = await app.request(
      `${ORIGIN}/api/attendance/2026-08-18/stu-bima/manual/cancel`,
      {
        method: "POST",
        headers: piketA,
        body: JSON.stringify({ reason: "Koreksi tanggal kemarin tidak diizinkan." }),
      },
      env,
    );
    expect(forbiddenPast.status).toBe(403);

    const adminPast = await app.request(
      `${ORIGIN}/api/attendance/2026-08-18/stu-bima/manual/cancel`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ reason: "Admin membatalkan input manual keliru." }),
      },
      env,
    );
    expect(adminPast.status).toBe(200);
  });

  it("deletes a correction and recomputes status from remaining scanEvent (BR-KOR-06)", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    const patchRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          status: "late",
          reasonCode: "kesalahan_scan",
          reasonNote: "Salah catat jam di gerbang.",
        }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);

    const deleteRes = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah/correction`,
      {
        method: "DELETE",
        headers: admin,
        body: JSON.stringify({ reason: "Koreksi keliru, kembalikan ke hasil pindai." }),
      },
      env,
    );
    expect(deleteRes.status).toBe(200);
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah"),
    ).toMatchObject({
      status: "present",
      source: "qr_scan",
      arrivalTime: "06:50",
      correction: null,
    });
    const changes = listDocsWithPrefix<AttendanceChangeRecord>(
      "attendanceDays/2026-08-19/entries/stu-aisyah/changes/",
    );
    expect(
      changes.some((c) => c.before.source === "correction" && c.after.source === "qr_scan"),
    ).toBe(true);
    const activity = listDocsWithPrefix<{ action: string }>("activityLogs/");
    expect(activity.some((a) => a.action === "attendance_correction_deleted")).toBe(true);
  });

  it("enforces BR-KOR-07 (USE_LEAVE_WORKFLOW), rejects invalid correction targets, returns leavePrecedenceWarning, and allows 30-day backdate edits (D-114)", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    for (const status of ["excused", "sick"] as const) {
      const single = await app.request(
        `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah/absence`,
        {
          method: "POST",
          headers: admin,
          body: JSON.stringify({ status, reason: "Surat orang tua sudah diterima." }),
        },
        env,
      );
      expect(single.status).toBe(422);
      expect(await single.json()).toMatchObject({ code: "USE_LEAVE_WORKFLOW" });

      const bulk = await app.request(
        `${ORIGIN}/api/attendance/2026-08-19/absences`,
        {
          method: "POST",
          headers: admin,
          body: JSON.stringify({
            studentIds: ["stu-aisyah"],
            status,
            reason: "Surat orang tua sudah diterima.",
          }),
        },
        env,
      );
      expect(bulk.status).toBe(422);
      expect(await bulk.json()).toMatchObject({ code: "USE_LEAVE_WORKFLOW" });
    }

    for (const invalidTarget of ["excused", "sick", "dispensasi"] as const) {
      const badPatch = await app.request(
        `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah`,
        {
          method: "PATCH",
          headers: admin,
          body: JSON.stringify({
            status: invalidTarget,
            reasonCode: "kesalahan_scan",
          }),
        },
        env,
      );
      expect(badPatch.status).toBe(400);
    }

    // Create approved leave and verify PATCH returns leavePrecedenceWarning.
    await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "izin",
          startDate: "2026-08-19",
          endDate: "2026-08-19",
          description: "Izin acara keluarga penting.",
          initialStatus: "approved",
        }),
      },
      env,
    );
    const warnedPatch = await app.request(
      `${ORIGIN}/api/attendance/2026-08-19/stu-aisyah`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          status: "present",
          reasonCode: "kesalahan_scan",
        }),
      },
      env,
    );
    expect(warnedPatch.status).toBe(200);
    const warnedPayload = (await warnedPatch.json()) as AttendanceCorrectionResult;
    expect(typeof warnedPayload.leavePrecedenceWarning).toBe("string");
    expect(warnedPayload.leavePrecedenceWarning?.length).toBeGreaterThan(0);

    // D-114: No 7-day backdate lock — correcting a 30-day-old school day succeeds (2026-07-20).
    putDoc("attendanceDays/2026-07-20/entries/stu-bima", {
      id: "stu-bima",
      dateKey: "2026-07-20",
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Adi Nugraha",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "absent",
      arrivalTime: null,
      lateThresholdTime: "07:00",
      source: "auto_alfa",
      reason: "Alfa otomatis",
      recordedAt: "2026-07-20T01:15:00.000Z",
      recordedBy: "system",
      recordedByName: "Sistem otomatis",
      updatedAt: "2026-07-20T01:15:00.000Z",
      updatedBy: "system",
    });
    const backdateRes = await app.request(
      `${ORIGIN}/api/attendance/2026-07-20/stu-bima`,
      {
        method: "PATCH",
        headers: admin,
        body: JSON.stringify({
          status: "present",
          reasonCode: "salah_input_manual",
          reasonNote: "Terbukti hadir di daftar hadir fisik bulan lalu.",
        }),
      },
      env,
    );
    expect(backdateRes.status).toBe(200);
  });

  it("persists syncSessions heartbeat and handles flaggedScans clock-drift accept and reject safely", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const piket = await makeStaffHeaders({
      uid: "staff-piket",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    const hbRes = await app.request(
      `${ORIGIN}/api/attendance/sync-heartbeat`,
      {
        method: "POST",
        headers: piket,
        body: JSON.stringify({
          deviceId: "tablet-gerbang-1",
          dateKey: "2026-08-19",
          pendingCount: 3,
          clockOffsetMs: 45_000,
        }),
      },
      env,
    );
    expect(hbRes.status).toBe(200);
    expect(readDoc("syncSessions/staff-piket_tablet-gerbang-1")).toMatchObject({
      uid: "staff-piket",
      deviceId: "tablet-gerbang-1",
      pendingCount: 3,
      clockOffsetMs: 45_000,
    });

    const batchRes = await app.request(
      `${ORIGIN}/api/attendance/scans/batch`,
      {
        method: "POST",
        headers: piket,
        body: JSON.stringify({
          deviceId: "tablet-gerbang-1",
          pendingCountAfterBatch: 0,
          items: [
            {
              clientId: "drift-scan-accept",
              nisn: "0091234561",
              source: "qr_scan",
              reason: null,
              scannedAtIso: FIXED_MORNING.toISOString(),
              schoolDateKey: "2026-08-19",
              deviceClockOffsetMs: 180_000,
              rawDeviceTimeIso: "2026-08-18T23:47:00.000Z",
            },
            {
              clientId: "drift-scan-reject",
              nisn: "0091234562",
              source: "qr_scan",
              reason: null,
              scannedAtIso: FIXED_MORNING.toISOString(),
              schoolDateKey: "2026-08-19",
              deviceClockOffsetMs: -240_000,
              rawDeviceTimeIso: "2026-08-18T23:54:00.000Z",
            },
          ],
        }),
      },
      env,
    );
    expect(batchRes.status).toBe(200);
    expect(readDoc("syncSessions/staff-piket_tablet-gerbang-1")).toMatchObject({
      pendingCount: 0,
      clockOffsetMs: 180_000,
    });

    const listRes = await app.request(
      `${ORIGIN}/api/attendance/flagged-scans?dateKey=2026-08-19`,
      { method: "GET", headers: { Cookie: admin.Cookie ?? "" } },
      env,
    );
    expect(listRes.status).toBe(200);
    const { items } = (await listRes.json()) as FlaggedScanListResponse;
    expect(items).toHaveLength(2);
    const acceptTarget = items.find((item) => item.clientScanId === "drift-scan-accept");
    const rejectTarget = items.find((item) => item.clientScanId === "drift-scan-reject");
    expect(acceptTarget).toBeDefined();
    expect(rejectTarget).toBeDefined();

    // Accept clears flaggedReason on entry and marks flaggedScan accepted.
    const acceptRes = await app.request(
      `${ORIGIN}/api/attendance/flagged-scans/${acceptTarget?.id}/resolve`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ decision: "accept", note: "Jam tablet sudah dikonfirmasi." }),
      },
      env,
    );
    expect(acceptRes.status).toBe(200);
    expect(((await acceptRes.json()) as FlaggedScanRecord).status).toBe("accepted");
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-aisyah")?.scanEvent
        ?.flaggedReason,
    ).toBeNull();

    // Reject strips matching scanEvent, writes changes & activityLogs, and deletes entry back to belum_hadir.
    const rejectRes = await app.request(
      `${ORIGIN}/api/attendance/flagged-scans/${rejectTarget?.id}/resolve`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({
          decision: "reject",
          note: "Jam perangkat terlalu jauh dari server.",
        }),
      },
      env,
    );
    expect(rejectRes.status).toBe(200);
    expect(((await rejectRes.json()) as FlaggedScanRecord).status).toBe("rejected");
    expect(readDoc("attendanceDays/2026-08-19/entries/stu-bima")).toBeNull();
    expect(
      listDocsWithPrefix<AttendanceChangeRecord>(
        "attendanceDays/2026-08-19/entries/stu-bima/changes/",
      ),
    ).toHaveLength(1);
    const activity = listDocsWithPrefix<{ action: string }>("activityLogs/");
    expect(activity.some((a) => a.action === "flagged_scan_accepted")).toBe(true);
    expect(activity.some((a) => a.action === "flagged_scan_rejected")).toBe(true);
  });

  it("does not strip an unrelated newer scanEvent when rejecting a stale flaggedScan", async () => {
    const admin = await makeStaffHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    putDoc("flaggedScans/stale-flag", {
      id: "stale-flag",
      dateKey: "2026-08-19",
      studentId: "stu-dimas",
      nisn: "0091234563",
      studentName: "Dimas Pratama",
      classId: "2026-2027_8a",
      className: "8A",
      academicYear: "2026/2027",
      arrivalTime: "06:40",
      clientScanId: "old-scan-id",
      actorUid: "staff-piket",
      actorName: "Budi Santoso, S.Pd.",
      deviceId: "tablet-1",
      deviceClockOffsetMs: 200_000,
      rawDeviceTimeIso: "2026-08-18T23:40:00.000Z",
      serverReceivedAt: "2026-08-18T23:43:20.000Z",
      flagReason: "clock_drift",
      status: "pending",
      resolvedBy: null,
      resolvedByName: null,
      resolvedAt: null,
      resolutionNote: null,
      createdAt: "2026-08-18T23:43:20.000Z",
    });
    putDoc("attendanceDays/2026-08-19/entries/stu-dimas", {
      id: "stu-dimas",
      dateKey: "2026-08-19",
      studentId: "stu-dimas",
      nisn: "0091234563",
      studentName: "Dimas Pratama",
      classId: "2026-2027_8a",
      className: "8A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:50",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-18T23:50:00.000Z",
      recordedBy: "staff-piket",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-18T23:50:00.000Z",
      updatedBy: "staff-piket",
      scanEvent: {
        arrivalTime: "06:50",
        deviceTime: "2026-08-18T23:50:00.000Z",
        serverReceivedAt: "2026-08-18T23:50:00.000Z",
        clientScanId: "newer-scan-id",
        actorUid: "staff-piket",
        actorName: "Budi Santoso, S.Pd.",
        flaggedReason: null,
      },
    });

    const res = await app.request(
      `${ORIGIN}/api/attendance/flagged-scans/stale-flag/resolve`,
      {
        method: "POST",
        headers: admin,
        body: JSON.stringify({ decision: "reject", note: "Pindai lama sudah diganti." }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-08-19/entries/stu-dimas")?.scanEvent
        ?.clientScanId,
    ).toBe("newer-scan-id");
    expect(listDocsWithPrefix("attendanceDays/2026-08-19/entries/stu-dimas/changes/")).toHaveLength(
      0,
    );
  });
});
