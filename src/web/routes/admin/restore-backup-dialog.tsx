import { AlertCircleIcon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type BackupCounts,
  type BackupRestoreInput,
  BackupRestoreInputSchema,
  type BackupRestorePreview,
  BackupRestorePreviewSchema,
  type BackupRestoreResponse,
  BackupRestoreResponseSchema,
  type BackupSummary,
} from "@shared/backups";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { readApiErrorMessage, readCsrfToken } from "@/lib/api";

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

interface RestoreBackupDialogProps {
  backup: BackupSummary | null;
  timeZone: string;
  onOpenChange: (open: boolean) => void;
  onRestored: () => Promise<void>;
}

interface CountRow {
  key: string;
  label: string;
  current: number;
  backup: number;
}

function formatBackupDate(dateKey: string): string {
  const parts = dateKey.split("-");
  const year = parts[0] ?? "";
  const monthIndex = Number(parts[1] ?? "0") - 1;
  const dayNumber = Number(parts[2] ?? "0");
  const monthName = INDONESIAN_MONTHS[monthIndex];

  if (!year || !monthName || !Number.isFinite(dayNumber) || dayNumber <= 0) {
    return dateKey;
  }

  return `${dayNumber} ${monthName} ${year}`;
}

function formatBackupDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  try {
    const dateKey = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(date)
      .replace(":", ".");
    return `${formatBackupDate(dateKey)}, ${time}`;
  } catch {
    return iso;
  }
}

function formatCount(value: number): string {
  return value.toLocaleString("id-ID");
}

function countRows(current: BackupCounts, backup: BackupCounts): CountRow[] {
  const rows: CountRow[] = [
    { key: "students", label: "Siswa", current: current.students, backup: backup.students },
    { key: "staff", label: "Staf", current: current.staff, backup: backup.staff },
    { key: "classes", label: "Kelas", current: current.classes, backup: backup.classes },
    {
      key: "attendanceEntries",
      label: "Catatan kehadiran",
      current: current.attendanceEntries,
      backup: backup.attendanceEntries,
    },
  ];

  if (current.photos !== undefined || backup.photos !== undefined) {
    rows.push({
      key: "photos",
      label: "Foto siswa",
      current: current.photos ?? 0,
      backup: backup.photos ?? 0,
    });
  }

  return rows;
}

function confirmationMatchesSchoolName(typed: string, schoolName: string): boolean {
  return typed.trim() === schoolName;
}

async function fetchRestorePreview(backupId: string): Promise<BackupRestorePreview> {
  const response = await fetch(
    `/api/admin/backups/${encodeURIComponent(backupId)}/restore-preview`,
    {
      method: "GET",
      credentials: "include",
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Ringkasan pemulihan gagal dimuat. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = BackupRestorePreviewSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Ringkasan pemulihan tidak bisa dibaca. Tutup panel, lalu coba lagi.");
  }
  return parsed.data;
}

async function restoreBackup(
  backupId: string,
  confirmation: string,
): Promise<BackupRestoreResponse> {
  const payload: BackupRestoreInput = BackupRestoreInputSchema.parse({ confirmation });
  const csrf = readCsrfToken();
  const response = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}/restore`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Pemulihan gagal. Data sekolah belum diganti. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = BackupRestoreResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      "Hasil pemulihan tidak bisa dibaca. Muat ulang halaman, lalu periksa data sekolah.",
    );
  }
  return parsed.data;
}

export function RestoreBackupDialog({
  backup,
  timeZone,
  onOpenChange,
  onRestored,
}: RestoreBackupDialogProps) {
  const baseId = useId();
  const open = backup !== null;
  const [confirmation, setConfirmation] = useState("");
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResponse | null>(null);

  const previewQuery = useQuery({
    queryKey: ["admin", "backups", backup?.id, "restore-preview"],
    queryFn: () => {
      if (!backup) {
        throw new Error("Pilih cadangan sebelum memuat ringkasan pemulihan.");
      }
      return fetchRestorePreview(backup.id);
    },
    enabled: open,
  });

  const restoreMutation = useMutation({
    mutationFn: async () => {
      if (!backup) {
        throw new Error("Pilih cadangan sebelum memulihkan data.");
      }
      return restoreBackup(backup.id, confirmation);
    },
    onSuccess: async (data) => {
      setRestoreError(null);
      setRestoreResult(data);
      await onRestored();
      toast.success("Data sekolah sudah dipulihkan dari cadangan.");
    },
    onError: (error) => {
      const message =
        error instanceof Error
          ? error.message
          : "Pemulihan gagal. Data sekolah belum diganti. Periksa koneksi, lalu coba lagi.";
      setRestoreError(message);
      toast.error(message);
    },
  });

  const backupId = backup?.id ?? null;

  useEffect(() => {
    if (!backupId) {
      return;
    }
    setConfirmation("");
    setRestoreError(null);
    setRestoreResult(null);
  }, [backupId]);

  const preview = previewQuery.data;
  const nameMatches = preview
    ? confirmationMatchesSchoolName(confirmation, preview.schoolName)
    : false;
  const canConfirm =
    Boolean(preview) && nameMatches && !restoreMutation.isPending && restoreResult === null;
  const confirmationId = `${baseId}-confirmation`;
  const confirmationHintId = `${baseId}-confirmation-hint`;
  const confirmationErrorId = `${baseId}-confirmation-error`;
  const showMismatch = confirmation.trim().length > 0 && preview !== undefined && !nameMatches;

  function handleOpenChange(next: boolean) {
    if (!next && restoreMutation.isPending) {
      return;
    }
    onOpenChange(next);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canConfirm) {
      return;
    }
    setRestoreError(null);
    restoreMutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="w-[min(calc(100dvw-2rem),36rem)]"
        hideCloseButton={restoreMutation.isPending}
      >
        <DialogHeader>
          <DialogTitle>Pulihkan data sekolah</DialogTitle>
          <DialogDescription>
            Pemulihan mengganti data sekolah saat ini dengan isi cadangan ini. Sistem membuat
            cadangan pengaman lebih dulu.
          </DialogDescription>
        </DialogHeader>

        {previewQuery.isPending && (
          <div className="space-y-3" aria-busy="true" aria-live="polite">
            <p className="sr-only">Memuat ringkasan pemulihan.</p>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}

        {previewQuery.isError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-700/25 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            <HugeiconsIcon
              icon={AlertCircleIcon}
              size={18}
              strokeWidth={2}
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <div className="space-y-3">
              <p>{previewQuery.error.message}</p>
              <Button type="button" variant="outline" onClick={() => void previewQuery.refetch()}>
                Coba lagi
              </Button>
            </div>
          </div>
        )}

        {restoreResult && (
          <div className="space-y-4">
            <div
              role="status"
              className="rounded-lg border border-border bg-surface-subtle px-4 py-3 text-sm text-foreground"
            >
              <p className="font-medium">Data sekolah sudah dipulihkan.</p>
              <p className="mt-1 leading-relaxed text-muted-foreground">
                Cadangan pengaman sudah dibuat. Daftar cadangan sudah diperbarui.
              </p>
            </div>
            <dl className="m-0 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
              <div className="flex items-baseline justify-between gap-3 sm:block">
                <dt className="text-muted-foreground">Siswa</dt>
                <dd className="m-0 font-medium tabular-nums text-foreground">
                  {formatCount(restoreResult.counts.students)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 sm:block">
                <dt className="text-muted-foreground">Staf</dt>
                <dd className="m-0 font-medium tabular-nums text-foreground">
                  {formatCount(restoreResult.counts.staff)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 sm:block">
                <dt className="text-muted-foreground">Catatan kehadiran</dt>
                <dd className="m-0 font-medium tabular-nums text-foreground">
                  {formatCount(restoreResult.counts.attendanceEntries)}
                </dd>
              </div>
            </dl>
            <div className="flex justify-end border-t border-border pt-4">
              <Button type="button" className="min-h-11" onClick={() => onOpenChange(false)}>
                Tutup
              </Button>
            </div>
          </div>
        )}

        {preview && !restoreResult && (
          <form className="space-y-4" noValidate onSubmit={handleSubmit}>
            <dl className="m-0 space-y-3 text-sm">
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="text-muted-foreground">Waktu cadangan</dt>
                <dd className="m-0 font-medium tabular-nums text-foreground">
                  {formatBackupDateTime(preview.backup.createdAt, timeZone)}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="text-muted-foreground">Nama sekolah saat ini</dt>
                <dd className="m-0 font-medium text-foreground">{preview.schoolName}</dd>
              </div>
            </dl>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[18rem] border-collapse text-sm">
                <caption className="mb-2 text-left text-sm font-medium text-foreground">
                  Jumlah data sekarang dan di cadangan
                </caption>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="py-2 pr-3 text-left font-medium">
                      Jenis data
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Sekarang
                    </th>
                    <th scope="col" className="py-2 pl-3 text-right font-medium">
                      Di cadangan
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {countRows(preview.currentCounts, preview.backupCounts).map((row) => (
                    <tr key={row.key} className="border-b border-border last:border-b-0">
                      <th scope="row" className="py-2 pr-3 text-left font-medium text-foreground">
                        {row.label}
                      </th>
                      <td className="px-3 py-2 text-right tabular-nums text-foreground">
                        {formatCount(row.current)}
                      </td>
                      <td className="py-2 pl-3 text-right tabular-nums text-foreground">
                        {formatCount(row.backup)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div
              role="note"
              className="flex items-start gap-2.5 rounded-lg border border-amber-700/25 bg-amber-50 px-4 py-3 text-sm text-amber-950"
            >
              <HugeiconsIcon
                icon={InformationCircleIcon}
                size={18}
                strokeWidth={2}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-amber-800"
              />
              <div className="space-y-2 leading-relaxed">
                <p>{preview.warning}</p>
                <p>Data yang lebih baru dari cadangan ini akan diganti.</p>
                <p>
                  Sistem membuat cadangan pengaman lebih dulu. Jika cadangan itu gagal dibuat,
                  pemulihan berhenti.
                </p>
              </div>
            </div>

            {restoreError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-rose-700/25 bg-rose-50 px-4 py-3 text-sm text-rose-900"
              >
                <HugeiconsIcon
                  icon={AlertCircleIcon}
                  size={18}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0"
                />
                <span>{restoreError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor={confirmationId}>{preview.confirmationLabel}</Label>
              <Input
                id={confirmationId}
                name="confirmation"
                autoComplete="off"
                spellCheck={false}
                value={confirmation}
                disabled={restoreMutation.isPending}
                aria-invalid={showMismatch}
                aria-describedby={
                  showMismatch ? `${confirmationHintId} ${confirmationErrorId}` : confirmationHintId
                }
                onChange={(event) => setConfirmation(event.target.value)}
              />
              <p id={confirmationHintId} className="text-sm leading-relaxed text-muted-foreground">
                Ketik nama sekolah persis seperti yang tercantum di atas.
              </p>
              {showMismatch && (
                <p id={confirmationErrorId} className="text-sm font-medium text-rose-800">
                  Nama sekolah belum sama. Periksa ejaan, lalu ketik ulang.
                </p>
              )}
            </div>

            {restoreMutation.isPending && (
              <p role="status" className="text-sm text-muted-foreground">
                Pemulihan sedang berjalan. Tunggu sampai proses ini selesai.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={restoreMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                className="min-h-11 border-rose-700/35 bg-rose-50 text-rose-900 hover:bg-rose-100"
                variant="outline"
                disabled={!canConfirm}
              >
                {restoreMutation.isPending ? "Memulihkan data…" : "Pulihkan data"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
