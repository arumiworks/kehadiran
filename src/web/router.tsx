import type { StaffRole } from "@shared/domain";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  useNavigate,
} from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAnyRole, type MePayload, meQueryOptions } from "@/lib/auth";
import { AdminPage } from "@/routes/admin-page";
import { AttendancePage } from "@/routes/attendance-page";
import { CalendarPage } from "@/routes/calendar-page";
import {
  AbsensiRekapCoverPage,
  CadanganPemulihanCoverPage,
  ChangelogCoverPage,
  FotoSiswaCoverPage,
} from "@/routes/changelog-cover-page";
import { HomePage } from "@/routes/home-page";
import { LoginPage } from "@/routes/login-page";
import { OgLoginPage } from "@/routes/og-login-page";
import { ReportsPage } from "@/routes/reports-page";
import { ScanPage } from "@/routes/scan-page";
import { StudentsPage } from "@/routes/students-page";

function ProtectedLayout({
  allowedRoles,
  children,
}: {
  allowedRoles?: readonly StaffRole[];
  children: (session: MePayload) => ReactNode;
}) {
  const navigate = useNavigate();
  const meQuery = useQuery(meQueryOptions);

  const isUnauthenticated = meQuery.isSuccess && !meQuery.data;

  useEffect(() => {
    if (isUnauthenticated) {
      void navigate({ to: "/login", replace: true });
    }
  }, [isUnauthenticated, navigate]);

  if (meQuery.isPending) {
    return (
      <div className="px-4 py-16 lg:px-8" aria-busy="true">
        <div className="mx-auto max-w-6xl space-y-8">
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-44 w-full" />
        </div>
      </div>
    );
  }

  if (meQuery.isError) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <Notice
          kind="error"
          title="Akun Anda belum bisa diperiksa"
          retry={{ busy: meQuery.isFetching, onClick: () => void meQuery.refetch() }}
        >
          {meQuery.error.message}
        </Notice>
      </main>
    );
  }

  if (!meQuery.data) {
    return null;
  }

  const session = meQuery.data;
  if (allowedRoles && !hasAnyRole(session.user.roles, allowedRoles)) {
    return (
      <AppShell session={session}>
        <PageHeader title="Halaman ini tidak bisa dibuka">
          Peran akun Anda belum mencakup halaman ini. Minta admin sekolah menambah peran jika Anda
          memerlukannya.
        </PageHeader>
        <Button asChild variant="outline">
          <Link to="/">Kembali ke beranda</Link>
        </Button>
      </AppShell>
    );
  }

  return <AppShell session={session}>{children(session)}</AppShell>;
}

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});

const ogLoginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/og/login",
  component: OgLoginPage,
});

const changelogCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/gerbang-pagi",
  component: ChangelogCoverPage,
});

const absensiRekapCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/absensi-rekap-ekspor",
  component: AbsensiRekapCoverPage,
});

const cadanganPemulihanCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/cadangan-pemulihan",
  component: CadanganPemulihanCoverPage,
});

const fotoSiswaCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/foto-siswa",
  component: FotoSiswaCoverPage,
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => <ProtectedLayout>{(session) => <HomePage session={session} />}</ProtectedLayout>,
});

const scanRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scan",
  component: () => (
    <ProtectedLayout allowedRoles={["duty_teacher", "admin"]}>
      {(session) => <ScanPage session={session} />}
    </ProtectedLayout>
  ),
});

const attendanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/attendance",
  validateSearch: (search: Record<string, unknown>): { dateKey?: string; classId?: string } => {
    const dateKey =
      typeof search.dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.dateKey)
        ? search.dateKey
        : undefined;
    const classId =
      typeof search.classId === "string" && search.classId.trim().length > 0
        ? search.classId.trim()
        : undefined;
    return {
      ...(dateKey ? { dateKey } : {}),
      ...(classId ? { classId } : {}),
    };
  },
  component: () => {
    const search = attendanceRoute.useSearch();
    return (
      <ProtectedLayout allowedRoles={["homeroom_teacher", "tu", "headmaster", "admin"]}>
        {(session) => (
          <AttendancePage
            session={session}
            initialDateKey={search.dateKey}
            initialClassId={search.classId}
          />
        )}
      </ProtectedLayout>
    );
  },
});

const studentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/students",
  component: () => (
    <ProtectedLayout allowedRoles={["tu", "admin"]}>
      {(session) => <StudentsPage session={session} />}
    </ProtectedLayout>
  ),
});

const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: () => (
    <ProtectedLayout allowedRoles={["headmaster", "tu", "homeroom_teacher", "admin"]}>
      {(session) => <ReportsPage session={session} />}
    </ProtectedLayout>
  ),
});

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar",
  component: () => (
    <ProtectedLayout allowedRoles={["admin"]}>
      {(session) => <CalendarPage session={session} />}
    </ProtectedLayout>
  ),
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: () => (
    <ProtectedLayout allowedRoles={["admin"]}>
      {(session) => <AdminPage session={session} />}
    </ProtectedLayout>
  ),
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  ogLoginRoute,
  changelogCoverRoute,
  absensiRekapCoverRoute,
  cadanganPemulihanCoverRoute,
  fotoSiswaCoverRoute,
  homeRoute,
  scanRoute,
  attendanceRoute,
  studentsRoute,
  reportsRoute,
  calendarRoute,
  adminRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
