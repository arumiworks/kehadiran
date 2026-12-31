import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import { addUtcDays, dateKeyToWeekday, listDateKeysInclusive } from "../../shared/calendar.ts";
import type { DailyAttendanceSummaryDoc } from "../../shared/dashboard.ts";
import type { SemesterRecapResponse, StudentHistoryResponse } from "../../shared/reports.ts";
import { DEFAULT_WEEKLY_SCHEDULE_DAYS } from "../../shared/schedule.ts";
import { DEFAULT_SCHOOL_SETTINGS } from "../../shared/schemas.ts";
import { app } from "../index.ts";
import { runArrivalCloseFinalizer } from "../lib/attendance-engine.ts";
import type { StoredStaffDoc } from "../lib/auth.ts";
import {
  clearGoogleTokenCache,
  createFirestoreClient,
  decodeFirestoreFields,
  encodeFirestoreFields,
} from "../lib/firestore.ts";
import { CSRF_HEADER_NAME, createSessionToken, SESSION_COOKIE_NAME } from "../lib/session.ts";
import {
  createLimitedFirestoreFetch,
  type LimitedFirestoreFetchHandle,
  type MockFirestoreDoc,
} from "./helpers/limited-firestore-fetch.ts";

describe("PR B: semester recap, student history, and arrival-close finalizer stay under 50 subrequests", () => {
  const PROJECT_ID = "prima-prb-budget";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockFirestoreDoc>;
  let serviceAccountJson: string;
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const raw = docs.get(path);
    return raw ? (decodeFirestoreFields(raw.fields) as T) : null;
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

    putDoc("schoolYears/2026-2027", {
      id: "2026-2027",
      name: "2026/2027",
      startDate: "2026-07-01",
      endDate: "2027-06-30",
      oddSemesterStart: "2026-07-01",
      oddSemesterEnd: "2026-12-31",
      evenSemesterStart: "2027-01-01",
      evenSemesterEnd: "2027-06-30",
      isActive: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    putDoc("weeklySchedules/v1", {
      id: "v1",
      effectiveFrom: "2026-07-01",
      days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
      note: "Jadwal uji PR B",
      createdBy: "staff-admin",
      createdAt: "2026-07-01T00:00:00.000Z",
    });

    for (const [id, name, grade] of [
      ["2026-2027_7a", "7A", 7],
      ["2026-2027_7b", "7B", 7],
      ["2026-2027_8a", "8A", 8],
    ] as const) {
      putDoc(`classes/${id}`, {
        id,
        name,
        grade,
        academicYear: "2026/2027",
        createdAt: "2026-07-01T00:00:00.000Z",
        updatedAt: "2026-07-01T00:00:00.000Z",
      });
    }
  }

  function seedStudent(id: string, nisn: string, name: string, classId: string, className: string) {
    putDoc(`students/${id}`, {
      id,
      nisn,
      nis: nisn.slice(-4),
      name,
      nameLower: name.toLowerCase(),
      gender: "L",
      birthDate: "2013-05-01",
      classId,
      className,
      academicYear: "2026/2027",
      active: true,
      lastAttendanceDate: null,
      activePeriods: [{ startDate: "2026-07-01", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });
  }

  function makeEntry(
    dateKey: string,
    studentId: string,
    nisn: string,
    studentName: string,
    classId: string,
    className: string,
    status: "present" | "late" | "absent",
  ): Record<string, unknown> {
    const recordedAt = `${dateKey}T00:00:00.000Z`;
    return {
      id: studentId,
      dateKey,
      studentId,
      nisn,
      studentName,
      classId,
      className,
      academicYear: "2026/2027",
      status,
      arrivalTime: status === "present" ? "06:45" : status === "late" ? "07:10" : null,
      lateThresholdTime: "07:00",
      source: status === "absent" ? "auto_alfa" : "qr_scan",
      reason: null,
      recordedAt,
      recordedBy: "staff-duty",
      recordedByName: "Budi Piket",
      updatedAt: recordedAt,
      updatedBy: "staff-duty",
    };
  }

  async function makeAdminHeaders(): Promise<Record<string, string>> {
    const staff: StoredStaffDoc = {
      uid: "staff-admin",
      name: "Admin Uji",
      username: "admin.uji",
      allowedGoogleEmail: null,
      hasPassword: true,
      roles: ["admin"],
      active: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    };
    putDoc("staff/staff-admin", staff as unknown as Record<string, unknown>);
    const csrf = "csrf-admin";
    const { token } = await createSessionToken(SESSION_SECRET, staff.uid, csrf);
    return {
      Origin: ORIGIN,
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
    };
  }

  function installFetch(
    opts?: Pick<Parameters<typeof createLimitedFirestoreFetch>[0], "onBeforeCommit">,
  ): LimitedFirestoreFetchHandle {
    const handle = createLimitedFirestoreFetch({
      projectId: PROJECT_ID,
      docs,
      maxCalls: 50,
      ...opts,
    });
    vi.stubGlobal("fetch", handle.fetchFn);
    return handle;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Wednesday 2026-12-23 at 10:00 WIB (03:00 UTC) — after 08:00 closeScanTime
    vi.setSystemTime(new Date("2026-12-23T03:00:00.000Z"));
    clearGoogleTokenCache();
    docs = new Map();
    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    serviceAccountJson = JSON.stringify({
      type: "service_account",
      project_id: PROJECT_ID,
      client_email: "svc@prima-prb-budget.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    });
    env = {
      FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;
    seedBaseSchool();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    clearGoogleTokenCache();
  });

  it("serves a full-semester 1-class recap under 50 calls, keeps transfers, and reads zero entries outside the class", async () => {
    const allDates = listDateKeysInclusive("2026-07-01", "2026-12-23");
    const openDays = allDates.filter((d) => dateKeyToWeekday(d) !== "sun");
    expect(openDays.length).toBeGreaterThanOrEqual(150);

    const students7b: Array<{ id: string; nisn: string; name: string }> = [];
    for (let i = 1; i <= 30; i += 1) {
      const id = `stu-7b-${String(i).padStart(2, "0")}`;
      const nisn = `00710000${String(i).padStart(2, "0")}`;
      const name = `Siswa 7B ${String(i).padStart(2, "0")}`;
      seedStudent(id, nisn, name, "2026-2027_7b", "7B");
      students7b.push({ id, nisn, name });
    }
    const outsideIds = new Set<string>();
    for (let i = 1; i <= 60; i += 1) {
      const is7a = i <= 30;
      const id = is7a
        ? `stu-7a-${String(i).padStart(2, "0")}`
        : `stu-8a-${String(i - 30).padStart(2, "0")}`;
      const nisn = is7a
        ? `00720000${String(i).padStart(2, "0")}`
        : `00810000${String(i - 30).padStart(2, "0")}`;
      seedStudent(
        id,
        nisn,
        `Siswa Luar ${i}`,
        is7a ? "2026-2027_7a" : "2026-2027_8a",
        is7a ? "7A" : "8A",
      );
      outsideIds.add(id);
    }

    const transferDate = openDays[20] ?? "2026-07-24";
    for (const dateKey of openDays) {
      for (const stu of students7b) {
        const isTransferBefore = stu.id === "stu-7b-01" && dateKey < transferDate;
        putDoc(
          `attendanceDays/${dateKey}/entries/${stu.id}`,
          makeEntry(
            dateKey,
            stu.id,
            stu.nisn,
            stu.name,
            isTransferBefore ? "2026-2027_7a" : "2026-2027_7b",
            isTransferBefore ? "7A" : "7B",
            stu.id === "stu-7b-01" && dateKey === openDays[0] ? "late" : "present",
          ),
        );
      }
      // Outside-class entries that must never be read
      putDoc(
        `attendanceDays/${dateKey}/entries/stu-7a-01`,
        makeEntry(
          dateKey,
          "stu-7a-01",
          "0072000001",
          "Siswa Luar 1",
          "2026-2027_7a",
          "7A",
          "present",
        ),
      );
      putDoc(
        `attendanceDays/${dateKey}/entries/stu-8a-01`,
        makeEntry(
          dateKey,
          "stu-8a-01",
          "0081000001",
          "Siswa Luar 31",
          "2026-2027_8a",
          "8A",
          "present",
        ),
      );
    }

    const headers = await makeAdminHeaders();
    const fetchHandle = installFetch();
    const res = await app.request(
      `${ORIGIN}/api/reports/semester-recap?schoolYearId=2026-2027&semester=odd&classId=2026-2027_7b`,
      { headers },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as SemesterRecapResponse;
    const calls = fetchHandle.getCallCount();
    const readPaths = fetchHandle.getReadPaths();
    const entryReadPaths = readPaths.filter((p) => p.includes("/entries/"));
    const outsideEntryReads = entryReadPaths.filter((p) => {
      const studentId = p.split("/").pop() ?? "";
      return outsideIds.has(studentId);
    });

    console.log(
      `[PR B measure] semester recap (30x${openDays.length} open days): calls=${calls}, readDocs=${fetchHandle.getReadDocCount()}, outsideReads=${outsideEntryReads.length}`,
    );

    expect(calls).toBeLessThan(50);
    expect(outsideEntryReads).toHaveLength(0);
    expect(body.rows).toHaveLength(30);
    const transferredRow = body.rows.find((r) => r.studentId === "stu-7b-01");
    expect(transferredRow?.previousClassNames).toEqual(["7A"]);
    expect(transferredRow?.present).toBe(openDays.length - 1);
    expect(transferredRow?.late).toBe(1);
    expect(body.totals.effectiveSchoolDays).toBe(30 * openDays.length);
  });

  it("serves a 185-day student history under 50 calls with exact totals", async () => {
    seedStudent("stu-hist-1", "0099000001", "Rani Histori", "2026-2027_7b", "7B");
    const fromDate = "2026-06-22";
    const toDate = "2026-12-23";
    const allDates = listDateKeysInclusive(fromDate, toDate);
    expect(allDates).toHaveLength(185);
    const openDays = allDates.filter((d) => dateKeyToWeekday(d) !== "sun");
    for (const dateKey of openDays) {
      if (dateKey >= "2026-07-01") {
        putDoc(
          `attendanceDays/${dateKey}/entries/stu-hist-1`,
          makeEntry(
            dateKey,
            "stu-hist-1",
            "0099000001",
            "Rani Histori",
            "2026-2027_7b",
            "7B",
            "present",
          ),
        );
      }
    }

    const headers = await makeAdminHeaders();
    const fetchHandle = installFetch();
    const res = await app.request(
      `${ORIGIN}/api/reports/student-history/stu-hist-1?fromDate=${fromDate}&toDate=${toDate}`,
      { headers },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as StudentHistoryResponse;
    const calls = fetchHandle.getCallCount();
    console.log(
      `[PR B measure] student history (185 days): calls=${calls}, readDocs=${fetchHandle.getReadDocCount()}`,
    );

    expect(calls).toBeLessThan(50);
    const expectedActiveOpen = openDays.filter((d) => d >= "2026-07-01").length;
    expect(body.totals.present).toBe(expectedActiveOpen);
    expect(body.totals.effectiveSchoolDays).toBe(expectedActiveOpen);
  });

  it("finalizes 200 unrecorded students in batches under 50 calls and re-runs idempotently", async () => {
    for (let i = 1; i <= 200; i += 1) {
      seedStudent(
        `stu-fin-${String(i).padStart(3, "0")}`,
        `0095000${String(i).padStart(3, "0")}`,
        `Siswa Fin ${i}`,
        "2026-2027_7a",
        "7A",
      );
    }

    const fetchHandle = installFetch();
    const firestore = createFirestoreClient({
      projectId: PROJECT_ID,
      serviceAccount: JSON.parse(serviceAccountJson),
      fetchFn: fetchHandle.fetchFn,
    });

    const first = await runArrivalCloseFinalizer({
      firestore,
      now: new Date("2026-12-23T03:00:00.000Z"),
    });
    const firstCalls = fetchHandle.getCallCount();
    console.log(`[PR B measure] finalizer 200 students: firstCalls=${firstCalls}`);

    expect(firstCalls).toBeLessThan(50);
    expect(first).toEqual({ finalized: true, autoAlfaWritten: 200, leaveWritten: 0 });
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-12-23/entries/stu-fin-005")?.source,
    ).toBe("auto_alfa");

    fetchHandle.resetCallCount();
    const second = await runArrivalCloseFinalizer({
      firestore,
      now: new Date("2026-12-23T03:05:00.000Z"),
    });
    const secondCalls = fetchHandle.getCallCount();
    console.log(`[PR B measure] finalizer 200 students rerun: secondCalls=${secondCalls}`);

    expect(secondCalls).toBeLessThan(50);
    expect(second).toEqual({ finalized: true, autoAlfaWritten: 0, leaveWritten: 0 });
  });

  it("lets a concurrent QR scan win over auto_alfa on commit 409 retry and matches summary", async () => {
    for (let i = 1; i <= 200; i += 1) {
      seedStudent(
        `stu-race-${String(i).padStart(3, "0")}`,
        `0096000${String(i).padStart(3, "0")}`,
        `Siswa Race ${i}`,
        "2026-2027_7a",
        "7A",
      );
    }

    let injected = false;
    const fetchHandle = installFetch({
      onBeforeCommit: () => {
        if (injected) {
          return;
        }
        injected = true;
        putDoc(
          "attendanceDays/2026-12-23/entries/stu-race-005",
          makeEntry(
            "2026-12-23",
            "stu-race-005",
            "0096000005",
            "Siswa Race 5",
            "2026-2027_7a",
            "7A",
            "present",
          ),
        );
      },
    });
    const firestore = createFirestoreClient({
      projectId: PROJECT_ID,
      serviceAccount: JSON.parse(serviceAccountJson),
      fetchFn: fetchHandle.fetchFn,
    });

    const result = await runArrivalCloseFinalizer({
      firestore,
      now: new Date("2026-12-23T03:00:00.000Z"),
    });
    const calls = fetchHandle.getCallCount();
    console.log(`[PR B measure] finalizer 200 students + concurrent scan race: calls=${calls}`);

    expect(calls).toBeLessThan(50);
    expect(result).toEqual({ finalized: true, autoAlfaWritten: 199, leaveWritten: 0 });
    expect(
      readDoc<AttendanceEntryRecord>("attendanceDays/2026-12-23/entries/stu-race-005"),
    ).toMatchObject({ status: "present", source: "qr_scan" });

    const summary = readDoc<DailyAttendanceSummaryDoc>("attendanceSummaries/2026-12-23");
    const class7a = summary?.classes.find((c) => c.classId === "2026-2027_7a");
    expect(class7a?.present).toBe(1);
    expect(class7a?.absent).toBe(199);
    expect(summary?.isFinal).toBe(true);
    expect(addUtcDays("2026-12-23", 0)).toBe("2026-12-23");
  });
});
