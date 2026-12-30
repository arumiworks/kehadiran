import type { ArchiveExportQuery } from "@shared/exports";
import { toast } from "@/components/toast";
import { archiveExportFile } from "@/lib/export-archive";
import { downloadBlob } from "@/lib/export-download";

export const ARCHIVE_MISS_MESSAGE =
  "Berkas sudah diunduh. Salinan arsip sekolah belum tersimpan. Anda bisa mengunduh lagi nanti.";

/**
 * Mengunduh berkas ke perangkat staf, lalu menyimpan salinan arsip sekolah.
 * Gagal arsip tidak membatalkan unduhan.
 */
export async function completeStaffDownload(options: {
  blob: Blob;
  filename: string;
  archive: ArchiveExportQuery;
  successMessage: string;
}): Promise<void> {
  downloadBlob(options.blob, options.filename);

  try {
    await archiveExportFile({
      blob: options.blob,
      kind: options.archive.kind,
      filename: options.archive.filename,
      ...(options.archive.dateKey ? { dateKey: options.archive.dateKey } : {}),
      ...(options.archive.fromDate ? { fromDate: options.archive.fromDate } : {}),
      ...(options.archive.toDate ? { toDate: options.archive.toDate } : {}),
      ...(options.archive.classId ? { classId: options.archive.classId } : {}),
      ...(options.archive.studentId ? { studentId: options.archive.studentId } : {}),
      ...(options.archive.rowCount !== undefined ? { rowCount: options.archive.rowCount } : {}),
    });
    toast.success(options.successMessage);
  } catch {
    toast.warning(ARCHIVE_MISS_MESSAGE);
  }
}
