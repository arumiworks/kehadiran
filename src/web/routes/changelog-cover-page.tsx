import {
  ArchiveRestoreIcon,
  Download01Icon,
  FileSpreadsheetIcon,
  InformationCircleIcon,
  PrinterIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AttendanceEntryRecord } from "@shared/attendance";
import { useEffect } from "react";
import { StudentPhoto } from "@/components/student-photo";
import { Badge } from "@/components/ui/badge";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScanResultCard } from "@/routes/scan/scan-result-card";

const DEMO_ENTRY: AttendanceEntryRecord = {
  id: "demo-entry-1",
  dateKey: "2026-06-04",
  studentId: "demo-student-1",
  nisn: "0091234561",
  studentName: "Aisyah Putri Ramadhani",
  classId: "2026-2027_7a",
  className: "7A",
  academicYear: "2026-2027",
  status: "present",
  arrivalTime: "06:52",
  lateThresholdTime: "07:00",
  source: "qr_scan",
  reason: null,
  recordedAt: "2026-06-04T06:52:00+07:00",
  recordedBy: "demo-staff-1",
  recordedByName: "Rina Kusuma, S.Pd.",
  updatedAt: "2026-06-04T06:52:00+07:00",
  updatedBy: "demo-staff-1",
};

const RECAP_ROWS = [
  { className: "7A", present: 18, late: 3 },
  { className: "7B", present: 16, late: 2 },
] as const;

const RECAP_TOTALS = {
  present: 34,
  late: 5,
} as const;

function useCoverDocument(title: string) {
  useEffect(() => {
    document.title = title;
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => {
      robots.remove();
    };
  }, [title]);
}

export function ChangelogCoverPage() {
  useCoverDocument("Sampul catatan rilis PRIMA Absensi");

  return (
    <div className="flex min-h-dvh items-start justify-start bg-background">
      <div
        data-og-frame
        className="relative h-[630px] w-[1200px] overflow-hidden bg-[#e4edf2] text-foreground"
      >
        <div className="absolute left-[80px] top-[80px] h-[620px] w-[980px] overflow-hidden rounded-t-2xl border border-border bg-surface shadow-[0_16px_40px_rgba(16,36,50,0.12)]">
          <div className="grid h-full grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="flex flex-col bg-primary text-primary-foreground">
              <div className="border-b border-white/15 px-4 py-4">
                <BrandMark schoolName="SMP Negeri 1 Dawe Kudus" tone="on-primary" />
              </div>
              <nav className="flex-1 px-3 py-4">
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm font-medium">
                  <li className="rounded-lg px-3 py-2 text-white/90">Beranda</li>
                  <li className="rounded-lg bg-surface px-3 py-2 text-primary">Pindai QR</li>
                  <li className="rounded-lg px-3 py-2 text-white/90">Absensi kelas</li>
                </ul>
              </nav>
            </aside>
            <div className="space-y-4 bg-background p-6">
              <div>
                <p className="text-2xl font-semibold">Pindai QR</p>
                <p className="text-sm text-muted-foreground">
                  Kamis, 4 Juni 2026 · Batas tepat waktu 07.00
                </p>
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-surface">
                <div className="px-5 py-4">
                  <p className="text-lg font-semibold">Kamera pemindai QR</p>
                  <p className="text-sm text-muted-foreground">
                    Arahkan kartu QR siswa ke tengah bingkai kamera.
                  </p>
                </div>
                <div className="flex aspect-[4/3] items-center justify-center bg-foreground text-sm text-primary-foreground">
                  Kamera belum dijalankan
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="absolute right-[56px] top-[210px] w-[400px]">
          <ScanResultCard
            feedback={{ kind: "recorded", entry: DEMO_ENTRY }}
            isRetrying={false}
            onRetry={() => undefined}
          />
        </div>
      </div>
    </div>
  );
}

export function AbsensiRekapCoverPage() {
  useCoverDocument("Sampul catatan rilis absensi dan rekap");

  return (
    <div className="flex min-h-dvh items-start justify-start bg-background">
      <div
        data-og-frame
        className="relative h-[630px] w-[1200px] overflow-hidden bg-[#e4edf2] text-foreground"
      >
        <div className="absolute left-[80px] top-[80px] h-[620px] w-[980px] overflow-hidden rounded-t-2xl border border-border bg-surface shadow-[0_16px_40px_rgba(16,36,50,0.12)]">
          <div className="grid h-full grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="flex flex-col bg-primary text-primary-foreground">
              <div className="border-b border-white/15 px-4 py-4">
                <BrandMark schoolName="SMP Negeri 1 Dawe Kudus" tone="on-primary" />
              </div>
              <nav className="flex-1 px-3 py-4">
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm font-medium">
                  <li className="rounded-lg px-3 py-2 text-white/90">Beranda</li>
                  <li className="rounded-lg px-3 py-2 text-white/90">Absensi kelas</li>
                  <li className="rounded-lg bg-surface px-3 py-2 text-primary">Rekap</li>
                </ul>
              </nav>
            </aside>
            <div className="space-y-4 bg-background p-6">
              <div>
                <p className="text-2xl font-semibold">Rekap kehadiran</p>
                <p className="text-sm text-muted-foreground">
                  Kamis, 4 Juni 2026 · Tahun ajaran 2026-2027
                </p>
              </div>
              <div className="w-[360px] overflow-hidden rounded-xl border border-border bg-surface">
                <p className="border-b border-border px-3.5 py-3 text-xs font-medium text-muted-foreground">
                  Menampilkan 2 dari 2 baris rekap.
                </p>
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-surface-subtle">
                    <tr className="border-b border-border">
                      <th className="px-3 py-3 text-xs font-semibold text-foreground">Tanggal</th>
                      <th className="px-3 py-3 text-xs font-semibold text-foreground">Kelas</th>
                      <th className="px-3 py-3 text-xs font-semibold text-foreground">Hadir</th>
                      <th className="px-3 py-3 text-xs font-semibold text-foreground">Terlambat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {RECAP_ROWS.map((row) => (
                      <tr key={row.className}>
                        <td className="whitespace-nowrap px-3 py-3 tabular-nums">4 Juni 2026</td>
                        <td className="px-3 py-3 font-medium">Kelas {row.className}</td>
                        <td className="px-3 py-3 tabular-nums text-status-present">
                          {row.present}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-status-late">{row.late}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-border bg-surface-subtle/60">
                      <th className="px-3 py-3 text-left text-xs font-semibold">
                        Jumlah filter ini
                      </th>
                      <td className="px-3 py-3 text-xs text-muted-foreground">Sesuai filter</td>
                      <td className="px-3 py-3 tabular-nums text-status-present">
                        {RECAP_TOTALS.present}
                      </td>
                      <td className="px-3 py-3 tabular-nums text-status-late">
                        {RECAP_TOTALS.late}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </div>

        <div className="absolute right-[80px] top-[188px] w-[392px] rounded-2xl border border-border bg-surface p-5 shadow-[0_20px_48px_rgba(16,36,50,0.18)]">
          <p className="text-base font-semibold text-foreground">Unduh rekap</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Berkas memakai tanggal, kelas, dan urutan yang sedang dipilih.
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted-foreground">Hadir</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums text-status-present">34</dd>
            </div>
            <div className="rounded-xl bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted-foreground">Terlambat</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums text-status-late">5</dd>
            </div>
            <div className="rounded-xl bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted-foreground">Total kedatangan</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums text-foreground">39</dd>
            </div>
            <div className="rounded-xl bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted-foreground">Belum ada catatan</dt>
              <dd className="m-0 text-xl font-semibold tabular-nums text-foreground">3</dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-col gap-2">
            <Button type="button" variant="outline" className="min-h-11 w-full justify-start">
              <HugeiconsIcon
                icon={FileSpreadsheetIcon}
                size={16}
                strokeWidth={2}
                aria-hidden="true"
              />
              Unduh Excel rekap
            </Button>
            <Button type="button" variant="outline" className="min-h-11 w-full justify-start">
              <HugeiconsIcon icon={PrinterIcon} size={16} strokeWidth={2} aria-hidden="true" />
              Unduh PDF rekap
            </Button>
            <Button type="button" variant="outline" className="min-h-11 w-full justify-start">
              <HugeiconsIcon icon={Download01Icon} size={16} strokeWidth={2} aria-hidden="true" />
              Unduh flyer JPG
            </Button>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Flyer memuat logo, tanggal, dan jumlah per status.
          </p>
        </div>
      </div>
    </div>
  );
}

const BACKUP_SCHOOL_NAME = "SMP Negeri 1 Dawe Kudus";
const BACKUP_ADMIN_NAME = "Rina Kusuma, S.Pd.";

const BACKUP_CURRENT_COUNTS = {
  students: 186,
  staff: 14,
  classes: 6,
  attendanceEntries: 4218,
  photos: 42,
} as const;

const BACKUP_STORED_COUNTS = {
  students: 186,
  staff: 14,
  classes: 6,
  attendanceEntries: 4180,
  photos: 40,
} as const;

const BACKUP_COUNT_ROWS = [
  {
    label: "Siswa",
    current: BACKUP_CURRENT_COUNTS.students,
    backup: BACKUP_STORED_COUNTS.students,
  },
  { label: "Staf", current: BACKUP_CURRENT_COUNTS.staff, backup: BACKUP_STORED_COUNTS.staff },
  { label: "Kelas", current: BACKUP_CURRENT_COUNTS.classes, backup: BACKUP_STORED_COUNTS.classes },
  {
    label: "Catatan kehadiran",
    current: BACKUP_CURRENT_COUNTS.attendanceEntries,
    backup: BACKUP_STORED_COUNTS.attendanceEntries,
  },
  {
    label: "Foto siswa",
    current: BACKUP_CURRENT_COUNTS.photos,
    backup: BACKUP_STORED_COUNTS.photos,
  },
] as const;

const PHOTO_STUDENT = {
  id: "demo-student-1",
  name: "Aisyah Putri Ramadhani",
  className: "7A",
  nisn: "0091234561",
} as const;

function formatCoverCount(value: number): string {
  return value.toLocaleString("id-ID");
}

export function CadanganPemulihanCoverPage() {
  useCoverDocument("Sampul catatan rilis cadangan dan pemulihan");

  return (
    <div className="flex min-h-dvh items-start justify-start bg-background">
      <div
        data-og-frame
        className="relative h-[630px] w-[1200px] overflow-hidden bg-[#e4edf2] text-foreground"
      >
        <div className="absolute left-[80px] top-[80px] h-[620px] w-[980px] overflow-hidden rounded-t-2xl border border-border bg-surface shadow-[0_16px_40px_rgba(16,36,50,0.12)]">
          <div className="grid h-full grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="flex flex-col bg-primary text-primary-foreground">
              <div className="border-b border-white/15 px-4 py-4">
                <BrandMark schoolName={BACKUP_SCHOOL_NAME} tone="on-primary" />
              </div>
              <nav className="flex-1 px-3 py-4">
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm font-medium">
                  <li className="rounded-lg px-3 py-2 text-white/90">Beranda</li>
                  <li className="rounded-lg px-3 py-2 text-white/90">Data siswa</li>
                  <li className="rounded-lg bg-surface px-3 py-2 text-primary">Administrasi</li>
                </ul>
              </nav>
            </aside>
            <div className="space-y-4 bg-background p-6">
              <div>
                <p className="text-2xl font-semibold">Administrasi sekolah</p>
                <p className="text-sm text-muted-foreground">Cadangan data · {BACKUP_ADMIN_NAME}</p>
              </div>
              <div className="flex max-w-[340px] flex-wrap gap-2">
                <span className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
                  Pengaturan sekolah
                </span>
                <span className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
                  Akun staf
                </span>
                <span className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
                  Cadangan data
                </span>
              </div>
              <div className="w-[340px] space-y-3 rounded-xl border border-border bg-surface p-4">
                <p className="text-base font-semibold">Cadangan data sekolah</p>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Cadangan menyalin data sekolah. Sistem membuat cadangan pada hari terakhir setiap
                  bulan pukul 22.00.
                </p>
                <Button type="button" className="min-h-11">
                  Buat cadangan sekarang
                </Button>
              </div>
              <div className="w-[340px] space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium tabular-nums">31 Desember 2026</p>
                    <p className="text-sm tabular-nums text-muted-foreground">
                      31 Desember 2026, 22.00
                    </p>
                  </div>
                  <Badge>Cadangan bulanan</Badge>
                </div>
                <dl className="m-0 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Siswa</dt>
                    <dd className="m-0 font-medium tabular-nums">
                      {formatCoverCount(BACKUP_STORED_COUNTS.students)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Staf</dt>
                    <dd className="m-0 font-medium tabular-nums">
                      {formatCoverCount(BACKUP_STORED_COUNTS.staff)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Catatan kehadiran</dt>
                    <dd className="m-0 font-medium tabular-nums">
                      {formatCoverCount(BACKUP_STORED_COUNTS.attendanceEntries)}
                    </dd>
                  </div>
                </dl>
                <Button type="button" variant="outline" className="min-h-11">
                  <HugeiconsIcon
                    icon={ArchiveRestoreIcon}
                    size={16}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  Pulihkan data
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="absolute right-[80px] top-[28px] w-[448px] rounded-2xl border border-border bg-surface p-4 shadow-[0_20px_48px_rgba(16,36,50,0.18)]">
          <p className="text-base font-semibold text-foreground">Pulihkan data sekolah</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Pemulihan mengganti data sekolah saat ini dengan isi cadangan ini.
          </p>
          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted-foreground">Waktu cadangan</dt>
              <dd className="m-0 font-medium tabular-nums">31 Desember 2026, 22.00</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-muted-foreground">Nama sekolah saat ini</dt>
              <dd className="m-0 font-medium">{BACKUP_SCHOOL_NAME}</dd>
            </div>
          </dl>
          <table className="mt-3 w-full border-collapse text-sm">
            <caption className="mb-1.5 text-left text-sm font-medium text-foreground">
              Jumlah data sekarang dan di cadangan
            </caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-1 pr-2 text-left font-medium">
                  Jenis data
                </th>
                <th scope="col" className="px-2 py-1 text-right font-medium">
                  Sekarang
                </th>
                <th scope="col" className="py-1 pl-2 text-right font-medium">
                  Di cadangan
                </th>
              </tr>
            </thead>
            <tbody>
              {BACKUP_COUNT_ROWS.map((row) => (
                <tr key={row.label} className="border-b border-border last:border-b-0">
                  <th scope="row" className="py-1 pr-2 text-left font-medium">
                    {row.label}
                  </th>
                  <td className="px-2 py-1 text-right tabular-nums">
                    {formatCoverCount(row.current)}
                  </td>
                  <td className="py-1 pl-2 text-right tabular-nums">
                    {formatCoverCount(row.backup)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-700/25 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            <HugeiconsIcon
              icon={InformationCircleIcon}
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-amber-800"
            />
            <p className="leading-relaxed">
              Sistem membuat cadangan pengaman lebih dulu. Jika cadangan pengaman gagal, pemulihan
              dibatalkan.
            </p>
          </div>
          <div className="mt-2.5 space-y-1.5">
            <Label htmlFor="cover-restore-confirmation">
              Ketik nama sekolah saat ini untuk mengonfirmasi pemulihan.
            </Label>
            <Input
              id="cover-restore-confirmation"
              readOnly
              value={BACKUP_SCHOOL_NAME}
              className="min-h-11"
            />
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" className="min-h-11">
              Batal
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 border-rose-700/35 bg-rose-50 text-rose-900"
            >
              Pulihkan data
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function FotoSiswaCoverPage() {
  useCoverDocument("Sampul catatan rilis foto siswa");

  return (
    <div className="flex min-h-dvh items-start justify-start bg-background">
      <div
        data-og-frame
        className="relative h-[630px] w-[1200px] overflow-hidden bg-[#e4edf2] text-foreground"
      >
        <div className="absolute left-[80px] top-[80px] h-[620px] w-[980px] overflow-hidden rounded-t-2xl border border-border bg-surface shadow-[0_16px_40px_rgba(16,36,50,0.12)]">
          <div className="grid h-full grid-cols-[15.5rem_minmax(0,1fr)]">
            <aside className="flex flex-col bg-primary text-primary-foreground">
              <div className="border-b border-white/15 px-4 py-4">
                <BrandMark schoolName="SMP Negeri 1 Dawe Kudus" tone="on-primary" />
              </div>
              <nav className="flex-1 px-3 py-4">
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm font-medium">
                  <li className="rounded-lg px-3 py-2 text-white/90">Beranda</li>
                  <li className="rounded-lg bg-surface px-3 py-2 text-primary">Data siswa</li>
                  <li className="rounded-lg px-3 py-2 text-white/90">Administrasi</li>
                </ul>
              </nav>
            </aside>
            <div className="space-y-4 bg-background p-6">
              <div>
                <p className="text-2xl font-semibold">Data siswa</p>
                <p className="text-sm text-muted-foreground">
                  Tahun ajaran aktif 2026-2027 · 186 siswa terdaftar di 6 kelas
                </p>
              </div>
              <div className="w-[340px] overflow-hidden rounded-xl border border-border bg-surface">
                <p className="border-b border-border px-3.5 py-3 text-xs font-medium text-muted-foreground">
                  Menampilkan 2 dari 186 siswa
                </p>
                <ul className="m-0 list-none divide-y divide-border p-0">
                  <li className="flex items-center gap-3 px-3 py-3">
                    <StudentPhoto
                      studentId={PHOTO_STUDENT.id}
                      name={PHOTO_STUDENT.name}
                      size="table"
                    />
                    <div className="min-w-0">
                      <p className="font-medium">{PHOTO_STUDENT.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Kelas {PHOTO_STUDENT.className} · NISN {PHOTO_STUDENT.nisn}
                      </p>
                    </div>
                  </li>
                  <li className="flex items-center gap-3 px-3 py-3">
                    <StudentPhoto studentId="demo-student-2" name="Bima Adi Nugraha" size="table" />
                    <div className="min-w-0">
                      <p className="font-medium">Bima Adi Nugraha</p>
                      <p className="text-xs text-muted-foreground">Kelas 7A · NISN 0091234562</p>
                    </div>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>

        <div className="absolute right-[80px] top-[132px] w-[420px] rounded-2xl border border-border bg-surface p-5 shadow-[0_20px_48px_rgba(16,36,50,0.18)]">
          <p className="text-base font-semibold text-foreground">Ubah data siswa</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Perbarui identitas siswa, kelas aktif, atau NISN.
          </p>
          <dl className="mt-4 space-y-2 text-sm">
            <div>
              <dt className="text-muted-foreground">Nama lengkap siswa</dt>
              <dd className="m-0 font-medium">{PHOTO_STUDENT.name}</dd>
            </div>
            <div className="flex gap-6">
              <div>
                <dt className="text-muted-foreground">Kelas</dt>
                <dd className="m-0 font-medium">Kelas {PHOTO_STUDENT.className}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">NISN</dt>
                <dd className="m-0 font-mono font-medium tabular-nums">{PHOTO_STUDENT.nisn}</dd>
              </div>
            </div>
          </dl>
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium text-foreground">Foto siswa</p>
            <p className="text-xs text-muted-foreground">
              Anda dapat mengunggah berkas PNG, JPEG, atau WebP. Ukuran maksimal 2 MB.
            </p>
            <div className="flex items-start gap-3">
              <StudentPhoto studentId={PHOTO_STUDENT.id} name={PHOTO_STUDENT.name} size="form" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <span className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-3.5 text-sm font-medium">
                    Pilih foto
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Foto baru tersimpan setelah Anda menekan Simpan perubahan.
                </p>
              </div>
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" className="min-h-11">
              Batal
            </Button>
            <Button type="button" className="min-h-11">
              Simpan perubahan
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
