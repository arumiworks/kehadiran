import { canExportKind } from "@shared/exports";
import { SEMESTER_LABELS, type SemesterKind } from "@shared/reports";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { SelectField } from "@/components/form-fields";
import { File02Icon, GoogleSheetIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MePayload } from "@/lib/auth";
import { fetchSemesterRecap } from "./api";
import { formatCount, formatReportPeriod } from "./format";
import { downloadSemesterRecapPdf, downloadSemesterRecapXlsx } from "./run-report-exports";

function formatPercent(value: number | null): string {
  return value === null ? "-" : `${value}%`;
}

export function SemesterRecapTab({ session }: { session: MePayload }) {
  const baseId = useId();
  const [schoolYearId, setSchoolYearId] = useState<string>("");
  const [semester, setSemester] = useState<SemesterKind | undefined>(undefined);
  const [classId, setClassId] = useState<string>("");
  const [busyKind, setBusyKind] = useState<"xlsx" | "pdf" | null>(null);

  const query = useQuery({
    queryKey: [
      "reports",
      "semester-recap",
      {
        schoolYearId: schoolYearId || null,
        semester: semester ?? null,
        classId: classId || null,
      },
    ],
    queryFn: () =>
      fetchSemesterRecap({
        ...(schoolYearId ? { schoolYearId } : {}),
        ...(semester ? { semester } : {}),
        ...(classId ? { classId } : {}),
      }),
  });

  const data = query.data;

  const roles = session.user.roles;
  const canXlsx = canExportKind(roles, "semester_recap_xlsx");
  const canPdf = canExportKind(roles, "semester_recap_pdf");
  const exportDisabled = !data || query.isFetching || busyKind !== null || data.rows.length === 0;

  const runExport = async (kind: "xlsx" | "pdf") => {
    if (!data) {
      return;
    }
    setBusyKind(kind);
    try {
      if (kind === "xlsx") {
        await downloadSemesterRecapXlsx({ session, data });
      } else {
        await downloadSemesterRecapPdf({ session, data });
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Berkas rekap rapor semester gagal disusun. Coba lagi.",
      );
    } finally {
      setBusyKind(null);
    }
  };

  return (
    <div className="space-y-6">
      <search
        aria-label="Filter rekap rapor semester"
        className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3"
      >
        <SelectField
          id={`${baseId}-school-year`}
          name="schoolYearId"
          label="Tahun ajaran"
          value={schoolYearId || data?.selectedSchoolYearId || ""}
          disabled={!data || data.schoolYears.length === 0}
          onChange={(event) => {
            setSchoolYearId(event.target.value);
            setClassId("");
          }}
        >
          {data && data.schoolYears.length > 0 ? (
            data.schoolYears.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isActive ? " (Aktif)" : ""}
              </option>
            ))
          ) : (
            <option value="">{data?.academicYear ?? "Memuat tahun ajaran"}</option>
          )}
        </SelectField>

        <SelectField
          id={`${baseId}-semester`}
          name="semester"
          label="Semester"
          value={semester ?? data?.semester ?? "odd"}
          onChange={(event) => setSemester(event.target.value as SemesterKind)}
        >
          <option value="odd">{SEMESTER_LABELS.odd}</option>
          <option value="even">{SEMESTER_LABELS.even}</option>
        </SelectField>

        <SelectField
          id={`${baseId}-class`}
          name="classId"
          label="Kelas"
          value={classId || data?.selectedClassId || ""}
          disabled={!data || data.visibleClasses.length === 0}
          onChange={(event) => setClassId(event.target.value)}
        >
          {data && data.visibleClasses.length > 0 ? (
            data.visibleClasses.map((item) => (
              <option key={item.classId} value={item.classId}>
                {item.className}
              </option>
            ))
          ) : (
            <option value="">Tidak ada kelas</option>
          )}
        </SelectField>
      </search>

      {canXlsx || canPdf ? (
        <section aria-label="Unduh rekap rapor semester" className="flex flex-wrap gap-2">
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
        </section>
      ) : null}

      {query.isPending ? (
        <TableSkeleton columnCount={11} rowCount={6} aria-label="Memuat rekap rapor semester" />
      ) : null}

      {query.isError ? (
        <Notice
          kind="error"
          title="Rekap rapor semester gagal dimuat"
          retry={{ busy: query.isFetching, onClick: () => void query.refetch() }}
        >
          {query.error.message}
        </Notice>
      ) : null}

      {data ? (
        <>
          <p className="type-body text-muted-foreground">
            Semester {data.semesterLabel}, tahun ajaran {data.academicYear}, kelas{" "}
            {data.selectedClassName ?? "-"}, {formatReportPeriod(data.fromDate, data.toDate)}.
            {data.closedDaysCount > 0 ? ` ${data.closedDaysCount} hari libur tidak dihitung.` : ""}
          </p>

          {data.ongoingNotice ? <Notice kind="info" title={data.ongoingNotice} /> : null}
          {data.todayNotFinalNotice ? (
            <Notice kind="info" title={data.todayNotFinalNotice} />
          ) : null}

          {data.visibleClasses.length === 0 ? (
            <EmptyState title="Belum ada kelas yang bisa Anda lihat">
              Minta admin memeriksa penugasan kelas Anda.
            </EmptyState>
          ) : data.rows.length === 0 ? (
            <EmptyState title="Belum ada siswa pada kelas ini">
              Pilih kelas atau semester lain untuk melihat rekap rapor.
            </EmptyState>
          ) : (
            <section aria-label="Tabel rekap rapor semester" className="space-y-4">
              <ul className="divide-y divide-border border-y border-border md:hidden">
                {data.rows.map((row, index) => (
                  <li key={row.studentId} className="space-y-2 py-4">
                    <div className="space-y-0.5">
                      <p className="type-item tabular-nums">
                        {index + 1}.{" "}
                        <Link
                          to="/reports/students/$studentId"
                          params={{ studentId: row.studentId }}
                          search={{
                            fromDate: data.fromDate,
                            toDate: data.toDate,
                            from: "reports",
                          }}
                          className="text-foreground underline-offset-4 hover:underline"
                        >
                          {row.studentName}
                        </Link>
                      </p>
                      <p className="type-help text-muted-foreground tabular-nums">
                        NISN {row.nisn}
                        {row.nis ? `, NIS ${row.nis}` : ""}
                      </p>
                    </div>
                    <dl className="type-body grid grid-cols-2 gap-x-8 gap-y-1">
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Sakit</dt>
                        <dd className="tabular-nums">{formatCount(row.sick)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Izin</dt>
                        <dd className="tabular-nums">{formatCount(row.excused)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Alfa</dt>
                        <dd className="tabular-nums">{formatCount(row.absent)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Hari sekolah</dt>
                        <dd className="tabular-nums">{formatCount(row.effectiveSchoolDays)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Dispensasi</dt>
                        <dd className="tabular-nums">{formatCount(row.dispensasi)}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Kehadiran (%)</dt>
                        <dd className="tabular-nums">{formatPercent(row.attendancePercent)}</dd>
                      </div>
                    </dl>
                    {row.note ? (
                      <p className="type-help text-muted-foreground">{row.note}</p>
                    ) : null}
                  </li>
                ))}
                <li className="space-y-2 py-4">
                  <p className="type-item">Jumlah</p>
                  <dl className="type-body grid grid-cols-2 gap-x-8 gap-y-1">
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Sakit</dt>
                      <dd className="tabular-nums">{formatCount(data.totals.sick)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Izin</dt>
                      <dd className="tabular-nums">{formatCount(data.totals.excused)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Alfa</dt>
                      <dd className="tabular-nums">{formatCount(data.totals.absent)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Hari sekolah</dt>
                      <dd className="tabular-nums">
                        {formatCount(data.totals.effectiveSchoolDays)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Dispensasi</dt>
                      <dd className="tabular-nums">{formatCount(data.totals.dispensasi)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">Kehadiran (%)</dt>
                      <dd className="tabular-nums">
                        {formatPercent(data.totals.attendancePercent)}
                      </dd>
                    </div>
                  </dl>
                </li>
              </ul>

              <div className="hidden md:block">
                <Table aria-label="Rekap rapor semester" className="tabular-nums">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-12 text-right">No.</TableHead>
                      <TableHead>NISN</TableHead>
                      <TableHead>NIS</TableHead>
                      <TableHead>Nama</TableHead>
                      <TableHead className="text-right">Sakit</TableHead>
                      <TableHead className="text-right">Izin</TableHead>
                      <TableHead className="text-right">Alfa</TableHead>
                      <TableHead className="text-right whitespace-nowrap">Hari sekolah</TableHead>
                      <TableHead className="text-right">Dispensasi</TableHead>
                      <TableHead className="text-right whitespace-nowrap">Kehadiran (%)</TableHead>
                      <TableHead>Keterangan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((row, index) => (
                      <TableRow key={row.studentId}>
                        <TableCell className="w-12 text-right">{index + 1}</TableCell>
                        <TableCell className="whitespace-nowrap">{row.nisn}</TableCell>
                        <TableCell className="whitespace-nowrap">{row.nis ?? "-"}</TableCell>
                        <TableCell>
                          <Link
                            to="/reports/students/$studentId"
                            params={{ studentId: row.studentId }}
                            search={{
                              fromDate: data.fromDate,
                              toDate: data.toDate,
                              from: "reports",
                            }}
                            className="text-foreground underline-offset-4 hover:underline"
                          >
                            {row.studentName}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right">{formatCount(row.sick)}</TableCell>
                        <TableCell className="text-right">{formatCount(row.excused)}</TableCell>
                        <TableCell className="text-right">{formatCount(row.absent)}</TableCell>
                        <TableCell className="text-right">
                          {formatCount(row.effectiveSchoolDays)}
                        </TableCell>
                        <TableCell className="text-right">{formatCount(row.dispensasi)}</TableCell>
                        <TableCell className="text-right">
                          {formatPercent(row.attendancePercent)}
                        </TableCell>
                        <TableCell>{row.note || "-"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow className="hover:bg-transparent">
                      <th
                        scope="row"
                        colSpan={4}
                        className="px-4 py-3 text-left font-semibold text-foreground"
                      >
                        Jumlah
                      </th>
                      <TableCell className="text-right font-semibold">
                        {formatCount(data.totals.sick)}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatCount(data.totals.excused)}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatCount(data.totals.absent)}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatCount(data.totals.effectiveSchoolDays)}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatCount(data.totals.dispensasi)}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatPercent(data.totals.attendancePercent)}
                      </TableCell>
                      <TableCell />
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
