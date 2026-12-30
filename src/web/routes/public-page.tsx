import { WEEKDAY_LABELS } from "@shared/domain";
import { type PublicAttendanceCounts, splitAnnouncementParagraphs } from "@shared/public-info";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { ClassScheduleViewer } from "@/components/class-schedule-viewer";
import { Facts } from "@/components/facts";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Skeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DEFAULT_SQUARE_LOGO_SRC } from "@/lib/brand-assets";
import { formatAttendanceDate } from "@/routes/attendance/format";
import { fetchPublicOverview, fetchPublicSchedules } from "./public/api";

interface PublicPageProps {
  initialClassId?: string;
}

function formatNumber(value: number): string {
  return value.toLocaleString("id-ID");
}

function formatPercent(value: number | null): string {
  return value === null ? "-" : `${value}%`;
}

function PublicLogo({ schoolName, logoUrl }: { schoolName: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  const src = !failed && logoUrl ? logoUrl : DEFAULT_SQUARE_LOGO_SRC;
  return (
    <img
      src={src}
      alt={`Lambang ${schoolName}`}
      width={36}
      height={36}
      className="size-9 shrink-0 object-contain"
      onError={() => {
        if (src !== DEFAULT_SQUARE_LOGO_SRC) {
          setFailed(true);
        }
      }}
    />
  );
}

function MobileCountGrid({
  counts,
  showBelumHadir,
}: {
  counts: PublicAttendanceCounts;
  showBelumHadir: boolean;
}) {
  const items: Array<{ label: string; value: string }> = [
    { label: "Hadir", value: formatNumber(counts.hadir) },
    { label: "Terlambat", value: formatNumber(counts.terlambat) },
    { label: "Izin", value: formatNumber(counts.izin) },
    { label: "Sakit", value: formatNumber(counts.sakit) },
    { label: "Dispensasi", value: formatNumber(counts.dispensasi) },
    { label: "Alfa", value: formatNumber(counts.alfa) },
    ...(showBelumHadir ? [{ label: "Belum hadir", value: formatNumber(counts.belumHadir) }] : []),
    { label: "Kehadiran", value: formatPercent(counts.attendancePercent) },
  ];

  return (
    <dl className="type-body grid grid-cols-2 gap-x-6 gap-y-1">
      {items.map((item) => (
        <div key={item.label} className="flex justify-between gap-2">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PublicPage({ initialClassId }: PublicPageProps) {
  const baseId = useId();
  const navigate = useNavigate();
  const [selectedClassId, setSelectedClassId] = useState<string>(initialClassId ?? "");

  const overviewQuery = useQuery({
    queryKey: ["public", "overview"],
    queryFn: fetchPublicOverview,
  });

  const schedulesQuery = useQuery({
    queryKey: ["public", "schedules", selectedClassId || null],
    queryFn: () => fetchPublicSchedules(selectedClassId || undefined),
  });

  function handleSelectClass(nextClassId: string) {
    setSelectedClassId(nextClassId);
    void navigate({
      to: "/publik",
      search: nextClassId ? { classId: nextClassId } : {},
      replace: true,
    });
  }

  const school = overviewQuery.data?.school;
  const schoolName =
    school?.schoolName ?? schedulesQuery.data?.schoolName ?? "SMP Negeri 1 Dawe Kudus";
  const announcements = overviewQuery.data?.announcements ?? [];
  const todayAttendance = overviewQuery.data?.todayAttendance ?? null;
  const publicRecapEnabled = overviewQuery.data?.publicRecapEnabled ?? false;

  const showBelumHadir =
    todayAttendance !== null &&
    (!todayAttendance.isFinal ||
      todayAttendance.totals.belumHadir > 0 ||
      todayAttendance.classes.some((item) => item.belumHadir > 0));

  const closedTitle =
    todayAttendance && !todayAttendance.isSchoolDay
      ? todayAttendance.holidayName
        ? `Hari libur: ${todayAttendance.holidayName}`
        : `Hari ${WEEKDAY_LABELS[todayAttendance.weekday]} bukan hari efektif sekolah`
      : "";

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Langsung ke isi halaman
      </a>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-border bg-background px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <PublicLogo schoolName={schoolName} logoUrl={school?.logoSquareUrl ?? null} />
          <span className="truncate text-sm font-semibold sm:text-base">{schoolName}</span>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to="/login">Masuk staf</Link>
        </Button>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl space-y-12 px-4 py-8 lg:px-8 lg:py-10">
        {overviewQuery.isPending ? (
          <div aria-busy="true" className="space-y-6">
            <Skeleton className="h-9 w-72 max-w-full" />
            <Skeleton className="h-5 w-96 max-w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : overviewQuery.isError ? (
          <Notice
            kind="error"
            title="Informasi sekolah belum bisa dimuat"
            retry={{
              busy: overviewQuery.isFetching,
              onClick: () => void overviewQuery.refetch(),
            }}
          >
            {overviewQuery.error.message}
          </Notice>
        ) : (
          <>
            <section aria-labelledby={`${baseId}-school-heading`} className="space-y-3">
              <h1 id={`${baseId}-school-heading`} className="type-page">
                {schoolName}
              </h1>
              {school?.schoolAddress || school?.schoolCity ? (
                <p className="type-body max-w-[65ch] text-muted-foreground">
                  {[school.schoolAddress, school.schoolCity].filter(Boolean).join(", ")}
                </p>
              ) : null}
              <p className="type-help tabular-nums text-muted-foreground">
                Tahun ajaran {school?.academicYear}
              </p>
            </section>

            <section
              aria-labelledby={`${baseId}-announcements-heading`}
              className="space-y-4 border-t border-border pt-8"
            >
              <h2 id={`${baseId}-announcements-heading`} className="type-section">
                Pengumuman
              </h2>
              {announcements.length === 0 ? (
                <p className="type-body text-muted-foreground">
                  Belum ada pengumuman aktif saat ini.
                </p>
              ) : (
                <div className="divide-y divide-border border-y border-border">
                  {announcements.map((item) => {
                    const paragraphs = splitAnnouncementParagraphs(item.body);
                    return (
                      <article key={item.id} className="space-y-2 py-5">
                        <h3 className="type-item">{item.title}</h3>
                        <p className="type-help text-muted-foreground">
                          Diperbarui {formatAttendanceDate(item.updatedAt.slice(0, 10))}
                        </p>
                        <div className="type-body max-w-[65ch] space-y-2 text-foreground">
                          {paragraphs.length > 0 ? (
                            (() => {
                              const seen = new Map<string, number>();
                              return paragraphs.map((paragraph) => {
                                const count = (seen.get(paragraph) ?? 0) + 1;
                                seen.set(paragraph, count);
                                const key = `${item.id}-${count}-${paragraph.slice(0, 32)}`;
                                return (
                                  <p key={key} className="whitespace-pre-line">
                                    {paragraph}
                                  </p>
                                );
                              });
                            })()
                          ) : (
                            <p className="whitespace-pre-line">{item.body}</p>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {publicRecapEnabled && todayAttendance ? (
              <section
                aria-labelledby={`${baseId}-attendance-heading`}
                className="space-y-6 border-t border-border pt-8"
              >
                <div className="space-y-1">
                  <h2 id={`${baseId}-attendance-heading`} className="type-section">
                    Kehadiran hari ini
                  </h2>
                  <p className="type-help text-muted-foreground">
                    {WEEKDAY_LABELS[todayAttendance.weekday]},{" "}
                    {formatAttendanceDate(todayAttendance.dateKey)}
                  </p>
                </div>

                {!todayAttendance.isSchoolDay ? (
                  <Notice kind="info" title={closedTitle}>
                    Tidak ada kegiatan belajar hari ini sehingga rekap kehadiran tidak dihitung.
                  </Notice>
                ) : (
                  <>
                    {todayAttendance.todayNotFinalNotice ? (
                      <Notice kind="info" title={todayAttendance.todayNotFinalNotice}>
                        Siswa tanpa catatan sebelum jam tutup scan ditampilkan sebagai Belum hadir.
                      </Notice>
                    ) : null}

                    <Facts
                      items={[
                        { label: "Hadir", value: formatNumber(todayAttendance.totals.hadir) },
                        {
                          label: "Terlambat",
                          value: formatNumber(todayAttendance.totals.terlambat),
                        },
                        { label: "Izin", value: formatNumber(todayAttendance.totals.izin) },
                        { label: "Sakit", value: formatNumber(todayAttendance.totals.sakit) },
                        {
                          label: "Dispensasi",
                          value: formatNumber(todayAttendance.totals.dispensasi),
                        },
                        { label: "Alfa", value: formatNumber(todayAttendance.totals.alfa) },
                        ...(showBelumHadir
                          ? [
                              {
                                label: "Belum hadir",
                                value: formatNumber(todayAttendance.totals.belumHadir),
                              },
                            ]
                          : []),
                        {
                          label: "Kehadiran (%)",
                          value: formatPercent(todayAttendance.totals.attendancePercent),
                        },
                      ]}
                    />

                    {todayAttendance.classes.length === 0 ? (
                      <p className="type-body text-muted-foreground">
                        Belum ada data kelas untuk ditampilkan hari ini.
                      </p>
                    ) : (
                      <>
                        <ul
                          aria-label="Rekap kehadiran hari ini per kelas"
                          className="divide-y divide-border border-y border-border md:hidden"
                        >
                          {todayAttendance.classes.map((cls, index) => (
                            <li key={cls.classId} className="space-y-2 py-4">
                              <p className="type-item tabular-nums">
                                {index + 1}. Kelas {cls.className}
                              </p>
                              {cls.isClosed ? (
                                <p className="type-body text-muted-foreground">
                                  Libur: {cls.closedReason ?? "Tidak masuk"}
                                </p>
                              ) : (
                                <MobileCountGrid counts={cls} showBelumHadir={showBelumHadir} />
                              )}
                            </li>
                          ))}
                        </ul>

                        <div className="hidden md:block">
                          <Table
                            aria-label="Rekap kehadiran hari ini per kelas"
                            wrapperClassName="border-y border-border"
                            className="tabular-nums"
                          >
                            <TableHeader>
                              <TableRow className="hover:bg-transparent">
                                <TableHead className="w-12 text-right">No.</TableHead>
                                <TableHead>Kelas</TableHead>
                                <TableHead className="text-right">Hadir</TableHead>
                                <TableHead className="text-right">Terlambat</TableHead>
                                <TableHead className="text-right">Izin</TableHead>
                                <TableHead className="text-right">Sakit</TableHead>
                                <TableHead className="text-right">Dispensasi</TableHead>
                                <TableHead className="text-right">Alfa</TableHead>
                                {showBelumHadir ? (
                                  <TableHead className="text-right">Belum hadir</TableHead>
                                ) : null}
                                <TableHead className="text-right">Kehadiran (%)</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {todayAttendance.classes.map((cls, index) => (
                                <TableRow key={cls.classId}>
                                  <TableCell className="text-right">{index + 1}</TableCell>
                                  <TableCell className="font-medium">{cls.className}</TableCell>
                                  {cls.isClosed ? (
                                    <TableCell
                                      colSpan={showBelumHadir ? 8 : 7}
                                      className="text-muted-foreground"
                                    >
                                      Libur: {cls.closedReason ?? "Tidak masuk"}
                                    </TableCell>
                                  ) : (
                                    <>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.hadir)}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.terlambat)}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.izin)}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.sakit)}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.dispensasi)}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatNumber(cls.alfa)}
                                      </TableCell>
                                      {showBelumHadir ? (
                                        <TableCell className="text-right">
                                          {formatNumber(cls.belumHadir)}
                                        </TableCell>
                                      ) : null}
                                      <TableCell className="text-right">
                                        {formatPercent(cls.attendancePercent)}
                                      </TableCell>
                                    </>
                                  )}
                                </TableRow>
                              ))}
                            </TableBody>
                            <TableFooter>
                              <TableRow className="hover:bg-transparent">
                                <th
                                  scope="row"
                                  colSpan={2}
                                  className="px-4 py-3 text-left font-semibold text-foreground"
                                >
                                  Jumlah
                                </th>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.hadir)}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.terlambat)}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.izin)}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.sakit)}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.dispensasi)}
                                </TableCell>
                                <TableCell className="text-right font-semibold">
                                  {formatNumber(todayAttendance.totals.alfa)}
                                </TableCell>
                                {showBelumHadir ? (
                                  <TableCell className="text-right font-semibold">
                                    {formatNumber(todayAttendance.totals.belumHadir)}
                                  </TableCell>
                                ) : null}
                                <TableCell className="text-right font-semibold">
                                  {formatPercent(todayAttendance.totals.attendancePercent)}
                                </TableCell>
                              </TableRow>
                            </TableFooter>
                          </Table>
                        </div>
                      </>
                    )}
                  </>
                )}
              </section>
            ) : null}
          </>
        )}

        <section
          aria-labelledby={`${baseId}-schedules-heading`}
          className="space-y-4 border-t border-border pt-8"
        >
          <div className="space-y-1">
            <h2 id={`${baseId}-schedules-heading`} className="type-section">
              Jadwal kelas
            </h2>
            <p className="type-help text-muted-foreground">
              Jadwal pelajaran bersifat informasi dan tidak mengubah jam masuk sekolah.
            </p>
          </div>

          {schedulesQuery.isPending ? (
            <TableSkeleton columnCount={4} rowCount={4} aria-label="Memuat jadwal kelas" />
          ) : schedulesQuery.isError ? (
            <Notice
              kind="error"
              title="Jadwal kelas belum bisa dimuat"
              retry={{
                busy: schedulesQuery.isFetching,
                onClick: () => void schedulesQuery.refetch(),
              }}
            >
              {schedulesQuery.error.message}
            </Notice>
          ) : (
            <ClassScheduleViewer
              classes={schedulesQuery.data.classes}
              selectedClassId={schedulesQuery.data.selectedClassId}
              schedule={schedulesQuery.data.schedule}
              onSelectClass={handleSelectClass}
            />
          )}
        </section>
      </main>

      {school?.privacyNoticeText ? (
        <footer className="border-t border-border bg-background">
          <div className="mx-auto max-w-6xl px-4 py-6 lg:px-8">
            <p className="type-help max-w-[75ch] text-muted-foreground">
              {school.privacyNoticeText}
            </p>
          </div>
        </footer>
      ) : null}
    </div>
  );
}
