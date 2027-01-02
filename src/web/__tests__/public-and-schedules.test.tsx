// @vitest-environment jsdom
/** Tests ADP-P6 `/publik` zero-PII overview, `"Data hari ini belum final"`, closed-day and scoped-holiday notices, read-only timetable rendering, strict plain-text XSS escaping (`<script>`, `<img onerror>`, `<b>`), `/schedules` for staff and admin, and `/admin` **Pengumuman**, **Mata pelajaran**, and **Jadwal kelas** tabs */
import type { StaffRole } from "@shared/domain";
import type { PublicOverview } from "@shared/public-info";
import { DEFAULT_PRIVACY_NOTICE_TEXT } from "@shared/schemas";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "@/router";
import { API_RESPONSES, session } from "./fixtures";

const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

let roles: StaffRole[] | null;

beforeEach(() => {
  roles = ["admin"];
  vi.spyOn(console, "error");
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = input instanceof Request ? input.url : String(input);
    const path = new URL(raw, "http://localhost").pathname;
    const method = init?.method ?? "GET";
    if (path === "/api/me") {
      return roles
        ? Response.json(session(roles))
        : Response.json({ message: "Sesi masuk tidak ditemukan." }, { status: 401 });
    }
    const body = method === "GET" ? API_RESPONSES[path] : undefined;
    return body
      ? Response.json(body)
      : Response.json({ message: `Tidak ada data uji untuk ${path}.` }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openScreen(path: string, heading: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: heading });
}

function visible(selector: string, root = document.body): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

function primaryButtons(root = document.body) {
  return visible('[data-primary-action="true"]', root).map((node) => node.textContent);
}

function expectCleanScreen(options?: { allowHtmlInText?: boolean }) {
  const words = visible("*").flatMap((node) => [
    ...[...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.nodeValue),
    node.getAttribute("aria-label"),
    node.getAttribute("title"),
    node.getAttribute("placeholder"),
  ]);
  if (!options?.allowHtmlInText) {
    expect(words.filter((word) => word && ENGLISH.test(word))).toEqual([]);
  }
  expect(words.filter((word) => word?.includes("—"))).toEqual([]);
  expect(document.querySelector('[class*="cds--"]')).toBeNull();

  const unnamed = visible("input, select, textarea").filter(
    (field) =>
      field.getAttribute("aria-hidden") !== "true" &&
      !(field as HTMLInputElement).labels?.length &&
      !field.getAttribute("aria-label") &&
      !field.getAttribute("aria-labelledby"),
  );
  expect(unnamed.map((field) => field.outerHTML)).toEqual([]);

  const ids = [...document.querySelectorAll("[id]")].map((node) => node.id);
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);

  const errors = vi.mocked(console.error).mock.calls.map((call) => call.map(String).join(" "));
  expect(errors.filter((error) => !error.includes("search"))).toEqual([]);
}

describe("public pages (/publik), staff schedules (/schedules), and admin CRUD tabs", () => {
  it("renders unauthenticated /publik with school info, announcements, not-final notice, scoped holiday, schedule, and privacy footer", async () => {
    roles = null;
    await openScreen("/publik", "SMP Negeri 1 Dawe Kudus");

    expect(screen.getByText("Upacara bendera Senin pagi")).toBeTruthy();
    expect(screen.getByText("Data hari ini belum final (pukul 07.20 WIB)")).toBeTruthy();
    expect(screen.getAllByText("Libur: Kunjungan belajar 7B").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Matematika").length).toBeGreaterThan(0);
    expect(screen.getByText(DEFAULT_PRIVACY_NOTICE_TEXT)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Masuk staf" })).toBeTruthy();
    expect(primaryButtons()).toEqual([]);
    expectCleanScreen();
  });

  it("renders announcement HTML/script strings strictly as escaped plain text (zero XSS)", async () => {
    roles = null;
    const xssTitle = `<script>window.__xss=1</script>Judul <b>Aman</b>`;
    const xssBody = `<img src="x" onerror="window.__xss=2" /><script>window.__xss=3</script>Isi polos.`;
    const baseOverview = API_RESPONSES["/api/public/overview"] as PublicOverview;
    const baseFetch = globalThis.fetch;

    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : String(input);
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/public/overview") {
        return Response.json({
          ...baseOverview,
          announcements: [
            {
              id: "ann-xss",
              title: xssTitle,
              body: xssBody,
              publishStartAt: null,
              publishEndAt: null,
              updatedAt: "2026-07-15T00:00:00.000Z",
            },
          ],
        } satisfies PublicOverview);
      }
      return baseFetch(input, init);
    });

    await openScreen("/publik", "SMP Negeri 1 Dawe Kudus");
    expect(screen.getByText(xssTitle)).toBeTruthy();
    expect(screen.getByText(xssBody)).toBeTruthy();
    expect(document.querySelectorAll("script")).toHaveLength(0);
    expect(document.querySelectorAll("b")).toHaveLength(0);
    expect(document.querySelectorAll('img[src="x"]')).toHaveLength(0);
    expect((window as unknown as { __xss?: unknown }).__xss).toBeUndefined();
    expectCleanScreen({ allowHtmlInText: true });
  });

  it("shows closed-day notice on /publik when today is not a school day", async () => {
    roles = null;
    const baseOverview = API_RESPONSES["/api/public/overview"] as PublicOverview;
    const baseFetch = globalThis.fetch;

    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : String(input);
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/public/overview") {
        return Response.json({
          ...baseOverview,
          todayAttendance: baseOverview.todayAttendance
            ? {
                ...baseOverview.todayAttendance,
                isSchoolDay: false,
                isFinal: true,
                todayNotFinalNotice: null,
                closedReasonType: "holiday",
                holidayName: "Hari Kemerdekaan",
              }
            : null,
        } satisfies PublicOverview);
      }
      return baseFetch(input, init);
    });

    await openScreen("/publik", "SMP Negeri 1 Dawe Kudus");
    expect(screen.getByText("Hari libur: Hari Kemerdekaan")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Rekap kehadiran hari ini per kelas" })).toBeNull();
    expectCleanScreen();
  });

  it("renders read-only /schedules for duty_teacher without manage link and with manage link for admin", async () => {
    roles = ["duty_teacher"];
    await openScreen("/schedules", "Jadwal kelas");
    expect((await screen.findAllByText("Matematika")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Kelola jadwal" })).toBeNull();
    expect(primaryButtons()).toEqual([]);
    expectCleanScreen();
    cleanup();

    roles = ["admin"];
    await openScreen("/schedules", "Jadwal kelas");
    expect((await screen.findAllByText("Matematika")).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Kelola jadwal" })).toBeTruthy();
    expect(primaryButtons()).toEqual([]);
    expectCleanScreen();
  });

  it("opens Admin Pengumuman, Mata pelajaran, and Jadwal kelas tabs cleanly with <=1 primary button per view/dialog", async () => {
    roles = ["admin"];
    await openScreen("/admin", "Administrasi");

    // Pengumuman tab + dialog
    fireEvent.click(await screen.findByRole("tab", { name: "Pengumuman" }));
    const annTable = await screen.findByRole("table", { name: "Daftar pengumuman" });
    expect(within(annTable).getByText("Upacara bendera Senin pagi")).toBeTruthy();
    expect(primaryButtons()).toEqual(["Tambah pengumuman"]);
    expectCleanScreen();

    fireEvent.click(screen.getByRole("button", { name: "Tambah pengumuman" }));
    const annDialog = (
      await screen.findByRole("heading", { name: "Tambah pengumuman" })
    ).closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(annDialog).toBeTruthy();
    expect(primaryButtons(annDialog ?? document.body)).toEqual(["Simpan pengumuman"]);
    expectCleanScreen();
    fireEvent.click(within(annDialog ?? document.body).getByRole("button", { name: "Batal" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Tambah pengumuman" })).toBeNull(),
    );

    // Mata pelajaran tab + dialog
    fireEvent.click(screen.getByRole("tab", { name: "Mata pelajaran" }));
    const subTable = await screen.findByRole("table", { name: "Daftar mata pelajaran" });
    expect(within(subTable).getByText("Matematika")).toBeTruthy();
    expect(primaryButtons()).toEqual(["Tambah mata pelajaran"]);
    expectCleanScreen();

    fireEvent.click(screen.getByRole("button", { name: "Tambah mata pelajaran" }));
    const subDialog = (
      await screen.findByRole("heading", { name: "Tambah mata pelajaran" })
    ).closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(subDialog).toBeTruthy();
    expect(primaryButtons(subDialog ?? document.body)).toEqual(["Simpan mata pelajaran"]);
    expectCleanScreen();
    fireEvent.click(within(subDialog ?? document.body).getByRole("button", { name: "Batal" }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Tambah mata pelajaran" })).toBeNull(),
    );

    // Jadwal kelas tab
    fireEvent.click(screen.getByRole("tab", { name: "Jadwal kelas" }));
    await screen.findByRole("table", { name: "Editor jadwal kelas" });
    expect(primaryButtons()).toEqual(["Simpan jadwal kelas"]);
    expectCleanScreen();
  });
});
