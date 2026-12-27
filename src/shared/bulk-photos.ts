export const BULK_PHOTO_ALLOWED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"] as const;

export const BULK_PHOTO_ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export type BulkPhotoIssueStatus =
  "invalid_name" | "unsupported_type" | "duplicate_nisn" | "not_found";

export type BulkPhotoStatus = "ready" | "replaces" | BulkPhotoIssueStatus;

export const BULK_PHOTO_STATUS_LABELS: Record<BulkPhotoStatus, string> = {
  ready: "Siap diunggah",
  replaces: "Mengganti foto lama",
  not_found: "NISN tidak ditemukan",
  invalid_name: "Nama berkas bukan 10 digit NISN",
  unsupported_type: "Jenis berkas tidak didukung",
  duplicate_nisn: "Lebih dari satu berkas untuk NISN ini",
};

export interface BulkPhotoFileDescriptor {
  id: string;
  fileName: string;
  relativePath: string;
  mimeType?: string;
}

export interface ClassifiedBulkPhotoFile extends BulkPhotoFileDescriptor {
  stem: string;
  extension: string;
  nisn: string | null;
  issue: Exclude<BulkPhotoIssueStatus, "not_found"> | null;
}

export interface MatchedStudentPhotoInfo {
  nisn: string;
  studentId: string;
  name: string;
  className: string;
  hasPhoto: boolean;
}

export interface PreviewBulkPhotoRow extends ClassifiedBulkPhotoFile {
  status: BulkPhotoStatus;
  studentId: string | null;
  studentName: string | null;
  className: string | null;
}

const TEN_DIGIT_NISN_PATTERN = /^\d{10}$/;

function baseNameOf(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const segments = normalized.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? normalized;
}

export function isIgnoredBulkPhotoPath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/").trim();
  if (!normalized || normalized.endsWith("/")) {
    return true;
  }
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "__MACOSX")) {
    return true;
  }
  const base = segments[segments.length - 1] ?? "";
  const lowerBase = base.toLowerCase();
  if (!base || base.startsWith(".")) {
    return true;
  }
  if (lowerBase === "thumbs.db" || lowerBase === "desktop.ini") {
    return true;
  }
  return false;
}

function splitStemAndExtension(fileName: string): { stem: string; extension: string } {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0) {
    return { stem: fileName, extension: "" };
  }
  return {
    stem: fileName.slice(0, lastDot),
    extension: fileName.slice(lastDot).toLowerCase(),
  };
}

function isSupportedImageExtension(extension: string): boolean {
  return (BULK_PHOTO_ALLOWED_EXTENSIONS as readonly string[]).includes(extension);
}

/**
 * Classifies chosen photo files by exact 10-digit NISN stem, supported image extension,
 * and duplicate NISN conflicts before hitting the server.
 */
export function classifyBulkPhotoFiles(
  entries: readonly BulkPhotoFileDescriptor[],
): ClassifiedBulkPhotoFile[] {
  const parsed = entries.map((entry) => {
    const cleanName = baseNameOf(entry.fileName || entry.relativePath);
    const { stem, extension } = splitStemAndExtension(cleanName);
    const extAllowed = isSupportedImageExtension(extension);
    const mimeRaw = entry.mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
    const mimeAllowed = !mimeRaw || BULK_PHOTO_ALLOWED_MIME_TYPES.has(mimeRaw);

    if (!extAllowed || !mimeAllowed) {
      return {
        ...entry,
        fileName: cleanName,
        stem,
        extension,
        nisn: null,
        issue: "unsupported_type" as const,
      };
    }

    if (!TEN_DIGIT_NISN_PATTERN.test(stem)) {
      return {
        ...entry,
        fileName: cleanName,
        stem,
        extension,
        nisn: null,
        issue: "invalid_name" as const,
      };
    }

    return {
      ...entry,
      fileName: cleanName,
      stem,
      extension,
      nisn: stem,
      issue: null,
    };
  });

  const countsByNisn = new Map<string, number>();
  for (const item of parsed) {
    if (item.nisn) {
      countsByNisn.set(item.nisn, (countsByNisn.get(item.nisn) ?? 0) + 1);
    }
  }

  return parsed.map((item) => {
    if (item.nisn && (countsByNisn.get(item.nisn) ?? 0) > 1) {
      return {
        ...item,
        issue: "duplicate_nisn" as const,
      };
    }
    return item;
  });
}

export function mergeBulkPhotoMatches(
  classified: readonly ClassifiedBulkPhotoFile[],
  matchesByNisn: ReadonlyMap<string, MatchedStudentPhotoInfo>,
): PreviewBulkPhotoRow[] {
  return classified.map((item) => {
    if (item.issue) {
      return {
        ...item,
        status: item.issue,
        studentId: null,
        studentName: null,
        className: null,
      };
    }

    const match = item.nisn ? matchesByNisn.get(item.nisn) : undefined;
    if (!match) {
      return {
        ...item,
        status: "not_found",
        studentId: null,
        studentName: null,
        className: null,
      };
    }

    return {
      ...item,
      status: match.hasPhoto ? "replaces" : "ready",
      studentId: match.studentId,
      studentName: match.name,
      className: match.className,
    };
  });
}
