import {
  CreateSpecialScheduleInputSchema,
  computeLateCutoff,
  formatTimeDot,
  MAX_LATE_TOLERANCE_MINUTES,
  type SpecialScheduleRecord,
} from "@shared/schedule";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { CheckboxField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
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
import {
  createSpecialSchedule,
  deleteSpecialSchedule,
  fetchSpecialSchedules,
  updateSpecialSchedule,
} from "./schedule-api";

function formatDateRange(startDate: string, endDate: string): string {
  if (startDate === endDate) {
    return formatAttendanceDate(startDate);
  }
  return `${formatAttendanceDate(startDate)} sampai ${formatAttendanceDate(endDate)}`;
}

function parseWholeMinutes(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Number.NaN;
  }
  return Number(trimmed);
}

function SpecialScheduleModal({
  editing,
  onClose,
}: {
  editing: SpecialScheduleRecord | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const formId = `${baseId}-form`;

  const [name, setName] = useState(editing?.name ?? "");
  const [startDate, setStartDate] = useState(editing?.startDate ?? "");
  const [endDate, setEndDate] = useState(editing?.endDate ?? "");
  const [openScanTime, setOpenScanTime] = useState(editing?.openScanTime ?? "06:30");
  const [arrivalStartTime, setArrivalStartTime] = useState(editing?.arrivalStartTime ?? "07:30");
  const [toleranceText, setToleranceText] = useState(String(editing?.lateToleranceMinutes ?? 0));
  const [closeScanTime, setCloseScanTime] = useState(editing?.closeScanTime ?? "08:30");
  const [opensNonSchoolDays, setOpensNonSchoolDays] = useState(
    editing?.opensNonSchoolDays ?? false,
  );
  const [formError, setFormError] = useState<string | null>(null);

  const parsedTolerance = parseWholeMinutes(toleranceText);
  const lateCutoff = Number.isInteger(parsedTolerance)
    ? computeLateCutoff(arrivalStartTime, parsedTolerance)
    : null;

  const saveMutation = useMutation({
    mutationFn: async (
      payload: ReturnType<typeof CreateSpecialScheduleInputSchema.parse>,
    ): Promise<SpecialScheduleRecord> => {
      if (editing) {
        return updateSpecialSchedule(editing.id, payload);
      }
      return createSpecialSchedule(payload);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "schedules", "special"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "today"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "roster"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success(
        editing ? "Perubahan jadwal khusus sudah disimpan." : "Jadwal khusus sudah ditambahkan.",
      );
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  function handleSubmit() {
    setFormError(null);
    const parsed = CreateSpecialScheduleInputSchema.safeParse({
      name,
      startDate,
      endDate: endDate || startDate,
      openScanTime,
      arrivalStartTime,
      lateToleranceMinutes: parsedTolerance,
      closeScanTime,
      opensNonSchoolDays,
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Periksa kembali isian jadwal khusus.");
      return;
    }
    saveMutation.mutate(parsed.data);
  }

  return (
    <AppModal
      open
      title={editing ? "Ubah jadwal khusus" : "Tambah jadwal khusus"}
      size="md"
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending
              ? "Menyimpan…"
              : editing
                ? "Simpan perubahan"
                : "Simpan jadwal khusus"}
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
          handleSubmit();
        }}
      >
        {formError ? <Notice kind="error" title={formError} /> : null}

        <TextField
          id={`${baseId}-name`}
          data-modal-primary-focus
          label="Nama jadwal"
          helperText="Contoh: Jam masuk Ramadan"
          maxLength={120}
          value={name}
          disabled={saveMutation.isPending}
          onChange={(event) => setName(event.target.value)}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-start-date`}
            type="date"
            label="Tanggal mulai"
            value={startDate}
            disabled={saveMutation.isPending}
            onChange={(event) => {
              const nextStart = event.target.value;
              setStartDate(nextStart);
              if (!endDate || endDate < nextStart) {
                setEndDate(nextStart);
              }
            }}
          />
          <TextField
            id={`${baseId}-end-date`}
            type="date"
            label="Tanggal akhir"
            value={endDate}
            disabled={saveMutation.isPending}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`${baseId}-open`}
            type="time"
            label="Jam buka scan"
            value={openScanTime}
            disabled={saveMutation.isPending}
            onChange={(event) => setOpenScanTime(event.target.value)}
          />
          <TextField
            id={`${baseId}-arrival`}
            type="time"
            label="Jam masuk"
            value={arrivalStartTime}
            disabled={saveMutation.isPending}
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
            disabled={saveMutation.isPending}
            onChange={(event) => setToleranceText(event.target.value)}
          />
          <TextField
            id={`${baseId}-close`}
            type="time"
            label="Jam tutup scan"
            value={closeScanTime}
            disabled={saveMutation.isPending}
            onChange={(event) => setCloseScanTime(event.target.value)}
          />
        </div>

        <p className="type-body text-muted-foreground tabular-nums">
          Batas tepat waktu: {lateCutoff ? formatTimeDot(lateCutoff) : "belum valid"}
        </p>

        <CheckboxField
          id={`${baseId}-opens-non-school`}
          label="Buka hari non-sekolah"
          checked={opensNonSchoolDays}
          disabled={saveMutation.isPending}
          onCheckedChange={(checked) => setOpensNonSchoolDays(checked)}
        />
      </form>
    </AppModal>
  );
}

interface SpecialSchedulesTabProps {
  createOpen: boolean;
  onCloseCreate: () => void;
}

export function SpecialSchedulesTab({ createOpen, onCloseCreate }: SpecialSchedulesTabProps) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<SpecialScheduleRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SpecialScheduleRecord | null>(null);

  const specialQuery = useQuery({
    queryKey: ["admin", "schedules", "special"],
    queryFn: fetchSpecialSchedules,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSpecialSchedule(id),
    onSuccess: async () => {
      setConfirmDelete(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "schedules", "special"] }),
        queryClient.invalidateQueries({ queryKey: ["schedule"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "today"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "roster"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success("Jadwal khusus sudah dihapus.");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const schedules = specialQuery.data ?? [];
  const modalOpen = createOpen || editing !== null;

  return (
    <div className="space-y-6">
      {specialQuery.isPending ? (
        <TableSkeleton columnCount={6} rowCount={3} aria-label="Memuat daftar jadwal khusus" />
      ) : null}

      {specialQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar jadwal khusus gagal dimuat"
          retry={{ busy: specialQuery.isFetching, onClick: () => void specialQuery.refetch() }}
        >
          {specialQuery.error.message}
        </Notice>
      ) : null}

      {specialQuery.isSuccess && schedules.length === 0 ? (
        <EmptyState title="Belum ada jadwal khusus">
          Tambahkan jadwal khusus untuk mengatur jam masuk saat Ramadan, ujian, atau hari masuk
          pengganti.
        </EmptyState>
      ) : null}

      {specialQuery.isSuccess && schedules.length > 0 ? (
        <Table aria-label="Daftar jadwal khusus">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-12 text-right">No.</TableHead>
              <TableHead>Nama</TableHead>
              <TableHead>Rentang tanggal</TableHead>
              <TableHead>Jam masuk</TableHead>
              <TableHead>Hari non-sekolah</TableHead>
              <TableHead>Tindakan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {schedules.map((item, index) => {
              const cutoff = computeLateCutoff(item.arrivalStartTime, item.lateToleranceMinutes);
              return (
                <TableRow key={item.id}>
                  <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                  <TableCell className="font-medium">{item.name}</TableCell>
                  <TableCell className="tabular-nums">
                    {formatDateRange(item.startDate, item.endDate)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <div>
                      Batas {cutoff ? formatTimeDot(cutoff) : formatTimeDot(item.arrivalStartTime)}
                    </div>
                    <div className="type-help text-muted-foreground">
                      Scan {formatTimeDot(item.openScanTime)} sampai{" "}
                      {formatTimeDot(item.closeScanTime)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {item.opensNonSchoolDays ? (
                      <Badge variant="secondary">Tetap masuk</Badge>
                    ) : (
                      "Ikut pola"
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="flex flex-nowrap items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Ubah ${item.name}`}
                        onClick={() => setEditing(item)}
                      >
                        Ubah
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-status-reject hover:bg-status-reject-tint hover:text-status-reject"
                        aria-label={`Hapus ${item.name}`}
                        disabled={deleteMutation.isPending}
                        onClick={() => setConfirmDelete(item)}
                      >
                        Hapus
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}

      {modalOpen ? (
        <SpecialScheduleModal
          key={editing?.id ?? "new"}
          editing={editing}
          onClose={() => {
            setEditing(null);
            onCloseCreate();
          }}
        />
      ) : null}

      <AppModal
        open={confirmDelete !== null}
        title="Hapus jadwal khusus?"
        danger
        locked={deleteMutation.isPending}
        onClose={() => setConfirmDelete(null)}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleteMutation.isPending}
              onClick={() => setConfirmDelete(null)}
            >
              Batal
            </Button>
            <Button
              variant="destructive"
              disabled={deleteMutation.isPending || !confirmDelete}
              onClick={() => {
                if (confirmDelete) {
                  deleteMutation.mutate(confirmDelete.id);
                }
              }}
            >
              {deleteMutation.isPending ? "Menghapus…" : "Hapus jadwal"}
            </Button>
          </>
        }
      >
        {confirmDelete ? (
          <p className="type-body">
            Jadwal khusus {confirmDelete.name} (
            {formatDateRange(confirmDelete.startDate, confirmDelete.endDate)}) akan dihapus. Tanggal
            tersebut akan kembali mengikuti pola jam mingguan.
          </p>
        ) : null}
      </AppModal>
    </div>
  );
}
