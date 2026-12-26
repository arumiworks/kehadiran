import { useEffect, useState } from "react";
import { readApiErrorMessage, readCsrfToken } from "@/lib/api";
import { cn } from "@/lib/utils";

export const STUDENT_PHOTO_ACCEPT = "image/png,image/jpeg,image/webp";
export const STUDENT_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

const ALLOWED_STUDENT_PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);

const SIZE_CLASS = {
  table: "h-12 w-9",
  form: "h-[6.75rem] w-[5.25rem]",
  scan: "h-[5.5rem] w-[4.25rem] sm:h-[6.5rem] sm:w-20",
} as const;

export type StudentPhotoSize = keyof typeof SIZE_CLASS;

export function studentPhotoUrl(studentId: string, photoUpdatedAt?: string | null): string {
  const path = `/api/assets/students/${encodeURIComponent(studentId)}`;
  const stamp = photoUpdatedAt?.trim();
  if (!stamp) {
    return path;
  }
  return `${path}?v=${encodeURIComponent(stamp)}`;
}

export function studentInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return "?";
  }
  if (parts.length === 1) {
    return (parts[0] ?? "?").slice(0, 2).toUpperCase();
  }
  const first = parts[0]?.[0] ?? "";
  const last = parts[parts.length - 1]?.[0] ?? "";
  return `${first}${last}`.toUpperCase() || "?";
}

export function inferStudentPhotoType(file: File): string | null {
  if (ALLOWED_STUDENT_PHOTO_TYPES.has(file.type)) {
    return file.type === "image/jpg" ? "image/jpeg" : file.type;
  }
  const lowered = file.name.toLowerCase();
  if (lowered.endsWith(".png")) {
    return "image/png";
  }
  if (lowered.endsWith(".jpg") || lowered.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lowered.endsWith(".webp")) {
    return "image/webp";
  }
  return null;
}

export function validateStudentPhotoFile(file: File): string | null {
  if (!inferStudentPhotoType(file)) {
    return "Format foto harus PNG, JPEG, atau WebP. Pilih berkas lain.";
  }
  if (file.size > STUDENT_PHOTO_MAX_BYTES) {
    return "Ukuran foto lebih dari 2 MB. Pilih berkas yang lebih kecil.";
  }
  if (file.size === 0) {
    return "Berkas foto kosong. Pilih berkas lain.";
  }
  return null;
}

async function mutatingPhotoRequest(
  studentId: string,
  method: "PUT" | "DELETE",
  body?: BodyInit,
  contentType?: string,
): Promise<Response> {
  const csrf = readCsrfToken();
  const headers = new Headers();
  if (csrf) {
    headers.set("x-csrf-token", csrf);
  }
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  return fetch(`/api/students/${encodeURIComponent(studentId)}/photo`, {
    method,
    credentials: "include",
    headers,
    body,
  });
}

export async function uploadStudentPhoto(studentId: string, file: File): Promise<string | null> {
  const contentType = inferStudentPhotoType(file);
  if (!contentType) {
    throw new Error("Format foto harus PNG, JPEG, atau WebP. Pilih berkas lain.");
  }
  const response = await mutatingPhotoRequest(studentId, "PUT", file, contentType);
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Foto gagal diunggah. Coba lagi."));
  }
  return readPhotoUpdatedAt(response);
}

export async function deleteStudentPhoto(studentId: string): Promise<void> {
  const response = await mutatingPhotoRequest(studentId, "DELETE");
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Foto gagal dihapus. Coba lagi."));
  }
}

async function readPhotoUpdatedAt(response: Response): Promise<string | null> {
  try {
    const payload = (await response.json()) as {
      photoUpdatedAt?: unknown;
      student?: { photoUpdatedAt?: unknown };
    };
    const fromStudent = payload.student?.photoUpdatedAt;
    if (typeof fromStudent === "string" && fromStudent.trim().length > 0) {
      return fromStudent.trim();
    }
    if (typeof payload.photoUpdatedAt === "string" && payload.photoUpdatedAt.trim().length > 0) {
      return payload.photoUpdatedAt.trim();
    }
  } catch {
    // Respons unggah boleh tanpa JSON; pemanggil memakai cap waktu cadangan.
  }
  return null;
}

interface StudentPhotoProps {
  studentId: string;
  name: string;
  photoUpdatedAt?: string | null;
  previewUrl?: string | null;
  size?: StudentPhotoSize;
  loadWithoutStamp?: boolean;
  hideWhenMissing?: boolean;
  className?: string;
}

export function StudentPhoto({
  studentId,
  name,
  photoUpdatedAt,
  previewUrl,
  size = "table",
  loadWithoutStamp = false,
  hideWhenMissing = false,
  className,
}: StudentPhotoProps) {
  const stamp = photoUpdatedAt?.trim() || null;
  const shouldLoad = Boolean(previewUrl) || Boolean(stamp) || loadWithoutStamp;
  const src = previewUrl ?? (shouldLoad ? studentPhotoUrl(studentId, stamp) : null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setFailed(false);
    setLoaded(Boolean(src) && Boolean(previewUrl));
  }, [src, previewUrl]);

  const showImage = Boolean(src) && !failed;
  const initials = studentInitials(name);
  const imageReady = showImage && (loaded || Boolean(previewUrl));
  const showInitials = !imageReady;

  if (hideWhenMissing && !imageReady) {
    return src && !failed ? (
      <img
        src={src}
        alt=""
        className="hidden"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    ) : null;
  }

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-md border border-border bg-surface-subtle",
        SIZE_CLASS[size],
        className,
      )}
    >
      {showInitials ? (
        <span
          aria-hidden="true"
          className="flex size-full items-center justify-center text-[0.7rem] font-semibold tracking-wide text-muted-foreground"
        >
          {initials}
        </span>
      ) : null}
      {showImage && src ? (
        <img
          src={src}
          alt=""
          className={cn("size-full object-cover", !imageReady && "absolute inset-0 opacity-0")}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : null}
    </span>
  );
}
