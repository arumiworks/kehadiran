import DocumentPdf from "@carbon/icons-react/es/DocumentPdf";
import Edit from "@carbon/icons-react/es/Edit";
import {
  Button,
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
import { useEffect, useId, useMemo, useState } from "react";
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

function sortFieldFromColumnId(columnId: string): AttendanceListSortField | null {
  if (columnId === "studentName" || columnId === "arrivalTime") {
    return columnId;
  }
  return null;
}

export function AttendancePage({ session }: { session: MePayload }) {
  const baseId = useId();
  const defaultDateKey = todayDateKeyInTimeZone(session.school.timezone);

  const [dateKey, setDateKey] = useState(defaultDateKey);
  const [classFilter, setClassFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<AttendanceListStatusFilter>("all");
  const [sortField, setSortField] = useState<AttendanceListSortField>("studentName");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [pageSize, setPageSize] = useState<"25" | "50" | "100">("25");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [sortAnnouncement, setSortAnnouncement] = useState("");
  const [correctingRow, setCorrectingRow] = useState<Extract<
    AttendanceListRow,
    { kind: "recorded" }
  > | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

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
    }
  }, [classFilter, visibleClasses]);

  const hasActiveFilters =
    queryDateKey !== defaultDateKey || classFilter !== "all" || statusFilter !== "all";

  const applySort = (field: AttendanceListSortField, direction: SortDirection) => {
    setSortField(field);
    setSortDir(direction);
    setCursorStack([]);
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
  };

  const currentPage = cursorStack.length + 1;
  const currentPageSize = Number(pageSize);

  const columns = useMemo(
    () =>
      columnHelper.columns([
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
          cell: ({ row }) => <CorrectButton row={row.original} onCorrect={setCorrectingRow} />,
        }),
      ]),
    [],
  );

  const table = useTable({
    features: attendanceTableFeatures,
    columns,
    data: pageRows,
  });
  // Kolom tindakan hanya tampil bagi staf yang boleh mengoreksi.
  const showColumn = (columnId: string) => columnId !== "actions" || canCorrectAny;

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
                    <div className="min-w-0">
                      <p className="type-item tabular-nums">
                        {rowNumberForIndex(index, currentPage, currentPageSize)}. {item.studentName}
                      </p>
                      <p className="type-body text-muted-foreground">Kelas {item.className}</p>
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
                  <CorrectButton row={item} onCorrect={setCorrectingRow} />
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
                      .map((cell) =>
                        cell.column.id === "rowNo" ? (
                          <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                            {rowNumberForIndex(visibleIndex, currentPage, currentPageSize)}
                          </TableCell>
                        ) : (
                          <TableCell key={cell.id}>
                            <table.FlexRender cell={cell} />
                          </TableCell>
                        ),
                      )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <CursorPagination
            page={cursorStack.length + 1}
            hasNext={nextCursor !== null}
            busy={listQuery.isFetching}
            onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
            onNext={() => {
              if (nextCursor) {
                setCursorStack((prev) => [...prev, nextCursor]);
              }
            }}
          />
        </section>
      ) : null}

      <CorrectionDialog row={correctingRow} onClose={() => setCorrectingRow(null)} />
    </>
  );
}

type RecordedRow = Extract<AttendanceListRow, { kind: "recorded" }>;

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

function CorrectButton({
  row,
  onCorrect,
}: {
  row: AttendanceListRow;
  onCorrect: (row: RecordedRow) => void;
}) {
  if (row.kind !== "recorded" || !row.canCorrect) {
    return null;
  }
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
