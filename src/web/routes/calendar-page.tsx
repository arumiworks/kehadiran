import {
  addUtcDays,
  formatHolidayScopeTargetLabel,
  getSchoolDayScope,
  getScopedHolidays,
  type HolidayScope,
  type KalenderImportPreview,
  type KalenderImportSaveResponse,
  SCHOOL_DAY_KIND_LABELS,
  type SchoolDayEntry,
  type SchoolDayKind,
  type SchoolDayType,
  UpsertSchoolDayInputSchema,
} from "@shared/calendar";
import {
  canOverrideTodayScheduleByRole,
  SCHOOL_GRADE_LABELS,
  SCHOOL_GRADES,
  type SchoolGrade,
} from "@shared/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { CheckboxField, SelectField, TextField } from "@/components/form-fields";
import { Add01Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { toast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MePayload } from "@/lib/auth";
import { formatAttendanceDate } from "./attendance/format";
import {
  deleteSchoolDayRequest,
  fetchClassesForCalendar,
  fetchSchoolDays,
  importHolidaysRequest,
  saveSchoolDayRequest,
} from "./calendar/schedule-api";
import { SpecialSchedulesTab } from "./calendar/special-schedules-tab";
import { WeeklySchedulesTab } from "./calendar/weekly-schedules-tab";
import { TodayOverrideModal } from "./scan/today-override-modal";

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

type CalendarTab = "holidays" | "weekly" | "special";
type CalendarKindFilter = "all" | SchoolDayKind | "open";
type CalendarScopeFilter = "all" | HolidayScope;

const KIND_FILTER_OPTIONS: readonly { value: CalendarKindFilter; text: string }[] = [
  { value: "all", text: "Semua jenis" },
  { value: "national", text: "Libur nasional" },
  { value: "joint_leave", text: "Cuti bersama" },
  { value: "regional", text: "Libur daerah" },
  { value: "school", text: "Libur sekolah" },
  { value: "open", text: "Tetap masuk" },
];

const SCOPE_FILTER_OPTIONS: readonly { value: CalendarScopeFilter; text: string }[] = [
  { value: "all", text: "Semua cakupan" },
  { value: "school", text: "Seluruh sekolah" },
  { value: "grade", text: "Tingkat kelas" },
  { value: "class", text: "Kelas tertentu" },
];

interface DisplayHolidayEntry {
  key: string;
  date: string;
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
  scope: HolidayScope;
  grades: SchoolGrade[];
  classIds: string[];
  classNames: string[];
  scopeBadgeText: string | null;
  groupId: string | null;
  scopedId?: string;
  source: SchoolDayEntry["source"];
}

interface GroupedCalendarItem {
  id: string;
  startDate: string;
  endDate: string;
  dates: string[];
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
  scope: HolidayScope;
  grades: SchoolGrade[];
  classIds: string[];
  classNames: string[];
  scopeBadgeText: string | null;
  groupId: string | null;
  scopedId?: string;
  source: SchoolDayEntry["source"];
  totalGroupCount: number;
}

interface MonthCalendarSection {
  monthKey: string;
  monthLabel: string;
  items: GroupedCalendarItem[];
}

function capitalizeFirst(value: string): string {
  if (!value) {
    return value;
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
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

function formatEntryKindLabel(entry: Pick<GroupedCalendarItem, "type" | "kind">): string {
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

function buildDisplayHolidayEntries(entries: readonly SchoolDayEntry[]): DisplayHolidayEntry[] {
  const rows: DisplayHolidayEntry[] = [];
  for (const entry of entries) {
    const topScope = getSchoolDayScope(entry);
    const hasTopLevelSchoolWide =
      entry.type === "open" || (entry.type === "holiday" && topScope === "school");

    if (hasTopLevelSchoolWide) {
      rows.push({
        key: `${entry.date}:school:${entry.groupId ?? "single"}`,
        date: entry.date,
        name: entry.name,
        type: entry.type,
        kind: entry.kind,
        scope: "school",
        grades: [],
        classIds: [],
        classNames: [],
        scopeBadgeText: null,
        groupId: entry.groupId,
        source: entry.source,
      });
    }

    const scopedItems = getScopedHolidays(entry);
    for (const item of scopedItems) {
      const targetLabel = formatHolidayScopeTargetLabel({
        scope: item.scope,
        grades: item.grades,
        classIds: item.classIds,
        classNames: item.classNames,
      });
      rows.push({
        key: `${entry.date}:scoped:${item.id}`,
        date: entry.date,
        name: item.name,
        type: "holiday",
        kind: item.kind,
        scope: item.scope,
        grades: item.grades ?? [],
        classIds: item.classIds ?? [],
        classNames: item.classNames ?? [],
        scopeBadgeText: capitalizeFirst(targetLabel),
        groupId: item.groupId ?? null,
        scopedId: item.id,
        source: item.source ?? entry.source,
      });
    }
  }
  return rows;
}

function buildMonthSections(entries: readonly DisplayHolidayEntry[]): MonthCalendarSection[] {
  const sorted = [...entries].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) {
      return byDate;
    }
    if (a.scope === b.scope) {
      return a.name.localeCompare(b.name);
    }
    return a.scope === "school" ? -1 : 1;
  });

  const totalByGroupKey = new Map<string, number>();
  for (const entry of sorted) {
    if (entry.groupId) {
      const groupKey = `${entry.groupId}:${entry.scope}:${entry.scopeBadgeText ?? "school"}`;
      totalByGroupKey.set(groupKey, (totalByGroupKey.get(groupKey) ?? 0) + 1);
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
      prev.scope === entry.scope &&
      prev.scopeBadgeText === entry.scopeBadgeText &&
      addUtcDays(prev.endDate, 1) === entry.date;

    const groupKey = entry.groupId
      ? `${entry.groupId}:${entry.scope}:${entry.scopeBadgeText ?? "school"}`
      : null;

    if (canMerge) {
      prev.endDate = entry.date;
      prev.dates.push(entry.date);
    } else {
      items.push({
        id: entry.key,
        startDate: entry.date,
        endDate: entry.date,
        dates: [entry.date],
        name: entry.name,
        type: entry.type,
        kind: entry.kind,
        scope: entry.scope,
        grades: entry.grades,
        classIds: entry.classIds,
        classNames: entry.classNames,
        scopeBadgeText: entry.scopeBadgeText,
        groupId: entry.groupId,
        scopedId: entry.scopedId,
        source: entry.source,
        totalGroupCount: groupKey ? (totalByGroupKey.get(groupKey) ?? 1) : 1,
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

interface SchoolDayDialogInitial {
  startDate: string;
  endDate: string;
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
  scope: HolidayScope;
  grades: SchoolGrade[];
  classIds: string[];
  editing: boolean;
}

interface SchoolDayDialogProps {
  open: boolean;
  initial: SchoolDayDialogInitial | null;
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
  const [scope, setScope] = useState<HolidayScope>(initial?.scope ?? "school");
  const [selectedGrades, setSelectedGrades] = useState<SchoolGrade[]>(initial?.grades ?? []);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>(initial?.classIds ?? []);
  const [formError, setFormError] = useState<string | null>(null);

  const classesQuery = useQuery({
    queryKey: ["classes"],
    queryFn: fetchClassesForCalendar,
    enabled: open && type === "holiday" && scope === "class",
  });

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

  function toggleGrade(grade: SchoolGrade, checked: boolean) {
    setSelectedGrades((prev) =>
      checked
        ? Array.from(new Set([...prev, grade])).sort((a, b) => a - b)
        : prev.filter((item) => item !== grade),
    );
  }

  function toggleClassId(classId: string, checked: boolean) {
    setSelectedClassIds((prev) =>
      checked ? Array.from(new Set([...prev, classId])) : prev.filter((item) => item !== classId),
    );
  }

  function handleSubmit() {
    setFormError(null);
    const resolvedEnd = endDate || startDate;
    const effectiveScope: HolidayScope = type === "open" ? "school" : scope;
    const parsed = UpsertSchoolDayInputSchema.safeParse({
      startDate: startDate || undefined,
      endDate: resolvedEnd || undefined,
      name,
      type,
      kind,
      scope: effectiveScope,
      ...(effectiveScope === "grade" ? { grades: selectedGrades } : {}),
      ...(effectiveScope === "class" ? { classIds: selectedClassIds } : {}),
    });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Periksa kembali isian hari libur.");
      return;
    }

    const validatedStart = parsed.data.startDate;
    if (!validatedStart) {
      setFormError("Pilih tanggal mulai.");
      return;
    }

    saveMutation.mutate({
      startDate: validatedStart,
      endDate: parsed.data.endDate ?? validatedStart,
      name: parsed.data.name,
      type: parsed.data.type ?? "holiday",
      kind: parsed.data.kind ?? "school",
      scope: effectiveScope,
      ...(effectiveScope === "grade" ? { grades: selectedGrades } : {}),
      ...(effectiveScope === "class" ? { classIds: selectedClassIds } : {}),
    });
  }

  const classList = classesQuery.data ?? [];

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
          onChange={(event) => {
            const nextType = event.target.value as SchoolDayType;
            setType(nextType);
            if (nextType === "open") {
              setScope("school");
            }
          }}
        >
          <option value="holiday">Hari libur</option>
          <option value="open">Tetap masuk</option>
        </SelectField>
        {type === "holiday" ? (
          <>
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

            <SelectField
              id={`${baseId}-scope`}
              label="Cakupan libur"
              value={scope}
              onChange={(event) => setScope(event.target.value as HolidayScope)}
            >
              <option value="school">Seluruh sekolah</option>
              <option value="grade">Tingkat kelas</option>
              <option value="class">Kelas tertentu</option>
            </SelectField>

            {scope === "grade" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium leading-none text-foreground">
                  Tingkat kelas
                </legend>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {SCHOOL_GRADES.map((grade) => (
                    <CheckboxField
                      key={grade}
                      id={`${baseId}-grade-${grade}`}
                      label={SCHOOL_GRADE_LABELS[grade]}
                      checked={selectedGrades.includes(grade)}
                      onCheckedChange={(checked) => toggleGrade(grade, checked)}
                    />
                  ))}
                </div>
              </fieldset>
            ) : null}

            {scope === "class" ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium leading-none text-foreground">Kelas</legend>
                {classesQuery.isPending ? (
                  <FieldSkeleton />
                ) : classesQuery.isError ? (
                  <Notice
                    kind="error"
                    title="Daftar kelas gagal dimuat"
                    retry={{
                      busy: classesQuery.isFetching,
                      onClick: () => void classesQuery.refetch(),
                    }}
                  >
                    {classesQuery.error.message}
                  </Notice>
                ) : classList.length === 0 ? (
                  <p className="type-help text-muted-foreground">Belum ada kelas terdaftar.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 sm:grid-cols-3">
                    {classList.map((classItem) => (
                      <CheckboxField
                        key={classItem.id}
                        id={`${baseId}-class-${classItem.id}`}
                        label={classItem.name}
                        checked={selectedClassIds.includes(classItem.id)}
                        onCheckedChange={(checked) => toggleClassId(classItem.id, checked)}
                      />
                    ))}
                  </div>
                )}
              </fieldset>
            ) : null}
          </>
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
  const [activeTab, setActiveTab] = useState<CalendarTab>("holidays");
  const [kindFilter, setKindFilter] = useState<CalendarKindFilter>("all");
  const [scopeFilter, setScopeFilter] = useState<CalendarScopeFilter>("all");
  const [attendanceWarningCount, setAttendanceWarningCount] = useState<number>(0);
  const [importOpen, setImportOpen] = useState(false);
  const [todayOverrideOpen, setTodayOverrideOpen] = useState(false);
  const [weeklyCreateOpen, setWeeklyCreateOpen] = useState(false);
  const [specialCreateOpen, setSpecialCreateOpen] = useState(false);
  const [dialogInitial, setDialogInitial] = useState<SchoolDayDialogInitial | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<GroupedCalendarItem | null>(null);

  const canOverrideToday = canOverrideTodayScheduleByRole(session.user.roles);

  const daysQuery = useQuery({
    queryKey: ["admin", "holidays"],
    queryFn: fetchSchoolDays,
  });

  const invalidateCalendar = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin", "holidays"] }),
      queryClient.invalidateQueries({ queryKey: ["schedule"] }),
      queryClient.invalidateQueries({ queryKey: ["attendance"] }),
      queryClient.invalidateQueries({ queryKey: ["reports"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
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
        scope: "school",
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
    mutationFn: ({ date, group, scopedId }: { date: string; group: boolean; scopedId?: string }) =>
      deleteSchoolDayRequest(date, group, scopedId),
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
  const expandedEntries = useMemo(() => buildDisplayHolidayEntries(allEntries), [allEntries]);
  const holidayTotalCount = expandedEntries.filter((entry) => entry.type === "holiday").length;

  const filteredEntries = useMemo(() => {
    return expandedEntries.filter((entry) => {
      const kindMatch =
        kindFilter === "all"
          ? true
          : kindFilter === "open"
            ? entry.type === "open"
            : entry.type === "holiday" && entry.kind === kindFilter;
      const scopeMatch = scopeFilter === "all" ? true : entry.scope === scopeFilter;
      return kindMatch && scopeMatch;
    });
  }, [expandedEntries, kindFilter, scopeFilter]);

  const monthSections = useMemo(() => buildMonthSections(filteredEntries), [filteredEntries]);

  return (
    <>
      <PageHeader
        title="Kalender sekolah"
        actions={
          <>
            {canOverrideToday ? (
              <Button variant="outline" onClick={() => setTodayOverrideOpen(true)}>
                Ubah jam hari ini
              </Button>
            ) : null}
            {activeTab === "holidays" ? (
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
                      scope: "school",
                      grades: [],
                      classIds: [],
                      editing: false,
                    })
                  }
                >
                  <Add01Icon aria-hidden="true" />
                  Tambah hari libur
                </Button>
              </>
            ) : null}
            {activeTab === "weekly" ? (
              <Button onClick={() => setWeeklyCreateOpen(true)}>
                <Add01Icon aria-hidden="true" />
                Tambah pola mingguan
              </Button>
            ) : null}
            {activeTab === "special" ? (
              <Button onClick={() => setSpecialCreateOpen(true)}>
                <Add01Icon aria-hidden="true" />
                Tambah jadwal khusus
              </Button>
            ) : null}
          </>
        }
      >
        Tahun ajaran {session.school.academicYear}, {holidayTotalCount} hari libur tercatat
      </PageHeader>

      <Tabs
        defaultValue="holidays"
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as CalendarTab)}
      >
        <TabsList aria-label="Bagian kalender sekolah">
          <TabsTrigger value="holidays">Hari libur</TabsTrigger>
          <TabsTrigger value="weekly">Pola jam mingguan</TabsTrigger>
          <TabsTrigger value="special">Jadwal khusus</TabsTrigger>
        </TabsList>

        <TabsContent value="holidays" className="space-y-6 pt-2">
          {attendanceWarningCount > 0 ? (
            <Notice
              kind="warning"
              title={`Ada ${attendanceWarningCount} catatan kehadiran pada tanggal yang diubah`}
            >
              Catatan kehadiran yang sudah tersimpan tetap aman dan tidak dihapus.
            </Notice>
          ) : null}

          <search
            aria-label="Filter kalender sekolah"
            className="grid max-w-xl gap-4 sm:grid-cols-2"
          >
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
            <SelectField
              id={`${baseId}-scope-filter`}
              label="Cakupan libur"
              value={scopeFilter}
              onChange={(event) => setScopeFilter(event.target.value as CalendarScopeFilter)}
            >
              {SCOPE_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.text}
                </option>
              ))}
            </SelectField>
          </search>

          {daysQuery.isPending ? (
            <TableSkeleton columnCount={6} rowCount={6} aria-label="Memuat kalender sekolah" />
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
            kindFilter !== "all" || scopeFilter !== "all" ? (
              <p className="type-body text-muted-foreground">
                Tidak ada hari yang cocok dengan filter ini. Ubah filter jenis atau cakupan untuk
                melihat daftar lainnya.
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
                        <TableHead>Cakupan</TableHead>
                        <TableHead>Tindakan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {section.items.map((item, index) => (
                        <TableRow key={item.id}>
                          <TableCell className="w-12 text-right tabular-nums">
                            {index + 1}
                          </TableCell>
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
                          <TableCell>
                            {item.scope === "school" ? (
                              "Seluruh sekolah"
                            ) : (
                              <Badge variant="secondary">{item.scopeBadgeText}</Badge>
                            )}
                          </TableCell>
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
                                    scope: item.scope,
                                    grades: item.grades,
                                    classIds: item.classIds,
                                    editing: true,
                                  })
                                }
                              >
                                Ubah
                              </Button>
                              {item.type === "holiday" && item.scope === "school" ? (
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
                                    deleteMutation.mutate({
                                      date: item.startDate,
                                      group: false,
                                      scopedId: item.scopedId,
                                    });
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
        </TabsContent>

        <TabsContent value="weekly" className="pt-2">
          {activeTab === "weekly" ? (
            <WeeklySchedulesTab
              createOpen={weeklyCreateOpen}
              onCloseCreate={() => setWeeklyCreateOpen(false)}
            />
          ) : null}
        </TabsContent>

        <TabsContent value="special" className="pt-2">
          {activeTab === "special" ? (
            <SpecialSchedulesTab
              createOpen={specialCreateOpen}
              onCloseCreate={() => setSpecialCreateOpen(false)}
            />
          ) : null}
        </TabsContent>
      </Tabs>

      <SchoolDayDialog
        key={
          dialogInitial
            ? `${dialogInitial.editing}-${dialogInitial.startDate}-${dialogInitial.scope}-${dialogInitial.name}`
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

      <TodayOverrideModal open={todayOverrideOpen} onClose={() => setTodayOverrideOpen(false)} />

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
                  deleteMutation.mutate({
                    date: confirmDelete.startDate,
                    group: true,
                    scopedId: confirmDelete.scopedId,
                  });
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
            Semua {confirmDelete.totalGroupCount} hari dalam kelompok {confirmDelete.name}
            {confirmDelete.scopeBadgeText ? ` (${confirmDelete.scopeBadgeText})` : ""} akan dihapus
            dari kalender sekolah.
          </p>
        ) : null}
      </AppModal>
    </>
  );
}
