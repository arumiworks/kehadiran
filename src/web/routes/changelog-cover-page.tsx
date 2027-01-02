import type { AttendanceEntryRecord } from "@shared/attendance";
import type { ReactNode } from "react";
import { BrandMark } from "@/components/brand-mark";
import { Facts } from "@/components/facts";
import { TextField } from "@/components/form-fields";
import { Download04Icon } from "@/components/icons";
import { NAV_ITEMS } from "@/components/layout/app-shell";
import { Notice } from "@/components/notice";
import { StudentPhoto } from "@/components/student-photo";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ScanResultCard } from "@/routes/scan/scan-result-card";
import { ShareFrame } from "@/routes/share-frame";

/** Semua nama, NISN, dan angka di berkas ini rekaan. Lihat docs/changelog_images.md. */
const SCHOOL_NAME = "SMP Negeri 1 Dawe Kudus";

interface CoverProps {
  documentTitle: string;
  activePath: string;
  title: string;
  screen: ReactNode;
  panel: ReactNode;
  panelClassName?: string;
}

/** Layar aplikasi di belakang, dan satu bagian yang diperbesar di depan. */
function Cover({ documentTitle, activePath, title, screen, panel, panelClassName }: CoverProps) {
  return (
    <ShareFrame documentTitle={documentTitle}>
      <div className="h-full bg-surface pt-16 pl-16">
        <div className="h-full w-250 bg-background">
          <div className="type-item flex h-12 items-center gap-3 border-b border-border px-4">
            <BrandMark schoolName={SCHOOL_NAME} />
            PRIMA Absensi
          </div>
          <div className="flex">
            <ul className="w-52 shrink-0 space-y-1 p-3">
              {NAV_ITEMS.map((item) => (
                <li
                  key={item.to}
                  className={cn(
                    "flex h-11 items-center gap-3 rounded-md px-3 text-sm",
                    item.to === activePath
                      ? "bg-accent text-foreground font-medium"
                      : "text-muted-foreground",
                  )}
                >
                  <item.icon className="size-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </li>
              ))}
            </ul>
            <div className="w-96 space-y-6 p-6">
              <h1 className="type-page">{title}</h1>
              {screen}
            </div>
          </div>
        </div>
      </div>
      <div
        className={cn(
          "absolute right-14 w-112 border border-border-strong bg-background",
          panelClassName,
        )}
      >
        {panel}
      </div>
    </ShareFrame>
  );
}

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

export function ChangelogCoverPage() {
  return (
    <Cover
      documentTitle="Sampul catatan rilis PRIMA Absensi"
      activePath="/scan"
      title="Pindai QR"
      screen={
        <>
          <p className="type-body text-muted-foreground">
            Kamis, 4 Juni 2026. Tepat waktu sampai 07.00.
          </p>
          <div className="type-body flex aspect-4/3 items-center justify-center bg-inverse text-inverse-foreground">
            Kamera belum dinyalakan
          </div>
        </>
      }
      panelClassName="top-52"
      panel={
        <ScanResultCard
          feedback={{ kind: "recorded", entry: DEMO_ENTRY }}
          isRetrying={false}
          onRetry={() => undefined}
        />
      }
    />
  );
}

const RECAP_ROWS = [
  { className: "7A", present: 18, late: 3 },
  { className: "7B", present: 16, late: 2 },
] as const;

export function AbsensiRekapCoverPage() {
  return (
    <Cover
      documentTitle="Sampul catatan rilis absensi dan rekap"
      activePath="/reports"
      title="Rekap kehadiran"
      screen={
        <Table aria-label="Rekap per kelas">
          <TableHeader>
            <TableRow>
              <TableHead>Tanggal</TableHead>
              <TableHead>Kelas</TableHead>
              <TableHead>Hadir</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {RECAP_ROWS.map((row) => (
              <TableRow key={row.className}>
                <TableCell>4 Juni 2026</TableCell>
                <TableCell>{row.className}</TableCell>
                <TableCell>{row.present}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      }
      panelClassName="top-44 space-y-6 p-6"
      panel={
        <>
          <p className="type-section">Rekap Kamis, 4 Juni 2026</p>
          <Facts
            items={[
              { label: "Hadir", value: 34 },
              { label: "Terlambat", value: 5 },
              { label: "Jumlah datang", value: 39 },
              { label: "Belum ada catatan", value: 3 },
            ]}
          />
          <div className="flex flex-col items-start gap-2">
            <Button>
              <Download04Icon aria-hidden="true" />
              Unduh Excel
            </Button>
            <Button variant="outline">
              <Download04Icon aria-hidden="true" />
              Unduh PDF
            </Button>
            <Button variant="outline">
              <Download04Icon aria-hidden="true" />
              Unduh flyer JPG
            </Button>
          </div>
        </>
      }
    />
  );
}

const BACKUP_COUNT_ROWS = [
  { label: "Siswa", current: "186", backup: "186" },
  { label: "Staf", current: "14", backup: "14" },
  { label: "Kelas", current: "6", backup: "6" },
  { label: "Catatan kehadiran", current: "4.218", backup: "4.180" },
  { label: "Foto siswa", current: "42", backup: "40" },
] as const;

export function CadanganPemulihanCoverPage() {
  return (
    <Cover
      documentTitle="Sampul catatan rilis cadangan dan pemulihan"
      activePath="/admin"
      title="Administrasi"
      screen={
        <>
          <p className="type-section">Cadangan data</p>
          <Facts
            items={[
              { label: "Cadangan terakhir", value: "31 Desember 2026, 22.00" },
              { label: "Dibuat", value: "Otomatis tiap akhir bulan" },
            ]}
          />
        </>
      }
      panelClassName="top-6 space-y-4 p-6"
      panel={
        <>
          <p className="type-section">Pulihkan data sekolah</p>
          <Notice
            kind="warning"
            title="Data sekolah diganti dengan cadangan 31 Desember 2026, 22.00"
          />
          <Table aria-label="Jumlah data sekarang dan di cadangan">
            <TableHeader>
              <TableRow>
                <TableHead className="h-9">Data</TableHead>
                <TableHead className="h-9">Sekarang</TableHead>
                <TableHead className="h-9">Di cadangan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {BACKUP_COUNT_ROWS.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="py-2">{row.label}</TableCell>
                  <TableCell className="py-2 tabular-nums">{row.current}</TableCell>
                  <TableCell className="py-2 tabular-nums">{row.backup}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TextField
            id="cover-restore-confirmation"
            label="Ketik nama sekolah saat ini"
            readOnly
            value={SCHOOL_NAME}
          />
          <div className="flex gap-2">
            <Button variant="destructive">Pulihkan data</Button>
            <Button variant="ghost">Batal</Button>
          </div>
        </>
      }
    />
  );
}

const PHOTO_STUDENTS = [
  { id: "demo-student-1", name: "Aisyah Putri Ramadhani", nisn: "0091234561" },
  { id: "demo-student-2", name: "Bima Adi Nugraha", nisn: "0091234562" },
] as const;

export function FotoSiswaCoverPage() {
  const [student] = PHOTO_STUDENTS;

  return (
    <Cover
      documentTitle="Sampul catatan rilis foto siswa"
      activePath="/students"
      title="Data siswa"
      screen={
        <ul className="divide-y divide-border border-y border-border">
          {PHOTO_STUDENTS.map((item) => (
            <li key={item.id} className="flex items-center gap-4 py-3">
              <StudentPhoto studentId={item.id} name={item.name} />
              <div>
                <p className="type-item">{item.name}</p>
                <p className="type-body text-muted-foreground">Kelas 7A, NISN {item.nisn}</p>
              </div>
            </li>
          ))}
        </ul>
      }
      panelClassName="top-24 space-y-6 p-6"
      panel={
        <>
          <p className="type-section">Ubah data siswa</p>
          <TextField id="cover-name" label="Nama lengkap" readOnly value={student.name} />
          <TextField id="cover-nisn" label="NISN" readOnly value={student.nisn} />
          <div className="flex items-start gap-4">
            <StudentPhoto studentId={student.id} name={student.name} size="form" />
            <div className="space-y-2">
              <Button variant="outline">Pilih foto</Button>
              <p className="type-help text-muted-foreground">
                PNG, JPEG, atau WebP. Ukuran paling besar 2 MB.
              </p>
            </div>
          </div>
          <Button>Simpan perubahan</Button>
        </>
      }
    />
  );
}
