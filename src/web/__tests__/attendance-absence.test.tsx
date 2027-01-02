// @vitest-environment jsdom
/** Tests ABS-32/ADP-P4 Alfa-only unrecorded recording modal (`BR-KOR-07`), D-120 correction dropdowns, `"Catat Alfa"`, leave links, permissions, and plain Indonesian copy (wrapped in minimal TanStack Router context for student-history links) */
import type { AttendanceEntryRecord, AttendanceListResponse } from "@shared/attendance";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttendancePage } from "@/routes/attendance-page";
import { session } from "./fixtures";

const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

const DATE_KEY = "2026-08-18";

function makeRecordedEntry(
  studentId: string,
  nisn: string,
  studentName: string,
): AttendanceEntryRecord {
  return {
    id: studentId,
    dateKey: DATE_KEY,
    studentId,
    nisn,
    studentName,
    classId: "2026-2027_7a",
    className: "7A",
    academicYear: "2026/2027",
    status: "present",
    arrivalTime: "06:45",
    lateThresholdTime: "07:00",
    source: "qr_scan",
    reason: null,
    recordedAt: "2026-08-17T23:45:00.000Z",
    recordedBy: "staff-piket",
    recordedByName: "Budi Santoso",
    updatedAt: "2026-08-17T23:45:00.000Z",
    updatedBy: "staff-piket",
  };
}

function makeListResponse(options: { canRecordAbsence: boolean }): AttendanceListResponse {
  return {
    dateKey: DATE_KEY,
    academicYear: "2026/2027",
    rows: [
      {
        ...makeRecordedEntry("stu-aisyah", "0091234561", "Aisyah Putri Ramadhani"),
        kind: "recorded",
        canCorrect: options.canRecordAbsence,
      },
      {
        kind: "unrecorded",
        id: "stu-bima",
        dateKey: DATE_KEY,
        studentId: "stu-bima",
        nisn: "0091234562",
        studentName: "Bima Adi Nugraha",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        status: null,
        arrivalTime: null,
        canCorrect: false,
        canRecordAbsence: options.canRecordAbsence,
      },
      {
        kind: "unrecorded",
        id: "stu-citra",
        dateKey: DATE_KEY,
        studentId: "stu-citra",
        nisn: "0091234563",
        studentName: "Citra Lestari",
        classId: "2026-2027_7a",
        className: "7A",
        academicYear: "2026/2027",
        status: null,
        arrivalTime: null,
        canCorrect: false,
        canRecordAbsence: options.canRecordAbsence,
      },
    ],
    nextCursor: null,
    filteredCount: 3,
    recordedCount: 1,
    unrecordedCount: 2,
    visibleClasses: [{ classId: "2026-2027_7a", className: "7A" }],
    canCorrectAny: options.canRecordAbsence,
    dayStatus: {
      isSchoolDay: true,
      isFuture: false,
      isForcedOpen: false,
      closedReasonType: null,
      holidayName: null,
      holidayKind: null,
    },
  };
}

function visible(selector: string, root = document.body): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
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
}

function primaryButtons(root = document.body) {
  return visible('[data-primary-action="true"]', root).map((node) => node.textContent);
}

describe("AttendancePage absence recording (ABS-32)", () => {
  let requests: Array<{ path: string; method: string; body: unknown }>;
  let listResponse: AttendanceListResponse;

  beforeEach(() => {
    requests = [];
    listResponse = makeListResponse({ canRecordAbsence: true });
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
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ path, method, body: parsedBody });

      if (method === "GET" && path === "/api/attendance") {
        return Response.json(listResponse);
      }
      if (method === "POST" && path === `/api/attendance/${DATE_KEY}/stu-bima/absence`) {
        const payload = parsedBody as { status: "excused" | "sick" | "absent"; reason: string };
        return Response.json(
          {
            entry: {
              ...makeRecordedEntry("stu-bima", "0091234562", "Bima Adi Nugraha"),
              status: payload.status,
              arrivalTime: null,
              source: "correction",
              reason: payload.reason,
            },
            change: {
              id: "chg-1",
              dateKey: DATE_KEY,
              studentId: "stu-bima",
              actorUid: "staff-admin",
              actorName: "Rina Kusuma, S.Pd.",
              changedAt: "2026-08-18T02:00:00.000Z",
              reason: payload.reason,
              before: { status: null, arrivalTime: null, source: null, reason: null },
              after: {
                status: payload.status,
                arrivalTime: null,
                source: "correction",
                reason: payload.reason,
              },
            },
          },
          { status: 201 },
        );
      }
      if (method === "POST" && path === `/api/attendance/${DATE_KEY}/absences`) {
        const payload = parsedBody as {
          studentIds: string[];
          status: "excused" | "sick" | "absent";
          reason: string;
        };
        return Response.json({
          recorded: [
            {
              entry: {
                ...makeRecordedEntry(
                  payload.studentIds[0] ?? "stu-bima",
                  "0091234562",
                  "Bima Adi Nugraha",
                ),
                status: payload.status,
                arrivalTime: null,
                source: "correction",
                reason: payload.reason,
              },
              change: {
                id: "chg-bulk-1",
                dateKey: DATE_KEY,
                studentId: payload.studentIds[0] ?? "stu-bima",
                actorUid: "staff-admin",
                actorName: "Rina Kusuma, S.Pd.",
                changedAt: "2026-08-18T02:00:00.000Z",
                reason: payload.reason,
                before: { status: null, arrivalTime: null, source: null, reason: null },
                after: {
                  status: payload.status,
                  arrivalTime: null,
                  source: "correction",
                  reason: payload.reason,
                },
              },
            },
          ],
          skippedAlreadyRecorded: payload.studentIds.slice(1),
        });
      }
      return Response.json({ message: `Tidak ada data uji untuk ${path}` }, { status: 404 });
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderPage(initialDateKey = DATE_KEY, roles: Parameters<typeof session>[0] = ["admin"]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <AttendancePage session={session(roles)} initialDateKey={initialDateKey} />,
    });
    const historyRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/reports/students/$studentId",
      component: () => null,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute, historyRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return client;
  }

  it("menampilkan tombol Catat Alfa dan mengirim POST single tanpa teks Inggris (BR-KOR-07)", async () => {
    const client = renderPage();
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    const table = await screen.findByRole("table", { name: "Daftar absensi" });
    expect(within(table).getByRole("button", { name: "Catat Alfa Bima Adi Nugraha" })).toBeTruthy();
    expect(primaryButtons()).toEqual([]);
    expectCleanScreen();

    fireEvent.click(within(table).getByRole("button", { name: "Catat Alfa Bima Adi Nugraha" }));
    const heading = await screen.findByRole("heading", { name: "Catat Alfa" });
    const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (!dialog) {
      return;
    }
    await waitFor(() => expect(dialog.isConnected).toBe(true));
    expect(primaryButtons(dialog)).toEqual(["Simpan Alfa"]);
    expect(
      within(dialog)
        .getByRole("link", { name: /Izin dan Dispensasi/i })
        .getAttribute("href"),
    ).toBe("/leaves");
    expectCleanScreen();

    fireEvent.change(within(dialog).getByLabelText("Alasan"), {
      target: { value: "Tidak hadir tanpa keterangan pagi." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan Alfa" }));

    await waitFor(() =>
      expect(requests).toContainEqual({
        path: `/api/attendance/${DATE_KEY}/stu-bima/absence`,
        method: "POST",
        body: {
          status: "absent",
          reason: "Tidak hadir tanpa keterangan pagi.",
        },
      }),
    );

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["attendance", "list"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["reports"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
  });

  it("menyembunyikan tombol Catat Alfa dan kotak centang saat canRecordAbsence false", async () => {
    listResponse = makeListResponse({ canRecordAbsence: false });
    renderPage(DATE_KEY, ["tu"]);

    const table = await screen.findByRole("table", { name: "Daftar absensi" });
    expect(within(table).queryByRole("button", { name: /Catat Alfa/ })).toBeNull();
    expect(within(table).queryAllByRole("checkbox")).toEqual([]);
    expectCleanScreen();
  });

  it("mendukung pemilihan massal dengan kotak centang dan mengirim POST absences", async () => {
    renderPage();

    const table = await screen.findByRole("table", { name: "Daftar absensi" });
    fireEvent.click(within(table).getByLabelText("Pilih Bima Adi Nugraha"));
    fireEvent.click(within(table).getByLabelText("Pilih Citra Lestari"));

    const bar = await screen.findByRole("region", { name: "Tindakan untuk siswa terpilih" });
    expect(within(bar).getByText("2 siswa dipilih")).toBeTruthy();
    expect(primaryButtons()).toEqual([]);
    expectCleanScreen();

    fireEvent.click(within(bar).getByRole("button", { name: "Catat Alfa sekaligus" }));
    const heading = await screen.findByRole("heading", { name: "Catat Alfa sekaligus" });
    const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (!dialog) {
      return;
    }
    await waitFor(() => expect(dialog.isConnected).toBe(true));
    expect(primaryButtons(dialog)).toEqual(["Simpan Alfa"]);
    expectCleanScreen();

    fireEvent.change(within(dialog).getByLabelText("Alasan"), {
      target: { value: "Tidak hadir tanpa keterangan." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan Alfa" }));

    await waitFor(() =>
      expect(requests).toContainEqual({
        path: `/api/attendance/${DATE_KEY}/absences`,
        method: "POST",
        body: {
          studentIds: ["stu-bima", "stu-citra"],
          status: "absent",
          reason: "Tidak hadir tanpa keterangan.",
        },
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Tindakan untuk siswa terpilih" })).toBeNull(),
    );
  });
});
