import {
  type ImportCommitConflict,
  type ImportPreviewResult,
  STUDENT_IMPORT_COLUMNS,
} from "@shared/students";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { Facts } from "@/components/facts";
import { FilePickerButton } from "@/components/form-fields";
import { Download04Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineSpinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiClient, readApiErrorMessage } from "@/lib/api";
import {
  downloadStudentImportTemplate,
  type ParsedStudentImportFile,
  parseStudentImportFile,
} from "@/lib/student-xlsx";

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
    mutationFn: async (payload: ParsedStudentImportFile) => {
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

  async function handleFileSelected(files: FileList | null) {
    const file = files?.[0];
    if (!file) {
      return;
    }

    setErrorMessage(null);
    setParsingFile(true);
    try {
      const parsed = await parseStudentImportFile(file);
      previewMutation.mutate(parsed);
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
        <Button variant="outline" disabled={commitMutation.isPending} onClick={resetState}>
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
            <p className="type-body text-muted-foreground">
              Kolom wajib:{" "}
              {STUDENT_IMPORT_COLUMNS.filter((column) => column.required)
                .map((column) => column.header)
                .join(", ")}
              . Kolom tambahan:{" "}
              {STUDENT_IMPORT_COLUMNS.filter((column) => !column.required)
                .map((column) => column.header)
                .join(", ")}
              . Tulis tanggal lahir seperti 2026-06-04 dan nomor WA diawali 08 atau 628.
            </p>
            <Button
              variant="outline"
              disabled={downloadingTemplate}
              onClick={() => void handleDownloadTemplate()}
            >
              <Download04Icon aria-hidden="true" />
              {downloadingTemplate ? "Menyiapkan…" : "Unduh templat"}
            </Button>
          </section>

          <section className="space-y-2">
            <h3 className="type-item">2. Unggah berkas</h3>
            <p className="type-body text-muted-foreground">
              Ukuran paling besar 5 MB dan paling banyak 2.000 siswa. Jangan pakai rumus di sel
              data; salin sebagai nilai sebelum diunggah. Anda bisa memeriksa perubahannya sebelum
              disimpan.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <FilePickerButton
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                variant="default"
                size="lg"
                label="Pilih berkas Excel"
                disabled={isBusy}
                onFiles={(files) => void handleFileSelected(files)}
              />
              {isBusy ? <InlineSpinner description="Memeriksa isi berkas…" /> : null}
            </div>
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
              <ul className="app-scroller max-h-44 overflow-y-auto">
                {errorRows.map((row) => {
                  const showName = row.raw.name && !row.raw.formulaColumns?.includes("name");
                  return (
                    <li key={row.rowNumber}>
                      Baris {row.rowNumber}
                      {showName ? `, ${row.raw.name}` : ""}: {row.errors.join(" ")}
                    </li>
                  );
                })}
              </ul>
            </Notice>
          ) : null}

          {updateRows.length > 0 ? (
            <section className="space-y-2">
              <h3 className="type-item">Data yang berubah</h3>
              <p className="type-body text-muted-foreground">
                Hapus centang pada siswa yang tidak ingin Anda perbarui.
              </p>
              <Table aria-label="Data yang berubah" wrapperClassName="border-y border-border">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">
                      <Checkbox
                        id={`${baseId}-select-all-updates`}
                        aria-label="Pilih semua perubahan"
                        checked={allUpdatesSelected}
                        indeterminate={!allUpdatesSelected && selectedUpdateNisns.size > 0}
                        onCheckedChange={() =>
                          setSelectedUpdateNisns(
                            new Set(
                              allUpdatesSelected
                                ? []
                                : updateRows.flatMap((row) => row.normalized?.nisn ?? []),
                            ),
                          )
                        }
                      />
                    </TableHead>
                    <TableHead className="w-12 text-right">No.</TableHead>
                    <TableHead>Siswa</TableHead>
                    <TableHead>Sebelum</TableHead>
                    <TableHead>Sesudah</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {updateRows.map((row, index) => {
                    const nisn = row.normalized?.nisn ?? "";
                    const selected = selectedUpdateNisns.has(nisn);
                    return (
                      <TableRow key={row.rowNumber} data-state={selected ? "selected" : undefined}>
                        <TableCell className="w-12">
                          <Checkbox
                            id={`${baseId}-update-${row.rowNumber}`}
                            aria-label={`Perbarui ${row.normalized?.name ?? nisn}`}
                            checked={selected}
                            onCheckedChange={() =>
                              setSelectedUpdateNisns((prev) => {
                                const next = new Set(prev);
                                if (!next.delete(nisn)) {
                                  next.add(nisn);
                                }
                                return next;
                              })
                            }
                          />
                        </TableCell>
                        <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                        <TableCell>
                          <div>
                            <p className="text-foreground">{row.normalized?.name}</p>
                            <p className="type-help text-muted-foreground tabular-nums">
                              NISN {nisn}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {row.diffs.map((diff) => (
                            <p key={diff.field}>
                              {diff.label}: {diff.before || "Kosong"}
                            </p>
                          ))}
                        </TableCell>
                        <TableCell>
                          {row.diffs.map((diff) => (
                            <p key={diff.field} className="text-foreground">
                              {diff.label}: {diff.after || "Kosong"}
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
