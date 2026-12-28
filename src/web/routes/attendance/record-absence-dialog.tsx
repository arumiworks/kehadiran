import { Button, Select, SelectItem, TextArea } from "@carbon/react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ABSENCE_RECORD_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceAbsenceInput,
  AttendanceAbsenceInputSchema,
  type AttendanceListUnrecordedRow,
} from "@shared/attendance";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { postAttendanceAbsence, postBulkAttendanceAbsence } from "./api";
import { formatAttendanceDate } from "./format";

export type RecordAbsenceTarget =
  | { mode: "single"; row: AttendanceListUnrecordedRow }
  | { mode: "bulk"; dateKey: string; rows: AttendanceListUnrecordedRow[] };

interface RecordAbsenceDialogProps {
  target: RecordAbsenceTarget | null;
  onClose: () => void;
  onSuccess?: () => void;
}

const MAX_PREVIEW_NAMES = 5;

function summarizeStudentNames(rows: readonly AttendanceListUnrecordedRow[]): string {
  const names = rows.map((row) => row.studentName);
  if (names.length <= MAX_PREVIEW_NAMES) {
    return names.join(", ");
  }
  const head = names.slice(0, MAX_PREVIEW_NAMES).join(", ");
  const remaining = names.length - MAX_PREVIEW_NAMES;
  return `${head}, dan ${remaining} siswa lainnya`;
}

export function RecordAbsenceDialog({ target, onClose, onSuccess }: RecordAbsenceDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<AttendanceAbsenceInput>({
    resolver: zodResolver(AttendanceAbsenceInputSchema),
    mode: "onTouched",
    defaultValues: {
      status: "sick",
      reason: "",
    },
  });

  useEffect(() => {
    if (!target) {
      return;
    }
    setFormError(null);
    form.reset({
      status: "sick",
      reason: "",
    });
  }, [form, target]);

  const { errors } = form.formState;

  const mutation = useMutation({
    mutationFn: async (values: AttendanceAbsenceInput) => {
      if (!target) {
        throw new Error("Pilih siswa yang belum memiliki catatan terlebih dahulu.");
      }
      if (target.mode === "single") {
        const result = await postAttendanceAbsence({
          dateKey: target.row.dateKey,
          studentId: target.row.studentId,
          body: values,
        });
        return {
          mode: "single" as const,
          status: values.status,
          studentName: result.entry.studentName,
          recordedCount: 1,
          skippedCount: 0,
        };
      }
      const result = await postBulkAttendanceAbsence({
        dateKey: target.dateKey,
        body: {
          studentIds: target.rows.map((row) => row.studentId),
          status: values.status,
          reason: values.reason,
        },
      });
      return {
        mode: "bulk" as const,
        status: values.status,
        studentName: "",
        recordedCount: result.recorded.length,
        skippedCount: result.skippedAlreadyRecorded.length,
      };
    },
    onSuccess: async (outcome) => {
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      const statusLabel = ATTENDANCE_STATUS_LABELS[outcome.status];
      if (outcome.mode === "single") {
        toast.success(`Status ${outcome.studentName} dicatat sebagai ${statusLabel}.`);
      } else if (outcome.skippedCount > 0) {
        toast.success(
          `${outcome.recordedCount} siswa dicatat sebagai ${statusLabel}. ${outcome.skippedCount} siswa dilewati karena sudah memiliki catatan.`,
        );
      } else {
        toast.success(`${outcome.recordedCount} siswa dicatat sebagai ${statusLabel}.`);
      }
      onSuccess?.();
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const formId = `${baseId}-form`;
  const isBulk = target?.mode === "bulk";

  return (
    <AppModal
      open={target !== null}
      title={isBulk ? "Catat ketidakhadiran sekaligus" : "Catat ketidakhadiran"}
      locked={mutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" disabled={mutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending}>
            {mutation.isPending ? "Menyimpan…" : "Simpan status"}
          </Button>
        </>
      }
    >
      {target ? (
        <form
          id={formId}
          className="space-y-6"
          noValidate
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
        >
          {target.mode === "single" ? (
            <div className="type-body">
              <p className="type-item">{target.row.studentName}</p>
              <p>
                Kelas {target.row.className}, {formatAttendanceDate(target.row.dateKey)}
              </p>
              <p>Belum ada catatan</p>
            </div>
          ) : (
            <div className="type-body space-y-1">
              <p className="type-item tabular-nums">{target.rows.length} siswa dipilih</p>
              <p>{formatAttendanceDate(target.dateKey)}</p>
              <p className="type-help">{summarizeStudentNames(target.rows)}</p>
            </div>
          )}

          {formError ? <Notice kind="error" title={formError} /> : null}

          <Select
            id={`${baseId}-status`}
            data-modal-primary-focus
            labelText="Status ketidakhadiran"
            invalid={Boolean(errors.status)}
            invalidText={errors.status?.message}
            disabled={mutation.isPending}
            {...form.register("status")}
          >
            {ABSENCE_RECORD_STATUSES.map((status) => (
              <SelectItem key={status} value={status} text={ATTENDANCE_STATUS_LABELS[status]} />
            ))}
          </Select>

          <TextArea
            id={`${baseId}-reason`}
            labelText="Alasan"
            helperText="Contoh: surat sakit dari orang tua sudah diterima"
            rows={3}
            maxLength={300}
            disabled={mutation.isPending}
            invalid={Boolean(errors.reason)}
            invalidText={errors.reason?.message}
            {...form.register("reason")}
          />
        </form>
      ) : null}
    </AppModal>
  );
}
