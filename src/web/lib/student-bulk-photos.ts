import {
  BULK_PHOTO_ALLOWED_EXTENSIONS,
  type BulkPhotoFileDescriptor,
  isIgnoredBulkPhotoPath,
} from "@shared/bulk-photos";

export const BULK_PHOTO_MAX_WIDTH = 600;
export const BULK_PHOTO_MAX_HEIGHT = 800;
export const BULK_PHOTO_TARGET_BYTES = 160 * 1024;
export const BULK_PHOTO_HARD_MAX_BYTES = 2 * 1024 * 1024;
export const BULK_PHOTO_QUALITY_STEPS = [0.82, 0.72, 0.62, 0.52] as const;
export const BULK_PHOTO_CONCURRENCY = 3;
export const BULK_PHOTO_MAX_RETRIES = 2;

export interface ExtractedBulkPhotoFile extends BulkPhotoFileDescriptor {
  blob: Blob;
}

export interface SkippedBulkPhotoRow {
  fileName: string;
  nisn: string;
  studentName: string;
  reason: string;
}

/**
 * Reads JPEG EXIF Orientation tag (0x0112) from raw bytes.
 * Returns 1 when absent, invalid, or non-JPEG.
 */
export function parseJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) {
      return 1;
    }
    const marker = view.getUint8(offset + 1);
    offset += 2;

    if (marker === 0xd9 || marker === 0xda) {
      return 1;
    }

    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > view.byteLength) {
      return 1;
    }

    if (marker === 0xe1 && segmentLength >= 10) {
      const exifStart = offset + 2;
      const isExifHeader =
        view.getUint8(exifStart) === 0x45 &&
        view.getUint8(exifStart + 1) === 0x78 &&
        view.getUint8(exifStart + 2) === 0x69 &&
        view.getUint8(exifStart + 3) === 0x66 &&
        view.getUint8(exifStart + 4) === 0x00 &&
        view.getUint8(exifStart + 5) === 0x00;

      if (isExifHeader) {
        const tiffStart = exifStart + 6;
        if (tiffStart + 8 <= view.byteLength) {
          const byteOrder = view.getUint16(tiffStart, false);
          const littleEndian = byteOrder === 0x4949;
          if (byteOrder === 0x4949 || byteOrder === 0x4d4d) {
            const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
            const ifdStart = tiffStart + firstIfdOffset;
            if (ifdStart + 2 <= view.byteLength) {
              const entryCount = view.getUint16(ifdStart, littleEndian);
              for (let index = 0; index < entryCount; index += 1) {
                const entryOffset = ifdStart + 2 + index * 12;
                if (entryOffset + 12 > view.byteLength) {
                  break;
                }
                const tag = view.getUint16(entryOffset, littleEndian);
                if (tag === 0x0112) {
                  const orientation = view.getUint16(entryOffset + 8, littleEndian);
                  return orientation >= 1 && orientation <= 8 ? orientation : 1;
                }
              }
            }
          }
        }
      }
    }

    offset += segmentLength;
  }

  return 1;
}

/**
 * Computes proportional downscale dimensions fitting within maxW x maxH without upscaling or cropping.
 */
export function computeResizedDimensions(
  width: number,
  height: number,
  maxWidth = BULK_PHOTO_MAX_WIDTH,
  maxHeight = BULK_PHOTO_MAX_HEIGHT,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function mimeFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  return "";
}

function fileBaseName(path: string): string {
  const segments = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

async function loadFflate() {
  return import("fflate");
}

/**
 * Extracts image entries from direct files, folder selections (`webkitRelativePath`), or `.zip` archives.
 * System junk files (`__MACOSX`, dotfiles, `Thumbs.db`, `desktop.ini`) are ignored.
 */
export async function extractBulkPhotoFiles(
  files: readonly File[],
): Promise<ExtractedBulkPhotoFile[]> {
  const extracted: ExtractedBulkPhotoFile[] = [];
  let seq = 0;

  for (const file of files) {
    const relativePath =
      "webkitRelativePath" in file &&
      typeof file.webkitRelativePath === "string" &&
      file.webkitRelativePath
        ? file.webkitRelativePath
        : file.name;

    if (file.name.toLowerCase().endsWith(".zip") || file.type === "application/zip") {
      const { unzipSync } = await loadFflate();
      const buffer = new Uint8Array(await file.arrayBuffer());
      const entries = unzipSync(buffer);

      for (const [entryPath, data] of Object.entries(entries)) {
        if (isIgnoredBulkPhotoPath(entryPath)) {
          continue;
        }
        const entryName = fileBaseName(entryPath);
        const mime = mimeFromFileName(entryName);
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        seq += 1;
        extracted.push({
          id: `zip-${seq}-${entryName}`,
          fileName: entryName,
          relativePath: entryPath,
          mimeType: mime,
          blob: new Blob([copy.buffer], { type: mime || "application/octet-stream" }),
        });
      }
      continue;
    }

    if (isIgnoredBulkPhotoPath(relativePath)) {
      continue;
    }

    const baseName = fileBaseName(relativePath);
    const mime = file.type || mimeFromFileName(baseName);
    seq += 1;
    extracted.push({
      id: `file-${seq}-${baseName}`,
      fileName: baseName,
      relativePath,
      mimeType: mime,
      blob: file,
    });
  }

  return extracted;
}

export function isAcceptedBulkPhotoInputName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.endsWith(".zip")) {
    return true;
  }
  return (BULK_PHOTO_ALLOWED_EXTENSIONS as readonly string[]).some((ext) => lower.endsWith(ext));
}

function drawWithExifOrientation(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  orientation: number,
): void {
  const swapped = orientation >= 5 && orientation <= 8;
  const canvasWidth = swapped ? targetHeight : targetWidth;
  const canvasHeight = swapped ? targetWidth : targetHeight;
  ctx.canvas.width = canvasWidth;
  ctx.canvas.height = canvasHeight;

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

  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, targetWidth, targetHeight);
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Foto gagal diolah menjadi JPEG."));
        }
      },
      "image/jpeg",
      quality,
    );
  });
}

/**
 * Normalizes orientation (EXIF upright first), resizes proportionally inside 600x800 without cropping,
 * and encodes as JPEG (stripping EXIF/GPS metadata) stepping quality down to keep files light.
 */
export async function prepareBulkStudentPhoto(blob: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const exifOrientation = parseJpegExifOrientation(bytes);

  let source: CanvasImageSource;
  let srcWidth: number;
  let srcHeight: number;
  let appliedOrientation = 1;
  let closeBitmap: (() => void) | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      closeBitmap = () => bitmap.close();
    } catch {
      const bitmap = await createImageBitmap(blob);
      source = bitmap;
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
      appliedOrientation = exifOrientation;
      closeBitmap = () => bitmap.close();
    }
  } else {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Gambar tidak dapat dibaca."));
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
    const swapped = appliedOrientation >= 5 && appliedOrientation <= 8;
    const orientedWidth = swapped ? srcHeight : srcWidth;
    const orientedHeight = swapped ? srcWidth : srcHeight;
    const resized = computeResizedDimensions(orientedWidth, orientedHeight);
    const drawWidth = swapped ? resized.height : resized.width;
    const drawHeight = swapped ? resized.width : resized.height;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Peramban tidak mendukung pengolahan gambar.");
    }
    ctx.fillStyle = "#ffffff";
    canvas.width = resized.width;
    canvas.height = resized.height;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    drawWithExifOrientation(
      ctx,
      source,
      srcWidth,
      srcHeight,
      drawWidth,
      drawHeight,
      appliedOrientation,
    );

    let output = await canvasToJpegBlob(canvas, BULK_PHOTO_QUALITY_STEPS[0]);
    for (const quality of BULK_PHOTO_QUALITY_STEPS.slice(1)) {
      if (output.size <= BULK_PHOTO_TARGET_BYTES) {
        break;
      }
      output = await canvasToJpegBlob(canvas, quality);
    }

    if (output.size > BULK_PHOTO_HARD_MAX_BYTES) {
      throw new Error("Ukuran foto setelah diperkecil masih lebih dari 2 MB.");
    }

    return output;
  } finally {
    closeBitmap?.();
  }
}

export class TransientUploadError extends Error {
  status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "TransientUploadError";
    this.status = status;
  }
}

export function isTransientUploadFailure(error: unknown, status?: number): boolean {
  if (status === 429 || (status !== undefined && status >= 500)) {
    return true;
  }
  if (error instanceof TransientUploadError) {
    return true;
  }
  if (error instanceof TypeError) {
    return true;
  }
  return false;
}

/**
 * Runs async work with bounded concurrency (default 3) and stops cleanly when aborted.
 */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number, signal?: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (items.length === 0) {
    return;
  }

  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  const runWorker = async () => {
    while (!signal?.aborted) {
      const current = nextIndex;
      if (current >= items.length) {
        return;
      }
      nextIndex += 1;
      const item = items[current];
      if (item === undefined) {
        return;
      }
      await worker(item, current, signal);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
}

async function loadExcelJs() {
  const mod = await import("exceljs");
  return mod.default ?? mod;
}

function toExactArrayBuffer(input: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (input instanceof Uint8Array) {
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    return copy.buffer;
  }
  return input.slice(0);
}

/**
 * Builds an Excel workbook listing photos skipped or failed during bulk upload.
 */
export async function buildSkippedBulkPhotosXlsxBlob(
  rows: readonly SkippedBulkPhotoRow[],
): Promise<Blob> {
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PRIMA Absensi";
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet("Foto dilewati", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  worksheet.columns = [
    {
      header: "No.",
      key: "rowNo",
      width: 7,
      style: { numFmt: "0", alignment: { horizontal: "right" } },
    },
    { header: "Nama berkas", key: "fileName", width: 28 },
    { header: "NISN", key: "nisn", width: 16, style: { numFmt: "@" } },
    { header: "Siswa", key: "studentName", width: 28 },
    { header: "Alasan", key: "reason", width: 42 },
  ];

  const headerRow = worksheet.getRow(1);
  headerRow.getCell(1).alignment = { horizontal: "right" };
  headerRow.font = { bold: true, color: { argb: "FF102432" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEEF3F7" },
  };
  headerRow.commit();

  rows.forEach((row, index) => {
    const added = worksheet.addRow({
      rowNo: { formula: "ROW()-1", result: index + 1 },
      fileName: row.fileName,
      nisn: row.nisn,
      studentName: row.studentName,
      reason: row.reason,
    });
    added.getCell("rowNo").numFmt = "0";
    added.getCell("rowNo").alignment = { horizontal: "right" };
    added.getCell("nisn").numFmt = "@";
    added.commit();
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return new Blob([toExactArrayBuffer(new Uint8Array(rawBuffer))], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
