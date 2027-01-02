import {
  BACKUP_FILE_LABELS,
  BACKUP_FILE_NAMES,
  BACKUP_RETENTION_DAYS,
  BACKUP_TRIGGER_LABELS,
  type BackupCreateResponse,
  BackupCreateResponseSchema,
  type BackupFileName,
  type BackupListResponse,
  BackupListResponseSchema,
  type BackupSummary,
} from "@shared/backups";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowDown01RoundIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableSkeleton } from "@/components/ui/skeleton";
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
import { formatBackupDate, formatBackupDateTime, formatCount } from "./backup-format";
import { RestoreBackupDialog } from "./restore-backup-dialog";

const BACKUPS_QUERY_KEY = ["admin", "backups"] as const;

interface BackupsTabProps {
  timeZone: string;
}

function formatRetentionYears(retentionDays: number): string {
  const years = Math.round(retentionDays / 365);
  if (years >= 1) {
    return `${years} tahun`;
  }
  return `${retentionDays} hari`;
}

function backupDownloadName(backup: BackupSummary, filename: BackupFileName): string {
  return `cadangan-${backup.schoolDate}-${filename}`;
}

function backupFileNames(backup: BackupSummary): BackupFileName[] {
  if (backup.files.length === 0) {
    return [...BACKUP_FILE_NAMES];
  }
  const present = new Set(backup.files.map((file) => file.name));
  return BACKUP_FILE_NAMES.filter((name) => present.has(name));
}

function sortBackupsNewestFirst(backups: BackupSummary[]): BackupSummary[] {
  return [...backups].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

async function fetchBackupList(): Promise<BackupListResponse> {
  const response = await fetch("/api/admin/backups", {
    method: "GET",
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Daftar cadangan gagal dimuat. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = BackupListResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Daftar cadangan tidak bisa dibaca. Muat ulang halaman, lalu coba lagi.");
  }
  return parsed.data;
}

async function createBackupNow(): Promise<BackupCreateResponse> {
  const csrf = readCsrfToken();
  const response = await fetch("/api/admin/backups", {
    method: "POST",
    credentials: "include",
    headers: {
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Cadangan gagal dibuat. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = BackupCreateResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Hasil cadangan tidak bisa dibaca. Muat ulang halaman, lalu periksa daftar.");
  }
  return parsed.data;
}

async function downloadBackupFile(backup: BackupSummary, filename: BackupFileName): Promise<void> {
  const response = await fetch(
    `/api/admin/backups/${encodeURIComponent(backup.id)}/${encodeURIComponent(filename)}`,
    {
      method: "GET",
      credentials: "include",
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Berkas cadangan gagal diunduh. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const blob = await response.blob();
  downloadBlob(blob, backupDownloadName(backup, filename));
}

export function BackupsTab({ timeZone }: BackupsTabProps) {
  const queryClient = useQueryClient();
  const [createError, setCreateError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [restoreBackup, setRestoreBackup] = useState<BackupSummary | null>(null);

  const backupsQuery = useQuery({
    queryKey: BACKUPS_QUERY_KEY,
    queryFn: fetchBackupList,
  });

  const createMutation = useMutation({
    mutationFn: createBackupNow,
    onSuccess: async (data) => {
      setCreateError(null);
      await queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY });
      toast.success(
        data.reusedExisting
          ? "Cadangan yang sudah ada dipakai kembali. Tidak ada salinan baru."
          : "Cadangan sekolah sudah dibuat.",
      );
    },
    onError: (error) => {
      const message =
        error instanceof Error
          ? error.message
          : "Cadangan gagal dibuat. Periksa koneksi, lalu coba lagi.";
      setCreateError(message);
      toast.error(message);
    },
  });

  async function handleDownload(backup: BackupSummary, filename: BackupFileName) {
    const key = `${backup.id}:${filename}`;
    setDownloadingKey(key);
    setDownloadError(null);
    try {
      await downloadBackupFile(backup, filename);
      toast.success(`${BACKUP_FILE_LABELS[filename]} sudah diunduh.`);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Berkas cadangan gagal diunduh. Periksa koneksi, lalu coba lagi.";
      setDownloadError(message);
      toast.error(message);
    } finally {
      setDownloadingKey(null);
    }
  }

  const backups = backupsQuery.data ? sortBackupsNewestFirst(backupsQuery.data.backups) : [];
  const lastRun = backupsQuery.data?.lastRun ?? null;
  const retentionLabel = formatRetentionYears(
    backupsQuery.data?.retentionDays ?? BACKUP_RETENTION_DAYS,
  );

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <p className="type-body max-w-[65ch] text-muted-foreground">
          Cadangan dibuat otomatis pada hari terakhir setiap bulan pukul 22.00 dan disimpan{" "}
          {retentionLabel}.
        </p>
        {lastRun ? (
          lastRun.status === "failed" ? (
            <Notice kind="error" title="Cadangan terakhir gagal dibuat">
              Waktu: {formatBackupDateTime(lastRun.ranAt, timeZone)} (
              {BACKUP_TRIGGER_LABELS[lastRun.trigger]}).{" "}
              {lastRun.error
                ? `Keterangan: ${lastRun.error}`
                : "Periksa penyimpanan sekolah, lalu coba lagi."}
            </Notice>
          ) : (
            <p className="type-help text-muted-foreground tabular-nums">
              Cadangan terakhir: {formatBackupDateTime(lastRun.ranAt, timeZone)} (
              {BACKUP_TRIGGER_LABELS[lastRun.trigger]}). Hasil:{" "}
              {lastRun.reusedExisting ? "Berhasil (salinan yang ada dipakai kembali)" : "Berhasil"}.
            </p>
          )
        ) : null}
        <Button disabled={createMutation.isPending} onClick={() => createMutation.mutate()}>
          {createMutation.isPending ? "Membuat cadangan…" : "Buat cadangan sekarang"}
        </Button>
        {createError ? <Notice kind="error" title={createError} /> : null}
      </div>

      {backupsQuery.isPending ? (
        <TableSkeleton columnCount={7} rowCount={4} aria-label="Memuat daftar cadangan" />
      ) : null}

      {backupsQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar cadangan gagal dimuat"
          retry={{ busy: backupsQuery.isFetching, onClick: () => void backupsQuery.refetch() }}
        >
          {backupsQuery.error.message}
        </Notice>
      ) : null}

      {downloadError ? <Notice kind="error" title={downloadError} /> : null}

      {backupsQuery.isSuccess && backups.length === 0 ? (
        <p className="type-body text-muted-foreground">Belum ada cadangan.</p>
      ) : null}

      {backups.length > 0 ? (
        <Table aria-label="Daftar cadangan" className="tabular-nums">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 text-right">No.</TableHead>
              <TableHead>Waktu</TableHead>
              <TableHead>Dibuat</TableHead>
              <TableHead>Siswa</TableHead>
              <TableHead>Staf</TableHead>
              <TableHead>Catatan kehadiran</TableHead>
              <TableHead>Tindakan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {backups.map((backup, index) => {
              const dateLabel = formatBackupDate(backup.schoolDate);
              const downloading = downloadingKey?.startsWith(`${backup.id}:`) ?? false;
              return (
                <TableRow key={backup.id}>
                  <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatBackupDateTime(backup.createdAt, timeZone)}
                  </TableCell>
                  <TableCell>
                    {backup.trigger === "manual" && backup.actorName
                      ? `Oleh ${backup.actorName}`
                      : BACKUP_TRIGGER_LABELS[backup.trigger]}
                  </TableCell>
                  <TableCell>{formatCount(backup.counts.students)}</TableCell>
                  <TableCell>{formatCount(backup.counts.staff)}</TableCell>
                  <TableCell>{formatCount(backup.counts.attendanceEntries)}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={downloadingKey !== null}
                            aria-label={`Unduh berkas cadangan ${dateLabel}`}
                          >
                            {downloading ? "Mengunduh…" : "Unduh"}
                            <ArrowDown01RoundIcon aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {backupFileNames(backup).map((filename) => (
                            <DropdownMenuItem
                              key={filename}
                              onSelect={() => void handleDownload(backup, filename)}
                            >
                              {BACKUP_FILE_LABELS[filename]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Pulihkan data dari cadangan ${dateLabel}`}
                        onClick={() => setRestoreBackup(backup)}
                      >
                        Pulihkan
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}

      <RestoreBackupDialog
        backup={restoreBackup}
        timeZone={timeZone}
        onClose={() => setRestoreBackup(null)}
        onRestored={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: BACKUPS_QUERY_KEY }),
            queryClient.invalidateQueries({ queryKey: ["admin"] }),
            queryClient.invalidateQueries({ queryKey: ["me"] }),
          ]);
        }}
      />
    </div>
  );
}
