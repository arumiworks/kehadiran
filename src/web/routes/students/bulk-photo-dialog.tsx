import {
  BULK_PHOTO_STATUS_LABELS,
  classifyBulkPhotoFiles,
  type MatchedStudentPhotoInfo,
  mergeBulkPhotoMatches,
  type PreviewBulkPhotoRow,
} from "@shared/bulk-photos";
import type { MatchStudentPhotosResponse } from "@shared/students";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { Facts } from "@/components/facts";
import { FilePickerButton } from "@/components/form-fields";
import { Download04Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { InlineSpinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { readApiErrorMessage, readCsrfToken } from "@/lib/api";
import { downloadBlob } from "@/lib/export-download";
import {
  BULK_PHOTO_CONCURRENCY,
  BULK_PHOTO_MAX_RETRIES,
  buildSkippedBulkPhotosXlsxBlob,
  type ExtractedBulkPhotoFile,
  extractBulkPhotoFiles,
  isTransientUploadFailure,
  prepareBulkStudentPhoto,
  runWithConcurrency,
  type SkippedBulkPhotoRow,
} from "@/lib/student-bulk-photos";

interface BulkPhotoDialogProps {
  open: boolean;
  onClose: () => void;
}

type DialogStep = "choose" | "preview" | "uploading" | "summary";

const MATCH_CHUNK_SIZE = 200;

async function matchStudentPhotosByNisn(
  nisns: readonly string[],
): Promise<Map<string, MatchedStudentPhotoInfo>> {
  const unique = Array.from(new Set(nisns));
  const map = new Map<string, MatchedStudentPhotoInfo>();
  const csrf = readCsrfToken();

  for (let start = 0; start < unique.length; start += MATCH_CHUNK_SIZE) {
    const chunk = unique.slice(start, start + MATCH_CHUNK_SIZE);
    const response = await fetch("/api/students/photos/match", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify({ nisns: chunk }),
    });
    if (!response.ok) {
      throw new Error(
        await readApiErrorMessage(
          response,
          "Pencocokan NISN gagal. Periksa koneksi, lalu coba lagi.",
        ),
      );
    }
    const payload = (await response.json()) as MatchStudentPhotosResponse;
    for (const item of payload.matches) {
      map.set(item.nisn, item);
    }
  }

  return map;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function uploadPreparedPhotoWithRetry(
  studentId: string,
  jpegBlob: Blob,
  signal?: AbortSignal,
): Promise<{ ok: true } | { ok: false; message: string; aborted?: boolean }> {
  const csrf = readCsrfToken();
  for (let attempt = 0; attempt <= BULK_PHOTO_MAX_RETRIES; attempt += 1) {
    if (signal?.aborted) {
      return { ok: false, message: "Dihentikan oleh pengguna.", aborted: true };
    }
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(studentId)}/photo`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "image/jpeg",
          ...(csrf ? { "x-csrf-token": csrf } : {}),
        },
        body: jpegBlob,
        signal,
      });

      if (response.ok) {
        return { ok: true };
      }

      const message = await readApiErrorMessage(response, "Foto gagal diunggah. Coba lagi.");
      if (attempt < BULK_PHOTO_MAX_RETRIES && isTransientUploadFailure(null, response.status)) {
        await waitMs(400 * (attempt + 1));
        continue;
      }
      return { ok: false, message };
    } catch (error) {
      if (signal?.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        return { ok: false, message: "Dihentikan oleh pengguna.", aborted: true };
      }
      if (attempt < BULK_PHOTO_MAX_RETRIES && isTransientUploadFailure(error)) {
        await waitMs(400 * (attempt + 1));
        continue;
      }
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Koneksi terputus saat mengunggah foto.",
      };
    }
  }

  return { ok: false, message: "Foto gagal diunggah setelah beberapa percobaan." };
}

export function BulkPhotoDialog({ open, onClose }: BulkPhotoDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const blobByIdRef = useRef<Map<string, Blob>>(new Map());
  const thumbUrlByIdRef = useRef<Map<string, string>>(new Map());

  const [step, setStep] = useState<DialogStep>("choose");
  const [matchingBusy, setMatchingBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewRows, setPreviewRows] = useState<PreviewBulkPhotoRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [wasAborted, setWasAborted] = useState(false);
  const [skippedRows, setSkippedRows] = useState<SkippedBulkPhotoRow[]>([]);
  const [exportingSkipped, setExportingSkipped] = useState(false);

  const revokeAllThumbnails = useCallback(() => {
    for (const url of thumbUrlByIdRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    thumbUrlByIdRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      revokeAllThumbnails();
    };
  }, [revokeAllThumbnails]);

  const resetDialog = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    revokeAllThumbnails();
    blobByIdRef.current.clear();
    setStep("choose");
    setMatchingBusy(false);
    setErrorMessage(null);
    setPreviewRows([]);
    setSelectedIds(new Set());
    setProgressDone(0);
    setProgressTotal(0);
    setUploadedCount(0);
    setFailedCount(0);
    setWasAborted(false);
    setSkippedRows([]);
  };

  const handleClose = () => {
    resetDialog();
    onClose();
  };

  const handleFilesSelected = async (files: FileList | null) => {
    const fileList = files ? Array.from(files) : [];
    if (fileList.length === 0) {
      return;
    }

    setErrorMessage(null);
    setMatchingBusy(true);
    try {
      const extracted: ExtractedBulkPhotoFile[] = await extractBulkPhotoFiles(fileList);
      if (extracted.length === 0) {
        setErrorMessage("Tidak ada berkas foto yang ditemukan di pilihan Anda.");
        return;
      }

      revokeAllThumbnails();
      blobByIdRef.current.clear();

      for (const entry of extracted) {
        blobByIdRef.current.set(entry.id, entry.blob);
        if (entry.mimeType?.startsWith("image/")) {
          thumbUrlByIdRef.current.set(entry.id, URL.createObjectURL(entry.blob));
        }
      }

      const classified = classifyBulkPhotoFiles(extracted);
      const validNisns = classified
        .filter((item) => !item.issue && item.nisn)
        .map((item) => item.nisn as string);

      const matchesByNisn =
        validNisns.length > 0
          ? await matchStudentPhotosByNisn(validNisns)
          : new Map<string, MatchedStudentPhotoInfo>();

      const merged = mergeBulkPhotoMatches(classified, matchesByNisn);
      const initialSelected = new Set<string>(
        merged
          .filter((row) => row.status === "ready" || row.status === "replaces")
          .map((row) => row.id),
      );

      setPreviewRows(merged);
      setSelectedIds(initialSelected);
      setStep("preview");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Berkas foto gagal dibaca. Pilih berkas gambar atau ZIP yang valid.",
      );
    } finally {
      setMatchingBusy(false);
    }
  };

  const selectableRows = useMemo(
    () => previewRows.filter((row) => row.status === "ready" || row.status === "replaces"),
    [previewRows],
  );
  const allSelectableChecked =
    selectableRows.length > 0 && selectableRows.every((row) => selectedIds.has(row.id));
  const someSelectableChecked =
    !allSelectableChecked && selectableRows.some((row) => selectedIds.has(row.id));

  const readyCount = previewRows.filter((row) => row.status === "ready").length;
  const replacesCount = previewRows.filter((row) => row.status === "replaces").length;
  const problemCount = previewRows.length - readyCount - replacesCount;

  const handleStartUpload = async () => {
    const queue = selectableRows.filter((row) => selectedIds.has(row.id) && row.studentId);
    if (queue.length === 0) {
      return;
    }

    const baseSkipped: SkippedBulkPhotoRow[] = previewRows
      .filter((row) => !selectedIds.has(row.id) || !row.studentId)
      .map((row) => ({
        fileName: row.fileName,
        nisn: row.nisn ?? "",
        studentName: row.studentName ?? "",
        reason:
          row.status === "ready" || row.status === "replaces"
            ? "Tidak dipilih oleh Anda"
            : BULK_PHOTO_STATUS_LABELS[row.status],
      }));

    const controller = new AbortController();
    abortRef.current = controller;
    setStep("uploading");
    setErrorMessage(null);
    setProgressDone(0);
    setProgressTotal(queue.length);
    setUploadedCount(0);
    setFailedCount(0);
    setWasAborted(false);

    const failureRows: SkippedBulkPhotoRow[] = [];
    const processedIds = new Set<string>();
    let successTotal = 0;
    let failureTotal = 0;

    await runWithConcurrency(
      queue,
      BULK_PHOTO_CONCURRENCY,
      async (row, _index, signal) => {
        processedIds.add(row.id);
        const sourceBlob = blobByIdRef.current.get(row.id);
        if (!sourceBlob || !row.studentId) {
          failureTotal += 1;
          failureRows.push({
            fileName: row.fileName,
            nisn: row.nisn ?? "",
            studentName: row.studentName ?? "",
            reason: "Berkas gambar tidak ditemukan di peramban.",
          });
          setProgressDone((prev) => prev + 1);
          return;
        }

        try {
          const prepared = await prepareBulkStudentPhoto(sourceBlob);
          const result = await uploadPreparedPhotoWithRetry(row.studentId, prepared, signal);
          if (result.ok) {
            successTotal += 1;
          } else {
            failureTotal += 1;
            failureRows.push({
              fileName: row.fileName,
              nisn: row.nisn ?? "",
              studentName: row.studentName ?? "",
              reason: result.message,
            });
          }
        } catch (error) {
          failureTotal += 1;
          failureRows.push({
            fileName: row.fileName,
            nisn: row.nisn ?? "",
            studentName: row.studentName ?? "",
            reason:
              error instanceof Error ? error.message : "Foto gagal diproses sebelum diunggah.",
          });
        } finally {
          setProgressDone((prev) => prev + 1);
        }
      },
      controller.signal,
    );

    if (controller.signal.aborted) {
      for (const row of queue) {
        if (!processedIds.has(row.id)) {
          failureRows.push({
            fileName: row.fileName,
            nisn: row.nisn ?? "",
            studentName: row.studentName ?? "",
            reason: "Dihentikan sebelum diunggah.",
          });
        }
      }
      setWasAborted(true);
    }

    abortRef.current = null;
    setUploadedCount(successTotal);
    setFailedCount(failureTotal);
    setSkippedRows([...baseSkipped, ...failureRows]);
    setStep("summary");

    if (successTotal > 0) {
      await queryClient.invalidateQueries({ queryKey: ["students"] });
    }
  };

  const handleDownloadSkipped = async () => {
    setExportingSkipped(true);
    try {
      const blob = await buildSkippedBulkPhotosXlsxBlob(skippedRows);
      downloadBlob(blob, "foto-siswa-dilewati.xlsx");
      toast.success("Daftar foto yang dilewati sudah diunduh.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Daftar Excel gagal dibuat. Coba lagi.");
    } finally {
      setExportingSkipped(false);
    }
  };

  const uploadPercent = progressTotal > 0 ? Math.round((progressDone / progressTotal) * 100) : 0;

  const footer = (() => {
    if (step === "preview") {
      return (
        <>
          <Button variant="outline" onClick={resetDialog}>
            Pilih berkas lain
          </Button>
          <Button disabled={selectedIds.size === 0} onClick={() => void handleStartUpload()}>
            Unggah {selectedIds.size} foto
          </Button>
        </>
      );
    }
    if (step === "uploading") {
      return (
        <Button variant="destructive" onClick={() => abortRef.current?.abort()}>
          Hentikan
        </Button>
      );
    }
    if (step === "summary") {
      return (
        <>
          {skippedRows.length > 0 ? (
            <Button
              variant="outline"
              disabled={exportingSkipped}
              onClick={() => void handleDownloadSkipped()}
            >
              <Download04Icon aria-hidden="true" />
              {exportingSkipped ? "Menyiapkan…" : "Unduh daftar dilewati (Excel)"}
            </Button>
          ) : null}
          <Button onClick={handleClose}>Selesai</Button>
        </>
      );
    }
    return undefined;
  })();

  return (
    <AppModal
      open={open}
      title="Unggah foto siswa sekaligus"
      size="lg"
      locked={step === "uploading"}
      onClose={handleClose}
      footer={footer}
    >
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}

      {step === "choose" ? (
        <div className="space-y-6">
          <p className="type-body text-muted-foreground">
            Beri nama setiap foto dengan 10 digit NISN siswa, misalnya 0091234561.jpg. Anda bisa
            memilih beberapa berkas foto, satu berkas ZIP, atau satu folder. Foto akan diperkecil
            otomatis sebelum dikirim agar lebih ringan.
          </p>

          <div className="flex flex-wrap gap-3">
            <FilePickerButton
              accept=".jpg,.jpeg,.png,.webp,.zip,image/jpeg,image/png,image/webp,application/zip"
              multiple
              variant="default"
              label="Pilih berkas atau ZIP"
              disabled={matchingBusy}
              onFiles={(files) => void handleFilesSelected(files)}
            />
            <FilePickerButton
              multiple
              directory
              variant="outline"
              label="Pilih folder"
              disabled={matchingBusy}
              onFiles={(files) => void handleFilesSelected(files)}
            />
          </div>

          {matchingBusy ? <InlineSpinner description="Memeriksa dan mencocokkan NISN…" /> : null}
        </div>
      ) : null}

      {step === "preview" ? (
        <div className="space-y-4">
          <Facts
            items={[
              { label: "Foto baru", value: readyCount },
              { label: "Ganti foto lama", value: replacesCount },
              { label: "Dilewati", value: problemCount },
              { label: "Dipilih untuk diunggah", value: selectedIds.size },
            ]}
          />

          <Table aria-label="Pratinjau foto siswa" wrapperClassName="border-y border-border">
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    id={`${baseId}-select-all`}
                    aria-label="Pilih semua foto yang cocok"
                    checked={allSelectableChecked}
                    indeterminate={someSelectableChecked}
                    onCheckedChange={() =>
                      setSelectedIds(
                        new Set(allSelectableChecked ? [] : selectableRows.map((row) => row.id)),
                      )
                    }
                  />
                </TableHead>
                <TableHead className="w-12 text-right">No.</TableHead>
                <TableHead>Foto</TableHead>
                <TableHead>Nama berkas</TableHead>
                <TableHead>Siswa</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {previewRows.map((row, index) => {
                const canSelect = row.status === "ready" || row.status === "replaces";
                const selected = canSelect && selectedIds.has(row.id);
                const thumbUrl = thumbUrlByIdRef.current.get(row.id);
                return (
                  <TableRow key={row.id} data-state={selected ? "selected" : undefined}>
                    <TableCell className="w-12">
                      <Checkbox
                        id={`${baseId}-photo-${index}`}
                        aria-label={`Pilih ${row.fileName}`}
                        checked={selected}
                        disabled={!canSelect}
                        onCheckedChange={() => {
                          if (!canSelect) {
                            return;
                          }
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (!next.delete(row.id)) {
                              next.add(row.id);
                            }
                            return next;
                          });
                        }}
                      />
                    </TableCell>
                    <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                    <TableCell>
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={row.studentName ?? row.fileName}
                          className="h-10 w-8 rounded-sm object-cover"
                        />
                      ) : (
                        <span className="type-help text-muted-foreground">Tidak ada</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{row.fileName}</TableCell>
                    <TableCell>
                      {row.studentName ? (
                        <div>
                          <p className="text-foreground">{row.studentName}</p>
                          <p className="type-help text-muted-foreground tabular-nums">
                            {row.className}, NISN {row.nisn}
                          </p>
                        </div>
                      ) : (
                        <span className="type-help text-muted-foreground tabular-nums">
                          {row.nisn ?? "Tidak cocok"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>{BULK_PHOTO_STATUS_LABELS[row.status]}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {step === "uploading" ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <p className="type-item">Mengunggah foto siswa</p>
              <p className="type-help text-muted-foreground tabular-nums">{uploadPercent}%</p>
            </div>
            <Progress value={uploadPercent} max={100} aria-label="Mengunggah foto siswa" />
            <p className="type-help text-muted-foreground tabular-nums">
              {progressDone} dari {progressTotal} foto diproses.
            </p>
          </div>
          <p className="type-body text-muted-foreground">
            Jangan tutup halaman sampai unggahan selesai atau tekan Hentikan jika ingin membatalkan
            sisa antrean.
          </p>
        </div>
      ) : null}

      {step === "summary" ? (
        <div className="space-y-4">
          {wasAborted ? (
            <Notice kind="warning" title="Unggahan dihentikan">
              Foto yang sudah berhasil disimpan tetap tersimpan. Sisa foto masuk ke daftar dilewati.
            </Notice>
          ) : failedCount > 0 ? (
            <Notice kind="warning" title={`${failedCount} foto gagal diunggah`}>
              Unduh daftar dilewati untuk melihat alasan setiap berkas yang belum tersimpan.
            </Notice>
          ) : (
            <Notice kind="success" title="Unggahan foto selesai">
              Semua foto terpilih sudah tersimpan.
            </Notice>
          )}
          <Facts
            items={[
              { label: "Berhasil diunggah", value: uploadedCount },
              { label: "Gagal", value: failedCount },
              { label: "Dilewati", value: skippedRows.length },
            ]}
          />
        </div>
      ) : null}
    </AppModal>
  );
}
