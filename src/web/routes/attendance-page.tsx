import Add from "@carbon/icons-react/es/Add";
import DocumentPdf from "@carbon/icons-react/es/DocumentPdf";
import Edit from "@carbon/icons-react/es/Edit";
import {
  Button,
  Checkbox,
  DataTableSkeleton,
  Select,
  SelectItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextInput,
} from "@carbon/react";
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
import type { SortDirection } from "@shared/students";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AttendanceStatus } from "@/components/attendance-status";
import { CursorPagination } from "@/components/cursor-pagination";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { SortHeader } from "@/components/sort-header";
import { toast } from "@/components/toast";
import type { MePayload } from "@/lib/auth";
import { fetchAttendanceList } from "./attendance/api";
import { CorrectionDialog } from "./attendance/correction-dialog";
import {
  formatAttendanceDate,
  formatAttendanceTime,
  todayDateKeyInTimeZone,
} from "./attendance/format";
import { RecordAbsenceDialog, type RecordAbsenceTarget } from "./attendance/record-absence-dialog";
import { downloadClassReportPdf } from "./attendance/run-class-report-export";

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
  absent: "Alfa",
  unrecorded: "Belum ada catatan",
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
  const [absenceTarget, setAbsenceTarget] = useState<RecordAbsenceTarget | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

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

  const pageRows = listQuery.data?.rows ?? EMPTY_ROWS;
  const visibleClasses = listQuery.data?.visibleClasses ?? EMPTY_CLASSES;
  const resolvedDateKey = listQuery.data?.dateKey ?? dateKey;
  const filteredCount = listQuery.data?.filteredCount ?? 0;
  const unrecordedCount = listQuery.data?.unrecordedCount ?? 0;
  const nextCursor = listQuery.data?.nextCursor ?? null;
  const canCorrectAny = listQuery.data?.canCorrectAny ?? false;
  const dayStatus = listQuery.data?.dayStatus;
  const isClosedDay = Boolean(dayStatus && !dayStatus.isSchoolDay);
  const isFutureDay = Boolean(dayStatus?.isFuture);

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
            <div className="min-w-44 py-2">
              <p className="text-foreground">{row.original.studentName}</p>
              <p className="type-help tabular-nums">NISN {row.original.nisn}</p>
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
          cell: ({ row }) => <AttendanceStatus status={recordedStatus(row.original)} />,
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
              onRecordAbsence={(unrecorded) =>
                setAbsenceTarget({ mode: "single", row: unrecorded })
              }
            />
          ),
        }),
      ]),
    [],
  );

  const table = useTable({
    features: attendanceTableFeatures,
    columns,
    data: pageRows,
  });

  // Kolom tindakan hanya tampil bagi staf yang boleh mengoreksi atau mencatat ketidakhadiran.
  const showActionsColumn = canCorrectAny || hasSelectableRows;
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

  const handleDownload = async () => {
    setExportBusy(true);
    try {
      const selectedClass = visibleClasses.find((item) => item.classId === classFilter);
      await downloadClassReportPdf({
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
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "PDF laporan kelas gagal disusun. Coba lagi.",
      );
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Absensi kelas"
        actions={
          <Button
            kind="tertiary"
            renderIcon={DocumentPdf}
            disabled={exportBusy || listQuery.isPending}
            onClick={() => void handleDownload()}
          >
            {exportBusy ? "Menyusun PDF…" : "Unduh PDF"}
          </Button>
        }
      >
        {formatAttendanceDate(resolvedDateKey)}
        {listQuery.isSuccess && !isClosedDay && !isFutureDay && unrecordedCount > 0
          ? `. ${unrecordedCount} dari ${filteredCount} siswa belum ada catatan.`
          : null}
      </PageHeader>

      <search
        aria-label="Filter daftar absensi"
        className="grid grid-cols-2 items-end gap-4 lg:grid-cols-5"
      >
        <TextInput
          id={`${baseId}-date`}
          name="dateKey"
          type="date"
          labelText="Tanggal"
          value={dateKey}
          onChange={(event) => {
            setDateKey(event.target.value || defaultDateKey);
            setCursorStack([]);
            clearSelection();
          }}
        />
        <Select
          id={`${baseId}-class`}
          name="classId"
          labelText="Kelas"
          value={classFilter}
          onChange={(event) => {
            setClassFilter(event.target.value);
            setCursorStack([]);
            clearSelection();
          }}
        >
          <SelectItem value="all" text="Semua kelas" />
          {visibleClasses.map((cls) => (
            <SelectItem key={cls.classId} value={cls.classId} text={cls.className} />
          ))}
        </Select>
        <Select
          id={`${baseId}-status`}
          name="status"
          labelText="Status"
          value={statusFilter}
          onChange={(event) => {
            setStatusFilter(event.target.value as AttendanceListStatusFilter);
            setCursorStack([]);
            clearSelection();
          }}
        >
          {(Object.keys(STATUS_FILTER_LABELS) as AttendanceListStatusFilter[]).map((value) => (
            <SelectItem key={value} value={value} text={STATUS_FILTER_LABELS[value]} />
          ))}
        </Select>
        <Select
          id={`${baseId}-limit`}
          name="limit"
          labelText="Baris per halaman"
          value={pageSize}
          onChange={(event) => {
            setPageSize(event.target.value as "25" | "50" | "100");
            setCursorStack([]);
            clearSelection();
          }}
        >
          <SelectItem value="25" text="25" />
          <SelectItem value="50" text="50" />
          <SelectItem value="100" text="100" />
        </Select>
        {hasActiveFilters ? (
          <Button kind="ghost" onClick={resetFilters}>
            Hapus filter
          </Button>
        ) : null}
      </search>

      <p role="status" className="sr-only">
        {sortAnnouncement}
      </p>

      {listQuery.isPending ? (
        <DataTableSkeleton
          columnCount={6}
          rowCount={8}
          showHeader={false}
          showToolbar={false}
          aria-label="Memuat daftar absensi"
        />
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
          Belum ada siswa yang dihitung belum tercatat pada tanggal ini.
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
            ? "Tidak ada siswa yang dihitung belum tercatat. Hanya catatan yang sudah tersimpan yang ditampilkan."
            : "Tidak ada siswa yang dihitung belum tercatat pada tanggal ini."}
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
                  kind="tertiary"
                  size="md"
                  renderIcon={Add}
                  onClick={() =>
                    setAbsenceTarget({
                      mode: "bulk",
                      dateKey: resolvedDateKey,
                      rows: selectedRows,
                    })
                  }
                >
                  Catat status sekaligus
                </Button>
                <Button kind="ghost" size="md" onClick={clearSelection}>
                  Batal pilih
                </Button>
              </div>
            </section>
          ) : null}

          <div className="space-y-4 md:hidden">
            <Select
              id={`${baseId}-mobile-sort`}
              labelText="Urutkan"
              value={`${sortField}:${sortDir}`}
              onChange={(event) => {
                const option = MOBILE_SORTS.find((item) => item.value === event.target.value);
                if (option) {
                  applySort(option.field, option.direction);
                }
              }}
            >
              {MOBILE_SORTS.map((option) => (
                <SelectItem key={option.value} value={option.value} text={option.text} />
              ))}
            </Select>
            <ul className="divide-y divide-border border-y border-border">
              {pageRows.map((item, index) => (
                <li key={item.id} className="space-y-2 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      {item.kind === "unrecorded" && item.canRecordAbsence ? (
                        <div className="shrink-0 pt-0.5">
                          <Checkbox
                            id={`${baseId}-mobile-pick-${item.studentId}`}
                            labelText={`Pilih ${item.studentName}`}
                            hideLabel
                            checked={selectedIds.has(item.studentId)}
                            onChange={(_event, { checked }) =>
                              toggleStudentSelection(item.studentId, checked)
                            }
                          />
                        </div>
                      ) : null}
                      <div className="min-w-0">
                        <p className="type-item tabular-nums">
                          {rowNumberForIndex(index, currentPage, currentPageSize)}.{" "}
                          {item.studentName}
                        </p>
                        <p className="type-body text-muted-foreground">Kelas {item.className}</p>
                      </div>
                    </div>
                    <div className="type-body flex shrink-0 flex-col items-end">
                      <AttendanceStatus status={recordedStatus(item)} />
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
                    onRecordAbsence={(unrecorded) =>
                      setAbsenceTarget({ mode: "single", row: unrecorded })
                    }
                  />
                </li>
              ))}
            </ul>
          </div>

          <div className="hidden md:block">
            <Table isSortable size="lg" aria-label="Daftar absensi">
              <TableHead>
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id}>
                    {group.headers
                      .filter((header) => showColumn(header.column.id))
                      .map((header) => {
                        if (header.column.id === "pickRow") {
                          return (
                            <TableHeader key={header.id} className="w-12">
                              <Checkbox
                                id={`${baseId}-table-pick-all`}
                                labelText="Pilih semua siswa tanpa catatan di halaman ini"
                                hideLabel
                                checked={allEligibleSelected}
                                indeterminate={someEligibleSelected}
                                onChange={(_event, { checked }) => toggleSelectAll(checked)}
                              />
                            </TableHeader>
                          );
                        }
                        if (header.column.id === "rowNo") {
                          return (
                            <TableHeader key={header.id} className="w-12 text-right">
                              <table.FlexRender header={header} />
                            </TableHeader>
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
                          <TableHeader key={header.id}>
                            <table.FlexRender header={header} />
                          </TableHeader>
                        );
                      })}
                  </TableRow>
                ))}
              </TableHead>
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
                                  labelText={`Pilih ${original.studentName}`}
                                  hideLabel
                                  checked={selectedIds.has(original.studentId)}
                                  onChange={(_event, { checked }) =>
                                    toggleStudentSelection(original.studentId, checked)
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
    </>
  );
}

function recordedStatus(row: AttendanceListRow) {
  return row.kind === "recorded" ? row.status : null;
}

function RecordSource({ row }: { row: AttendanceListRow }) {
  if (row.kind !== "recorded") {
    return null;
  }
  return (
    <>
      <p>
        {ATTENDANCE_SOURCE_LABELS[row.source]} oleh {row.recordedByName}
      </p>
      {row.reason ? <p className="type-help">Alasan: {row.reason}</p> : null}
    </>
  );
}

function RowActionButton({
  row,
  onCorrect,
  onRecordAbsence,
}: {
  row: AttendanceListRow;
  onCorrect: (row: RecordedRow) => void;
  onRecordAbsence: (row: UnrecordedRow) => void;
}) {
  if (row.kind === "recorded" && row.canCorrect) {
    return (
      <Button
        kind="ghost"
        size="md"
        renderIcon={Edit}
        aria-label={`Koreksi catatan ${row.studentName}`}
        onClick={() => onCorrect(row)}
      >
        Koreksi
      </Button>
    );
  }
  if (row.kind === "unrecorded" && row.canRecordAbsence) {
    return (
      <Button
        kind="ghost"
        size="md"
        renderIcon={Add}
        aria-label={`Catat status ${row.studentName}`}
        onClick={() => onRecordAbsence(row)}
      >
        Catat status
      </Button>
    );
  }
  return null;
}
