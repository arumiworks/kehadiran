import { zodResolver } from "@hookform/resolvers/zod";
import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceAbsenceInput,
  AttendanceAbsenceInputSchema,
  type AttendanceListUnrecordedRow,
} from "@shared/attendance";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { TextareaField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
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
      status: "absent",
      reason: "",
    },
  });

  useEffect(() => {
    if (!target) {
      return;
    }
    setFormError(null);
    form.reset({
      status: "absent",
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
          body: { status: "absent", reason: values.reason },
        });
        return {
          mode: "single" as const,
          status: "absent" as const,
          studentName: result.entry.studentName,
          recordedCount: 1,
          skippedCount: 0,
        };
      }
      const result = await postBulkAttendanceAbsence({
        dateKey: target.dateKey,
        body: {
          studentIds: target.rows.map((row) => row.studentId),
          status: "absent",
          reason: values.reason,
        },
      });
      return {
        mode: "bulk" as const,
        status: "absent" as const,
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
      title={isBulk ? "Catat Alfa sekaligus" : "Catat Alfa"}
      locked={mutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" disabled={mutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending}>
            {mutation.isPending ? "Menyimpan…" : "Simpan Alfa"}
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
              <p>Belum hadir</p>
            </div>
          ) : (
            <div className="type-body space-y-1">
              <p className="type-item tabular-nums">{target.rows.length} siswa dipilih</p>
              <p>{formatAttendanceDate(target.dateKey)}</p>
              <p className="type-help">{summarizeStudentNames(target.rows)}</p>
            </div>
          )}

          <Notice kind="info" title="Izin, Sakit, atau Dispensasi dicatat di halaman khusus">
            Formulir ini hanya mencatat Alfa. Untuk Izin, Sakit, atau Dispensasi, buka{" "}
            <a href="/leaves" className="underline underline-offset-4" onClick={onClose}>
              halaman Izin dan Dispensasi
            </a>
            .
          </Notice>

          {formError ? <Notice kind="error" title={formError} /> : null}

          <TextareaField
            id={`${baseId}-reason`}
            label="Alasan"
            helperText="Contoh: tidak hadir tanpa keterangan saat jam pelajaran dimulai"
            rows={3}
            maxLength={300}
            disabled={mutation.isPending}
            error={errors.reason?.message}
            {...form.register("reason")}
          />
        </form>
      ) : null}
    </AppModal>
  );
}
