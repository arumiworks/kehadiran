import { WEEKDAY_LABELS, WEEKDAYS, type Weekday } from "@shared/domain";
import {
  CreateWeeklyScheduleInputSchema,
  computeLateCutoff,
  DEFAULT_WEEKLY_SCHEDULE_DAYS,
  formatTimeDot,
  MAX_LATE_TOLERANCE_MINUTES,
  type WeeklyScheduleDays,
  type WeeklyScheduleVersion,
} from "@shared/schedule";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { CheckboxField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAttendanceDate } from "../attendance/format";
import { createWeeklySchedule, fetchWeeklySchedules } from "./schedule-api";

interface EditableDayState {
  isSchoolDay: boolean;
  openScanTime: string;
  arrivalStartTime: string;
  lateToleranceText: string;
  closeScanTime: string;
}

type EditableWeekState = Record<Weekday, EditableDayState>;

function buildInitialWeekState(): EditableWeekState {
  const result = {} as EditableWeekState;
  for (const day of WEEKDAYS) {
    const template = DEFAULT_WEEKLY_SCHEDULE_DAYS[day];
    result[day] = {
      isSchoolDay: template.isSchoolDay,
      openScanTime: template.openScanTime ?? "06:00",
      arrivalStartTime: template.arrivalStartTime ?? "07:00",
      lateToleranceText: String(template.lateToleranceMinutes ?? 0),
      closeScanTime: template.closeScanTime ?? "08:00",
    };
  }
  return result;
}

function parseWholeMinutes(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function summarizeWeekDays(days: WeeklyScheduleDays): string[] {
  interface DayGroup {
    startDay: Weekday;
    endDay: Weekday;
    signature: string;
    label: string;
  }

  const groups: DayGroup[] = [];
  for (const day of WEEKDAYS) {
    const item = days[day];
    let signature = "off";
    let detail = "Libur";
    if (
      item.isSchoolDay &&
      item.openScanTime &&
      item.arrivalStartTime &&
      item.lateToleranceMinutes !== undefined &&
      item.closeScanTime
    ) {
      const cutoff = computeLateCutoff(item.arrivalStartTime, item.lateToleranceMinutes);
      signature = `${item.openScanTime}|${item.arrivalStartTime}|${item.lateToleranceMinutes}|${item.closeScanTime}`;
      detail = `scan ${formatTimeDot(item.openScanTime)} sampai ${formatTimeDot(item.closeScanTime)}, batas ${cutoff ? formatTimeDot(cutoff) : formatTimeDot(item.arrivalStartTime)}`;
    }
    const prev = groups[groups.length - 1];
    if (prev && prev.signature === signature) {
      prev.endDay = day;
      prev.label = detail;
    } else {
      groups.push({ startDay: day, endDay: day, signature, label: detail });
    }
  }

  return groups.map((group) => {
    const dayRange =
      group.startDay === group.endDay
        ? WEEKDAY_LABELS[group.startDay]
        : `${WEEKDAY_LABELS[group.startDay]} sampai ${WEEKDAY_LABELS[group.endDay]}`;
    return `${dayRange}: ${group.label}`;
  });
}

function AddWeeklyScheduleModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [note, setNote] = useState("");
  const [days, setDays] = useState<EditableWeekState>(() => buildInitialWeekState());
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: createWeeklySchedule,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "schedules", "weekly"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "today"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "roster"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success("Pola jam mingguan sudah ditambahkan.");
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  function updateDay(day: Weekday, patch: Partial<EditableDayState>) {
    setDays((prev) => ({
      ...prev,
      [day]: { ...prev[day], ...patch },
    }));
  }

  function handleSubmit() {
    setFormError(null);
    const serializedDays = {} as WeeklyScheduleDays;
    for (const day of WEEKDAYS) {
      const current = days[day];
      if (!current.isSchoolDay) {
        serializedDays[day] = { isSchoolDay: false };
      } else {
        serializedDays[day] = {
          isSchoolDay: true,
          openScanTime: current.openScanTime,
          arrivalStartTime: current.arrivalStartTime,
          lateToleranceMinutes: parseWholeMinutes(current.lateToleranceText),
          closeScanTime: current.closeScanTime,
        };
      }
    }

    const parsed = CreateWeeklyScheduleInputSchema.safeParse({
      effectiveFrom,
      days: serializedDays,
      note: note.trim().length > 0 ? note.trim() : null,
    });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const dayKey = firstIssue?.path[1];
      const prefix =
        typeof dayKey === "string" && dayKey in WEEKDAY_LABELS
          ? `${WEEKDAY_LABELS[dayKey as Weekday]}: `
          : "";
      setFormError(`${prefix}${firstIssue?.message ?? "Periksa kembali isian pola mingguan."}`);
      return;
    }

    createMutation.mutate(parsed.data);
  }

  return (
    <AppModal
      open={open}
      title="Tambah pola jam mingguan"
      size="lg"
      locked={createMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={createMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={createMutation.isPending}>
            {createMutation.isPending ? "Menyimpan…" : "Simpan pola mingguan"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          handleSubmit();
        }}
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            id={`${baseId}-effective-from`}
            data-modal-primary-focus
            type="date"
            label="Berlaku mulai"
            value={effectiveFrom}
            disabled={createMutation.isPending}
            onChange={(event) => setEffectiveFrom(event.target.value)}
          />
          <TextField
            id={`${baseId}-note`}
            label="Catatan (opsional)"
            maxLength={255}
            value={note}
            disabled={createMutation.isPending}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        <div className="divide-y divide-border border-y border-border">
          {WEEKDAYS.map((day) => {
            const current = days[day];
            const parsedTolerance = parseWholeMinutes(current.lateToleranceText);
            const cutoff =
              current.isSchoolDay && Number.isInteger(parsedTolerance)
                ? computeLateCutoff(current.arrivalStartTime, parsedTolerance)
                : null;
            return (
              <fieldset key={day} className="space-y-3 py-4">
                <legend className="sr-only">{WEEKDAY_LABELS[day]}</legend>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CheckboxField
                    id={`${baseId}-${day}-active`}
                    label={WEEKDAY_LABELS[day]}
                    checked={current.isSchoolDay}
                    disabled={createMutation.isPending}
                    onCheckedChange={(checked) => updateDay(day, { isSchoolDay: checked })}
                  />
                  {current.isSchoolDay ? (
                    <span className="type-help text-muted-foreground tabular-nums">
                      Batas tepat waktu: {cutoff ? formatTimeDot(cutoff) : "belum valid"}
                    </span>
                  ) : (
                    <span className="type-help text-muted-foreground">Bukan hari sekolah</span>
                  )}
                </div>

                {current.isSchoolDay ? (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <TextField
                      id={`${baseId}-${day}-open`}
                      type="time"
                      label="Jam buka"
                      value={current.openScanTime}
                      disabled={createMutation.isPending}
                      onChange={(event) => updateDay(day, { openScanTime: event.target.value })}
                    />
                    <TextField
                      id={`${baseId}-${day}-arrival`}
                      type="time"
                      label="Jam masuk"
                      value={current.arrivalStartTime}
                      disabled={createMutation.isPending}
                      onChange={(event) => updateDay(day, { arrivalStartTime: event.target.value })}
                    />
                    <TextField
                      id={`${baseId}-${day}-tolerance`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_LATE_TOLERANCE_MINUTES}
                      step={1}
                      label="Toleransi (menit)"
                      value={current.lateToleranceText}
                      disabled={createMutation.isPending}
                      onChange={(event) =>
                        updateDay(day, { lateToleranceText: event.target.value })
                      }
                    />
                    <TextField
                      id={`${baseId}-${day}-close`}
                      type="time"
                      label="Jam tutup"
                      value={current.closeScanTime}
                      disabled={createMutation.isPending}
                      onChange={(event) => updateDay(day, { closeScanTime: event.target.value })}
                    />
                  </div>
                ) : null}
              </fieldset>
            );
          })}
        </div>
      </form>
    </AppModal>
  );
}

interface WeeklySchedulesTabProps {
  createOpen: boolean;
  onCloseCreate: () => void;
}

export function WeeklySchedulesTab({ createOpen, onCloseCreate }: WeeklySchedulesTabProps) {
  const weeklyQuery = useQuery({
    queryKey: ["admin", "schedules", "weekly"],
    queryFn: fetchWeeklySchedules,
  });

  const versions: WeeklyScheduleVersion[] = weeklyQuery.data ?? [];

  return (
    <div className="space-y-6">
      {weeklyQuery.isPending ? (
        <TableSkeleton columnCount={4} rowCount={3} aria-label="Memuat pola jam mingguan" />
      ) : null}

      {weeklyQuery.isError ? (
        <Notice
          kind="error"
          title="Pola jam mingguan gagal dimuat"
          retry={{ busy: weeklyQuery.isFetching, onClick: () => void weeklyQuery.refetch() }}
        >
          {weeklyQuery.error.message}
        </Notice>
      ) : null}

      {weeklyQuery.isSuccess && versions.length === 0 ? (
        <EmptyState title="Belum ada pola jam mingguan">
          Tambahkan pola jam mingguan pertama untuk mengatur jam buka scan, jam masuk, toleransi
          terlambat, dan jam tutup scan setiap hari.
        </EmptyState>
      ) : null}

      {weeklyQuery.isSuccess && versions.length > 0 ? (
        <Table aria-label="Daftar pola jam mingguan">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 text-right">No.</TableHead>
              <TableHead>Berlaku mulai</TableHead>
              <TableHead>Ringkasan jadwal</TableHead>
              <TableHead>Catatan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {versions.map((item, index) => (
              <TableRow key={item.id}>
                <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {formatAttendanceDate(item.effectiveFrom)}
                </TableCell>
                <TableCell>
                  <ul className="space-y-1">
                    {summarizeWeekDays(item.days).map((line) => (
                      <li key={line} className="tabular-nums">
                        {line}
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {item.note && item.note.trim().length > 0 ? item.note : "Tidak ada catatan"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}

      {createOpen ? <AddWeeklyScheduleModal open onClose={onCloseCreate} /> : null}
    </div>
  );
}
