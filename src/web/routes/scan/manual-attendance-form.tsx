import { zodResolver } from "@hookform/resolvers/zod";
import {
  MANUAL_REASON_CODES,
  MANUAL_REASON_LABELS,
  type ManualAttendanceInput,
  ManualAttendanceInputSchema,
  type ManualReasonCode,
} from "@shared/attendance";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { SelectField, TextareaField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";

interface ManualAttendanceFormProps {
  disabled: boolean;
  isSubmitting: boolean;
  onSubmitManual: (values: ManualAttendanceInput) => Promise<boolean>;
}

const DEFAULT_MANUAL_REASON: ManualReasonCode = "lupa_kartu";

export function ManualAttendanceForm({
  disabled,
  isSubmitting,
  onSubmitManual,
}: ManualAttendanceFormProps) {
  const baseId = useId();
  const headingId = `${baseId}-manual-heading`;

  const form = useForm<ManualAttendanceInput>({
    resolver: zodResolver(ManualAttendanceInputSchema),
    mode: "onTouched",
    defaultValues: {
      nisn: "",
      reasonCode: DEFAULT_MANUAL_REASON,
      reasonNote: "",
      arrivalTime: undefined,
    },
  });
  const { errors } = form.formState;
  const selectedReasonCode = form.watch("reasonCode");
  const noteRequired = selectedReasonCode === "lainnya";

  const handleValidSubmit = form.handleSubmit(async (values) => {
    const cleanedValues: ManualAttendanceInput = {
      nisn: values.nisn,
      reasonCode: values.reasonCode,
      ...(values.reasonNote?.trim() ? { reasonNote: values.reasonNote.trim() } : {}),
      ...(values.arrivalTime?.trim() ? { arrivalTime: values.arrivalTime.trim() } : {}),
    };
    const shouldReset = await onSubmitManual(cleanedValues);
    if (shouldReset) {
      form.reset({
        nisn: "",
        reasonCode: DEFAULT_MANUAL_REASON,
        reasonNote: "",
        arrivalTime: undefined,
      });
    }
  });

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="space-y-2">
        <h2 id={headingId} className="type-section">
          Catat tanpa kartu
        </h2>
        <p className="type-body text-muted-foreground">
          Untuk siswa yang lupa kartu, datang setelah sesi ditutup, atau saat kamera bermasalah.
        </p>
      </div>

      <form
        aria-labelledby={headingId}
        method="post"
        onSubmit={handleValidSubmit}
        className="space-y-6"
        noValidate
      >
        <TextField
          id={`${baseId}-manual-nisn`}
          label="NISN siswa"
          helperText="10 angka"
          inputMode="numeric"
          maxLength={10}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="next"
          disabled={disabled || isSubmitting}
          error={errors.nisn?.message}
          {...form.register("nisn")}
        />
        <SelectField
          id={`${baseId}-manual-reason-code`}
          label="Alasan"
          disabled={disabled || isSubmitting}
          error={errors.reasonCode?.message}
          {...form.register("reasonCode")}
        >
          {MANUAL_REASON_CODES.map((code) => (
            <option key={code} value={code}>
              {MANUAL_REASON_LABELS[code]}
            </option>
          ))}
        </SelectField>
        <TextField
          id={`${baseId}-manual-arrival-time`}
          label="Jam tiba (opsional)"
          helperText="Kosongkan untuk memakai jam saat ini"
          type="time"
          disabled={disabled || isSubmitting}
          error={errors.arrivalTime?.message}
          {...form.register("arrivalTime", {
            setValueAs: (raw) =>
              typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined,
          })}
        />
        <TextareaField
          id={`${baseId}-manual-reason-note`}
          label={noteRequired ? "Catatan alasan" : "Catatan (opsional)"}
          helperText={
            noteRequired
              ? "Wajib diisi minimal 5 karakter saat memilih alasan Lainnya"
              : "Tambahkan keterangan singkat bila perlu (maksimal 255 karakter)"
          }
          rows={2}
          maxLength={255}
          disabled={disabled || isSubmitting}
          error={errors.reasonNote?.message}
          {...form.register("reasonNote")}
        />
        <Button type="submit" variant="outline" disabled={disabled || isSubmitting}>
          {isSubmitting ? "Menyimpan…" : "Simpan kehadiran"}
        </Button>
      </form>
    </section>
  );
}
