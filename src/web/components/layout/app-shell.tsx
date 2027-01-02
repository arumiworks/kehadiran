import { TZDate } from "@date-fns/tz";
import { ROLE_CAPABILITY_GROUPS, type StaffRole } from "@shared/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { format } from "date-fns";
import { type ReactNode, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { BrandMark } from "@/components/brand-mark";
import {
  Analytics01Icon,
  type AppIcon,
  BookOpen01Icon,
  Calendar03Icon,
  FileVerifiedIcon,
  Home01Icon,
  Logout03Icon,
  Menu01Icon,
  Mortarboard02Icon,
  QrCodeIcon,
  Setting02Icon,
  TaskDone01Icon,
} from "@/components/icons";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { hasAnyRole, logoutStaff, type MePayload } from "@/lib/auth";
import { signOutFirebaseClient } from "@/lib/firebase-auth";
import { clearLocalRoster, getPendingCountForStaff, loadLocalRoster } from "@/lib/scan-offline-db";
import { flushScanQueue, sendSyncHeartbeat } from "@/lib/scan-sync";
import { cn } from "@/lib/utils";

interface NavItem {
  to: string;
  label: string;
  icon: AppIcon;
  roles?: readonly StaffRole[];
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Beranda", icon: Home01Icon },
  { to: "/scan", label: "Pindai QR", icon: QrCodeIcon, roles: ROLE_CAPABILITY_GROUPS.scan },
  {
    to: "/attendance",
    label: "Absensi kelas",
    icon: TaskDone01Icon,
    roles: ROLE_CAPABILITY_GROUPS.viewAttendance,
  },
  {
    to: "/leaves",
    label: "Izin dan Dispensasi",
    icon: FileVerifiedIcon,
    roles: ROLE_CAPABILITY_GROUPS.viewLeaves,
  },
  {
    to: "/students",
    label: "Data siswa",
    icon: Mortarboard02Icon,
    roles: ROLE_CAPABILITY_GROUPS.manageStudents,
  },
  {
    to: "/reports",
    label: "Rekap",
    icon: Analytics01Icon,
    roles: ROLE_CAPABILITY_GROUPS.viewReports,
  },
  {
    to: "/schedules",
    label: "Jadwal kelas",
    icon: BookOpen01Icon,
  },
  {
    to: "/calendar",
    label: "Kalender sekolah",
    icon: Calendar03Icon,
    roles: ROLE_CAPABILITY_GROUPS.manageAdmin,
  },
  {
    to: "/admin",
    label: "Administrasi",
    icon: Setting02Icon,
    roles: ROLE_CAPABILITY_GROUPS.manageAdmin,
  },
];

interface AppShellProps {
  session: MePayload;
  children: ReactNode;
}

function SidebarNavLinks({
  items,
  pathname,
  onNavigate,
}: {
  items: readonly NavItem[];
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-1 p-3">
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              aria-current={isActive ? "page" : undefined}
              onClick={onNavigate}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                isActive
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppShell({ session, children }: AppShellProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [pendingLogoutCount, setPendingLogoutCount] = useState(0);
  const [syncingBeforeLogout, setSyncingBeforeLogout] = useState(false);

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.roles || hasAnyRole(session.user.roles, item.roles),
  );

  async function performLogout() {
    if (loggingOut) {
      return;
    }
    setLoggingOut(true);
    try {
      if (hasAnyRole(session.user.roles, ROLE_CAPABILITY_GROUPS.scan)) {
        const localRoster = await loadLocalRoster().catch(() => null);
        const dateKey =
          localRoster?.roster.dateKey ??
          format(new TZDate(new Date(), session.school.timezone), "yyyy-MM-dd");
        const pendingCount = await getPendingCountForStaff(session.user.uid).catch(() => 0);
        await sendSyncHeartbeat({
          dateKey,
          pendingCount,
          clockOffsetMs: localRoster?.clockOffsetMs ?? 0,
          state: "closed",
          keepalive: true,
        });
      }
      await Promise.all([logoutStaff(), signOutFirebaseClient()]);
      await clearLocalRoster();
      queryClient.setQueryData(["me"], null);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "setup-status" });
      setLogoutModalOpen(false);
      setPendingLogoutCount(0);
      toast.success("Anda sudah keluar.");
      await navigate({ to: "/login", replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Anda belum keluar. Coba lagi.");
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) {
      return;
    }
    const pendingCount = await getPendingCountForStaff(session.user.uid);
    if (pendingCount > 0) {
      setPendingLogoutCount(pendingCount);
      setLogoutModalOpen(true);
      return;
    }
    await performLogout();
  }

  async function handleSyncThenLogout() {
    if (syncingBeforeLogout || loggingOut) {
      return;
    }
    setSyncingBeforeLogout(true);
    try {
      const localRoster = await loadLocalRoster();
      const todayDateKey =
        localRoster?.roster.dateKey ??
        format(new TZDate(new Date(), session.school.timezone), "yyyy-MM-dd");
      const result = await flushScanQueue({
        staffUid: session.user.uid,
        todayDateKey,
      });
      const remaining = await getPendingCountForStaff(session.user.uid);
      if (result.status !== "idle" || remaining > 0) {
        setPendingLogoutCount(remaining);
        toast.error(
          "Sebagian catatan belum terkirim. Periksa koneksi internet, atau keluar tanpa mengirim.",
        );
        return;
      }
      await performLogout();
    } finally {
      setSyncingBeforeLogout(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        Langsung ke isi halaman
      </a>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-border bg-background px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={menuOpen ? "Tutup menu" : "Buka menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Menu01Icon className="size-5" aria-hidden="true" />
          </Button>
          <Link
            to="/"
            className="flex min-w-0 items-center gap-3 rounded-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BrandMark
              schoolName={session.school.schoolName}
              logoSquareKey={session.school.logoSquareKey}
            />
            <span className="truncate text-sm font-semibold sm:text-base">PRIMA Absensi</span>
          </Link>
        </div>

        <div className="flex items-center gap-2">
          <span className="type-body hidden px-2 text-muted-foreground md:inline">
            {session.user.name}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={loggingOut ? "Sedang keluar" : "Keluar"}
            disabled={loggingOut}
            onClick={() => void handleLogout()}
          >
            <Logout03Icon className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      <aside className="app-scroller hidden lg:fixed lg:inset-y-0 lg:top-14 lg:left-0 lg:z-20 lg:flex lg:w-64 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-border lg:bg-background">
        <nav aria-label="Menu utama" className="flex-1">
          <SidebarNavLinks items={visibleNav} pathname={pathname} />
        </nav>
      </aside>

      {menuOpen ? (
        <Sheet open onOpenChange={setMenuOpen}>
          <SheetContent aria-label="Navigasi seluler">
            <SheetHeader>
              <BrandMark
                schoolName={session.school.schoolName}
                logoSquareKey={session.school.logoSquareKey}
              />
              <SheetTitle>PRIMA Absensi</SheetTitle>
            </SheetHeader>
            <nav aria-label="Menu seluler" className="app-scroller flex-1 overflow-y-auto">
              <SidebarNavLinks
                items={visibleNav}
                pathname={pathname}
                onNavigate={() => setMenuOpen(false)}
              />
            </nav>
          </SheetContent>
        </Sheet>
      ) : null}

      <main id="main-content" className="px-4 py-6 lg:ms-64 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl space-y-8">{children}</div>
      </main>

      <AppModal
        open={logoutModalOpen}
        title="Masih ada catatan belum dikirim"
        locked={syncingBeforeLogout || loggingOut}
        onClose={() => setLogoutModalOpen(false)}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={syncingBeforeLogout || loggingOut}
              onClick={() => setLogoutModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="outline"
              disabled={syncingBeforeLogout || loggingOut}
              onClick={() => void performLogout()}
            >
              Keluar tanpa mengirim
            </Button>
            <Button
              variant="default"
              disabled={syncingBeforeLogout || loggingOut}
              onClick={() => void handleSyncThenLogout()}
            >
              {syncingBeforeLogout ? "Mengirim…" : "Kirim lalu keluar"}
            </Button>
          </>
        }
      >
        <p className="type-body">
          Ada <span className="tabular-nums">{pendingLogoutCount}</span> catatan kehadiran yang
          belum terkirim. Kirim dulu agar langsung tersimpan di sekolah.
        </p>
        <p className="type-body text-muted-foreground">
          Jika Anda keluar tanpa mengirim, catatan tetap aman di perangkat ini sampai Anda masuk
          lagi.
        </p>
      </AppModal>
    </div>
  );
}
