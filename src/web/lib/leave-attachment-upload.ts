import {
  LEAVE_ATTACHMENT_ALLOWED_MIMES,
  LEAVE_ATTACHMENT_MAX_BYTES,
  LEAVE_ATTACHMENT_MAX_PIXELS,
  LEAVE_MAX_ATTACHMENTS,
  sanitizeAttachmentFilename,
} from "@shared/leaves";
import { computeResizedDimensions, parseJpegExifOrientation } from "./student-bulk-photos";

export const LEAVE_IMAGE_MAX_SIDE = 2000;
export const LEAVE_IMAGE_JPEG_QUALITY = 0.85;
export const LEAVE_ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf";

const ALLOWED_MIME_SET = new Set<string>(LEAVE_ATTACHMENT_ALLOWED_MIMES);

function normalizeMime(raw: string, filename: string): string {
  const cleaned = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleaned === "image/jpg") {
    return "image/jpeg";
  }
  if (cleaned) {
    return cleaned;
  }
  const lower = filename.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".pdf")) {
    return "application/pdf";
  }
  return "";
}

function toJpgFilename(filename: string): string {
  const safe = sanitizeAttachmentFilename(filename);
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  return `${stem.slice(0, 116)}.jpg`;
}

function drawWithOrientation(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number,
  orientation: number,
): void {
  const swapped = orientation >= 5 && orientation <= 8;
  const canvasWidth = swapped ? targetHeight : targetWidth;
  const canvasHeight = swapped ? targetWidth : targetHeight;
  ctx.canvas.width = canvasWidth;
  ctx.canvas.height = canvasHeight;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  switch (orientation) {
    case 2:
      ctx.translate(canvasWidth, 0);
      ctx.scale(-1, 1);
      break;
    case 3:
      ctx.translate(canvasWidth, canvasHeight);
      ctx.rotate(Math.PI);
      break;
    case 4:
      ctx.translate(0, canvasHeight);
      ctx.scale(1, -1);
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -canvasWidth);
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(canvasHeight, -canvasWidth);
      ctx.scale(-1, 1);
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-canvasHeight, 0);
      break;
    default:
      break;
  }

  ctx.drawImage(source, 0, 0, srcWidth, srcHeight, 0, 0, targetWidth, targetHeight);
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Gambar gagal diolah ulang. Coba pilih file lain."));
        }
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Prepares a single leave attachment on the client before upload:
 * validates type and 10 MB size cap, passes PDFs untouched, and re-encodes
 * JPG/PNG/WebP images upright (<=2000 px longest side, <=24 MP, white background,
 * JPEG quality 0.85) so EXIF/GPS metadata is stripped before leaving the browser.
 */
export async function prepareLeaveAttachmentFile(file: File): Promise<File> {
  if (file.size === 0) {
    throw new Error("Berkas lampiran tidak boleh kosong.");
  }
  if (file.size > LEAVE_ATTACHMENT_MAX_BYTES) {
    throw new Error("Ukuran file melebihi batas 10 MB.");
  }

  const mime = normalizeMime(file.type, file.name);
  if (!ALLOWED_MIME_SET.has(mime)) {
    throw new Error("File harus berupa gambar JPG, PNG, WebP, atau PDF.");
  }

  if (mime === "application/pdf") {
    return file;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const exifOrientation = parseJpegExifOrientation(bytes);

  let source: CanvasImageSource;
  let srcWidth: number;
  let srcHeight: number;
  let appliedOrientation = 1;
  let closeBitmap: (() => void) | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const bitmap = await createImageBitmap(file);
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      appliedOrientation = exifOrientation;
      closeBitmap = () => bitmap.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Gambar tidak bisa dibaca."));
        el.src = objectUrl;
      });
      source = img;
      srcWidth = img.naturalWidth || img.width;
      srcHeight = img.naturalHeight || img.height;
      appliedOrientation = exifOrientation;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  try {
    if (srcWidth * srcHeight > LEAVE_ATTACHMENT_MAX_PIXELS) {
      throw new Error("Resolusi gambar terlalu besar. Gunakan gambar maksimal 24 megapiksel.");
    }

    const swapped = appliedOrientation >= 5 && appliedOrientation <= 8;
    const orientedWidth = swapped ? srcHeight : srcWidth;
    const orientedHeight = swapped ? srcWidth : srcHeight;
    const resized = computeResizedDimensions(
      orientedWidth,
      orientedHeight,
      LEAVE_IMAGE_MAX_SIDE,
      LEAVE_IMAGE_MAX_SIDE,
    );
    const drawWidth = swapped ? resized.height : resized.width;
    const drawHeight = swapped ? resized.width : resized.height;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return file;
    }

    drawWithOrientation(
      ctx,
      source,
      srcWidth,
      srcHeight,
      drawWidth,
      drawHeight,
      appliedOrientation,
    );
    const outputBlob = await canvasToJpegBlob(canvas, LEAVE_IMAGE_JPEG_QUALITY);
    if (outputBlob.size > LEAVE_ATTACHMENT_MAX_BYTES) {
      throw new Error("Ukuran file setelah diperkecil masih melebihi batas 10 MB.");
    }

    return new File([outputBlob], toJpgFilename(file.name), { type: "image/jpeg" });
  } finally {
    closeBitmap?.();
  }
}

export function validateAttachmentSelectionCount(
  existingCount: number,
  incomingCount: number,
): string | null {
  if (existingCount + incomingCount > LEAVE_MAX_ATTACHMENTS) {
    return "Lampiran paling banyak 3 file.";
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}
