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
import { AppModal } from "@/components/app-modal";
import { Facts } from "@/components/facts";
import { TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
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
import { formatBackupDateTime, formatCount } from "./backup-format";

interface RestoreBackupDialogProps {
  backup: BackupSummary | null;
  timeZone: string;
  onClose: () => void;
  onRestored: () => Promise<void>;
}

interface CountRow {
  key: string;
  label: string;
  current: number;
  backup: number;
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
  onClose,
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
  const showMismatch = confirmation.trim().length > 0 && preview !== undefined && !nameMatches;
  const formId = `${baseId}-form`;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canConfirm) {
      return;
    }
    setRestoreError(null);
    restoreMutation.mutate();
  }

  return (
    <AppModal
      open={open}
      title={restoreResult ? "Data sekolah sudah dipulihkan" : "Pulihkan data sekolah"}
      size="md"
      danger={restoreResult === null}
      locked={restoreMutation.isPending}
      onClose={onClose}
      footer={
        restoreResult ? (
          <Button onClick={onClose}>Tutup</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={restoreMutation.isPending} onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" form={formId} variant="destructive" disabled={!canConfirm}>
              {restoreMutation.isPending ? "Memulihkan data…" : "Pulihkan data"}
            </Button>
          </>
        )
      }
    >
      {previewQuery.isPending ? (
        <TableSkeleton columnCount={3} rowCount={4} aria-label="Memuat ringkasan pemulihan" />
      ) : null}

      {previewQuery.isError ? (
        <Notice
          kind="error"
          title="Ringkasan pemulihan gagal dimuat"
          retry={{ busy: previewQuery.isFetching, onClick: () => void previewQuery.refetch() }}
        >
          {previewQuery.error.message}
        </Notice>
      ) : null}

      {restoreResult ? (
        <>
          <p className="type-body">Cadangan pengaman dari data sebelumnya juga sudah dibuat.</p>
          <Facts
            items={[
              { label: "Siswa", value: formatCount(restoreResult.counts.students) },
              { label: "Staf", value: formatCount(restoreResult.counts.staff) },
              {
                label: "Catatan kehadiran",
                value: formatCount(restoreResult.counts.attendanceEntries),
              },
            ]}
          />
        </>
      ) : null}

      {preview && !restoreResult ? (
        <form id={formId} className="space-y-6" noValidate onSubmit={handleSubmit}>
          <Notice
            kind="warning"
            title={`Data sekolah diganti dengan cadangan ${formatBackupDateTime(preview.backup.createdAt, timeZone)}`}
          >
            <p>{preview.warning}</p>
            <p>Data yang lebih baru dari cadangan ini akan hilang.</p>
          </Notice>

          <Table aria-label="Jumlah data sekarang dan di cadangan" className="tabular-nums">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Data</TableHead>
                <TableHead>Sekarang</TableHead>
                <TableHead>Di cadangan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {countRows(preview.currentCounts, preview.backupCounts).map((row) => (
                <TableRow key={row.key}>
                  <TableCell>{row.label}</TableCell>
                  <TableCell>{formatCount(row.current)}</TableCell>
                  <TableCell>{formatCount(row.backup)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {restoreError ? <Notice kind="error" title={restoreError} /> : null}

          <TextField
            id={`${baseId}-confirmation`}
            name="confirmation"
            label={preview.confirmationLabel}
            helperText={`Ketik: ${preview.schoolName}`}
            autoComplete="off"
            spellCheck={false}
            value={confirmation}
            disabled={restoreMutation.isPending}
            error={showMismatch ? `Belum sama. Ketik: ${preview.schoolName}` : undefined}
            onChange={(event) => setConfirmation(event.target.value)}
          />

          {restoreMutation.isPending ? (
            <p role="status" className="type-body">
              Pemulihan sedang berjalan. Jangan tutup halaman ini.
            </p>
          ) : null}
        </form>
      ) : null}
    </AppModal>
  );
}
