import { buildR2Key, getCacheControlForPrefix } from "./r2.ts";

export const STUDENT_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const BACKUP_PHOTO_STORE_PREFIX = "backups/photo-store/";

export const STUDENT_PHOTO_CONTENT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type StudentPhotoContentType = (typeof STUDENT_PHOTO_CONTENT_TYPES)[number];

const ALLOWED_STUDENT_PHOTO_TYPES = new Set<string>(STUDENT_PHOTO_CONTENT_TYPES);

export interface StudentPhotoObject {
  body: ReadableStream | null;
  contentType: string;
  etag: string | null;
}

export function studentPhotoKey(studentId: string): string {
  return buildR2Key("students", studentId);
}

export function sanitizePhotoVersion(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "")
    .slice(0, 48);
  return cleaned || "v0";
}

export function backupPhotoStoreKey(studentId: string, versionToken: string): string {
  return buildR2Key(
    "backups",
    "photo-store",
    `${studentId}__${sanitizePhotoVersion(versionToken)}`,
  );
}

export function normalizeStudentPhotoContentType(raw: string): string {
  const cleaned = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleaned === "image/jpg") {
    return "image/jpeg";
  }
  return cleaned;
}

export function detectStudentPhotoContentType(bytes: Uint8Array): StudentPhotoContentType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export type StudentPhotoValidationResult =
  | { ok: true; contentType: StudentPhotoContentType; bytes: ArrayBuffer }
  | { ok: false; status: 400 | 413; message: string };

export function validateStudentPhotoUpload(options: {
  bytes: ArrayBuffer;
  declaredContentType: string;
}): StudentPhotoValidationResult {
  const bytes = new Uint8Array(options.bytes);
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      message: "Berkas foto tidak boleh kosong. Unggah foto PNG, JPEG, atau WebP.",
    };
  }

  if (bytes.byteLength > STUDENT_PHOTO_MAX_BYTES) {
    return {
      ok: false,
      status: 413,
      message: "Ukuran foto maksimal 2 MB. Pilih berkas yang lebih kecil.",
    };
  }

  const declared = normalizeStudentPhotoContentType(options.declaredContentType);
  if (declared && !ALLOWED_STUDENT_PHOTO_TYPES.has(declared)) {
    return {
      ok: false,
      status: 400,
      message: "Foto siswa harus berformat PNG, JPEG, atau WebP.",
    };
  }

  const detected = detectStudentPhotoContentType(bytes);
  if (!detected) {
    return {
      ok: false,
      status: 400,
      message: "Foto siswa harus berformat PNG, JPEG, atau WebP.",
    };
  }

  if (declared && declared !== detected) {
    return {
      ok: false,
      status: 400,
      message: "Jenis berkas foto tidak sesuai isinya. Unggah ulang foto PNG, JPEG, atau WebP.",
    };
  }

  return { ok: true, contentType: detected, bytes: options.bytes };
}

export async function getStudentPhoto(
  storage: R2Bucket,
  studentId: string,
): Promise<StudentPhotoObject | null> {
  const object = await storage.get(studentPhotoKey(studentId));
  if (!object) {
    return null;
  }

  return {
    body: object.body,
    contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
    etag: object.httpEtag ?? null,
  };
}

export async function putStudentPhoto(
  storage: R2Bucket,
  studentId: string,
  bytes: ArrayBuffer,
  contentType: StudentPhotoContentType,
): Promise<string> {
  const key = studentPhotoKey(studentId);
  await storage.put(key, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: getCacheControlForPrefix("students"),
    },
  });
  return key;
}

export async function putStudentPhotoBackupCopy(
  storage: Pick<R2Bucket, "put">,
  studentId: string,
  versionToken: string,
  bytes: ArrayBuffer,
  contentType: StudentPhotoContentType | string,
): Promise<string> {
  const key = backupPhotoStoreKey(studentId, versionToken);
  await storage.put(key, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: getCacheControlForPrefix("backups"),
    },
  });
  return key;
}

export async function deleteStudentPhoto(storage: R2Bucket, studentId: string): Promise<void> {
  await storage.delete(studentPhotoKey(studentId));
}

export async function listStudentPhotoKeys(storage: R2Bucket): Promise<string[]> {
  if (typeof storage.list !== "function") {
    return [];
  }

  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await storage.list({ prefix: "students/", cursor, limit: 1000 });
    for (const object of page.objects) {
      keys.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return keys;
}

export function studentPhotoResponseHeaders(contentType: string, etag: string | null): Headers {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", getCacheControlForPrefix("students"));
  headers.set("X-Content-Type-Options", "nosniff");
  if (etag) {
    headers.set("ETag", etag);
  }
  return headers;
}
