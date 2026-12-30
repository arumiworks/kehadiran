import {
  computeLateCutoff,
  type EffectiveArrivalSchedule,
  formatTimeDot,
  MAX_LATE_TOLERANCE_MINUTES,
  TODAY_OVERRIDE_REASON_MAX,
  TODAY_OVERRIDE_REASON_MIN,
  type TodayScheduleOverride,
  UpsertTodayScheduleOverrideInputSchema,
} from "@shared/schedule";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { TextareaField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { FieldSkeleton } from "@/components/ui/skeleton";
import {
  deleteTodayScheduleOverride,
  fetchTodayScheduleOverride,
  saveTodayScheduleOverride,
} from "../calendar/schedule-api";

interface TodayOverrideModalProps {
  open: boolean;
  onClose: () => void;
}

function parseWholeMinutes(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function TodayOverrideFormBody({
  formId,
  schedule,
  existingOverride,
  disabled,
  formError,
  onSubmitValues,
}: {
  formId: string;
  schedule: EffectiveArrivalSchedule;
  existingOverride: TodayScheduleOverride | null;
  disabled: boolean;
  formError: string | null;
  onSubmitValues: (payload: {
    openScanTime: string;
    arrivalStartTime: string;
    lateToleranceMinutes: number;
    closeScanTime: string;
    reason: string;
  }) => void;
}) {
  const baseId = useId();
  const [openScanTime, setOpenScanTime] = useState(schedule.openScanTime);
  const [arrivalStartTime, setArrivalStartTime] = useState(schedule.arrivalStartTime);
  const [toleranceText, setToleranceText] = useState(String(schedule.lateToleranceMinutes));
  const [closeScanTime, setCloseScanTime] = useState(schedule.closeScanTime);
  const [reason, setReason] = useState(existingOverride?.reason ?? "");
  const [localError, setLocalError] = useState<string | null>(null);

  const parsedTolerance = parseWholeMinutes(toleranceText);
  const lateCutoff = Number.isInteger(parsedTolerance)
    ? computeLateCutoff(arrivalStartTime, parsedTolerance)
    : null;
  const shownError = formError ?? localError;

  return (
    <form
      id={formId}
      className="space-y-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setLocalError(null);
        const parsed = UpsertTodayScheduleOverrideInputSchema.safeParse({
          openScanTime,
          arrivalStartTime,
          lateToleranceMinutes: parsedTolerance,
          closeScanTime,
          reason,
        });
        if (!parsed.success) {
          setLocalError(
            parsed.error.issues[0]?.message ?? "Periksa kembali isian jam dan alasan perubahan.",
          );
          return;
        }
        onSubmitValues(parsed.data);
      }}
    >
      {existingOverride ? (
        <Notice kind="info" title="Perubahan jam hari ini sedang aktif">
          {existingOverride.reason}
          {existingOverride.actorName ? ` (oleh ${existingOverride.actorName})` : ""}
        </Notice>
      ) : null}

      {shownError ? <Notice kind="error" title={shownError} /> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id={`${baseId}-open`}
          data-modal-primary-focus
          type="time"
          label="Jam buka scan"
          value={openScanTime}
          disabled={disabled}
          onChange={(event) => setOpenScanTime(event.target.value)}
        />
        <TextField
          id={`${baseId}-arrival`}
          type="time"
          label="Jam masuk"
          value={arrivalStartTime}
          disabled={disabled}
          onChange={(event) => setArrivalStartTime(event.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id={`${baseId}-tolerance`}
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_LATE_TOLERANCE_MINUTES}
          step={1}
          label="Toleransi terlambat (menit)"
          value={toleranceText}
          disabled={disabled}
          onChange={(event) => setToleranceText(event.target.value)}
        />
        <TextField
          id={`${baseId}-close`}
          type="time"
          label="Jam tutup scan"
          value={closeScanTime}
          disabled={disabled}
          onChange={(event) => setCloseScanTime(event.target.value)}
        />
      </div>

      <p className="type-body text-muted-foreground tabular-nums">
        Batas tepat waktu: {lateCutoff ? formatTimeDot(lateCutoff) : "belum valid"}
      </p>

      <TextareaField
        id={`${baseId}-reason`}
        label="Alasan perubahan"
        helperText={`Minimal ${TODAY_OVERRIDE_REASON_MIN} karakter. Contoh: Hujan deras di sekitar sekolah.`}
        minLength={TODAY_OVERRIDE_REASON_MIN}
        maxLength={TODAY_OVERRIDE_REASON_MAX}
        rows={2}
        value={reason}
        disabled={disabled}
        onChange={(event) => setReason(event.target.value)}
      />
    </form>
  );
}

export function TodayOverrideModal({ open, onClose }: TodayOverrideModalProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [formError, setFormError] = useState<string | null>(null);

  const overrideQuery = useQuery({
    queryKey: ["schedule", "today-override"],
    queryFn: fetchTodayScheduleOverride,
    enabled: open,
  });

  const invalidateScheduleCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["attendance", "today"] }),
      queryClient.invalidateQueries({ queryKey: ["attendance", "roster"] }),
      queryClient.invalidateQueries({ queryKey: ["schedule", "today-override"] }),
      queryClient.invalidateQueries({ queryKey: ["schedule", "effective"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const saveMutation = useMutation({
    mutationFn: saveTodayScheduleOverride,
    onSuccess: async () => {
      setFormError(null);
      await invalidateScheduleCaches();
      toast.success("Jam hari ini sudah disimpan.");
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const revertMutation = useMutation({
    mutationFn: deleteTodayScheduleOverride,
    onSuccess: async () => {
      setFormError(null);
      await invalidateScheduleCaches();
      toast.success("Jadwal hari ini dikembalikan ke pola normal.");
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  const busy = saveMutation.isPending || revertMutation.isPending;
  const schedule = overrideQuery.data?.effectiveSchedule ?? null;
  const existingOverride = overrideQuery.data?.override ?? schedule?.todayOverride ?? null;

  return (
    <AppModal
      open={open}
      title="Ubah jam hari ini"
      size="sm"
      locked={busy}
      onClose={() => {
        setFormError(null);
        onClose();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            Batal
          </Button>
          {existingOverride ? (
            <Button
              variant="destructive"
              disabled={busy || overrideQuery.isPending}
              onClick={() => {
                setFormError(null);
                revertMutation.mutate();
              }}
            >
              {revertMutation.isPending ? "Mengembalikan…" : "Kembalikan ke jadwal normal"}
            </Button>
          ) : null}
          <Button
            type="submit"
            form={formId}
            disabled={busy || overrideQuery.isPending || overrideQuery.isError || !schedule}
          >
            {saveMutation.isPending ? "Menyimpan…" : "Simpan jam hari ini"}
          </Button>
        </>
      }
    >
      {overrideQuery.isPending ? (
        <div role="status" aria-busy="true" aria-label="Memuat jam hari ini" className="space-y-4">
          <FieldSkeleton />
          <FieldSkeleton />
          <FieldSkeleton />
        </div>
      ) : null}

      {overrideQuery.isError ? (
        <Notice
          kind="error"
          title="Jam hari ini gagal dimuat"
          retry={{ busy: overrideQuery.isFetching, onClick: () => void overrideQuery.refetch() }}
        >
          {overrideQuery.error.message}
        </Notice>
      ) : null}

      {schedule ? (
        <TodayOverrideFormBody
          key={`${schedule.dateKey}:${existingOverride?.updatedAt ?? "normal"}`}
          formId={formId}
          schedule={schedule}
          existingOverride={existingOverride}
          disabled={busy}
          formError={formError}
          onSubmitValues={(payload) => {
            setFormError(null);
            saveMutation.mutate(payload);
          }}
        />
      ) : null}
    </AppModal>
  );
}
