// @vitest-environment jsdom
/** Tests ABS-30/ADP-P5 Beranda dashboard questions, `Dispensasi`, `Belum hadir`, `"Data hari ini belum final"` notice, `(Hadir + Terlambat + Dispensasi)` formula caption, `"Lihat sebagai tabel"` toggles, closed-day mode, empty state, and duty-teacher scope */
import type { DashboardResponse } from "@shared/dashboard";
import type { StaffRole } from "@shared/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "@/router";
import { session } from "./fixtures";

vi.mock("@/routes/dashboard/dashboard-charts", () => ({
  ClassStackedBarChart: ({
    classes,
    onSelectClass,
  }: {
    classes: Array<{ classId: string; className: string }>;
    onSelectClass: (id: string) => void;
  }) => (
    <div data-testid="mock-class-chart">
      {classes.map((cls) => (
        <button key={cls.classId} type="button" onClick={() => onSelectClass(cls.classId)}>
          {cls.className}
        </button>
      ))}
    </div>
  ),
  AttendanceTrendLineChart: ({ points }: { points: Array<{ dateKey: string }> }) => (
    <div data-testid="mock-trend-chart">{points.length} hari</div>
  ),
  ArrivalHistogramChart: ({ buckets }: { buckets: Array<{ label: string }> }) => (
    <div data-testid="mock-arrival-chart">{buckets.length} rentang</div>
  ),
}));

const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

function makeDashboardData(overrides?: Partial<DashboardResponse>): DashboardResponse {
  return {
    scope: "school",
    todayDateKey: "2026-08-18",
    todayWeekday: "tue",
    academicYear: "2026/2027",
    lateThresholdTime: "07:00",
    isSchoolDay: true,
    closedReasonType: null,
    holidayName: null,
    selectedClassId: null,
    visibleClasses: [
      { classId: "2026-2027_7a", className: "7A" },
      { classId: "2026-2027_8b", className: "8B" },
    ],
    today: {
      activeStudents: 20,
      present: 17,
      late: 2,
      excused: 0,
      sick: 0,
      absent: 0,
      unrecorded: 1,
      arrivedCount: 19,
      arrivedPercent: 95,
    },
    classesToday: [
      {
        classId: "2026-2027_7a",
        className: "7A",
        activeStudents: 10,
        present: 9,
        late: 1,
        excused: 0,
        sick: 0,
        absent: 0,
        unrecorded: 0,
      },
      {
        classId: "2026-2027_8b",
        className: "8B",
        activeStudents: 10,
        present: 8,
        late: 1,
        excused: 0,
        sick: 0,
        absent: 0,
        unrecorded: 1,
      },
    ],
    trend30Days: [
      {
        dateKey: "2026-08-15",
        label: "15 Agt",
        arrivedCount: 18,
        activeStudents: 20,
        arrivedPercent: 90,
        present: 17,
        late: 1,
        excused: 1,
        sick: 0,
        absent: 0,
        unrecorded: 1,
      },
      {
        dateKey: "2026-08-18",
        label: "18 Agt",
        arrivedCount: 19,
        activeStudents: 20,
        arrivedPercent: 95,
        present: 17,
        late: 2,
        excused: 0,
        sick: 0,
        absent: 0,
        unrecorded: 1,
      },
    ],
    arrivalHistogram: [
      { startHHmm: "06:50", endHHmm: "07:00", label: "06.50", count: 17, isLateBucket: false },
      { startHHmm: "07:00", endHHmm: "07:10", label: "07.00", count: 2, isLateBucket: true },
    ],
    hasAnyRecords: true,
    ...overrides,
  };
}

let activeRoles: StaffRole[];
let dashboardPayload: DashboardResponse;

function expectCleanCopy() {
  const words = [...document.body.querySelectorAll<HTMLElement>("*")].flatMap((node) => [
    ...[...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.nodeValue),
    node.getAttribute("aria-label"),
    node.getAttribute("title"),
    node.getAttribute("placeholder"),
  ]);
  expect(words.filter((word) => word && ENGLISH.test(word))).toEqual([]);
  expect(words.filter((word) => word?.includes("—"))).toEqual([]);
  const primaryButtons = [
    ...document.body.querySelectorAll<HTMLElement>('[data-primary-action="true"]'),
  ];
  expect(primaryButtons.length).toBeLessThanOrEqual(1);
}

async function renderHome() {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
}

describe("Beranda dashboard section (ABS-30)", () => {
  beforeEach(() => {
    activeRoles = ["admin"];
    dashboardPayload = makeDashboardData();
    vi.stubGlobal("scrollTo", () => undefined);
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query.includes("min-width"),
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          addListener: () => undefined,
          removeListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const raw = input instanceof Request ? input.url : String(input);
      const url = new URL(raw, "http://localhost");
      if (url.pathname === "/api/me") {
        return Response.json(session(activeRoles));
      }
      if (url.pathname === "/api/dashboard") {
        return Response.json(dashboardPayload);
      }
      return Response.json({ message: "Tidak ditemukan." }, { status: 404 });
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("menampilkan 4 pertanyaan, angka utama Indonesia, toggle tabel, tautan kelas, dan tanpa teks Inggris", async () => {
    await renderHome();

    expect(
      await screen.findByRole("heading", { name: "Sudah berapa yang datang hari ini?" }),
    ).toBeTruthy();
    expect(screen.getByText("19 dari 20 siswa hadir")).toBeTruthy();
    expect(screen.getByText("95,0% hadir atau terlambat")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Bagaimana tiap kelas hari ini?" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Apakah kehadiran membaik?" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kapan siswa datang?" })).toBeTruthy();
    expect(
      screen.getByText(
        /Persentase kehadiran = \(Hadir \+ Terlambat \+ Dispensasi\) dibagi siswa pada hari sekolah efektif/,
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText("Filter kelas")).toBeTruthy();
    expect(await screen.findByTestId("mock-class-chart")).toBeTruthy();

    const toggles = screen.getAllByRole("button", { name: "Lihat sebagai tabel" });
    expect(toggles).toHaveLength(3);
    fireEvent.click(toggles[0] as HTMLElement);

    const classTable = await screen.findByRole("table", {
      name: "Ringkasan kehadiran per kelas hari ini",
    });
    expect(within(classTable).getByRole("columnheader", { name: "No." })).toBeTruthy();
    expect(within(classTable).getByRole("columnheader", { name: "Dispensasi" })).toBeTruthy();
    expect(within(classTable).getByRole("columnheader", { name: "Belum hadir" })).toBeTruthy();
    const link7a = within(classTable).getByRole("link", { name: "7A" });
    expect(link7a.getAttribute("href")).toBe("/attendance?dateKey=2026-08-18&classId=2026-2027_7a");

    expectCleanCopy();
  });

  it("menampilkan pemberitahuan data belum final dan hitungan Dispensasi", async () => {
    dashboardPayload = makeDashboardData({
      isFinal: false,
      closeScanTime: "08:00",
      todayNotFinalNotice: "Data hari ini belum final (pukul 08.00 WIB)",
      today: {
        activeStudents: 20,
        present: 15,
        late: 2,
        dispensasi: 2,
        excused: 0,
        sick: 0,
        absent: 0,
        unrecorded: 1,
        belumHadir: 1,
        effectiveSchoolStudents: 19,
        attendanceCount: 19,
        attendancePercent: 100,
        arrivedCount: 17,
        arrivedPercent: 85,
      },
    });

    await renderHome();

    expect(await screen.findByText("Data hari ini belum final (pukul 08.00 WIB)")).toBeTruthy();
    expect(screen.getByText("19 dari 19 siswa hadir")).toBeTruthy();
    expect(screen.getByText("100% hadir, terlambat, atau dispensasi")).toBeTruthy();
    expect(screen.getByText("Dispensasi")).toBeTruthy();
    expectCleanCopy();
  });

  it("menyembunyikan bagian 1, 2, dan 4 pada hari libur sambil mempertahankan tren 30 hari", async () => {
    dashboardPayload = makeDashboardData({
      isSchoolDay: false,
      closedReasonType: "holiday",
      holidayName: "Hari Kemerdekaan",
      classesToday: [],
      arrivalHistogram: [],
    });

    await renderHome();

    expect(await screen.findByText("Hari libur: Hari Kemerdekaan")).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Sudah berapa yang datang hari ini?" }),
    ).toBeNull();
    expect(screen.queryByRole("heading", { name: "Bagaimana tiap kelas hari ini?" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Kapan siswa datang?" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Apakah kehadiran membaik?" })).toBeTruthy();
    expectCleanCopy();
  });

  it("menampilkan satu kalimat kosong ketika belum ada catatan sama sekali", async () => {
    dashboardPayload = makeDashboardData({
      hasAnyRecords: false,
      today: {
        activeStudents: 0,
        present: 0,
        late: 0,
        excused: 0,
        sick: 0,
        absent: 0,
        unrecorded: 0,
        arrivedCount: 0,
        arrivedPercent: 0,
      },
      classesToday: [],
      trend30Days: [],
      arrivalHistogram: [],
    });

    await renderHome();

    const empties = await screen.findAllByText("Belum ada catatan kehadiran untuk ditampilkan.");
    expect(empties.length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByTestId("mock-class-chart")).toBeNull();
    expect(screen.queryByTestId("mock-trend-chart")).toBeNull();
    expect(screen.queryByTestId("mock-arrival-chart")).toBeNull();
    expectCleanCopy();
  });

  it("membatasi tampilan guru piket pada kedatangan hari ini saja dan menjaga Pindai QR sebagai tombol utama", async () => {
    activeRoles = ["duty_teacher"];
    dashboardPayload = makeDashboardData({
      scope: "duty",
      visibleClasses: [],
      classesToday: [],
      trend30Days: [],
    });

    await renderHome();

    expect(
      await screen.findByRole("heading", { name: "Sudah berapa yang datang hari ini?" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kapan siswa datang?" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Bagaimana tiap kelas hari ini?" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Apakah kehadiran membaik?" })).toBeNull();
    expect(screen.queryByLabelText("Filter kelas")).toBeNull();
    expect(screen.getByRole("link", { name: "Buka Pindai QR" })).toBeTruthy();
    expectCleanCopy();
  });

  it("menampilkan kalimat penyiapan data bertahap saat trendPendingDays terisi", async () => {
    dashboardPayload = makeDashboardData({
      trendPendingDays: 21,
    });

    await renderHome();

    expect(
      await screen.findByText(
        "Data 21 hari sekolah sebelumnya masih disiapkan dan akan muncul bertahap.",
      ),
    ).toBeTruthy();
    expect(await screen.findByTestId("mock-trend-chart")).toBeTruthy();
    expectCleanCopy();
  });

  it("menampilkan kalimat tren belum tersedia tanpa kalimat kosong saat trendUnavailable true", async () => {
    dashboardPayload = makeDashboardData({
      hasAnyRecords: false,
      trend30Days: [],
      trendUnavailable: true,
    });

    await renderHome();

    expect(
      await screen.findByText("Tren 30 hari belum bisa dimuat. Angka hari ini tetap berlaku."),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Sudah berapa yang datang hari ini?" }),
    ).toBeTruthy();
    expect(screen.getByText("19 dari 20 siswa hadir")).toBeTruthy();
    const trendSection = screen
      .getByRole("heading", { name: "Apakah kehadiran membaik?" })
      .closest("section");
    expect(trendSection).toBeTruthy();
    expect(
      within(trendSection as HTMLElement).queryByText(
        "Belum ada catatan kehadiran untuk ditampilkan.",
      ),
    ).toBeNull();
    expect(screen.queryByTestId("mock-trend-chart")).toBeNull();
    expectCleanCopy();
  });
});
