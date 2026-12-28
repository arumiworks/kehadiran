import { zodResolver } from "@hookform/resolvers/zod";
import { type ManualAttendanceInput, ManualAttendanceInputSchema } from "@shared/attendance";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { TextareaField, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";

interface ManualAttendanceFormProps {
  disabled: boolean;
  isSubmitting: boolean;
  onSubmitManual: (values: ManualAttendanceInput) => Promise<boolean>;
}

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
      reason: "",
    },
  });
  const { errors } = form.formState;

  const handleValidSubmit = form.handleSubmit(async (values) => {
    const shouldReset = await onSubmitManual(values);
    if (shouldReset) {
      form.reset({ nisn: "", reason: "" });
    }
  });

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="space-y-2">
        <h2 id={headingId} className="type-section">
          Catat tanpa kartu
        </h2>
        <p className="type-body text-muted-foreground">
          Untuk siswa yang lupa kartu, atau saat kamera bermasalah.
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
        <TextareaField
          id={`${baseId}-manual-reason`}
          label="Alasan"
          helperText="Contoh: kartu QR tertinggal di rumah"
          rows={2}
          maxLength={300}
          disabled={disabled || isSubmitting}
          error={errors.reason?.message}
          {...form.register("reason")}
        />
        <Button type="submit" variant="outline" disabled={disabled || isSubmitting}>
          {isSubmitting ? "Menyimpan…" : "Simpan kehadiran"}
        </Button>
      </form>
    </section>
  );
}
