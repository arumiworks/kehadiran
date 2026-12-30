import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import { getScopedHolidays, type SchoolDayEntry } from "../../shared/calendar.ts";
import { STAFF_ROLES, type StaffRole } from "../../shared/domain.ts";
import {
  DEFAULT_WEEKLY_SCHEDULE_DAYS,
  type EffectiveArrivalSchedule,
  type SpecialScheduleRecord,
  type TodayScheduleOverride,
  type WeeklyScheduleVersion,
} from "../../shared/schedule.ts";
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

describe("Schedule & scoped holidays API (ADP-P2)", () => {
  const PROJECT_ID = "prima-schedule-test";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";
  // Wednesday, 2026-08-19 08:00 WIB (01:00 UTC)
  const FIXED_NOW = new Date("2026-08-19T01:00:00.000Z");
  const TODAY = "2026-08-19";
  const TOMORROW = "2026-08-20";

  let docs: Map<string, MockDoc>;
  let env: Cloudflare.Env;

  function putDoc(path: string, data: Record<string, unknown>): void {
    docs.set(path, { fields: encodeFirestoreFields(data) });
  }

  function readDoc<T>(path: string): T | null {
    const existing = docs.get(path);
    return existing ? (decodeFirestoreFields(existing.fields) as T) : null;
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

  function seedAttendanceEntry(entry: Partial<AttendanceEntryRecord> & { id: string }): void {
    const full: AttendanceEntryRecord = {
      id: entry.id,
      dateKey: entry.dateKey ?? TODAY,
      studentId: entry.studentId ?? entry.id,
      nisn: entry.nisn ?? "0091234561",
      studentName: entry.studentName ?? "Aisyah Putri Ramadhani",
      classId: entry.classId ?? "2026-2027_7a",
      className: entry.className ?? "7A",
      academicYear: entry.academicYear ?? "2026/2027",
      status: entry.status ?? "present",
      arrivalTime: entry.arrivalTime === undefined ? "07:05" : entry.arrivalTime,
      lateThresholdTime: entry.lateThresholdTime ?? "07:00",
      source: entry.source ?? "qr_scan",
      reason: entry.reason ?? null,
      recordedAt: entry.recordedAt ?? `${TODAY}T00:05:00.000Z`,
      recordedBy: entry.recordedBy ?? "staff-duty",
      recordedByName: entry.recordedByName ?? "Budi Santoso, S.Pd.",
      updatedAt: entry.updatedAt ?? `${TODAY}T00:05:00.000Z`,
      updatedBy: entry.updatedBy ?? "staff-duty",
    };
    putDoc(
      `attendanceDays/${full.dateKey}/entries/${full.id}`,
      full as unknown as Record<string, unknown>,
    );
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    resetAllLoginRateLimits();
    clearGoogleTokenCache();

    docs = new Map();
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
    });
    putDoc("classes/2026-2027_7a", {
      id: "2026-2027_7a",
      name: "7A",
      grade: 7,
      academicYear: "2026/2027",
      createdAt: FIXED_NOW.toISOString(),
      updatedAt: FIXED_NOW.toISOString(),
    });
    putDoc("classes/2026-2027_9a", {
      id: "2026-2027_9a",
      name: "9A",
      grade: 9,
      academicYear: "2026/2027",
      createdAt: FIXED_NOW.toISOString(),
      updatedAt: FIXED_NOW.toISOString(),
    });

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    env = {
      STORAGE: {} as unknown as R2Bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-schedule-test.iam.gserviceaccount.com",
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
                aggregations: Array<{ alias: string }>;
              };
            };
            const structuredQuery = isAggregation
              ? parsedBody.structuredAggregationQuery?.structuredQuery
              : parsedBody.structuredQuery;
            const collectionId = structuredQuery?.from[0]?.collectionId ?? "";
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

  it("allows all 7 staff roles to read GET /api/schedule/effective and rejects invalid date", async () => {
    for (const role of STAFF_ROLES) {
      const headers = await makeStaffAuthHeaders({
        uid: `staff-${role}`,
        name: `Staf ${role}`,
        username: `user.${role}`,
        roles: [role],
      });
      const res = await app.request(
        `${ORIGIN}/api/schedule/effective`,
        { headers: { Cookie: headers.Cookie ?? "" } },
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        schedule: EffectiveArrivalSchedule;
        todayDateKey: string;
      };
      expect(body.todayDateKey).toBe(TODAY);
      expect(body.schedule.scheduleSource).toBe("legacy");
      expect(body.schedule.lateCutoff).toBe("07:00");
    }

    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const badDate = await app.request(
      `${ORIGIN}/api/schedule/effective?date=2026-99-99`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    expect(badDate.status).toBe(400);
  });

  it("enforces RBAC on admin schedule routes, scoped holidays, and today-override", async () => {
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    // Duty teacher denied on admin schedule and holiday endpoints
    const dutyWeekly = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      { headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    expect(dutyWeekly.status).toBe(403);

    const dutySpecial = await app.request(
      `${ORIGIN}/api/admin/schedules/special`,
      { headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    expect(dutySpecial.status).toBe(403);

    const dutyHolidays = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      { headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    expect(dutyHolidays.status).toBe(403);

    // Duty teacher denied on non-today override (403)
    const dutyFutureOverride = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      {
        method: "PUT",
        headers: dutyHeaders,
        body: JSON.stringify({
          date: TOMORROW,
          openScanTime: "06:00",
          arrivalStartTime: "07:15",
          lateToleranceMinutes: 10,
          closeScanTime: "08:30",
          reason: "Hujan deras pagi ini di sekitar sekolah.",
        }),
      },
      env,
    );
    expect(dutyFutureOverride.status).toBe(403);

    const dutyFutureDelete = await app.request(
      `${ORIGIN}/api/schedule/today-override?date=${TOMORROW}`,
      { method: "DELETE", headers: dutyHeaders },
      env,
    );
    expect(dutyFutureDelete.status).toBe(403);

    // Duty teacher succeeds on today override
    const dutyTodayOk = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      {
        method: "PUT",
        headers: dutyHeaders,
        body: JSON.stringify({
          openScanTime: "06:00",
          arrivalStartTime: "07:15",
          lateToleranceMinutes: 10,
          closeScanTime: "08:30",
          reason: "Hujan deras pagi ini, siswa datang bertahap.",
        }),
      },
      env,
    );
    expect(dutyTodayOk.status).toBe(200);

    // Admin gets 422 on non-today override
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const adminFutureOverride = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          date: TOMORROW,
          openScanTime: "06:00",
          arrivalStartTime: "07:15",
          lateToleranceMinutes: 10,
          closeScanTime: "08:30",
          reason: "Perubahan jam untuk besok.",
        }),
      },
      env,
    );
    expect(adminFutureOverride.status).toBe(422);

    const adminFutureDelete = await app.request(
      `${ORIGIN}/api/schedule/today-override?date=${TOMORROW}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(adminFutureDelete.status).toBe(422);

    // Non-admin / non-duty_teacher roles get 403 on today-override
    const deniedRoles: StaffRole[] = [
      "counselor",
      "homeroom_teacher",
      "tu",
      "headmaster",
      "vice_headmaster",
    ];
    for (const role of deniedRoles) {
      const headers = await makeStaffAuthHeaders({
        uid: `staff-denied-${role}`,
        name: `Staf ${role}`,
        username: `denied.${role}`,
        roles: [role],
      });
      const res = await app.request(
        `${ORIGIN}/api/schedule/today-override`,
        {
          method: "PUT",
          headers,
          body: JSON.stringify({
            openScanTime: "06:00",
            arrivalStartTime: "07:15",
            lateToleranceMinutes: 10,
            closeScanTime: "08:30",
            reason: "Tidak berwenang mengubah jam.",
          }),
        },
        env,
      );
      expect(res.status).toBe(403);
    }
  });

  it("rejects invalid arrival hours window order (BR-JAM-02) with 400", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // openScanTime > arrivalStartTime
    const badOverride = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          openScanTime: "07:30",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 0,
          closeScanTime: "08:00",
          reason: "Jam buka melebihi jam masuk.",
        }),
      },
      env,
    );
    expect(badOverride.status).toBe(400);

    // lateCutoff >= closeScanTime
    const badSpecial = await app.request(
      `${ORIGIN}/api/admin/schedules/special`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Jadwal tidak valid",
          startDate: TODAY,
          endDate: TOMORROW,
          openScanTime: "06:00",
          arrivalStartTime: "07:30",
          lateToleranceMinutes: 30,
          closeScanTime: "08:00",
          opensNonSchoolDays: false,
        }),
      },
      env,
    );
    expect(badSpecial.status).toBe(400);

    // Weekly schedule with bad Monday window
    const badWeekly = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          effectiveFrom: TODAY,
          days: {
            ...DEFAULT_WEEKLY_SCHEDULE_DAYS,
            mon: {
              isSchoolDay: true,
              openScanTime: "06:00",
              arrivalStartTime: "07:00",
              lateToleranceMinutes: 60,
              closeScanTime: "08:00",
            },
          },
        }),
      },
      env,
    );
    expect(badWeekly.status).toBe(400);
  });

  it("recalculates only qr_scan/manual present/late entries on today override put and revert", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });
    const dutyHeaders = await makeStaffAuthHeaders({
      uid: "staff-duty",
      name: "Budi Santoso, S.Pd.",
      username: "budi.piket",
      roles: ["duty_teacher"],
    });

    // Baseline weekly schedule: Wednesday arrival 07:00, tolerance 0 -> cutoff 07:00
    const weeklyRes = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          effectiveFrom: "2026-08-01",
          days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
          note: "Pola semester ganjil 2026/2027",
        }),
      },
      env,
    );
    expect(weeklyRes.status).toBe(201);

    // Seed summary doc to verify invalidation
    putDoc(`attendanceSummaries/${TODAY}`, { dateKey: TODAY });

    // Seed 5 entries:
    // 1. qr_scan late at 07:10 (should become present when cutoff moves to 07:20)
    seedAttendanceEntry({
      id: "stu-qr-late",
      studentName: "Aisyah Putri",
      status: "late",
      arrivalTime: "07:10",
      lateThresholdTime: "07:00",
      source: "qr_scan",
    });
    // 2. manual late at 07:15 (should become present when cutoff moves to 07:20)
    seedAttendanceEntry({
      id: "stu-manual-late",
      studentName: "Bima Prasetyo",
      status: "late",
      arrivalTime: "07:15",
      lateThresholdTime: "07:00",
      source: "manual",
      reason: "Kartu tertinggal di rumah.",
    });
    // 3. qr_scan still late at 07:25 (status stays late, lateThresholdTime updates to 07:20)
    seedAttendanceEntry({
      id: "stu-qr-still-late",
      studentName: "Citra Lestari",
      status: "late",
      arrivalTime: "07:25",
      lateThresholdTime: "07:00",
      source: "qr_scan",
    });
    // 4. correction late at 07:10 (MUST NEVER be touched)
    seedAttendanceEntry({
      id: "stu-corrected",
      studentName: "Dimas Saputra",
      status: "late",
      arrivalTime: "07:10",
      lateThresholdTime: "07:00",
      source: "correction",
      reason: "Koreksi manual wali kelas.",
    });
    // 5. excused without arrivalTime (MUST NEVER be touched)
    seedAttendanceEntry({
      id: "stu-excused",
      studentName: "Eka Rahma",
      status: "excused",
      arrivalTime: null,
      lateThresholdTime: "07:00",
      source: "correction",
      reason: "Izin acara keluarga.",
    });
    // 6. sick with qr_scan source (edge guard: status !== present/late -> MUST NEVER be touched)
    seedAttendanceEntry({
      id: "stu-sick-qr",
      studentName: "Farhan Nugroho",
      status: "sick",
      arrivalTime: "07:08",
      lateThresholdTime: "07:00",
      source: "qr_scan",
    });

    const putRes = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      {
        method: "PUT",
        headers: dutyHeaders,
        body: JSON.stringify({
          openScanTime: "06:00",
          arrivalStartTime: "07:00",
          lateToleranceMinutes: 20,
          closeScanTime: "08:30",
          reason: "Hujan lebat sejak pukul 06.15 WIB.",
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      override: TodayScheduleOverride;
      effectiveSchedule: EffectiveArrivalSchedule;
      recalculatedCount: number;
    };
    expect(putBody.override.actorRole).toBe("duty_teacher");
    expect(putBody.effectiveSchedule.scheduleSource).toBe("today_override");
    expect(putBody.effectiveSchedule.lateCutoff).toBe("07:20");
    expect(putBody.recalculatedCount).toBe(3);

    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-qr-late`),
    ).toMatchObject({
      status: "present",
      lateThresholdTime: "07:20",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-manual-late`),
    ).toMatchObject({
      status: "present",
      lateThresholdTime: "07:20",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-qr-still-late`),
    ).toMatchObject({
      status: "late",
      lateThresholdTime: "07:20",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-corrected`),
    ).toMatchObject({
      status: "late",
      lateThresholdTime: "07:00",
      source: "correction",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-excused`),
    ).toMatchObject({
      status: "excused",
      lateThresholdTime: "07:00",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-sick-qr`),
    ).toMatchObject({
      status: "sick",
      lateThresholdTime: "07:00",
    });
    expect(docs.has(`attendanceSummaries/${TODAY}`)).toBe(false);

    // Verify activity log recorded
    const logActions = [...docs.entries()]
      .filter(([path]) => path.startsWith("activityLogs/"))
      .map(([, doc]) => decodeFirestoreFields(doc.fields).action);
    expect(logActions).toContain("schedule_override");

    // GET today-override reflects active override
    const getOverride = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      { headers: { Cookie: dutyHeaders.Cookie ?? "" } },
      env,
    );
    expect(getOverride.status).toBe(200);
    expect(await getOverride.json()).toMatchObject({
      dateKey: TODAY,
      override: { lateToleranceMinutes: 20 },
      effectiveSchedule: { lateCutoff: "07:20", hasTodayOverride: true },
    });

    // DELETE reverts override and recalculates back to weekly cutoff 07:00
    const deleteRes = await app.request(
      `${ORIGIN}/api/schedule/today-override`,
      { method: "DELETE", headers: dutyHeaders },
      env,
    );
    expect(deleteRes.status).toBe(200);
    const deleteBody = (await deleteRes.json()) as {
      ok: true;
      dateKey: string;
      effectiveSchedule: EffectiveArrivalSchedule;
      recalculatedCount: number;
    };
    expect(deleteBody.ok).toBe(true);
    expect(deleteBody.effectiveSchedule.scheduleSource).toBe("weekly");
    expect(deleteBody.effectiveSchedule.lateCutoff).toBe("07:00");
    expect(deleteBody.recalculatedCount).toBe(3);

    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-qr-late`),
    ).toMatchObject({
      status: "late",
      lateThresholdTime: "07:00",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-manual-late`),
    ).toMatchObject({
      status: "late",
      lateThresholdTime: "07:00",
    });
    expect(
      readDoc<AttendanceEntryRecord>(`attendanceDays/${TODAY}/entries/stu-corrected`),
    ).toMatchObject({
      status: "late",
      lateThresholdTime: "07:00",
    });
  });

  it("supports admin weekly/special schedule CRUD and precedence with opensNonSchoolDays", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // Create weekly schedule
    const weeklyPost = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          effectiveFrom: "2026-08-01",
          days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
          note: "Pola normal",
        }),
      },
      env,
    );
    expect(weeklyPost.status).toBe(201);
    const weeklyList = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const weeklyListBody = (await weeklyList.json()) as {
      weeklySchedules: WeeklyScheduleVersion[];
    };
    expect(weeklyListBody.weeklySchedules).toHaveLength(1);

    // Create special schedule covering today and Sunday 2026-08-23
    const specialPost = await app.request(
      `${ORIGIN}/api/admin/schedules/special`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Jadwal Asesmen",
          startDate: TODAY,
          endDate: "2026-08-23",
          openScanTime: "06:30",
          arrivalStartTime: "07:30",
          lateToleranceMinutes: 15,
          closeScanTime: "09:00",
          opensNonSchoolDays: true,
        }),
      },
      env,
    );
    expect(specialPost.status).toBe(201);
    const specialBody = (await specialPost.json()) as { specialSchedule: SpecialScheduleRecord };
    const specialId = specialBody.specialSchedule.id;

    // Effective schedule on Sunday 2026-08-23 is opened by special schedule
    const sundayRes = await app.request(
      `${ORIGIN}/api/schedule/effective?date=2026-08-23`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const sundayBody = (await sundayRes.json()) as { schedule: EffectiveArrivalSchedule };
    expect(sundayBody.schedule.isSchoolDay).toBe(true);
    expect(sundayBody.schedule.isForcedOpen).toBe(true);
    expect(sundayBody.schedule.scheduleSource).toBe("special");
    expect(sundayBody.schedule.lateCutoff).toBe("07:45");

    // Patch special schedule
    const patchRes = await app.request(
      `${ORIGIN}/api/admin/schedules/special/${specialId}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Jadwal Asesmen Revisi",
          lateToleranceMinutes: 5,
        }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toMatchObject({
      specialSchedule: { id: specialId, name: "Jadwal Asesmen Revisi", lateToleranceMinutes: 5 },
    });

    // Delete special schedule -> reverts today to weekly
    const delRes = await app.request(
      `${ORIGIN}/api/admin/schedules/special/${specialId}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(delRes.status).toBe(200);
    const todayAfter = await app.request(
      `${ORIGIN}/api/schedule/effective`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const todayAfterBody = (await todayAfter.json()) as { schedule: EffectiveArrivalSchedule };
    expect(todayAfterBody.schedule.scheduleSource).toBe("weekly");
  });

  it("coexists multiple scoped holidays on the same date, filters by scope, deletes only targeted scopedId, and protects from kalender import", async () => {
    const adminHeaders = await makeStaffAuthHeaders({
      uid: "staff-admin",
      name: "Rina Kusuma, S.Pd.",
      username: "admin.rina",
      roles: ["admin"],
    });

    // 1. Add Grade 9 holiday on 2026-08-25
    const gradeRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-25",
          endDate: "2026-08-25",
          name: "Study tour kelas 9",
          type: "holiday",
          kind: "school",
          scope: "grade",
          grades: [9],
        }),
      },
      env,
    );
    expect(gradeRes.status).toBe(201);
    const gradeBody = (await gradeRes.json()) as { holiday: SchoolDayEntry };
    const gradeScopedId = getScopedHolidays(gradeBody.holiday)[0]?.id;
    expect(gradeScopedId).toBeTruthy();

    // 2. Add Class 7A holiday on the SAME date 2026-08-25
    const classRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-25",
          endDate: "2026-08-25",
          name: "Renovasi ruang 7A",
          type: "holiday",
          kind: "school",
          scope: "class",
          classIds: ["2026-2027_7a"],
        }),
      },
      env,
    );
    expect(classRes.status).toBe(201);
    const classBody = (await classRes.json()) as { holiday: SchoolDayEntry };
    const scopedOnDate = getScopedHolidays(classBody.holiday);
    expect(scopedOnDate).toHaveLength(2);
    const classItem = scopedOnDate.find((item) => item.scope === "class");
    expect(classItem?.classNames).toEqual(["7A"]);
    expect(classItem?.classIds).toEqual(["2026-2027_7a"]);

    // 3. Add a school-wide holiday on 2026-08-26 for scope filtering check
    await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-26",
          endDate: "2026-08-26",
          name: "Rapat dewan guru",
          type: "holiday",
          kind: "school",
          scope: "school",
        }),
      },
      env,
    );

    const schoolFiltered = await app.request(
      `${ORIGIN}/api/admin/holidays?scope=school`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const schoolBody = (await schoolFiltered.json()) as { holidays: SchoolDayEntry[] };
    expect(schoolBody.holidays.map((h) => h.date)).toEqual(["2026-08-26"]);

    const gradeFiltered = await app.request(
      `${ORIGIN}/api/admin/holidays?scope=grade`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const gradeFilterBody = (await gradeFiltered.json()) as { holidays: SchoolDayEntry[] };
    expect(gradeFilterBody.holidays.map((h) => h.date)).toEqual(["2026-08-25"]);

    const classFiltered = await app.request(
      `${ORIGIN}/api/admin/holidays?scope=class`,
      { headers: { Cookie: adminHeaders.Cookie ?? "" } },
      env,
    );
    const classFilterBody = (await classFiltered.json()) as { holidays: SchoolDayEntry[] };
    expect(classFilterBody.holidays.map((h) => h.date)).toEqual(["2026-08-25"]);

    // 4. Delete ONLY Grade 9 scoped item -> Class 7A holiday remains intact!
    const delGradeOnly = await app.request(
      `${ORIGIN}/api/admin/holidays/2026-08-25?scopedId=${encodeURIComponent(gradeScopedId ?? "")}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(delGradeOnly.status).toBe(200);
    const afterDelete = readDoc<SchoolDayEntry>("schoolDays/2026-08-25");
    expect(afterDelete).not.toBeNull();
    expect(afterDelete?.scope).toBe("class");
    expect(afterDelete?.name).toBe("Renovasi ruang 7A");
    expect(getScopedHolidays(afterDelete)).toHaveLength(1);
    expect(getScopedHolidays(afterDelete)[0]?.scope).toBe("class");

    // 5. Delete remaining Class 7A scoped item -> document removed cleanly
    const delClassOnly = await app.request(
      `${ORIGIN}/api/admin/holidays/2026-08-25?scopedId=${encodeURIComponent(classItem?.id ?? "")}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(delClassOnly.status).toBe(200);
    expect(docs.has("schoolDays/2026-08-25")).toBe(false);

    // 6. Scoped holiday on a national holiday date (2026-12-25) is classified as adminModified by kalender import
    await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-12-25",
          endDate: "2026-12-25",
          name: "Kegiatan khusus kelas 9",
          type: "holiday",
          kind: "school",
          scope: "grade",
          grades: [9],
        }),
      },
      env,
    );
    const previewRes = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ academicYear: "2026/2027", preview: true }),
      },
      env,
    );
    const previewBody = (await previewRes.json()) as {
      adminModified: Array<{ date: string }>;
    };
    expect(previewBody.adminModified.some((item) => item.date === "2026-12-25")).toBe(true);

    // New imported rows get scope: "school"
    const importRes = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          academicYear: "2026/2027",
          preview: false,
          includeDates: ["2026-08-17", "2026-12-25"],
        }),
      },
      env,
    );
    const importBody = (await importRes.json()) as {
      addedCount: number;
      skippedAdminModifiedCount: number;
      holidays: SchoolDayEntry[];
    };
    expect(importBody.skippedAdminModifiedCount).toBe(1);
    expect(importBody.holidays.every((item) => item.scope === "school")).toBe(true);
    expect(readDoc<SchoolDayEntry>("schoolDays/2026-12-25")?.scope).toBe("grade");
  });
});
