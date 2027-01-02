import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffRole } from "../../shared/domain.ts";
import {
  type AnnouncementRecord,
  type ClassScheduleRecord,
  FORBIDDEN_PUBLIC_PII_KEYS,
  PUBLIC_CACHE_CONTROL,
  type PublicOverview,
  type PublicSchedulesResponse,
  type StaffClassSchedulesResponse,
  type SubjectRecord,
} from "../../shared/public-info.ts";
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
import { resetAllPublicRateLimits } from "../lib/rate-limit.ts";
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

function collectObjectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectObjectKeys(item, keys);
    }
    return keys;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      keys.add(key);
      collectObjectKeys(nested, keys);
    }
  }
  return keys;
}

function createMockR2Bucket(): R2Bucket {
  return {
    get: async () => null,
    put: async () => ({}),
    delete: async () => undefined,
    list: async () => ({ objects: [], truncated: false, delimitedPrefixes: [] }),
  } as unknown as R2Bucket;
}

describe("ADP-P6 public zero-PII endpoints, rate limiting, schedules, and admin CRUD", () => {
  const PROJECT_ID = "prima-adp-p6-test";
  const SESSION_SECRET = "abcdef0123456789abcdef0123456789abcdef0123456789";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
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
    email?: string | null;
    nip?: string | null;
  }): Promise<Record<string, string>> {
    const nowIso = "2026-07-01T00:00:00.000Z";
    const staffDoc: StoredStaffDoc = {
      uid: staff.uid,
      name: staff.name,
      username: staff.username,
      nip: staff.nip ?? null,
      allowedGoogleEmail: staff.email ?? null,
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

  function seedBaseSchool(): void {
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      schoolName: "SMP Negeri 1 Dawe Kudus",
      schoolAddress: "Jl. Raya Dawe No. 10",
      schoolCity: "Kudus",
      timezone: "Asia/Jakarta",
      lateThresholdTime: "07:00",
      effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
      academicYear: "2026/2027",
      activeSchoolYearId: "2026-2027",
      publicRecapEnabled: true,
    });

    putDoc("weeklySchedules/v1", {
      id: "v1",
      effectiveFrom: "2026-07-01",
      days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
      note: "Pola default uji",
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
    putDoc("classes/2026-2027_9a", {
      id: "2026-2027_9a",
      name: "9A",
      grade: 9,
      academicYear: "2026/2027",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    // Fictional students containing sensitive PII values for negative-PII assertions
    putDoc("students/stu-aisyah", {
      id: "stu-aisyah",
      nisn: "0098765431",
      nis: "2609001",
      name: "Aisyah Rahasia Ramadhani",
      fullName: "Aisyah Rahasia Ramadhani",
      nameLower: "aisyah rahasia ramadhani",
      gender: "P",
      birthDate: "2013-05-14",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      parentWhatsapp: "6281112223334",
      parentName: "Siti OrangTua Rahasia",
      address: "Desa Rahasia RT 99 RW 88",
      photoUpdatedAt: "2026-08-18T00:00:00.000Z",
      lastAttendanceDate: "2026-08-19",
      activePeriods: [{ startDate: "2026-07-13", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });

    putDoc("students/stu-bima", {
      id: "stu-bima",
      nisn: "0098765432",
      nis: "2609002",
      name: "Bima Rahasia Nugraha",
      fullName: "Bima Rahasia Nugraha",
      nameLower: "bima rahasia nugraha",
      gender: "L",
      birthDate: "2013-08-21",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      active: true,
      parentWhatsapp: "6285556667778",
      parentName: "Slamet Wali Rahasia",
      address: "Jalan Pribadi No 77",
      photoUpdatedAt: "2026-08-18T01:00:00.000Z",
      lastAttendanceDate: null,
      activePeriods: [{ startDate: "2026-07-13", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });

    putDoc("students/stu-citra", {
      id: "stu-citra",
      nisn: "0098765433",
      nis: "2609003",
      name: "Citra Rahasia Lestari",
      fullName: "Citra Rahasia Lestari",
      nameLower: "citra rahasia lestari",
      gender: "P",
      birthDate: "2011-02-10",
      classId: "2026-2027_9a",
      className: "9A",
      academicYear: "2026/2027",
      active: true,
      parentWhatsapp: "6289990001112",
      parentName: "Rini Wali Sembilan",
      address: "Komplek Privat 99",
      photoUpdatedAt: "2026-08-18T02:00:00.000Z",
      lastAttendanceDate: null,
      activePeriods: [{ startDate: "2026-07-13", endDate: null }],
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
      createdBy: "staff-admin",
      updatedBy: "staff-admin",
    });

    putDoc("attendanceDays/2026-08-19/entries/stu-aisyah", {
      id: "stu-aisyah",
      dateKey: "2026-08-19",
      studentId: "stu-aisyah",
      nisn: "0098765431",
      studentName: "Aisyah Rahasia Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      status: "present",
      arrivalTime: "06:48",
      lateThresholdTime: "07:00",
      source: "qr_scan",
      reason: "Catatan internal scan",
      recordedAt: "2026-08-18T23:48:00.000Z",
      recordedBy: "staff-duty",
      recordedByName: "Budi Piket",
      updatedAt: "2026-08-18T23:48:00.000Z",
      updatedBy: "staff-duty",
    });

    putDoc("leaveRequests/leave-secret-1", {
      id: "leave-secret-1",
      studentId: "stu-bima",
      nisn: "0098765432",
      studentName: "Bima Rahasia Nugraha",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: "2026/2027",
      type: "sakit",
      startDate: "2026-08-19",
      endDate: "2026-08-19",
      description: "DIAGNOSA MEDIS RAHASIA DEMAM TINGGI",
      status: "approved",
      attachments: [],
      createdBy: "staff-admin",
      createdByName: "Admin Rahasia",
      createdAt: "2026-08-19T00:00:00.000Z",
      updatedAt: "2026-08-19T00:00:00.000Z",
      history: [],
    });

    putDoc("staff/staff-secret-email", {
      uid: "staff-secret-email",
      name: "Guru Rahasia",
      username: "guru.rahasia",
      nip: "198705142010012099",
      allowedGoogleEmail: "rahasia.staf@contoh.sch.id",
      hasPassword: true,
      roles: ["counselor"],
      active: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    putDoc("subjects/sub-mtk", {
      id: "sub-mtk",
      code: "MTK",
      name: "Matematika",
      active: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    putDoc("subjects/sub-bin", {
      id: "sub-bin",
      code: "BIN",
      name: "Bahasa Indonesia",
      active: true,
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    });

    putDoc("classSchedules/2026-2027_7a", {
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      schoolYear: "2026/2027",
      slots: [
        {
          dayOfWeek: 1,
          period: 1,
          startTime: "07:00",
          endTime: "07:40",
          subjectId: "sub-mtk",
          subjectCode: "MTK",
          subjectName: "Matematika",
          teacherName: "Ibu Rina",
        },
      ],
      updatedBy: "staff-secret-email",
      updatedByName: "Guru Rahasia",
      updatedAt: "2026-07-15T00:00:00.000Z",
    });
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    // Wednesday 2026-08-19 07:30 WIB (before 08:00 closeScanTime)
    vi.setSystemTime(new Date("2026-08-19T00:30:00.000Z"));
    clearGoogleTokenCache();
    resetAllPublicRateLimits();
    docs = new Map();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const serviceAccount = {
      type: "service_account",
      project_id: PROJECT_ID,
      client_email: "svc@prima-adp-p6-test.iam.gserviceaccount.com",
      private_key: svcPkcs8,
      token_uri: "https://oauth2.googleapis.com/token",
    };

    env = {
      STORAGE: createMockR2Bucket(),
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

          if (decodedPath.startsWith(dbPrefix)) {
            const relPath = decodedPath.slice(dbPrefix.length);
            if (method === "GET") {
              const doc = docs.get(relPath);
              if (!doc) {
                return new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), {
                  status: 404,
                });
              }
              return new Response(
                JSON.stringify({ name: `${dbPrefix}${relPath}`, fields: doc.fields }),
                {
                  status: 200,
                },
              );
            }
            if (method === "PATCH") {
              const body = JSON.parse(String(init?.body ?? "{}")) as {
                fields?: Record<string, FirestoreValue>;
              };
              docs.set(relPath, { fields: body.fields ?? {} });
              return new Response(
                JSON.stringify({ name: `${dbPrefix}${relPath}`, fields: body.fields ?? {} }),
                { status: 200 },
              );
            }
            if (method === "DELETE") {
              docs.delete(relPath);
              return new Response("{}", { status: 200 });
            }
          }
        }

        return new Response("Not Found", { status: 404 });
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("manages announcements, subjects, and class schedules with audit logs and validation", async () => {
    const adminHeaders = await makeAuthHeaders({
      uid: "staff-admin",
      name: "Admin Utama",
      username: "admin.utama",
      roles: ["admin"],
      email: "admin.rahasia@contoh.sch.id",
    });

    // Announcements CRUD
    const createAnnRes = await app.request(
      `${ORIGIN}/api/admin/announcements`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          title: "Jadwal Upacara",
          body: "Upacara bendera dimulai pukul 06.45 WIB.",
          isPublished: true,
          publishStartAt: "2026-08-18",
          publishEndAt: "2026-08-25",
        }),
      },
      env,
    );
    expect(createAnnRes.status).toBe(201);
    const { announcement } = (await createAnnRes.json()) as { announcement: AnnouncementRecord };
    expect(announcement.title).toBe("Jadwal Upacara");

    const patchAnnRes = await app.request(
      `${ORIGIN}/api/admin/announcements/${announcement.id}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ title: "Jadwal Upacara Senin", isPublished: false }),
      },
      env,
    );
    expect(patchAnnRes.status).toBe(200);
    expect(
      ((await patchAnnRes.json()) as { announcement: AnnouncementRecord }).announcement.isPublished,
    ).toBe(false);

    const listAnnRes = await app.request(
      `${ORIGIN}/api/admin/announcements`,
      { method: "GET", headers: adminHeaders },
      env,
    );
    expect(listAnnRes.status).toBe(200);
    expect(
      ((await listAnnRes.json()) as { announcements: AnnouncementRecord[] }).announcements,
    ).toHaveLength(1);

    const deleteAnnRes = await app.request(
      `${ORIGIN}/api/admin/announcements/${announcement.id}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(deleteAnnRes.status).toBe(200);

    // Subjects CRUD + duplicate code 409 + in-use delete 409
    const dupSubRes = await app.request(
      `${ORIGIN}/api/admin/subjects`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ code: "mtk", name: "Matematika Duplikat", active: true }),
      },
      env,
    );
    expect(dupSubRes.status).toBe(409);

    const inUseDeleteRes = await app.request(
      `${ORIGIN}/api/admin/subjects/sub-mtk`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(inUseDeleteRes.status).toBe(409);

    const createSubRes = await app.request(
      `${ORIGIN}/api/admin/subjects`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ code: "ipa", name: "Ilmu Pengetahuan Alam", active: true }),
      },
      env,
    );
    expect(createSubRes.status).toBe(201);
    const { subject } = (await createSubRes.json()) as { subject: SubjectRecord };
    expect(subject.code).toBe("IPA");

    const patchSubRes = await app.request(
      `${ORIGIN}/api/admin/subjects/${subject.id}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ name: "IPA Terpadu" }),
      },
      env,
    );
    expect(patchSubRes.status).toBe(200);

    const deleteSubRes = await app.request(
      `${ORIGIN}/api/admin/subjects/${subject.id}`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(deleteSubRes.status).toBe(200);

    // Class schedule upsert + overlap rejection
    const overlapRes = await app.request(
      `${ORIGIN}/api/admin/schedules/classes/2026-2027_7a`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          slots: [
            { dayOfWeek: 1, period: 1, startTime: "07:00", endTime: "07:50", subjectId: "sub-mtk" },
            { dayOfWeek: 1, period: 2, startTime: "07:40", endTime: "08:20", subjectId: "sub-bin" },
          ],
        }),
      },
      env,
    );
    expect(overlapRes.status).toBe(400);

    const putScheduleRes = await app.request(
      `${ORIGIN}/api/admin/schedules/classes/2026-2027_7a`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          slots: [
            {
              dayOfWeek: 1,
              period: 2,
              startTime: "07:40",
              endTime: "08:20",
              subjectId: "sub-bin",
              teacherName: "Pak Dodi",
            },
            {
              dayOfWeek: 1,
              period: 1,
              startTime: "07:00",
              endTime: "07:40",
              subjectId: "sub-mtk",
              teacherName: "Ibu Rina",
            },
          ],
        }),
      },
      env,
    );
    expect(putScheduleRes.status).toBe(200);
    const { schedule } = (await putScheduleRes.json()) as { schedule: ClassScheduleRecord };
    expect(schedule.slots.map((slot) => slot.period)).toEqual([1, 2]);
    expect(schedule.slots[0]?.subjectName).toBe("Matematika");

    const actions = listDocs("activityLogs").map((entry) => entry.data.action);
    expect(actions).toContain("announcement_created");
    expect(actions).toContain("announcement_updated");
    expect(actions).toContain("announcement_deleted");
    expect(actions).toContain("subject_created");
    expect(actions).toContain("subject_updated");
    expect(actions).toContain("subject_deleted");
    expect(actions).toContain("class_schedule_updated");
  });

  it("enforces RBAC: non-admin gets 403 on CRUD, unauthenticated gets 401, all 7 staff roles read /api/schedules/classes", async () => {
    const unauthAdmin = await app.request(
      `${ORIGIN}/api/admin/announcements`,
      { method: "GET" },
      env,
    );
    expect(unauthAdmin.status).toBe(401);
    const unauthStaffSched = await app.request(
      `${ORIGIN}/api/schedules/classes`,
      { method: "GET" },
      env,
    );
    expect(unauthStaffSched.status).toBe(401);

    const nonAdminRoles: StaffRole[] = [
      "headmaster",
      "vice_headmaster",
      "tu",
      "counselor",
      "duty_teacher",
      "homeroom_teacher",
    ];

    for (const role of nonAdminRoles) {
      const headers = await makeAuthHeaders({
        uid: `staff-${role}`,
        name: `Staf ${role}`,
        username: `staf.${role}`,
        roles: [role],
      });

      expect(
        (await app.request(`${ORIGIN}/api/admin/announcements`, { method: "GET", headers }, env))
          .status,
      ).toBe(403);
      expect(
        (
          await app.request(
            `${ORIGIN}/api/admin/subjects`,
            {
              method: "POST",
              headers,
              body: JSON.stringify({ code: "PKN", name: "PPKn", active: true }),
            },
            env,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await app.request(
            `${ORIGIN}/api/admin/schedules/classes/2026-2027_7a`,
            { method: "PUT", headers, body: JSON.stringify({ slots: [] }) },
            env,
          )
        ).status,
      ).toBe(403);

      const staffRead = await app.request(
        `${ORIGIN}/api/schedules/classes?classId=2026-2027_7a`,
        { method: "GET", headers },
        env,
      );
      expect(staffRead.status).toBe(200);
      const body = (await staffRead.json()) as StaffClassSchedulesResponse;
      expect(body.schedule?.className).toBe("7A");
    }

    const adminHeaders = await makeAuthHeaders({
      uid: "staff-admin-read",
      name: "Admin Baca",
      username: "admin.baca",
      roles: ["admin"],
    });
    expect(
      (
        await app.request(
          `${ORIGIN}/api/schedules/classes`,
          { method: "GET", headers: adminHeaders },
          env,
        )
      ).status,
    ).toBe(200);
  });

  it("returns zero-PII cached public overview & schedules with active announcement filtering, not-final notice, closed-day, and scoped holiday handling", async () => {
    putDoc("announcements/ann-active", {
      id: "ann-active",
      title: "Pengumuman Aktif",
      body: "Mohon hadir tepat waktu.",
      isPublished: true,
      publishStartAt: "2026-08-01",
      publishEndAt: "2026-08-31",
      createdBy: "staff-secret-email",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
    });
    putDoc("announcements/ann-draft", {
      id: "ann-draft",
      title: "Pengumuman Draf Rahasia",
      body: "Tidak boleh muncul di publik.",
      isPublished: false,
      publishStartAt: null,
      publishEndAt: null,
      createdBy: "staff-secret-email",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
    });
    putDoc("announcements/ann-future", {
      id: "ann-future",
      title: "Pengumuman Masa Depan",
      body: "Belum mulai tayang.",
      isPublished: true,
      publishStartAt: "2026-08-25",
      publishEndAt: null,
      createdBy: "staff-secret-email",
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-18T00:00:00.000Z",
    });
    putDoc("announcements/ann-expired", {
      id: "ann-expired",
      title: "Pengumuman Kedaluwarsa",
      body: "Sudah selesai masa tayang.",
      isPublished: true,
      publishStartAt: "2026-07-01",
      publishEndAt: "2026-08-10",
      createdBy: "staff-secret-email",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-10T00:00:00.000Z",
    });

    // Grade 9 scoped holiday today
    putDoc("schoolDays/2026-08-19", {
      date: "2026-08-19",
      name: "Asesmen kelas 9",
      type: "holiday",
      kind: "school",
      source: "manual",
      groupId: null,
      scope: "grade",
      grades: [9],
      updatedAt: "2026-08-18T00:00:00.000Z",
      updatedBy: "staff-admin",
    });

    // 07:30 WIB (before 08:00 closeScanTime) -> isFinal false
    const overviewRes = await app.request(`${ORIGIN}/api/public/overview`, { method: "GET" }, env);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.headers.get("Cache-Control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(overviewRes.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const overviewRaw = await overviewRes.text();
    const overview = JSON.parse(overviewRaw) as PublicOverview;

    expect(overview.announcements.map((a) => a.title)).toEqual(["Pengumuman Aktif"]);
    expect(overview.todayAttendance?.isFinal).toBe(false);
    expect(overview.todayAttendance?.todayNotFinalNotice).toBe(
      "Data hari ini belum final (pukul 07.30 WIB)",
    );

    const class7a = overview.todayAttendance?.classes.find((c) => c.className === "7A");
    expect(class7a).toMatchObject({
      hadir: 1,
      sakit: 1,
      belumHadir: 0,
      isClosed: false,
    });
    const class9a = overview.todayAttendance?.classes.find((c) => c.className === "9A");
    expect(class9a).toMatchObject({
      isClosed: true,
      closedReason: "Asesmen kelas 9",
      activeStudents: 0,
      attendancePercent: null,
    });

    const schedulesRes = await app.request(
      `${ORIGIN}/api/public/schedules?classId=2026-2027_7a`,
      { method: "GET" },
      env,
    );
    expect(schedulesRes.status).toBe(200);
    expect(schedulesRes.headers.get("Cache-Control")).toBe(PUBLIC_CACHE_CONTROL);
    expect(schedulesRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const schedulesRaw = await schedulesRes.text();
    const schedules = JSON.parse(schedulesRaw) as PublicSchedulesResponse;
    expect(schedules.schedule?.className).toBe("7A");
    expect(schedules.schedule?.slots[0]?.subjectName).toBe("Matematika");

    // Negative-PII automated assertions across keys AND raw serialized values
    const sensitiveValues = [
      "0098765431",
      "0098765432",
      "0098765433",
      "2609001",
      "Aisyah Rahasia Ramadhani",
      "Bima Rahasia Nugraha",
      "Citra Rahasia Lestari",
      "6281112223334",
      "6285556667778",
      "Siti OrangTua Rahasia",
      "Desa Rahasia RT 99 RW 88",
      "rahasia.staf@contoh.sch.id",
      "DIAGNOSA MEDIS RAHASIA DEMAM TINGGI",
      "198705142010012099",
      "guru.rahasia",
      "Pengumuman Draf Rahasia",
      "Catatan internal scan",
    ];

    for (const [label, parsed, raw] of [
      ["overview", overview, overviewRaw],
      ["schedules", schedules, schedulesRaw],
    ] as const) {
      const keys = collectObjectKeys(parsed);
      for (const forbiddenKey of FORBIDDEN_PUBLIC_PII_KEYS) {
        expect(keys.has(forbiddenKey), `${label} leaked key ${forbiddenKey}`).toBe(false);
      }
      for (const secret of sensitiveValues) {
        expect(raw.includes(secret), `${label} leaked value ${secret}`).toBe(false);
      }
    }

    // After 08:00 closeScanTime -> isFinal true
    vi.setSystemTime(new Date("2026-08-19T02:00:00.000Z"));
    const finalOverviewRes = await app.request(
      `${ORIGIN}/api/public/overview`,
      { method: "GET" },
      env,
    );
    const finalOverview = (await finalOverviewRes.json()) as PublicOverview;
    expect(finalOverview.todayAttendance?.isFinal).toBe(true);
    expect(finalOverview.todayAttendance?.todayNotFinalNotice).toBeNull();

    // School-wide holiday
    putDoc("schoolDays/2026-08-19", {
      date: "2026-08-19",
      name: "Libur Nasional Uji",
      type: "holiday",
      kind: "national",
      source: "manual",
      groupId: null,
      scope: "school",
      updatedAt: "2026-08-19T01:00:00.000Z",
      updatedBy: "staff-admin",
    });
    const holidayOverview = (await (
      await app.request(`${ORIGIN}/api/public/overview`, { method: "GET" }, env)
    ).json()) as PublicOverview;
    expect(holidayOverview.todayAttendance?.isSchoolDay).toBe(false);
    expect(holidayOverview.todayAttendance?.holidayName).toBe("Libur Nasional Uji");

    // publicRecapEnabled: false hides todayAttendance
    putDoc("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      publicRecapEnabled: false,
    });
    const hiddenRecap = (await (
      await app.request(`${ORIGIN}/api/public/overview`, { method: "GET" }, env)
    ).json()) as PublicOverview;
    expect(hiddenRecap.publicRecapEnabled).toBe(false);
    expect(hiddenRecap.todayAttendance).toBeNull();
  });

  it("enforces 300 req/min/IP rate limiting on /api/public/* with Retry-After and per-IP isolation", async () => {
    for (let i = 0; i < 300; i += 1) {
      const res = await app.request(
        `${ORIGIN}/api/public/overview`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } },
        env,
      );
      expect(res.status).toBe(200);
    }

    const blocked = await app.request(
      `${ORIGIN}/api/public/overview`,
      { method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } },
      env,
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(blocked.headers.get("Cache-Control")).toBe("no-store");

    const otherIp = await app.request(
      `${ORIGIN}/api/public/overview`,
      { method: "GET", headers: { "cf-connecting-ip": "203.0.113.20" } },
      env,
    );
    expect(otherIp.status).toBe(200);

    // Advance past 60s window -> allowed again
    vi.advanceTimersByTime(61_000);
    const resetRes = await app.request(
      `${ORIGIN}/api/public/overview`,
      { method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } },
      env,
    );
    expect(resetRes.status).toBe(200);
  });

  it("caches 200 /api/public/* responses for 60s via canonical keys and never caches errors", async () => {
    const store = new Map<string, Response>();
    const mockCache = {
      async match(request: Request) {
        const saved = store.get(request.url);
        return saved ? saved.clone() : undefined;
      },
      async put(request: Request, response: Response) {
        store.set(request.url, response.clone());
      },
    };
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: { default: mockCache },
    });

    try {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const first = await app.request(
        `${ORIGIN}/api/public/overview?random=1`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.30" } },
        env,
      );
      expect(first.status).toBe(200);
      expect(store.has(`${ORIGIN}/api/public/overview`)).toBe(true);
      const callsAfterFirst = fetchSpy.mock.calls.length;
      expect(callsAfterFirst).toBeGreaterThan(0);

      // Unknown query param hits the canonical cache key with zero extra Firestore calls
      const second = await app.request(
        `${ORIGIN}/api/public/overview?random=2`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.30" } },
        env,
      );
      expect(second.status).toBe(200);
      expect(second.headers.get("Cache-Control")).toBe(PUBLIC_CACHE_CONTROL);
      expect(fetchSpy.mock.calls.length).toBe(callsAfterFirst);

      // Separate ?classId= cache keys and non-200 never cached
      const schedMissing = await app.request(
        `${ORIGIN}/api/public/schedules?classId=missing-class`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.30" } },
        env,
      );
      expect(schedMissing.status).toBe(404);
      expect(store.has(`${ORIGIN}/api/public/schedules?classId=missing-class`)).toBe(false);

      const schedAll = await app.request(
        `${ORIGIN}/api/public/schedules?ignored=1`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.30" } },
        env,
      );
      expect(schedAll.status).toBe(200);
      expect(store.has(`${ORIGIN}/api/public/schedules`)).toBe(true);
      const callsAfterSched = fetchSpy.mock.calls.length;

      const schedAllHit = await app.request(
        `${ORIGIN}/api/public/schedules?ignored=2`,
        { method: "GET", headers: { "cf-connecting-ip": "203.0.113.30" } },
        env,
      );
      expect(schedAllHit.status).toBe(200);
      expect(fetchSpy.mock.calls.length).toBe(callsAfterSched);
      fetchSpy.mockRestore();
    } finally {
      if (origDescriptor) {
        Object.defineProperty(globalThis, "caches", origDescriptor);
      } else {
        delete (globalThis as { caches?: unknown }).caches;
      }
    }
  });
});
