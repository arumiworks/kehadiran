// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterErrorFallback } from "@/router";
import { BackupsTab } from "@/routes/admin/backups-tab";

describe("stale-tab recovery and backup last-run status (PR 2)", () => {
  const originalLocation = window.location;
  let reloadMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.sessionStorage.clear();
    reloadMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadMock },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("reloads once on a missing route chunk and then renders the plain-Indonesian error screen with Muat ulang", async () => {
    const chunkError = new TypeError(
      "Failed to fetch dynamically imported module: https://example.test/assets/missing-chunk.js",
    );
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const makeTestRouter = () => {
      const rootRoute = createRootRoute({ component: () => <Outlet /> });
      const missingRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: "/missing",
        component: lazyRouteComponent(() => Promise.reject(chunkError)),
      });
      return createRouter({
        routeTree: rootRoute.addChildren([missingRoute]),
        history: createMemoryHistory({ initialEntries: ["/missing"] }),
        defaultErrorComponent: RouterErrorFallback,
      });
    };

    // First load: triggers one reload and records reload guard in sessionStorage.
    render(<RouterProvider router={makeTestRouter()} />);
    await waitFor(() => {
      expect(reloadMock).toHaveBeenCalledTimes(1);
    });
    expect(window.sessionStorage.getItem(`tanstack_router_reload:${chunkError.message}`)).toBe("1");

    cleanup();

    // Second load after reload: does NOT reload again; shows Indonesian fallback with Muat ulang button.
    render(<RouterProvider router={makeTestRouter()} />);
    const heading = await screen.findByText("Halaman belum bisa dimuat");
    expect(heading).toBeTruthy();
    expect(reloadMock).toHaveBeenCalledTimes(1);

    const button = screen.getByRole("button", { name: "Muat ulang" });
    fireEvent.click(button);
    expect(reloadMock).toHaveBeenCalledTimes(2);
    consoleSpy.mockRestore();
  });

  it("displays last backup time and ok/failed status on Admin BackupsTab", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            backups: [],
            latest: null,
            retentionDays: 1095,
            lastRun: {
              ranAt: "2026-12-31T15:00:00.000Z",
              trigger: "scheduled",
              status: "ok",
              backupId: "bulanan-2026-12",
              reusedExisting: false,
              error: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            backups: [],
            latest: null,
            retentionDays: 1095,
            lastRun: {
              ranAt: "2026-12-31T15:00:00.000Z",
              trigger: "scheduled",
              status: "failed",
              backupId: null,
              reusedExisting: false,
              error: "Penyimpanan penuh.",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    const client1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client1}>
        <BackupsTab timeZone="Asia/Jakarta" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/Cadangan terakhir:/)).toBeTruthy();
    expect(screen.getByText(/Berhasil/)).toBeTruthy();

    cleanup();

    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client2}>
        <BackupsTab timeZone="Asia/Jakarta" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Cadangan terakhir gagal dibuat")).toBeTruthy();
    expect(screen.getByText(/Penyimpanan penuh\./)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
