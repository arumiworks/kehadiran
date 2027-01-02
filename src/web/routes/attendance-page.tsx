import {
  ATTENDANCE_SOURCE_LABELS,
  type AttendanceListRow,
  type AttendanceListSortField,
  type AttendanceListStatusFilter,
  type AttendanceVisibleClass,
} from "@shared/attendance";
import { dateKeyToWeekday } from "@shared/calendar";
import { WEEKDAY_LABELS } from "@shared/domain";
import { rowNumberForIndex } from "@shared/row-numbers";
import { formatTimeDot } from "@shared/schedule";
import type { SortDirection } from "@shared/students";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { AttendanceStatus } from "@/components/attendance-status";
import { CursorPagination } from "@/components/cursor-pagination";
import { SelectField, TextareaField, TextField } from "@/components/form-fields";
import { Add01Icon, Edit02Icon, File02Icon, GoogleSheetIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SortHeader } from "@/components/sort-header";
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
import type { MePayload } from "@/lib/auth";
import { cancelManualArrival, fetchAttendanceList, fetchFlaggedScans } from "./attendance/api";
import { CorrectionDialog } from "./attendance/correction-dialog";
import { FlaggedScansPanel } from "./attendance/flagged-scans-panel";
import {
  formatAttendanceDate,
  formatAttendanceTime,
  todayDateKeyInTimeZone,
} from "./attendance/format";
import { RecordAbsenceDialog, type RecordAbsenceTarget } from "./attendance/record-absence-dialog";
import {
  downloadClassReportPdf,
  downloadClassReportXlsx,
} from "./attendance/run-class-report-export";

const attendanceTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<typeof attendanceTableFeatures, AttendanceListRow>();

const SORTABLE_COLUMN_LABELS: Record<AttendanceListSortField, string> = {
  arrivalTime: "Jam datang",
  studentName: "Nama siswa",
};

const STATUS_FILTER_LABELS: Record<AttendanceListStatusFilter, string> = {
  all: "Semua status",
  present: "Hadir",
  late: "Terlambat",
  excused: "Izin",
  sick: "Sakit",
  dispensasi: "Dispensasi",
  absent: "Alfa",
  unrecorded: "Belum hadir",
};

const MOBILE_SORTS = [
  { value: "studentName:asc", field: "studentName", direction: "asc", text: "Nama, A sampai Z" },
  { value: "studentName:desc", field: "studentName", direction: "desc", text: "Nama, Z sampai A" },
  { value: "arrivalTime:asc", field: "arrivalTime", direction: "asc", text: "Datang paling awal" },
  {
    value: "arrivalTime:desc",
    field: "arrivalTime",
    direction: "desc",
    text: "Datang paling akhir",
  },
] as const;

const EMPTY_ROWS: AttendanceListRow[] = [];
const EMPTY_CLASSES: AttendanceVisibleClass[] = [];

type RecordedRow = Extract<AttendanceListRow, { kind: "recorded" }>;
type UnrecordedRow = Extract<AttendanceListRow, { kind: "unrecorded" }>;

function sortFieldFromColumnId(columnId: string): AttendanceListSortField | null {
  if (columnId === "studentName" || columnId === "arrivalTime") {
    return columnId;
  }
  return null;
}

export interface AttendancePageProps {
  session: MePayload;
  initialDateKey?: string;
  initialClassId?: string;
}

export function AttendancePage({ session, initialDateKey, initialClassId }: AttendancePageProps) {
  const queryClient = useQueryClient();
  const baseId = useId();
  const defaultDateKey = todayDateKeyInTimeZone(session.school.timezone);

  const [dateKey, setDateKey] = useState(initialDateKey || defaultDateKey);
  const [classFilter, setClassFilter] = useState(initialClassId || "all");
  const [statusFilter, setStatusFilter] = useState<AttendanceListStatusFilter>("all");
  const [sortField, setSortField] = useState<AttendanceListSortField>("studentName");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [pageSize, setPageSize] = useState<"25" | "50" | "100">("25");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [sortAnnouncement, setSortAnnouncement] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [correctingRow, setCorrectingRow] = useState<RecordedRow | null>(null);
  const [cancelManualTarget, setCancelManualTarget] = useState<RecordedRow | null>(null);
  const [cancelManualReason, setCancelManualReason] = useState("");
  const [cancelManualError, setCancelManualError] = useState<string | null>(null);
  const [absenceTarget, setAbsenceTarget] = useState<RecordAbsenceTarget | null>(null);
  const [exportBusy, setExportBusy] = useState<"xlsx" | "pdf" | null>(null);

  const prevInitialDateKey = useRef(initialDateKey);
  useEffect(() => {
    if (prevInitialDateKey.current === initialDateKey) {
      return;
    }
    prevInitialDateKey.current = initialDateKey;
    setDateKey(initialDateKey || defaultDateKey);
    setCursorStack([]);
    setSelectedIds(new Set());
  }, [defaultDateKey, initialDateKey]);

  const prevInitialClassId = useRef(initialClassId);
  useEffect(() => {
    if (prevInitialClassId.current === initialClassId) {
      return;
    }
    prevInitialClassId.current = initialClassId;
    setClassFilter(initialClassId || "all");
    setCursorStack([]);
    setSelectedIds(new Set());
  }, [initialClassId]);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const queryDateKey = dateKey || defaultDateKey;
  const hasCorrectionRole =
    session.user.roles.includes("admin") ||
    session.user.roles.includes("counselor") ||
    session.user.roles.includes("homeroom_teacher");

  const listQuery = useQuery({
    queryKey: [
      "attendance",
      "list",
      {
        dateKey: queryDateKey,
        classId: classFilter,
        status: statusFilter,
        sort: sortField,
        dir: sortDir,
        limit: pageSize,
        cursor: currentCursor ?? null,
      },
    ],
    queryFn: () =>
      fetchAttendanceList({
        dateKey: queryDateKey,
        ...(classFilter !== "all" ? { classId: classFilter } : {}),
        status: statusFilter,
        sort: sortField,
        dir: sortDir,
        limit: pageSize,
        ...(currentCursor ? { cursor: currentCursor } : {}),
      }),
  });

  const flaggedScansQuery = useQuery({
    queryKey: ["attendance", "flagged-scans", queryDateKey],
    queryFn: () => fetchFlaggedScans(queryDateKey),
    enabled: hasCorrectionRole,
  });

  const cancelManualMutation = useMutation({
    mutationFn: async (input: { row: RecordedRow; reason: string }) =>
      cancelManualArrival({
        dateKey: input.row.dateKey,
        studentId: input.row.studentId,
        reason: input.reason,
      }),
    onSuccess: async (_result, input) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      toast.success(`Input manual ${input.row.studentName} dibatalkan.`);
      setCancelManualTarget(null);
      setCancelManualReason("");
      setCancelManualError(null);
    },
    onError: (error) => {
      setCancelManualError(error.message);
    },
  });

  const pageRows = listQuery.data?.rows ?? EMPTY_ROWS;
  const visibleClasses = listQuery.data?.visibleClasses ?? EMPTY_CLASSES;
  const resolvedDateKey = listQuery.data?.dateKey ?? dateKey;
  const filteredCount = listQuery.data?.filteredCount ?? 0;
  const unrecordedCount = listQuery.data?.unrecordedCount ?? 0;
  const nextCursor = listQuery.data?.nextCursor ?? null;
  const canCorrectAny = listQuery.data?.canCorrectAny ?? false;
  const dayStatus = listQuery.data?.dayStatus;
  const isFinal = Boolean(listQuery.data?.isFinal);
  const closeScanTime = listQuery.data?.closeScanTime;
  const isClosedDay = Boolean(dayStatus && !dayStatus.isSchoolDay);
  const isFutureDay = Boolean(dayStatus?.isFuture);
  const pendingFlaggedScans = flaggedScansQuery.data?.items ?? [];

  useEffect(() => {
    if (classFilter === "all" || visibleClasses.length === 0) {
      return;
    }
    if (!visibleClasses.some((cls) => cls.classId === classFilter)) {
      setClassFilter("all");
      setCursorStack([]);
      setSelectedIds(new Set());
    }
  }, [classFilter, visibleClasses]);

  const eligibleUnrecordedRows = useMemo(
    () =>
      pageRows.filter(
        (row): row is UnrecordedRow => row.kind === "unrecorded" && Boolean(row.canRecordAbsence),
      ),
    [pageRows],
  );
  const hasSelectableRows = eligibleUnrecordedRows.length > 0;
  const hasManualCancelAction = pageRows.some(
    (row) => row.kind === "recorded" && Boolean(row.canCancelManual),
  );
  const selectedRows = useMemo(
    () => eligibleUnrecordedRows.filter((row) => selectedIds.has(row.studentId)),
    [eligibleUnrecordedRows, selectedIds],
  );
  const allEligibleSelected =
    hasSelectableRows && selectedRows.length === eligibleUnrecordedRows.length;
  const someEligibleSelected =
    selectedRows.length > 0 && selectedRows.length < eligibleUnrecordedRows.length;

  const clearSelection = () => setSelectedIds(new Set());

  const toggleStudentSelection = (studentId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(studentId);
      } else {
        next.delete(studentId);
      }
      return next;
    });
  };

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(eligibleUnrecordedRows.map((row) => row.studentId)));
    } else {
      clearSelection();
    }
  };

  const hasActiveFilters =
    queryDateKey !== defaultDateKey || classFilter !== "all" || statusFilter !== "all";

  const applySort = (field: AttendanceListSortField, direction: SortDirection) => {
    setSortField(field);
    setSortDir(direction);
    setCursorStack([]);
    clearSelection();
    setSortAnnouncement(
      `Diurutkan menurut ${SORTABLE_COLUMN_LABELS[field]}, ${direction === "asc" ? "menaik" : "menurun"}.`,
    );
  };

  const handleSortToggle = (field: AttendanceListSortField) => {
    applySort(field, sortField === field && sortDir === "asc" ? "desc" : "asc");
  };

  const resetFilters = () => {
    setDateKey(defaultDateKey);
    setClassFilter("all");
    setStatusFilter("all");
    setCursorStack([]);
    clearSelection();
  };

  const currentPage = cursorStack.length + 1;
  const currentPageSize = Number(pageSize);

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "pickRow",
          header: "Pilih",
        }),
        columnHelper.display({
          id: "rowNo",
          header: "No.",
        }),
        columnHelper.accessor("studentName", {
          id: "studentName",
          header: "Nama siswa",
          cell: ({ row }) => (
            <div className="min-w-44">
              <Link
                to="/reports/students/$studentId"
                params={{ studentId: row.original.studentId }}
                search={{ from: "attendance" }}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {row.original.studentName}
              </Link>
              <p className="type-help text-muted-foreground tabular-nums">
                NISN {row.original.nisn}
              </p>
            </div>
          ),
        }),
        columnHelper.accessor("className", {
          id: "className",
          header: "Kelas",
          cell: ({ row }) => row.original.className,
        }),
        columnHelper.display({
          id: "status",
          header: "Status",
          cell: ({ row }) => (
            <AttendanceStatus
              status={recordedStatus(row.original)}
              pendingLabel={pendingLabelForRow(row.original, isFinal)}
            />
          ),
        }),
        columnHelper.accessor("arrivalTime", {
          id: "arrivalTime",
          header: "Jam datang",
          cell: ({ row }) => (
            <span className="tabular-nums">
              {row.original.arrivalTime ? formatAttendanceTime(row.original.arrivalTime) : ""}
            </span>
          ),
        }),
        columnHelper.display({
          id: "source",
          header: "Dicatat",
          cell: ({ row }) => <RecordSource row={row.original} />,
        }),
        columnHelper.display({
          id: "actions",
          header: "Tindakan",
          cell: ({ row }) => (
            <RowActionButton
              row={row.original}
              onCorrect={setCorrectingRow}
              onCancelManual={(target) => {
                setCancelManualTarget(target);
                setCancelManualReason("");
                setCancelManualError(null);
              }}
              onRecordAbsence={(unrecorded) =>
                setAbsenceTarget({ mode: "single", row: unrecorded })
              }
            />
          ),
        }),
      ]),
    [isFinal],
  );

  const table = useTable({
    features: attendanceTableFeatures,
    columns,
    data: pageRows,
  });

  // Kolom tindakan hanya tampil bagi staf yang boleh mengoreksi, membatalkan manual, atau mencatat Alfa.
  const showActionsColumn = canCorrectAny || hasSelectableRows || hasManualCancelAction;
  const showColumn = (columnId: string) => {
    if (columnId === "pickRow") {
      return hasSelectableRows;
    }
    if (columnId === "actions") {
      return showActionsColumn;
    }
    return true;
  };

  const emptyMessage = (() => {
    if (visibleClasses.length === 0 && listQuery.isSuccess) {
      return "Tidak ada kelas yang bisa Anda buka pada tanggal ini. Pilih tanggal lain, atau minta admin memeriksa penugasan kelas Anda.";
    }
    if (hasActiveFilters) {
      return "Tidak ada siswa yang cocok. Ubah atau hapus filter.";
    }
    return "Belum ada siswa pada tanggal ini.";
  })();

  const handleDownload = async (kind: "xlsx" | "pdf") => {
    setExportBusy(kind);
    try {
      const selectedClass = visibleClasses.find((item) => item.classId === classFilter);
      const exportOptions = {
        session,
        dateKey: queryDateKey,
        classId: classFilter === "all" ? null : classFilter,
        classLabel:
          classFilter === "all"
            ? "Semua kelas"
            : `Kelas ${selectedClass?.className ?? classFilter}`,
        status: statusFilter,
        sort: sortField,
        dir: sortDir,
      };
      if (kind === "xlsx") {
        await downloadClassReportXlsx(exportOptions);
      } else {
        await downloadClassReportPdf(exportOptions);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : kind === "xlsx"
            ? "Excel laporan kelas gagal disusun. Coba lagi."
            : "PDF laporan kelas gagal disusun. Coba lagi.",
      );
    } finally {
      setExportBusy(null);
    }
  };

  const handleCancelManualSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelManualTarget) {
      return;
    }
    const trimmed = cancelManualReason.trim();
    if (trimmed.length < 5) {
      setCancelManualError("Alasan pembatalan wajib diisi minimal 5 karakter.");
      return;
    }
    setCancelManualError(null);
    cancelManualMutation.mutate({ row: cancelManualTarget, reason: trimmed });
  };

  const cancelManualFormId = `${baseId}-cancel-manual-form`;
  const cancelManualReasonId = `${baseId}-cancel-manual-reason`;

  return (
    <>
      <PageHeader
        title="Absensi kelas"
        actions={
          <>
            <Button
              variant="outline"
              disabled={exportBusy !== null || listQuery.isPending}
              onClick={() => void handleDownload("xlsx")}
            >
              <GoogleSheetIcon aria-hidden="true" />
              {exportBusy === "xlsx" ? "Menyusun Excel…" : "Unduh Excel"}
            </Button>
            <Button
              variant="outline"
              disabled={exportBusy !== null || listQuery.isPending}
              onClick={() => void handleDownload("pdf")}
            >
              <File02Icon aria-hidden="true" />
              {exportBusy === "pdf" ? "Menyusun PDF…" : "Unduh PDF"}
            </Button>
          </>
        }
      >
        {formatAttendanceDate(resolvedDateKey)}
        {listQuery.isSuccess && !isClosedDay && !isFutureDay && unrecordedCount > 0
          ? `. ${unrecordedCount} dari ${filteredCount} siswa belum hadir.`
          : null}
        {listQuery.isSuccess && !isClosedDay && !isFutureDay && closeScanTime
          ? isFinal
            ? ` Sesi masuk ditutup pukul ${formatTimeDot(closeScanTime)}.`
            : ` Sebelum sesi masuk ditutup pukul ${formatTimeDot(closeScanTime)}, siswa tanpa catatan ditampilkan sebagai Belum hadir.`
          : null}
      </PageHeader>

      <search
        aria-label="Filter daftar absensi"
        className="grid grid-cols-2 items-end gap-4 lg:grid-cols-5"
      >
        <TextField
          id={`${baseId}-date`}
          name="dateKey"
          type="date"
          label="Tanggal"
          value={dateKey}
          onChange={(event) => {
            setDateKey(event.target.value || defaultDateKey);
            setCursorStack([]);
            clearSelection();
          }}
        />
        <SelectField
          id={`${baseId}-class`}
          name="classId"
          label="Kelas"
          value={classFilter}
          onChange={(event) => {
            setClassFilter(event.target.value);
            setCursorStack([]);
            clearSelection();
          }}
        >
          <option value="all">Semua kelas</option>
          {visibleClasses.map((cls) => (
            <option key={cls.classId} value={cls.classId}>
              {cls.className}
            </option>
          ))}
        </SelectField>
        <SelectField
          id={`${baseId}-status`}
          name="status"
          label="Status"
          value={statusFilter}
          onChange={(event) => {
            setStatusFilter(event.target.value as AttendanceListStatusFilter);
            setCursorStack([]);
            clearSelection();
          }}
        >
          {(Object.keys(STATUS_FILTER_LABELS) as AttendanceListStatusFilter[]).map((value) => (
            <option key={value} value={value}>
              {STATUS_FILTER_LABELS[value]}
            </option>
          ))}
        </SelectField>
        <SelectField
          id={`${baseId}-limit`}
          name="limit"
          label="Baris per halaman"
          value={pageSize}
          onChange={(event) => {
            setPageSize(event.target.value as "25" | "50" | "100");
            setCursorStack([]);
            clearSelection();
          }}
        >
          <option value="25">25</option>
          <option value="50">50</option>
          <option value="100">100</option>
        </SelectField>
        {hasActiveFilters ? (
          <Button variant="ghost" className="justify-self-start" onClick={resetFilters}>
            Hapus filter
          </Button>
        ) : null}
      </search>

      {hasCorrectionRole && pendingFlaggedScans.length > 0 ? (
        <FlaggedScansPanel items={pendingFlaggedScans} />
      ) : null}

      <p role="status" className="sr-only">
        {sortAnnouncement}
      </p>

      {listQuery.isPending ? (
        <TableSkeleton columnCount={6} rowCount={8} aria-label="Memuat daftar absensi" />
      ) : null}

      {listQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar absensi gagal dimuat"
          retry={{ busy: listQuery.isFetching, onClick: () => void listQuery.refetch() }}
        >
          {listQuery.error.message}
        </Notice>
      ) : null}

      {listQuery.isSuccess && isFutureDay ? (
        <Notice kind="info" title="Tanggal ini belum tiba">
          Belum ada siswa yang dihitung belum hadir pada tanggal ini.
        </Notice>
      ) : null}

      {listQuery.isSuccess && !isFutureDay && isClosedDay ? (
        <Notice
          kind="info"
          title={
            dayStatus?.holidayName
              ? `Hari libur: ${dayStatus.holidayName}`
              : `Hari ${WEEKDAY_LABELS[dateKeyToWeekday(resolvedDateKey)]} bukan hari sekolah`
          }
        >
          {pageRows.length > 0
            ? "Tidak ada siswa yang dihitung belum hadir. Hanya catatan yang sudah tersimpan yang ditampilkan."
            : "Tidak ada siswa yang dihitung belum hadir pada tanggal ini."}
        </Notice>
      ) : null}

      {listQuery.isSuccess && pageRows.length === 0 && !isClosedDay && !isFutureDay ? (
        <p className="type-body max-w-[65ch] py-8 text-muted-foreground">{emptyMessage}</p>
      ) : null}

      {listQuery.isSuccess && pageRows.length > 0 ? (
        <section aria-label="Daftar absensi" className="space-y-4">
          {selectedRows.length > 0 ? (
            <section
              aria-label="Tindakan untuk siswa terpilih"
              className="flex flex-wrap items-center justify-between gap-3 border-y border-border bg-surface px-4 py-3"
            >
              <p className="type-body tabular-nums">{selectedRows.length} siswa dipilih</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    setAbsenceTarget({
                      mode: "bulk",
                      dateKey: resolvedDateKey,
                      rows: selectedRows,
                    })
                  }
                >
                  <Add01Icon aria-hidden="true" />
                  Catat Alfa sekaligus
                </Button>
                <Button variant="ghost" onClick={clearSelection}>
                  Batal pilih
                </Button>
              </div>
            </section>
          ) : null}

          <div className="space-y-4 md:hidden">
            <SelectField
              id={`${baseId}-mobile-sort`}
              label="Urutkan"
              value={`${sortField}:${sortDir}`}
              onChange={(event) => {
                const option = MOBILE_SORTS.find((item) => item.value === event.target.value);
                if (option) {
                  applySort(option.field, option.direction);
                }
              }}
            >
              {MOBILE_SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.text}
                </option>
              ))}
            </SelectField>
            <ul className="divide-y divide-border border-y border-border">
              {pageRows.map((item, index) => (
                <li key={item.id} className="space-y-2 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      {item.kind === "unrecorded" && item.canRecordAbsence ? (
                        <div className="shrink-0 pt-0.5">
                          <Checkbox
                            id={`${baseId}-mobile-pick-${item.studentId}`}
                            aria-label={`Pilih ${item.studentName}`}
                            checked={selectedIds.has(item.studentId)}
                            onCheckedChange={(checked) =>
                              toggleStudentSelection(item.studentId, checked === true)
                            }
                          />
                        </div>
                      ) : null}
                      <div className="min-w-0">
                        <p className="type-item tabular-nums">
                          {rowNumberForIndex(index, currentPage, currentPageSize)}.{" "}
                          <Link
                            to="/reports/students/$studentId"
                            params={{ studentId: item.studentId }}
                            search={{ from: "attendance" }}
                            className="text-foreground underline-offset-4 hover:underline"
                          >
                            {item.studentName}
                          </Link>
                        </p>
                        <p className="type-body text-muted-foreground">Kelas {item.className}</p>
                      </div>
                    </div>
                    <div className="type-body flex shrink-0 flex-col items-end">
                      <AttendanceStatus
                        status={recordedStatus(item)}
                        pendingLabel={pendingLabelForRow(item, isFinal)}
                      />
                      {item.arrivalTime ? (
                        <span className="tabular-nums">
                          {formatAttendanceTime(item.arrivalTime)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="type-body text-muted-foreground">
                    <RecordSource row={item} />
                  </div>
                  <RowActionButton
                    row={item}
                    onCorrect={setCorrectingRow}
                    onCancelManual={(target) => {
                      setCancelManualTarget(target);
                      setCancelManualReason("");
                      setCancelManualError(null);
                    }}
                    onRecordAbsence={(unrecorded) =>
                      setAbsenceTarget({ mode: "single", row: unrecorded })
                    }
                  />
                </li>
              ))}
            </ul>
          </div>

          <div className="hidden md:block">
            <Table aria-label="Daftar absensi" wrapperClassName="border-y border-border">
              <TableHeader>
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id}>
                    {group.headers
                      .filter((header) => showColumn(header.column.id))
                      .map((header) => {
                        if (header.column.id === "pickRow") {
                          return (
                            <TableHead key={header.id} className="w-12">
                              <Checkbox
                                id={`${baseId}-table-pick-all`}
                                aria-label="Pilih semua siswa belum hadir di halaman ini"
                                checked={allEligibleSelected}
                                indeterminate={someEligibleSelected}
                                onCheckedChange={(checked) => toggleSelectAll(checked === true)}
                              />
                            </TableHead>
                          );
                        }
                        if (header.column.id === "rowNo") {
                          return (
                            <TableHead key={header.id} className="w-12 text-right">
                              <table.FlexRender header={header} />
                            </TableHead>
                          );
                        }
                        const field = sortFieldFromColumnId(header.column.id);
                        return field ? (
                          <SortHeader
                            key={header.id}
                            label={SORTABLE_COLUMN_LABELS[field]}
                            active={sortField === field}
                            direction={sortDir}
                            onToggle={() => handleSortToggle(field)}
                          >
                            <table.FlexRender header={header} />
                          </SortHeader>
                        ) : (
                          <TableHead key={header.id}>
                            <table.FlexRender header={header} />
                          </TableHead>
                        );
                      })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row, visibleIndex) => (
                  <TableRow key={row.id}>
                    {row
                      .getAllCells()
                      .filter((cell) => showColumn(cell.column.id))
                      .map((cell) => {
                        if (cell.column.id === "pickRow") {
                          const original = row.original;
                          return (
                            <TableCell key={cell.id} className="w-12">
                              {original.kind === "unrecorded" && original.canRecordAbsence ? (
                                <Checkbox
                                  id={`${baseId}-table-pick-${original.studentId}`}
                                  aria-label={`Pilih ${original.studentName}`}
                                  checked={selectedIds.has(original.studentId)}
                                  onCheckedChange={(checked) =>
                                    toggleStudentSelection(original.studentId, checked === true)
                                  }
                                />
                              ) : null}
                            </TableCell>
                          );
                        }
                        if (cell.column.id === "rowNo") {
                          return (
                            <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                              {rowNumberForIndex(visibleIndex, currentPage, currentPageSize)}
                            </TableCell>
                          );
                        }
                        return (
                          <TableCell key={cell.id}>
                            <table.FlexRender cell={cell} />
                          </TableCell>
                        );
                      })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <CursorPagination
            page={cursorStack.length + 1}
            hasNext={nextCursor !== null}
            busy={listQuery.isFetching}
            onPrevious={() => {
              setCursorStack((prev) => prev.slice(0, -1));
              clearSelection();
            }}
            onNext={() => {
              if (nextCursor) {
                setCursorStack((prev) => [...prev, nextCursor]);
                clearSelection();
              }
            }}
          />
        </section>
      ) : null}

      <CorrectionDialog row={correctingRow} onClose={() => setCorrectingRow(null)} />
      <RecordAbsenceDialog
        target={absenceTarget}
        onClose={() => setAbsenceTarget(null)}
        onSuccess={clearSelection}
      />

      <AppModal
        open={cancelManualTarget !== null}
        title="Batalkan input manual"
        locked={cancelManualMutation.isPending}
        onClose={() => {
          if (cancelManualMutation.isPending) {
            return;
          }
          setCancelManualTarget(null);
          setCancelManualReason("");
          setCancelManualError(null);
        }}
        footer={
          <>
            <Button
              variant="outline"
              disabled={cancelManualMutation.isPending}
              onClick={() => {
                setCancelManualTarget(null);
                setCancelManualReason("");
                setCancelManualError(null);
              }}
            >
              Kembali
            </Button>
            <Button
              type="submit"
              form={cancelManualFormId}
              disabled={cancelManualMutation.isPending}
            >
              {cancelManualMutation.isPending ? "Membatalkan…" : "Konfirmasi batal"}
            </Button>
          </>
        }
      >
        {cancelManualTarget ? (
          <form
            id={cancelManualFormId}
            className="space-y-4"
            noValidate
            onSubmit={handleCancelManualSubmit}
          >
            <p className="type-body">
              Anda akan membatalkan input manual untuk{" "}
              <span className="font-semibold">{cancelManualTarget.studentName}</span> (kelas{" "}
              {cancelManualTarget.className}). Riwayat pembatalan tetap tersimpan.
            </p>
            {cancelManualError ? <Notice kind="error" title={cancelManualError} /> : null}
            <TextareaField
              id={cancelManualReasonId}
              label="Alasan pembatalan"
              helperText="Wajib diisi minimal 5 karakter (maksimal 255 karakter)"
              rows={3}
              maxLength={255}
              disabled={cancelManualMutation.isPending}
              value={cancelManualReason}
              onChange={(event) => setCancelManualReason(event.target.value)}
            />
          </form>
        ) : null}
      </AppModal>
    </>
  );
}

function recordedStatus(row: AttendanceListRow) {
  return row.kind === "recorded" ? row.status : null;
}

function pendingLabelForRow(row: AttendanceListRow, isFinal: boolean): string | undefined {
  if (row.kind !== "unrecorded") {
    return undefined;
  }
  if (row.pendingState === "belum_hadir" || !isFinal) {
    return "Belum hadir";
  }
  return undefined;
}

function RecordSource({ row }: { row: AttendanceListRow }) {
  if (row.kind !== "recorded") {
    return null;
  }
  return (
    <div className="space-y-1">
      <p>
        {ATTENDANCE_SOURCE_LABELS[row.source]}
        {row.source === "auto_alfa" ? "" : ` oleh ${row.recordedByName}`}
      </p>
      {row.reason ? <p className="type-help text-muted-foreground">Alasan: {row.reason}</p> : null}
      {row.hasLeaveScanConflict ? (
        <p className="type-help text-status-late">
          Perlu diperiksa: ada izin dan scan masuk.{" "}
          <a href="/leaves" className="underline underline-offset-4">
            Buka Izin dan Dispensasi
          </a>
        </p>
      ) : null}
    </div>
  );
}

function RowActionButton({
  row,
  onCorrect,
  onCancelManual,
  onRecordAbsence,
}: {
  row: AttendanceListRow;
  onCorrect: (row: RecordedRow) => void;
  onCancelManual: (row: RecordedRow) => void;
  onRecordAbsence: (row: UnrecordedRow) => void;
}) {
  if (row.kind === "recorded" && (row.canCorrect || row.canCancelManual)) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {row.canCorrect ? (
          <Button
            variant="ghost"
            aria-label={`Koreksi catatan ${row.studentName}`}
            onClick={() => onCorrect(row)}
          >
            <Edit02Icon aria-hidden="true" />
            Koreksi
          </Button>
        ) : null}
        {row.canCancelManual ? (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Batalkan input manual ${row.studentName}`}
            onClick={() => onCancelManual(row)}
          >
            Batalkan manual
          </Button>
        ) : null}
      </div>
    );
  }
  if (row.kind === "unrecorded" && row.canRecordAbsence) {
    return (
      <Button
        variant="ghost"
        aria-label={`Catat Alfa ${row.studentName}`}
        onClick={() => onRecordAbsence(row)}
      >
        <Add01Icon aria-hidden="true" />
        Catat Alfa
      </Button>
    );
  }
  return null;
}
