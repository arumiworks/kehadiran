import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVAL_CLOSE_CRON_UTC } from "../../shared/dashboard.ts";
import { type StaffRole, WEEKDAYS } from "../../shared/domain.ts";
import {
  DEFAULT_SCHOOL_SETTINGS,
  type SchoolSettings,
  type SchoolYearRecord,
} from "../../shared/schemas.ts";
import type { ClassRecord, StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import type { WaOutboxRecord } from "../../shared/whatsapp.ts";
import { app, scheduled } from "../index.ts";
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
    switch (where.fieldFilter.op) {
      case "EQUAL":
        return fieldValue === target;
      case "GREATER_THAN_OR_EQUAL":
        return String(fieldValue ?? "") >= String(target ?? "");
      case "LESS_THAN_OR_EQUAL":
        return String(fieldValue ?? "") <= String(target ?? "");
      case "IN":
        return Array.isArray(target) && target.includes(fieldValue);
      default:
        return false;
    }
  }
  if (where.compositeFilter) {
    if (where.compositeFilter.op === "AND") {
      return where.compositeFilter.filters.every((filter) => matchesFilter(data, filter));
    }
    return where.compositeFilter.filters.some((filter) => matchesFilter(data, filter));
  }
  return true;
}

function buildWeeklyDays(overrides?: {
  openScanTime?: string;
  arrivalStartTime?: string;
  lateToleranceMinutes?: number;
  closeScanTime?: string;
}) {
  const days: Record<
    string,
    {
      isSchoolDay: boolean;
      openScanTime: string;
      arrivalStartTime: string;
      lateToleranceMinutes: number;
      closeScanTime: string;
    }
  > = {};
  for (const day of WEEKDAYS) {
    days[day] = {
      isSchoolDay: day !== "sun",
      openScanTime: overrides?.openScanTime ?? "06:00",
      arrivalStartTime: overrides?.arrivalStartTime ?? "07:00",
      lateToleranceMinutes: overrides?.lateToleranceMinutes ?? 0,
      closeScanTime: overrides?.closeScanTime ?? "09:00",
    };
  }
  return days;
}

describe("WhatsApp integration (ADP-P7)", () => {
  const PROJECT_ID = "prima-wa-integration-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";
  const SCHOOL_NAME = "SMP Negeri 1 Dawe Kudus";
  const DATE_KEY = "2026-08-18"; // Tuesday

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env & { FONNTE_API_TOKEN?: string };
  let firestoreCalls: string[];
  let fonnteCalls: Array<{ url: string; body: string; auth: string | null }>;
  let fonnteHandler: (url: string, init?: RequestInit) => Promise<Response> | Response;
  let failWaWrite: boolean;
  let failAttendanceEntryPatch: boolean;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
  }

  function listOutboxDocs(): WaOutboxRecord[] {
    const items: WaOutboxRecord[] = [];
    for (const [path, doc] of docs.entries()) {
      if (path.startsWith("waOutbox/")) {
        items.push(decodeFirestoreFields(doc.fields) as unknown as WaOutboxRecord);
      }
    }
    return items;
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
    putDoc(`staffUsernames/${staff.username}`, { uid: staff.uid });

    const csrf = `csrf-${staff.uid}`;
    const { token } = await createSessionToken(SESSION_SECRET, staff.uid, csrf);
    return {
      Origin: ORIGIN,
      Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      [CSRF_HEADER_NAME]: csrf,
      "Content-Type": "application/json",
    };
  }

  function seedBaseSchool(options?: {
    waEnabled?: boolean;
    waDelayMinutes?: number;
    waArrivalFloorPercent?: number;
  }): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: SCHOOL_NAME,
      academicYear: "2026/2027",
      activeSchoolYearId: "2026-2027",
      waEnabled: options?.waEnabled ?? false,
      waDelayMinutes: options?.waDelayMinutes ?? 60,
      waArrivalFloorPercent: options?.waArrivalFloorPercent ?? 50,
    });

    const schoolYear: SchoolYearRecord = {
      id: "2026-2027",
      name: "2026/2027",
      startDate: "2026-07-01",
      endDate: "2027-06-30",
      oddSemesterStart: "2026-07-01",
      oddSemesterEnd: "2026-12-31",
      evenSemesterStart: "2027-01-01",
      evenSemesterEnd: "2027-06-30",
      isActive: true,
      createdAt: seededAt,
      updatedAt: seededAt,
    };
    putDoc(`schoolYears/${schoolYear.id}`, schoolYear as unknown as Record<string, unknown>);

    putDoc("weeklySchedules/weekly-base", {
      id: "weekly-base",
      effectiveFrom: "2026-07-01",
      days: buildWeeklyDays({
        openScanTime: "06:00",
        arrivalStartTime: "07:00",
        lateToleranceMinutes: 0,
        closeScanTime: "09:00",
      }),
      note: "Jadwal uji integrasi WA",
      createdBy: "staff-admin-rina",
      createdAt: seededAt,
    });

    const cls: ClassRecord = {
      id: "2026-2027_7a",
      name: "7A",
      grade: 7,
      academicYear: "2026/2027",
      createdAt: seededAt,
      updatedAt: seededAt,
    };
    putDoc(`classes/${cls.id}`, cls as unknown as Record<string, unknown>);

    const assignment: StoredClassAssignmentDoc = {
      id: "2026-2027_7a_wali",
      staffUid: "staff-wali-rina",
      classId: cls.id,
      className: cls.name,
      academicYear: "2026/2027",
      startDate: "2026-07-01",
      endDate: null,
      active: true,
    };
    putDoc(`classAssignments/${assignment.id}`, assignment as unknown as Record<string, unknown>);

    seedStudent({
      id: "stu-aisyah",
      nisn: "0091234561",
      nis: "1001",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      parentWhatsapp: "6281234567890",
    });
    seedStudent({
      id: "stu-bima",
      nisn: "0091234562",
      nis: "1002",
      name: "Bima Prasetyo",
      gender: "L",
      parentWhatsapp: "6281234567891",
    });
    seedStudent({
      id: "stu-citra",
      nisn: "0091234563",
      nis: "1003",
      name: "Citra Lestari",
      gender: "P",
      parentWhatsapp: null,
    });
  }

  function seedStudent(input: {
    id: string;
    nisn: string;
    nis: string;
    name: string;
    gender: "L" | "P";
    parentWhatsapp: string | null;
  }): void {
    const seededAt = "2026-07-15T01:00:00.000Z";
    const student: StudentRecord = {
      id: input.id,
      nisn: input.nisn,
      nis: input.nis,
      name: input.name,
      nameLower: input.name.toLowerCase(),
      gender: input.gender,
      birthDate: "2013-04-12",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      parentWhatsapp: input.parentWhatsapp,
      lastAttendanceDate: null,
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
  }

  function makeScheduledController(cron: string, scheduledTime: number): ScheduledController {
    return {
      cron,
      scheduledTime,
      noRetry: () => {},
    } as ScheduledController;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // 2026-08-18 06:50 WIB (on time)
    vi.setSystemTime(new Date("2026-08-17T23:50:00.000Z"));
    clearGoogleTokenCache();

    docs = new Map();
    firestoreCalls = [];
    fonnteCalls = [];
    failWaWrite = false;
    failAttendanceEntryPatch = false;
    fonnteHandler = () =>
      new Response(JSON.stringify({ status: true, id: ["fonnte-msg-1"], detail: "queued" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);

    env = {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-wa-integration-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
      FONNTE_API_TOKEN: "test-fonnte-token-value",
    } as Cloudflare.Env & { FONNTE_API_TOKEN?: string };

    seedBaseSchool({ waEnabled: false });

    const dbRoot = `projects/${PROJECT_ID}/databases/(default)/documents`;
    const dbPrefix = `${dbRoot}/`;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
        const method = init?.method ?? "GET";

        if (url.hostname === "api.fonnte.com") {
          const headers = new Headers(init?.headers);
          fonnteCalls.push({
            url: url.toString(),
            body: String(init?.body ?? ""),
            auth: headers.get("Authorization"),
          });
          return fonnteHandler(url.toString(), init);
        }

        if (url.hostname === "oauth2.googleapis.com") {
          return new Response(
            JSON.stringify({ access_token: "mock-google-access-token", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.hostname === "firestore.googleapis.com") {
          const decodedPath = decodeURIComponent(url.pathname.replace(/^\/v1\//, ""));
          firestoreCalls.push(`${method} ${decodedPath.replace(`${dbPrefix}`, "")}`);

          if (decodedPath.endsWith(":beginTransaction")) {
            return new Response(JSON.stringify({ transaction: `tx-${Math.random()}` }), {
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
                if (failWaWrite && rel.startsWith("waOutbox/")) {
                  return new Response(JSON.stringify({ error: { status: "INTERNAL" } }), {
                    status: 500,
                  });
                }
                if (
                  failAttendanceEntryPatch &&
                  rel.startsWith("attendanceDays/") &&
                  rel.includes("/entries/")
                ) {
                  return new Response(JSON.stringify({ error: { status: "INTERNAL" } }), {
                    status: 500,
                  });
                }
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
            const allDescendants = Boolean(structuredQuery?.from[0]?.allDescendants);
            const prefix = parentRel ? `${parentRel}/${collectionId}/` : `${collectionId}/`;

            const results: Array<{
              document: { name: string; fields: Record<string, FirestoreValue> };
            }> = [];

            for (const [docPath, doc] of docs.entries()) {
              if (allDescendants) {
                const parts = docPath.split("/");
                const idx = parts.lastIndexOf(collectionId);
                if (idx < 0 || idx !== parts.length - 2) {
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
              if (matchesFilter(decoded, structuredQuery?.where)) {
                results.push({
                  document: { name: `${dbPrefix}${docPath}`, fields: doc.fields },
                });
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
                        [alias]: { integerValue: String(results.length) },
                      },
                    },
                  },
                ]),
                { status: 200 },
              );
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
            if (failWaWrite && relPath.startsWith("waOutbox/")) {
              return new Response(JSON.stringify({ error: { status: "INTERNAL" } }), {
                status: 500,
              });
            }
            if (
              failAttendanceEntryPatch &&
              relPath.startsWith(`attendanceDays/${DATE_KEY}/entries/`)
            ) {
              return new Response(JSON.stringify({ error: { status: "INTERNAL" } }), {
                status: 500,
              });
            }
            const exists = docs.has(relPath);
            const requiredExists = url.searchParams.get("currentDocument.exists");
            if (requiredExists === "false" && exists) {
              return new Response(
                JSON.stringify({ error: { code: 409, status: "ALREADY_EXISTS" } }),
                { status: 409 },
              );
            }
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              fields?: Record<string, FirestoreValue>;
            };
            const existingFields = docs.get(relPath)?.fields ?? {};
            const updateMaskPaths = url.searchParams.getAll("updateMask.fieldPaths");
            if (updateMaskPaths.length > 0) {
              const nextFields = { ...existingFields };
              for (const fieldPath of updateMaskPaths) {
                const nextVal = body.fields?.[fieldPath];
                if (nextVal !== undefined) {
                  nextFields[fieldPath] = nextVal;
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

  it("mounts /api/admin/wa before /api/admin and /api/wa for hold endpoints", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const piketHeaders = await makeStaffAuthHeaders({
      uid: "staff-piket-budi",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    const waSettingsRes = await app.request(
      `${ORIGIN}/api/admin/wa/settings`,
      { method: "GET", headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(waSettingsRes.status).toBe(200);
    expect(await waSettingsRes.json()).toMatchObject({
      settings: {
        waEnabled: false,
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
        hasFonnteToken: true,
      },
    });

    const holdRes = await app.request(
      `${ORIGIN}/api/wa/holds/today`,
      { method: "GET", headers: { Cookie: piketHeaders.Cookie ?? "" } },
      env,
    );
    expect(holdRes.status).toBe(200);
    expect(await holdRes.json()).toMatchObject({
      dateKey: DATE_KEY,
      hold: null,
      waArrivalFloorPercent: 50,
    });
  });

  it("enqueues scan_masuk and terlambat for scan, manual, and batch when waEnabled is true", async () => {
    seedBaseSchool({ waEnabled: true });
    putDoc("waTemplates/terlambat", {
      eventType: "terlambat",
      enabled: true,
      body: "Ananda {nama} ({kelas}) terlambat pada {tanggal} pukul {jam} WIB.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });

    const piketHeaders = await makeStaffAuthHeaders({
      uid: "staff-piket-budi",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    // 1. On-time QR scan for Aisyah (06:50 WIB) -> scan_masuk
    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);

    // 2. Citra has no parentWhatsapp -> no outbox entry
    const noPhoneRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({ nisn: "0091234563" }),
      },
      env,
    );
    expect(noPhoneRes.status).toBe(201);

    // 3. Late manual arrival for Bima (07:15 WIB) -> terlambat
    vi.setSystemTime(new Date("2026-08-18T00:15:00.000Z"));
    const manualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({
          nisn: "0091234562",
          reasonCode: "lupa_kartu",
          arrivalTime: "07:15",
        }),
      },
      env,
    );
    expect(manualRes.status).toBe(201);

    // 4. Batch sync for a newly seeded student (Dina, late 07:20 WIB) -> terlambat
    seedStudent({
      id: "stu-dina",
      nisn: "0091234564",
      nis: "1004",
      name: "Dina Anggraini",
      gender: "P",
      parentWhatsapp: "6281234567892",
    });
    vi.setSystemTime(new Date("2026-08-18T00:25:00.000Z"));
    const batchRes = await app.request(
      `${ORIGIN}/api/attendance/scans/batch`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({
          deviceId: "dev-gate-01",
          pendingCountAfterBatch: 0,
          items: [
            {
              clientId: "scan-dina-1",
              nisn: "0091234564",
              source: "qr_scan",
              reason: null,
              scannedAtIso: "2026-08-18T00:20:00.000Z",
              schoolDateKey: DATE_KEY,
            },
          ],
        }),
      },
      env,
    );
    expect(batchRes.status).toBe(200);

    const outbox = listOutboxDocs();
    expect(outbox).toHaveLength(3);
    expect(outbox.find((item) => item.studentId === "stu-aisyah")).toMatchObject({
      eventType: "scan_masuk",
      sourceType: "qr_scan",
      status: "pending",
      recipientPhone: "6281234567890",
    });
    expect(outbox.find((item) => item.studentId === "stu-bima")).toMatchObject({
      eventType: "terlambat",
      sourceType: "manual",
      status: "pending",
      recipientPhone: "6281234567891",
    });
    expect(outbox.find((item) => item.studentId === "stu-dina")).toMatchObject({
      eventType: "terlambat",
      sourceType: "qr_scan",
      status: "pending",
      recipientPhone: "6281234567892",
    });
    expect(outbox.some((item) => item.studentId === "stu-citra")).toBe(false);
  });

  it("skips all WA Firestore calls when waEnabled is false", async () => {
    const piketHeaders = await makeStaffAuthHeaders({
      uid: "staff-piket-budi",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    firestoreCalls = [];
    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);
    expect(listOutboxDocs()).toHaveLength(0);
    expect(firestoreCalls.some((call) => call.includes("waTemplates"))).toBe(false);
    expect(firestoreCalls.some((call) => call.includes("waOutbox"))).toBe(false);
    expect(firestoreCalls.some((call) => call.includes("waHolds"))).toBe(false);
  });

  it("never fails scan, manual, or batch sync when outbox write or Fonnte fails", async () => {
    seedBaseSchool({ waEnabled: true });
    failWaWrite = true;
    fonnteHandler = () => {
      throw new Error("ETIMEDOUT Fonnte gateway unreachable");
    };

    const piketHeaders = await makeStaffAuthHeaders({
      uid: "staff-piket-budi",
      name: "Budi Santoso, S.Pd.",
      username: "piket.budi",
      roles: ["duty_teacher"],
    });

    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);

    const manualRes = await app.request(
      `${ORIGIN}/api/attendance/manual`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({
          nisn: "0091234562",
          reasonCode: "lupa_kartu",
        }),
      },
      env,
    );
    expect(manualRes.status).toBe(201);

    seedStudent({
      id: "stu-dina",
      nisn: "0091234564",
      nis: "1004",
      name: "Dina Anggraini",
      gender: "P",
      parentWhatsapp: "6281234567892",
    });
    const batchRes = await app.request(
      `${ORIGIN}/api/attendance/scans/batch`,
      {
        method: "POST",
        headers: piketHeaders,
        body: JSON.stringify({
          deviceId: "dev-gate-01",
          pendingCountAfterBatch: 0,
          items: [
            {
              clientId: "scan-dina-fail-safe",
              nisn: "0091234564",
              source: "qr_scan",
              reason: null,
              scannedAtIso: "2026-08-17T23:45:00.000Z",
              schoolDateKey: DATE_KEY,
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
  });

  it("enqueues izin notice on direct approval and verify without leaking description or attachments", async () => {
    seedBaseSchool({ waEnabled: true });
    putDoc("waTemplates/izin", {
      eventType: "izin",
      enabled: true,
      body: "Keterangan {status} ananda {nama} ({kelas}) pada {tanggal} disetujui {sekolah}.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });

    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Direct approved leave for Aisyah with sensitive description text.
    const secretText = "RAWAT_INAP_RAHASIA_KLINIK_MELATI";
    const createApprovedRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          studentId: "stu-aisyah",
          type: "sakit",
          startDate: DATE_KEY,
          endDate: "2026-08-19",
          description: secretText,
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(createApprovedRes.status).toBe(201);

    // Pending leave for Bima -> verified approved via /verify
    const pendingRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          studentId: "stu-bima",
          type: "izin",
          startDate: DATE_KEY,
          endDate: DATE_KEY,
          description: "Urusan keluarga rahasia di luar kota",
          initialStatus: "pending",
        }),
      },
      env,
    );
    expect(pendingRes.status).toBe(201);
    const pendingBody = (await pendingRes.json()) as { leave: { id: string } };
    expect(listOutboxDocs()).toHaveLength(1);

    // Attach mock attachment metadata directly on pending leave to ensure it never leaks.
    const pendingDoc = readDoc<Record<string, unknown>>(`leaveRequests/${pendingBody.leave.id}`);
    putDoc(`leaveRequests/${pendingBody.leave.id}`, {
      ...pendingDoc,
      attachments: [
        {
          id: "att-secret-1",
          r2Key: "leave-attachments/secret-surat.pdf",
          originalName: "surat-rahasia.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1234,
          uploadedBy: "staff-admin-rina",
          uploadedByName: "Rina Kusuma, S.Pd.",
          uploadedAt: "2026-08-17T23:50:00.000Z",
        },
      ],
    });

    const verifyRes = await app.request(
      `${ORIGIN}/api/leaves/${pendingBody.leave.id}/verify`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ decision: "approved", decisionNote: "Disetujui untuk uji" }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);

    const outbox = listOutboxDocs();
    expect(outbox).toHaveLength(2);
    const aisyahNotice = outbox.find((item) => item.studentId === "stu-aisyah");
    expect(aisyahNotice?.eventType).toBe("izin");
    expect(aisyahNotice?.messageBody).toContain("Sakit");
    expect(aisyahNotice?.messageBody).toContain("18 Agustus 2026 sampai 19 Agustus 2026");
    expect(aisyahNotice?.messageBody).not.toContain(secretText);

    const bimaNotice = outbox.find((item) => item.studentId === "stu-bima");
    expect(bimaNotice?.eventType).toBe("izin");
    expect(bimaNotice?.messageBody).toContain("Izin");
    expect(bimaNotice?.messageBody).toContain("18 Agustus 2026");
    expect(bimaNotice?.messageBody).not.toContain("Urusan keluarga rahasia");
    expect(bimaNotice?.messageBody).not.toContain("secret-surat.pdf");
    expect(bimaNotice?.messageBody).not.toContain("leave-attachments");
    expect(bimaNotice?.messageBody).not.toContain("surat-rahasia.pdf");
  });

  it("does not enqueue any WA notice when attendance is corrected (BR-WA-04)", async () => {
    seedBaseSchool({ waEnabled: true });
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Seed an existing arrival entry directly so we isolate PATCH correction from scan enqueue.
    putDoc(`attendanceDays/${DATE_KEY}/entries/stu-aisyah`, {
      id: "stu-aisyah",
      dateKey: DATE_KEY,
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:50",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-17T23:50:00.000Z",
      recordedBy: "staff-piket-budi",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-17T23:50:00.000Z",
      updatedBy: "staff-piket-budi",
    });

    const patchRes = await app.request(
      `${ORIGIN}/api/attendance/${DATE_KEY}/stu-aisyah`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({
          status: "late",
          reasonCode: "kesalahan_scan",
          reasonNote: "Perbaikan jam kedatangan",
        }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);
    expect(listOutboxDocs()).toHaveLength(0);
  });

  it("runs finalizer -> evaluateAndQueueAbsentNotices -> dispatchPendingWaOutbox with isolated error handling", async () => {
    seedBaseSchool({ waEnabled: true, waDelayMinutes: 60, waArrivalFloorPercent: 50 });
    putDoc("waTemplates/tidak_hadir", {
      eventType: "tidak_hadir",
      enabled: true,
      body: "Ananda {nama} ({kelas}) belum hadir di {sekolah} pada {tanggal}.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });

    // 2 of 3 students arrived (67% >= 50% floor), Bima is absent.
    putDoc(`attendanceDays/${DATE_KEY}`, { dateKey: DATE_KEY });
    putDoc(`attendanceDays/${DATE_KEY}/entries/stu-aisyah`, {
      id: "stu-aisyah",
      dateKey: DATE_KEY,
      studentId: "stu-aisyah",
      nisn: "0091234561",
      studentName: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:50",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-17T23:50:00.000Z",
      recordedBy: "staff-piket-budi",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-17T23:50:00.000Z",
      updatedBy: "staff-piket-budi",
    });
    putDoc(`attendanceDays/${DATE_KEY}/entries/stu-citra`, {
      id: "stu-citra",
      dateKey: DATE_KEY,
      studentId: "stu-citra",
      nisn: "0091234563",
      studentName: "Citra Lestari",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:55",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: null,
      recordedAt: "2026-08-17T23:55:00.000Z",
      recordedBy: "staff-piket-budi",
      recordedByName: "Budi Santoso, S.Pd.",
      updatedAt: "2026-08-17T23:55:00.000Z",
      updatedBy: "staff-piket-budi",
    });

    // Simulate finalizer failing while writing auto_alfa; absent eval & outbox dispatch must still run.
    failAttendanceEntryPatch = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 2026-08-18 10:30 WIB (past 09:00 close + 60m delay)
    const scheduledMs = Date.parse("2026-08-18T03:30:00.000Z");
    vi.setSystemTime(new Date(scheduledMs));
    await expect(
      scheduled(
        makeScheduledController(ARRIVAL_CLOSE_CRON_UTC, scheduledMs),
        env,
        {} as ExecutionContext,
      ),
    ).rejects.toThrow(/finalizer/);

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();

    expect(fonnteCalls).toHaveLength(1);
    expect(fonnteCalls[0]?.auth).toBe("test-fonnte-token-value");
    expect(fonnteCalls[0]?.body).toContain("6281234567891");

    const outbox = listOutboxDocs();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      studentId: "stu-bima",
      eventType: "tidak_hadir",
      status: "sent",
    });
  });

  it("preserves existing WA settings when PUT /api/admin/settings omits them", async () => {
    seedBaseSchool({
      waEnabled: true,
      waDelayMinutes: 90,
      waArrivalFloorPercent: 65,
    });
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    const putRes = await app.request(
      `${ORIGIN}/api/admin/settings`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:05",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
          academicYear: "2026/2027",
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    expect(readDoc<SchoolSettings>("settings/school")).toMatchObject({
      lateThresholdTime: "07:05",
      waEnabled: true,
      waDelayMinutes: 90,
      waArrivalFloorPercent: 65,
    });
  });

  it("cancels pending tidak_hadir notice on arrival, correction to present/late, and approved leave without parentWhatsapp (PR 2B)", async () => {
    seedBaseSchool({ waEnabled: true, waDelayMinutes: 60, waArrivalFloorPercent: 50 });
    const seedPendingAbsent = (studentId: string, name: string) => {
      putDoc(`waOutbox/tidak_hadir__${studentId}__${DATE_KEY}`, {
        id: `tidak_hadir__${studentId}__${DATE_KEY}`,
        idempotencyKey: `tidak_hadir:${studentId}:${DATE_KEY}`,
        studentId,
        studentName: name,
        className: "7A",
        dateKey: DATE_KEY,
        eventType: "tidak_hadir",
        sourceType: "auto_alfa",
        sourceId: DATE_KEY,
        recipientPhone: "6281234567890",
        messageBody: `Ananda ${name} belum hadir.`,
        status: "pending",
        attempts: 0,
        nextAttemptAt: "2026-08-18T03:00:00.000Z",
        sentAt: null,
        providerMessageId: null,
        lastError: null,
        createdAt: "2026-08-18T03:00:00.000Z",
        updatedAt: "2026-08-18T03:00:00.000Z",
      });
    };

    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin-rina",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // 1. Arrival scan cancels pending tidak_hadir for Aisyah
    seedPendingAbsent("stu-aisyah", "Aisyah Putri Ramadhani");
    const scanRes = await app.request(
      `${ORIGIN}/api/attendance/scans`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ nisn: "0091234561" }),
      },
      env,
    );
    expect(scanRes.status).toBe(201);
    expect(readDoc(`waOutbox/tidak_hadir__stu-aisyah__${DATE_KEY}`)).toMatchObject({
      status: "cancelled",
      nextAttemptAt: null,
    });

    // 2. Correction to present cancels pending tidak_hadir for Bima
    seedPendingAbsent("stu-bima", "Bima Prasetyo");
    putDoc(`attendanceDays/${DATE_KEY}/entries/stu-bima`, {
      id: "stu-bima",
      dateKey: DATE_KEY,
      studentId: "stu-bima",
      nisn: "0091234562",
      studentName: "Bima Prasetyo",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "absent",
      arrivalTime: null,
      lateThresholdTime: "07:00",
      source: "auto_alfa",
      reason: "Otomatis Alfa",
      recordedAt: "2026-08-18T02:05:00.000Z",
      recordedBy: "system",
      recordedByName: "Sistem otomatis",
      updatedAt: "2026-08-18T02:05:00.000Z",
      updatedBy: "system",
    });
    const correctRes = await app.request(
      `${ORIGIN}/api/attendance/${DATE_KEY}/stu-bima`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({
          status: "present",
          reasonCode: "kesalahan_scan",
          reasonNote: "Siswa hadir sejak pagi",
        }),
      },
      env,
    );
    expect(correctRes.status).toBe(200);
    expect(readDoc(`waOutbox/tidak_hadir__stu-bima__${DATE_KEY}`)).toMatchObject({
      status: "cancelled",
      nextAttemptAt: null,
    });

    // 3. Approved leave cancels pending tidak_hadir for Citra even though Citra has parentWhatsapp = null
    seedPendingAbsent("stu-citra", "Citra Lestari");
    const leaveRes = await app.request(
      `${ORIGIN}/api/leaves`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          studentId: "stu-citra",
          type: "sakit",
          startDate: DATE_KEY,
          endDate: DATE_KEY,
          description: "Sakit demam",
          initialStatus: "approved",
        }),
      },
      env,
    );
    expect(leaveRes.status).toBe(201);
    expect(readDoc(`waOutbox/tidak_hadir__stu-citra__${DATE_KEY}`)).toMatchObject({
      status: "cancelled",
      nextAttemptAt: null,
    });
  });

  it("completes full */5 cron tick with 30 students (10 absent), prior-day expiry, and dispatch under 50 external fetch calls (PR 2B / K9)", async () => {
    seedBaseSchool({ waEnabled: true, waDelayMinutes: 60, waArrivalFloorPercent: 50 });
    putDoc("waTemplates/tidak_hadir", {
      eventType: "tidak_hadir",
      enabled: true,
      body: "Ananda {nama} ({kelas}) belum hadir di {sekolah} pada {tanggal}.",
      updatedBy: "staff-admin-rina",
      updatedByName: "Rina Kusuma, S.Pd.",
      updatedAt: "2026-08-01T00:00:00.000Z",
    });

    // Remove the 3 base students and seed 30 students: 20 arrived, 10 absent with phone numbers.
    for (const id of ["stu-aisyah", "stu-bima", "stu-citra"]) {
      docs.delete(`students/${id}`);
    }
    putDoc(`attendanceDays/${DATE_KEY}`, { dateKey: DATE_KEY });
    for (let i = 1; i <= 30; i += 1) {
      const padded = String(i).padStart(2, "0");
      const id = `stu-${padded}`;
      const nisn = `00912345${padded}`;
      seedStudent({
        id,
        nisn,
        nis: `20${padded}`,
        name: `Siswa Uji ${padded}`,
        gender: i % 2 === 0 ? "P" : "L",
        parentWhatsapp: `6281234567${padded}`,
      });
      if (i <= 20) {
        putDoc(`attendanceDays/${DATE_KEY}/entries/${id}`, {
          id,
          dateKey: DATE_KEY,
          studentId: id,
          nisn,
          studentName: `Siswa Uji ${padded}`,
          classId: "2026-2027_7a",
          className: "7A",
          academicYear: "2026/2027",
          status: "present",
          arrivalTime: "06:50",
          lateThresholdTime: "07:00",
          source: "qr_scan",
          reason: null,
          recordedAt: "2026-08-17T23:50:00.000Z",
          recordedBy: "staff-piket-budi",
          recordedByName: "Budi Santoso, S.Pd.",
          updatedAt: "2026-08-17T23:50:00.000Z",
          updatedBy: "staff-piket-budi",
        });
      }
    }

    // Add 2 prior-day pending items that must expire in one batch without calling Fonnte.
    for (const oldId of ["old-a", "old-b"]) {
      putDoc(`waOutbox/${oldId}`, {
        id: oldId,
        idempotencyKey: `scan_masuk:${oldId}:2026-08-17`,
        studentId: "stu-01",
        studentName: "Siswa Uji 01",
        className: "7A",
        dateKey: "2026-08-17",
        eventType: "scan_masuk",
        sourceType: "qr_scan",
        sourceId: oldId,
        recipientPhone: "628123456701",
        messageBody: "Pesan kemarin.",
        status: "pending",
        attempts: 0,
        nextAttemptAt: "2026-08-17T01:00:00.000Z",
        sentAt: null,
        providerMessageId: null,
        lastError: null,
        createdAt: "2026-08-17T01:00:00.000Z",
        updatedAt: "2026-08-17T01:00:00.000Z",
      });
    }

    firestoreCalls = [];
    fonnteCalls = [];
    const scheduledMs = Date.parse("2026-08-18T03:30:00.000Z"); // 10:30 WIB
    vi.setSystemTime(new Date(scheduledMs));
    await scheduled(
      makeScheduledController(ARRIVAL_CLOSE_CRON_UTC, scheduledMs),
      env,
      {} as ExecutionContext,
    );

    const totalExternalCalls = firestoreCalls.length + fonnteCalls.length + 1; // +1 for cold OAuth
    console.info(
      `[PR2B-measured] full */5 cron tick (30 students, 10 auto_alfa, 2 expired, 2 sent): firestore=${firestoreCalls.length}, fonnte=${fonnteCalls.length}, totalWithOAuth=${totalExternalCalls}`,
    );
    expect(totalExternalCalls).toBeLessThanOrEqual(50);
    expect(fonnteCalls).toHaveLength(2);
    expect(readDoc("waOutbox/old-a")).toMatchObject({ status: "failed" });
    expect(readDoc("waOutbox/old-b")).toMatchObject({ status: "failed" });
    const absentSent = listOutboxDocs().filter(
      (item) => item.eventType === "tidak_hadir" && item.status === "sent",
    );
    expect(absentSent).toHaveLength(2);
  });

  it("sends zero Fonnte messages after a same-day restore disables WA and cancels pending/sending outbox rows (PR 2B)", async () => {
    seedBaseSchool({ waEnabled: false });
    putDoc(`waOutbox/tidak_hadir__stu-bima__${DATE_KEY}`, {
      id: `tidak_hadir__stu-bima__${DATE_KEY}`,
      idempotencyKey: `tidak_hadir:stu-bima:${DATE_KEY}`,
      studentId: "stu-bima",
      studentName: "Bima Prasetyo",
      className: "7A",
      dateKey: DATE_KEY,
      eventType: "tidak_hadir",
      sourceType: "auto_alfa",
      sourceId: DATE_KEY,
      recipientPhone: "6281234567891",
      messageBody: "Dibatalkan setelah pemulihan.",
      status: "cancelled",
      attempts: 0,
      nextAttemptAt: null,
      sentAt: null,
      providerMessageId: null,
      lastError: "Dibatalkan otomatis setelah pemulihan cadangan.",
      createdAt: "2026-08-18T03:00:00.000Z",
      updatedAt: "2026-08-18T03:10:00.000Z",
    });

    fonnteCalls = [];
    const scheduledMs = Date.parse("2026-08-18T03:30:00.000Z");
    vi.setSystemTime(new Date(scheduledMs));
    await scheduled(
      makeScheduledController(ARRIVAL_CLOSE_CRON_UTC, scheduledMs),
      env,
      {} as ExecutionContext,
    );
    expect(fonnteCalls).toHaveLength(0);
  });
});
