import {
  type AttendanceReportRow,
  type AttendanceReportSortField,
  type AttendanceReportTotals,
  computeAbsenceTotal,
  computeAttendancePercent,
} from "@shared/reports";
import { rowNumberForIndex } from "@shared/row-numbers";
import type { SortDirection } from "@shared/students";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useMemo } from "react";
import { CursorPagination } from "@/components/cursor-pagination";
import { SelectField } from "@/components/form-fields";
import { SortHeader } from "@/components/sort-header";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount, formatReportDate } from "./format";

const reportTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<typeof reportTableFeatures, AttendanceReportRow>();

export const REPORT_SORT_LABELS: Record<AttendanceReportSortField, string> = {
  dateKey: "Tanggal",
  className: "Kelas",
  present: "Hadir",
  late: "Terlambat",
  excused: "Izin",
  sick: "Sakit",
  dispensasi: "Dispensasi",
  absent: "Alfa",
  unrecorded: "Belum hadir",
};

const SORT_FIELDS = Object.keys(REPORT_SORT_LABELS) as AttendanceReportSortField[];
const BASE_COUNT_FIELDS = ["present", "late", "excused", "sick", "dispensasi", "absent"] as const;

type MetricCountField = (typeof BASE_COUNT_FIELDS)[number] | "unrecorded";

function getMetricValue(source: AttendanceReportTotals, field: MetricCountField): number {
  if (field === "dispensasi") {
    return source.dispensasi ?? 0;
  }
  if (field === "unrecorded") {
    return source.belumHadir ?? source.unrecorded;
  }
  return source[field];
}

function getDerivedAbsences(source: AttendanceReportTotals): number {
  return source.absences ?? computeAbsenceTotal(source);
}

function getDerivedPercent(source: AttendanceReportTotals): number | null {
  if (source.attendancePercent !== undefined) {
    return source.attendancePercent;
  }
  const dispensasi = source.dispensasi ?? 0;
  const effective =
    source.effectiveSchoolStudents ??
    source.present + source.late + source.excused + source.sick + dispensasi + source.absent;
  return computeAttendancePercent(
    { present: source.present, late: source.late, dispensasi },
    effective,
  );
}

function formatPercent(value: number | null): string {
  return value === null ? "-" : `${value}%`;
}

function CountList({
  counts,
  showBelumHadir,
}: {
  counts: AttendanceReportTotals;
  showBelumHadir: boolean;
}) {
  const fields: MetricCountField[] = showBelumHadir
    ? [...BASE_COUNT_FIELDS, "unrecorded"]
    : [...BASE_COUNT_FIELDS];

  return (
    <dl className="type-body grid grid-cols-2 gap-x-8 gap-y-1">
      {fields.map((field) => (
        <div key={field} className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{REPORT_SORT_LABELS[field]}</dt>
          <dd className="tabular-nums">{formatCount(getMetricValue(counts, field))}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-4">
        <dt className="text-muted-foreground">Ketidakhadiran</dt>
        <dd className="tabular-nums">{formatCount(getDerivedAbsences(counts))}</dd>
      </div>
      <div className="flex justify-between gap-4">
        <dt className="text-muted-foreground">Kehadiran (%)</dt>
        <dd className="tabular-nums">{formatPercent(getDerivedPercent(counts))}</dd>
      </div>
    </dl>
  );
}

interface ReportResultsProps {
  baseId: string;
  rows: AttendanceReportRow[];
  totals: AttendanceReportTotals;
  isFinal?: boolean;
  pageNumber: number;
  pageSize: number;
  sortField: AttendanceReportSortField;
  sortDir: SortDirection;
  hasActiveFilters: boolean;
  isFetching: boolean;
  nextCursor: string | null;
  onSort: (field: AttendanceReportSortField, direction: SortDirection) => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
}

export function ReportResults({
  baseId,
  rows,
  totals,
  isFinal,
  pageNumber,
  pageSize,
  sortField,
  sortDir,
  hasActiveFilters,
  isFetching,
  nextCursor,
  onSort,
  onPreviousPage,
  onNextPage,
}: ReportResultsProps) {
  const showBelumHadir =
    isFinal === false ||
    getMetricValue(totals, "unrecorded") > 0 ||
    rows.some((row) => getMetricValue(row, "unrecorded") > 0);

  const countFields: MetricCountField[] = useMemo(
    () => (showBelumHadir ? [...BASE_COUNT_FIELDS, "unrecorded"] : [...BASE_COUNT_FIELDS]),
    [showBelumHadir],
  );

  const mobileSortFields = useMemo(
    () => (showBelumHadir ? SORT_FIELDS : SORT_FIELDS.filter((field) => field !== "unrecorded")),
    [showBelumHadir],
  );

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "rowNo",
          header: "No.",
        }),
        columnHelper.accessor("dateKey", {
          id: "dateKey",
          header: REPORT_SORT_LABELS.dateKey,
          cell: ({ row }) => (
            <span className="whitespace-nowrap">{formatReportDate(row.original.dateKey)}</span>
          ),
        }),
        columnHelper.accessor("className", {
          id: "className",
          header: REPORT_SORT_LABELS.className,
          cell: ({ row }) => row.original.className,
        }),
        ...countFields.map((field) =>
          columnHelper.display({
            id: field,
            header: REPORT_SORT_LABELS[field],
            cell: ({ row }) => formatCount(getMetricValue(row.original, field)),
          }),
        ),
        columnHelper.display({
          id: "absences",
          header: "Ketidakhadiran",
          cell: ({ row }) => formatCount(getDerivedAbsences(row.original)),
        }),
        columnHelper.display({
          id: "attendancePercent",
          header: "Kehadiran (%)",
          cell: ({ row }) => formatPercent(getDerivedPercent(row.original)),
        }),
      ]),
    [countFields],
  );

  const table = useTable({
    features: reportTableFeatures,
    columns,
    data: rows,
  });

  if (rows.length === 0) {
    return (
      <p className="type-body max-w-[65ch] py-8 text-muted-foreground">
        {hasActiveFilters
          ? "Tidak ada rekap yang cocok. Ubah atau hapus filter."
          : "Belum ada rekap pada tanggal ini."}
      </p>
    );
  }

  return (
    <section aria-label="Rekap per kelas" className="space-y-4">
      <div className="space-y-4 md:hidden">
        <div className="grid grid-cols-2 gap-4">
          <SelectField
            id={`${baseId}-mobile-sort`}
            label="Urutkan"
            value={sortField}
            onChange={(event) => onSort(event.target.value as AttendanceReportSortField, sortDir)}
          >
            {mobileSortFields.map((field) => (
              <option key={field} value={field}>
                {REPORT_SORT_LABELS[field]}
              </option>
            ))}
          </SelectField>
          <SelectField
            id={`${baseId}-mobile-dir`}
            label="Arah"
            value={sortDir}
            onChange={(event) => onSort(sortField, event.target.value as SortDirection)}
          >
            <option value="asc">Menaik</option>
            <option value="desc">Menurun</option>
          </SelectField>
        </div>
        <ul className="divide-y divide-border border-y border-border">
          {rows.map((row, index) => (
            <li key={`${row.dateKey}:${row.classId}`} className="space-y-2 py-4">
              <p className="type-item tabular-nums">
                {rowNumberForIndex(index, pageNumber, pageSize)}. Kelas {row.className},{" "}
                {formatReportDate(row.dateKey)}
              </p>
              <CountList counts={row} showBelumHadir={showBelumHadir} />
            </li>
          ))}
          <li className="space-y-2 py-4">
            <p className="type-item">Jumlah</p>
            <CountList counts={totals} showBelumHadir={showBelumHadir} />
          </li>
        </ul>
      </div>

      <div className="hidden md:block">
        <Table aria-label="Rekap per kelas" className="tabular-nums">
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  const id = header.column.id;
                  if (id === "rowNo") {
                    return (
                      <TableHead key={header.id} className="w-12 text-right">
                        <table.FlexRender header={header} />
                      </TableHead>
                    );
                  }
                  if (id === "absences" || id === "attendancePercent") {
                    return (
                      <TableHead key={header.id} className="text-right whitespace-nowrap">
                        <table.FlexRender header={header} />
                      </TableHead>
                    );
                  }
                  const field = id as AttendanceReportSortField;
                  const active = sortField === field;
                  return (
                    <SortHeader
                      key={header.id}
                      label={REPORT_SORT_LABELS[field]}
                      active={active}
                      direction={sortDir}
                      onToggle={() => onSort(field, active && sortDir === "asc" ? "desc" : "asc")}
                    >
                      <table.FlexRender header={header} />
                    </SortHeader>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row, visibleIndex) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => {
                  const id = cell.column.id;
                  if (id === "rowNo") {
                    return (
                      <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                        {rowNumberForIndex(visibleIndex, pageNumber, pageSize)}
                      </TableCell>
                    );
                  }
                  if (id === "absences" || id === "attendancePercent") {
                    return (
                      <TableCell key={cell.id} className="text-right tabular-nums">
                        <table.FlexRender cell={cell} />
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
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              <th
                scope="row"
                colSpan={3}
                className="px-4 py-3 text-left font-semibold text-foreground"
              >
                Jumlah
              </th>
              {countFields.map((field) => (
                <TableCell key={field} className="font-semibold">
                  {formatCount(getMetricValue(totals, field))}
                </TableCell>
              ))}
              <TableCell className="text-right font-semibold">
                {formatCount(getDerivedAbsences(totals))}
              </TableCell>
              <TableCell className="text-right font-semibold">
                {formatPercent(getDerivedPercent(totals))}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      <CursorPagination
        page={pageNumber}
        hasNext={nextCursor !== null}
        busy={isFetching}
        onPrevious={onPreviousPage}
        onNext={onNextPage}
      />
    </section>
  );
}
