import type { AttendanceVisibleClass } from "@shared/attendance";
import {
  type AttendanceReportQuery,
  type AttendanceReportSortField,
  REPORT_MAX_RANGE_DAYS,
} from "@shared/reports";
import type { SortDirection } from "@shared/students";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { SelectField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MePayload } from "@/lib/auth";
import { ReportExportPanel } from "./reports/export-panel";
import { fetchAttendanceReport } from "./reports/fetch-attendance-report";
import { formatReportPeriod, inclusiveDayCount, isDateKey, todayDateKey } from "./reports/format";
import { REPORT_SORT_LABELS, ReportResults } from "./reports/report-results";
import { SemesterRecapTab } from "./reports/semester-recap-tab";

const EMPTY_CLASSES: AttendanceVisibleClass[] = [];
const PAGE_SIZES = ["25", "50", "100"] as const;
type PageSize = (typeof PAGE_SIZES)[number];
type PeriodMode = "single" | "range";
type ReportsTab = "daily" | "semester";

function periodError(
  mode: PeriodMode,
  dateKey: string,
  fromDate: string,
  toDate: string,
): string | null {
  if (mode === "single") {
    if (!isDateKey(dateKey)) {
      return "Pilih tanggal yang benar, lalu muat rekap lagi.";
    }
    return null;
  }
  if (!isDateKey(fromDate) || !isDateKey(toDate)) {
    return "Isi tanggal mulai dan tanggal akhir dengan benar.";
  }
  if (fromDate > toDate) {
    return "Tanggal mulai harus sama atau lebih awal daripada tanggal akhir.";
  }
  if (inclusiveDayCount(fromDate, toDate) > REPORT_MAX_RANGE_DAYS) {
    return `Rentang rekap paling lama ${REPORT_MAX_RANGE_DAYS} hari. Persempit tanggal mulai dan tanggal akhir.`;
  }
  return null;
}

export function ReportsPage({ session }: { session: MePayload }) {
  const baseId = useId();
  const defaultDate = todayDateKey(session.school.timezone);

  const [activeTab, setActiveTab] = useState<ReportsTab>("daily");
  const [periodMode, setPeriodMode] = useState<PeriodMode>("single");
  const [dateKey, setDateKey] = useState(defaultDate);
  const [fromDate, setFromDate] = useState(defaultDate);
  const [toDate, setToDate] = useState(defaultDate);
  const [classFilter, setClassFilter] = useState("all");
  const [sortField, setSortField] = useState<AttendanceReportSortField>("dateKey");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [pageSize, setPageSize] = useState<PageSize>("25");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [sortAnnouncement, setSortAnnouncement] = useState("");

  const currentCursor = cursorStack[cursorStack.length - 1];
  const filterError = periodError(periodMode, dateKey, fromDate, toDate);

  const queryInput = useMemo((): AttendanceReportQuery | null => {
    if (filterError) {
      return null;
    }
    const query: AttendanceReportQuery = {
      sort: sortField,
      dir: sortDir,
      limit: pageSize,
    };
    if (periodMode === "single") {
      query.dateKey = dateKey;
    } else {
      query.fromDate = fromDate;
      query.toDate = toDate;
    }
    if (classFilter !== "all") {
      query.classId = classFilter;
    }
    if (currentCursor) {
      query.cursor = currentCursor;
    }
    return query;
  }, [
    classFilter,
    currentCursor,
    dateKey,
    filterError,
    fromDate,
    pageSize,
    periodMode,
    sortDir,
    sortField,
    toDate,
  ]);

  const reportQuery = useQuery({
    queryKey: ["reports", "attendance", queryInput],
    enabled: activeTab === "daily" && queryInput !== null,
    queryFn: async () => {
      if (!queryInput) {
        throw new Error("Filter tanggal belum lengkap.");
      }
      return fetchAttendanceReport(queryInput);
    },
  });

  const visibleClasses = reportQuery.data?.visibleClasses ?? EMPTY_CLASSES;
  const [rememberedClasses, setRememberedClasses] =
    useState<AttendanceVisibleClass[]>(EMPTY_CLASSES);

  useEffect(() => {
    if (reportQuery.isSuccess && reportQuery.data) {
      setRememberedClasses(reportQuery.data.visibleClasses);
    }
  }, [reportQuery.data, reportQuery.isSuccess]);
  const rows = reportQuery.data?.rows ?? [];
  const nextCursor = reportQuery.data?.nextCursor ?? null;
  const totals = reportQuery.data?.totals;
  const periodLabel = reportQuery.data
    ? formatReportPeriod(reportQuery.data.fromDate, reportQuery.data.toDate)
    : periodMode === "single"
      ? formatReportPeriod(dateKey, dateKey)
      : formatReportPeriod(fromDate, toDate);

  const hasActiveFilters =
    periodMode !== "single" ||
    dateKey !== defaultDate ||
    fromDate !== defaultDate ||
    toDate !== defaultDate ||
    classFilter !== "all";

  const resetPaging = () => {
    setCursorStack([]);
  };

  const applySort = (field: AttendanceReportSortField, direction: SortDirection) => {
    setSortField(field);
    setSortDir(direction);
    resetPaging();
    setSortAnnouncement(
      `Diurutkan menurut ${REPORT_SORT_LABELS[field]}, ${direction === "asc" ? "menaik" : "menurun"}.`,
    );
  };

  const classChoices = reportQuery.isSuccess ? visibleClasses : rememberedClasses;
  const classOptions = useMemo(() => {
    if (classFilter === "all" || classChoices.some((item) => item.classId === classFilter)) {
      return classChoices;
    }
    return [...classChoices, { classId: classFilter, className: "yang dipilih" }];
  }, [classChoices, classFilter]);
  const exportReady = reportQuery.isSuccess && !reportQuery.isFetching;

  const selectedClassName =
    classOptions.find((item) => item.classId === classFilter)?.className ?? classFilter;
  const classLabel = classFilter === "all" ? "Semua kelas" : `Kelas ${selectedClassName}`;

  const dateField = (id: string, label: string, value: string, onValue: (next: string) => void) => (
    <TextField
      id={`${baseId}-${id}`}
      name={id}
      type="date"
      label={label}
      value={value}
      onChange={(event) => {
        onValue(event.target.value);
        resetPaging();
      }}
    />
  );

  const singleClosedDay =
    periodMode === "single"
      ? (reportQuery.data?.closedDays?.find((day) => day.dateKey === dateKey) ??
        reportQuery.data?.closedDays?.[0] ??
        null)
      : null;

  return (
    <>
      <PageHeader title="Rekap kehadiran">
        {activeTab === "daily" ? `${classLabel}, ${periodLabel}` : "Rekap rapor per semester"}
      </PageHeader>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as ReportsTab)}>
        <TabsList aria-label="Jenis rekap kehadiran">
          <TabsTrigger value="daily">Rekap harian dan rentang</TabsTrigger>
          <TabsTrigger value="semester">Rekap rapor semester</TabsTrigger>
        </TabsList>

        <TabsContent value="daily" className="space-y-6 pt-2">
          <search
            aria-label="Filter rekap kehadiran"
            className={
              periodMode === "range"
                ? "grid grid-cols-2 items-end gap-4 lg:grid-cols-6"
                : "grid grid-cols-2 items-end gap-4 lg:grid-cols-5"
            }
          >
            <SelectField
              id={`${baseId}-period`}
              name="period"
              label="Periode"
              value={periodMode}
              onChange={(event) => {
                const nextMode = event.target.value as PeriodMode;
                setPeriodMode(nextMode);
                if (nextMode === "range") {
                  setFromDate(dateKey);
                  setToDate(dateKey);
                } else {
                  setDateKey(fromDate);
                }
                resetPaging();
              }}
            >
              <option value="single">Satu tanggal</option>
              <option value="range">Rentang tanggal</option>
            </SelectField>

            {periodMode === "single" ? (
              dateField("dateKey", "Tanggal", dateKey, setDateKey)
            ) : (
              <>
                {dateField("fromDate", "Tanggal mulai", fromDate, setFromDate)}
                {dateField("toDate", "Tanggal akhir", toDate, setToDate)}
              </>
            )}

            <SelectField
              id={`${baseId}-class`}
              name="classId"
              label="Kelas"
              value={classFilter}
              onChange={(event) => {
                setClassFilter(event.target.value);
                resetPaging();
              }}
            >
              <option value="all">Semua kelas</option>
              {classOptions.map((item) => (
                <option key={item.classId} value={item.classId}>
                  {item.className}
                </option>
              ))}
            </SelectField>

            <SelectField
              id={`${baseId}-limit`}
              name="limit"
              label="Baris per halaman"
              value={pageSize}
              onChange={(event) => {
                setPageSize(event.target.value as PageSize);
                resetPaging();
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </SelectField>

            {hasActiveFilters ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setPeriodMode("single");
                  setDateKey(defaultDate);
                  setFromDate(defaultDate);
                  setToDate(defaultDate);
                  setClassFilter("all");
                  resetPaging();
                }}
              >
                Hapus filter
              </Button>
            ) : null}
          </search>

          {filterError ? <Notice kind="error" title={filterError} /> : null}

          <ReportExportPanel
            session={session}
            periodMode={periodMode}
            dateKey={dateKey}
            fromDate={fromDate}
            toDate={toDate}
            classFilter={classFilter}
            classLabel={classLabel}
            sortField={sortField}
            sortDir={sortDir}
            filterError={filterError}
            exportReady={exportReady}
            closedDay={singleClosedDay}
            scopedClosedReason={reportQuery.data?.scopedClosedReason ?? null}
          />

          <p role="status" className="sr-only">
            {sortAnnouncement}
          </p>

          {reportQuery.isPending && queryInput !== null ? (
            <TableSkeleton columnCount={11} rowCount={6} aria-label="Memuat rekap" />
          ) : null}

          {reportQuery.isError ? (
            <Notice
              kind="error"
              title="Rekap gagal dimuat"
              retry={{ busy: reportQuery.isFetching, onClick: () => void reportQuery.refetch() }}
            >
              {reportQuery.error.message}
            </Notice>
          ) : null}

          {reportQuery.isSuccess && reportQuery.data.todayNotFinalNotice ? (
            <Notice kind="info" title={reportQuery.data.todayNotFinalNotice} />
          ) : null}

          {reportQuery.isSuccess && (reportQuery.data.closedDays?.length ?? 0) > 0 ? (
            <Notice
              kind="info"
              title={`${reportQuery.data.closedDays?.length ?? 0} hari libur tidak dihitung dalam rekap`}
            >
              {(reportQuery.data.closedDays ?? [])
                .slice(0, 6)
                .map((day) => `${formatReportPeriod(day.dateKey, day.dateKey)} (${day.name})`)
                .join(", ")}
              {(reportQuery.data.closedDays?.length ?? 0) > 6
                ? `, dan ${(reportQuery.data.closedDays?.length ?? 0) - 6} hari lainnya.`
                : "."}
            </Notice>
          ) : null}

          {reportQuery.isSuccess && totals ? (
            visibleClasses.length === 0 && rows.length === 0 && classFilter === "all" ? (
              <EmptyState title="Belum ada kelas yang bisa Anda lihat">
                Pilih tanggal lain, atau minta admin memeriksa penugasan kelas Anda.
              </EmptyState>
            ) : (
              <ReportResults
                baseId={baseId}
                rows={rows}
                totals={totals}
                isFinal={reportQuery.data.isFinal}
                pageNumber={cursorStack.length + 1}
                pageSize={Number(pageSize)}
                sortField={sortField}
                sortDir={sortDir}
                hasActiveFilters={hasActiveFilters}
                isFetching={reportQuery.isFetching}
                nextCursor={nextCursor}
                onSort={applySort}
                onPreviousPage={() => setCursorStack((prev) => prev.slice(0, -1))}
                onNextPage={() => {
                  if (nextCursor) {
                    setCursorStack((prev) => [...prev, nextCursor]);
                  }
                }}
              />
            )
          ) : null}
        </TabsContent>

        <TabsContent value="semester" className="pt-2">
          {activeTab === "semester" ? <SemesterRecapTab session={session} /> : null}
        </TabsContent>
      </Tabs>
    </>
  );
}
