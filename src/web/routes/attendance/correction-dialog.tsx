import { Button, Select, SelectItem, TextArea } from "@carbon/react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceCorrectionInput,
  AttendanceCorrectionInputSchema,
  type AttendanceListRecordedRow,
} from "@shared/attendance";
import { ATTENDANCE_STATUSES } from "@shared/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { AppModal } from "@/components/app-modal";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { patchAttendanceCorrection } from "./api";
import { formatAttendanceDate, formatAttendanceTime } from "./format";

interface CorrectionDialogProps {
  row: AttendanceListRecordedRow | null;
  onClose: () => void;
}

export function CorrectionDialog({ row, onClose }: CorrectionDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<AttendanceCorrectionInput>({
    resolver: zodResolver(AttendanceCorrectionInputSchema),
    mode: "onTouched",
    defaultValues: {
      status: "present",
      reason: "",
    },
  });

  useEffect(() => {
    if (!row) {
      return;
    }
    setFormError(null);
    form.reset({
      status: row.status,
      reason: "",
    });
  }, [form, row]);

  const { errors } = form.formState;
  const statusUnchanged = Boolean(row && form.watch("status") === row.status);

  const mutation = useMutation({
    mutationFn: async (values: AttendanceCorrectionInput) => {
      if (!row) {
        throw new Error("Pilih catatan siswa yang sudah ada sebelum menyimpan koreksi.");
      }
      await patchAttendanceCorrection({
        dateKey: row.dateKey,
        studentId: row.studentId,
        body: values,
      });
      return values;
    },
    onSuccess: async (values) => {
      if (!row) {
        return;
      }
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success(
        `Status ${row.studentName} diubah menjadi ${ATTENDANCE_STATUS_LABELS[values.status]}.`,
      );
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const formId = `${baseId}-form`;

  return (
    <AppModal
      open={row !== null}
      title="Koreksi catatan"
      locked={mutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button kind="secondary" disabled={mutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={mutation.isPending || statusUnchanged}>
            {mutation.isPending ? "Menyimpan…" : "Simpan koreksi"}
          </Button>
        </>
      }
    >
      {row ? (
        <form
          id={formId}
          className="space-y-6"
          noValidate
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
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

          {formError ? <Notice kind="error" title={formError} /> : null}

          <Select
            id={`${baseId}-status`}
            data-modal-primary-focus
            labelText="Status baru"
            invalid={Boolean(errors.status)}
            invalidText={errors.status?.message}
            disabled={mutation.isPending}
            {...form.register("status")}
          >
            {ATTENDANCE_STATUSES.map((status) => (
              <SelectItem key={status} value={status} text={ATTENDANCE_STATUS_LABELS[status]} />
            ))}
          </Select>

          <TextArea
            id={`${baseId}-reason`}
            labelText="Alasan"
            helperText="Contoh: surat izin dari orang tua sudah diterima"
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
