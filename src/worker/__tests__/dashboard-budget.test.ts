import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import { addUtcDays, dateKeyToWeekday } from "../../shared/calendar.ts";
import {
  type DailyAttendanceSummaryDoc,
  type DashboardResponse,
  SUMMARY_CRON_UTC,
} from "../../shared/dashboard.ts";
import type { StaffRole } from "../../shared/domain.ts";
import type { AttendanceReportResponse } from "../../shared/reports.ts";
import { DEFAULT_WEEKLY_SCHEDULE_DAYS } from "../../shared/schedule.ts";
import { DEFAULT_SCHOOL_SETTINGS, type StaffProfile } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import { app } from "../index.ts";
import {
  buildDashboardResponse,
  clearDashboardSummaryCache,
  computeDailyAttendanceSummary,
} from "../lib/attendance-summary.ts";
import { createWorkerFirestore, type StoredStaffDoc } from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  encodeFirestoreFields,
  type FirestoreClient,
} from "../lib/firestore.ts";
import { handleScheduledBackup } from "../lib/scheduled.ts";
import { CSRF_HEADER_NAME, createSessionToken, SESSION_COOKIE_NAME } from "../lib/session.ts";
import {
  createLimitedFirestoreFetch,
  type LimitedFirestoreFetchHandle,
  type MockFirestoreDoc,
} from "./helpers/limited-firestore-fetch.ts";

describe("PR A: Beranda and monthly recap stay under Cloudflare 50-subrequest limit", () => {
  const PROJECT_ID = "prima-budget-pra-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";
  // Tuesday 2026-12-22 08:00 WIB (01:00 UTC)
  const FIXED_NOW = new Date("2026-12-22T01:00:00.000Z");
  const TODAY = "2026-12-22";

  let docs: Map<string, MockFirestoreDoc>;
  let env: Cloudflare.Env;
  let firestore: FirestoreClient;
  let limiter: LimitedFirestoreFetchHandle;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function cloneDocs(source: Map<string, MockFirestoreDoc>): Map<string, MockFirestoreDoc> {
    return new Map([...source.entries()].map(([k, v]) => [k, { fields: { ...v.fields } }]));
  }

  function installLimiter(
    targetDocs: Map<string, MockFirestoreDoc>,
    opts?: { maxCalls?: number; failCollectionQuery?: string },
  ): LimitedFirestoreFetchHandle {
    const handle = createLimitedFirestoreFetch({
      projectId: PROJECT_ID,
      docs: targetDocs,
      maxCalls: opts?.maxCalls ?? 50,
      failCollectionQuery: opts?.failCollectionQuery,
    });
    vi.stubGlobal("fetch", handle.fetchFn);
    const created = createWorkerFirestore(env);
    if (!created) {
      throw new Error("Expected Firestore client");
    }
    firestore = created;
    return handle;
  }

  async function makeStaffAuth(staff: {
    uid: string;
    name: string;
    username: string;
    roles: StaffRole[];
  }): Promise<{ profile: StaffProfile; headers: Record<string, string> }> {
    const nowIso = "2026-07-01T00:00:00.000Z";
    const doc: StoredStaffDoc = {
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
    putDoc(`staff/${staff.uid}`, doc as unknown as Record<string, unknown>);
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

  function seedSchoolWithHistory(): void {
    const seededAt = "2026-07-01T00:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });
    putDoc("weeklySchedules/v1", {
      id: "v1",
      effectiveFrom: "2026-07-01",
      days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
      note: "Jadwal normal",
      updatedAt: seededAt,
      updatedBy: "staff-admin",
    });

    const classes: ClassRecord[] = [
      {
        id: "2026-2027_7a",
        name: "7A",
        grade: 7,
        academicYear: "2026/2027",
        createdAt: seededAt,
        updatedAt: seededAt,
      },
      {
        id: "2026-2027_8b",
        name: "8B",
        grade: 8,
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
        nisn: "0091000001",
        nis: "1001",
        name: "Aisyah Putri",
        nameLower: "aisyah putri",
        gender: "P",
        birthDate: "2013-04-12",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: TODAY,
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
      {
        id: "stu-bima",
        nisn: "0091000002",
        nis: "1002",
        name: "Bima Prasetyo",
        nameLower: "bima prasetyo",
        gender: "L",
        birthDate: "2013-06-15",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: TODAY,
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
      {
        id: "stu-dimas",
        nisn: "0091000003",
        nis: "1003",
        name: "Dimas Saputra",
        nameLower: "dimas saputra",
        gender: "L",
        birthDate: "2012-09-10",
        classId: "2026-2027_8b",
        className: "8B",
        academicYear: "2026/2027",
        active: true,
        lastAttendanceDate: TODAY,
        createdAt: seededAt,
        updatedAt: seededAt,
        createdBy: "staff-admin",
        updatedBy: "staff-admin",
      },
    ];
    for (const student of students) {
      putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    }

    putDoc("classAssignments/asg-wali-7a", {
      id: "asg-wali-7a",
      staffUid: "staff-wali-7a",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      startDate: "2026-07-01",
      endDate: null,
      active: true,
    });

    // Seed 1 approved leave covering one past school day
    putDoc("leaveRequests/lv-bima-1", {
      id: "lv-bima-1",
      studentId: "stu-bima",
      nisn: "0091000002",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      type: "dispensasi",
      startDate: "2026-12-18",
      endDate: "2026-12-18",
      description: "Lomba sains kabupaten",
      status: "approved",
      attachments: [],
      createdBy: "staff-admin",
      createdByName: "Rina Admin",
      createdAt: "2026-12-18T00:00:00.000Z",
      updatedAt: "2026-12-18T00:00:00.000Z",
      history: [],
    });

    // Seed entries for the last 45 calendar days on Mon-Sat
    for (let offset = 0; offset < 45; offset += 1) {
      const dateKey = addUtcDays(TODAY, -offset);
      if (dateKeyToWeekday(dateKey) === "sun") {
        continue;
      }
      const entryA: AttendanceEntryRecord = {
        id: "stu-aisyah",
        dateKey,
        studentId: "stu-aisyah",
        nisn: "0091000001",
        studentName: "Aisyah Putri",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        status: offset % 5 === 0 ? "late" : "present",
        arrivalTime: offset % 5 === 0 ? "07:05" : "06:50",
        lateThresholdTime: "07:00",
        source: "qr_scan",
        reason: null,
        recordedAt: `${dateKey}T00:00:00.000Z`,
        recordedBy: "staff-duty",
        recordedByName: "Budi Piket",
        updatedAt: `${dateKey}T00:00:00.000Z`,
        updatedBy: "staff-duty",
      };
      putDoc(
        `attendanceDays/${dateKey}/entries/stu-aisyah`,
        entryA as unknown as Record<string, unknown>,
      );
      const entryD: AttendanceEntryRecord = {
        ...entryA,
        id: "stu-dimas",
        studentId: "stu-dimas",
        nisn: "0091000003",
        studentName: "Dimas Saputra",
        classId: "2026-2027_8b",
        className: "8B",
        status: "present",
        arrivalTime: "06:45",
      };
      putDoc(
        `attendanceDays/${dateKey}/entries/stu-dimas`,
        entryD as unknown as Record<string, unknown>,
      );
    }
  }

  function seedLegacySummariesWithoutIsFinal(): void {
    const seededAt = "2026-12-01T00:00:00.000Z";
    for (let offset = 1; offset < 45; offset += 1) {
      const dateKey = addUtcDays(TODAY, -offset);
      if (dateKeyToWeekday(dateKey) === "sun") {
        continue;
      }
      const summary = computeDailyAttendanceSummary({
        dateKey,
        settings: {
          ...DEFAULT_SCHOOL_SETTINGS,
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:00",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
          academicYear: "2026/2027",
        },
        dayStatus: {
          isSchoolDay: true,
          isHoliday: false,
          isForcedOpen: false,
          holidayName: null,
          holidayKind: null,
          closedReasonType: null,
          closedReasonMessage: null,
        },
        classes: [],
        students: [],
        entries: [],
        generatedAt: seededAt,
      });
      const legacy = { ...summary } as Record<string, unknown>;
      delete legacy.isFinal;
      putDoc(`attendanceSummaries/${dateKey}`, legacy);
    }
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    clearGoogleTokenCache();
    clearDashboardSummaryCache();
    docs = new Map();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const serviceAccount = {
      type: "service_account",
      project_id: PROJECT_ID,
      client_email: "svc@prima-budget-pra-test.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    };

    env = {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    seedSchoolWithHistory();
    limiter = installLimiter(docs, { maxCalls: 50 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearDashboardSummaryCache();
  });

  it("handles admin and homeroom dashboards with 29 legacy summaries lacking isFinal in <= 35 calls", async () => {
    seedLegacySummariesWithoutIsFinal();
    const admin = await makeStaffAuth({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });
    const wali = await makeStaffAuth({
      uid: "staff-wali-7a",
      name: "Hendro Wali 7A",
      username: "hendro.7a",
      roles: ["homeroom_teacher"],
    });

    limiter.resetCallCount();
    const adminRes = await app.request(
      `${ORIGIN}/api/dashboard`,
      { method: "GET", headers: { Cookie: admin.headers.Cookie ?? "" } },
      env,
    );
    const adminCalls = limiter.getCallCount();
    expect(adminRes.status).toBe(200);
    expect(adminCalls).toBeLessThanOrEqual(35);
    const adminBody = (await adminRes.json()) as DashboardResponse;
    expect(adminBody.trend30Days.length).toBe(9);
    expect(adminBody.trendPendingDays).toBe(21);

    // Fresh store for homeroom test
    clearDashboardSummaryCache();
    const waliDocs = cloneDocs(docs);
    // Remove the 8 rebuilt summaries so homeroom also hits all 29 legacy summaries
    seedLegacySummariesWithoutIsFinal();
    for (const [k, v] of docs.entries()) {
      if (k.startsWith("attendanceSummaries/")) {
        waliDocs.set(k, v);
      }
    }
    const waliLimiter = installLimiter(waliDocs, { maxCalls: 50 });
    const waliRes = await app.request(
      `${ORIGIN}/api/dashboard`,
      { method: "GET", headers: { Cookie: wali.headers.Cookie ?? "" } },
      env,
    );
    const waliCalls = waliLimiter.getCallCount();
    expect(waliRes.status).toBe(200);
    expect(waliCalls).toBeLessThanOrEqual(35);
    const waliBody = (await waliRes.json()) as DashboardResponse;
    expect(waliBody.scope).toBe("homeroom");
    expect(waliBody.trend30Days.length).toBe(9);
    expect(waliBody.trendPendingDays).toBe(21);
    console.info(`[PR A measure] legacy summaries: admin=${adminCalls}, homeroom=${waliCalls}`);
  });

  it("handles empty summaries across 5 loads and matches unlimited run exactly", async () => {
    const admin = await makeStaffAuth({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });

    // Reference unlimited run on an identical snapshot
    const refDocs = cloneDocs(docs);
    installLimiter(refDocs, { maxCalls: 1000 });
    const refResult = await buildDashboardResponse({
      firestore,
      staff: admin.profile,
      now: FIXED_NOW,
      maxSummaryRebuilds: 100,
    });
    expect(refResult.ok).toBe(true);
    if (!refResult.ok) return;

    // 5 budgeted loads on docs with no stored summaries at all
    clearDashboardSummaryCache();
    limiter = installLimiter(docs, { maxCalls: 50 });
    const callCounts: number[] = [];
    let lastBody: DashboardResponse | null = null;
    for (let i = 0; i < 5; i += 1) {
      limiter.resetCallCount();
      const res = await app.request(
        `${ORIGIN}/api/dashboard`,
        { method: "GET", headers: { Cookie: admin.headers.Cookie ?? "" } },
        env,
      );
      expect(res.status).toBe(200);
      const calls = limiter.getCallCount();
      expect(calls).toBeLessThanOrEqual(35);
      callCounts.push(calls);
      lastBody = (await res.json()) as DashboardResponse;
      if (i === 0) {
        expect(lastBody.trend30Days.length).toBe(9);
        expect(lastBody.trendPendingDays).toBe(21);
      }
    }

    expect(lastBody?.trend30Days.length).toBe(30);
    expect(lastBody?.trendPendingDays).toBeUndefined();
    expect(lastBody?.today).toEqual(refResult.response.today);
    expect(lastBody?.classesToday).toEqual(refResult.response.classesToday);
    expect(lastBody?.trend30Days).toEqual(refResult.response.trend30Days);
    expect(lastBody?.arrivalHistogram).toEqual(refResult.response.arrivalHistogram);
    console.info(`[PR A measure] empty summaries 5 loads: ${callCounts.join(", ")}`);
  });

  it("keeps today's figures when the trend query fails", async () => {
    const admin = await makeStaffAuth({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });
    limiter = installLimiter(docs, { maxCalls: 50, failCollectionQuery: "attendanceSummaries" });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await app.request(
      `${ORIGIN}/api/dashboard`,
      { method: "GET", headers: { Cookie: admin.headers.Cookie ?? "" } },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as DashboardResponse;
    expect(body.trendUnavailable).toBe(true);
    expect(body.trend30Days).toEqual([]);
    expect(body.today.present).toBe(1);
    expect(body.today.late).toBe(1);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("serves a complete 31-day uncached recap under 50 calls and persists at most 8 summaries", async () => {
    const admin = await makeStaffAuth({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });

    limiter.resetCallCount();
    const res = await app.request(
      `${ORIGIN}/api/reports/attendance?fromDate=2026-11-22&toDate=2026-12-22&limit=all`,
      { method: "GET", headers: { Cookie: admin.headers.Cookie ?? "" } },
      env,
    );
    const calls = limiter.getCallCount();
    expect(res.status).toBe(200);
    expect(calls).toBeLessThan(50);

    const body = (await res.json()) as AttendanceReportResponse;
    const distinctDates = new Set(body.rows.map((r) => r.dateKey));
    // 31 calendar days from 2026-11-22 to 2026-12-22 contain 26 school days (Mon-Sat)
    expect(distinctDates.size).toBe(26);
    const persisted = [...docs.keys()].filter((k) => k.startsWith("attendanceSummaries/"));
    expect(persisted.length).toBeLessThanOrEqual(8);
    expect(persisted.length).toBe(8);
    console.info(
      `[PR A measure] 31-day uncached recap: calls=${calls}, persisted=${persisted.length}`,
    );
  });

  it("17:00 summary cron backfills up to 8 newest summaries and exits when restore lock is active", async () => {
    const cronController = {
      cron: SUMMARY_CRON_UTC,
      scheduledTime: Date.parse("2026-12-22T10:00:00.000Z"),
      noRetry: () => undefined,
    } as ScheduledController;

    limiter.resetCallCount();
    await handleScheduledBackup(cronController, env, {} as ExecutionContext);
    const cronCalls = limiter.getCallCount();
    expect(cronCalls).toBeLessThan(50);
    const written = [...docs.keys()].filter((k) => k.startsWith("attendanceSummaries/"));
    // Today (1) + 8 newest past school days = 9 summaries
    expect(written.length).toBe(9);
    expect(docs.has(`attendanceSummaries/${TODAY}`)).toBe(true);
    console.info(
      `[PR A measure] 17:00 cron backfill: calls=${cronCalls}, written=${written.length}`,
    );

    // Now test restore lock exit
    const lockedDocs = cloneDocs(docs);
    for (const k of [...lockedDocs.keys()]) {
      if (k.startsWith("attendanceSummaries/")) {
        lockedDocs.delete(k);
      }
    }
    lockedDocs.set("settings/restore", {
      fields: encodeFirestoreFields({
        active: true,
        backupId: "bk-1",
        actorUid: "staff-admin",
        startedAt: "2026-12-22T09:59:00.000Z",
      }),
    });
    installLimiter(lockedDocs, { maxCalls: 50 });
    await handleScheduledBackup(cronController, env, {} as ExecutionContext);
    const writtenDuringLock = [...lockedDocs.keys()].filter((k) =>
      k.startsWith("attendanceSummaries/"),
    );
    expect(writtenDuringLock).toEqual([]);
  });

  it("onError logs single JSON line without query string and returns 503 SUBREQUEST_LIMIT", async () => {
    const admin = await makeStaffAuth({
      uid: "staff-admin",
      name: "Rina Admin",
      username: "rina.admin",
      roles: ["admin"],
    });
    installLimiter(docs, { maxCalls: 2 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await app.request(
      `${ORIGIN}/api/dashboard?nisn=0091234567&token=secret-value`,
      { method: "GET", headers: { Cookie: admin.headers.Cookie ?? "" } },
      env,
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; message: string };
    expect(body).toEqual({
      code: "SUBREQUEST_LIMIT",
      message:
        "Data yang diminta terlalu banyak untuk sekali muat. Pilih rentang yang lebih pendek.",
    });

    const jsonCall = errorSpy.mock.calls.find(
      (args) => typeof args[0] === "string" && args[0].includes("unhandled_api_error"),
    );
    expect(jsonCall).toBeTruthy();
    const rawLog = String(jsonCall?.[0] ?? "");
    expect(rawLog).not.toContain("0091234567");
    expect(rawLog).not.toContain("secret-value");
    expect(rawLog).not.toContain("?");
    const parsed = JSON.parse(rawLog) as Record<string, unknown>;
    expect(parsed.method).toBe("GET");
    expect(parsed.path).toBe("/api/dashboard");
    expect(parsed.errorName).toBe("Error");
    expect(parsed.message).toBe("Too many subrequests.");

    // Suppress unused variable notice for DailyAttendanceSummaryDoc
    const _check: DailyAttendanceSummaryDoc | undefined = undefined;
    expect(_check).toBeUndefined();
  });
});
