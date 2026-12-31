import { Hono } from "hono";
import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import { STAFF_ROLES, type StaffRole } from "../../shared/domain.ts";
import type { LeaveRequestRecord } from "../../shared/leaves.ts";
import { DEFAULT_WEEKLY_SCHEDULE_DAYS } from "../../shared/schedule.ts";
import { DEFAULT_SCHOOL_SETTINGS, type SchoolSettings } from "../../shared/schemas.ts";
import type { ClassRecord, StudentRecord } from "../../shared/students.ts";
import {
  DEFAULT_WA_TEMPLATES,
  makeWaHoldDocId,
  makeWaIdempotencyKey,
  makeWaOutboxDocId,
  maskWhatsappPhone,
  WA_OUTBOX_MAX_PER_TICK,
  type WaHoldRecord,
  type WaHoldReleaseResponse,
  type WaHoldTodayResponse,
  type WaOutboxListResponse,
  type WaOutboxRecord,
  type WaSettings,
  type WaTemplateRecord,
} from "../../shared/whatsapp.ts";
import type { StoredStaffDoc, WorkerAppEnv } from "../lib/auth.ts";
import type { WorkerEnvInput } from "../lib/env.ts";
import {
  clearGoogleTokenCache,
  createFirestoreClient,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreClient,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { FONNTE_SEND_URL, sanitizeFonnteError, sendFonnteMessage } from "../lib/fonnte.ts";
import { resetAllLoginRateLimits } from "../lib/rate-limit.ts";
import { CSRF_HEADER_NAME, createSessionToken, SESSION_COOKIE_NAME } from "../lib/session.ts";
import {
  dispatchPendingWaOutbox,
  enqueueArrivalWaNotice,
  enqueueLeaveApprovedWaNotice,
  evaluateAndQueueAbsentNotices,
} from "../lib/whatsapp-store.ts";
import { adminWhatsappRoutes, waHoldRoutes } from "../routes/whatsapp.ts";

interface MockDoc {
  fields: Record<string, FirestoreValue>;
}

const FORBIDDEN_STAFF_WORDS =
  /\b(token|terkonfigurasi|cloudflare|worker|firestore|database|csrf|origin|cursor)\b/i;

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

describe("Fonnte client (ADP-P7)", () => {
  const TEST_TOKEN = "fn-secret-test-99887766";
  const TEST_PHONE = "6281234567890";
  const MASKED_PHONE = maskWhatsappPhone(TEST_PHONE);

  it("scrubs tokens, raw phones, and truncates safely", () => {
    const raw = `Error with ${TEST_TOKEN} Bearer abc.def.ghi to ${TEST_PHONE} and 081234567890 and +6281234567890 ${"x".repeat(400)}`;
    const sanitized = sanitizeFonnteError(raw, { apiToken: TEST_TOKEN, phone: TEST_PHONE });

    expect(sanitized).not.toContain(TEST_TOKEN);
    expect(sanitized).not.toContain("abc.def.ghi");
    expect(sanitized).not.toContain(TEST_PHONE);
    expect(sanitized).not.toContain("081234567890");
    expect(sanitized).toContain(MASKED_PHONE);
    expect(sanitized.length).toBeLessThanOrEqual(240);
  });

  it("sends POST to Fonnte and parses array providerMessageId on success", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(FONNTE_SEND_URL);
      expect(init?.method).toBe("POST");
      expect(init?.headers).toEqual({
        Authorization: TEST_TOKEN,
        "Content-Type": "application/json",
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        target: TEST_PHONE,
        message: "Pesan uji kehadiran",
        countryCode: "62",
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify({ status: true, id: ["msg-1001"] }), { status: 200 });
    });

    const result = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Pesan uji kehadiran",
      fetchFn: fetchSpy,
    });

    expect(result).toEqual({ ok: true, providerMessageId: "msg-1001" });
  });

  it("treats body.status === false as non-retryable by default and scrubs secrets", async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            status: false,
            reason: `invalid target ${TEST_PHONE} token ${TEST_TOKEN} Pesan rahasia`,
          }),
          { status: 200 },
        ),
    );

    const result = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Pesan rahasia",
      fetchFn: fetchSpy,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(false);
      expect(result.error).not.toContain(TEST_TOKEN);
      expect(result.error).not.toContain(TEST_PHONE);
      expect(result.error).not.toContain("Pesan rahasia");
      expect(result.error).toContain(MASKED_PHONE);
    }
  });

  it("classifies HTTP 500 and 429 as retryable, HTTP 400 as non-retryable", async () => {
    const r500 = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Halo",
      fetchFn: vi.fn(
        async () => new Response(JSON.stringify({ reason: "server busy" }), { status: 500 }),
      ),
    });
    expect(r500.ok).toBe(false);
    if (!r500.ok) {
      expect(r500.retryable).toBe(true);
    }

    const r429 = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Halo",
      fetchFn: vi.fn(
        async () => new Response(JSON.stringify({ reason: "rate limit" }), { status: 429 }),
      ),
    });
    expect(r429.ok).toBe(false);
    if (!r429.ok) {
      expect(r429.retryable).toBe(true);
    }

    const r400 = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Halo",
      fetchFn: vi.fn(
        async () => new Response(JSON.stringify({ reason: "bad request" }), { status: 400 }),
      ),
    });
    expect(r400.ok).toBe(false);
    if (!r400.ok) {
      expect(r400.retryable).toBe(false);
    }
  });

  it("classifies timeout/abort errors as uncertain and non-retryable without exposing secrets", async () => {
    const abortErr = new DOMException("The operation was aborted", "TimeoutError");
    const result = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Halo",
      fetchFn: vi.fn(async () => {
        throw abortErr;
      }),
    });

    expect(result).toEqual({
      ok: false,
      error: "Batas waktu tunggu layanan WhatsApp habis. Status pengiriman belum pasti.",
      retryable: false,
      uncertain: true,
    });
  });

  it("classifies body.status === false with transient wording as retryable", async () => {
    const result = await sendFonnteMessage({
      apiToken: TEST_TOKEN,
      recipientPhone: TEST_PHONE,
      messageBody: "Halo",
      fetchFn: vi.fn(
        async () =>
          new Response(JSON.stringify({ status: false, reason: "temporary server overload" }), {
            status: 200,
          }),
      ),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.retryable).toBe(true);
    }
  });
});

describe("WhatsApp routes, enqueue helpers, absent-notice guards & dispatcher (ADP-P7)", () => {
  const PROJECT_ID = "prima-wa-test";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const FONNTE_TOKEN = "fn-super-secret-token-value-12345";
  const ORIGIN = "https://absensi.contoh.sch.id";

  // Wednesday 2026-08-19 08:30 WIB (closeScanTime 08:00, delay 60m -> threshold 09:00 WIB)
  const FIXED_BEFORE_DELAY = new Date("2026-08-19T01:30:00.000Z");
  // Wednesday 2026-08-19 09:05 WIB (after close 08:00 + delay 60m)
  const FIXED_AFTER_DELAY = new Date("2026-08-19T02:05:00.000Z");
  // Wednesday 2026-08-19 23:55 WIB (retry +10m crosses midnight into 2026-08-20)
  const FIXED_LATE_NIGHT = new Date("2026-08-19T16:55:00.000Z");

  let docs: Map<string, MockDoc>;
  let env: WorkerEnvInput;
  let testApp: Hono<WorkerAppEnv>;
  let firestore: FirestoreClient;
  let fonnteRequests: Array<{ url: string; body: Record<string, unknown>; auth: string }>;
  let fonnteHandler: (reqBody: Record<string, unknown>) => Promise<Response> | Response;
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let firestoreRequestCount: number;
  let recordedQueries: StructuredQuery[];
  let failOutboxResultPatch: boolean;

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
    const nowIso = FIXED_AFTER_DELAY.toISOString();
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

  function seedStudent(
    partial: Partial<StudentRecord> & { id: string; nisn: string; name: string },
  ): StudentRecord {
    const nowIso = "2026-07-13T00:00:00.000Z";
    const student: StudentRecord = {
      nis: "1001",
      nameLower: partial.name.toLowerCase(),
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
      ...partial,
    };
    putDoc(`students/${student.id}`, student as unknown as Record<string, unknown>);
    return student;
  }

  function seedArrival(
    student: StudentRecord,
    dateKey = "2026-08-19",
    status: "present" | "late" = "present",
  ): AttendanceEntryRecord {
    const entry: AttendanceEntryRecord = {
      id: student.id,
      dateKey,
      studentId: student.id,
      nisn: student.nisn,
      studentName: student.name,
      classId: student.classId,
      className: student.className,
      academicYear: student.academicYear,
      status,
      arrivalTime: status === "late" ? "07:10" : "06:45",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-18T23:45:00.000Z",
      recordedBy: "staff-piket",
      recordedByName: "Guru Piket",
      updatedAt: "2026-08-18T23:45:00.000Z",
      updatedBy: "staff-piket",
      scanEvent: {
        arrivalTime: status === "late" ? "07:10" : "06:45",
        serverReceivedAt: "2026-08-18T23:45:00.000Z",
        actorUid: "staff-piket",
        actorName: "Guru Piket",
      },
    };
    putDoc(
      `attendanceDays/${dateKey}/entries/${student.id}`,
      entry as unknown as Record<string, unknown>,
    );
    return entry;
  }

  function seedOutboxItem(override: Partial<WaOutboxRecord> & { id: string }): WaOutboxRecord {
    const item: WaOutboxRecord = {
      idempotencyKey: `scan_masuk:${override.id}:2026-08-19`,
      studentId: "stu-1",
      studentName: "Aisyah Putri",
      className: "7A",
      dateKey: "2026-08-19",
      eventType: "scan_masuk",
      sourceType: "qr_scan",
      sourceId: `2026-08-19:${override.id}`,
      recipientPhone: "6281234567890",
      messageBody: "Pesan hadir Aisyah Putri",
      status: "pending",
      attempts: 0,
      nextAttemptAt: FIXED_AFTER_DELAY.toISOString(),
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: "2026-08-19T01:00:00.000Z",
      updatedAt: "2026-08-19T01:00:00.000Z",
      ...override,
    };
    putDoc(`waOutbox/${item.id}`, item as unknown as Record<string, unknown>);
    return item;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_AFTER_DELAY);
    resetAllLoginRateLimits();
    clearGoogleTokenCache();

    docs = new Map();
    fonnteRequests = [];
    firestoreRequestCount = 0;
    recordedQueries = [];
    failOutboxResultPatch = false;
    fonnteHandler = () =>
      new Response(JSON.stringify({ status: true, id: ["fn-msg-1"] }), { status: 200 });

    consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const nowIso = "2026-07-13T00:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      activeSchoolYearId: "2026-2027",
      waEnabled: false,
      waDelayMinutes: 60,
      waArrivalFloorPercent: 50,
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
      note: "Jadwal normal",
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

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const serviceAccount = {
      type: "service_account" as const,
      project_id: PROJECT_ID,
      client_email: "svc@prima-wa-test.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    };

    env = {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
      FONNTE_API_TOKEN: FONNTE_TOKEN,
    };

    firestore = createFirestoreClient({
      projectId: PROJECT_ID,
      serviceAccount,
    });

    testApp = new Hono<WorkerAppEnv>()
      .basePath("/api")
      .route("/admin/wa", adminWhatsappRoutes)
      .route("/wa", waHoldRoutes);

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

        if (url.hostname === "api.fonnte.com") {
          const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          const headers = init?.headers as Record<string, string> | undefined;
          fonnteRequests.push({
            url: url.toString(),
            body: parsedBody,
            auth: headers?.Authorization ?? "",
          });
          return fonnteHandler(parsedBody);
        }

        if (url.hostname === "firestore.googleapis.com") {
          firestoreRequestCount += 1;
          const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));

          if (decodedPath.endsWith(":beginTransaction")) {
            return new Response(JSON.stringify({ transaction: `tx-${Math.random()}` }), {
              status: 200,
            });
          }
          if (decodedPath.endsWith(":rollback")) {
            return new Response("{}", { status: 200 });
          }
          if (decodedPath.endsWith(":batchGet")) {
            const body = JSON.parse(String(init?.body ?? "{}")) as { documents?: string[] };
            const results = (body.documents ?? []).map((fullName) => {
              const rel = fullName.slice(dbPrefix.length);
              const existing = docs.get(rel);
              if (existing) {
                return {
                  found: {
                    name: fullName,
                    fields: existing.fields,
                    updateTime: FIXED_AFTER_DELAY.toISOString(),
                  },
                };
              }
              return { missing: fullName };
            });
            return new Response(JSON.stringify(results), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (decodedPath.endsWith(":commit")) {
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
                    JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }),
                    { status: 404 },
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
            recordedQueries.push(structuredQuery);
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
            return new Response(JSON.stringify(results), { status: 200 });
          }

          if (!decodedPath.startsWith(dbPrefix)) {
            return new Response(JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }), {
              status: 404,
            });
          }
          const relPath = decodedPath.slice(dbPrefix.length);

          if (method === "GET") {
            const doc = docs.get(relPath);
            if (!doc) {
              return new Response(JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }), {
                status: 404,
              });
            }
            return new Response(
              JSON.stringify({ name: `${dbPrefix}${relPath}`, fields: doc.fields }),
              { status: 200 },
            );
          }

          if (method === "PATCH") {
            if (failOutboxResultPatch && relPath.startsWith("waOutbox/")) {
              return new Response(JSON.stringify({ error: { status: "INTERNAL" } }), {
                status: 500,
              });
            }
            const exists = docs.has(relPath);
            const currentExistsParam = url.searchParams.get("currentDocument.exists");
            if (currentExistsParam === "false" && exists) {
              return new Response(
                JSON.stringify({ error: { code: 409, status: "ALREADY_EXISTS" } }),
                { status: 409 },
              );
            }
            if (currentExistsParam === "true" && !exists) {
              return new Response(JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }), {
                status: 404,
              });
            }
            const payload = JSON.parse(String(init?.body ?? "{}")) as {
              fields?: Record<string, FirestoreValue>;
            };
            const fieldPaths = url.searchParams.getAll("updateMask.fieldPaths");
            if (fieldPaths.length > 0) {
              const existing = docs.get(relPath)?.fields ?? {};
              const nextFields = { ...existing };
              for (const fieldPath of fieldPaths) {
                if (payload.fields && payload.fields[fieldPath] !== undefined) {
                  nextFields[fieldPath] = payload.fields[fieldPath];
                }
              }
              docs.set(relPath, { fields: nextFields });
            } else {
              docs.set(relPath, { fields: payload.fields ?? {} });
            }
            return new Response(
              JSON.stringify({
                name: `${dbPrefix}${relPath}`,
                fields: docs.get(relPath)?.fields ?? {},
              }),
              { status: 200 },
            );
          }

          if (method === "DELETE") {
            docs.delete(relPath);
            return new Response("{}", { status: 200 });
          }
        }

        throw new Error(`Unexpected fetch: ${method} ${url.toString()}`);
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function expectNoSecretLeak(text: string): void {
    expect(text).not.toContain(FONNTE_TOKEN);
  }

  function expectNoConsoleSecretLeak(): void {
    const allLogs = [
      ...consoleWarnSpy.mock.calls,
      ...consoleLogSpy.mock.calls,
      ...consoleErrorSpy.mock.calls,
    ]
      .flat()
      .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      .join("\n");
    expect(allLogs).not.toContain(FONNTE_TOKEN);
    expect(allLogs).not.toContain("6281234567890");
  }

  describe("RBAC, CSRF, settings, templates, test send & outbox endpoints", () => {
    it("enforces admin-only access on /api/admin/wa/* and admin/duty_teacher on /api/wa/holds/* across all 7 roles", async () => {
      for (const role of STAFF_ROLES) {
        const headers = await makeStaffHeaders({
          uid: `staff-${role}`,
          name: `Staf ${role}`,
          username: `user_${role}`,
          roles: [role],
        });

        const adminRes = await testApp.request(`${ORIGIN}/api/admin/wa/settings`, { headers }, env);
        expect(adminRes.status, `admin settings for role ${role}`).toBe(
          role === "admin" ? 200 : 403,
        );

        const holdRes = await testApp.request(`${ORIGIN}/api/wa/holds/today`, { headers }, env);
        expect(holdRes.status, `wa holds today for role ${role}`).toBe(
          role === "admin" || role === "duty_teacher" ? 200 : 403,
        );
      }
    });

    it("rejects mutating requests without valid CSRF header", async () => {
      const headers = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });
      const noCsrfHeaders = { ...headers };
      delete noCsrfHeaders[CSRF_HEADER_NAME];

      const res = await testApp.request(
        `${ORIGIN}/api/admin/wa/settings`,
        {
          method: "PUT",
          headers: noCsrfHeaders,
          body: JSON.stringify({
            waEnabled: false,
            waDelayMinutes: 60,
            waArrivalFloorPercent: 50,
          }),
        },
        env,
      );
      expect(res.status).toBe(403);
    });

    it("blocks enabling WA and sending test message with 422 when FONNTE_API_TOKEN is missing", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });
      const envNoToken: WorkerEnvInput = { ...env, FONNTE_API_TOKEN: undefined };

      const getRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/settings`,
        { headers: adminHeaders },
        envNoToken,
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { settings: WaSettings };
      expect(getBody.settings.hasFonnteToken).toBe(false);

      const putRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/settings`,
        {
          method: "PUT",
          headers: adminHeaders,
          body: JSON.stringify({
            waEnabled: true,
            waDelayMinutes: 45,
            waArrivalFloorPercent: 60,
          }),
        },
        envNoToken,
      );
      expect(putRes.status).toBe(422);
      const putErr = (await putRes.json()) as { message: string };
      expect(putErr.message).not.toMatch(FORBIDDEN_STAFF_WORDS);

      const testRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/test`,
        {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ phone: "081234567890", eventType: "scan_masuk" }),
        },
        envNoToken,
      );
      expect(testRes.status).toBe(422);
      const testErr = (await testRes.json()) as { message: string };
      expect(testErr.message).not.toMatch(FORBIDDEN_STAFF_WORDS);
    });

    it("updates WA settings preserving other school settings and never leaks token", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });

      const res = await testApp.request(
        `${ORIGIN}/api/admin/wa/settings`,
        {
          method: "PUT",
          headers: adminHeaders,
          body: JSON.stringify({
            waEnabled: true,
            waDelayMinutes: 45,
            waArrivalFloorPercent: 65,
          }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      expectNoSecretLeak(raw);
      const parsed = JSON.parse(raw) as { settings: WaSettings };
      expect(parsed.settings).toEqual({
        waEnabled: true,
        waDelayMinutes: 45,
        waArrivalFloorPercent: 65,
        hasFonnteToken: true,
      });

      const stored = readDoc<SchoolSettings>("settings/school");
      expect(stored?.schoolName).toBe("SMP Negeri 1 Dawe Kudus");
      expect(stored?.academicYear).toBe("2026/2027");
      expect(stored?.waEnabled).toBe(true);
      expect(JSON.stringify(stored)).not.toContain(FONNTE_TOKEN);

      const logs = listDocsWithPrefix<{ action: string }>("activityLogs/");
      expect(logs.some((log) => log.action === "wa_settings_updated")).toBe(true);
    });

    it("lists default templates, updates template, and logs without message body", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });

      const listRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/templates`,
        { headers: adminHeaders },
        env,
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { templates: WaTemplateRecord[] };
      expect(listBody.templates.map((t) => t.eventType)).toEqual([
        "scan_masuk",
        "terlambat",
        "tidak_hadir",
        "izin",
      ]);
      expect(listBody.templates[0]?.body).toBe(DEFAULT_WA_TEMPLATES.scan_masuk.body);

      const customBody = "Halo wali {nama} ({kelas}), siswa hadir di {sekolah} pukul {jam} WIB.";
      const putRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/templates/scan_masuk`,
        {
          method: "PUT",
          headers: adminHeaders,
          body: JSON.stringify({ enabled: true, body: customBody }),
        },
        env,
      );
      expect(putRes.status).toBe(200);
      const putBody = (await putRes.json()) as { template: WaTemplateRecord };
      expect(putBody.template.body).toBe(customBody);

      const logs = listDocsWithPrefix<{ action: string; metadata: Record<string, unknown> }>(
        "activityLogs/",
      );
      const templateLog = logs.find((log) => log.action === "wa_template_updated");
      expect(templateLog).toBeDefined();
      expect(JSON.stringify(templateLog?.metadata)).not.toContain(customBody);
    });

    it("sends test message with masked phone in response/log and scrubs provider errors", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });

      const res = await testApp.request(
        `${ORIGIN}/api/admin/wa/test`,
        {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ phone: "081234567890", eventType: "terlambat" }),
        },
        env,
      );
      expect(res.status).toBe(200);
      const raw = await res.text();
      expectNoSecretLeak(raw);
      expect(raw).not.toContain("6281234567890");
      expect(JSON.parse(raw)).toEqual({
        maskedPhone: "628****7890",
        providerMessageId: "fn-msg-1",
      });
      expect(fonnteRequests[0]?.auth).toBe(FONNTE_TOKEN);
      expect(String(fonnteRequests[0]?.body.message)).toContain("Aisyah Putri Ramadhani");

      const logs = listDocsWithPrefix<{ action: string; metadata: Record<string, unknown> }>(
        "activityLogs/",
      );
      const testLog = logs.find((log) => log.action === "wa_test_sent");
      expect(testLog?.metadata.maskedPhone).toBe("628****7890");
      expect(JSON.stringify(testLog?.metadata)).not.toContain("6281234567890");
      expect(JSON.stringify(testLog?.metadata)).not.toContain("Aisyah Putri Ramadhani");
      expectNoConsoleSecretLeak();

      fonnteHandler = () =>
        new Response(JSON.stringify({ status: false, reason: "invalid token" }), { status: 200 });
      const failRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/test`,
        {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ phone: "081234567890", message: "Pesan uji pribadi" }),
        },
        env,
      );
      expect(failRes.status).toBe(502);
      const failBody = (await failRes.json()) as { message: string };
      expect(failBody.message).not.toMatch(FORBIDDEN_STAFF_WORDS);
      expectNoSecretLeak(failBody.message);
    });

    it("lists, filters, paginates outbox, retries same-day failed only, and cancels pending", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Admin Sekolah",
        username: "admin",
        roles: ["admin"],
      });

      seedOutboxItem({
        id: "ob-1",
        status: "pending",
        eventType: "scan_masuk",
        dateKey: "2026-08-19",
        createdAt: "2026-08-19T01:03:00.000Z",
      });
      seedOutboxItem({
        id: "ob-2",
        status: "sent",
        eventType: "scan_masuk",
        dateKey: "2026-08-19",
        createdAt: "2026-08-19T01:02:00.000Z",
      });
      seedStudent({
        id: "stu-1",
        nisn: "0099999991",
        name: "Aisyah Putri",
        parentWhatsapp: "6281234567890",
      });
      seedOutboxItem({
        id: "ob-3",
        status: "failed",
        eventType: "tidak_hadir",
        dateKey: "2026-08-19",
        attempts: 3,
        lastError: "Timeout",
        createdAt: "2026-08-19T01:01:00.000Z",
      });
      seedOutboxItem({
        id: "ob-old",
        status: "failed",
        eventType: "scan_masuk",
        dateKey: "2026-08-18",
        attempts: 3,
        lastError: "Melewati batas hari kejadian.",
        createdAt: "2026-08-18T01:00:00.000Z",
      });

      const page1Res = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox?dateKey=2026-08-19&limit=2`,
        { headers: adminHeaders },
        env,
      );
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as WaOutboxListResponse;
      expect(page1.counts).toEqual({
        pending: 1,
        sending: 0,
        sent: 1,
        failed: 1,
        uncertain: 0,
        cancelled: 0,
      });
      expect(page1.dateKey).toBe("2026-08-19");
      expect(page1.totalCount).toBe(3);
      expect(page1.items.map((i) => i.id)).toEqual(["ob-1", "ob-2"]);
      expect(page1.nextCursor).toBeTruthy();

      const page2Res = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox?dateKey=2026-08-19&limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
        { headers: adminHeaders },
        env,
      );
      const page2 = (await page2Res.json()) as WaOutboxListResponse;
      expect(page2.items.map((i) => i.id)).toEqual(["ob-3"]);
      expect(page2.nextCursor).toBeNull();

      // Prior-day retry blocked with 422
      const oldRetryRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox/ob-old/retry`,
        { method: "POST", headers: adminHeaders },
        env,
      );
      expect(oldRetryRes.status).toBe(422);

      // Same-day failed retry resets status/attempts
      const retryRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox/ob-3/retry`,
        { method: "POST", headers: adminHeaders },
        env,
      );
      expect(retryRes.status).toBe(200);
      const retried = (await retryRes.json()) as { item: WaOutboxRecord };
      expect(retried.item.status).toBe("pending");
      expect(retried.item.attempts).toBe(0);
      expect(retried.item.lastError).toBeNull();

      // Cancel pending item succeeds; cancelling again fails 422
      const cancelRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox/ob-1/cancel`,
        { method: "POST", headers: adminHeaders },
        env,
      );
      expect(cancelRes.status).toBe(200);
      const cancelled = (await cancelRes.json()) as { item: WaOutboxRecord };
      expect(cancelled.item.status).toBe("cancelled");

      const cancelAgain = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox/ob-1/cancel`,
        { method: "POST", headers: adminHeaders },
        env,
      );
      expect(cancelAgain.status).toBe(422);

      const logs = listDocsWithPrefix<{ action: string; metadata: Record<string, unknown> }>(
        "activityLogs/",
      );
      expect(
        logs.some(
          (l) => l.action === "wa_outbox_retried" && l.metadata.maskedPhone === "628****7890",
        ),
      ).toBe(true);
      expect(
        logs.some(
          (l) => l.action === "wa_outbox_cancelled" && l.metadata.maskedPhone === "628****7890",
        ),
      ).toBe(true);
      expect(JSON.stringify(logs)).not.toContain("6281234567890");
    });
  });

  describe("enqueueArrivalWaNotice & enqueueLeaveApprovedWaNotice", () => {
    it("returns immediately with zero Firestore calls when WA disabled or phone missing", async () => {
      const student = seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah Putri",
        parentWhatsapp: "6281234567890",
      });
      const entry = seedArrival(student, "2026-08-19", "present");
      const baseSettings: SchoolSettings = { ...DEFAULT_SCHOOL_SETTINGS, waEnabled: false };

      firestoreRequestCount = 0;
      const disabledRes = await enqueueArrivalWaNotice({
        firestore,
        settings: baseSettings,
        student,
        entry,
        now: FIXED_AFTER_DELAY,
      });
      expect(disabledRes).toEqual({ queued: false });
      expect(firestoreRequestCount).toBe(0);

      const noPhoneRes = await enqueueArrivalWaNotice({
        firestore,
        settings: { ...baseSettings, waEnabled: true },
        student: { ...student, parentWhatsapp: null },
        entry,
        now: FIXED_AFTER_DELAY,
      });
      expect(noPhoneRes).toEqual({ queued: false });
      expect(firestoreRequestCount).toBe(0);

      const leave: LeaveRequestRecord = {
        id: "lv-1",
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        classId: student.classId,
        className: student.className,
        academicYear: student.academicYear,
        type: "sakit",
        status: "approved",
        startDate: "2026-08-19",
        endDate: "2026-08-20",
        description: "Demam tinggi rahasia medis",
        groupId: null,
        attachments: [],
        createdBy: "staff-bk",
        createdByName: "Guru BK",
        createdAt: FIXED_AFTER_DELAY.toISOString(),
        verifiedBy: "staff-bk",
        verifiedByName: "Guru BK",
        verifiedAt: FIXED_AFTER_DELAY.toISOString(),
        decisionNote: null,
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
        history: [],
      };
      const disabledLeaveRes = await enqueueLeaveApprovedWaNotice({
        firestore,
        settings: baseSettings,
        student,
        leave,
        now: FIXED_AFTER_DELAY,
      });
      expect(disabledLeaveRes).toEqual({ queued: false });
      expect(firestoreRequestCount).toBe(0);
    });

    it("falls back to scan_masuk for late when terlambat disabled, deduplicates, and excludes leave description", async () => {
      const student = seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah Putri",
        parentWhatsapp: "6281234567890",
      });
      const entry = seedArrival(student, "2026-08-19", "late");
      const settings: SchoolSettings = { ...DEFAULT_SCHOOL_SETTINGS, waEnabled: true };

      const first = await enqueueArrivalWaNotice({
        firestore,
        settings,
        student,
        entry,
        now: FIXED_AFTER_DELAY,
      });
      expect(first).toEqual({ queued: true, eventType: "scan_masuk" });

      const duplicate = await enqueueArrivalWaNotice({
        firestore,
        settings,
        student,
        entry,
        now: FIXED_AFTER_DELAY,
      });
      expect(duplicate).toEqual({ queued: false });

      putDoc("waTemplates/izin", {
        eventType: "izin",
        enabled: true,
        body: DEFAULT_WA_TEMPLATES.izin.body,
        updatedBy: "staff-admin",
        updatedByName: "Admin",
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
      });
      const leave: LeaveRequestRecord = {
        id: "lv-1",
        studentId: student.id,
        nisn: student.nisn,
        studentName: student.name,
        classId: student.classId,
        className: student.className,
        academicYear: student.academicYear,
        type: "sakit",
        status: "approved",
        startDate: "2026-08-19",
        endDate: "2026-08-20",
        description: "Diagnosis rahasia tidak boleh terkirim",
        groupId: null,
        attachments: [],
        createdBy: "staff-bk",
        createdByName: "Guru BK",
        createdAt: FIXED_AFTER_DELAY.toISOString(),
        verifiedBy: "staff-bk",
        verifiedByName: "Guru BK",
        verifiedAt: FIXED_AFTER_DELAY.toISOString(),
        decisionNote: null,
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
        history: [],
      };
      const leaveQueued = await enqueueLeaveApprovedWaNotice({
        firestore,
        settings,
        student,
        leave,
        now: FIXED_AFTER_DELAY,
      });
      expect(leaveQueued).toEqual({ queued: true });
      const leaveOutbox = readDoc<WaOutboxRecord>(
        `waOutbox/${makeWaOutboxDocId(makeWaIdempotencyKey({ eventType: "izin", leaveId: "lv-1" }))}`,
      );
      expect(leaveOutbox?.messageBody).toContain("Sakit");
      expect(leaveOutbox?.messageBody).not.toContain("Diagnosis rahasia");
      expect(leaveOutbox?.messageBody).not.toContain("http");
    });
  });

  describe("Absent-notice guards & holds (BR-WA-05, BR-WA-06)", () => {
    beforeEach(() => {
      putDoc("settings/school", {
        ...DEFAULT_SCHOOL_SETTINGS,
        schoolName: "SMP Negeri 1 Dawe Kudus",
        academicYear: "2026/2027",
        activeSchoolYearId: "2026-2027",
        waEnabled: true,
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
      });
      putDoc("waTemplates/tidak_hadir", {
        eventType: "tidak_hadir",
        enabled: true,
        body: DEFAULT_WA_TEMPLATES.tidak_hadir.body,
        updatedBy: "staff-admin",
        updatedByName: "Admin",
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
      });
    });

    it("does nothing before closeScanTime + waDelayMinutes", async () => {
      seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah",
        parentWhatsapp: "6281234567890",
      });
      const outcome = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_BEFORE_DELAY,
      });
      expect(outcome).toEqual({ outcome: "before_delay", holdCreated: false, queuedCount: 0 });
      expect(listDocsWithPrefix("waHolds/")).toHaveLength(0);
      expect(listDocsWithPrefix("waOutbox/")).toHaveLength(0);
    });

    it("creates unsynced_scanner hold with zero outbox writes when scanner has pending items", async () => {
      const s1 = seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah",
        parentWhatsapp: "6281234567890",
      });
      seedStudent({
        id: "stu-2",
        nisn: "0091234562",
        name: "Bima",
        parentWhatsapp: "6281234567891",
      });
      seedArrival(s1);
      putDoc("syncSessions/piket_dev1", {
        uid: "staff-piket",
        deviceId: "dev1",
        dateKey: "2026-08-19",
        lastSyncAt: FIXED_AFTER_DELAY.toISOString(),
        pendingCount: 4,
      });

      const outcome = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_AFTER_DELAY,
      });
      expect(outcome).toEqual({
        outcome: "held:unsynced_scanner",
        holdCreated: true,
        queuedCount: 0,
      });
      const hold = readDoc<WaHoldRecord>(`waHolds/${makeWaHoldDocId("2026-08-19")}`);
      expect(hold?.reason).toBe("unsynced_scanner");
      expect(hold?.unsyncedSessions).toBe(1);
      expect(listDocsWithPrefix("waOutbox/")).toHaveLength(0);
    });

    it("creates below_floor hold, releases only still-absent students after late sync, blocks double release, and prevents re-hold after cancel", async () => {
      const dutyHeaders = await makeStaffHeaders({
        uid: "staff-piket",
        name: "Guru Piket",
        username: "piket",
        roles: ["duty_teacher"],
      });

      const s1 = seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah",
        parentWhatsapp: "6281234567890",
      });
      const s2 = seedStudent({
        id: "stu-2",
        nisn: "0091234562",
        name: "Bima",
        parentWhatsapp: "6281234567891",
      });
      seedStudent({
        id: "stu-3",
        nisn: "0091234563",
        name: "Citra",
        parentWhatsapp: "6281234567892",
      });
      seedStudent({ id: "stu-4", nisn: "0091234564", name: "Dimas", parentWhatsapp: null });
      seedArrival(s1); // 1 / 4 = 25% < 50%

      const holdRes = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_AFTER_DELAY,
      });
      expect(holdRes).toEqual({ outcome: "held:below_floor", holdCreated: true, queuedCount: 0 });
      expect(listDocsWithPrefix("waOutbox/")).toHaveLength(0);

      // Late sync arrives for Bima before duty teacher clicks release
      seedArrival(s2);

      const todayRes = await testApp.request(
        `${ORIGIN}/api/wa/holds/today`,
        { headers: dutyHeaders },
        env,
      );
      expect(todayRes.status).toBe(200);
      const todayBody = (await todayRes.json()) as WaHoldTodayResponse;
      expect(todayBody.hold?.status).toBe("held");
      expect(todayBody.hold?.reason).toBe("below_floor");

      const releaseRes = await testApp.request(
        `${ORIGIN}/api/wa/holds/2026-08-19/release`,
        { method: "POST", headers: dutyHeaders },
        env,
      );
      expect(releaseRes.status).toBe(200);
      const released = (await releaseRes.json()) as WaHoldReleaseResponse;
      expect(released.queuedCount).toBe(1); // Only Citra (Dimas has no phone)
      expect(released.skippedNoPhoneCount).toBe(1);
      expect(released.hold.status).toBe("released");

      const outbox = listDocsWithPrefix<WaOutboxRecord>("waOutbox/");
      expect(outbox).toHaveLength(1);
      expect(outbox[0]?.studentId).toBe("stu-3");
      expect(outbox[0]?.sourceType).toBe("hold_release");

      // Double release rejected with 409
      const doubleRelease = await testApp.request(
        `${ORIGIN}/api/wa/holds/2026-08-19/release`,
        { method: "POST", headers: dutyHeaders },
        env,
      );
      expect(doubleRelease.status).toBe(409);

      // Subsequent cron tick does not re-hold or re-queue
      const repeat = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_AFTER_DELAY,
      });
      expect(repeat).toEqual({ outcome: "hold_exists", holdCreated: false, queuedCount: 0 });

      // Test cancel prevents future re-hold
      putDoc(`waHolds/${makeWaHoldDocId("2026-08-19")}`, {
        id: makeWaHoldDocId("2026-08-19"),
        dateKey: "2026-08-19",
        eventType: "tidak_hadir",
        reason: "below_floor",
        recordedPercent: 25,
        recordedArrivals: 1,
        requiredStudents: 4,
        unsyncedSessions: 0,
        floorPercent: 50,
        status: "held",
        decidedBy: null,
        decidedByName: null,
        decidedAt: null,
        queuedCount: null,
        createdAt: FIXED_AFTER_DELAY.toISOString(),
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
      });
      const cancelRes = await testApp.request(
        `${ORIGIN}/api/wa/holds/2026-08-19/cancel`,
        { method: "POST", headers: dutyHeaders },
        env,
      );
      expect(cancelRes.status).toBe(200);
      const afterCancel = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_AFTER_DELAY,
      });
      expect(afterCancel).toEqual({ outcome: "hold_exists", holdCreated: false, queuedCount: 0 });
    });

    it("queues only absent required students with valid phone when >= 50% floor, excluding holidays, approved leaves, inactive, and arrived", async () => {
      const sArrived = seedStudent({
        id: "stu-1",
        nisn: "0091234561",
        name: "Aisyah",
        parentWhatsapp: "6281234567890",
      });
      const sArrived2 = seedStudent({
        id: "stu-2",
        nisn: "0091234562",
        name: "Bima",
        parentWhatsapp: "6281234567891",
      });
      seedStudent({
        id: "stu-3",
        nisn: "0091234563",
        name: "Citra",
        parentWhatsapp: "6281234567892",
      });
      seedStudent({ id: "stu-4", nisn: "0091234564", name: "Dimas", parentWhatsapp: null });
      seedStudent({
        id: "stu-leave",
        nisn: "0091234565",
        name: "Eka",
        parentWhatsapp: "6281234567895",
      });
      seedStudent({
        id: "stu-holiday",
        nisn: "0091234566",
        name: "Fajar",
        classId: "2026-2027_8a",
        className: "8A",
        parentWhatsapp: "6281234567896",
      });
      seedStudent({
        id: "stu-inactive",
        nisn: "0091234567",
        name: "Gina",
        active: false,
        parentWhatsapp: "6281234567897",
      });

      seedArrival(sArrived);
      seedArrival(sArrived2);
      putDoc("leaveRequests/lv-eka", {
        id: "lv-eka",
        studentId: "stu-leave",
        nisn: "0091234565",
        studentName: "Eka",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        type: "izin",
        status: "approved",
        startDate: "2026-08-19",
        endDate: "2026-08-19",
        description: "Acara keluarga",
        groupId: null,
        attachments: [],
        createdBy: "staff-bk",
        createdByName: "Guru BK",
        createdAt: FIXED_AFTER_DELAY.toISOString(),
        verifiedBy: "staff-bk",
        verifiedByName: "Guru BK",
        verifiedAt: FIXED_AFTER_DELAY.toISOString(),
        decisionNote: null,
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
        history: [],
      });
      putDoc("schoolDays/2026-08-19", {
        date: "2026-08-19",
        name: "Kegiatan Kelas 8",
        type: "open",
        kind: "school",
        source: "manual",
        groupId: null,
        scopedHolidays: [
          {
            id: "sh-8a",
            name: "Kunjungan industri",
            kind: "school",
            scope: "class",
            classIds: ["2026-2027_8a"],
            classNames: ["8A"],
          },
        ],
        updatedAt: FIXED_AFTER_DELAY.toISOString(),
        updatedBy: "staff-admin",
      });

      const result = await evaluateAndQueueAbsentNotices({
        firestore,
        now: FIXED_AFTER_DELAY,
      });
      expect(result).toEqual({ outcome: "allow", holdCreated: false, queuedCount: 1 });
      const outbox = listDocsWithPrefix<WaOutboxRecord>("waOutbox/");
      expect(outbox).toHaveLength(1);
      expect(outbox[0]?.studentId).toBe("stu-3");
      expect(outbox[0]?.eventType).toBe("tidak_hadir");
      expect(outbox[0]?.sourceType).toBe("auto_alfa");
    });
  });

  describe("Dispatcher (BR-WA-07)", () => {
    beforeEach(() => {
      putDoc("settings/school", {
        ...DEFAULT_SCHOOL_SETTINGS,
        waEnabled: true,
      });
    });

    it("caps sending at WA_OUTBOX_MAX_PER_TICK items per tick and expires prior-day pending items without calling Fonnte", async () => {
      seedOutboxItem({ id: "old-1", dateKey: "2026-08-18", createdAt: "2026-08-18T00:00:00.000Z" });
      for (let i = 0; i < WA_OUTBOX_MAX_PER_TICK + 5; i += 1) {
        const padded = String(i).padStart(2, "0");
        seedOutboxItem({
          id: `today-${padded}`,
          dateKey: "2026-08-19",
          createdAt: `2026-08-19T00:${padded}:00.000Z`,
        });
      }

      const summary = await dispatchPendingWaOutbox({
        firestore,
        env,
        now: FIXED_AFTER_DELAY,
      });
      expect(summary).toEqual({
        processed: WA_OUTBOX_MAX_PER_TICK,
        sent: WA_OUTBOX_MAX_PER_TICK,
        retried: 0,
        failed: 0,
        uncertain: 0,
        cancelled: 0,
        expired: 1,
      });
      expect(fonnteRequests).toHaveLength(WA_OUTBOX_MAX_PER_TICK);
      expect(readDoc<WaOutboxRecord>("waOutbox/old-1")?.status).toBe("failed");
      expect(readDoc<WaOutboxRecord>("waOutbox/old-1")?.lastError).toBe(
        "Melewati batas hari kejadian.",
      );
      expect(readDoc<WaOutboxRecord>("waOutbox/today-00")?.status).toBe("sent");
      expect(readDoc<WaOutboxRecord>(`waOutbox/today-0${WA_OUTBOX_MAX_PER_TICK + 4}`)?.status).toBe(
        "pending",
      );
    });

    it("applies 2m -> 10m retry backoff, marks failed on attempt 3, and fails cross-midnight retries", async () => {
      fonnteHandler = () => new Response(JSON.stringify({ reason: "busy" }), { status: 500 });
      seedOutboxItem({
        id: "retry-item",
        dateKey: "2026-08-19",
        attempts: 0,
        nextAttemptAt: FIXED_AFTER_DELAY.toISOString(),
      });

      // Attempt 1 -> +2 minutes
      const tick1 = await dispatchPendingWaOutbox({ firestore, env, now: FIXED_AFTER_DELAY });
      expect(tick1.retried).toBe(1);
      const after1 = readDoc<WaOutboxRecord>("waOutbox/retry-item");
      expect(after1?.status).toBe("pending");
      expect(after1?.attempts).toBe(1);
      expect(after1?.nextAttemptAt).toBe(
        new Date(FIXED_AFTER_DELAY.getTime() + 2 * 60_000).toISOString(),
      );

      // Attempt 2 -> +10 minutes
      const t2 = new Date(FIXED_AFTER_DELAY.getTime() + 2 * 60_000);
      const tick2 = await dispatchPendingWaOutbox({ firestore, env, now: t2 });
      expect(tick2.retried).toBe(1);
      const after2 = readDoc<WaOutboxRecord>("waOutbox/retry-item");
      expect(after2?.attempts).toBe(2);
      expect(after2?.nextAttemptAt).toBe(new Date(t2.getTime() + 10 * 60_000).toISOString());

      // Attempt 3 -> failed
      const t3 = new Date(t2.getTime() + 10 * 60_000);
      const tick3 = await dispatchPendingWaOutbox({ firestore, env, now: t3 });
      expect(tick3.failed).toBe(1);
      const after3 = readDoc<WaOutboxRecord>("waOutbox/retry-item");
      expect(after3?.status).toBe("failed");
      expect(after3?.attempts).toBe(3);
      expect(after3?.nextAttemptAt).toBeNull();

      // Cross-midnight retry at 23:55 WIB (+10m would be 00:05 next day) -> failed
      seedOutboxItem({
        id: "midnight-item",
        dateKey: "2026-08-19",
        attempts: 1,
        nextAttemptAt: FIXED_LATE_NIGHT.toISOString(),
      });
      const tickNight = await dispatchPendingWaOutbox({ firestore, env, now: FIXED_LATE_NIGHT });
      expect(tickNight.failed).toBe(1);
      expect(readDoc<WaOutboxRecord>("waOutbox/midnight-item")?.status).toBe("failed");
    });

    it("logs a single warning and skips cleanly without throwing when FONNTE_API_TOKEN is missing", async () => {
      seedOutboxItem({ id: "waiting-1", dateKey: "2026-08-19" });
      const summary = await dispatchPendingWaOutbox({
        firestore,
        env: { ...env, FONNTE_API_TOKEN: undefined },
        now: FIXED_AFTER_DELAY,
      });

      expect(summary).toEqual({
        processed: 0,
        sent: 0,
        retried: 0,
        failed: 0,
        uncertain: 0,
        cancelled: 0,
        expired: 0,
        skippedReason: "missing_token",
      });
      expect(consoleWarnSpy).toHaveBeenCalledTimes(1);
      expect(fonnteRequests).toHaveLength(0);
      expectNoConsoleSecretLeak();
    });
  });

  describe("PR 2B safety guarantees", () => {
    beforeEach(() => {
      putDoc("settings/school", {
        ...DEFAULT_SCHOOL_SETTINGS,
        schoolName: "SMP Negeri 1 Dawe Kudus",
        academicYear: "2026/2027",
        activeSchoolYearId: "2026-2027",
        waEnabled: true,
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
      });
      putDoc("waTemplates/tidak_hadir", {
        ...DEFAULT_WA_TEMPLATES.tidak_hadir,
        eventType: "tidak_hadir",
        enabled: true,
        updatedBy: "staff-admin",
        updatedByName: "Admin",
        updatedAt: "2026-08-01T00:00:00.000Z",
      });
    });

    it("holds absent notices when an open scanner session is stale (>10m) and ignores closed/fresh/legacy-synced sessions", async () => {
      const s1 = seedStudent({
        id: "stu-1",
        nisn: "001",
        name: "Aisyah",
        parentWhatsapp: "6281111111111",
      });
      seedStudent({ id: "stu-2", nisn: "002", name: "Bima", parentWhatsapp: "6281111111112" });
      seedArrival(s1);
      putDoc("staff/staff-piket-1", { uid: "staff-piket-1", name: "Budi Santoso, S.Pd." });

      // Closed stale session + fresh open session + legacy session with no state and pendingCount=0 -> allow
      putDoc("syncSessions/closed-old", {
        uid: "staff-old",
        staffName: "Staf Lama",
        dateKey: "2026-08-19",
        pendingCount: 0,
        state: "closed",
        lastSyncAt: new Date(FIXED_AFTER_DELAY.getTime() - 20 * 60_000).toISOString(),
      });
      putDoc("syncSessions/fresh-open", {
        uid: "staff-fresh",
        staffName: "Siti Rahma",
        dateKey: "2026-08-19",
        pendingCount: 0,
        state: "open",
        lastSyncAt: new Date(FIXED_AFTER_DELAY.getTime() - 4 * 60_000).toISOString(),
      });
      putDoc("syncSessions/legacy-zero", {
        uid: "staff-legacy",
        dateKey: "2026-08-19",
        pendingCount: 0,
        lastSyncAt: new Date(FIXED_AFTER_DELAY.getTime() - 30 * 60_000).toISOString(),
      });

      const okRun = await evaluateAndQueueAbsentNotices({ firestore, now: FIXED_AFTER_DELAY });
      expect(okRun.outcome).toBe("allow");
      expect(okRun.holdCreated).toBe(false);

      // Now add stale open session (11m old) with no staffName -> fallback lookup on staff/{uid}
      docs.delete("waOutbox/tidak_hadir__stu-2__2026-08-19");
      putDoc("syncSessions/stale-open", {
        uid: "staff-piket-1",
        dateKey: "2026-08-19",
        pendingCount: 0,
        state: "open",
        lastSyncAt: new Date(FIXED_AFTER_DELAY.getTime() - 11 * 60_000).toISOString(),
      });

      const heldRun = await evaluateAndQueueAbsentNotices({ firestore, now: FIXED_AFTER_DELAY });
      expect(heldRun).toEqual({
        outcome: "held:offline_scanner",
        holdCreated: true,
        queuedCount: 0,
      });
      const hold = readDoc<WaHoldRecord>(`waHolds/${makeWaHoldDocId("2026-08-19")}`);
      expect(hold?.reason).toBe("offline_scanner");
      expect(hold?.offlineScanners).toEqual([
        {
          uid: "staff-piket-1",
          staffName: "Budi Santoso, S.Pd.",
          lastSyncAt: new Date(FIXED_AFTER_DELAY.getTime() - 11 * 60_000).toISOString(),
        },
      ]);
    });

    it("cancels queued tidak_hadir before send and on retry when student is no longer absent", async () => {
      const sArrived = seedStudent({
        id: "stu-arrived",
        nisn: "003",
        name: "Citra",
        parentWhatsapp: "6281111111113",
      });
      seedArrival(sArrived);

      const sLeave = seedStudent({
        id: "stu-leave",
        nisn: "004",
        name: "Dimas",
        parentWhatsapp: "6281111111114",
      });
      const leave: LeaveRequestRecord = {
        id: "lv-dimas",
        studentId: sLeave.id,
        nisn: sLeave.nisn,
        studentName: sLeave.name,
        classId: sLeave.classId,
        className: sLeave.className,
        academicYear: sLeave.academicYear,
        type: "sakit",
        status: "approved",
        startDate: "2026-08-19",
        endDate: "2026-08-19",
        groupId: null,
        description: "Sakit",
        attachments: [],
        verifiedBy: null,
        verifiedByName: null,
        verifiedAt: null,
        decisionNote: null,
        createdBy: "staff-admin",
        createdByName: "Admin",
        createdAt: "2026-08-19T00:00:00.000Z",
        updatedAt: "2026-08-19T00:00:00.000Z",
        history: [],
      };
      putDoc("leaveRequests/lv-dimas", leave as unknown as Record<string, unknown>);

      seedOutboxItem({
        id: "tidak_hadir__stu-arrived__2026-08-19",
        studentId: sArrived.id,
        studentName: sArrived.name,
        eventType: "tidak_hadir",
        sourceType: "auto_alfa",
        status: "pending",
      });
      seedOutboxItem({
        id: "tidak_hadir__stu-leave__2026-08-19",
        studentId: sLeave.id,
        studentName: sLeave.name,
        eventType: "tidak_hadir",
        sourceType: "auto_alfa",
        status: "failed",
        attempts: 1,
        nextAttemptAt: null,
        lastError: "Gangguan sementara",
      });

      const dispatchSummary = await dispatchPendingWaOutbox({
        firestore,
        env,
        now: FIXED_AFTER_DELAY,
      });
      expect(dispatchSummary.cancelled).toBe(1);
      expect(dispatchSummary.sent).toBe(0);
      expect(fonnteRequests).toHaveLength(0);
      expect(readDoc<WaOutboxRecord>("waOutbox/tidak_hadir__stu-arrived__2026-08-19")?.status).toBe(
        "cancelled",
      );

      // Retry endpoint also re-evaluates and cancels instead of re-queueing
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Rina Kusuma, S.Pd.",
        username: "admin.rina",
        roles: ["admin"],
      });
      const retryRes = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox/tidak_hadir__stu-leave__2026-08-19/retry`,
        { method: "POST", headers: adminHeaders },
        env,
      );
      expect(retryRes.status).toBe(200);
      const retryPayload = (await retryRes.json()) as { item: WaOutboxRecord };
      expect(retryPayload.item.status).toBe("cancelled");
    });

    it("stops on first post-send Firestore write failure, leaves item sending, and never resends it", async () => {
      seedOutboxItem({
        id: "write-fail-1",
        createdAt: "2026-08-19T00:01:00.000Z",
        recipientPhone: "6281111111111",
      });
      seedOutboxItem({
        id: "write-fail-2",
        createdAt: "2026-08-19T00:02:00.000Z",
        recipientPhone: "6281111111112",
      });

      failOutboxResultPatch = true;
      await expect(
        dispatchPendingWaOutbox({ firestore, env, now: FIXED_AFTER_DELAY }),
      ).rejects.toThrow();

      // Item 1 was claimed and sent once, then patch failed; item 2 was never touched.
      expect(fonnteRequests).toHaveLength(1);
      expect(readDoc<WaOutboxRecord>("waOutbox/write-fail-1")).toMatchObject({
        status: "sending",
        attempts: 1,
      });
      expect(readDoc<WaOutboxRecord>("waOutbox/write-fail-1")?.claimedAt).toBeTruthy();
      expect(readDoc<WaOutboxRecord>("waOutbox/write-fail-2")?.status).toBe("pending");

      // Next tick with healthy Firestore sends ONLY item 2, never resending item 1.
      failOutboxResultPatch = false;
      const tick2 = await dispatchPendingWaOutbox({ firestore, env, now: FIXED_AFTER_DELAY });
      expect(tick2.sent).toBe(1);
      expect(fonnteRequests).toHaveLength(2);
      expect(fonnteRequests[1]?.body.target).toBe("6281111111112");
      expect(readDoc<WaOutboxRecord>("waOutbox/write-fail-1")?.status).toBe("sending");
      expect(readDoc<WaOutboxRecord>("waOutbox/write-fail-2")?.status).toBe("sent");
    });

    it("marks timed-out Fonnte call as uncertain and never resends automatically", async () => {
      fonnteHandler = () => {
        throw new DOMException("Timed out", "TimeoutError");
      };
      seedOutboxItem({
        id: "timeout-1",
        createdAt: "2026-08-19T00:01:00.000Z",
      });

      const tick1 = await dispatchPendingWaOutbox({ firestore, env, now: FIXED_AFTER_DELAY });
      expect(tick1.uncertain).toBe(1);
      expect(tick1.retried).toBe(0);
      expect(readDoc<WaOutboxRecord>("waOutbox/timeout-1")).toMatchObject({
        status: "uncertain",
        attempts: 1,
        nextAttemptAt: null,
      });
      expect(fonnteRequests).toHaveLength(1);

      const tick2 = await dispatchPendingWaOutbox({
        firestore,
        env,
        now: new Date(FIXED_AFTER_DELAY.getTime() + 15 * 60_000),
      });
      expect(tick2.processed).toBe(0);
      expect(fonnteRequests).toHaveLength(1);
    });

    it("queries Firestore strictly by dateKey (defaulting to school today) and includes sending when filtering uncertain", async () => {
      const adminHeaders = await makeStaffHeaders({
        uid: "staff-admin",
        name: "Rina Kusuma, S.Pd.",
        username: "admin.rina",
        roles: ["admin"],
      });
      seedOutboxItem({ id: "ob-today-uncertain", dateKey: "2026-08-19", status: "uncertain" });
      seedOutboxItem({ id: "ob-today-sending", dateKey: "2026-08-19", status: "sending" });
      seedOutboxItem({ id: "ob-other-day", dateKey: "2026-08-18", status: "uncertain" });

      recordedQueries = [];
      const res = await testApp.request(
        `${ORIGIN}/api/admin/wa/outbox?status=uncertain`,
        { headers: adminHeaders },
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as WaOutboxListResponse;
      expect(body.dateKey).toBe("2026-08-19");
      expect(body.items.map((item) => item.id).sort()).toEqual([
        "ob-today-sending",
        "ob-today-uncertain",
      ]);
      expect(body.counts).toMatchObject({ uncertain: 1, sending: 1 });
      expect(recordedQueries[0]?.where).toEqual({
        fieldFilter: {
          field: { fieldPath: "dateKey" },
          op: "EQUAL",
          value: { stringValue: "2026-08-19" },
        },
      });
    });
  });
});
