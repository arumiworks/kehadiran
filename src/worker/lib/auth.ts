import { createMiddleware } from "hono/factory";
import type { StaffRole, Weekday } from "../../shared/domain.ts";
import type { SchoolSettings, StaffProfile } from "../../shared/schemas.ts";
import { inspectWorkerEnv, isFirestoreBackendReady, type WorkerEnvInput } from "./env.ts";
import {
  createFirestoreClient,
  type FirestoreClient,
  type FirestoreDocumentResult,
} from "./firestore.ts";
import {
  CSRF_HEADER_NAME,
  clearAuthCookies,
  constantTimeEqual,
  getSessionCookie,
  verifySameOriginRequest,
  verifySessionToken,
} from "./session.ts";

export interface StoredStaffDoc {
  uid: string;
  name: string;
  username: string;
  nip?: string | null;
  allowedGoogleEmail: string | null;
  hasPassword: boolean;
  roles: StaffRole[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredClassAssignmentDoc {
  id: string;
  staffUid: string;
  classId: string;
  className: string;
  academicYear: string;
  startDate: string;
  endDate: string | null;
  active: boolean;
}

export interface ScanPrefetchContext {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  clock: {
    dateKey: string;
    timeHHmm: string;
    weekday: Weekday;
    nowIso: string;
  };
  schoolDaySnap: FirestoreDocumentResult<Record<string, unknown>>;
}

export interface WorkerVariables {
  authStaff: StaffProfile;
  csrfToken: string;
  scanPrefetch?: ScanPrefetchContext;
}

export interface WorkerAppEnv {
  Bindings: WorkerEnvInput;
  Variables: WorkerVariables;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createWorkerFirestore(env: WorkerEnvInput): FirestoreClient | null {
  const resolved = inspectWorkerEnv(env);
  if (!isFirestoreBackendReady(resolved) || !resolved.firebaseProjectId) {
    return null;
  }

  return createFirestoreClient({
    projectId: resolved.firebaseProjectId,
    serviceAccount: resolved.firebaseServiceAccount,
    emulatorHost: resolved.firestoreEmulatorHost,
  });
}

export function toStaffProfile(
  doc: StoredStaffDoc,
  homeroomClassName: string | null = null,
): StaffProfile {
  const normalizedNip =
    typeof doc.nip === "string" && doc.nip.trim().length > 0 ? doc.nip.trim() : null;
  return {
    uid: doc.uid,
    name: doc.name,
    username: doc.username,
    nip: normalizedNip,
    allowedGoogleEmail: doc.allowedGoogleEmail ?? null,
    hasPassword: Boolean(doc.hasPassword),
    roles: doc.roles,
    active: Boolean(doc.active),
    homeroomClassName,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export type SessionCheckResult =
  | { ok: true; uid: string; csrf: string; firestore: FirestoreClient }
  | { ok: false; status: 401 | 403 | 503; message: string };

export async function verifySessionAndCsrf(context: {
  env: WorkerEnvInput;
  req: { method: string; header: (name: string) => string | undefined };
  header: (name: string, value: string, options?: { append?: boolean }) => void;
}): Promise<SessionCheckResult> {
  const resolved = inspectWorkerEnv(context.env);
  if (!resolved.sessionSecret) {
    return {
      ok: false,
      status: 503,
      message: "Konfigurasi keamanan sesi server belum siap (SESSION_SECRET).",
    };
  }

  const sessionToken = getSessionCookie(context as never);
  if (!sessionToken) {
    return { ok: false, status: 401, message: "Sesi masuk tidak ditemukan atau telah berakhir." };
  }

  const session = await verifySessionToken(resolved.sessionSecret, sessionToken);
  if (!session) {
    clearAuthCookies(context as never);
    return { ok: false, status: 401, message: "Sesi masuk tidak valid atau telah kedaluwarsa." };
  }

  if (MUTATING_METHODS.has(context.req.method.toUpperCase())) {
    if (!verifySameOriginRequest(context as never)) {
      return {
        ok: false,
        status: 403,
        message: "Permintaan ditolak karena berasal dari origin yang berbeda.",
      };
    }

    const csrfHeader = context.req.header(CSRF_HEADER_NAME) ?? "";
    if (!csrfHeader || !constantTimeEqual(csrfHeader, session.csrf)) {
      return {
        ok: false,
        status: 403,
        message: "Permintaan ditolak karena token keamanan (CSRF) tidak valid.",
      };
    }
  }

  const firestore = createWorkerFirestore(context.env);
  if (!firestore) {
    return { ok: false, status: 503, message: "Koneksi database Firestore belum terkonfigurasi." };
  }

  return { ok: true, uid: session.uid, csrf: session.csrf, firestore };
}

export const requireAuth = createMiddleware<WorkerAppEnv>(async (context, next) => {
  const check = await verifySessionAndCsrf(context);
  if (!check.ok) {
    return context.json({ message: check.message }, check.status);
  }

  const staffSnap = await check.firestore.getDocument<StoredStaffDoc>(`staff/${check.uid}`);
  if (!staffSnap.exists || !staffSnap.data?.active) {
    clearAuthCookies(context);
    return context.json({ message: "Akun staf tidak aktif atau akses telah dicabut." }, 403);
  }

  context.set("authStaff", toStaffProfile(staffSnap.data));
  context.set("csrfToken", check.csrf);
  await next();
});

export function requireRole(...allowedRoles: StaffRole[]) {
  return createMiddleware<WorkerAppEnv>(async (context, next) => {
    const authStaff = context.get("authStaff");
    const permitted = authStaff.roles.some((role) => allowedRoles.includes(role));
    if (!permitted) {
      return context.json({ message: "Anda tidak memiliki izin untuk mengakses fitur ini." }, 403);
    }
    await next();
  });
}
