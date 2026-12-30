import {
  type AttachmentAccessLog,
  LEAVE_ATTACHMENT_ALLOWED_MIMES,
  LEAVE_ATTACHMENT_MAX_BYTES,
  LEAVE_ATTACHMENT_MAX_PIXELS,
  LEAVE_VIEW_DEDUP_WINDOW_MS,
  type LeaveAttachmentMime,
  sanitizeAttachmentFilename,
} from "../../shared/leaves.ts";
import type { FirestoreClient } from "./firestore.ts";
import { buildR2Key } from "./r2.ts";

export const BACKUP_LEAVE_ATTACHMENT_STORE_PREFIX = "backups/leave-attachment-store/";

const ALLOWED_MIME_SET = new Set<string>(LEAVE_ATTACHMENT_ALLOWED_MIMES);

const MIME_TO_EXTENSIONS: Record<LeaveAttachmentMime, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

const MIME_TO_CANONICAL_EXT: Record<LeaveAttachmentMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const KEEP_PNG_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "gAMA", "cHRM", "sRGB", "IDAT", "IEND"]);

export interface LeaveAttachmentIndexDoc {
  attachmentId: string;
  ownerType: "leave" | "group";
  ownerId: string;
  leaveId: string | null;
  groupId: string | null;
  studentId: string | null;
  classId: string | null;
  className: string | null;
  academicYear: string;
  r2Key: string;
  originalName: string;
  mimeType: LeaveAttachmentMime;
  sizeBytes: number;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
}

export function normalizeDeclaredAttachmentMime(raw: string): string {
  const cleaned = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleaned === "image/jpg") {
    return "image/jpeg";
  }
  return cleaned;
}

export function detectLeaveAttachmentMime(bytes: Uint8Array): LeaveAttachmentMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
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
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  return null;
}

export function extensionMatchesMime(filename: string, mime: LeaveAttachmentMime): boolean {
  const lower = filename.trim().toLowerCase();
  const allowed = MIME_TO_EXTENSIONS[mime];
  return allowed.some((ext) => lower.endsWith(ext));
}

export function leaveAttachmentR2Key(
  ownerId: string,
  attachmentId: string,
  mime: LeaveAttachmentMime,
): string {
  return buildR2Key("leaveAttachments", ownerId, `${attachmentId}.${MIME_TO_CANONICAL_EXT[mime]}`);
}

export function backupLeaveAttachmentStoreKey(attachmentId: string): string {
  return buildR2Key("backups", "leave-attachment-store", attachmentId);
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function fourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

export function readImageDimensions(
  bytes: Uint8Array,
  mime: LeaveAttachmentMime,
): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (bytes.length < 24 || fourCC(bytes, 12) !== "IHDR") {
      return null;
    }
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        return null;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) {
        return null;
      }
      const marker = bytes[offset] ?? 0;
      offset += 1;
      if (marker === 0xd9 || marker === 0xda) {
        return null;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        continue;
      }
      if (offset + 2 > bytes.length) {
        return null;
      }
      const length = readUint16BE(bytes, offset);
      if (length < 2 || offset + length > bytes.length) {
        return null;
      }
      if (
        (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) &&
        length >= 7 &&
        offset + 7 <= bytes.length
      ) {
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += length;
    }
    return null;
  }

  if (mime === "image/webp") {
    if (bytes.length < 20) {
      return null;
    }
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const chunkId = fourCC(bytes, offset);
      const chunkSize = readUint32LE(bytes, offset + 4);
      const dataStart = offset + 8;
      if (dataStart + chunkSize > bytes.length) {
        break;
      }
      if (chunkId === "VP8X" && chunkSize >= 10) {
        const width = readUint24LE(bytes, dataStart + 4) + 1;
        const height = readUint24LE(bytes, dataStart + 7) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunkId === "VP8 " && chunkSize >= 10) {
        const width = (((bytes[dataStart + 7] ?? 0) << 8) | (bytes[dataStart + 6] ?? 0)) & 0x3fff;
        const height = (((bytes[dataStart + 9] ?? 0) << 8) | (bytes[dataStart + 8] ?? 0)) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (chunkId === "VP8L" && chunkSize >= 5 && bytes[dataStart] === 0x2f) {
        const bits = readUint32LE(bytes, dataStart + 1);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >>> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset = dataStart + chunkSize + (chunkSize % 2);
    }
  }

  return null;
}

function concatUint8Arrays(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  return output;
}

/**
 * Pure-TS defense-in-depth metadata stripping for Cloudflare Workers (no native canvas/sharp).
 * Strips EXIF/XMP/IPTC/comments and trailing payloads beyond EOF markers.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      break;
    }
    const markerStart = offset;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      break;
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;

    if (marker === 0xd9) {
      parts.push(new Uint8Array([0xff, 0xd9]));
      return concatUint8Arrays(parts);
    }

    if (marker === 0xda) {
      // Scan through image entropy data up to EOI (FF D9), dropping trailing bytes after EOI.
      let eoiEnd = bytes.length;
      for (let i = offset; i < bytes.length - 1; i += 1) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
          eoiEnd = i + 2;
        }
      }
      parts.push(bytes.subarray(markerStart, eoiEnd));
      return concatUint8Arrays(parts);
    }

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(bytes.subarray(markerStart, offset));
      continue;
    }

    if (offset + 2 > bytes.length) {
      break;
    }
    const segmentLength = readUint16BE(bytes, offset);
    const segmentEnd = offset + segmentLength;
    if (segmentLength < 2 || segmentEnd > bytes.length) {
      break;
    }

    // Strip APP1 (EXIF/XMP), APP13 (IPTC/Photoshop), and COM (comment) segments.
    const shouldStrip = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!shouldStrip) {
      parts.push(bytes.subarray(markerStart, segmentEnd));
    }
    offset = segmentEnd;
  }

  return concatUint8Arrays(parts);
}

export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) {
    return bytes;
  }
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > bytes.length) {
      break;
    }
    const chunkType = fourCC(bytes, offset + 4);
    if (KEEP_PNG_CHUNKS.has(chunkType)) {
      parts.push(bytes.subarray(offset, chunkEnd));
    }
    offset = chunkEnd;
    if (chunkType === "IEND") {
      return concatUint8Arrays(parts);
    }
  }

  return concatUint8Arrays(parts);
}

export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12) {
    return bytes;
  }
  const declaredRiffEnd = Math.min(bytes.length, 8 + readUint32LE(bytes, 4));
  const chunks: Uint8Array[] = [];
  let offset = 12;
  let removedExif = false;
  let removedXmp = false;

  while (offset + 8 <= declaredRiffEnd) {
    const chunkId = fourCC(bytes, offset);
    const chunkSize = readUint32LE(bytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const chunkEnd = offset + 8 + paddedSize;
    if (chunkEnd > declaredRiffEnd) {
      break;
    }
    if (chunkId === "EXIF") {
      removedExif = true;
    } else if (chunkId === "XMP ") {
      removedXmp = true;
    } else {
      chunks.push(bytes.slice(offset, chunkEnd));
    }
    offset = chunkEnd;
  }

  if ((removedExif || removedXmp) && chunks[0] && fourCC(chunks[0], 0) === "VP8X") {
    const flags = chunks[0][8] ?? 0;
    let nextFlags = flags;
    if (removedExif) {
      nextFlags &= ~0x08;
    }
    if (removedXmp) {
      nextFlags &= ~0x04;
    }
    chunks[0][8] = nextFlags;
  }

  const body = concatUint8Arrays(chunks);
  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 4), 0);
  writeUint32LE(header, 4, 4 + body.byteLength);
  header.set(bytes.subarray(8, 12), 8);
  return concatUint8Arrays([header, body]);
}

export function stripImageMetadata(bytes: Uint8Array, mime: LeaveAttachmentMime): Uint8Array {
  if (mime === "image/jpeg") {
    return stripJpegMetadata(bytes);
  }
  if (mime === "image/png") {
    return stripPngMetadata(bytes);
  }
  if (mime === "image/webp") {
    return stripWebpMetadata(bytes);
  }
  return bytes;
}

export type LeaveAttachmentValidationResult =
  | {
      ok: true;
      mimeType: LeaveAttachmentMime;
      originalName: string;
      sanitizedBytes: Uint8Array;
    }
  | {
      ok: false;
      status: 400 | 413;
      message: string;
    };

export function validateAndSanitizeLeaveAttachment(options: {
  bytes: ArrayBuffer;
  filename: string;
  declaredContentType: string;
}): LeaveAttachmentValidationResult {
  if (options.bytes.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      message: "Berkas lampiran tidak boleh kosong.",
    };
  }
  if (options.bytes.byteLength > LEAVE_ATTACHMENT_MAX_BYTES) {
    return {
      ok: false,
      status: 413,
      message: "Ukuran file melebihi batas 10 MB.",
    };
  }

  const declared = normalizeDeclaredAttachmentMime(options.declaredContentType);
  if (declared && declared !== "application/octet-stream" && !ALLOWED_MIME_SET.has(declared)) {
    return {
      ok: false,
      status: 400,
      message: "File harus berupa gambar JPG, PNG, WebP, atau PDF.",
    };
  }

  const rawBytes = new Uint8Array(options.bytes);
  const detected = detectLeaveAttachmentMime(rawBytes);
  if (!detected) {
    return {
      ok: false,
      status: 400,
      message: "File harus berupa gambar JPG, PNG, WebP, atau PDF.",
    };
  }

  const safeName = sanitizeAttachmentFilename(options.filename);
  if (!extensionMatchesMime(safeName, detected)) {
    return {
      ok: false,
      status: 400,
      message: "Isi file tidak sesuai dengan format yang diizinkan.",
    };
  }

  if (declared && declared !== "application/octet-stream" && declared !== detected) {
    return {
      ok: false,
      status: 400,
      message: "Isi file tidak sesuai dengan format yang diizinkan.",
    };
  }

  if (detected !== "application/pdf") {
    const dims = readImageDimensions(rawBytes, detected);
    if (dims && dims.width * dims.height > LEAVE_ATTACHMENT_MAX_PIXELS) {
      return {
        ok: false,
        status: 400,
        message: "Resolusi gambar terlalu besar. Gunakan gambar maksimal 24 megapiksel.",
      };
    }
    const stripped = stripImageMetadata(rawBytes, detected);
    return {
      ok: true,
      mimeType: detected,
      originalName: safeName,
      sanitizedBytes: stripped,
    };
  }

  return {
    ok: true,
    mimeType: detected,
    originalName: safeName,
    sanitizedBytes: rawBytes,
  };
}

function toAsciiDispositionFilename(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_");
  return ascii || "lampiran";
}

export function leaveAttachmentResponseHeaders(options: {
  mimeType: LeaveAttachmentMime;
  originalName: string;
  isDownload: boolean;
}): Headers {
  const headers = new Headers();
  const safeName = sanitizeAttachmentFilename(options.originalName);
  const asciiName = toAsciiDispositionFilename(safeName);
  const disposition = options.isDownload ? "attachment" : "inline";

  headers.set("Content-Type", options.mimeType);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Content-Disposition",
    `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
  );
  headers.set(
    "Content-Security-Policy",
    options.mimeType === "application/pdf"
      ? "default-src 'none'; frame-ancestors 'self'"
      : "sandbox; default-src 'none'; frame-ancestors 'self'",
  );
  return headers;
}

export async function logAttachmentAccess(options: {
  firestore: FirestoreClient;
  attachmentIndex: LeaveAttachmentIndexDoc;
  actor: { uid: string; name: string };
  ipAddress: string;
  isDownload: boolean;
  now?: Date;
}): Promise<boolean> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();

  if (!options.isDownload) {
    // Single-field EQUAL query avoids composite index requirements; filter actor & 10-min window in memory.
    const existingRows = await options.firestore.runQuery<Partial<AttachmentAccessLog>>({
      from: [{ collectionId: "attachmentAccessLogs" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "attachmentId" },
          op: "EQUAL",
          value: { stringValue: options.attachmentIndex.attachmentId },
        },
      },
    });

    const hasRecentInlineView = existingRows.some((row) => {
      if (row.data.actorUid !== options.actor.uid || row.data.isDownload === true) {
        return false;
      }
      const createdMs = Date.parse(String(row.data.createdAt ?? ""));
      return (
        Number.isFinite(createdMs) &&
        nowMs - createdMs >= 0 &&
        nowMs - createdMs < LEAVE_VIEW_DEDUP_WINDOW_MS
      );
    });

    if (hasRecentInlineView) {
      return false;
    }
  }

  const id = crypto.randomUUID();
  const logDoc: AttachmentAccessLog = {
    id,
    attachmentId: options.attachmentIndex.attachmentId,
    leaveId: options.attachmentIndex.leaveId,
    groupId: options.attachmentIndex.groupId,
    studentId: options.attachmentIndex.studentId,
    actorUid: options.actor.uid,
    actorName: options.actor.name,
    ipAddress: options.ipAddress || "unknown",
    isDownload: options.isDownload,
    createdAt: now.toISOString(),
  };
  await options.firestore.setDocument(
    `attachmentAccessLogs/${id}`,
    logDoc as unknown as Record<string, unknown>,
  );
  return true;
}
