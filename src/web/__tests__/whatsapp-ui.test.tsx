// @vitest-environment jsdom
/** Tests ADP-P7 `/admin` **Notifikasi WhatsApp** tab (missing-key state, settings save, template edit modal + live fictional preview, test send with masked phone toast, outbox filter/retry/cancel, single primary action, plain Indonesian copy) and `WaHoldBanner` on `/` and `/scan` (admin/duty teacher only, release/cancel modals, `<= 1` primary button) */
import { TZDate } from "@date-fns/tz";
import type { StaffRole } from "@shared/domain";
import {
  DEFAULT_WA_TEMPLATES,
  WA_EVENT_TYPES,
  type WaHoldRecord,
  type WaHoldTodayResponse,
  type WaOutboxListResponse,
  type WaOutboxRecord,
  type WaSettings,
  type WaTemplateRecord,
} from "@shared/whatsapp";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { format } from "date-fns";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "@/router";
import { API_RESPONSES, session } from "./fixtures";

/** Prevent English UI defaults from reaching staff. */
const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

const FORBIDDEN_TECH_TERMS = /\b(firestore|r2|hono|cloudflare|worker|token|secret)\b/i;

const RAW_PALETTE_CLASS =
  /\b(bg|text|border|ring)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;

const TODAY_SCHOOL_KEY = format(new TZDate(new Date(), "Asia/Jakarta"), "yyyy-MM-dd");

let roles: StaffRole[] | null;
let requests: { path: string; search: string; method: string; body: unknown }[];
let waSettingsState: WaSettings;
let waTemplatesState: WaTemplateRecord[];
let waOutboxState: WaOutboxListResponse;
let waHoldTodayState: WaHoldTodayResponse;

function makeTemplates(): WaTemplateRecord[] {
  return WA_EVENT_TYPES.map((eventType) => ({
    eventType,
    enabled: DEFAULT_WA_TEMPLATES[eventType].enabled,
    body: DEFAULT_WA_TEMPLATES[eventType].body,
    updatedBy: null,
    updatedByName: null,
    updatedAt: null,
  }));
}

function makeHold(overrides: Partial<WaHoldRecord> = {}): WaHoldRecord {
  return {
    id: `${TODAY_SCHOOL_KEY}_tidak_hadir`,
    dateKey: TODAY_SCHOOL_KEY,
    eventType: "tidak_hadir",
    reason: "below_floor",
    recordedPercent: 28,
    recordedArrivals: 14,
    requiredStudents: 50,
    unsyncedSessions: 0,
    floorPercent: 50,
    status: "held",
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    queuedCount: null,
    createdAt: "2026-07-15T02:00:00.000Z",
    updatedAt: "2026-07-15T02:00:00.000Z",
    ...overrides,
  };
}

function makeOutboxItem(overrides: Partial<WaOutboxRecord> = {}): WaOutboxRecord {
  return {
    id: "out-1",
    idempotencyKey: "scan_masuk:student-1:2026-07-15",
    studentId: "student-1",
    studentName: "Aisyah Putri Ramadhani",
    className: "7A",
    dateKey: TODAY_SCHOOL_KEY,
    eventType: "scan_masuk",
    sourceType: "qr_scan",
    sourceId: "scan-1",
    recipientPhone: "6281234567890",
    messageBody: "Pesan uji kehadiran siswa.",
    status: "sent",
    attempts: 1,
    nextAttemptAt: null,
    sentAt: "2026-07-15T00:15:00.000Z",
    providerMessageId: "prov-1",
    lastError: null,
    createdAt: "2026-07-15T00:14:00.000Z",
    updatedAt: "2026-07-15T00:15:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  roles = ["admin"];
  requests = [];
  waSettingsState = {
    waEnabled: false,
    waDelayMinutes: 60,
    waArrivalFloorPercent: 50,
    hasFonnteToken: true,
  };
  waTemplatesState = makeTemplates();
  waOutboxState = {
    items: [
      makeOutboxItem({
        id: "out-failed-today",
        studentName: "Bima Adi Nugraha",
        className: "7A",
        dateKey: TODAY_SCHOOL_KEY,
        eventType: "tidak_hadir",
        status: "failed",
        attempts: 3,
        sentAt: null,
        lastError: "Layanan tujuan sedang sibuk.",
      }),
      makeOutboxItem({
        id: "out-failed-past",
        studentName: "Citra Lestari",
        className: "7B",
        dateKey: "2025-01-10",
        eventType: "tidak_hadir",
        status: "failed",
        attempts: 3,
        sentAt: null,
        lastError: "Gagal terkirim sebelumnya.",
      }),
      makeOutboxItem({
        id: "out-pending",
        studentName: "Dika Pratama",
        className: "7A",
        dateKey: TODAY_SCHOOL_KEY,
        eventType: "scan_masuk",
        status: "pending",
        attempts: 0,
        sentAt: null,
        lastError: null,
      }),
    ],
    nextCursor: null,
    totalCount: 3,
    counts: { pending: 1, sent: 0, failed: 2, cancelled: 0 },
  };
  waHoldTodayState = {
    dateKey: TODAY_SCHOOL_KEY,
    hold: null,
    waArrivalFloorPercent: 50,
  };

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
    const parsedUrl = new URL(raw, "http://localhost");
    const path = parsedUrl.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const rawBody = typeof init?.body === "string" ? init.body : null;
    requests.push({
      path,
      search: parsedUrl.search,
      method,
      body: rawBody ? JSON.parse(rawBody) : null,
    });

    if (path === "/api/me") {
      return roles
        ? Response.json(session(roles))
        : Response.json({ message: "Sesi masuk tidak ditemukan." }, { status: 401 });
    }

    if (path === "/api/admin/wa/settings") {
      if (method === "GET") {
        return Response.json({ settings: waSettingsState });
      }
      if (method === "PUT") {
        const body = rawBody ? (JSON.parse(rawBody) as Partial<WaSettings>) : {};
        waSettingsState = {
          ...waSettingsState,
          waEnabled: Boolean(body.waEnabled),
          waDelayMinutes: Number(body.waDelayMinutes ?? waSettingsState.waDelayMinutes),
          waArrivalFloorPercent: Number(
            body.waArrivalFloorPercent ?? waSettingsState.waArrivalFloorPercent,
          ),
        };
        return Response.json({ settings: waSettingsState });
      }
    }

    if (path === "/api/admin/wa/templates" && method === "GET") {
      return Response.json({ templates: waTemplatesState });
    }

    if (path.startsWith("/api/admin/wa/templates/") && method === "PUT") {
      const eventType = path.replace("/api/admin/wa/templates/", "");
      const body = rawBody ? (JSON.parse(rawBody) as { enabled: boolean; body: string }) : null;
      const updated: WaTemplateRecord = {
        eventType: eventType as WaTemplateRecord["eventType"],
        enabled: Boolean(body?.enabled),
        body: body?.body ?? "",
        updatedBy: "staff-admin",
        updatedByName: "Rina Kusuma, S.Pd.",
        updatedAt: "2026-07-15T01:00:00.000Z",
      };
      waTemplatesState = waTemplatesState.map((item) =>
        item.eventType === updated.eventType ? updated : item,
      );
      return Response.json({ template: updated });
    }

    if (path === "/api/admin/wa/test" && method === "POST") {
      return Response.json({
        ok: true,
        maskedPhone: "081****7890",
        providerMessageId: "test-msg-1",
      });
    }

    if (path === "/api/admin/wa/outbox" && method === "GET") {
      return Response.json(waOutboxState);
    }

    const retryMatch = /^\/api\/admin\/wa\/outbox\/([^/]+)\/retry$/.exec(path);
    if (retryMatch?.[1] && method === "POST") {
      const id = retryMatch[1];
      const existing = waOutboxState.items.find((item) => item.id === id) ?? makeOutboxItem({ id });
      const updated: WaOutboxRecord = { ...existing, status: "pending", lastError: null };
      waOutboxState = {
        ...waOutboxState,
        items: waOutboxState.items.map((item) => (item.id === id ? updated : item)),
      };
      return Response.json({ item: updated });
    }

    const cancelMatch = /^\/api\/admin\/wa\/outbox\/([^/]+)\/cancel$/.exec(path);
    if (cancelMatch?.[1] && method === "POST") {
      const id = cancelMatch[1];
      const existing = waOutboxState.items.find((item) => item.id === id) ?? makeOutboxItem({ id });
      const updated: WaOutboxRecord = { ...existing, status: "cancelled" };
      waOutboxState = {
        ...waOutboxState,
        items: waOutboxState.items.map((item) => (item.id === id ? updated : item)),
      };
      return Response.json({ item: updated });
    }

    if (path === "/api/wa/holds/today" && method === "GET") {
      return Response.json(waHoldTodayState);
    }

    const releaseHoldMatch = /^\/api\/wa\/holds\/([^/]+)\/release$/.exec(path);
    if (releaseHoldMatch?.[1] && method === "POST") {
      const updatedHold = makeHold({
        dateKey: releaseHoldMatch[1],
        status: "released",
        queuedCount: 5,
      });
      waHoldTodayState = { ...waHoldTodayState, hold: updatedHold };
      return Response.json({
        hold: updatedHold,
        queuedCount: 5,
        skippedNoPhoneCount: 2,
      });
    }

    const cancelHoldMatch = /^\/api\/wa\/holds\/([^/]+)\/cancel$/.exec(path);
    if (cancelHoldMatch?.[1] && method === "POST") {
      const updatedHold = makeHold({
        dateKey: cancelHoldMatch[1],
        status: "cancelled",
      });
      waHoldTodayState = { ...waHoldTodayState, hold: updatedHold };
      return Response.json({ hold: updatedHold });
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
      <Toaster />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: heading }, { timeout: 5000 });
}

function visible(selector: string, root = document.body): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

function primaryButtons(root = document.body) {
  return visible('[data-primary-action="true"]', root).map((node) => node.textContent);
}

function expectCleanScreen() {
  const words = visible("*").flatMap((node) => [
    ...[...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.nodeValue),
    node.getAttribute("aria-label"),
    node.getAttribute("title"),
    node.getAttribute("placeholder"),
  ]);
  expect(words.filter((word) => word && ENGLISH.test(word))).toEqual([]);
  expect(words.filter((word) => word?.includes("—"))).toEqual([]);
  expect(words.filter((word) => word && FORBIDDEN_TECH_TERMS.test(word))).toEqual([]);
  expect(document.querySelector('[class*="cds--"]')).toBeNull();

  const styledNodes = visible("[class]");
  const badClasses = styledNodes
    .map((node) => node.getAttribute("class") ?? "")
    .filter((cls) => RAW_PALETTE_CLASS.test(cls) || /\bborder-l-[24]\b/.test(cls));
  expect(badClasses).toEqual([]);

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

describe("admin Notifikasi WhatsApp tab", () => {
  it("shows missing key warning and disables enable checkbox and test-send button", async () => {
    waSettingsState = { ...waSettingsState, hasFonnteToken: false, waEnabled: false };
    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Notifikasi WhatsApp" }));

    await screen.findByText(
      "Kunci layanan WhatsApp belum dipasang di server. Hubungi pengelola server sebelum mengaktifkan notifikasi.",
    );

    const enabledCheckbox = screen.getByLabelText("Aktifkan notifikasi WhatsApp");
    expect((enabledCheckbox as HTMLButtonElement).disabled).toBe(true);

    const testSendButton = screen.getByRole("button", { name: "Kirim pesan uji" });
    expect((testSendButton as HTMLButtonElement).disabled).toBe(true);

    expect(primaryButtons()).toEqual(["Simpan pengaturan"]);
    expectCleanScreen();
  });

  it("saves settings, edits a template with live preview, sends test message, filters outbox, retries today failed item, and cancels pending item", async () => {
    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Notifikasi WhatsApp" }));

    await screen.findByText("Layanan WhatsApp siap dipakai");
    expect(primaryButtons()).toEqual(["Simpan pengaturan"]);

    // Save settings
    fireEvent.click(screen.getByLabelText("Aktifkan notifikasi WhatsApp"));
    fireEvent.change(screen.getByLabelText("Jeda kirim pesan tidak hadir (menit)"), {
      target: { value: "90" },
    });
    fireEvent.change(screen.getByLabelText("Batas minimal kedatangan (%)"), {
      target: { value: "60" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan pengaturan" }));

    await waitFor(() => {
      expect(
        requests.find((req) => req.path === "/api/admin/wa/settings" && req.method === "PUT"),
      ).toMatchObject({
        body: {
          waEnabled: true,
          waDelayMinutes: 90,
          waArrivalFloorPercent: 60,
        },
      });
    });

    // Edit template in AppModal with live fictional preview
    fireEvent.click(screen.getByRole("button", { name: "Ubah templat Pindai masuk" }));
    const heading = await screen.findByRole("heading", { name: "Ubah templat Pindai masuk" });
    const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (!dialog) {
      return;
    }

    expect(primaryButtons(dialog)).toEqual(["Simpan templat"]);
    expect(
      within(dialog).getByText(
        "Yth. Orang tua/wali Aisyah Putri Ramadhani (7A), ananda tercatat Hadir di SMP Negeri 1 Dawe Kudus pada 15 Juli 2026 pukul 06.55 WIB.",
      ),
    ).toBeTruthy();
    expectCleanScreen();

    fireEvent.change(within(dialog).getByLabelText("Isi pesan"), {
      target: { value: "Halo {nama} kelas {kelas}, status {status} di {sekolah}." },
    });
    expect(
      within(dialog).getByText(
        "Halo Aisyah Putri Ramadhani kelas 7A, status Hadir di SMP Negeri 1 Dawe Kudus.",
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan templat" }));
    await waitFor(() => {
      expect(
        requests.find(
          (req) => req.path === "/api/admin/wa/templates/scan_masuk" && req.method === "PUT",
        ),
      ).toMatchObject({
        body: {
          enabled: true,
          body: "Halo {nama} kelas {kelas}, status {status} di {sekolah}.",
        },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Ubah templat Pindai masuk" })).toBeNull();
    });

    // Send test message
    fireEvent.change(screen.getByLabelText("Nomor WhatsApp tujuan"), {
      target: { value: "081234567890" },
    });
    fireEvent.change(screen.getByLabelText("Jenis pesan uji"), {
      target: { value: "terlambat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kirim pesan uji" }));
    await waitFor(() => {
      expect(
        requests.find((req) => req.path === "/api/admin/wa/test" && req.method === "POST"),
      ).toMatchObject({
        body: { phone: "6281234567890", eventType: "terlambat" },
      });
    });
    await screen.findByText("Pesan uji sudah dikirim ke 081****7890.");

    // Check outbox actions scoped to desktop table
    const table = await screen.findByRole("table", { name: "Antrean pesan keluar" });
    expect(within(table).getByText("Bima Adi Nugraha")).toBeTruthy();
    expect(within(table).getByText("Citra Lestari")).toBeTruthy();
    expect(within(table).getByText("Dika Pratama")).toBeTruthy();

    // Past-day failed item MUST NOT show retry
    expect(
      within(table).queryByRole("button", { name: "Kirim ulang pesan untuk Citra Lestari" }),
    ).toBeNull();

    // Today failed item shows retry
    fireEvent.click(
      within(table).getByRole("button", { name: "Kirim ulang pesan untuk Bima Adi Nugraha" }),
    );
    await waitFor(() => {
      expect(
        requests.some(
          (req) =>
            req.path === "/api/admin/wa/outbox/out-failed-today/retry" && req.method === "POST",
        ),
      ).toBe(true);
    });

    // Pending item shows cancel
    fireEvent.click(
      within(table).getByRole("button", { name: "Batalkan pesan untuk Dika Pratama" }),
    );
    await waitFor(() => {
      expect(
        requests.some(
          (req) => req.path === "/api/admin/wa/outbox/out-pending/cancel" && req.method === "POST",
        ),
      ).toBe(true);
    });

    // Outbox filters
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "failed" } });
    fireEvent.change(screen.getByLabelText("Jenis pesan"), { target: { value: "tidak_hadir" } });
    fireEvent.change(screen.getByLabelText("Tanggal"), { target: { value: TODAY_SCHOOL_KEY } });

    await waitFor(() => {
      expect(
        requests.some(
          (req) =>
            req.path === "/api/admin/wa/outbox" &&
            req.search.includes("status=failed") &&
            req.search.includes("eventType=tidak_hadir") &&
            req.search.includes(`dateKey=${TODAY_SCHOOL_KEY}`),
        ),
      ).toBe(true);
    });

    expect(primaryButtons()).toEqual(["Simpan pengaturan"]);
    expectCleanScreen();
  });
});

describe("WaHoldBanner on / and /scan", () => {
  it.each([
    ["admin" as const, "below_floor" as const, "/", "Halo, Rina Kusuma, S.Pd."],
    ["duty_teacher" as const, "unsynced_scanner" as const, "/scan", "Pindai QR"],
  ])(
    "renders %s banner for %s hold on %s with at most one primary button",
    async (role, reason, path, heading) => {
      roles = [role];
      waHoldTodayState = {
        dateKey: TODAY_SCHOOL_KEY,
        hold: makeHold({
          reason,
          unsyncedSessions: reason === "unsynced_scanner" ? 2 : 0,
        }),
        waArrivalFloorPercent: 50,
      };

      await openScreen(path, heading);
      await screen.findByText("Pesan tidak hadir hari ini sedang ditahan");

      if (reason === "unsynced_scanner") {
        expect(
          screen.getByText(
            /Masih ada 2 perangkat pemindai yang belum selesai sinkron\. Periksa perangkat pemindai di gerbang, lalu lepas atau batalkan pesan hari ini\./,
          ),
        ).toBeTruthy();
      } else {
        expect(
          screen.getByText(
            /Baru 28% siswa wajib hadir yang tercatat \(14 dari 50 siswa\), di bawah batas minimal 50%\./,
          ),
        ).toBeTruthy();
      }

      expect(primaryButtons().length).toBeLessThanOrEqual(1);
      expectCleanScreen();
    },
  );

  it.each([
    "headmaster" as const,
    "vice_headmaster" as const,
    "tu" as const,
    "counselor" as const,
    "homeroom_teacher" as const,
  ])("stays hidden and does not fetch hold status for %s", async (role) => {
    roles = [role];
    waHoldTodayState = {
      dateKey: TODAY_SCHOOL_KEY,
      hold: makeHold(),
      waArrivalFloorPercent: 50,
    };

    await openScreen("/", "Halo, Rina Kusuma, S.Pd.");
    expect(screen.queryByText("Pesan tidak hadir hari ini sedang ditahan")).toBeNull();
    expect(requests.some((req) => req.path === "/api/wa/holds/today")).toBe(false);
    expectCleanScreen();
  });

  it("opens release confirmation modal, calls release endpoint, and shows toast counts", async () => {
    roles = ["duty_teacher"];
    waHoldTodayState = {
      dateKey: TODAY_SCHOOL_KEY,
      hold: makeHold(),
      waArrivalFloorPercent: 50,
    };

    await openScreen("/scan", "Pindai QR");
    await screen.findByText("Pesan tidak hadir hari ini sedang ditahan");

    fireEvent.click(screen.getByRole("button", { name: "Lepas dan kirim sekarang" }));
    const dialogHeading = await screen.findByRole("heading", {
      name: "Lepas dan kirim pesan tidak hadir?",
    });
    const dialog = dialogHeading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (!dialog) {
      return;
    }

    expect(primaryButtons(dialog)).toEqual(["Lepas dan kirim sekarang"]);
    expectCleanScreen();

    fireEvent.click(within(dialog).getByRole("button", { name: "Lepas dan kirim sekarang" }));
    await waitFor(() => {
      expect(
        requests.some(
          (req) =>
            req.path === `/api/wa/holds/${TODAY_SCHOOL_KEY}/release` && req.method === "POST",
        ),
      ).toBe(true);
    });
    await screen.findByText(
      "5 pesan tidak hadir sudah masuk antrean. 2 siswa dilewati karena nomor WhatsApp belum diisi.",
    );
    await waitFor(() => {
      expect(screen.queryByText("Pesan tidak hadir hari ini sedang ditahan")).toBeNull();
    });
  });

  it("opens cancel confirmation modal, calls cancel endpoint, and hides banner", async () => {
    roles = ["admin"];
    waHoldTodayState = {
      dateKey: TODAY_SCHOOL_KEY,
      hold: makeHold({ reason: "unsynced_scanner", unsyncedSessions: 1 }),
      waArrivalFloorPercent: 50,
    };

    await openScreen("/", "Halo, Rina Kusuma, S.Pd.");
    await screen.findByText("Pesan tidak hadir hari ini sedang ditahan");

    fireEvent.click(screen.getByRole("button", { name: "Batalkan hari ini" }));
    const dialogHeading = await screen.findByRole("heading", {
      name: "Batalkan pesan tidak hadir hari ini?",
    });
    const dialog = dialogHeading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (!dialog) {
      return;
    }

    expect(primaryButtons(dialog)).toEqual([]);
    expectCleanScreen();

    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan hari ini" }));
    await waitFor(() => {
      expect(
        requests.some(
          (req) => req.path === `/api/wa/holds/${TODAY_SCHOOL_KEY}/cancel` && req.method === "POST",
        ),
      ).toBe(true);
    });
    await screen.findByText("Pesan tidak hadir hari ini sudah dibatalkan.");
    await waitFor(() => {
      expect(screen.queryByText("Pesan tidak hadir hari ini sedang ditahan")).toBeNull();
    });
  });

  it("shows offline scanner staff name and WIB last sync time on hold banner", async () => {
    roles = ["admin"];
    waHoldTodayState = {
      dateKey: TODAY_SCHOOL_KEY,
      hold: makeHold({
        reason: "offline_scanner",
        unsyncedSessions: 0,
        offlineScanners: [
          {
            uid: "staff-piket-budi",
            staffName: "Budi Santoso, S.Pd.",
            lastSyncAt: "2026-07-15T01:15:00.000Z", // 08.15 WIB
          },
        ],
      }),
      waArrivalFloorPercent: 50,
    };

    await openScreen("/", "Halo, Rina Kusuma, S.Pd.");
    await screen.findByText("Pesan tidak hadir hari ini sedang ditahan");
    await screen.findByText(/Budi Santoso, S\.Pd\. \(laporan terakhir pukul 08\.15\)/);
    expectCleanScreen();
  });

  it("defaults outbox query to school today and renders uncertain/sending as Belum pasti", async () => {
    roles = ["admin"];
    waOutboxState = {
      items: [
        makeOutboxItem({
          id: "ob-uncertain",
          studentName: "Aisyah Putri Ramadhani",
          status: "uncertain",
          attempts: 1,
          lastError: "Batas waktu tunggu layanan WhatsApp habis.",
        }),
        makeOutboxItem({
          id: "ob-sending",
          studentName: "Bima Prasetyo",
          status: "sending",
          attempts: 1,
          lastError: null,
        }),
      ],
      nextCursor: null,
      totalCount: 2,
      dateKey: TODAY_SCHOOL_KEY,
      counts: { pending: 0, sending: 1, sent: 0, failed: 0, uncertain: 1, cancelled: 0 },
    };

    await openScreen("/admin?tab=whatsapp", "Administrasi");
    await waitFor(() => {
      const outboxReq = requests.find((req) => req.path === "/api/admin/wa/outbox");
      expect(outboxReq).toBeDefined();
      expect(outboxReq?.search).toContain(`dateKey=${TODAY_SCHOOL_KEY}`);
    });
    const uncertainLabels = await screen.findAllByText("Belum pasti");
    expect(uncertainLabels.length).toBeGreaterThanOrEqual(2);
    await screen.findByText("Belum pasti: 2");
    expect(screen.queryByRole("option", { name: "Mengirim" })).toBeNull();
    expectCleanScreen();
  });
});
