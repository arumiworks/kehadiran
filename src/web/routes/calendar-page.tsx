import {
  addUtcDays,
  inclusiveDayCount,
  type KalenderImportPreview,
  type KalenderImportSaveResponse,
  MAX_HOLIDAY_RANGE_DAYS,
  SCHOOL_DAY_KIND_LABELS,
  type SchoolDayEntry,
  type SchoolDayKind,
  type SchoolDayType,
} from "@shared/calendar";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { CheckboxField, SelectField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { readApiErrorMessage, readCsrfToken } from "@/lib/api";
import type { MePayload } from "@/lib/auth";
import { formatAttendanceDate } from "./attendance/format";

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

type CalendarKindFilter = "all" | SchoolDayKind | "open";

const KIND_FILTER_OPTIONS: readonly { value: CalendarKindFilter; text: string }[] = [
  { value: "all", text: "Semua jenis" },
  { value: "national", text: "Libur nasional" },
  { value: "joint_leave", text: "Cuti bersama" },
  { value: "regional", text: "Libur daerah" },
  { value: "school", text: "Libur sekolah" },
  { value: "open", text: "Tetap masuk" },
];

interface GroupedCalendarItem {
  id: string;
  startDate: string;
  endDate: string;
  dates: string[];
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
  groupId: string | null;
  source: SchoolDayEntry["source"];
  totalGroupCount: number;
}

interface MonthCalendarSection {
  monthKey: string;
  monthLabel: string;
  items: GroupedCalendarItem[];
}

function monthKeyOf(dateKey: string): string {
  return dateKey.slice(0, 7);
}

function formatMonthHeading(monthKey: string): string {
  const [yearRaw, monthRaw] = monthKey.split("-");
  const monthIdx = Number(monthRaw) - 1;
  const monthName = INDONESIAN_MONTHS[monthIdx];
  if (!yearRaw || !monthName) {
    return monthKey;
  }
  return `${monthName} ${yearRaw}`;
}

function formatEntryKindLabel(entry: Pick<SchoolDayEntry, "type" | "kind">): string {
  if (entry.type === "open") {
    return "Tetap masuk";
  }
  return SCHOOL_DAY_KIND_LABELS[entry.kind];
}

function formatGroupedDate(startDate: string, endDate: string): string {
  if (startDate === endDate) {
    return formatAttendanceDate(startDate);
  }
  return `${formatAttendanceDate(startDate)} sampai ${formatAttendanceDate(endDate)}`;
}

function buildMonthSections(entries: readonly SchoolDayEntry[]): MonthCalendarSection[] {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const totalByGroupId = new Map<string, number>();
  for (const entry of sorted) {
    if (entry.groupId) {
      totalByGroupId.set(entry.groupId, (totalByGroupId.get(entry.groupId) ?? 0) + 1);
    }
  }

  const sectionMap = new Map<string, GroupedCalendarItem[]>();
  for (const entry of sorted) {
    const key = monthKeyOf(entry.date);
    const items = sectionMap.get(key) ?? [];
    const prev = items[items.length - 1];
    const canMerge =
      prev &&
      entry.groupId !== null &&
      prev.groupId === entry.groupId &&
      prev.name === entry.name &&
      prev.type === entry.type &&
      prev.kind === entry.kind &&
      addUtcDays(prev.endDate, 1) === entry.date;

    if (canMerge) {
      prev.endDate = entry.date;
      prev.dates.push(entry.date);
    } else {
      items.push({
        id: `${entry.date}:${entry.groupId ?? "single"}`,
        startDate: entry.date,
        endDate: entry.date,
        dates: [entry.date],
        name: entry.name,
        type: entry.type,
        kind: entry.kind,
        groupId: entry.groupId,
        source: entry.source,
        totalGroupCount: entry.groupId ? (totalByGroupId.get(entry.groupId) ?? 1) : 1,
      });
    }
    sectionMap.set(key, items);
  }

  return Array.from(sectionMap.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([monthKey, items]) => ({
      monthKey,
      monthLabel: formatMonthHeading(monthKey),
      items,
    }));
}

async function fetchSchoolDays(): Promise<{ holidays: SchoolDayEntry[] }> {
  const response = await fetch("/api/admin/holidays", {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar hari libur gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as { holidays: SchoolDayEntry[] };
}

async function saveSchoolDayRequest(payload: {
  startDate: string;
  endDate: string;
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
}): Promise<{
  holiday: SchoolDayEntry;
  holidays: SchoolDayEntry[];
  existingAttendanceCount: number;
  affectedAttendanceDates: string[];
}> {
  const csrf = readCsrfToken();
  const response = await fetch("/api/admin/holidays", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Perubahan belum tersimpan. Coba lagi."));
  }
  return (await response.json()) as {
    holiday: SchoolDayEntry;
    holidays: SchoolDayEntry[];
    existingAttendanceCount: number;
    affectedAttendanceDates: string[];
  };
}

async function deleteSchoolDayRequest(
  date: string,
  group: boolean,
): Promise<{ deletedCount: number }> {
  const csrf = readCsrfToken();
  const suffix = group ? "?group=true" : "";
  const response = await fetch(`/api/admin/holidays/${encodeURIComponent(date)}${suffix}`, {
    method: "DELETE",
    credentials: "include",
    headers: {
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Hari libur belum terhapus. Coba lagi."));
  }
  return (await response.json()) as { deletedCount: number };
}

async function importHolidaysRequest(payload: {
  academicYear: string;
  preview: boolean;
  includeDates?: string[];
}): Promise<KalenderImportPreview | KalenderImportSaveResponse> {
  const csrf = readCsrfToken();
  const response = await fetch("/api/admin/holidays/import", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar libur nasional gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as KalenderImportPreview | KalenderImportSaveResponse;
}

interface SchoolDayDialogProps {
  open: boolean;
  initial: {
    startDate: string;
    endDate: string;
    name: string;
    type: SchoolDayType;
    kind: SchoolDayKind;
    editing: boolean;
  } | null;
  onClose: () => void;
  onSaved: (existingAttendanceCount: number, isEdit: boolean) => void;
}

function SchoolDayDialog({ open, initial, onClose, onSaved }: SchoolDayDialogProps) {
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [endDate, setEndDate] = useState(initial?.endDate ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [type, setType] = useState<SchoolDayType>(initial?.type ?? "holiday");
  const [kind, setKind] = useState<SchoolDayKind>(initial?.kind ?? "school");
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: saveSchoolDayRequest,
    onSuccess: (result) => {
      onSaved(result.existingAttendanceCount, Boolean(initial?.editing));
      onClose();
    },
    onError: (error) => {
      setFormError(error.message);
    },
  });

  if (!open || !initial) {
    return null;
  }

  function handleSubmit() {
    setFormError(null);
    const trimmedName = name.trim();
    const resolvedEnd = endDate || startDate;
    if (!startDate) {
      setFormError("Pilih tanggal mulai.");
      return;
    }
    if (resolvedEnd < startDate) {
      setFormError("Tanggal akhir tidak boleh lebih awal dari tanggal mulai.");
      return;
    }
    if (inclusiveDayCount(startDate, resolvedEnd) > MAX_HOLIDAY_RANGE_DAYS) {
      setFormError(`Rentang hari libur paling lama ${MAX_HOLIDAY_RANGE_DAYS} hari.`);
      return;
    }
    if (trimmedName.length < 2) {
      setFormError("Nama hari minimal 2 karakter.");
      return;
    }
    saveMutation.mutate({
      startDate,
      endDate: resolvedEnd,
      name: trimmedName,
      type,
      kind,
    });
  }

  return (
    <AppModal
      open
      title={initial.editing ? "Ubah catatan kalender" : "Tambah hari libur"}
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form={formId} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? "Menyimpan…" : "Simpan"}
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
        <div className="grid gap-6 md:grid-cols-2">
          <TextField
            id={`${baseId}-start-date`}
            data-modal-primary-focus
            type="date"
            label="Tanggal mulai"
            value={startDate}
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
            helperText="Sama dengan tanggal mulai untuk satu hari."
            value={endDate}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </div>
        <TextField
          id={`${baseId}-name`}
          label={type === "open" ? "Keterangan" : "Nama hari libur"}
          helperText={
            type === "open" ? "Contoh: Kegiatan sekolah tetap berjalan" : "Contoh: Libur semester"
          }
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <SelectField
          id={`${baseId}-type`}
          label="Jenis hari"
          value={type}
          onChange={(event) => setType(event.target.value as SchoolDayType)}
        >
          <option value="holiday">Hari libur</option>
          <option value="open">Tetap masuk</option>
        </SelectField>
        {type === "holiday" ? (
          <SelectField
            id={`${baseId}-kind`}
            label="Kategori"
            value={kind}
            onChange={(event) => setKind(event.target.value as SchoolDayKind)}
          >
            <option value="school">Libur sekolah</option>
            <option value="national">Libur nasional</option>
            <option value="joint_leave">Cuti bersama</option>
            <option value="regional">Libur daerah</option>
          </SelectField>
        ) : null}
      </form>
    </AppModal>
  );
}

interface ImportNationalModalProps {
  academicYear: string;
  onClose: () => void;
  onImported: (result: KalenderImportSaveResponse) => void;
}

function ImportNationalModal({ academicYear, onClose, onImported }: ImportNationalModalProps) {
  const baseId = useId();
  const [selectedDates, setSelectedDates] = useState<Set<string>>(() => new Set());
  const [selectedBreakKeys, setSelectedBreakKeys] = useState<Set<string>>(() => new Set());
  const [initialized, setInitialized] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const previewQuery = useQuery({
    queryKey: ["admin", "holidays", "import-preview", academicYear],
    queryFn: async () => {
      const data = await importHolidaysRequest({ academicYear, preview: true });
      return data as KalenderImportPreview;
    },
  });

  const preview = previewQuery.data;
  useEffect(() => {
    if (preview && !initialized) {
      setSelectedDates(new Set(preview.toAdd.map((item) => item.date)));
      setSelectedBreakKeys(new Set());
      setInitialized(true);
    }
  }, [preview, initialized]);

  const allIncludeDates = useMemo(() => {
    if (!preview) {
      return [] as string[];
    }
    const merged = new Set<string>(selectedDates);
    for (const group of preview.suggestedSchoolBreaks) {
      if (selectedBreakKeys.has(group.groupKey)) {
        for (const day of group.dates) {
          merged.add(day.date);
        }
      }
    }
    return Array.from(merged).sort();
  }, [preview, selectedBreakKeys, selectedDates]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const data = await importHolidaysRequest({
        academicYear,
        preview: false,
        includeDates: allIncludeDates,
      });
      return data as KalenderImportSaveResponse;
    },
    onSuccess: (result) => {
      onImported(result);
      onClose();
    },
    onError: (error) => {
      setSaveError(error.message);
    },
  });

  const selectableNational = preview?.toAdd ?? [];
  const allNationalSelected =
    selectableNational.length > 0 &&
    selectableNational.every((item) => selectedDates.has(item.date));
  const someNationalSelected =
    !allNationalSelected && selectableNational.some((item) => selectedDates.has(item.date));

  return (
    <AppModal
      open
      title="Ambil libur nasional"
      size="lg"
      locked={saveMutation.isPending}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" disabled={saveMutation.isPending} onClick={onClose}>
            Batal
          </Button>
          <Button
            disabled={
              previewQuery.isPending ||
              previewQuery.isError ||
              saveMutation.isPending ||
              allIncludeDates.length === 0
            }
            onClick={() => {
              setSaveError(null);
              saveMutation.mutate();
            }}
          >
            {saveMutation.isPending ? "Menyimpan…" : `Simpan ${allIncludeDates.length} hari`}
          </Button>
        </>
      }
    >
      {saveError ? <Notice kind="error" title={saveError} /> : null}

      {previewQuery.isPending ? (
        <TableSkeleton columnCount={5} rowCount={6} aria-label="Memuat daftar libur nasional" />
      ) : null}

      {previewQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar libur nasional gagal dimuat"
          retry={{ busy: previewQuery.isFetching, onClick: () => void previewQuery.refetch() }}
        >
          {previewQuery.error.message}
        </Notice>
      ) : null}

      {preview ? (
        <>
          <p className="type-body text-muted-foreground">
            Sumber daftar libur tahun ajaran {preview.academicYear} (
            {formatAttendanceDate(preview.range.fromDate)} sampai{" "}
            {formatAttendanceDate(preview.range.toDate)}). Hari yang sudah Anda ubah sendiri tidak
            akan ditimpa.
          </p>

          <Facts
            items={[
              { label: "Akan ditambah", value: preview.toAdd.length },
              { label: "Sudah ada", value: preview.alreadyPresent.length },
              { label: "Diubah admin", value: preview.adminModified.length },
            ]}
          />

          <section className="space-y-3">
            <h3 className="type-item">Libur nasional dan cuti bersama</h3>
            {selectableNational.length === 0 ? (
              <p className="type-body text-muted-foreground">
                Semua hari libur nasional dan cuti bersama tahun ajaran ini sudah ada di kalender.
              </p>
            ) : (
              <Table aria-label="Libur nasional yang akan ditambah">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-10">
                      <Checkbox
                        id={`${baseId}-select-all-national`}
                        name="select-all-national"
                        aria-label="Pilih semua hari libur nasional"
                        checked={allNationalSelected}
                        indeterminate={someNationalSelected}
                        onCheckedChange={() =>
                          setSelectedDates(
                            new Set(
                              allNationalSelected
                                ? []
                                : selectableNational.map((item) => item.date),
                            ),
                          )
                        }
                      />
                    </TableHead>
                    <TableHead className="w-12 text-right">No.</TableHead>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Keterangan</TableHead>
                    <TableHead>Jenis</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectableNational.map((item, index) => (
                    <TableRow key={item.date}>
                      <TableCell className="w-10">
                        <Checkbox
                          id={`${baseId}-nat-${item.date}`}
                          name={`nat-${item.date}`}
                          aria-label={`Pilih ${item.name} pada ${formatAttendanceDate(item.date)}`}
                          checked={selectedDates.has(item.date)}
                          onCheckedChange={() =>
                            setSelectedDates((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(item.date)) {
                                next.add(item.date);
                              }
                              return next;
                            })
                          }
                        />
                      </TableCell>
                      <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatAttendanceDate(item.date)}
                      </TableCell>
                      <TableCell>
                        {item.name}
                        {item.estimate ? (
                          <span className="type-help block text-muted-foreground">
                            Perkiraan tanggal
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>{SCHOOL_DAY_KIND_LABELS[item.kind]}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>

          {preview.suggestedSchoolBreaks.length > 0 ? (
            <section className="space-y-3">
              <div className="space-y-1">
                <h3 className="type-item">Saran libur semester Jawa Tengah</h3>
                <p className="type-help text-muted-foreground">
                  Daftar ini berasal dari kalender provinsi Jawa Tengah sebagai acuan untuk SMP dan
                  tidak dipilih secara otomatis. Tanggal Ramadan dan Idul Fitri 2027 masih berupa
                  perkiraan.
                </p>
              </div>
              <div className="space-y-1">
                {preview.suggestedSchoolBreaks.map((group) => {
                  const hasNewDays = group.dates.length > 0;
                  return (
                    <CheckboxField
                      key={group.groupKey}
                      id={`${baseId}-break-${group.groupKey}`}
                      disabled={!hasNewDays}
                      checked={hasNewDays && selectedBreakKeys.has(group.groupKey)}
                      label={`${group.name} (${formatGroupedDate(group.from, group.until)}, ${group.dates.length} hari baru${group.estimate ? ", perkiraan" : ""})`}
                      onCheckedChange={(checked) =>
                        setSelectedBreakKeys((prev) => {
                          const next = new Set(prev);
                          if (checked) {
                            next.add(group.groupKey);
                          } else {
                            next.delete(group.groupKey);
                          }
                          return next;
                        })
                      }
                    />
                  );
                })}
              </div>
            </section>
          ) : null}

          {preview.alreadyPresent.length > 0 || preview.adminModified.length > 0 ? (
            <section className="space-y-3">
              {preview.adminModified.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="type-item">Diubah admin (tidak ditimpa)</h3>
                  <ul className="divide-y divide-border border-y border-border">
                    {preview.adminModified.map((item) => (
                      <li key={item.date} className="type-body flex justify-between gap-4 py-2">
                        <span>
                          {formatAttendanceDate(item.date)}: {item.existingName ?? item.name}
                        </span>
                        <span className="text-muted-foreground">
                          {item.existingType === "open" ? "Tetap masuk" : "Sudah diubah"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {preview.alreadyPresent.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="type-item">Sudah ada</h3>
                  <ul className="divide-y divide-border border-y border-border">
                    {preview.alreadyPresent.map((item) => (
                      <li key={item.date} className="type-body flex justify-between gap-4 py-2">
                        <span>
                          {formatAttendanceDate(item.date)}: {item.name}
                        </span>
                        <span className="text-muted-foreground">
                          {SCHOOL_DAY_KIND_LABELS[item.kind]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </AppModal>
  );
}

export function CalendarPage({ session }: { session: MePayload }) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const [kindFilter, setKindFilter] = useState<CalendarKindFilter>("all");
  const [attendanceWarningCount, setAttendanceWarningCount] = useState<number>(0);
  const [importOpen, setImportOpen] = useState(false);
  const [dialogInitial, setDialogInitial] = useState<{
    startDate: string;
    endDate: string;
    name: string;
    type: SchoolDayType;
    kind: SchoolDayKind;
    editing: boolean;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<GroupedCalendarItem | null>(null);

  const daysQuery = useQuery({
    queryKey: ["admin", "holidays"],
    queryFn: fetchSchoolDays,
  });

  const invalidateCalendar = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin", "holidays"] }),
      queryClient.invalidateQueries({ queryKey: ["attendance"] }),
      queryClient.invalidateQueries({ queryKey: ["reports"] }),
    ]);
  };

  const quickOpenMutation = useMutation({
    mutationFn: (entry: GroupedCalendarItem) =>
      saveSchoolDayRequest({
        startDate: entry.startDate,
        endDate: entry.endDate,
        name: entry.name,
        type: "open",
        kind: entry.kind,
      }),
    onSuccess: async () => {
      await invalidateCalendar();
      toast.success("Tanggal ditandai tetap masuk.");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ date, group }: { date: string; group: boolean }) =>
      deleteSchoolDayRequest(date, group),
    onSuccess: async (result) => {
      setConfirmDelete(null);
      await invalidateCalendar();
      toast.success(
        result.deletedCount > 1
          ? `${result.deletedCount} hari libur sudah dihapus.`
          : "Hari libur sudah dihapus.",
      );
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const allEntries = daysQuery.data?.holidays ?? [];
  const holidayTotalCount = allEntries.filter((entry) => entry.type === "holiday").length;
  const filteredEntries = useMemo(() => {
    if (kindFilter === "all") {
      return allEntries;
    }
    if (kindFilter === "open") {
      return allEntries.filter((entry) => entry.type === "open");
    }
    return allEntries.filter((entry) => entry.type === "holiday" && entry.kind === kindFilter);
  }, [allEntries, kindFilter]);

  const monthSections = useMemo(() => buildMonthSections(filteredEntries), [filteredEntries]);

  return (
    <>
      <PageHeader
        title="Kalender sekolah"
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              Ambil libur nasional
            </Button>
            <Button
              onClick={() =>
                setDialogInitial({
                  startDate: "",
                  endDate: "",
                  name: "",
                  type: "holiday",
                  kind: "school",
                  editing: false,
                })
              }
            >
              <Plus aria-hidden="true" />
              Tambah hari libur
            </Button>
          </>
        }
      >
        Tahun ajaran {session.school.academicYear}, {holidayTotalCount} hari libur tercatat
      </PageHeader>

      {attendanceWarningCount > 0 ? (
        <Notice
          kind="warning"
          title={`Ada ${attendanceWarningCount} catatan kehadiran pada tanggal yang diubah`}
        >
          Catatan kehadiran yang sudah tersimpan tetap aman dan tidak dihapus.
        </Notice>
      ) : null}

      <search aria-label="Filter kalender sekolah" className="grid max-w-xs gap-4">
        <SelectField
          id={`${baseId}-kind-filter`}
          label="Jenis"
          value={kindFilter}
          onChange={(event) => setKindFilter(event.target.value as CalendarKindFilter)}
        >
          {KIND_FILTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.text}
            </option>
          ))}
        </SelectField>
      </search>

      {daysQuery.isPending ? (
        <TableSkeleton columnCount={5} rowCount={6} aria-label="Memuat kalender sekolah" />
      ) : null}

      {daysQuery.isError ? (
        <Notice
          kind="error"
          title="Kalender sekolah gagal dimuat"
          retry={{ busy: daysQuery.isFetching, onClick: () => void daysQuery.refetch() }}
        >
          {daysQuery.error.message}
        </Notice>
      ) : null}

      {daysQuery.isSuccess && monthSections.length === 0 ? (
        kindFilter !== "all" ? (
          <p className="type-body text-muted-foreground">
            Tidak ada hari yang cocok dengan filter ini. Ubah filter jenis untuk melihat daftar
            lainnya.
          </p>
        ) : (
          <EmptyState title="Belum ada hari libur di kalender">
            Ambil daftar libur nasional untuk tahun ajaran ini, atau tambah hari libur sekolah
            secara manual.
          </EmptyState>
        )
      ) : null}

      {daysQuery.isSuccess && monthSections.length > 0 ? (
        <div className="space-y-8">
          {monthSections.map((section) => (
            <section
              key={section.monthKey}
              aria-labelledby={`${baseId}-month-${section.monthKey}`}
              className="space-y-3"
            >
              <h2 id={`${baseId}-month-${section.monthKey}`} className="type-section">
                {section.monthLabel}
              </h2>
              <Table aria-label={`Kalender ${section.monthLabel}`}>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-12 text-right">No.</TableHead>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Keterangan</TableHead>
                    <TableHead>Jenis</TableHead>
                    <TableHead>Tindakan</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {section.items.map((item, index) => (
                    <TableRow key={item.id}>
                      <TableCell className="w-12 text-right tabular-nums">{index + 1}</TableCell>
                      <TableCell className="tabular-nums">
                        {formatGroupedDate(item.startDate, item.endDate)}
                      </TableCell>
                      <TableCell>
                        {item.name}
                        {item.dates.length > 1 ? (
                          <span className="type-help block text-muted-foreground">
                            {item.dates.length} hari
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell>{formatEntryKindLabel(item)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-nowrap items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Ubah ${item.name}`}
                            onClick={() =>
                              setDialogInitial({
                                startDate: item.startDate,
                                endDate: item.endDate,
                                name: item.name,
                                type: item.type,
                                kind: item.kind,
                                editing: true,
                              })
                            }
                          >
                            Ubah
                          </Button>
                          {item.type === "holiday" ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Tandai ${item.name} tetap masuk`}
                              disabled={quickOpenMutation.isPending}
                              onClick={() => quickOpenMutation.mutate(item)}
                            >
                              Tetap masuk
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-status-reject hover:bg-status-reject-tint hover:text-status-reject"
                            aria-label={`Hapus ${item.name}`}
                            disabled={deleteMutation.isPending}
                            onClick={() => {
                              if (item.groupId && item.totalGroupCount > 1) {
                                setConfirmDelete(item);
                              } else {
                                deleteMutation.mutate({ date: item.startDate, group: false });
                              }
                            }}
                          >
                            Hapus
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          ))}
        </div>
      ) : null}

      <SchoolDayDialog
        key={
          dialogInitial
            ? `${dialogInitial.editing}-${dialogInitial.startDate}-${dialogInitial.name}`
            : "closed"
        }
        open={dialogInitial !== null}
        initial={dialogInitial}
        onClose={() => setDialogInitial(null)}
        onSaved={(existingCount, isEdit) => {
          setAttendanceWarningCount(existingCount);
          void invalidateCalendar();
          toast.success(
            isEdit ? "Perubahan kalender sudah disimpan." : "Hari libur sudah ditambahkan.",
          );
        }}
      />

      {importOpen ? (
        <ImportNationalModal
          academicYear={session.school.academicYear}
          onClose={() => setImportOpen(false)}
          onImported={(result) => {
            setAttendanceWarningCount(result.existingAttendanceCount);
            void invalidateCalendar();
            toast.success(`${result.addedCount} hari libur ditambahkan ke kalender.`);
          }}
        />
      ) : null}

      <AppModal
        open={confirmDelete !== null}
        title={
          confirmDelete ? `Hapus ${confirmDelete.totalGroupCount} hari libur?` : "Hapus hari libur?"
        }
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
                  deleteMutation.mutate({ date: confirmDelete.startDate, group: true });
                }
              }}
            >
              {deleteMutation.isPending
                ? "Menghapus…"
                : `Hapus ${confirmDelete?.totalGroupCount ?? 0} hari`}
            </Button>
          </>
        }
      >
        {confirmDelete ? (
          <p className="type-body">
            Semua {confirmDelete.totalGroupCount} hari dalam kelompok {confirmDelete.name} akan
            dihapus dari kalender sekolah.
          </p>
        ) : null}
      </AppModal>
    </>
  );
}
