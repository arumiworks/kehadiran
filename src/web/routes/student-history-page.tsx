import { ATTENDANCE_SOURCE_LABELS } from "@shared/attendance";
import { WEEKDAY_LABELS } from "@shared/domain";
import { canExportKind } from "@shared/exports";
import { STUDENT_HISTORY_MAX_RANGE_DAYS } from "@shared/reports";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { AttendanceStatus } from "@/components/attendance-status";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { TextField } from "@/components/form-fields";
import { ArrowLeft02RoundIcon, File02Icon, GoogleSheetIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { toast } from "@/components/toast";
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
import type { MePayload } from "@/lib/auth";
import { formatAttendanceTime } from "./attendance/format";
import { fetchStudentHistory } from "./reports/api";
import { formatCount, formatReportDate, inclusiveDayCount, isDateKey } from "./reports/format";
import {
  downloadStudentHistoryPdf,
  downloadStudentHistoryXlsx,
} from "./reports/run-report-exports";

export interface StudentHistoryPageProps {
  session: MePayload;
  studentId: string;
  initialFromDate?: string;
  initialToDate?: string;
  from?: "reports" | "attendance" | "students";
}

function rangeError(fromDate: string, toDate: string): string | null {
  if (!fromDate && !toDate) {
    return null;
  }
  if (!isDateKey(fromDate) || !isDateKey(toDate)) {
    return "Isi tanggal mulai dan tanggal akhir dengan benar.";
  }
  if (fromDate > toDate) {
    return "Tanggal mulai harus sama atau lebih awal daripada tanggal akhir.";
  }
  if (inclusiveDayCount(fromDate, toDate) > STUDENT_HISTORY_MAX_RANGE_DAYS) {
    return `Rentang riwayat paling lama ${STUDENT_HISTORY_MAX_RANGE_DAYS} hari. Persempit tanggal mulai dan tanggal akhir.`;
  }
  return null;
}

function formatPercent(value: number | null): string {
  return value === null ? "-" : `${value}%`;
}

export function StudentHistoryPage({
  session,
  studentId,
  initialFromDate,
  initialToDate,
  from = "reports",
}: StudentHistoryPageProps) {
  const baseId = useId();
  const [fromDate, setFromDate] = useState(initialFromDate ?? "");
  const [toDate, setToDate] = useState(initialToDate ?? "");
  const [busyKind, setBusyKind] = useState<"xlsx" | "pdf" | null>(null);

  const filterError = rangeError(fromDate, toDate);
  const queryEnabled = Boolean(studentId) && filterError === null;

  const historyQuery = useQuery({
    queryKey: [
      "reports",
      "student-history",
      studentId,
      { fromDate: fromDate || null, toDate: toDate || null },
    ],
    enabled: queryEnabled,
    queryFn: () =>
      fetchStudentHistory(studentId, {
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
      }),
  });

  const data = historyQuery.data;

  const roles = session.user.roles;
  const canXlsx = canExportKind(roles, "student_history_xlsx");
  const canPdf = canExportKind(roles, "student_history_pdf");
  const exportDisabled =
    !data || Boolean(filterError) || historyQuery.isFetching || busyKind !== null;

  const runExport = async (kind: "xlsx" | "pdf") => {
    if (!data) {
      return;
    }
    setBusyKind(kind);
    try {
      if (kind === "xlsx") {
        await downloadStudentHistoryXlsx({ session, data });
      } else {
        await downloadStudentHistoryPdf({ session, data });
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Berkas riwayat kehadiran siswa gagal disusun. Coba lagi.",
      );
    } finally {
      setBusyKind(null);
    }
  };

  const backTarget =
    from === "attendance"
      ? { to: "/attendance" as const, label: "Kembali ke absensi kelas" }
      : from === "students"
        ? { to: "/students" as const, label: "Kembali ke data siswa" }
        : { to: "/reports" as const, label: "Kembali ke rekap kehadiran" };

  const showBelumHadir = Boolean(data && (!data.isFinal || data.totals.belumHadir > 0));

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ms-2 w-fit">
        <Link to={backTarget.to}>
          <ArrowLeft02RoundIcon aria-hidden="true" />
          {backTarget.label}
        </Link>
      </Button>

      <PageHeader
        title={data ? data.student.name : "Riwayat kehadiran siswa"}
        actions={
          canXlsx || canPdf ? (
            <>
              {canXlsx ? (
                <Button
                  variant="outline"
                  disabled={exportDisabled}
                  onClick={() => void runExport("xlsx")}
                >
                  <GoogleSheetIcon aria-hidden="true" />
                  {busyKind === "xlsx" ? "Menyusun Excel…" : "Unduh Excel"}
                </Button>
              ) : null}
              {canPdf ? (
                <Button
                  variant="outline"
                  disabled={exportDisabled}
                  onClick={() => void runExport("pdf")}
                >
                  <File02Icon aria-hidden="true" />
                  {busyKind === "pdf" ? "Menyusun PDF…" : "Unduh PDF"}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        {data ? (
          <>
            NISN {data.student.nisn}
            {data.student.nis ? `, NIS ${data.student.nis}` : ""}
            {`, Kelas ${data.student.className}`}
            {data.student.active ? "" : " (Nonaktif)"}
          </>
        ) : (
          "Rincian harian kehadiran, izin, dan koreksi siswa."
        )}
      </PageHeader>

      <search
        aria-label="Filter riwayat kehadiran siswa"
        className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:max-w-lg"
      >
        <TextField
          id={`${baseId}-from`}
          name="fromDate"
          type="date"
          label="Tanggal mulai"
          value={fromDate || data?.fromDate || ""}
          onChange={(event) => {
            const next = event.target.value;
            setFromDate(next);
            if (!toDate && data?.toDate) {
              setToDate(data.toDate);
            }
          }}
        />
        <TextField
          id={`${baseId}-to`}
          name="toDate"
          type="date"
          label="Tanggal akhir"
          value={toDate || data?.toDate || ""}
          onChange={(event) => {
            const next = event.target.value;
            setToDate(next);
            if (!fromDate && data?.fromDate) {
              setFromDate(data.fromDate);
            }
          }}
        />
      </search>

      {filterError ? <Notice kind="error" title={filterError} /> : null}

      {historyQuery.isPending && queryEnabled ? (
        <TableSkeleton columnCount={10} rowCount={8} aria-label="Memuat riwayat kehadiran siswa" />
      ) : null}

      {historyQuery.isError ? (
        <Notice
          kind="error"
          title="Riwayat kehadiran siswa gagal dimuat"
          retry={{ busy: historyQuery.isFetching, onClick: () => void historyQuery.refetch() }}
        >
          {historyQuery.error.message}
        </Notice>
      ) : null}

      {data ? (
        <>
          {data.todayNotFinalNotice ? (
            <Notice kind="info" title={data.todayNotFinalNotice} />
          ) : null}

          {data.closedDays.length > 0 ? (
            <Notice
              kind="info"
              title={`${data.closedDays.length} hari libur tidak dihitung dalam riwayat`}
            >
              {data.closedDays
                .slice(0, 6)
                .map((day) => `${formatReportDate(day.dateKey)} (${day.name})`)
                .join(", ")}
              {data.closedDays.length > 6
                ? `, dan ${data.closedDays.length - 6} hari lainnya.`
                : "."}
            </Notice>
          ) : null}

          <section aria-label="Ringkasan periode" className="border-y border-border py-4">
            <Facts
              items={[
                { label: "Hari sekolah", value: formatCount(data.totals.effectiveSchoolDays) },
                { label: "Hadir", value: formatCount(data.totals.present) },
                { label: "Terlambat", value: formatCount(data.totals.late) },
                { label: "Dispensasi", value: formatCount(data.totals.dispensasi) },
                { label: "Izin", value: formatCount(data.totals.excused) },
                { label: "Sakit", value: formatCount(data.totals.sick) },
                { label: "Alfa", value: formatCount(data.totals.absent) },
                ...(showBelumHadir
                  ? [{ label: "Belum hadir", value: formatCount(data.totals.belumHadir) }]
                  : []),
                { label: "Kehadiran (%)", value: formatPercent(data.totals.attendancePercent) },
              ]}
            />
          </section>

          {data.rows.length === 0 ? (
            <EmptyState title="Belum ada hari sekolah pada rentang ini">
              Perluas tanggal mulai atau tanggal akhir untuk melihat riwayat siswa.
            </EmptyState>
          ) : (
            <section aria-label="Daftar harian riwayat siswa" className="space-y-4">
              <ul className="divide-y divide-border border-y border-border md:hidden">
                {data.rows.map((row) => (
                  <li key={row.dateKey} className="space-y-2 py-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="type-item">
                          {WEEKDAY_LABELS[row.weekday]}, {formatReportDate(row.dateKey)}
                        </p>
                        <p className="type-help text-muted-foreground">Kelas {row.className}</p>
                      </div>
                      <div className="type-body flex shrink-0 flex-col items-end gap-0.5">
                        <AttendanceStatus
                          status={row.status === "belum_hadir" ? null : row.status}
                          pendingLabel="Belum hadir"
                        />
                        <span className="tabular-nums text-muted-foreground">
                          {row.arrivalTime ? formatAttendanceTime(row.arrivalTime) : "-"}
                        </span>
                      </div>
                    </div>
                    <p className="type-help text-muted-foreground">
                      Sumber:{" "}
                      {row.source === "belum_hadir"
                        ? "Belum hadir"
                        : ATTENDANCE_SOURCE_LABELS[row.source]}
                    </p>
                    {row.leaveSummary ? (
                      <p className="type-body text-foreground">{row.leaveSummary}</p>
                    ) : null}
                    {row.correctionSummary ? (
                      <p className="type-body text-muted-foreground">{row.correctionSummary}</p>
                    ) : null}
                    {row.hasLeaveScanConflict ? (
                      <p className="type-body font-medium text-status-late">
                        Perlu diperiksa: ada izin dan scan masuk.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>

              <div className="hidden md:block">
                <Table aria-label="Riwayat kehadiran siswa" className="tabular-nums">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-12 text-right">No.</TableHead>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Hari</TableHead>
                      <TableHead>Kelas</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Jam masuk</TableHead>
                      <TableHead>Sumber</TableHead>
                      <TableHead>Izin/Sakit/Dispensasi</TableHead>
                      <TableHead>Koreksi</TableHead>
                      <TableHead>Perlu diperiksa</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((row, index) => (
                      <TableRow key={row.dateKey}>
                        <TableCell className="w-12 text-right">{index + 1}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatReportDate(row.dateKey)}
                        </TableCell>
                        <TableCell>{WEEKDAY_LABELS[row.weekday]}</TableCell>
                        <TableCell>{row.className}</TableCell>
                        <TableCell>
                          <AttendanceStatus
                            status={row.status === "belum_hadir" ? null : row.status}
                            pendingLabel="Belum hadir"
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {row.arrivalTime ? formatAttendanceTime(row.arrivalTime) : "-"}
                        </TableCell>
                        <TableCell>
                          {row.source === "belum_hadir"
                            ? "Belum hadir"
                            : ATTENDANCE_SOURCE_LABELS[row.source]}
                        </TableCell>
                        <TableCell>{row.leaveSummary ?? "-"}</TableCell>
                        <TableCell>{row.correctionSummary ?? "-"}</TableCell>
                        <TableCell>
                          {row.hasLeaveScanConflict ? (
                            <span className="font-medium text-status-late">
                              Perlu diperiksa: ada izin dan scan masuk.
                            </span>
                          ) : (
                            "-"
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
