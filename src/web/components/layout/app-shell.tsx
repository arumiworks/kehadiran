import type { CarbonIconType } from "@carbon/icons-react";
import Calendar from "@carbon/icons-react/es/Calendar";
import ChartBar from "@carbon/icons-react/es/ChartBar";
import Education from "@carbon/icons-react/es/Education";
import Home from "@carbon/icons-react/es/Home";
import ListChecked from "@carbon/icons-react/es/ListChecked";
import Logout from "@carbon/icons-react/es/Logout";
import QrCode from "@carbon/icons-react/es/QrCode";
import Settings from "@carbon/icons-react/es/Settings";
import {
  Button,
  Content,
  Header,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  SideNav,
  SideNavItems,
  SideNavLink,
  SkipToContent,
} from "@carbon/react";
import { TZDate } from "@date-fns/tz";
import type { StaffRole } from "@shared/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { format } from "date-fns";
import { type ReactNode, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { BrandMark } from "@/components/brand-mark";
import { toast } from "@/components/toast";
import { hasAnyRole, logoutStaff, type MePayload } from "@/lib/auth";
import { signOutFirebaseClient } from "@/lib/firebase-auth";
import { clearLocalRoster, getPendingCountForStaff, loadLocalRoster } from "@/lib/scan-offline-db";
import { flushScanQueue } from "@/lib/scan-sync";

interface NavItem {
  to: string;
  label: string;
  icon: CarbonIconType;
  roles?: readonly StaffRole[];
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Beranda", icon: Home },
  { to: "/scan", label: "Pindai QR", icon: QrCode, roles: ["duty_teacher", "admin"] },
  {
    to: "/attendance",
    label: "Absensi kelas",
    icon: ListChecked,
    roles: ["homeroom_teacher", "tu", "headmaster", "admin"],
  },
  { to: "/students", label: "Data siswa", icon: Education, roles: ["tu", "admin"] },
  {
    to: "/reports",
    label: "Rekap",
    icon: ChartBar,
    roles: ["headmaster", "tu", "homeroom_teacher", "admin"],
  },
  { to: "/calendar", label: "Kalender sekolah", icon: Calendar, roles: ["admin"] },
  { to: "/admin", label: "Administrasi", icon: Settings, roles: ["admin"] },
];

interface AppShellProps {
  session: MePayload;
  children: ReactNode;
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
    <div className="min-h-dvh">
      <Header aria-label="PRIMA Absensi">
        <SkipToContent>Langsung ke isi halaman</SkipToContent>
        <HeaderMenuButton
          aria-label={menuOpen ? "Tutup menu" : "Buka menu"}
          aria-expanded={menuOpen}
          isActive={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        />
        <HeaderName as={Link} to="/" prefix="">
          <span className="flex items-center gap-3">
            <BrandMark
              schoolName={session.school.schoolName}
              logoSquareKey={session.school.logoSquareKey}
            />
            PRIMA Absensi
          </span>
        </HeaderName>
        <HeaderGlobalBar>
          <span className="type-body hidden items-center px-4 md:flex">{session.user.name}</span>
          <HeaderGlobalAction
            aria-label={loggingOut ? "Sedang keluar" : "Keluar"}
            tooltipAlignment="end"
            onClick={() => void handleLogout()}
          >
            <Logout size={20} />
          </HeaderGlobalAction>
        </HeaderGlobalBar>
        <SideNav
          aria-label="Menu utama"
          expanded={menuOpen}
          onSideNavBlur={() => setMenuOpen(false)}
          onOverlayClick={() => setMenuOpen(false)}
        >
          <SideNavItems>
            {visibleNav.map((item) => (
              <SideNavLink
                key={item.to}
                as={Link}
                to={item.to}
                large
                // Carbon melepas tautan dari urutan Tab saat menu ponsel tertutup, juga di laptop.
                tabIndex={0}
                renderIcon={item.icon}
                isActive={item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </SideNavLink>
            ))}
          </SideNavItems>
        </SideNav>
      </Header>

      <Content
        id="main-content"
        className="cds--layout--size-lg mt-12 px-4 py-6 lg:ms-64 lg:px-8 lg:py-8"
      >
        <div className="mx-auto max-w-6xl space-y-8">{children}</div>
      </Content>

      <AppModal
        open={logoutModalOpen}
        title="Masih ada catatan belum dikirim"
        locked={syncingBeforeLogout || loggingOut}
        onClose={() => setLogoutModalOpen(false)}
        footer={
          <>
            <Button
              kind="ghost"
              disabled={syncingBeforeLogout || loggingOut}
              onClick={() => setLogoutModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              kind="secondary"
              disabled={syncingBeforeLogout || loggingOut}
              onClick={() => void performLogout()}
            >
              Keluar tanpa mengirim
            </Button>
            <Button
              kind="primary"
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
