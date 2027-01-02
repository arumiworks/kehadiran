// @vitest-environment jsdom
/** Tests the `/scan` camera lifecycle, QR decode, camera switching, denied permission, holiday/before-open/after-close lockouts (keeping manual entry enabled after close with D-120 reasons), Grade 9 scoped holiday rejection, and single-primary-button network retry */
import type { AttendanceRecordResult, AttendanceTodayContext } from "@shared/attendance";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "@/router";
import { API_RESPONSES, session } from "./fixtures";

const detectMock = vi.fn<() => Promise<{ rawValue: string }[]>>();

vi.mock("barcode-detector/ponyfill", () => ({
  BarcodeDetector: class {
    detect() {
      return detectMock();
    }
  },
}));

const BASE_TODAY = API_RESPONSES["/api/attendance/today"] as AttendanceTodayContext;

const RECORDED_BIMA: AttendanceRecordResult = {
  outcome: "recorded",
  entry: {
    id: "2026-07-15_student-2",
    dateKey: "2026-07-15",
    studentId: "student-2",
    nisn: "0091234562",
    studentName: "Bima Adi Nugraha",
    classId: "2026-2027_7a",
    className: "7A",
    academicYear: "2026/2027",
    status: "present",
    arrivalTime: "06:54",
    lateThresholdTime: "07:00",
    source: "qr_scan",
    reason: null,
    recordedAt: "2026-07-15T06:54:00+07:00",
    recordedBy: "staff-duty_teacher",
    recordedByName: "Rina Kusuma, S.Pd.",
    updatedAt: "2026-07-15T06:54:00+07:00",
    updatedBy: "staff-duty_teacher",
  },
};

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
  getSettings: () => MediaTrackSettings;
}

function createFakeStream(deviceId: string): { stream: MediaStream; track: FakeTrack } {
  const track: FakeTrack = {
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
  };
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

let todayPayload: AttendanceTodayContext;
let scanResponseFactory: (path: string, init?: RequestInit) => Promise<Response>;
let requests: { path: string; method: string; body: unknown }[];

beforeEach(() => {
  todayPayload = structuredClone(BASE_TODAY);
  requests = [];
  detectMock.mockReset().mockResolvedValue([]);
  scanResponseFactory = async (path) => {
    if (path === "/api/attendance/scans") {
      return Response.json(RECORDED_BIMA, { status: 201 });
    }
    return Response.json({ message: `Tidak ada data uji untuk ${path}.` }, { status: 404 });
  };

  Object.defineProperty(window, "isSecureContext", {
    configurable: true,
    value: true,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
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
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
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
    requests.push({ path, method, body: init?.body ?? null });

    if (path === "/api/me") {
      return Response.json(session(["duty_teacher"]));
    }
    if (path === "/api/attendance/today") {
      return Response.json(todayPayload);
    }
    if (method === "POST") {
      return scanResponseFactory(path, init);
    }
    return Response.json({ message: `Tidak ada data uji untuk ${path}.` }, { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

describe("shadcn/studio /scan camera lifecycle on a school day", () => {
  it("starts camera, decodes QR, records arrival, switches camera, and stops tracks on hidden tab", async () => {
    const backCamera = createFakeStream("cam-back");
    const frontCamera = createFakeStream("cam-front");
    const getUserMedia = vi.fn(async (constraints?: MediaStreamConstraints) => {
      const video = constraints?.video as MediaTrackConstraints | undefined;
      const exactId =
        video?.deviceId && typeof video.deviceId === "object" && "exact" in video.deviceId
          ? video.deviceId.exact
          : undefined;
      return exactId === "cam-front" ? frontCamera.stream : backCamera.stream;
    });
    const enumerateDevices = vi.fn(async () => [
      { kind: "videoinput", deviceId: "cam-back", label: "Kamera belakang" },
      { kind: "videoinput", deviceId: "cam-front", label: "Kamera depan" },
    ]);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia, enumerateDevices },
    });

    detectMock.mockResolvedValueOnce([{ rawValue: "0091234562" }]);

    await openScanPage();
    fireEvent.click(screen.getByRole("button", { name: "Mulai kamera" }));

    await screen.findByRole("button", { name: "Hentikan kamera" });
    await screen.findByRole("heading", { name: "Bima Adi Nugraha" });
    expect(requests).toContainEqual(
      expect.objectContaining({
        path: "/api/attendance/scans",
        method: "POST",
        body: JSON.stringify({ nisn: "0091234562" }),
      }),
    );
    expect(
      requests.filter((r) => r.path === "/api/attendance/today" && r.method === "GET"),
    ).toHaveLength(1);

    const cameraSelect = await screen.findByLabelText("Kamera yang dipakai");
    fireEvent.change(cameraSelect, { target: { value: "cam-front" } });
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    expect(backCamera.track.stop).toHaveBeenCalled();

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => expect(frontCamera.track.stop).toHaveBeenCalled());
    await screen.findByRole("button", { name: "Mulai kamera" });
  });

  it("shows camera-denied illustration and recovery guidance when permission is denied", async () => {
    const deniedError = new Error("Permission denied");
    deniedError.name = "NotAllowedError";
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(deniedError),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    await openScanPage();
    fireEvent.click(screen.getByRole("button", { name: "Mulai kamera" }));

    await screen.findByText("Kamera belum diizinkan");
    const illustration = document.querySelector<HTMLImageElement>(
      'img[src="/illustrations/camera-denied.png"]',
    );
    expect(illustration).not.toBeNull();
    expect(screen.getByRole("button", { name: "Coba mulai lagi" })).toBeTruthy();
  });

  it("disables camera and shows holiday notice and illustration outside school days", async () => {
    todayPayload = {
      ...BASE_TODAY,
      isSchoolDay: false,
      closedReasonType: "holiday",
      holidayName: "Hari Kemerdekaan",
      closedReasonMessage: "Sekolah libur hari ini.",
    };

    await openScanPage();
    await screen.findByText("Hari libur sekolah: Hari Kemerdekaan");
    expect(document.querySelector('img[src="/illustrations/holiday.png"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mulai kamera" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Simpan kehadiran" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("keeps at most one primary button when manual submission hits a network error", async () => {
    scanResponseFactory = async () => {
      throw new TypeError("Failed to fetch");
    };

    await openScanPage();
    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234562" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu QR tertinggal di rumah" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));

    await screen.findByText("Belum pasti tersimpan");
    const primaryButtons = [
      ...document.querySelectorAll<HTMLElement>('[data-primary-action="true"]'),
    ];
    expect(primaryButtons.length).toBeLessThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Coba lagi" })).toBeTruthy();
  });

  it("shows before-open banner and disables camera before openScanTime", async () => {
    todayPayload = {
      ...BASE_TODAY,
      serverTimeHHmm: "05:50",
      openScanTime: "06:00",
      closeScanTime: "08:00",
      scheduleSource: "weekly",
    };

    await openScanPage();
    await screen.findByText("Scan masuk dibuka pukul 06.00.");
    expect(screen.getByRole("button", { name: "Mulai kamera" })).toHaveProperty("disabled", true);
  });

  it("disables camera after closeScanTime while keeping manual attendance enabled", async () => {
    todayPayload = {
      ...BASE_TODAY,
      serverTimeHHmm: "08:15",
      openScanTime: "06:00",
      closeScanTime: "08:00",
      scheduleSource: "weekly",
    };

    await openScanPage();
    await screen.findByText(
      "Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba.",
    );
    expect(screen.getByRole("button", { name: "Mulai kamera" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Simpan kehadiran" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("shows Grade 9 scoped holiday banner and displays scoped rejection message", async () => {
    todayPayload = {
      ...BASE_TODAY,
      scopedHolidays: [
        {
          id: "g9-holiday",
          name: "Belajar di rumah",
          kind: "school",
          scope: "grade",
          grades: [9],
        },
      ],
    };
    scanResponseFactory = async () =>
      Response.json(
        {
          code: "SCOPED_HOLIDAY",
          message: "Belajar di rumah untuk kelas 9 hari ini.",
        },
        { status: 400 },
      );

    await openScanPage();
    await screen.findByText("Belajar di rumah untuk kelas 9 hari ini.");
    expect(screen.getByRole("button", { name: "Mulai kamera" })).toHaveProperty("disabled", false);

    fireEvent.change(screen.getByLabelText("NISN siswa"), { target: { value: "0091234569" } });
    fireEvent.change(screen.getByLabelText("Catatan (opsional)"), {
      target: { value: "Kartu tertinggal di rumah" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Simpan kehadiran" }));
    await screen.findByRole("heading", { name: "Belajar di rumah untuk kelas 9 hari ini." });
  });
});
