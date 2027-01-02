import {
  ROLE_CAPABILITY_GROUPS,
  STAFF_ROLE_LABELS,
  type StaffRole,
  WEEKDAY_LABELS,
} from "@shared/domain";
import { Link } from "@tanstack/react-router";
import { ArrowRight02RoundIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { WaHoldBanner } from "@/components/wa-hold-banner";
import { hasAnyRole, type MePayload } from "@/lib/auth";
import { DashboardSection } from "./dashboard/dashboard-section";

interface HomePageProps {
  session: MePayload;
}

const TASKS: readonly {
  to: string;
  label: string;
  description: string;
  roles: readonly StaffRole[];
}[] = [
  {
    to: "/scan",
    label: "Pindai QR",
    description: "Catat kedatangan siswa dengan kamera atau NISN.",
    roles: ROLE_CAPABILITY_GROUPS.scan,
  },
  {
    to: "/attendance",
    label: "Absensi kelas",
    description: "Lihat catatan per tanggal dan koreksi status.",
    roles: ROLE_CAPABILITY_GROUPS.viewAttendance,
  },
  {
    to: "/leaves",
    label: "Izin dan Dispensasi",
    description: "Catat izin, sakit, Dispensasi massal, dan lampiran surat.",
    roles: ROLE_CAPABILITY_GROUPS.viewLeaves,
  },
  {
    to: "/students",
    label: "Data siswa",
    description: "Kelola siswa, kelas, impor Excel, dan kartu QR.",
    roles: ROLE_CAPABILITY_GROUPS.manageStudents,
  },
  {
    to: "/reports",
    label: "Rekap",
    description: "Lihat dan unduh jumlah kehadiran per kelas.",
    roles: ROLE_CAPABILITY_GROUPS.viewReports,
  },
  {
    to: "/calendar",
    label: "Kalender sekolah",
    description: "Atur hari libur nasional, cuti bersama, dan libur sekolah.",
    roles: ROLE_CAPABILITY_GROUPS.manageAdmin,
  },
  {
    to: "/admin",
    label: "Administrasi",
    description: "Atur jam batas, hari sekolah, akun staf, dan cadangan data.",
    roles: ROLE_CAPABILITY_GROUPS.manageAdmin,
  },
];

export function HomePage({ session }: HomePageProps) {
  const { school, user, homeroomAssignments } = session;
  const tasks = TASKS.filter((task) => hasAnyRole(user.roles, task.roles));
  const [mainTask, ...otherTasks] = tasks;
  const summaryFacts = [
    `Batas datang tepat waktu ${school.lateThresholdTime.replace(":", ".")}`,
    `Hari sekolah ${school.effectiveDays.map((day) => WEEKDAY_LABELS[day]).join(", ")}`,
    `Peran Anda ${user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(", ")}`,
    ...(homeroomAssignments.length > 0
      ? [`Wali kelas ${homeroomAssignments.map((assignment) => assignment.className).join(", ")}`]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={`Halo, ${user.name}`}
        actions={
          mainTask ? (
            <Button asChild>
              <Link to={mainTask.to}>
                Buka {mainTask.label}
                <ArrowRight02RoundIcon aria-hidden="true" />
              </Link>
            </Button>
          ) : null
        }
      >
        {school.schoolName}, tahun ajaran {school.academicYear}
      </PageHeader>

      <WaHoldBanner session={session} />

      <DashboardSection session={session} />

      {otherTasks.length > 0 ? (
        <section aria-labelledby="other-tasks" className="space-y-4">
          <h2 id="other-tasks" className="type-section">
            Tugas lain
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {otherTasks.map((task) => (
              <li key={task.to}>
                <Link
                  to={task.to}
                  className="flex items-center justify-between gap-4 px-4 py-4 transition-colors hover:bg-surface-hover"
                >
                  <span className="space-y-1">
                    <span className="type-item block">{task.label}</span>
                    <span className="type-body block text-muted-foreground">
                      {task.description}
                    </span>
                  </span>
                  <ArrowRight02RoundIcon
                    className="size-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ul
        aria-label="Ringkasan pengaturan sekolah"
        className="type-help flex flex-wrap gap-x-6 gap-y-1 border-t border-border pt-4 text-muted-foreground tabular-nums"
      >
        {summaryFacts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
    </>
  );
}
