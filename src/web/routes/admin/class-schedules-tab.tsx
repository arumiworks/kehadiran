import {
  CLASS_SCHEDULE_DAY_LABELS,
  CLASS_SCHEDULE_DAYS,
  type ClassScheduleDay,
  MAX_CLASS_SCHEDULE_PERIOD,
  UpsertClassScheduleInputSchema,
} from "@shared/public-info";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { SelectField } from "@/components/form-fields";
import { Add01Icon, Delete02Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchStaffClassSchedules } from "@/routes/public/api";
import { fetchAdminSubjects, saveClassScheduleRequest } from "./public-admin-api";

interface DraftSlot {
  key: string;
  dayOfWeek: ClassScheduleDay;
  period: number;
  startTime: string;
  endTime: string;
  subjectId: string;
  teacherName: string;
}

let draftCounter = 0;
function nextDraftKey(): string {
  draftCounter += 1;
  return `slot-${draftCounter}`;
}

export function ClassSchedulesTab() {
  const baseId = useId();
  const queryClient = useQueryClient();
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [dayFilter, setDayFilter] = useState<"all" | ClassScheduleDay>("all");
  const [draftSlots, setDraftSlots] = useState<DraftSlot[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const schedulesQuery = useQuery({
    queryKey: ["schedules", "classes", selectedClassId || null],
    queryFn: () => fetchStaffClassSchedules(selectedClassId || undefined),
  });

  const subjectsQuery = useQuery({
    queryKey: ["admin", "subjects"],
    queryFn: fetchAdminSubjects,
  });

  const classes = schedulesQuery.data?.classes ?? [];
  const activeClassId = selectedClassId || schedulesQuery.data?.selectedClassId || "";
  const loadedSchedule = schedulesQuery.data?.schedule ?? null;
  const subjects = subjectsQuery.data ?? [];
  const activeSubjects = useMemo(() => subjects.filter((item) => item.active), [subjects]);

  useEffect(() => {
    if (loadedSchedule) {
      setDraftSlots(
        loadedSchedule.slots.map((slot) => ({
          key: nextDraftKey(),
          dayOfWeek: slot.dayOfWeek,
          period: slot.period,
          startTime: slot.startTime,
          endTime: slot.endTime,
          subjectId: slot.subjectId,
          teacherName: slot.teacherName ?? "",
        })),
      );
      setDirty(false);
      setFormError(null);
    }
  }, [loadedSchedule]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeClassId) {
        throw new Error("Pilih kelas terlebih dahulu.");
      }
      const parsed = UpsertClassScheduleInputSchema.safeParse({
        slots: draftSlots.map((slot) => ({
          dayOfWeek: slot.dayOfWeek,
          period: Number(slot.period),
          startTime: slot.startTime,
          endTime: slot.endTime,
          subjectId: slot.subjectId,
          teacherName: slot.teacherName.trim() || null,
        })),
      });
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        throw new Error(firstIssue?.message || "Isian jadwal kelas belum sesuai. Periksa lagi.");
      }
      return saveClassScheduleRequest(activeClassId, parsed.data);
    },
    onSuccess: async () => {
      setDirty(false);
      setFormError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["schedules", "classes"] }),
        queryClient.invalidateQueries({ queryKey: ["public", "schedules"] }),
      ]);
      toast.success("Jadwal kelas sudah disimpan.");
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  function handleAddSlot() {
    const defaultDay: ClassScheduleDay = dayFilter === "all" ? 1 : dayFilter;
    const daySlots = draftSlots.filter((slot) => slot.dayOfWeek === defaultDay);
    const maxPeriod = daySlots.reduce((acc, slot) => Math.max(acc, slot.period), 0);
    const nextPeriod = Math.min(MAX_CLASS_SCHEDULE_PERIOD, maxPeriod + 1);
    const lastEnd = daySlots
      .map((slot) => slot.endTime)
      .sort()
      .pop();
    const startTime = lastEnd && lastEnd < "23:00" ? lastEnd : "07:00";
    const [shRaw, smRaw] = startTime.split(":");
    const endTotal = Math.min(23 * 60 + 59, Number(shRaw) * 60 + Number(smRaw) + 40);
    const endTime = `${String(Math.floor(endTotal / 60)).padStart(2, "0")}:${String(
      endTotal % 60,
    ).padStart(2, "0")}`;

    setDraftSlots((prev) => [
      ...prev,
      {
        key: nextDraftKey(),
        dayOfWeek: defaultDay,
        period: nextPeriod,
        startTime,
        endTime,
        subjectId: activeSubjects[0]?.id ?? "",
        teacherName: "",
      },
    ]);
    setDirty(true);
    setFormError(null);
  }

  function updateDraftSlot(key: string, patch: Partial<DraftSlot>) {
    setDraftSlots((prev) => prev.map((slot) => (slot.key === key ? { ...slot, ...patch } : slot)));
    setDirty(true);
    setFormError(null);
  }

  function removeDraftSlot(key: string) {
    setDraftSlots((prev) => prev.filter((slot) => slot.key !== key));
    setDirty(true);
    setFormError(null);
  }

  const visibleDraftSlots =
    dayFilter === "all" ? draftSlots : draftSlots.filter((slot) => slot.dayOfWeek === dayFilter);

  if (schedulesQuery.isPending || subjectsQuery.isPending) {
    return <TableSkeleton columnCount={6} rowCount={4} aria-label="Memuat jadwal kelas" />;
  }

  if (schedulesQuery.isError) {
    return (
      <Notice
        kind="error"
        title="Jadwal kelas gagal dimuat"
        retry={{
          busy: schedulesQuery.isFetching,
          onClick: () => void schedulesQuery.refetch(),
        }}
      >
        {schedulesQuery.error.message}
      </Notice>
    );
  }

  if (subjectsQuery.isError) {
    return (
      <Notice
        kind="error"
        title="Daftar mata pelajaran gagal dimuat"
        retry={{
          busy: subjectsQuery.isFetching,
          onClick: () => void subjectsQuery.refetch(),
        }}
      >
        {subjectsQuery.error.message}
      </Notice>
    );
  }

  if (classes.length === 0) {
    return (
      <EmptyState title="Belum ada kelas">
        Tambahkan kelas terlebih dahulu di menu Data siswa sebelum menyusun jadwal kelas.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="type-section">Jadwal kelas</h2>
          <p className="type-body text-muted-foreground">
            Jadwal ini tampil di halaman staf dan halaman publik tanpa mengubah aturan kehadiran.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={activeSubjects.length === 0 && draftSlots.length === 0}
            onClick={handleAddSlot}
          >
            <Add01Icon aria-hidden="true" />
            Tambah sesi
          </Button>
          <Button
            variant="default"
            disabled={saveMutation.isPending || !activeClassId}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Menyimpan..." : "Simpan jadwal kelas"}
          </Button>
        </div>
      </div>

      {subjects.length === 0 ? (
        <Notice kind="info" title="Belum ada mata pelajaran">
          Buka tab Mata pelajaran untuk menambahkan minimal satu mata pelajaran sebelum mengisi
          jadwal kelas.
        </Notice>
      ) : null}

      {formError ? <Notice kind="error" title={formError} /> : null}

      <div className="grid gap-4 sm:max-w-lg sm:grid-cols-2">
        <SelectField
          id={`${baseId}-class`}
          label="Pilih kelas"
          value={activeClassId}
          onChange={(event) => {
            setSelectedClassId(event.target.value);
            setFormError(null);
          }}
        >
          {classes.map((cls) => (
            <option key={cls.classId} value={cls.classId}>
              {cls.className}
            </option>
          ))}
        </SelectField>

        <SelectField
          id={`${baseId}-day-filter`}
          label="Hari"
          value={String(dayFilter)}
          onChange={(event) => {
            const raw = event.target.value;
            setDayFilter(raw === "all" ? "all" : (Number(raw) as ClassScheduleDay));
          }}
        >
          <option value="all">Semua hari</option>
          {CLASS_SCHEDULE_DAYS.map((day) => (
            <option key={day} value={String(day)}>
              {CLASS_SCHEDULE_DAY_LABELS[day]}
            </option>
          ))}
        </SelectField>
      </div>

      {dirty ? (
        <p className="type-help text-muted-foreground">
          Ada perubahan yang belum disimpan untuk kelas {loadedSchedule?.className}.
        </p>
      ) : null}

      {visibleDraftSlots.length === 0 ? (
        <EmptyState title="Belum ada sesi jadwal">
          Tambahkan sesi pelajaran untuk kelas {loadedSchedule?.className}, lalu simpan jadwal
          kelas.
        </EmptyState>
      ) : (
        <Table aria-label="Editor jadwal kelas" wrapperClassName="border-y border-border">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-32">Hari</TableHead>
              <TableHead className="w-24">Jam ke</TableHead>
              <TableHead className="w-32">Mulai</TableHead>
              <TableHead className="w-32">Selesai</TableHead>
              <TableHead className="min-w-44">Mata pelajaran</TableHead>
              <TableHead className="min-w-40">Guru (opsional)</TableHead>
              <TableHead className="w-16">Hapus</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleDraftSlots.map((slot, index) => {
              const rowNumber = index + 1;
              const currentInactiveSubject = subjects.find(
                (item) => item.id === slot.subjectId && !item.active,
              );
              const subjectOptions = currentInactiveSubject
                ? [currentInactiveSubject, ...activeSubjects]
                : activeSubjects;
              return (
                <TableRow key={slot.key}>
                  <TableCell>
                    <NativeSelect
                      id={`${baseId}-day-${slot.key}`}
                      aria-label={`Hari sesi ${rowNumber}`}
                      value={String(slot.dayOfWeek)}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, {
                          dayOfWeek: Number(event.target.value) as ClassScheduleDay,
                        })
                      }
                    >
                      {CLASS_SCHEDULE_DAYS.map((day) => (
                        <option key={day} value={String(day)}>
                          {CLASS_SCHEDULE_DAY_LABELS[day]}
                        </option>
                      ))}
                    </NativeSelect>
                  </TableCell>
                  <TableCell>
                    <Input
                      id={`${baseId}-period-${slot.key}`}
                      type="number"
                      min={1}
                      max={MAX_CLASS_SCHEDULE_PERIOD}
                      aria-label={`Jam ke sesi ${rowNumber}`}
                      value={String(slot.period)}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, {
                          period: Number(event.target.value) || 1,
                        })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      id={`${baseId}-start-${slot.key}`}
                      type="time"
                      aria-label={`Jam mulai sesi ${rowNumber}`}
                      value={slot.startTime}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, { startTime: event.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      id={`${baseId}-end-${slot.key}`}
                      type="time"
                      aria-label={`Jam selesai sesi ${rowNumber}`}
                      value={slot.endTime}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, { endTime: event.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <NativeSelect
                      id={`${baseId}-subject-${slot.key}`}
                      aria-label={`Mata pelajaran sesi ${rowNumber}`}
                      value={slot.subjectId}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, { subjectId: event.target.value })
                      }
                    >
                      <option value="">Pilih mata pelajaran</option>
                      {subjectOptions.map((subject) => (
                        <option key={subject.id} value={subject.id}>
                          {subject.name} ({subject.code})
                        </option>
                      ))}
                    </NativeSelect>
                  </TableCell>
                  <TableCell>
                    <Input
                      id={`${baseId}-teacher-${slot.key}`}
                      type="text"
                      maxLength={120}
                      aria-label={`Nama guru sesi ${rowNumber}`}
                      value={slot.teacherName}
                      onChange={(event) =>
                        updateDraftSlot(slot.key, { teacherName: event.target.value })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Hapus sesi ${rowNumber}`}
                      onClick={() => removeDraftSlot(slot.key)}
                    >
                      <Delete02Icon className="size-4" aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
