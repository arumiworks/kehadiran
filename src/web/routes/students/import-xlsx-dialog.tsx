import Download from "@carbon/icons-react/es/Download";
import {
  Button,
  FileUploaderButton,
  InlineLoading,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableSelectAll,
  TableSelectRow,
} from "@carbon/react";
import {
  type ImportCommitConflict,
  type ImportPreviewResult,
  STUDENT_IMPORT_COLUMNS,
} from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useId, useMemo, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { Facts } from "@/components/facts";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { apiClient, readApiErrorMessage } from "@/lib/api";
import { downloadStudentImportTemplate, parseStudentImportWorkbook } from "@/lib/student-xlsx";

interface ImportXlsxDialogProps {
  open: boolean;
  onClose: () => void;
  academicYear: string;
}

export function ImportXlsxDialog({ open, onClose, academicYear }: ImportXlsxDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [parsingFile, setParsingFile] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [selectedUpdateNisns, setSelectedUpdateNisns] = useState<Set<string>>(() => new Set());
  const [commitConflicts, setCommitConflicts] = useState<ImportCommitConflict[]>([]);

  function resetState() {
    setErrorMessage(null);
    setPreview(null);
    setSelectedUpdateNisns(new Set());
    setCommitConflicts([]);
  }

  const previewMutation = useMutation({
    mutationFn: async (payload: {
      fileName: string;
      rows: Awaited<ReturnType<typeof parseStudentImportWorkbook>>;
    }) => {
      const response = await apiClient.api.students.imports.preview.$post({
        json: payload,
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response, "Berkas gagal diperiksa. Coba lagi."));
      }
      return response.json();
    },
    onSuccess: (result) => {
      setErrorMessage(null);
      setCommitConflicts([]);
      setPreview(result);
      const initialUpdates = new Set<string>();
      for (const row of result.rows) {
        if (row.status === "update" && row.normalized) {
          initialUpdates.add(row.normalized.nisn);
        }
      }
      setSelectedUpdateNisns(initialUpdates);
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  const commitMutation = useMutation({
    mutationFn: async ({ importId, updateNisns }: { importId: string; updateNisns: string[] }) => {
      const response = await apiClient.api.students.imports[":id"].commit.$post({
        param: { id: importId },
        json: { updateNisns },
      });
      if (!response.ok) {
        throw new Error(
          await readApiErrorMessage(response, "Data siswa belum tersimpan. Coba lagi."),
        );
      }
      return response.json();
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["students"] }),
        queryClient.invalidateQueries({ queryKey: ["classes"] }),
      ]);

      if (result.conflicts.length > 0) {
        setCommitConflicts(result.conflicts);
        toast.warning(
          `${result.createdCount} siswa baru dan ${result.updatedCount} perubahan sudah disimpan. ${result.conflicts.length} baris tidak tersimpan.`,
        );
        return;
      }

      toast.success(
        `${result.createdCount} siswa baru dan ${result.updatedCount} perubahan sudah disimpan.`,
      );
      resetState();
      onClose();
    },
    onError: (error) => {
      setErrorMessage(error.message);
    },
  });

  async function handleDownloadTemplate() {
    setDownloadingTemplate(true);
    setErrorMessage(null);
    try {
      await downloadStudentImportTemplate(academicYear);
      toast.success("Templat Excel sudah diunduh.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Templat Excel gagal dibuat. Coba lagi.",
      );
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setErrorMessage(null);
    setParsingFile(true);
    try {
      const buffer = await file.arrayBuffer();
      const rows = await parseStudentImportWorkbook(buffer);
      previewMutation.mutate({ fileName: file.name, rows });
    } catch (error) {
      setPreview(null);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Berkas Excel tidak bisa dibaca. Pilih berkas lain.",
      );
    } finally {
      setParsingFile(false);
    }
  }

  const updateRows = useMemo(
    () => (preview ? preview.rows.filter((row) => row.status === "update" && row.normalized) : []),
    [preview],
  );

  const errorRows = useMemo(
    () => (preview ? preview.rows.filter((row) => row.status === "error") : []),
    [preview],
  );

  const allUpdatesSelected =
    updateRows.length > 0 &&
    updateRows.every((row) => row.normalized && selectedUpdateNisns.has(row.normalized.nisn));

  const actionableWriteCount = (preview?.summary.newCount ?? 0) + selectedUpdateNisns.size;
  const isBusy = parsingFile || previewMutation.isPending || commitMutation.isPending;

  const closeDialog = () => {
    resetState();
    onClose();
  };

  const footer =
    commitConflicts.length > 0 ? (
      <Button onClick={closeDialog}>Tutup</Button>
    ) : preview ? (
      <>
        <Button kind="secondary" disabled={commitMutation.isPending} onClick={resetState}>
          Pilih berkas lain
        </Button>
        <Button
          disabled={commitMutation.isPending || actionableWriteCount === 0}
          onClick={() =>
            commitMutation.mutate({
              importId: preview.importId,
              updateNisns: Array.from(selectedUpdateNisns),
            })
          }
        >
          {commitMutation.isPending ? "Menyimpan…" : `Simpan ${actionableWriteCount} siswa`}
        </Button>
      </>
    ) : undefined;

  return (
    <AppModal
      open={open}
      title="Impor siswa dari Excel"
      size="lg"
      locked={commitMutation.isPending}
      onClose={closeDialog}
      footer={footer}
    >
      {errorMessage ? <Notice kind="error" title={errorMessage} /> : null}

      {commitConflicts.length > 0 ? (
        <Notice kind="warning" title="Sebagian baris tidak tersimpan">
          <ul>
            {commitConflicts.map((conflict) => (
              <li key={`${conflict.rowNumber}-${conflict.nisn}`}>
                Baris {conflict.rowNumber}, NISN {conflict.nisn}: {conflict.message}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      {!preview ? (
        <>
          <section className="space-y-2">
            <h3 className="type-item">1. Isi templat</h3>
            <p className="type-body">
              Kolom wajib:{" "}
              {STUDENT_IMPORT_COLUMNS.filter((column) => column.required)
                .map((column) => column.header)
                .join(", ")}
              . Tulis tanggal lahir seperti 2026-06-04.
            </p>
            <Button
              kind="tertiary"
              renderIcon={Download}
              disabled={downloadingTemplate}
              onClick={() => void handleDownloadTemplate()}
            >
              {downloadingTemplate ? "Menyiapkan…" : "Unduh templat"}
            </Button>
          </section>

          <section className="space-y-2">
            <h3 className="type-item">2. Unggah berkas</h3>
            <p className="type-body">
              Paling banyak 5.000 siswa. Anda bisa memeriksa perubahannya sebelum disimpan.
            </p>
            <FileUploaderButton
              accept={[
                ".xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              ]}
              buttonKind="primary"
              size="lg"
              disableLabelChanges
              labelText="Pilih berkas Excel"
              name="studentXlsxFile"
              disabled={isBusy}
              onChange={(event) => void handleFileChange(event)}
            />
            {isBusy ? (
              <InlineLoading description="Memeriksa isi berkas…" iconDescription="Memuat" />
            ) : null}
          </section>
        </>
      ) : null}

      {preview && commitConflicts.length === 0 ? (
        <>
          <Facts
            items={[
              { label: "Berkas", value: preview.fileName ?? "Excel" },
              { label: "Siswa baru", value: preview.summary.newCount },
              { label: "Data berubah", value: preview.summary.updateCount },
              { label: "Tidak berubah", value: preview.summary.unchangedCount },
              { label: "Baris bermasalah", value: preview.summary.errorCount },
              ...(preview.newClassNames.length > 0
                ? [{ label: "Kelas baru", value: preview.newClassNames.join(", ") }]
                : []),
            ]}
          />

          {errorRows.length > 0 ? (
            <Notice kind="error" title={`${errorRows.length} baris tidak akan disimpan`}>
              <ul className="max-h-44 overflow-y-auto">
                {errorRows.map((row) => (
                  <li key={row.rowNumber}>
                    Baris {row.rowNumber}
                    {row.raw.name ? `, ${row.raw.name}` : ""}: {row.errors.join(" ")}
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}

          {updateRows.length > 0 ? (
            <section className="space-y-2">
              <h3 className="type-item">Data yang berubah</h3>
              <p className="type-body">Hapus centang pada siswa yang tidak ingin Anda perbarui.</p>
              <Table size="lg" aria-label="Data yang berubah">
                <TableHead>
                  <TableRow>
                    <TableSelectAll
                      id={`${baseId}-select-all-updates`}
                      name="select-all-updates"
                      aria-label="Pilih semua perubahan"
                      checked={allUpdatesSelected}
                      indeterminate={!allUpdatesSelected && selectedUpdateNisns.size > 0}
                      onSelect={() =>
                        setSelectedUpdateNisns(
                          new Set(
                            allUpdatesSelected
                              ? []
                              : updateRows.flatMap((row) => row.normalized?.nisn ?? []),
                          ),
                        )
                      }
                    />
                    <TableHeader className="w-12 text-right">No.</TableHeader>
                    <TableHeader>Siswa</TableHeader>
                    <TableHeader>Sebelum</TableHeader>
                    <TableHeader>Sesudah</TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {updateRows.map((row, index) => {
                    const nisn = row.normalized?.nisn ?? "";
                    return (
                      <TableRow key={row.rowNumber}>
                        <TableSelectRow
                          id={`${baseId}-update-${row.rowNumber}`}
                          name={`update-${row.rowNumber}`}
                          aria-label={`Perbarui ${row.normalized?.name ?? nisn}`}
                          checked={selectedUpdateNisns.has(nisn)}
                          onSelect={() =>
                            setSelectedUpdateNisns((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(nisn)) {
                                next.add(nisn);
                              }
                              return next;
                            })
                          }
                        />
                        <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                        <TableCell>
                          <div className="py-2">
                            <p className="text-foreground">{row.normalized?.name}</p>
                            <p className="type-help tabular-nums">NISN {nisn}</p>
                          </div>
                        </TableCell>
                        <TableCell>
                          {row.diffs.map((diff) => (
                            <p key={diff.field}>
                              {diff.label}: {diff.before}
                            </p>
                          ))}
                        </TableCell>
                        <TableCell>
                          {row.diffs.map((diff) => (
                            <p key={diff.field} className="text-foreground">
                              {diff.label}: {diff.after}
                            </p>
                          ))}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
          ) : null}
        </>
      ) : null}
    </AppModal>
  );
}
