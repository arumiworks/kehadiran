import {
  LEAVE_MAX_ATTACHMENTS,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  type LeaveOptionsResponse,
  type LeaveType,
} from "@shared/leaves";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { AppModal } from "@/components/app-modal";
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
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  formatFileSize,
  LEAVE_ATTACHMENT_ACCEPT,
  prepareLeaveAttachmentFile,
  validateAttachmentSelectionCount,
} from "@/lib/leave-attachment-upload";
import { createLeaveRequest, uploadLeaveAttachmentsApi } from "./api";

interface CreateLeaveDialogProps {
  open: boolean;
  options: LeaveOptionsResponse | undefined;
  onClose: () => void;
}

export function CreateLeaveDialog({ open, options, onClose }: CreateLeaveDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const [classFilter, setClassFilter] = useState("all");
  const [studentSearch, setStudentSearch] = useState("");
  const [studentId, setStudentId] = useState("");
  const [leaveType, setLeaveType] = useState<LeaveType>("izin");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [description, setDescription] = useState("");
  const [initialStatus, setInitialStatus] = useState<"approved" | "pending">("approved");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [processingFiles, setProcessingFiles] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const today = options?.todayDateKey ?? "";
    setClassFilter("all");
    setStudentSearch("");
    setStudentId("");
    setLeaveType("izin");
    setStartDate(today);
    setEndDate(today);
    setDescription("");
    setInitialStatus("approved");
    setSelectedFiles([]);
    setFormError(null);
  }, [open, options?.todayDateKey]);

  const filteredStudents = useMemo(() => {
    const all = options?.students ?? [];
    const term = studentSearch.trim().toLowerCase();
    return all.filter((student) => {
      if (classFilter !== "all" && student.classId !== classFilter) {
        return false;
      }
      if (term) {
        return (
          student.name.toLowerCase().includes(term) ||
          student.nisn.includes(term) ||
          student.className.toLowerCase().includes(term)
        );
      }
      return true;
    });
  }, [classFilter, options?.students, studentSearch]);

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
      setFormError(
        error instanceof Error ? error.message : "Lampiran tidak bisa dibaca. Coba file lain.",
      );
    } finally {
      setProcessingFiles(false);
    }
  };

  const mutation = useMutation({
    mutationFn: async () => {
      if (!studentId) {
        throw new Error("Pilih siswa terlebih dahulu.");
      }
      if (!startDate || !endDate) {
        throw new Error("Isi tanggal mulai dan tanggal selesai.");
      }
      if (startDate > endDate) {
        throw new Error("Tanggal selesai harus sama atau setelah tanggal mulai.");
      }
      if (description.trim().length < 5) {
        throw new Error("Keterangan minimal 5 karakter.");
      }

      const created = await createLeaveRequest({
        studentId,
        type: leaveType,
        startDate,
        endDate,
        description: description.trim(),
        initialStatus,
      });

      let uploadWarning: string | null = null;
      if (selectedFiles.length > 0) {
        try {
          await uploadLeaveAttachmentsApi({ kind: "leave", id: created.id }, selectedFiles);
        } catch (error) {
          uploadWarning =
            error instanceof Error
              ? error.message
              : "Catatan izin tersimpan, tetapi lampiran gagal diunggah.";
        }
      }

      return { created, uploadWarning };
    },
    onSuccess: async ({ created, uploadWarning }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["leaves"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      if (uploadWarning) {
        toast.error(
          `Izin ${created.studentName} tersimpan, namun lampiran gagal diunggah: ${uploadWarning}`,
        );
      } else {
        toast.success(
          `${LEAVE_TYPE_LABELS[created.type]} untuk ${created.studentName} sudah dicatat.`,
        );
      }
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const busy = mutation.isPending || processingFiles;
  const formId = `${baseId}-create-leave-form`;

  return (
    <AppModal
      open={open}
      title="Catat izin siswa"
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {mutation.isPending ? "Menyimpan…" : "Simpan izin"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setFormError(null);
          mutation.mutate();
        }}
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            id={`${baseId}-class-filter`}
            label="Saring kelas"
            value={classFilter}
            disabled={busy}
            onChange={(event) => {
              setClassFilter(event.target.value);
              setStudentId("");
            }}
          >
            <option value="all">Semua kelas</option>
            {(options?.visibleClasses ?? []).map((cls) => (
              <option key={cls.classId} value={cls.classId}>
                {cls.className}
              </option>
            ))}
          </SelectField>
          <SearchField
            id={`${baseId}-student-search`}
            label="Cari siswa"
            placeholder="Nama atau NISN"
            value={studentSearch}
            disabled={busy}
            onChange={(event) => setStudentSearch(event.target.value)}
            onClear={() => setStudentSearch("")}
          />
        </div>

        <SelectField
          id={`${baseId}-student`}
          label="Siswa"
          value={studentId}
          disabled={busy}
          onChange={(event) => setStudentId(event.target.value)}
        >
          <option value="">Pilih siswa</option>
          {filteredStudents.map((student) => (
            <option key={student.id} value={student.id}>
              {student.name} ({student.className})
            </option>
          ))}
        </SelectField>

        <SelectField
          id={`${baseId}-type`}
          label="Jenis"
          value={leaveType}
          disabled={busy}
          onChange={(event) => setLeaveType(event.target.value as LeaveType)}
        >
          {LEAVE_TYPES.map((type) => (
            <option key={type} value={type}>
              {LEAVE_TYPE_LABELS[type]}
            </option>
          ))}
        </SelectField>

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
          label="Keterangan"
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
              <RadioGroupItem id={`${baseId}-status-approved`} value="approved" />
              <Label htmlFor={`${baseId}-status-approved`} className="cursor-pointer font-normal">
                Langsung setujui
              </Label>
            </div>
            <div className="flex min-h-10 items-center gap-2">
              <RadioGroupItem id={`${baseId}-status-pending`} value="pending" />
              <Label htmlFor={`${baseId}-status-pending`} className="cursor-pointer font-normal">
                Menunggu verifikasi
              </Label>
            </div>
          </RadioGroup>
        </fieldset>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              Lampiran surat ({selectedFiles.length}/{LEAVE_MAX_ATTACHMENTS})
            </span>
            <FilePickerButton
              id={`${baseId}-attachments`}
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
      </form>
    </AppModal>
  );
}
