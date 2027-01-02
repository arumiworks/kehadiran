import { SCHOOL_GRADE_LABELS, SCHOOL_GRADES, type SchoolGrade } from "@shared/domain";
import {
  type BulkDispensasiResult,
  LEAVE_BULK_MAX_STUDENTS,
  LEAVE_GROUP_SCOPE_LABELS,
  LEAVE_MAX_ATTACHMENTS,
  type LeaveGroupScope,
  type LeaveOptionsResponse,
} from "@shared/leaves";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import {
  FilePickerButton,
  SearchField,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/form-fields";
import { Delete02Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  formatFileSize,
  LEAVE_ATTACHMENT_ACCEPT,
  prepareLeaveAttachmentFile,
  validateAttachmentSelectionCount,
} from "@/lib/leave-attachment-upload";
import { createBulkDispensasiRequest, uploadLeaveAttachmentsApi } from "./api";

interface BulkDispensasiTabProps {
  options: LeaveOptionsResponse | undefined;
}

export function BulkDispensasiTab({ options }: BulkDispensasiTabProps) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const availableScopes: readonly LeaveGroupScope[] = options?.canBulkAllClasses
    ? ["students", "class", "grade"]
    : ["students", "class"];

  const [scope, setScope] = useState<LeaveGroupScope>("class");
  const [classId, setClassId] = useState("");
  const [grade, setGrade] = useState<SchoolGrade>(7);
  const [studentSearch, setStudentSearch] = useState("");
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(() => new Set());
  const [startDate, setStartDate] = useState(options?.todayDateKey ?? "");
  const [endDate, setEndDate] = useState(options?.todayDateKey ?? "");
  const [description, setDescription] = useState("");
  const [initialStatus, setInitialStatus] = useState<"approved" | "pending">("approved");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<BulkDispensasiResult | null>(null);

  const visibleStudents = useMemo(() => {
    const all = options?.students ?? [];
    const term = studentSearch.trim().toLowerCase();
    if (!term) {
      return all;
    }
    return all.filter(
      (student) =>
        student.name.toLowerCase().includes(term) ||
        student.nisn.includes(term) ||
        student.className.toLowerCase().includes(term),
    );
  }, [options?.students, studentSearch]);

  const toggleStudent = (id: string, checked: boolean) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        if (next.size >= LEAVE_BULK_MAX_STUDENTS) {
          return prev;
        }
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }
    const incoming = Array.from(fileList);
    const countError = validateAttachmentSelectionCount(selectedFiles.length, incoming.length);
    if (countError) {
      setFormError(countError);
      return;
    }
    setFormError(null);
    setProcessingFiles(true);
    try {
      const prepared: File[] = [];
      for (const file of incoming) {
        prepared.push(await prepareLeaveAttachmentFile(file));
      }
      setSelectedFiles((prev) => [...prev, ...prepared].slice(0, LEAVE_MAX_ATTACHMENTS));
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Lampiran tidak bisa diproses.");
    } finally {
      setProcessingFiles(false);
    }
  };

  const mutation = useMutation({
    mutationFn: async () => {
      if (!startDate || !endDate) {
        throw new Error("Isi tanggal mulai dan tanggal selesai.");
      }
      if (startDate > endDate) {
        throw new Error("Tanggal selesai harus sama atau setelah tanggal mulai.");
      }
      if (description.trim().length < 5) {
        throw new Error("Keterangan minimal 5 karakter.");
      }
      if (scope === "students" && selectedStudentIds.size === 0) {
        throw new Error("Pilih minimal satu siswa.");
      }
      if (scope === "class" && !classId) {
        throw new Error("Pilih kelas terlebih dahulu.");
      }

      const result = await createBulkDispensasiRequest({
        scope,
        ...(scope === "students" ? { studentIds: [...selectedStudentIds] } : {}),
        ...(scope === "class" ? { classId } : {}),
        ...(scope === "grade" ? { grade } : {}),
        startDate,
        endDate,
        description: description.trim(),
        initialStatus,
      });

      let uploadWarning: string | null = null;
      if (selectedFiles.length > 0 && result.createdCount > 0) {
        try {
          await uploadLeaveAttachmentsApi({ kind: "group", id: result.group.id }, selectedFiles);
        } catch (error) {
          uploadWarning =
            error instanceof Error ? error.message : "Lampiran bersama gagal diunggah.";
        }
      }
      return { result, uploadWarning };
    },
    onSuccess: async ({ result, uploadWarning }) => {
      setLastResult(result);
      setSelectedFiles([]);
      setDescription("");
      setSelectedStudentIds(new Set());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leaves"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      if (uploadWarning) {
        toast.error(
          `Dispensasi tersimpan (${result.createdCount} siswa), namun lampiran gagal diunggah: ${uploadWarning}`,
        );
      } else {
        toast.success(`Dispensasi massal tersimpan untuk ${result.createdCount} siswa.`);
      }
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const busy = mutation.isPending || processingFiles;

  return (
    <section aria-labelledby={`${baseId}-bulk-heading`} className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <h2 id={`${baseId}-bulk-heading`} className="type-section">
          Dispensasi massal
        </h2>
        <p className="type-body text-muted-foreground">
          Catat tugas sekolah resmi atau lomba untuk beberapa siswa sekaligus. Siswa yang sudah
          punya izin aktif pada tanggal sama dilewati.
        </p>
      </div>

      {lastResult ? (
        <Notice
          kind={lastResult.skippedCount > 0 ? "info" : "success"}
          title={`${lastResult.createdCount} siswa tercatat, ${lastResult.skippedCount} siswa dilewati`}
        >
          {lastResult.skippedDetails.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {lastResult.skippedDetails.map((item) => (
                <li key={item.studentId}>
                  {item.studentName} ({item.className}): {item.reason}
                </li>
              ))}
            </ul>
          ) : (
            "Semua siswa yang memenuhi cakupan berhasil dicatat."
          )}
        </Notice>
      ) : null}

      {formError ? <Notice kind="error" title={formError} /> : null}

      <form
        aria-labelledby={`${baseId}-bulk-heading`}
        className="space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setFormError(null);
          mutation.mutate();
        }}
      >
        <SelectField
          id={`${baseId}-scope`}
          label="Cakupan"
          value={scope}
          disabled={busy}
          onChange={(event) => setScope(event.target.value as LeaveGroupScope)}
        >
          {availableScopes.map((item) => (
            <option key={item} value={item}>
              {LEAVE_GROUP_SCOPE_LABELS[item]}
            </option>
          ))}
        </SelectField>

        {scope === "class" ? (
          <SelectField
            id={`${baseId}-class`}
            label="Kelas"
            value={classId}
            disabled={busy}
            onChange={(event) => setClassId(event.target.value)}
          >
            <option value="">Pilih kelas</option>
            {(options?.visibleClasses ?? []).map((cls) => (
              <option key={cls.classId} value={cls.classId}>
                {cls.className}
              </option>
            ))}
          </SelectField>
        ) : null}

        {scope === "grade" ? (
          <SelectField
            id={`${baseId}-grade`}
            label="Tingkat kelas"
            value={String(grade)}
            disabled={busy}
            onChange={(event) => setGrade(Number(event.target.value) as SchoolGrade)}
          >
            {SCHOOL_GRADES.map((item) => (
              <option key={item} value={String(item)}>
                {SCHOOL_GRADE_LABELS[item]}
              </option>
            ))}
          </SelectField>
        ) : null}

        {scope === "students" ? (
          <div className="space-y-3">
            <SearchField
              id={`${baseId}-student-search`}
              label="Cari siswa"
              placeholder="Nama, kelas, atau NISN"
              value={studentSearch}
              disabled={busy}
              onChange={(event) => setStudentSearch(event.target.value)}
              onClear={() => setStudentSearch("")}
            />
            <p className="type-help text-muted-foreground tabular-nums">
              {selectedStudentIds.size} dari maksimal {LEAVE_BULK_MAX_STUDENTS} siswa dipilih.
            </p>
            <div className="app-scroller max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border px-3">
              {visibleStudents.map((student) => (
                <div key={student.id} className="flex min-h-11 items-center gap-3 py-2">
                  <Checkbox
                    id={`${baseId}-pick-${student.id}`}
                    checked={selectedStudentIds.has(student.id)}
                    disabled={busy}
                    onCheckedChange={(checked) => toggleStudent(student.id, checked === true)}
                  />
                  <Label
                    htmlFor={`${baseId}-pick-${student.id}`}
                    className="flex flex-1 cursor-pointer justify-between gap-3 font-normal"
                  >
                    <span>{student.name}</span>
                    <span className="type-help text-muted-foreground">{student.className}</span>
                  </Label>
                </div>
              ))}
              {visibleStudents.length === 0 ? (
                <p className="type-body py-4 text-muted-foreground">
                  Tidak ada siswa yang cocok dengan kata kunci tersebut.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-start-date`}
            label="Tanggal mulai"
            type="date"
            value={startDate}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value;
              setStartDate(next);
              if (endDate && next > endDate) {
                setEndDate(next);
              }
            }}
          />
          <TextField
            id={`${baseId}-end-date`}
            label="Tanggal selesai"
            type="date"
            value={endDate}
            min={startDate || undefined}
            disabled={busy}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </div>

        <TextareaField
          id={`${baseId}-description`}
          label="Keterangan kegiatan"
          helperText="5 hingga 500 karakter"
          rows={3}
          maxLength={500}
          value={description}
          disabled={busy}
          onChange={(event) => setDescription(event.target.value)}
        />

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">Status awal</legend>
          <RadioGroup
            value={initialStatus}
            disabled={busy}
            onValueChange={(value) => setInitialStatus(value as "approved" | "pending")}
            className="flex flex-col gap-2 sm:flex-row sm:gap-6"
          >
            <div className="flex min-h-10 items-center gap-2">
              <RadioGroupItem id={`${baseId}-bulk-approved`} value="approved" />
              <Label htmlFor={`${baseId}-bulk-approved`} className="cursor-pointer font-normal">
                Langsung setujui
              </Label>
            </div>
            <div className="flex min-h-10 items-center gap-2">
              <RadioGroupItem id={`${baseId}-bulk-pending`} value="pending" />
              <Label htmlFor={`${baseId}-bulk-pending`} className="cursor-pointer font-normal">
                Menunggu verifikasi
              </Label>
            </div>
          </RadioGroup>
        </fieldset>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              Lampiran surat tugas ({selectedFiles.length}/{LEAVE_MAX_ATTACHMENTS})
            </span>
            <FilePickerButton
              id={`${baseId}-bulk-attachments`}
              label={processingFiles ? "Memproses…" : "Tambah lampiran"}
              accept={LEAVE_ATTACHMENT_ACCEPT}
              multiple
              disabled={busy || selectedFiles.length >= LEAVE_MAX_ATTACHMENTS}
              onFiles={(files) => void handleAddFiles(files)}
            />
          </div>
          <p className="type-help text-muted-foreground">
            JPG, PNG, WebP, atau PDF, maksimal 10 MB per file.
          </p>
          {selectedFiles.length > 0 ? (
            <ul className="divide-y divide-border border-y border-border">
              {selectedFiles.map((file, index) => (
                <li
                  key={`${file.name}-${file.size}-${file.lastModified}`}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="type-body truncate">{file.name}</p>
                    <p className="type-help text-muted-foreground">{formatFileSize(file.size)}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Hapus lampiran ${file.name}`}
                    disabled={busy}
                    onClick={() =>
                      setSelectedFiles((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
                    }
                  >
                    <Delete02Icon aria-hidden="true" />
                    Hapus
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <Button type="submit" variant="outline" disabled={busy}>
          {mutation.isPending ? "Menyimpan…" : "Simpan Dispensasi massal"}
        </Button>
      </form>
    </section>
  );
}
