import { zodResolver } from "@hookform/resolvers/zod";
import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceCorrectionInput,
  AttendanceCorrectionInputSchema,
  type AttendanceListRecordedRow,
  CORRECTION_REASON_CODES,
  CORRECTION_REASON_LABELS,
  CORRECTION_TARGET_STATUSES,
  type CorrectionReasonCode,
  type CorrectionTargetStatus,
  LEAVE_PRECEDENCE_WARNING_MESSAGE,
} from "@shared/attendance";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { SelectField, TextareaField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { deleteAttendanceCorrection, patchAttendanceCorrection } from "./api";
import { formatAttendanceDate, formatAttendanceTime } from "./format";

interface CorrectionDialogProps {
  row: AttendanceListRecordedRow | null;
  onClose: () => void;
}

const DEFAULT_CORRECTION_REASON: CorrectionReasonCode = "kesalahan_scan";

function toTargetStatus(status: AttendanceListRecordedRow["status"]): CorrectionTargetStatus {
  if (status === "present" || status === "late" || status === "absent") {
    return status;
  }
  return "present";
}

export function CorrectionDialog({ row, onClose }: CorrectionDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const [mode, setMode] = useState<"edit" | "delete">("edit");
  const [deleteReason, setDeleteReason] = useState("");

  const form = useForm<AttendanceCorrectionInput>({
    resolver: zodResolver(AttendanceCorrectionInputSchema),
    mode: "onTouched",
    defaultValues: {
      status: "present",
      reasonCode: DEFAULT_CORRECTION_REASON,
      reasonNote: "",
    },
  });

  useEffect(() => {
    if (!row) {
      return;
    }
    setFormError(null);
    setMode("edit");
    setDeleteReason("");
    form.reset({
      status: toTargetStatus(row.status),
      reasonCode: DEFAULT_CORRECTION_REASON,
      reasonNote: "",
    });
  }, [form, row]);

  const { errors } = form.formState;
  const watchedStatus = form.watch("status");
  const watchedReasonCode = form.watch("reasonCode");
  const noteRequired = watchedReasonCode === "lainnya";
  const isUnchangedNonVirtual = Boolean(
    row && !row.approvedLeaveId && row.source !== "auto_alfa" && watchedStatus === row.status,
  );

  const editMutation = useMutation({
    mutationFn: async (values: AttendanceCorrectionInput) => {
      if (!row) {
        throw new Error("Pilih catatan siswa yang sudah ada sebelum menyimpan koreksi.");
      }
      const cleaned: AttendanceCorrectionInput = {
        status: values.status,
        reasonCode: values.reasonCode,
        ...(values.reasonNote?.trim() ? { reasonNote: values.reasonNote.trim() } : {}),
      };
      return patchAttendanceCorrection({
        dateKey: row.dateKey,
        studentId: row.studentId,
        body: cleaned,
      });
    },
    onSuccess: async (result, values) => {
      if (!row) {
        return;
      }
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      if (result.leavePrecedenceWarning) {
        toast.warning(result.leavePrecedenceWarning);
      } else {
        toast.success(
          `Status ${row.studentName} diubah menjadi ${ATTENDANCE_STATUS_LABELS[values.status]}.`,
        );
      }
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (reason: string) => {
      if (!row) {
        throw new Error("Catatan tidak ditemukan.");
      }
      return deleteAttendanceCorrection({
        dateKey: row.dateKey,
        studentId: row.studentId,
        reason,
      });
    },
    onSuccess: async () => {
      if (!row) {
        return;
      }
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success(`Koreksi untuk ${row.studentName} dihapus. Status dihitung ulang.`);
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const busy = editMutation.isPending || deleteMutation.isPending;
  const formId = `${baseId}-form`;
  const deleteFormId = `${baseId}-delete-form`;

  const handleDeleteSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = deleteReason.trim();
    if (trimmed.length < 5) {
      setFormError("Alasan penghapusan koreksi wajib diisi minimal 5 karakter.");
      return;
    }
    setFormError(null);
    deleteMutation.mutate(trimmed);
  };

  return (
    <AppModal
      open={row !== null}
      title={mode === "delete" ? "Hapus koreksi" : "Koreksi catatan"}
      locked={busy}
      onClose={onClose}
      footer={
        mode === "delete" ? (
          <>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setMode("edit");
                setFormError(null);
              }}
            >
              Kembali
            </Button>
            <Button type="submit" form={deleteFormId} disabled={busy}>
              {deleteMutation.isPending ? "Menghapus…" : "Konfirmasi hapus"}
            </Button>
          </>
        ) : (
          <>
            {row?.canDeleteCorrection ? (
              <Button
                variant="outline"
                disabled={busy}
                className="mr-auto"
                onClick={() => {
                  setMode("delete");
                  setFormError(null);
                  setDeleteReason("");
                }}
              >
                Hapus koreksi
              </Button>
            ) : null}
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Batal
            </Button>
            <Button type="submit" form={formId} disabled={busy || isUnchangedNonVirtual}>
              {editMutation.isPending ? "Menyimpan…" : "Simpan koreksi"}
            </Button>
          </>
        )
      }
    >
      {row && mode === "edit" ? (
        <form
          id={formId}
          className="space-y-6"
          noValidate
          onSubmit={form.handleSubmit((values) => editMutation.mutate(values))}
        >
          <div className="type-body">
            <p className="type-item">{row.studentName}</p>
            <p>
              Kelas {row.className}, {formatAttendanceDate(row.dateKey)}
            </p>
            <p>
              Tercatat {ATTENDANCE_STATUS_LABELS[row.status]}
              {row.arrivalTime ? ` pukul ${formatAttendanceTime(row.arrivalTime)}` : ""}
            </p>
          </div>

          {row.approvedLeaveId ? (
            <Notice kind="warning" title="Izin disetujui tetap diprioritaskan">
              {LEAVE_PRECEDENCE_WARNING_MESSAGE}{" "}
              <a href="/leaves" className="underline underline-offset-4" onClick={onClose}>
                Buka Izin dan Dispensasi
              </a>
              .
            </Notice>
          ) : null}

          {formError ? <Notice kind="error" title={formError} /> : null}

          <div className="space-y-2">
            <SelectField
              id={`${baseId}-status`}
              label="Status baru"
              error={errors.status?.message}
              disabled={busy}
              {...form.register("status")}
            >
              {CORRECTION_TARGET_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ATTENDANCE_STATUS_LABELS[status]}
                </option>
              ))}
            </SelectField>
            <p className="type-help text-muted-foreground">
              Untuk Izin, Sakit, atau Dispensasi, catat melalui{" "}
              <a href="/leaves" className="underline underline-offset-4" onClick={onClose}>
                halaman Izin dan Dispensasi
              </a>
              .
            </p>
          </div>

          <SelectField
            id={`${baseId}-reason-code`}
            label="Alasan koreksi"
            error={errors.reasonCode?.message}
            disabled={busy}
            {...form.register("reasonCode")}
          >
            {CORRECTION_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {CORRECTION_REASON_LABELS[code]}
              </option>
            ))}
          </SelectField>

          <TextareaField
            id={`${baseId}-reason-note`}
            label={noteRequired ? "Catatan alasan" : "Catatan (opsional)"}
            helperText={
              noteRequired
                ? "Wajib diisi minimal 5 karakter saat memilih alasan Lainnya"
                : "Tambahkan keterangan singkat bila perlu (maksimal 255 karakter)"
            }
            rows={3}
            maxLength={255}
            disabled={busy}
            error={errors.reasonNote?.message}
            {...form.register("reasonNote")}
          />
        </form>
      ) : null}

      {row && mode === "delete" ? (
        <form id={deleteFormId} className="space-y-6" noValidate onSubmit={handleDeleteSubmit}>
          <p className="type-body">
            Koreksi untuk <span className="font-semibold">{row.studentName}</span> (kelas{" "}
            {row.className}) akan dihapus. Status dihitung ulang dari izin, scan masuk, atau Alfa
            otomatis.
          </p>
          {formError ? <Notice kind="error" title={formError} /> : null}
          <TextareaField
            id={`${baseId}-delete-reason`}
            label="Alasan penghapusan"
            helperText="Wajib diisi minimal 5 karakter (maksimal 255 karakter)"
            rows={3}
            maxLength={255}
            disabled={busy}
            value={deleteReason}
            onChange={(event) => setDeleteReason(event.target.value)}
          />
        </form>
      ) : null}
    </AppModal>
  );
}
