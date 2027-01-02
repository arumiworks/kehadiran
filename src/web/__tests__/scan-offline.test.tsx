// @vitest-environment jsdom
/** Tests ABS-28/ADP-P4 local-first scan queueing, D-120 manual reasons (`Catatan (opsional)`), reload flush, `"Perlu diperiksa"`, colleague isolation, stale next-day transition, sign-out warning modal, already-recorded timed homeroom gate, and offline rejection for scoped holidays / out-of-window scans */
import type { AttendanceTodayContext } from "@shared/attendance";
import type {
  AttendanceRosterResponse,
  BatchScanRequest,
  BatchScanResponse,
} from "@shared/scan-offline";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueLocalScan,
  listQueueItems,
  loadLocalRoster,
  resetScanOfflineMemoryStoreForTests,
  STALE_DATE_REVIEW_REASON,
  saveLocalRoster,
} from "@/lib/scan-offline-db";
import { routeTree } from "@/router";
import { API_RESPONSES, session } from "./fixtures";

const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

const detectMock = vi.fn<() => Promise<{ rawValue: string }[]>>();

vi.mock("barcode-detector/ponyfill", () => ({
  BarcodeDetector: class {
    detect() {
      return detectMock();
    }
  },
}));

const BASE_TODAY = API_RESPONSES["/api/attendance/today"] as AttendanceTodayContext;

const BASE_ROSTER: AttendanceRosterResponse = {
  dateKey: "2026-07-15",
  weekday: "wed",
  serverNowIso: "2026-07-14T23:54:00.000Z", // 06:54 WIB
  serverTimeHHmm: "06:54",
  timezone: "Asia/Jakarta",
  academicYear: "2026/2027",
  schoolName: "SMP Negeri 1 Dawe Kudus",
  lateThresholdTime: "07:00",
  openScanTime: "06:00",
  arrivalStartTime: "07:00",
  lateToleranceMinutes: 0,
  lateCutoff: "07:00",
  closeScanTime: "08:00",
  scheduleSource: "weekly",
  scheduleName: "Pola normal",
  hasTodayOverride: false,
  scopedHolidays: [],
  isSchoolDay: true,
  closedReasonType: null,
  closedReasonMessage: null,
  holidayName: null,
  students: [
    {
      id: "student-1",
      nisn: "0091234561",
      name: "Aisyah Putri Ramadhani",
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      recordedStatus: null,
      recordedArrivalTime: null,
      recordedSource: null,
    },
    {
      id: "student-2",
      nisn: "0091234562",
      name: "Bima Adi Nugraha",
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      recordedStatus: null,
      recordedArrivalTime: null,
      recordedSource: null,
    },
  ],
};

let batchRequests: BatchScanRequest[];
let capturedHeartbeats: Array<{
  body: Record<string, unknown>;
  keepalive: boolean;
  csrfHeader: string | null;
}>;
let rosterHandler: () => Promise<Response>;
let todayHandler: () => Promise<Response>;
let batchHandler: (body: BatchScanRequest) => Promise<Response>;

function expectCleanDom() {
  const nodes = [...document.body.querySelectorAll<HTMLElement>("*")];
  const words = nodes.flatMap((node) => [
    ...[...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.nodeValue),
    node.getAttribute("aria-label"),
    node.getAttribute("title"),
    node.getAttribute("placeholder"),
  ]);
  expect(words.filter((word) => word && ENGLISH.test(word))).toEqual([]);
  expect(words.filter((word) => word?.includes("—"))).toEqual([]);
}

function visiblePrimaryButtons(root: HTMLElement = document.body) {
  return [...root.querySelectorAll<HTMLElement>('[data-primary-action="true"]')].map(
    (node) => node.textContent,
  );
}

async function openScanPage() {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/scan"] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1, name: "Pindai QR" });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-07-14T23:54:00.000Z")); // 2026-07-15 06:54 WIB
  resetScanOfflineMemoryStoreForTests();
  detectMock.mockReset().mockResolvedValue([]);
  batchRequests = [];
  capturedHeartbeats = [];

  rosterHandler = async () => Response.json(structuredClone(BASE_ROSTER));
  todayHandler = async () => Response.json(structuredClone(BASE_TODAY));
  batchHandler = async (body) => {
    const response: BatchScanResponse = {
      serverNowIso: "2026-07-14T23:54:05.000Z",
      dateKey: "2026-07-15",
      results: body.items.map((item) => ({
        clientId: item.clientId,
        ok: true,
        outcome: "recorded",
        entry: {
          id: `student-${item.nisn}`,
          dateKey: "2026-07-15",
          studentId: `student-${item.nisn}`,
          nisn: item.nisn,
          studentName: item.nisn === "0091234562" ? "Bima Adi Nugraha" : `Siswa ${item.nisn}`,
          classId: "2026-2027_7a",
          className: "7A",
          academicYear: "2026/2027",
          status: "present",
          arrivalTime: "06:54",
          lateThresholdTime: "07:00",
          source: item.source,
          reason: item.reason,
          recordedAt: item.scannedAtIso,
          recordedBy: "staff-duty_teacher",
          recordedByName: "Rina Kusuma, S.Pd.",
          updatedAt: "2026-07-14T23:54:05.000Z",
          updatedBy: "staff-duty_teacher",
          serverReceivedAt: "2026-07-14T23:54:05.000Z",
          timeSource: "device",
        },
      })),
    };
    return Response.json(response);
  };

  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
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
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  Object.defineProperty(HTMLVideoElement.prototype, "readyState", {
    configurable: true,
    get: () => HTMLMediaElement.HAVE_CURRENT_DATA,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
    configurable: true,
    get: () => 1280,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "paused", {
    configurable: true,
    get: () => false,
  });

  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = input instanceof Request ? input.url : String(input);
    const path = new URL(raw, "http://localhost").pathname;
    const method = init?.method ?? "GET";

    if (path === "/api/me") {
      return Response.json(session(["duty_teacher"]));
    }
    if (path === "/api/attendance/today" && method === "GET") {
      return todayHandler();
    }
    if (path === "/api/attendance/roster" && method === "GET") {
      return rosterHandler();
    }
    if (path === "/api/attendance/scans/batch" && method === "POST") {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as BatchScanRequest;
      batchRequests.push(parsed);
      return batchHandler(parsed);
    }
    if (path === "/api/attendance/sync-heartbeat" && method === "POST") {
      capturedHeartbeats.push({
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        keepalive: Boolean(init?.keepalive),
        csrfHeader: (init?.headers as Record<string, string> | undefined)?.["x-csrf-token"] ?? null,
      });
      return Response.json({
        id: "staff-duty_teacher_device",
        lastSyncAt: "2026-07-14T23:54:05.000Z",
      });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      return Response.json({ ok: true });
    }
    return Response.json({ message: `Tidak ada data uji untuk ${path}.` }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Local-first /scan queue and sync UI (ABS-28)", () => {
  it("shows result immediately while offline, queues scan locally, and rejects unknown NISN", async () => {
    await saveLocalRoster({
      roster: structuredClone(BASE_ROSTER),
      clockOffsetMs: 0,
      savedAtIso: "2026-07-14T23:54:00.000Z",
    });

    todayHandler = async () => {
      throw new TypeError("Offline");
    };
    rosterHandler = async () => {
      throw new TypeError("Offline");
    };
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });

    const stream = {
      getTracks: () => [{ stop: vi.fn(), getSettings: () => ({ deviceId: "cam-1" }) }],
      getVideoTracks: () => [{ stop: vi.fn(), getSettings: () => ({ deviceId: "cam-1" }) }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    detectMock.mockResolvedValueOnce([{ rawValue: "0091234562" }]);

    await openScanPage();
    fireEvent.click(screen.getByRole("button", { name: "Mulai kamera" }));

    const nameHeading = await screen.findByRole("heading", { name: "Bima Adi Nugraha" });
    expect(nameHeading.className).toContain("type-student");
    await screen.findByText("Tersimpan di perangkat. Menunggu koneksi internet.");
    await screen.findByText("1 menunggu dikirim");
    expect(visiblePrimaryButtons().length).toBeLessThanOrEqual(1);
    expectCleanDom();

    const queued = await listQueueItems();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.nisn).toBe("0091234562");
    expect(queued[0]?.state).toBe("pending");

    // Manual entry with unknown NISN while offline shows clear local rejection.
    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0099999999" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu baru belum ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));
    await screen.findByText(
      "Kartu tidak ada di daftar siswa pada perangkat ini. Sambungkan internet untuk memeriksa siswa baru.",
    );
  });

  it("does not queue a scan over a homeroom correction that already has an arrival time", async () => {
    const roster = structuredClone(BASE_ROSTER);
    const corrected = roster.students[1];
    if (!corrected) {
      throw new Error("Roster uji tidak punya siswa kedua.");
    }
    corrected.recordedStatus = "excused";
    corrected.recordedSource = "correction";
    corrected.recordedArrivalTime = "07:10";
    rosterHandler = async () => Response.json(roster);

    await openScanPage();
    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234562" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu tertinggal di rumah" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));

    await screen.findByText("Siswa ini sudah tercatat hari ini. Catatan pertama tidak berubah.");
    expect(await listQueueItems()).toHaveLength(0);
    expect(batchRequests).toHaveLength(0);
  });

  it("queues a scan replacing auto_alfa while keeping active corrections protected (BR-STS-04)", async () => {
    const roster = structuredClone(BASE_ROSTER);
    const autoAlfa = roster.students[1];
    if (!autoAlfa) {
      throw new Error("Roster uji tidak punya siswa kedua.");
    }
    autoAlfa.recordedStatus = "absent";
    autoAlfa.recordedSource = "auto_alfa";
    autoAlfa.recordedArrivalTime = null;
    rosterHandler = async () => Response.json(roster);

    await openScanPage();
    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234562" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Siswa datang setelah sesi ditutup" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));

    await screen.findByText("Tersimpan di perangkat, sedang dikirim.");
    await waitFor(() => expect(batchRequests.length).toBeGreaterThanOrEqual(1));
    expect(batchRequests[0]?.items[0]?.nisn).toBe("0091234562");
  });

  it("flushes 10 queued scans after reload without losing or duplicating records", async () => {
    for (let i = 0; i < 10; i += 1) {
      await enqueueLocalScan({
        clientId: `queued-${i}`,
        staffUid: "staff-duty_teacher",
        staffName: "Rina Kusuma, S.Pd.",
        nisn: `00912345${String(i).padStart(2, "0")}`,
        studentId: `stu-${i}`,
        studentName: `Siswa ${i}`,
        className: "7A",
        source: "qr_scan",
        reason: null,
        scannedAtIso: "2026-07-14T23:53:00.000Z",
        schoolDateKey: "2026-07-15",
        localStatus: "present",
        localArrivalTime: "06:53",
        state: "pending",
        reviewReason: null,
        createdAtIso: `2026-07-14T23:53:${String(i).padStart(2, "0")}.000Z`,
      });
    }

    await openScanPage();
    await waitFor(() => expect(batchRequests.length).toBeGreaterThanOrEqual(1));
    await waitFor(async () => expect(await listQueueItems()).toHaveLength(0));

    const sentIds = batchRequests.flatMap((req) => req.items.map((item) => item.clientId));
    expect(sentIds).toHaveLength(10);
    expect(new Set(sentIds).size).toBe(10);
    expect(screen.queryByText(/menunggu dikirim/)).toBeNull();
  });

  it("moves rejected batch item to Perlu diperiksa and allows dismissing it", async () => {
    await enqueueLocalScan({
      clientId: "rej-1",
      staffUid: "staff-duty_teacher",
      staffName: "Rina Kusuma, S.Pd.",
      nisn: "0091234562",
      studentId: "student-2",
      studentName: "Bima Adi Nugraha",
      className: "7A",
      source: "qr_scan",
      reason: null,
      scannedAtIso: "2026-07-14T23:53:00.000Z",
      schoolDateKey: "2026-07-15",
      localStatus: "present",
      localArrivalTime: "06:53",
      state: "pending",
      reviewReason: null,
      createdAtIso: "2026-07-14T23:53:00.000Z",
    });

    batchHandler = async () =>
      Response.json({
        serverNowIso: "2026-07-14T23:54:05.000Z",
        dateKey: "2026-07-15",
        results: [
          {
            clientId: "rej-1",
            ok: false,
            code: "STUDENT_INACTIVE",
            message: "Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.",
          },
        ],
      } satisfies BatchScanResponse);

    await openScanPage();
    await screen.findByRole("heading", { name: "Perlu diperiksa" });
    await screen.findByText("Siswa berstatus nonaktif dan tidak dapat dicatat kehadirannya.");
    expectCleanDom();

    fireEvent.click(screen.getByRole("button", { name: "Tandai selesai" }));
    await waitFor(async () => expect(await listQueueItems()).toHaveLength(0));
    expect(screen.queryByRole("heading", { name: "Perlu diperiksa" })).toBeNull();
  });

  it("shows colleague notice without sending another staff member's queued scans", async () => {
    await enqueueLocalScan({
      clientId: "col-1",
      staffUid: "staff-other",
      staffName: "Budi Santoso, S.Pd.",
      nisn: "0091234562",
      studentId: "student-2",
      studentName: "Bima Adi Nugraha",
      className: "7A",
      source: "qr_scan",
      reason: null,
      scannedAtIso: "2026-07-14T23:53:00.000Z",
      schoolDateKey: "2026-07-15",
      localStatus: "present",
      localArrivalTime: "06:53",
      state: "pending",
      reviewReason: null,
      createdAtIso: "2026-07-14T23:53:00.000Z",
    });

    await openScanPage();
    await screen.findByText(
      "Ada 1 catatan dari Budi Santoso, S.Pd. yang belum terkirim di perangkat ini. Hanya Budi Santoso, S.Pd. yang dapat mengirimnya.",
    );
    expect(batchRequests).toHaveLength(0);
    expectCleanDom();
  });

  it("transitions stale previous-day scans to Perlu diperiksa instead of auto-sending", async () => {
    await enqueueLocalScan({
      clientId: "stale-1",
      staffUid: "staff-duty_teacher",
      staffName: "Rina Kusuma, S.Pd.",
      nisn: "0091234562",
      studentId: "student-2",
      studentName: "Bima Adi Nugraha",
      className: "7A",
      source: "qr_scan",
      reason: null,
      scannedAtIso: "2026-07-13T23:53:00.000Z",
      schoolDateKey: "2026-07-14",
      localStatus: "present",
      localArrivalTime: "06:53",
      state: "pending",
      reviewReason: null,
      createdAtIso: "2026-07-13T23:53:00.000Z",
    });

    await openScanPage();
    await screen.findByText(STALE_DATE_REVIEW_REASON);
    expect(batchRequests).toHaveLength(0);
    const items = await listQueueItems();
    expect(items).toHaveLength(1);
    expect(items[0]?.state).toBe("needs_review");
  });

  it("warns on sign-out with pending scans and clears local roster while keeping queue", async () => {
    await saveLocalRoster({
      roster: structuredClone(BASE_ROSTER),
      clockOffsetMs: 0,
      savedAtIso: "2026-07-14T23:54:00.000Z",
    });
    await enqueueLocalScan({
      clientId: "logout-pending",
      staffUid: "staff-duty_teacher",
      staffName: "Rina Kusuma, S.Pd.",
      nisn: "0091234562",
      studentId: "student-2",
      studentName: "Bima Adi Nugraha",
      className: "7A",
      source: "qr_scan",
      reason: null,
      scannedAtIso: "2026-07-14T23:53:00.000Z",
      schoolDateKey: "2026-07-15",
      localStatus: "present",
      localArrivalTime: "06:53",
      state: "pending",
      reviewReason: null,
      createdAtIso: "2026-07-14T23:53:00.000Z",
    });

    batchHandler = async () =>
      Response.json({ message: "Pemulihan data sedang berjalan." }, { status: 409 });

    await openScanPage();
    await screen.findByText(
      "Pemulihan data sedang berjalan. Catatan disimpan di perangkat dan dikirim setelah selesai.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Keluar" }));
    const heading = await screen.findByRole("heading", { name: "Masih ada catatan belum dikirim" });
    const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    expect(visiblePrimaryButtons(dialog ?? document.body)).toEqual(["Kirim lalu keluar"]);
    expectCleanDom();

    fireEvent.click(screen.getByRole("button", { name: "Keluar tanpa mengirim" }));
    await waitFor(async () => expect(await loadLocalRoster()).toBeNull());
    const remaining = await listQueueItems();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.clientId).toBe("logout-pending");
  });

  it("shows session-ended notice on 401 and keeps scans queued", async () => {
    await enqueueLocalScan({
      clientId: "auth-pending",
      staffUid: "staff-duty_teacher",
      staffName: "Rina Kusuma, S.Pd.",
      nisn: "0091234562",
      studentId: "student-2",
      studentName: "Bima Adi Nugraha",
      className: "7A",
      source: "qr_scan",
      reason: null,
      scannedAtIso: "2026-07-14T23:53:00.000Z",
      schoolDateKey: "2026-07-15",
      localStatus: "present",
      localArrivalTime: "06:53",
      state: "pending",
      reviewReason: null,
      createdAtIso: "2026-07-14T23:53:00.000Z",
    });

    batchHandler = async () => Response.json({ message: "Sesi berakhir." }, { status: 401 });

    await openScanPage();
    await screen.findByText(
      "Sesi Anda sudah berakhir. Masuk lagi untuk mengirim catatan yang menunggu.",
    );
    expect(await listQueueItems()).toHaveLength(1);
    expectCleanDom();
  });

  it("queues manual entry with its reason when student is in local roster", async () => {
    await openScanPage();
    await waitFor(async () => expect(await loadLocalRoster()).not.toBeNull());

    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234561" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu tertinggal di tas" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));

    await screen.findByRole("heading", { name: "Aisyah Putri Ramadhani" });
    await waitFor(() => expect(batchRequests).toHaveLength(1));
    expect(batchRequests[0]?.items[0]).toMatchObject({
      nisn: "0091234561",
      source: "manual",
      reason: "Lupa membawa kartu: Kartu tertinggal di tas",
      schoolDateKey: "2026-07-15",
    });
  });

  it("rejects Grade 9 student locally on scoped holiday while queueing Grade 7 normally", async () => {
    const roster = structuredClone(BASE_ROSTER);
    roster.scopedHolidays = [
      {
        id: "g9-ujian",
        name: "Belajar di rumah",
        kind: "school",
        scope: "grade",
        grades: [9],
      },
    ];
    roster.students.push({
      id: "student-9",
      nisn: "0091234569",
      name: "Citra Lestari",
      classId: "2026-2027_9a",
      className: "9A",
      grade: 9,
      recordedStatus: null,
      recordedArrivalTime: null,
      recordedSource: null,
    });

    await saveLocalRoster({
      roster,
      clockOffsetMs: 0,
      savedAtIso: "2026-07-14T23:54:00.000Z",
    });
    todayHandler = async () => {
      throw new TypeError("Offline");
    };
    rosterHandler = async () => {
      throw new TypeError("Offline");
    };
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });

    await openScanPage();

    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234569" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu tertinggal di tas" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));
    await screen.findByRole("heading", { name: "Belajar di rumah untuk kelas 9 hari ini." });
    expect(await listQueueItems()).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234562" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu tertinggal di rumah" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));
    await screen.findByRole("heading", { name: "Bima Adi Nugraha" });
    const queued = await listQueueItems();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.nisn).toBe("0091234562");
  });

  it("rejects offline QR scan outside scan window without queueing", async () => {
    vi.setSystemTime(new Date("2026-07-14T22:50:00.000Z")); // 05:50 WIB (before 06:00)
    const roster = structuredClone(BASE_ROSTER);
    roster.serverNowIso = "2026-07-14T22:50:00.000Z";
    roster.serverTimeHHmm = "05:50";

    await saveLocalRoster({
      roster,
      clockOffsetMs: 0,
      savedAtIso: "2026-07-14T22:50:00.000Z",
    });
    todayHandler = async () => {
      throw new TypeError("Offline");
    };
    rosterHandler = async () => {
      throw new TypeError("Offline");
    };
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });

    const stream = {
      getTracks: () => [{ stop: vi.fn(), getSettings: () => ({ deviceId: "cam-1" }) }],
      getVideoTracks: () => [{ stop: vi.fn(), getSettings: () => ({ deviceId: "cam-1" }) }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(stream),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    await openScanPage();
    await screen.findByText("Scan masuk dibuka pukul 06.00.");
    expect(screen.getByRole("button", { name: "Mulai kamera" })).toHaveProperty("disabled", true);
    expect(await listQueueItems()).toHaveLength(0);
    expectCleanDom();
  });

  it("sends open heartbeat on /scan load and closed keepalive heartbeat with CSRF header on hide/pagehide (PR 2B)", async () => {
    await openScanPage();
    await waitFor(() => {
      expect(capturedHeartbeats.some((item) => item.body.state === "open")).toBe(true);
    });

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));

    await waitFor(() => {
      const closed = capturedHeartbeats.filter((item) => item.body.state === "closed");
      expect(closed.length).toBeGreaterThanOrEqual(2);
      expect(closed[0]?.keepalive).toBe(true);
      expect(closed[0]?.csrfHeader).toBe("test-token");
    });
  });
});
