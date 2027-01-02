import { ROLE_CAPABILITY_GROUPS, type StaffRole } from "@shared/domain";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  lazyRouteComponent,
  Outlet,
  useNavigate,
} from "@tanstack/react-router";
import { type ReactNode, Suspense, useEffect } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAnyRole, type MePayload, meQueryOptions } from "@/lib/auth";
import { LoginPage } from "@/routes/login-page";
import { ScanPage } from "@/routes/scan-page";

const HomePage = lazyRouteComponent(() => import("@/routes/home-page"), "HomePage");
const AdminPage = lazyRouteComponent(() => import("@/routes/admin-page"), "AdminPage");
const PublicPage = lazyRouteComponent(() => import("@/routes/public-page"), "PublicPage");
const SchedulesPage = lazyRouteComponent(() => import("@/routes/schedules-page"), "SchedulesPage");
const AttendancePage = lazyRouteComponent(
  () => import("@/routes/attendance-page"),
  "AttendancePage",
);
const LeavesPage = lazyRouteComponent(() => import("@/routes/leaves-page"), "LeavesPage");
const CalendarPage = lazyRouteComponent(() => import("@/routes/calendar-page"), "CalendarPage");
const ReportsPage = lazyRouteComponent(() => import("@/routes/reports-page"), "ReportsPage");
const StudentHistoryPage = lazyRouteComponent(
  () => import("@/routes/student-history-page"),
  "StudentHistoryPage",
);
const StudentsPage = lazyRouteComponent(() => import("@/routes/students-page"), "StudentsPage");
const OgLoginPage = lazyRouteComponent(() => import("@/routes/og-login-page"), "OgLoginPage");
const ChangelogCoverPage = lazyRouteComponent(
  () => import("@/routes/changelog-cover-page"),
  "ChangelogCoverPage",
);
const AbsensiRekapCoverPage = lazyRouteComponent(
  () => import("@/routes/changelog-cover-page"),
  "AbsensiRekapCoverPage",
);
const CadanganPemulihanCoverPage = lazyRouteComponent(
  () => import("@/routes/changelog-cover-page"),
  "CadanganPemulihanCoverPage",
);
const FotoSiswaCoverPage = lazyRouteComponent(
  () => import("@/routes/changelog-cover-page"),
  "FotoSiswaCoverPage",
);

function RouteSkeleton({ fullPage = false }: { fullPage?: boolean }) {
  return (
    <div className={fullPage ? "px-4 py-16 lg:px-8" : "py-4"} aria-busy="true">
      <div className={fullPage ? "mx-auto max-w-6xl space-y-8" : "space-y-6"}>
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-44 w-full" />
      </div>
    </div>
  );
}

function LazyRoute({ children, fullPage = false }: { children: ReactNode; fullPage?: boolean }) {
  return <Suspense fallback={<RouteSkeleton fullPage={fullPage} />}>{children}</Suspense>;
}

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
    return <RouteSkeleton fullPage />;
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
  component: () => (
    <LazyRoute fullPage>
      <OgLoginPage />
    </LazyRoute>
  ),
});

const changelogCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/gerbang-pagi",
  component: () => (
    <LazyRoute fullPage>
      <ChangelogCoverPage />
    </LazyRoute>
  ),
});

const absensiRekapCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/absensi-rekap-ekspor",
  component: () => (
    <LazyRoute fullPage>
      <AbsensiRekapCoverPage />
    </LazyRoute>
  ),
});

const cadanganPemulihanCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/cadangan-pemulihan",
  component: () => (
    <LazyRoute fullPage>
      <CadanganPemulihanCoverPage />
    </LazyRoute>
  ),
});

const fotoSiswaCoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cover/foto-siswa",
  component: () => (
    <LazyRoute fullPage>
      <FotoSiswaCoverPage />
    </LazyRoute>
  ),
});

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => (
    <ProtectedLayout>
      {(session) => (
        <LazyRoute>
          <HomePage session={session} />
        </LazyRoute>
      )}
    </ProtectedLayout>
  ),
});

const scanRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/scan",
  component: () => (
    <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.scan}>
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
      <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.viewAttendance}>
        {(session) => (
          <LazyRoute>
            <AttendancePage
              session={session}
              initialDateKey={search.dateKey}
              initialClassId={search.classId}
            />
          </LazyRoute>
        )}
      </ProtectedLayout>
    );
  },
});

const studentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/students",
  component: () => (
    <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.manageStudents}>
      {(session) => (
        <LazyRoute>
          <StudentsPage session={session} />
        </LazyRoute>
      )}
    </ProtectedLayout>
  ),
});

const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: () => (
    <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.viewReports}>
      {(session) => (
        <LazyRoute>
          <ReportsPage session={session} />
        </LazyRoute>
      )}
    </ProtectedLayout>
  ),
});

const studentHistoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports/students/$studentId",
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    fromDate?: string;
    toDate?: string;
    from?: "reports" | "attendance" | "students";
  } => {
    const fromDate =
      typeof search.fromDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.fromDate)
        ? search.fromDate
        : undefined;
    const toDate =
      typeof search.toDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.toDate)
        ? search.toDate
        : undefined;
    const from =
      search.from === "attendance" || search.from === "students" || search.from === "reports"
        ? search.from
        : undefined;
    return {
      ...(fromDate ? { fromDate } : {}),
      ...(toDate ? { toDate } : {}),
      ...(from ? { from } : {}),
    };
  },
  component: () => {
    const { studentId } = studentHistoryRoute.useParams();
    const search = studentHistoryRoute.useSearch();
    return (
      <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.viewReports}>
        {(session) => (
          <LazyRoute>
            <StudentHistoryPage
              session={session}
              studentId={studentId}
              initialFromDate={search.fromDate}
              initialToDate={search.toDate}
              from={search.from}
            />
          </LazyRoute>
        )}
      </ProtectedLayout>
    );
  },
});

const calendarRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/calendar",
  component: () => (
    <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.manageAdmin}>
      {(session) => (
        <LazyRoute>
          <CalendarPage session={session} />
        </LazyRoute>
      )}
    </ProtectedLayout>
  ),
});

const ADMIN_TAB_VALUES = new Set([
  "settings",
  "staff",
  "announcements",
  "subjects",
  "classSchedules",
  "backups",
  "activityLogs",
  "attachmentLogs",
]);

type AdminTabParam =
  | "settings"
  | "staff"
  | "announcements"
  | "subjects"
  | "classSchedules"
  | "backups"
  | "activityLogs"
  | "attachmentLogs";

const publicRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/publik",
  validateSearch: (search: Record<string, unknown>): { classId?: string } => {
    const classId =
      typeof search.classId === "string" && search.classId.trim().length > 0
        ? search.classId.trim()
        : undefined;
    return classId ? { classId } : {};
  },
  component: () => {
    const search = publicRoute.useSearch();
    return (
      <LazyRoute fullPage>
        <PublicPage initialClassId={search.classId} />
      </LazyRoute>
    );
  },
});

const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/schedules",
  validateSearch: (search: Record<string, unknown>): { classId?: string } => {
    const classId =
      typeof search.classId === "string" && search.classId.trim().length > 0
        ? search.classId.trim()
        : undefined;
    return classId ? { classId } : {};
  },
  component: () => {
    const search = schedulesRoute.useSearch();
    return (
      <ProtectedLayout>
        {(session) => (
          <LazyRoute>
            <SchedulesPage session={session} initialClassId={search.classId} />
          </LazyRoute>
        )}
      </ProtectedLayout>
    );
  },
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  validateSearch: (search: Record<string, unknown>): { tab?: AdminTabParam } => {
    const rawTab = typeof search.tab === "string" ? search.tab.trim() : "";
    return ADMIN_TAB_VALUES.has(rawTab) ? { tab: rawTab as AdminTabParam } : {};
  },
  component: () => {
    const search = adminRoute.useSearch();
    return (
      <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.manageAdmin}>
        {(session) => (
          <LazyRoute>
            <AdminPage session={session} initialTab={search.tab} />
          </LazyRoute>
        )}
      </ProtectedLayout>
    );
  },
});

const leavesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/leaves",
  component: () => (
    <ProtectedLayout allowedRoles={ROLE_CAPABILITY_GROUPS.viewLeaves}>
      {(session) => (
        <LazyRoute>
          <LeavesPage session={session} />
        </LazyRoute>
      )}
    </ProtectedLayout>
  ),
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  publicRoute,
  ogLoginRoute,
  changelogCoverRoute,
  absensiRekapCoverRoute,
  cadanganPemulihanCoverRoute,
  fotoSiswaCoverRoute,
  homeRoute,
  scanRoute,
  attendanceRoute,
  leavesRoute,
  studentsRoute,
  reportsRoute,
  studentHistoryRoute,
  schedulesRoute,
  calendarRoute,
  adminRoute,
]);

export function RouterErrorFallback() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
      <div className="space-y-4">
        <Notice kind="error" title="Halaman belum bisa dimuat">
          Kemungkinan ada pembaruan aplikasi. Muat ulang halaman untuk melanjutkan.
        </Notice>
        <Button onClick={() => window.location.reload()}>Muat ulang</Button>
      </div>
    </main>
  );
}

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultErrorComponent: RouterErrorFallback,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
