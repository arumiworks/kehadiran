// @vitest-environment jsdom
/** Tests ABS-31/ADP-P5 closed-day, scoped-holiday (`scopedClosedReason`), and range-mode flyer button disabling, Indonesian hints, and `downloadFlyerJpg` rejection */
import type { ClosedDaySummary } from "@shared/calendar";
import type { AttendanceReportResponse } from "@shared/reports";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFlyerJpg } from "@/routes/reports/run-report-exports";
import { ReportsPage } from "@/routes/reports-page";
import { session } from "./fixtures";

const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

const ACTIVE_REPORT: AttendanceReportResponse = {
  fromDate: "2026-06-04",
  toDate: "2026-06-04",
  academicYear: "2025/2026",
  rows: [
    {
      dateKey: "2026-06-04",
      classId: "2025-2026_7a",
      className: "7A",
      present: 27,
      late: 2,
      excused: 1,
      sick: 0,
      dispensasi: 0,
      absent: 0,
      unrecorded: 0,
      recordedCount: 30,
      totalArrivals: 29,
    },
  ],
  nextCursor: null,
  filteredCount: 1,
  totals: {
    present: 27,
    late: 2,
    excused: 1,
    sick: 0,
    dispensasi: 0,
    absent: 0,
    unrecorded: 0,
    recordedCount: 30,
    totalArrivals: 29,
  },
  visibleClasses: [{ classId: "2025-2026_7a", className: "7A" }],
  closedDays: [],
};

function makeClosedReport(closedDay: ClosedDaySummary): AttendanceReportResponse {
  return {
    ...ACTIVE_REPORT,
    fromDate: closedDay.dateKey,
    toDate: closedDay.dateKey,
    rows: [],
    filteredCount: 0,
    totals: {
      present: 0,
      late: 0,
      excused: 0,
      sick: 0,
      dispensasi: 0,
      absent: 0,
      unrecorded: 0,
      recordedCount: 0,
      totalArrivals: 0,
    },
    closedDays: [closedDay],
  };
}

function renderReportsPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ReportsPage session={session(["admin"])} />
    </QueryClientProvider>,
  );
}

function expectCleanCopy() {
  const text = document.body.textContent ?? "";
  expect(text).not.toContain("\u2014");
  expect(text).not.toMatch(ENGLISH);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Flyer rekap pada halaman /reports (ABS-31)", () => {
  it("mengaktifkan tombol Unduh flyer pada hari sekolah efektif", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(ACTIVE_REPORT)),
    );
    renderReportsPage();
    const button = await screen.findByRole("button", { name: "Unduh flyer" });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    expect(screen.queryByText(/Flyer tidak dibuat/)).toBeNull();
    expectCleanCopy();
  });

  it("menonaktifkan tombol Unduh flyer pada hari libur dengan alasan jelas", async () => {
    const holidayReport = makeClosedReport({
      dateKey: "2026-08-17",
      reasonType: "holiday",
      name: "Hari Kemerdekaan",
      kind: "national",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(holidayReport)),
    );
    renderReportsPage();
    const button = await screen.findByRole("button", { name: "Unduh flyer" });
    await waitFor(() =>
      expect(
        screen.getByText("Flyer tidak dibuat pada hari libur (Hari Kemerdekaan)."),
      ).toBeTruthy(),
    );
    expect(button).toHaveProperty("disabled", true);
    expectCleanCopy();
  });

  it("menonaktifkan tombol Unduh flyer pada hari non-efektif dengan alasan jelas", async () => {
    const sundayReport = makeClosedReport({
      dateKey: "2026-08-16",
      reasonType: "non_effective_day",
      name: "Hari Minggu bukan hari sekolah",
      kind: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(sundayReport)),
    );
    renderReportsPage();
    const button = await screen.findByRole("button", { name: "Unduh flyer" });
    await waitFor(() =>
      expect(
        screen.getByText("Flyer tidak dibuat karena hari Minggu bukan hari sekolah."),
      ).toBeTruthy(),
    );
    expect(button).toHaveProperty("disabled", true);
    expectCleanCopy();
  });

  it("menonaktifkan tombol Unduh flyer ketika kelas terdampak libur khusus", async () => {
    const scopedReport: AttendanceReportResponse = {
      ...ACTIVE_REPORT,
      rows: [],
      filteredCount: 0,
      scopedClosedReason: "Flyer tidak dibuat karena Kelas 7A libur khusus (Rapat Guru).",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(scopedReport)),
    );
    renderReportsPage();
    const button = await screen.findByRole("button", { name: "Unduh flyer" });
    await waitFor(() =>
      expect(
        screen.getByText("Flyer tidak dibuat karena Kelas 7A libur khusus (Rapat Guru)."),
      ).toBeTruthy(),
    );
    expect(button).toHaveProperty("disabled", true);
    expectCleanCopy();
  });

  it("menonaktifkan tombol Unduh flyer pada mode rentang tanggal", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(ACTIVE_REPORT)),
    );
    renderReportsPage();
    const periodSelect = await screen.findByLabelText("Periode");
    fireEvent.change(periodSelect, { target: { value: "range" } });
    const button = await screen.findByRole("button", { name: "Unduh flyer" });
    await waitFor(() =>
      expect(screen.getByText("Flyer hanya bisa dibuat untuk satu tanggal.")).toBeTruthy(),
    );
    expect(button).toHaveProperty("disabled", true);
    expectCleanCopy();
  });

  it("menolak downloadFlyerJpg pada hari libur dengan pesan bahasa Indonesia", async () => {
    const holidayReport = makeClosedReport({
      dateKey: "2026-08-17",
      reasonType: "holiday",
      name: "Hari Kemerdekaan",
      kind: "national",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/reports/attendance")) {
          return Response.json(holidayReport);
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }),
    );

    await expect(
      downloadFlyerJpg({
        session: session(["admin"]),
        filters: {
          periodMode: "single",
          dateKey: "2026-08-17",
          fromDate: "2026-08-17",
          toDate: "2026-08-17",
          classId: null,
          classLabel: "Semua kelas",
          sort: "dateKey",
          dir: "desc",
        },
      }),
    ).rejects.toThrow("Flyer tidak dibuat pada hari libur (Hari Kemerdekaan).");
  });

  it("menolak downloadFlyerJpg ketika scopedClosedReason terisi", async () => {
    const scopedReport: AttendanceReportResponse = {
      ...ACTIVE_REPORT,
      scopedClosedReason: "Flyer tidak dibuat karena Kelas 7A libur khusus.",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/api/reports/attendance")) {
          return Response.json(scopedReport);
        }
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        });
      }),
    );

    await expect(
      downloadFlyerJpg({
        session: session(["admin"]),
        filters: {
          periodMode: "single",
          dateKey: "2026-06-04",
          fromDate: "2026-06-04",
          toDate: "2026-06-04",
          classId: "2025-2026_7a",
          classLabel: "Kelas 7A",
          sort: "dateKey",
          dir: "desc",
        },
      }),
    ).rejects.toThrow("Flyer tidak dibuat karena Kelas 7A libur khusus.");
  });
});
