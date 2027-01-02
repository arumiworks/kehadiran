import { exportJWK, exportPKCS8, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PRIVACY_NOTICE_TEXT } from "../../shared/schemas.ts";
import { app } from "../index.ts";
import { clearFirebaseJwksCache } from "../lib/firebase-auth.ts";
import {
  clearGoogleTokenCache,
  decodeFirestoreFields,
  encodeFirestoreFields,
  type FirestoreValue,
  type FirestoreWrite,
  type StructuredQuery,
} from "../lib/firestore.ts";
import { resetAllLoginRateLimits } from "../lib/rate-limit.ts";

interface MockDoc {
  fields: Record<string, FirestoreValue>;
}

function createMockR2Bucket(): R2Bucket {
  const objects = new Map<string, { data: ArrayBuffer; metadata?: R2HTTPMetadata; etag: string }>();

  return {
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
  } as unknown as R2Bucket;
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

describe("Auth, RBAC, Admin API & R2 Assets integration", () => {
  const PROJECT_ID = "prima-test-project";
  const SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORIGIN = "https://absensi.contoh.sch.id";

  let docs: Map<string, MockDoc>;
  let authUsersByEmail: Map<string, { uid: string; password?: string; disabled: boolean }>;
  let authUsersByUid: Map<string, { email: string; password?: string; disabled: boolean }>;
  let mockR2: R2Bucket;
  let env: Cloudflare.Env;
  let googleIdPublicJwk: Record<string, unknown>;
  let googleIdPrivateKey: CryptoKey;

  beforeEach(async () => {
    resetAllLoginRateLimits();
    clearGoogleTokenCache();
    clearFirebaseJwksCache();

    docs = new Map();
    authUsersByEmail = new Map();
    authUsersByUid = new Map();
    mockR2 = createMockR2Bucket();

    const svcKeys = await generateKeyPair("RS256", { extractable: true });
    const svcPkcs8 = await exportPKCS8(svcKeys.privateKey);
    const idKeys = await generateKeyPair("RS256", { extractable: true });
    googleIdPrivateKey = idKeys.privateKey;
    googleIdPublicJwk = {
      ...(await exportJWK(idKeys.publicKey)),
      kid: "test-google-kid",
      alg: "RS256",
      use: "sig",
    };

    env = {
      STORAGE: mockR2,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: PROJECT_ID,
        client_email: "svc@prima-test-project.iam.gserviceaccount.com",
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

        if (
          url.hostname === "www.googleapis.com" &&
          url.pathname.includes("securetoken@system.gserviceaccount.com")
        ) {
          return new Response(JSON.stringify({ keys: [googleIdPublicJwk] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (url.hostname === "identitytoolkit.googleapis.com") {
          const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
          if (url.pathname.endsWith("/accounts:signInWithPassword")) {
            const email = String(body.email ?? "");
            const password = String(body.password ?? "");
            const user = authUsersByEmail.get(email);
            if (!user || user.password !== password) {
              return new Response(
                JSON.stringify({ error: { message: "INVALID_LOGIN_CREDENTIALS" } }),
                { status: 400 },
              );
            }
            if (user.disabled) {
              return new Response(JSON.stringify({ error: { message: "USER_DISABLED" } }), {
                status: 400,
              });
            }
            return new Response(JSON.stringify({ localId: user.uid, email }), { status: 200 });
          }

          if (url.pathname.endsWith("/accounts:update")) {
            const uid = String(body.localId ?? "");
            const existing = authUsersByUid.get(uid);
            const email = String(body.email ?? existing?.email ?? "");
            const next = {
              email,
              password: body.password ? String(body.password) : existing?.password,
              disabled:
                typeof body.disableUser === "boolean"
                  ? body.disableUser
                  : (existing?.disabled ?? false),
            };
            authUsersByUid.set(uid, next);
            authUsersByEmail.set(email, { uid, password: next.password, disabled: next.disabled });
            return new Response(JSON.stringify({ localId: uid }), { status: 200 });
          }

          if (url.pathname.endsWith("/accounts")) {
            const uid = String(body.localId ?? "");
            if (authUsersByUid.has(uid)) {
              return new Response(JSON.stringify({ error: { message: "DUPLICATE_LOCAL_ID" } }), {
                status: 400,
              });
            }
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

          if (decodedPath.endsWith(":runQuery") || decodedPath.endsWith(":runAggregationQuery")) {
            const isAggregation = decodedPath.endsWith(":runAggregationQuery");
            const suffix = isAggregation ? ":runAggregationQuery" : ":runQuery";
            const targetWithoutSuffix = decodedPath.slice(0, -suffix.length);
            const parentRel = targetWithoutSuffix.startsWith(dbPrefix)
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
              if (
                !isAggregation &&
                structuredQuery?.limit &&
                results.length >= structuredQuery.limit
              ) {
                break;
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
    vi.unstubAllGlobals();
  });

  async function signGoogleIdToken(email: string, emailVerified = true, sub = "google-sub-123") {
    return new SignJWT({ email, email_verified: emailVerified, name: "Staf Google Contoh" })
      .setProtectedHeader({ alg: "RS256", kid: "test-google-kid" })
      .setIssuer(`https://securetoken.google.com/${PROJECT_ID}`)
      .setAudience(PROJECT_ID)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(googleIdPrivateKey);
  }

  async function bootstrapAdmin() {
    const setupRes = await app.request(
      `${ORIGIN}/api/auth/setup`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          adminName: "Rina Kusuma, S.Pd.",
          username: "admin.rina",
          password: "PasswordKuat123!",
          allowedGoogleEmail: "rina.admin@contoh.sch.id",
        }),
      },
      env,
    );
    const body = (await setupRes.json()) as { user: { uid: string }; csrfToken: string };
    return { response: setupRes, cookies: extractCookies(setupRes), body };
  }

  it("menjalankan alur bootstrap sekali pakai lalu mengunci setup secara otomatis", async () => {
    const statusBefore = await app.request(`${ORIGIN}/api/auth/setup-status`, {}, env);
    expect(statusBefore.status).toBe(200);
    expect(await statusBefore.json()).toEqual({
      configured: true,
      needsBootstrap: true,
      passwordAuthReady: true,
      privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
      backendError: null,
    });

    const first = await bootstrapAdmin();
    expect(first.response.status).toBe(201);
    expect(first.cookies.prima_session).toBeTruthy();
    expect(first.cookies.prima_csrf).toBeTruthy();

    const statusAfter = await app.request(`${ORIGIN}/api/auth/setup-status`, {}, env);
    expect(await statusAfter.json()).toEqual({
      configured: true,
      needsBootstrap: false,
      passwordAuthReady: true,
      privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
      backendError: null,
    });

    const second = await app.request(
      `${ORIGIN}/api/auth/setup`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({
          schoolName: "SMP Lain",
          adminName: "Penyerang",
          username: "attacker",
          password: "PasswordKuat123!",
          allowedGoogleEmail: "",
        }),
      },
      env,
    );
    expect(second.status).toBe(409);
  });

  it("menyatukan UID login username dan Google JWKS serta menolak email tidak diizinkan", async () => {
    const { body: adminBody } = await bootstrapAdmin();

    const badUserRes = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "tidak.ada", password: "salah" }),
      },
      env,
    );
    const badPassRes = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "admin.rina", password: "salah" }),
      },
      env,
    );
    expect(badUserRes.status).toBe(401);
    expect(badPassRes.status).toBe(401);
    expect(await badUserRes.json()).toEqual(await badPassRes.json());

    const usernameRes = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "  ADMIN.RINA ", password: "PasswordKuat123!" }),
      },
      env,
    );
    expect(usernameRes.status).toBe(200);
    const usernameData = (await usernameRes.json()) as { user: { uid: string } };
    expect(usernameData.user.uid).toBe(adminBody.user.uid);

    const unverifiedToken = await signGoogleIdToken("rina.admin@contoh.sch.id", false);
    const unverifiedRes = await app.request(
      `${ORIGIN}/api/auth/google`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ idToken: unverifiedToken }),
      },
      env,
    );
    expect(unverifiedRes.status).toBe(403);

    const unlistedToken = await signGoogleIdToken("asing@gmail.com", true);
    const unlistedRes = await app.request(
      `${ORIGIN}/api/auth/google`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ idToken: unlistedToken }),
      },
      env,
    );
    expect(unlistedRes.status).toBe(403);

    const validGoogleToken = await signGoogleIdToken("rina.admin@contoh.sch.id", true);
    const googleRes = await app.request(
      `${ORIGIN}/api/auth/google`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ idToken: validGoogleToken }),
      },
      env,
    );
    expect(googleRes.status).toBe(200);
    const googleData = (await googleRes.json()) as { user: { uid: string } };
    expect(googleData.user.uid).toBe(adminBody.user.uid);
  });

  it("menegakkan CSRF, RBAC multi-peran, penonaktifan akun langsung, dan CRUD staf/pengaturan/libur", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);

    // Tolak mutasi tanpa X-CSRF-Token
    const noCsrfRes = await app.request(
      `${ORIGIN}/api/admin/settings`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminCookie, Origin: ORIGIN },
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:05",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri"],
          academicYear: "2026/2027",
        }),
      },
      env,
    );
    expect(noCsrfRes.status).toBe(403);

    // Tolak mutasi cross-site
    const crossSiteRes = await app.request(
      `${ORIGIN}/api/admin/settings`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: "https://jahat.example",
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:05",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri"],
          academicYear: "2026/2027",
        }),
      },
      env,
    );
    expect(crossSiteRes.status).toBe(403);

    // Simpan pengaturan sekolah valid
    const updateSettingsRes = await app.request(
      `${ORIGIN}/api/admin/settings`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:10",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
          academicYear: "2026/2027",
        }),
      },
      env,
    );
    expect(updateSettingsRes.status).toBe(200);

    // Tambah dan hapus hari libur
    const addHolidayRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ date: "2026-12-25", name: "Hari Raya Natal" }),
      },
      env,
    );
    expect(addHolidayRes.status).toBe(201);

    const listHolidayRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    const holidayList = (await listHolidayRes.json()) as { holidays: Array<{ date: string }> };
    expect(holidayList.holidays).toHaveLength(1);

    const delHolidayRes = await app.request(
      `${ORIGIN}/api/admin/holidays/2026-12-25`,
      {
        method: "DELETE",
        headers: {
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
      },
      env,
    );
    expect(delHolidayRes.status).toBe(200);

    // Admin tidak boleh menonaktifkan diri sendiri
    const selfDisableRes = await app.request(
      `${ORIGIN}/api/admin/staff/${admin.body.user.uid}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ active: false }),
      },
      env,
    );
    expect(selfDisableRes.status).toBe(400);

    // Tambah staf multi-peran non-admin (Guru Piket + Wali Kelas 7A)
    const createStaffRes = await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          name: "Budi Santoso, S.Pd.",
          username: "budi.piket",
          password: "PasswordBudi123!",
          allowedGoogleEmail: "budi.piket@contoh.sch.id",
          roles: ["duty_teacher", "homeroom_teacher"],
          active: true,
          homeroomClassName: "7A",
        }),
      },
      env,
    );
    expect(createStaffRes.status).toBe(201);
    const createdStaff = (await createStaffRes.json()) as {
      staff: { uid: string; homeroomClassName: string | null };
    };
    expect(createdStaff.staff.homeroomClassName).toBe("7A");

    // Tolak username duplikat (409)
    const dupRes = await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({
          name: "Duplikat Contoh",
          username: "budi.piket",
          password: "PasswordDup123!",
          allowedGoogleEmail: "",
          roles: ["tu"],
          active: true,
          homeroomClassName: "",
        }),
      },
      env,
    );
    expect(dupRes.status).toBe(409);

    // Staf non-admin dapat masuk & melihat /api/me beserta kelas wali aktif, tetapi ditolak dari /api/admin/*
    const budiLogin = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "budi.piket", password: "PasswordBudi123!" }),
      },
      env,
    );
    expect(budiLogin.status).toBe(200);
    const budiCookie = formatCookieHeader(extractCookies(budiLogin));

    const budiMe = await app.request(`${ORIGIN}/api/me`, { headers: { Cookie: budiCookie } }, env);
    expect(budiMe.status).toBe(200);
    const budiMeData = (await budiMe.json()) as {
      homeroomAssignments: Array<{ className: string }>;
    };
    expect(budiMeData.homeroomAssignments[0]?.className).toBe("7A");

    const budiAdminDenied = await app.request(
      `${ORIGIN}/api/admin/staff`,
      { headers: { Cookie: budiCookie } },
      env,
    );
    expect(budiAdminDenied.status).toBe(403);

    // Nonaktifkan Budi lalu pastikan sesinya langsung ditolak di /api/me
    const disableBudi = await app.request(
      `${ORIGIN}/api/admin/staff/${createdStaff.staff.uid}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: JSON.stringify({ active: false, username: "budi.nonaktif" }),
      },
      env,
    );
    expect(disableBudi.status).toBe(200);
    expect(docs.has("staffUsernames/budi.piket")).toBe(false);
    expect(docs.has("staffUsernames/budi.nonaktif")).toBe(true);

    const budiMeAfterDisable = await app.request(
      `${ORIGIN}/api/me`,
      { headers: { Cookie: budiCookie } },
      env,
    );
    expect(budiMeAfterDisable.status).toBe(403);
  });

  it("mengunggah aset sekolah lewat Admin ke R2 dan menyajikannya publik ber-cache", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const uploadRes = await app.request(
      `${ORIGIN}/api/admin/assets/school/logo-prima.png`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: pngBytes,
      },
      env,
    );
    expect(uploadRes.status).toBe(200);
    expect(await uploadRes.json()).toMatchObject({
      key: "school-assets/logo-prima.png",
      url: "/api/assets/school/logo-prima.png",
    });

    const badMimeRes = await app.request(
      `${ORIGIN}/api/admin/assets/school/bad.txt`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "text/plain",
          Cookie: adminCookie,
          "x-csrf-token": admin.body.csrfToken,
          Origin: ORIGIN,
        },
        body: "bukan gambar",
      },
      env,
    );
    expect(badMimeRes.status).toBe(400);

    const getAssetRes = await app.request(`${ORIGIN}/api/assets/school/logo-prima.png`, {}, env);
    expect(getAssetRes.status).toBe(200);
    expect(getAssetRes.headers.get("Cache-Control")).toContain("public, max-age=3600");
    expect(getAssetRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("membatasi laju percobaan gagal login username berulang", async () => {
    await bootstrapAdmin();
    for (let i = 0; i < 8; i++) {
      const res = await app.request(
        `${ORIGIN}/api/auth/username`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: ORIGIN },
          body: JSON.stringify({ username: "admin.rina", password: "salah-terus" }),
        },
        env,
      );
      expect(res.status).toBe(401);
    }

    const blockedRes = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ username: "admin.rina", password: "PasswordKuat123!" }),
      },
      env,
    );
    expect(blockedRes.status).toBe(429);
  });

  it("memblokir login username saat binding LOGIN_RATE_LIMITER Cloudflare menolak", async () => {
    await bootstrapAdmin();
    const limitKeys: string[] = [];
    const res = await app.request(
      `${ORIGIN}/api/auth/username`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "cf-connecting-ip": "203.0.113.77",
        },
        body: JSON.stringify({ username: "admin.rina", password: "PasswordKuat123!" }),
      },
      {
        ...env,
        LOGIN_RATE_LIMITER: {
          async limit({ key }: { key: string }) {
            limitKeys.push(key);
            return { success: false };
          },
        },
      },
    );
    expect(res.status).toBe(429);
    expect(limitKeys).toEqual(["203.0.113.77::admin.rina"]);
  });

  it("mendukung rentang hari libur hingga 62 hari, hitung catatan lama, impor idempoten, hapus grup, dokumen lama, dan Minggu tetap masuk (ABS-23)", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const adminHeaders = {
      "Content-Type": "application/json",
      Cookie: adminCookie,
      "x-csrf-token": admin.body.csrfToken,
      Origin: ORIGIN,
    };

    // 1. Existing attendance record stays intact & gets counted when adding holiday over that date
    const existingEntryPath = "attendanceDays/2026-08-18/entries/stu-1";
    docs.set(existingEntryPath, {
      fields: encodeFirestoreFields({
        id: "stu-1",
        dateKey: "2026-08-18",
        studentId: "stu-1",
        status: "present",
      }),
    });

    const tooWide = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-01",
          endDate: "2026-10-05",
          name: "Terlalu panjang",
          type: "holiday",
          kind: "school",
        }),
      },
      env,
    );
    expect(tooWide.status).toBe(400);

    const rangeRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-18",
          endDate: "2026-08-20",
          name: "Kegiatan khusus sekolah",
          type: "holiday",
          kind: "school",
        }),
      },
      env,
    );
    expect(rangeRes.status).toBe(201);
    const rangeBody = (await rangeRes.json()) as {
      holidays: Array<{ date: string; groupId: string | null }>;
      existingAttendanceCount: number;
      affectedAttendanceDates: string[];
    };
    expect(rangeBody.holidays).toHaveLength(3);
    expect(rangeBody.existingAttendanceCount).toBe(1);
    expect(rangeBody.affectedAttendanceDates).toEqual(["2026-08-18"]);
    expect(docs.has(existingEntryPath)).toBe(true);

    // 2. Group delete removes all 3 days sharing groupId
    const delGroupRes = await app.request(
      `${ORIGIN}/api/admin/holidays/2026-08-18?group=true`,
      { method: "DELETE", headers: adminHeaders },
      env,
    );
    expect(delGroupRes.status).toBe(200);
    const delGroupBody = (await delGroupRes.json()) as { deletedCount: number };
    expect(delGroupBody.deletedCount).toBe(3);

    // 3. Legacy document without kind/source/groupId stays visible and normalized
    docs.set("schoolDays/2026-09-01", {
      fields: encodeFirestoreFields({
        date: "2026-09-01",
        name: "Libur lama",
        updatedAt: "2026-07-01T00:00:00.000Z",
        updatedBy: "legacy-admin",
      }),
    });

    // 4. Mark a Sunday as open (tetap masuk)
    const sundayOpenRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-08-16",
          endDate: "2026-08-16",
          name: "Upacara Minggu",
          type: "open",
          kind: "school",
        }),
      },
      env,
    );
    expect(sundayOpenRes.status).toBe(201);

    // 5. Preview and import national holidays twice (idempotent), then confirm admin-modified day survives re-import
    const preview1 = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ academicYear: "2026/2027", preview: true }),
      },
      env,
    );
    expect(preview1.status).toBe(200);
    const preview1Body = (await preview1.json()) as {
      toAdd: Array<{ date: string; name: string; kind: string }>;
    };
    expect(preview1Body.toAdd.length).toBeGreaterThan(10);

    const save1 = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ academicYear: "2026/2027", preview: false }),
      },
      env,
    );
    expect(save1.status).toBe(200);
    const save1Body = (await save1.json()) as { addedCount: number };
    expect(save1Body.addedCount).toBe(preview1Body.toAdd.length);

    // Re-import immediately adds 0
    const save2 = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ academicYear: "2026/2027", preview: false }),
      },
      env,
    );
    expect(save2.status).toBe(200);
    const save2Body = (await save2.json()) as { addedCount: number; skippedExistingCount: number };
    expect(save2Body.addedCount).toBe(0);
    expect(save2Body.skippedExistingCount).toBe(preview1Body.toAdd.length);

    // Admin overrides 2026-12-24 (cuti bersama) to open and renames 2026-12-25
    await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-12-24",
          endDate: "2026-12-24",
          name: "Masuk ujian susulan",
          type: "open",
          kind: "joint_leave",
        }),
      },
      env,
    );
    await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-12-25",
          endDate: "2026-12-25",
          name: "Natal (catatan sekolah)",
          type: "holiday",
          kind: "national",
        }),
      },
      env,
    );

    const previewAfterOverride = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ academicYear: "2026/2027", preview: true }),
      },
      env,
    );
    const afterOverrideBody = (await previewAfterOverride.json()) as {
      adminModified: Array<{ date: string; existingName: string; existingType: string }>;
    };
    expect(
      afterOverrideBody.adminModified.some(
        (d) => d.date === "2026-12-24" && d.existingType === "open",
      ),
    ).toBe(true);
    expect(
      afterOverrideBody.adminModified.some(
        (d) => d.date === "2026-12-25" && d.existingName === "Natal (catatan sekolah)",
      ),
    ).toBe(true);

    // Re-importing never overwrites admin overrides
    const save3 = await app.request(
      `${ORIGIN}/api/admin/holidays/import`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          academicYear: "2026/2027",
          preview: false,
          includeDates: ["2026-12-24", "2026-12-25"],
        }),
      },
      env,
    );
    const save3Body = (await save3.json()) as {
      addedCount: number;
      skippedAdminModifiedCount: number;
    };
    expect(save3Body.addedCount).toBe(0);
    expect(save3Body.skippedAdminModifiedCount).toBe(2);

    const listAll = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    const listAllBody = (await listAll.json()) as {
      holidays: Array<{ date: string; type: string; kind: string; name: string }>;
    };
    expect(listAllBody.holidays.find((d) => d.date === "2026-09-01")?.kind).toBe("school");
    expect(listAllBody.holidays.find((d) => d.date === "2026-08-16")?.type).toBe("open");
    expect(listAllBody.holidays.find((d) => d.date === "2026-12-24")?.type).toBe("open");
    expect(listAllBody.holidays.find((d) => d.date === "2026-12-25")?.name).toBe(
      "Natal (catatan sekolah)",
    );
  });

  it("mengelola tahun ajaran (GET/POST/PATCH /api/admin/school-years), menolak batas semester invalid/tumpang tindih, dan menyinkronkan pengaturan aktif (ADP-P1)", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const adminHeaders = {
      "Content-Type": "application/json",
      Cookie: adminCookie,
      "x-csrf-token": admin.body.csrfToken,
      Origin: ORIGIN,
    };

    // 1. Create non-active 2025/2026
    const create2025 = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "2025/2026",
          startDate: "2025-07-14",
          endDate: "2026-06-20",
          oddSemesterStart: "2025-07-14",
          oddSemesterEnd: "2025-12-20",
          evenSemesterStart: "2026-01-05",
          evenSemesterEnd: "2026-06-20",
          isActive: false,
        }),
      },
      env,
    );
    expect(create2025.status).toBe(201);
    const created2025 = (await create2025.json()) as {
      schoolYear: { id: string; name: string; isActive: boolean };
    };
    expect(created2025.schoolYear).toMatchObject({
      id: "2025-2026",
      name: "2025/2026",
      isActive: false,
    });

    // 2. Reject invalid semester bounds (evenSemesterStart <= oddSemesterEnd)
    const badBounds = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "2026/2027",
          startDate: "2026-07-13",
          endDate: "2027-06-19",
          oddSemesterStart: "2026-07-13",
          oddSemesterEnd: "2027-01-10",
          evenSemesterStart: "2027-01-05",
          evenSemesterEnd: "2027-06-19",
          isActive: false,
        }),
      },
      env,
    );
    expect(badBounds.status).toBe(400);

    // 3. Reject duplicate name
    const dupYear = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "2025/2026",
          startDate: "2025-07-14",
          endDate: "2026-06-20",
          oddSemesterStart: "2025-07-14",
          oddSemesterEnd: "2025-12-20",
          evenSemesterStart: "2026-01-05",
          evenSemesterEnd: "2026-06-20",
          isActive: false,
        }),
      },
      env,
    );
    expect(dupYear.status).toBe(409);

    // 4. Reject overlapping date range
    const overlapYear = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "2026/2027",
          startDate: "2026-06-01",
          endDate: "2027-06-19",
          oddSemesterStart: "2026-06-01",
          oddSemesterEnd: "2026-12-19",
          evenSemesterStart: "2027-01-04",
          evenSemesterEnd: "2027-06-19",
          isActive: false,
        }),
      },
      env,
    );
    expect(overlapYear.status).toBe(409);

    // 5. Create active 2026/2027 -> syncs settings/school
    const create2026 = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "2026/2027",
          startDate: "2026-07-13",
          endDate: "2027-06-19",
          oddSemesterStart: "2026-07-13",
          oddSemesterEnd: "2026-12-19",
          evenSemesterStart: "2027-01-04",
          evenSemesterEnd: "2027-06-19",
          isActive: true,
        }),
      },
      env,
    );
    expect(create2026.status).toBe(201);

    const settingsAfter2026 = await app.request(
      `${ORIGIN}/api/admin/settings`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(settingsAfter2026.status).toBe(200);
    expect(await settingsAfter2026.json()).toMatchObject({
      settings: {
        academicYear: "2026/2027",
        activeSchoolYearId: "2026-2027",
        retentionPolicyStatus: "hold_until_policy",
      },
    });

    // 6. GET sorted descending by startDate
    const listRes = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      schoolYears: Array<{ id: string; isActive: boolean }>;
    };
    expect(listBody.schoolYears.map((y) => y.id)).toEqual(["2026-2027", "2025-2026"]);

    // 7. PATCH partial update breaking semester bounds is rejected (400)
    const badPatch = await app.request(
      `${ORIGIN}/api/admin/school-years/2025-2026`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ oddSemesterEnd: "2026-02-01" }),
      },
      env,
    );
    expect(badPatch.status).toBe(400);

    // 8. PATCH partial update causing overlap is rejected (409)
    const overlapPatch = await app.request(
      `${ORIGIN}/api/admin/school-years/2025-2026`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ endDate: "2026-08-01" }),
      },
      env,
    );
    expect(overlapPatch.status).toBe(409);

    // 9. PATCH activate 2025-2026 -> deactivates 2026-2027 and syncs settings/school
    const activate2025 = await app.request(
      `${ORIGIN}/api/admin/school-years/2025-2026`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ isActive: true }),
      },
      env,
    );
    expect(activate2025.status).toBe(200);

    const listAfterActivate = await app.request(
      `${ORIGIN}/api/admin/school-years`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    const afterBody = (await listAfterActivate.json()) as {
      schoolYears: Array<{ id: string; isActive: boolean }>;
    };
    expect(afterBody.schoolYears).toEqual([
      expect.objectContaining({ id: "2026-2027", isActive: false }),
      expect.objectContaining({ id: "2025-2026", isActive: true }),
    ]);

    const settingsAfter2025 = await app.request(
      `${ORIGIN}/api/admin/settings`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(await settingsAfter2025.json()).toMatchObject({
      settings: {
        academicYear: "2025/2026",
        activeSchoolYearId: "2025-2026",
      },
    });
  });

  it("menyimpan pengaturan sekolah lanjutan, menegakkan retentionPolicyStatus, dan menyajikan privacyNoticeText tanpa PII di setup-status (ADP-P1)", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const adminHeaders = {
      "Content-Type": "application/json",
      Cookie: adminCookie,
      "x-csrf-token": admin.body.csrfToken,
      Origin: ORIGIN,
    };

    // Simulate legacy pre-P1 settings/school doc without extended fields
    docs.set("settings/school", {
      fields: encodeFirestoreFields({
        schoolName: "SMP Negeri 1 Dawe Kudus",
        timezone: "Asia/Jakarta",
        lateThresholdTime: "07:00",
        effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
        academicYear: "2026/2027",
        logoLandscapeKey: null,
        logoSquareKey: null,
      }),
    });

    const legacyGet = await app.request(
      `${ORIGIN}/api/admin/settings`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(legacyGet.status).toBe(200);
    expect(await legacyGet.json()).toEqual({
      settings: {
        schoolName: "SMP Negeri 1 Dawe Kudus",
        timezone: "Asia/Jakarta",
        lateThresholdTime: "07:00",
        effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
        academicYear: "2026/2027",
        logoLandscapeKey: null,
        logoSquareKey: null,
        schoolAddress: null,
        schoolCity: null,
        activeSchoolYearId: null,
        privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
        retentionPolicyStatus: "hold_until_policy",
        publicRecapEnabled: true,
        waEnabled: false,
        waDelayMinutes: 60,
        waArrivalFloorPercent: 50,
      },
    });

    const customPrivacy = "Pemberitahuan privasi resmi SMP Negeri 1 Dawe Kudus untuk staf sekolah.";
    const updateRes = await app.request(
      `${ORIGIN}/api/admin/settings`,
      {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({
          schoolName: "SMP Negeri 1 Dawe Kudus",
          timezone: "Asia/Jakarta",
          lateThresholdTime: "07:00",
          effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
          academicYear: "2026/2027",
          schoolAddress: "Jl. Piji Dawe No. 10, Kudus",
          schoolCity: "Kabupaten Kudus",
          activeSchoolYearId: "2026-2027",
          privacyNoticeText: customPrivacy,
        }),
      },
      env,
    );
    expect(updateRes.status).toBe(200);
    expect(await updateRes.json()).toMatchObject({
      settings: {
        schoolAddress: "Jl. Piji Dawe No. 10, Kudus",
        schoolCity: "Kabupaten Kudus",
        activeSchoolYearId: "2026-2027",
        privacyNoticeText: customPrivacy,
        retentionPolicyStatus: "hold_until_policy",
      },
    });

    // Public setup-status exposes privacyNoticeText with zero PII
    const statusRes = await app.request(`${ORIGIN}/api/auth/setup-status`, {}, env);
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as Record<string, unknown>;
    expect(statusBody).toEqual({
      configured: true,
      needsBootstrap: false,
      passwordAuthReady: true,
      privacyNoticeText: customPrivacy,
      backendError: null,
    });
    const serialized = JSON.stringify(statusBody);
    expect(serialized).not.toContain("Rina Kusuma");
    expect(serialized).not.toContain("admin.rina");
    expect(serialized).not.toContain("rina.admin@contoh.sch.id");
  });

  it("menyimpan dan memperbarui NIP staf, menerima peran counselor & vice_headmaster, serta membaca staf lama tanpa NIP (ADP-P1)", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const adminHeaders = {
      "Content-Type": "application/json",
      Cookie: adminCookie,
      "x-csrf-token": admin.body.csrfToken,
      Origin: ORIGIN,
    };

    // Legacy staff doc without nip field
    docs.set("staff/legacy-staff-1", {
      fields: encodeFirestoreFields({
        uid: "legacy-staff-1",
        name: "Agus Pratama, S.Pd.",
        username: "agus.lama",
        allowedGoogleEmail: null,
        hasPassword: true,
        roles: ["headmaster"],
        active: true,
        createdAt: "2026-07-01T00:00:00.000Z",
        updatedAt: "2026-07-01T00:00:00.000Z",
      }),
    });

    // Create counselor with NIP
    const createBk = await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Dewi Anggraini, S.Pd.",
          username: "dewi.bk",
          nip: "19880512 201502 2 001",
          password: "PasswordBk123!",
          allowedGoogleEmail: "",
          roles: ["counselor"],
          active: true,
          homeroomClassName: "",
        }),
      },
      env,
    );
    expect(createBk.status).toBe(201);
    const bkPayload = (await createBk.json()) as {
      staff: { uid: string; nip: string | null; roles: string[] };
    };
    expect(bkPayload.staff.nip).toBe("19880512 201502 2 001");
    expect(bkPayload.staff.roles).toEqual(["counselor"]);

    // Create vice_headmaster without NIP
    const createWakasek = await app.request(
      `${ORIGIN}/api/admin/staff`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Hendra Gunawan, M.Pd.",
          username: "hendra.wakasek",
          password: "PasswordWakasek123!",
          allowedGoogleEmail: "",
          roles: ["vice_headmaster"],
          active: true,
          homeroomClassName: "",
        }),
      },
      env,
    );
    expect(createWakasek.status).toBe(201);
    const wakasekPayload = (await createWakasek.json()) as {
      staff: { uid: string; nip: string | null; roles: string[] };
    };
    expect(wakasekPayload.staff.nip).toBeNull();
    expect(wakasekPayload.staff.roles).toEqual(["vice_headmaster"]);

    // Update NIP and then clear NIP
    const patchNip = await app.request(
      `${ORIGIN}/api/admin/staff/${wakasekPayload.staff.uid}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ nip: "19790304 200501 1 004" }),
      },
      env,
    );
    expect(patchNip.status).toBe(200);
    expect((await patchNip.json()) as { staff: { nip: string | null } }).toMatchObject({
      staff: { nip: "19790304 200501 1 004" },
    });

    const clearNip = await app.request(
      `${ORIGIN}/api/admin/staff/${wakasekPayload.staff.uid}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ nip: "" }),
      },
      env,
    );
    expect(clearNip.status).toBe(200);
    expect((await clearNip.json()) as { staff: { nip: string | null } }).toMatchObject({
      staff: { nip: null },
    });

    // List staff returns legacy staff with nip: null and new staff with nip preserved
    const listStaff = await app.request(
      `${ORIGIN}/api/admin/staff`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(listStaff.status).toBe(200);
    const listBody = (await listStaff.json()) as {
      staff: Array<{ uid: string; username: string; nip: string | null }>;
    };
    expect(listBody.staff.find((s) => s.uid === "legacy-staff-1")?.nip).toBeNull();
    expect(listBody.staff.find((s) => s.username === "dewi.bk")?.nip).toBe("19880512 201502 2 001");
    expect(listBody.staff.find((s) => s.username === "hendra.wakasek")?.nip).toBeNull();
  });

  it("mengelola jadwal mingguan, jadwal khusus, dan libur berskala kelas/tingkat melalui /api/admin (ADP-P2)", async () => {
    const admin = await bootstrapAdmin();
    const adminCookie = formatCookieHeader(admin.cookies);
    const adminHeaders = {
      "Content-Type": "application/json",
      Cookie: adminCookie,
      "x-csrf-token": admin.body.csrfToken,
      Origin: ORIGIN,
    };

    const weeklyRes = await app.request(
      `${ORIGIN}/api/admin/schedules/weekly`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          effectiveFrom: "2026-07-13",
          days: {
            mon: {
              isSchoolDay: true,
              openScanTime: "06:00",
              arrivalStartTime: "06:45",
              lateToleranceMinutes: 5,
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
          note: "Pola awal tahun ajaran",
        }),
      },
      env,
    );
    expect(weeklyRes.status).toBe(201);

    const specialRes = await app.request(
      `${ORIGIN}/api/admin/schedules/special`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Pekan MPLS",
          startDate: "2026-07-13",
          endDate: "2026-07-15",
          openScanTime: "06:00",
          arrivalStartTime: "07:15",
          lateToleranceMinutes: 10,
          closeScanTime: "08:30",
          opensNonSchoolDays: false,
        }),
      },
      env,
    );
    expect(specialRes.status).toBe(201);
    const specialId = ((await specialRes.json()) as { specialSchedule: { id: string } })
      .specialSchedule.id;

    const listSpecial = await app.request(
      `${ORIGIN}/api/admin/schedules/special`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(listSpecial.status).toBe(200);
    expect((await listSpecial.json()) as { specialSchedules: Array<{ id: string }> }).toMatchObject(
      {
        specialSchedules: [{ id: specialId }],
      },
    );

    const scopedRes = await app.request(
      `${ORIGIN}/api/admin/holidays`,
      {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          startDate: "2026-09-10",
          endDate: "2026-09-10",
          name: "Outbound kelas 8",
          type: "holiday",
          kind: "school",
          scope: "grade",
          grades: [8],
        }),
      },
      env,
    );
    expect(scopedRes.status).toBe(201);

    const gradeHolidays = await app.request(
      `${ORIGIN}/api/admin/holidays?scope=grade`,
      { headers: { Cookie: adminCookie } },
      env,
    );
    expect(gradeHolidays.status).toBe(200);
    expect(await gradeHolidays.json()).toMatchObject({
      holidays: [{ date: "2026-09-10", scope: "grade", grades: [8] }],
    });
  });
});
