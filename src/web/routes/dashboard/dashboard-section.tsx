import { WEEKDAY_LABELS } from "@shared/domain";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useId, useState } from "react";
import { Facts } from "@/components/facts";
import { SelectField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MePayload } from "@/lib/auth";
import { fetchDashboard } from "./api";

const LazyClassStackedBarChart = lazy(() =>
  import("./dashboard-charts").then((mod) => ({ default: mod.ClassStackedBarChart })),
);
const LazyAttendanceTrendLineChart = lazy(() =>
  import("./dashboard-charts").then((mod) => ({ default: mod.AttendanceTrendLineChart })),
);
const LazyArrivalHistogramChart = lazy(() =>
  import("./dashboard-charts").then((mod) => ({ default: mod.ArrivalHistogramChart })),
);

const PERCENT_FORMATTER = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

function formatPercentId(value: number): string {
  return PERCENT_FORMATTER.format(value);
}

function attendanceClassHref(dateKey: string, classId: string): string {
  const params = new URLSearchParams({ dateKey, classId });
  return `/attendance?${params.toString()}`;
}

function ChartFallback() {
  return <Skeleton className="h-56 w-full" />;
}

function NoRecordsNotice() {
  return (
    <p className="type-body text-muted-foreground">
      Belum ada catatan kehadiran untuk ditampilkan.
    </p>
  );
}

interface DashboardSectionProps {
  session: MePayload;
}

export function DashboardSection({ session }: DashboardSectionProps) {
  const baseId = useId();
  const router = useRouter();
  const [selectedClassId, setSelectedClassId] = useState("");
  const [showClassTable, setShowClassTable] = useState(false);
  const [showTrendTable, setShowTrendTable] = useState(false);
  const [showArrivalTable, setShowArrivalTable] = useState(false);

  const dashboardQuery = useQuery({
    queryKey: ["dashboard", session.user.uid, selectedClassId],
    queryFn: () => fetchDashboard(selectedClassId || undefined),
  });

  const handleOpenClassAttendance = useCallback(
    (classId: string) => {
      const todayDateKey = dashboardQuery.data?.todayDateKey;
      if (!todayDateKey) {
        return;
      }
      router.history.push(attendanceClassHref(todayDateKey, classId));
    },
    [dashboardQuery.data?.todayDateKey, router],
  );

  if (dashboardQuery.isPending) {
    return (
      <section aria-label="Ringkasan kehadiran" aria-busy="true" className="space-y-6">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </section>
    );
  }

  if (dashboardQuery.isError) {
    return (
      <Notice
        kind="error"
        title="Ringkasan kehadiran belum bisa dimuat"
        retry={{
          busy: dashboardQuery.isFetching,
          onClick: () => void dashboardQuery.refetch(),
        }}
      >
        {dashboardQuery.error.message}
      </Notice>
    );
  }

  const data = dashboardQuery.data;
  const isDutyOnly = data.scope === "duty";
  const thresholdLabel = data.lateThresholdTime.replace(":", ".");
  const closedTitle = data.holidayName
    ? `Hari libur: ${data.holidayName}`
    : `Hari ${WEEKDAY_LABELS[data.todayWeekday]} bukan hari efektif sekolah`;

  return (
    <div className="space-y-10">
      {data.scope === "school" && data.visibleClasses.length > 0 ? (
        <div className="max-w-xs">
          <SelectField
            id={`${baseId}-class-filter`}
            label="Filter kelas"
            value={selectedClassId}
            onChange={(event) => setSelectedClassId(event.target.value)}
          >
            <option value="">Semua kelas</option>
            {data.visibleClasses.map((cls) => (
              <option key={cls.classId} value={cls.classId}>
                {cls.className}
              </option>
            ))}
          </SelectField>
        </div>
      ) : null}

      {!data.isSchoolDay ? (
        <Notice kind="info" title={closedTitle}>
          {isDutyOnly
            ? "Ringkasan kedatangan hari ini disembunyikan karena tidak ada kegiatan sekolah."
            : "Ringkasan hari ini disembunyikan karena tidak ada kegiatan sekolah. Grafik tren 30 hari sekolah tetap ditampilkan di bawah."}
        </Notice>
      ) : (
        <>
          {data.todayNotFinalNotice ? (
            <Notice kind="info" title={data.todayNotFinalNotice}>
              Siswa tanpa catatan sebelum jam tutup scan ditampilkan sebagai Belum hadir.
            </Notice>
          ) : null}

          <section aria-labelledby={`${baseId}-q1`} className="space-y-4">
            <h2 id={`${baseId}-q1`} className="type-section">
              Sudah berapa yang datang hari ini?
            </h2>
            {!data.hasAnyRecords && data.today.activeStudents === 0 ? (
              <NoRecordsNotice />
            ) : (
              <div className="space-y-4 border-b border-border pb-6">
                <div className="space-y-1">
                  <p className="text-4xl font-semibold tabular-nums tracking-tight text-foreground">
                    {data.today.attendanceCount ?? data.today.arrivedCount} dari{" "}
                    {data.today.effectiveSchoolStudents ?? data.today.activeStudents} siswa hadir
                  </p>
                  <p className="type-body tabular-nums text-muted-foreground">
                    {data.today.attendancePercent !== undefined &&
                    data.today.attendancePercent !== null
                      ? `${data.today.attendancePercent}% hadir, terlambat, atau dispensasi`
                      : `${formatPercentId(data.today.arrivedPercent)}% hadir atau terlambat`}
                  </p>
                </div>
                <Facts
                  items={[
                    { label: "Terlambat", value: String(data.today.late) },
                    { label: "Dispensasi", value: String(data.today.dispensasi ?? 0) },
                    {
                      label: "Belum hadir",
                      value: String(data.today.belumHadir ?? data.today.unrecorded),
                    },
                  ]}
                />
              </div>
            )}
          </section>

          {!isDutyOnly ? (
            <section aria-labelledby={`${baseId}-q2`} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id={`${baseId}-q2`} className="type-section">
                  Bagaimana tiap kelas hari ini?
                </h2>
                {data.hasAnyRecords && data.classesToday.length > 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowClassTable((prev) => !prev)}
                  >
                    {showClassTable ? "Lihat sebagai grafik" : "Lihat sebagai tabel"}
                  </Button>
                ) : null}
              </div>

              {!data.hasAnyRecords || data.classesToday.length === 0 ? (
                <NoRecordsNotice />
              ) : showClassTable ? (
                <Table aria-label="Ringkasan kehadiran per kelas hari ini">
                  <TableHeader>
                    <TableRow>
                      <TableHead>No.</TableHead>
                      <TableHead>Kelas</TableHead>
                      <TableHead>Hadir</TableHead>
                      <TableHead>Terlambat</TableHead>
                      <TableHead>Dispensasi</TableHead>
                      <TableHead>Izin</TableHead>
                      <TableHead>Sakit</TableHead>
                      <TableHead>Alfa</TableHead>
                      <TableHead>Belum hadir</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.classesToday.map((cls, index) => {
                      const href = attendanceClassHref(data.todayDateKey, cls.classId);
                      return (
                        <TableRow key={cls.classId}>
                          <TableCell className="tabular-nums">{index + 1}</TableCell>
                          <TableCell>
                            <a
                              href={href}
                              className="underline underline-offset-4 hover:text-muted-foreground"
                              onClick={(event) => {
                                if (
                                  !event.metaKey &&
                                  !event.ctrlKey &&
                                  !event.shiftKey &&
                                  !event.altKey
                                ) {
                                  event.preventDefault();
                                  router.history.push(href);
                                }
                              }}
                            >
                              {cls.className}
                            </a>
                          </TableCell>
                          <TableCell className="tabular-nums">{cls.present}</TableCell>
                          <TableCell className="tabular-nums">{cls.late}</TableCell>
                          <TableCell className="tabular-nums">{cls.dispensasi ?? 0}</TableCell>
                          <TableCell className="tabular-nums">{cls.excused}</TableCell>
                          <TableCell className="tabular-nums">{cls.sick}</TableCell>
                          <TableCell className="tabular-nums">{cls.absent}</TableCell>
                          <TableCell className="tabular-nums">
                            {cls.belumHadir ?? cls.unrecorded}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <Suspense fallback={<ChartFallback />}>
                  <LazyClassStackedBarChart
                    classes={data.classesToday}
                    onSelectClass={handleOpenClassAttendance}
                  />
                </Suspense>
              )}
            </section>
          ) : null}
        </>
      )}

      {!isDutyOnly ? (
        <section aria-labelledby={`${baseId}-q3`} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={`${baseId}-q3`} className="type-section">
              Apakah kehadiran membaik?
            </h2>
            {!data.trendUnavailable && data.hasAnyRecords && data.trend30Days.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => setShowTrendTable((prev) => !prev)}>
                {showTrendTable ? "Lihat sebagai grafik" : "Lihat sebagai tabel"}
              </Button>
            ) : null}
          </div>

          {data.trendUnavailable ? (
            <p className="type-body text-muted-foreground">
              Tren 30 hari belum bisa dimuat. Angka hari ini tetap berlaku.
            </p>
          ) : (
            <>
              {data.trendPendingDays && data.trendPendingDays > 0 ? (
                <p className="type-body text-muted-foreground">
                  Data {data.trendPendingDays} hari sekolah sebelumnya masih disiapkan dan akan
                  muncul bertahap.
                </p>
              ) : null}

              {!data.hasAnyRecords || data.trend30Days.length === 0 ? (
                <NoRecordsNotice />
              ) : (
                <div className="space-y-2">
                  {showTrendTable ? (
                    <Table aria-label="Tren kehadiran 30 hari sekolah terakhir">
                      <TableHeader>
                        <TableRow>
                          <TableHead>No.</TableHead>
                          <TableHead>Tanggal</TableHead>
                          <TableHead>Hadir dan dispensasi</TableHead>
                          <TableHead>Hari siswa</TableHead>
                          <TableHead>Persentase kehadiran</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.trend30Days.map((point, index) => (
                          <TableRow key={point.dateKey}>
                            <TableCell className="tabular-nums">{index + 1}</TableCell>
                            <TableCell>{point.label}</TableCell>
                            <TableCell className="tabular-nums">
                              {point.attendanceCount ?? point.arrivedCount}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {point.effectiveSchoolStudents ?? point.activeStudents}
                            </TableCell>
                            <TableCell className="tabular-nums">
                              {point.attendancePercent !== undefined
                                ? point.attendancePercent === null
                                  ? "-"
                                  : `${point.attendancePercent}%`
                                : `${formatPercentId(point.arrivedPercent)}%`}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <Suspense fallback={<ChartFallback />}>
                      <LazyAttendanceTrendLineChart points={data.trend30Days} />
                    </Suspense>
                  )}
                  <p className="type-help text-muted-foreground">
                    Persentase kehadiran = (Hadir + Terlambat + Dispensasi) dibagi siswa pada hari
                    sekolah efektif. Hari libur tidak dihitung.
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      ) : null}

      {data.isSchoolDay ? (
        <section aria-labelledby={`${baseId}-q4`} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={`${baseId}-q4`} className="type-section">
              Kapan siswa datang?
            </h2>
            {data.hasAnyRecords && data.arrivalHistogram.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowArrivalTable((prev) => !prev)}
              >
                {showArrivalTable ? "Lihat sebagai grafik" : "Lihat sebagai tabel"}
              </Button>
            ) : null}
          </div>

          {!data.hasAnyRecords || data.arrivalHistogram.length === 0 ? (
            <NoRecordsNotice />
          ) : (
            <div className="space-y-2">
              {showArrivalTable ? (
                <Table aria-label="Waktu kedatangan siswa hari ini per sepuluh menit">
                  <TableHeader>
                    <TableRow>
                      <TableHead>No.</TableHead>
                      <TableHead>Rentang jam</TableHead>
                      <TableHead>Jumlah siswa</TableHead>
                      <TableHead>Kategori</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.arrivalHistogram.map((bucket, index) => (
                      <TableRow key={bucket.startHHmm}>
                        <TableCell className="tabular-nums">{index + 1}</TableCell>
                        <TableCell className="tabular-nums">
                          {bucket.startHHmm.replace(":", ".")} sampai{" "}
                          {bucket.endHHmm.replace(":", ".")}
                        </TableCell>
                        <TableCell className="tabular-nums">{bucket.count}</TableCell>
                        <TableCell>
                          {bucket.isLateBucket ? "Setelah batas" : "Tepat waktu"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <Suspense fallback={<ChartFallback />}>
                  <LazyArrivalHistogramChart
                    buckets={data.arrivalHistogram}
                    lateThresholdTime={data.lateThresholdTime}
                  />
                </Suspense>
              )}
              <p className="type-help text-muted-foreground">
                Batas datang tepat waktu pukul {thresholdLabel}. Siswa yang datang melewati jam ini
                dicatat sebagai Terlambat.
              </p>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
