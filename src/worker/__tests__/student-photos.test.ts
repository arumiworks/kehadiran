import { exportPKCS8, generateKeyPair } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudentRecord } from "../../shared/students.ts";
import { app } from "../index.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { resetAllLoginRateLimits } from "../lib/rate-limit.ts";
import {
  detectStudentPhotoContentType,
  STUDENT_PHOTO_MAX_BYTES,
  validateStudentPhotoUpload,
} from "../lib/student-photo.ts";

interface MockDoc {
  fields: Record<string, FirestoreValue>;
}

/** 1×1 PNG transparan. Bukan foto siswa. */
const TINY_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

const TINY_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

function createMockR2Bucket(): {
  bucket: R2Bucket;
  objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata; etag: string }>;
} {
  const objects = new Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata; etag: string }>();

  const bucket = {
    put: async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      opts?: R2PutOptions,
    ) => {
      const buffer =
        value instanceof ArrayBuffer
          ? value.slice(0)
          : typeof value === "string"
            ? new TextEncoder().encode(value).buffer
            : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      const etag = `"etag-${key}-${buffer.byteLength}"`;
      objects.set(key, {
        data: buffer as ArrayBuffer,
        metadata: opts?.httpMetadata as R2HTTPMetadata | undefined,
        etag,
      });
      return { key, httpEtag: etag } as unknown as R2Object;
    },
    get: async (key: string) => {
      const entry = objects.get(key);
      if (!entry) {
        return null;
      }
      return {
        key,
        body: new Blob([entry.data]).stream(),
        httpMetadata: entry.metadata,
        httpEtag: entry.etag,
        arrayBuffer: async () => entry.data.slice(0),
      } as unknown as R2ObjectBody;
    },
    delete: async (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        objects.delete(key);
      }
    },
    list: async (opts?: R2ListOptions) => {
      const prefix = opts?.prefix ?? "";
      const listed = [...objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key }) as R2Object);
      return {
        objects: listed,
        truncated: false,
        delimitedPrefixes: [],
      } as unknown as R2Objects;
    },
  } as unknown as R2Bucket;

  return { bucket, objects };
}

function extractCookies(response: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  const setCookies = response.headers.getSetCookie?.() ?? [];
  for (const raw of setCookies) {
    const firstPart = raw.split(";")[0] ?? "";
    const eqIndex = firstPart.indexOf("=");
    if (eqIndex > 0) {
      cookies[firstPart.slice(0, eqIndex).trim()] = firstPart.slice(eqIndex + 1).trim();
    }
  }
  return cookies;
}

function formatCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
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

describe("Student photo storage (D-60)", () => {
  it("mengenali PNG dan JPEG kecil, serta menolak berkas terlalu besar atau jenis lain", () => {
    expect(detectStudentPhotoContentType(TINY_PNG)).toBe("image/png");
    expect(detectStudentPhotoContentType(TINY_JPEG)).toBe("image/jpeg");
    expect(
      validateStudentPhotoUpload({
        bytes: TINY_PNG.buffer.slice(
          TINY_PNG.byteOffset,
          TINY_PNG.byteOffset + TINY_PNG.byteLength,
        ),
        declaredContentType: "image/png",
      }).ok,
    ).toBe(true);

    const oversized = new Uint8Array(STUDENT_PHOTO_MAX_BYTES + 1);
    oversized.set(TINY_PNG, 0);
    const oversizedResult = validateStudentPhotoUpload({
      bytes: oversized.buffer,
      declaredContentType: "image/png",
    });
    expect(oversizedResult.ok).toBe(false);
    if (!oversizedResult.ok) {
      expect(oversizedResult.status).toBe(413);
    }

    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    const svgResult = validateStudentPhotoUpload({
      bytes: svg.buffer,
      declaredContentType: "image/svg+xml",
    });
    expect(svgResult.ok).toBe(false);
  });
});

describe("Student photo API", () => {
  const PROJECT_ID = "prima-student-photos-test";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let authUsersByEmail: Map<string, { uid: string; password?: string; disabled: boolean }>;
  let authUsersByUid: Map<string, { email: string; password?: string; disabled: boolean }>;
  let r2Objects: Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata; etag: string }>;
  let env: Cloudflare.Env;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-14T23:45:00.000Z"));

    resetAllLoginRateLimits();
    clearGoogleTokenCache();

    docs = new Map();
    authUsersByEmail = new Map();
    authUsersByUid = new Map();
    const mockR2 = createMockR2Bucket();
    r2Objects = mockR2.objects;

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);

    env = {
      STORAGE: mockR2.bucket,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-student-photos-test.iam.gserviceaccount.com",
        private_key: svcPkcs8,
        token_uri: "https://oauth2.googleapis.com/token",
      }),
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_WEB_API_KEY: "test-web-api-key",
      SESSION_SECRET,
    } as Cloudflare.Env;

    const dbPrefix = `projects/${PROJECT_ID}/databases/(default)/documents/`;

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

        if (url.hostname === "identitytoolkit.googleapis.com") {
          const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
          if (url.pathname.endsWith("/accounts:signInWithPassword")) {
            const email = String(body.email ?? "");
            const password = String(body.password ?? "");
            const user = authUsersByEmail.get(email);
            if (!user || user.password !== password || user.disabled) {
              return new Response(
                JSON.stringify({ error: { message: "INVALID_LOGIN_CREDENTIALS" } }),
                { status: 400 },
              );
            }
            return new Response(JSON.stringify({ localId: user.uid, email }), { status: 200 });
          }

          if (url.pathname.endsWith("/accounts")) {
            const uid = String(body.localId ?? "");
            const email = String(body.email ?? "");
            const password = body.password ? String(body.password) : undefined;
            const disabled = Boolean(body.disabled);
            authUsersByUid.set(uid, { email, password, disabled });
            authUsersByEmail.set(email, { uid, password, disabled });
            return new Response(JSON.stringify({ localId: uid }), { status: 200 });
          }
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
            const writes = body.writes ?? [];

            for (const write of writes) {
              if (write.update) {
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

          if (decodedPath.endsWith(":runQuery")) {
            const parentSegment = decodedPath.slice(0, -":runQuery".length);
            const relParent = parentSegment.startsWith(dbPrefix)
              ? parentSegment.slice(dbPrefix.length)
              : "";
            const { structuredQuery } = JSON.parse(String(init?.body ?? "{}")) as {
              structuredQuery: StructuredQuery;
            };
            const collectionId = structuredQuery.from[0]?.collectionId ?? "";
            const prefix = relParent ? `${relParent}/${collectionId}/` : `${collectionId}/`;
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

  async function seedSchoolAndStaff() {
    const setupRes = await app.request(
      `${ORIGIN}/api/auth/setup`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          adminName: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          password: "PasswordRina123!",
          allowedGoogleEmail: "",
        }),
      },
      env,
    );
    const adminCookie = formatCookieHeader(extractCookies(setupRes));
    const adminCsrf = ((await setupRes.json()) as { csrfToken: string }).csrfToken;

    await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": adminCsrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          name: "Siti Rahmawati",
          username: "siti.tu",
          password: "PasswordSiti123!",
          allowedGoogleEmail: "",
          roles: ["tu"],
          active: true,
          homeroomClassName: "",
        }),
      },
      env,
    );

    await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": adminCsrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          name: "Budi Santoso, S.Pd.",
          username: "budi.piket",
          password: "PasswordBudi123!",
          allowedGoogleEmail: "",
          roles: ["duty_teacher"],
          active: true,
          homeroomClassName: "",
        }),
      },
      env,
    );

    const tuLogin = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "siti.tu", password: "PasswordSiti123!" }),
      },
      env,
    );
    const tu = {
      cookie: formatCookieHeader(extractCookies(tuLogin)),
      csrf: ((await tuLogin.json()) as { csrfToken: string }).csrfToken,
    };

    const dutyLogin = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "budi.piket", password: "PasswordBudi123!" }),
      },
      env,
    );
    const duty = {
      cookie: formatCookieHeader(extractCookies(dutyLogin)),
      csrf: ((await dutyLogin.json()) as { csrfToken: string }).csrfToken,
    };

    await app.request(
      `${ORIGIN}/api/classes`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ name: "7A" }),
      },
      env,
    );

    return { tu, duty, admin: { cookie: adminCookie, csrf: adminCsrf } };
  }

  async function createStudentAsTu(
    tu: { cookie: string; csrf: string },
    payload: {
      nisn: string;
      name: string;
      gender: "L" | "P";
      classId: string;
      active: boolean;
    },
  ) {
    return app.request(
      `${ORIGIN}/api/students`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify(payload),
      },
      env,
    );
  }

  it("mengizinkan TU mengunggah foto, guru piket melihatnya, menolak unggah guru piket, jenis/ukuran salah, hapus foto, dan GET tanpa sesi", async () => {
    const { tu, duty } = await seedSchoolAndStaff();

    const aisyahRes = await createStudentAsTu(tu, {
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      classId: "2026-2027_7a",
      active: true,
    });
    expect(aisyahRes.status).toBe(201);
    const aisyah = ((await aisyahRes.json()) as { student: StudentRecord }).student;
    expect(aisyah.photoUpdatedAt).toBeNull();

    const bimaRes = await createStudentAsTu(tu, {
      nisn: "0091234562",
      name: "Bima Prasetyo",
      gender: "L",
      classId: "2026-2027_7a",
      active: true,
    });
    expect(bimaRes.status).toBe(201);
    const bima = ((await bimaRes.json()) as { student: StudentRecord }).student;
    expect(bima.photoUpdatedAt).toBeNull();

    const missingPhoto = await app.request(
      `${ORIGIN}/api/assets/students/${aisyah.id}`,
      { headers: { Cookie: duty.cookie } },
      env,
    );
    expect(missingPhoto.status).toBe(404);

    const uploadRes = await app.request(
      `${ORIGIN}/api/students/${aisyah.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: TINY_PNG,
      },
      env,
    );
    expect(uploadRes.status).toBe(200);
    const uploaded = ((await uploadRes.json()) as { student: StudentRecord }).student;
    expect(uploaded.photoUpdatedAt).toBe("2026-07-14T23:45:00.000Z");
    expect(r2Objects.has(`students/${aisyah.id}`)).toBe(true);

    const dutyGet = await app.request(
      `${ORIGIN}/api/assets/students/${aisyah.id}`,
      { headers: { Cookie: duty.cookie } },
      env,
    );
    expect(dutyGet.status).toBe(200);
    expect(dutyGet.headers.get("Content-Type")).toBe("image/png");
    expect(dutyGet.headers.get("Cache-Control")).toBe("private, no-store");
    expect(dutyGet.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const dutyBytes = new Uint8Array(await dutyGet.arrayBuffer());
    expect(Array.from(dutyBytes.slice(0, 8))).toEqual(Array.from(TINY_PNG.slice(0, 8)));

    const dutyPut = await app.request(
      `${ORIGIN}/api/students/${aisyah.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          Cookie: duty.cookie,
          "x-csrf-token": duty.csrf,
          Origin: ORIGIN,
        },
        body: TINY_PNG,
      },
      env,
    );
    expect(dutyPut.status).toBe(403);

    const dutyDelete = await app.request(
      `${ORIGIN}/api/students/${aisyah.id}/photo`,
      {
        method: "DELETE",
        headers: {
          Cookie: duty.cookie,
          "x-csrf-token": duty.csrf,
          Origin: ORIGIN,
        },
      },
      env,
    );
    expect(dutyDelete.status).toBe(403);

    const wrongType = await app.request(
      `${ORIGIN}/api/students/${bima.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/svg+xml",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
      },
      env,
    );
    expect(wrongType.status).toBe(400);
    expect(((await wrongType.json()) as { message: string }).message).not.toMatch(/R2/i);

    const oversized = new Uint8Array(STUDENT_PHOTO_MAX_BYTES + 1);
    oversized.set(TINY_PNG, 0);
    const oversizedRes = await app.request(
      `${ORIGIN}/api/students/${bima.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: oversized,
      },
      env,
    );
    expect(oversizedRes.status).toBe(413);

    const unauthGet = await app.request(`${ORIGIN}/api/assets/students/${aisyah.id}`, {}, env);
    expect(unauthGet.status).toBe(401);

    const deletePhoto = await app.request(
      `${ORIGIN}/api/students/${aisyah.id}/photo`,
      {
        method: "DELETE",
        headers: {
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
      },
      env,
    );
    expect(deletePhoto.status).toBe(200);
    const deleted = ((await deletePhoto.json()) as { student: StudentRecord }).student;
    expect(deleted.photoUpdatedAt).toBeNull();
    expect(r2Objects.has(`students/${aisyah.id}`)).toBe(false);

    const afterDeleteGet = await app.request(
      `${ORIGIN}/api/assets/students/${aisyah.id}`,
      { headers: { Cookie: duty.cookie } },
      env,
    );
    expect(afterDeleteGet.status).toBe(404);

    const reupload = await app.request(
      `${ORIGIN}/api/students/${bima.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/jpeg",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: TINY_JPEG,
      },
      env,
    );
    expect(reupload.status).toBe(200);
    expect(r2Objects.has(`students/${bima.id}`)).toBe(true);

    const deleteBima = await app.request(
      `${ORIGIN}/api/students/${bima.id}`,
      {
        method: "DELETE",
        headers: {
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
      },
      env,
    );
    expect(deleteBima.status).toBe(200);
    expect(r2Objects.has(`students/${bima.id}`)).toBe(false);
  });

  it("mencocokkan NISN massal lewat POST /api/students/photos/match untuk TU/admin, menolak guru piket (403) dan >200 NISN (400), serta menulis salinan photo-store (ABS-29)", async () => {
    const { tu, duty } = await seedSchoolAndStaff();

    const aisyahRes = await createStudentAsTu(tu, {
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      gender: "P",
      classId: "2026-2027_7a",
      active: true,
    });
    const aisyah = ((await aisyahRes.json()) as { student: StudentRecord }).student;

    const uploadRes = await app.request(
      `${ORIGIN}/api/students/${aisyah.id}/photo`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: TINY_PNG,
      },
      env,
    );
    expect(uploadRes.status).toBe(200);
    const hasBackupStoreCopy = [...r2Objects.keys()].some((k) =>
      k.startsWith(`backups/photo-store/${aisyah.id}__`),
    );
    expect(hasBackupStoreCopy).toBe(true);

    const matchRes = await app.request(
      `${ORIGIN}/api/students/photos/match`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ nisns: ["0091234561", "0099999999"] }),
      },
      env,
    );
    expect(matchRes.status).toBe(200);
    const matchBody = (await matchRes.json()) as {
      matches: Array<{
        nisn: string;
        studentId: string;
        name: string;
        className: string;
        hasPhoto: boolean;
      }>;
    };
    expect(matchBody.matches).toEqual([
      {
        nisn: "0091234561",
        studentId: aisyah.id,
        name: "Aisyah Putri Ramadhani",
        className: "7A",
        hasPhoto: true,
      },
    ]);

    const dutyMatch = await app.request(
      `${ORIGIN}/api/students/photos/match`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: duty.cookie,
          "x-csrf-token": duty.csrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ nisns: ["0091234561"] }),
      },
      env,
    );
    expect(dutyMatch.status).toBe(403);

    const tooMany = await app.request(
      `${ORIGIN}/api/students/photos/match`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: tu.cookie,
          "x-csrf-token": tu.csrf,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          nisns: Array.from({ length: 201 }, (_, idx) => `0091000${String(idx).padStart(3, "0")}`),
        }),
      },
      env,
    );
    expect(tooMany.status).toBe(400);
  });
});
