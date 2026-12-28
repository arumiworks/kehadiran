import type {
  AttendanceReportRow,
  AttendanceReportSortField,
  AttendanceReportTotals,
} from "@shared/reports";
import { rowNumberForIndex } from "@shared/row-numbers";
import type { SortDirection } from "@shared/students";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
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
  absent: "Alfa",
  unrecorded: "Belum ada catatan",
};

const SORT_FIELDS = Object.keys(REPORT_SORT_LABELS) as AttendanceReportSortField[];
const COUNT_FIELDS = ["present", "late", "excused", "sick", "absent", "unrecorded"] as const;

const columns = columnHelper.columns([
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
  ...COUNT_FIELDS.map((field) =>
    columnHelper.accessor(field, {
      id: field,
      header: REPORT_SORT_LABELS[field],
      cell: ({ row }) => formatCount(row.original[field]),
    }),
  ),
]);

function CountList({ counts }: { counts: AttendanceReportTotals }) {
  return (
    <dl className="type-body grid grid-cols-2 gap-x-8 gap-y-1">
      {COUNT_FIELDS.map((field) => (
        <div key={field} className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{REPORT_SORT_LABELS[field]}</dt>
          <dd className="tabular-nums">{formatCount(counts[field])}</dd>
        </div>
      ))}
    </dl>
  );
}

interface ReportResultsProps {
  baseId: string;
  rows: AttendanceReportRow[];
  totals: AttendanceReportTotals;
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
            {SORT_FIELDS.map((field) => (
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
              <CountList counts={row} />
            </li>
          ))}
          <li className="space-y-2 py-4">
            <p className="type-item">Jumlah</p>
            <CountList counts={totals} />
          </li>
        </ul>
      </div>

      <div className="hidden md:block">
        <Table aria-label="Rekap per kelas" className="tabular-nums">
          <TableHeader>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  if (header.column.id === "rowNo") {
                    return (
                      <TableHead key={header.id} className="w-12 text-right">
                        <table.FlexRender header={header} />
                      </TableHead>
                    );
                  }
                  const field = header.column.id as AttendanceReportSortField;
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
                {row.getAllCells().map((cell) =>
                  cell.column.id === "rowNo" ? (
                    <TableCell key={cell.id} className="w-12 text-right tabular-nums">
                      {rowNumberForIndex(visibleIndex, pageNumber, pageSize)}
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
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              <th
                scope="row"
                colSpan={3}
                className="px-4 py-3 text-left font-semibold text-foreground"
              >
                Jumlah
              </th>
              {COUNT_FIELDS.map((field) => (
                <TableCell key={field} className="font-semibold">
                  {formatCount(totals[field])}
                </TableCell>
              ))}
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
