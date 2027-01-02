// @vitest-environment jsdom
/** Opens every screen (including `/schedules`, `/login` -> `/publik` link, `/leaves`, `/reports` 2-tab view, `/reports/students/$studentId`, and `/admin` log tabs) with fictional data and checks plain Indonesian copy, single primary action, zero `.cds--*` remnants, zero CSV buttons, labels, duplicate IDs, `/calendar` 3-tab flows, and the `"Ubah jam hari ini"` modal */
import type { StaffRole } from "@shared/domain";
import { DEFAULT_PRIVACY_NOTICE_TEXT } from "@shared/schemas";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultRouteForRoles } from "@/lib/auth";
import { routeTree } from "@/router";
import { API_RESPONSES, session } from "./fixtures";

/** Prevent English UI defaults from reaching staff. */
const ENGLISH =
  /\b(close|open|clear|search|select|selected|loading|sort|show|hide|next|previous|options|notification|toggle|choose|uploading|optional|menu button|more)\b/i;

let roles: StaffRole[] | null;
let requests: { path: string; method: string; body: unknown }[];

beforeEach(() => {
  roles = ["admin"];
  requests = [];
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
    requests.push({ path, method, body: init?.body ?? null });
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

/** Modal yang tertutup tidak dirender. */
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

  // jsdom does not know <search> yet. Browsers do.
  const errors = vi.mocked(console.error).mock.calls.map((call) => call.map(String).join(" "));
  expect(errors.filter((error) => !error.includes("search"))).toEqual([]);
}

function primaryButtons(root = document.body) {
  return visible('[data-primary-action="true"]', root).map((node) => node.textContent);
}

async function openDialog(button: string | RegExp, title: string) {
  fireEvent.click(await screen.findByRole("button", { name: button }));
  const heading = await screen.findByRole("heading", { name: title });
  const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
  if (!dialog) {
    throw new Error(`Dialog "${title}" tidak terbuka.`);
  }
  await waitFor(() => expect(dialog.isConnected).toBe(true));
  return dialog;
}

describe("staff screens", () => {
  it.each([
    ["/", "Halo, Rina Kusuma, S.Pd.", "Tugas lain"],
    ["/scan", "Pindai QR", "Aisyah Putri Ramadhani"],
    ["/attendance", "Absensi kelas", "Bima Adi Nugraha"],
    ["/leaves", "Izin dan Dispensasi", "Aisyah Putri Ramadhani"],
    ["/students", "Data siswa", "Bima Adi Nugraha"],
    ["/reports", "Rekap kehadiran", "Jumlah"],
    ["/schedules", "Jadwal kelas", "Matematika"],
    ["/calendar", "Kalender sekolah", "Hari Kemerdekaan"],
    ["/admin", "Administrasi", "Batas datang tepat waktu"],
  ])("%s shows its data, one primary button, and no English", async (path, heading, text) => {
    await openScreen(path, heading);
    expect((await screen.findAllByText(new RegExp(text))).length).toBeGreaterThan(0);
    expect(primaryButtons().length).toBeLessThanOrEqual(1);
    expectCleanScreen();
  });

  it("asks signed-out staff to sign in and shows the privacy notice", async () => {
    roles = null;
    await openScreen("/login", "Masuk untuk mencatat kedatangan siswa");
    await screen.findByLabelText("Kata sandi");
    expect(screen.getByText(DEFAULT_PRIVACY_NOTICE_TEXT)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Lihat info sekolah dan jadwal" })).toBeTruthy();
    expect(primaryButtons()).toEqual(["Masuk"]);
    expectCleanScreen();
  });

  it("shows only the menu items a role may open", async () => {
    roles = ["duty_teacher"];
    await openScreen("/admin", "Halaman ini tidak bisa dibuka");
    const menu = screen.getByRole("navigation", { name: "Menu utama" });
    expect(
      within(menu)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Beranda", "Pindai QR", "Jadwal kelas"]);
    expectCleanScreen();
  });

  it.each([
    ["counselor" as const, "/attendance"],
    ["vice_headmaster" as const, "/reports"],
    ["headmaster" as const, "/reports"],
  ])(
    "shows Beranda, Absensi kelas, Izin dan Dispensasi, Rekap, and Jadwal kelas only for %s and routes to %s by default",
    async (role, expectedDefaultRoute) => {
      expect(getDefaultRouteForRoles([role])).toBe(expectedDefaultRoute);
      roles = [role];
      await openScreen("/", "Halo, Rina Kusuma, S.Pd.");
      const menu = screen.getByRole("navigation", { name: "Menu utama" });
      expect(
        within(menu)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(["Beranda", "Absensi kelas", "Izin dan Dispensasi", "Rekap", "Jadwal kelas"]);
      expect(primaryButtons()).toEqual(["Buka Absensi kelas"]);
      expectCleanScreen();
    },
  );

  it("hides the student filter bar when there are no classes", async () => {
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : String(input);
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/classes") {
        return Response.json({ classes: [], academicYear: "2026/2027" });
      }
      if (path === "/api/students") {
        return Response.json({
          students: [],
          nextCursor: null,
          totalCount: 0,
          filteredCount: 0,
          academicYear: "2026/2027",
        });
      }
      return baseFetch(input, init);
    });

    await openScreen("/students", "Data siswa");
    await screen.findByRole("heading", { name: "Belum ada kelas" });
    expect(document.querySelector('search[aria-label="Filter data siswa"]')).toBeNull();
    expect(primaryButtons()).toEqual(["Tambah kelas"]);
    expectCleanScreen();
  });

  it.each([
    ["/og/login", "Masuk untuk mencatat kedatangan siswa"],
    ["/cover/gerbang-pagi", "Pindai QR"],
    ["/cover/absensi-rekap-ekspor", "Rekap kehadiran"],
    ["/cover/cadangan-pemulihan", "Administrasi"],
    ["/cover/foto-siswa", "Data siswa"],
  ])("%s renders one 1200 by 630 frame", async (path, heading) => {
    await openScreen(path, heading);
    expect(document.querySelectorAll("[data-og-frame]")).toHaveLength(1);
    expectCleanScreen();
  });
});

describe("dialogs", () => {
  it.each([
    ["/students", "Data siswa", "Tambah siswa", "Tambah siswa"],
    ["/students", "Data siswa", "Impor Excel", "Impor siswa dari Excel"],
    ["/admin", "Administrasi", "Tambah staf", "Tambah staf"],
  ])("%s %s: %s opens a clean dialog", async (path, heading, button, title) => {
    await openScreen(path, heading);
    if (path === "/admin") {
      fireEvent.click(await screen.findByRole("tab", { name: "Akun staf" }));
    } else {
      await screen.findAllByText("Bima Adi Nugraha");
    }
    const dialog = await openDialog(button, title);
    expect(primaryButtons(dialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
  });

  it("sends a new student with the chosen class", async () => {
    await openScreen("/students", "Data siswa");
    await screen.findAllByText("Bima Adi Nugraha");
    const dialog = await openDialog("Tambah siswa", "Tambah siswa");
    fireEvent.change(within(dialog).getByLabelText("Nama lengkap"), {
      target: { value: "Citra Lestari" },
    });
    fireEvent.change(within(dialog).getByLabelText("NISN"), { target: { value: "0091234563" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tambah siswa" }));
    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({ path: "/api/students", method: "POST" }),
      ),
    );
    const sent = requests.find((request) => request.method === "POST");
    expect(JSON.parse(String(sent?.body))).toMatchObject({
      name: "Citra Lestari",
      nisn: "0091234563",
      classId: "2026-2027_7a",
      active: true,
    });
  });

  it("keeps restore locked until the school name is typed", async () => {
    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Cadangan data" }));
    const dialog = await openDialog(/^Pulihkan data dari cadangan/, "Pulihkan data sekolah");
    const field = await within(dialog).findByLabelText("Ketik nama sekolah saat ini");
    const submit = within(dialog).getByRole("button", { name: "Pulihkan data" });
    expect(submit).toHaveProperty("disabled", true);
    fireEvent.change(field, { target: { value: "SMP Negeri 1 Dawe Kudus" } });
    expect(submit).toHaveProperty("disabled", false);
    expect(requests.filter((request) => request.method === "POST")).toEqual([]);
    expect(within(dialog).queryByRole("columnheader", { name: "No." })).toBeNull();
    expectCleanScreen();
  });

  it("shows No. columns on staff tables, renumbers staff after sorting, and leaves Restore without No.", async () => {
    await openScreen("/students", "Data siswa");
    await screen.findAllByText("Bima Adi Nugraha");
    expect(screen.getByRole("columnheader", { name: "No." })).toBeTruthy();

    await openScreen("/attendance", "Absensi kelas");
    await screen.findAllByText("Bima Adi Nugraha");
    expect(screen.getAllByRole("columnheader", { name: "No." }).length).toBeGreaterThan(0);

    await openScreen("/reports", "Rekap kehadiran");
    await screen.findAllByText("Jumlah");
    expect(screen.getAllByRole("columnheader", { name: "No." }).length).toBeGreaterThan(0);

    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Akun staf" }));
    const staffTable = await screen.findByRole("table", { name: "Daftar akun staf" });
    expect(within(staffTable).getByRole("columnheader", { name: "No." })).toBeTruthy();
    const firstRowBefore = within(staffTable).getAllByRole("row")[1];
    expect(firstRowBefore?.querySelector("td")?.textContent).toBe("1");
    fireEvent.click(within(staffTable).getByRole("button", { name: /Staf/ }));
    const firstRowAfter = within(staffTable).getAllByRole("row")[1];
    expect(firstRowAfter?.querySelector("td")?.textContent).toBe("1");

    fireEvent.click(await screen.findByRole("tab", { name: "Cadangan data" }));
    const backupTable = await screen.findByRole("table", { name: "Daftar cadangan" });
    expect(within(backupTable).getByRole("columnheader", { name: "No." })).toBeTruthy();
  });

  it("opens calendar add dialog and bulk photo dialog with clean Indonesian copy", async () => {
    await openScreen("/calendar", "Kalender sekolah");
    await screen.findByText("Hari Kemerdekaan");
    const addDialog = await openDialog("Tambah hari libur", "Tambah hari libur");
    expect(primaryButtons(addDialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
  });

  it("opens Unggah foto sekaligus dialog from Data siswa menu with clean copy", async () => {
    await openScreen("/students", "Data siswa");
    await screen.findAllByText("Bima Adi Nugraha");
    const moreButton = screen.getByRole("button", { name: "Lainnya" });
    fireEvent.pointerDown(moreButton, { button: 0, ctrlKey: false });
    fireEvent.click(moreButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unggah foto sekaligus" }));
    const heading = await screen.findByRole("heading", { name: "Unggah foto siswa sekaligus" });
    const dialog = heading.closest<HTMLElement>('[data-modal-dialog="true"]');
    expect(dialog).not.toBeNull();
    if (dialog) {
      expect(primaryButtons(dialog).length).toBeLessThanOrEqual(1);
    }
    expectCleanScreen();
  });

  it("shows address, privacy notice, retention policy, and Academic Year dialog on /admin settings", async () => {
    await openScreen("/admin", "Administrasi");
    await screen.findByLabelText("Alamat sekolah (opsional)");
    expect(screen.getByLabelText("Kota/kabupaten (opsional)")).toBeTruthy();
    expect(screen.getByLabelText("Pemberitahuan privasi")).toBeTruthy();
    expect(
      screen.getByText(
        "Data sekolah dan kehadiran disimpan tanpa penghapusan otomatis hingga ada kebijakan tertulis sekolah.",
      ),
    ).toBeTruthy();
    const yearsTable = await screen.findByRole("table", { name: "Daftar tahun ajaran" });
    expect(within(yearsTable).getByText("2026/2027")).toBeTruthy();
    expect(primaryButtons()).toEqual(["Simpan pengaturan"]);

    const dialog = await openDialog("Tambah tahun ajaran", "Tambah tahun ajaran");
    expect(within(dialog).getByLabelText("Mulai semester ganjil")).toBeTruthy();
    expect(within(dialog).getByLabelText("Akhir semester genap")).toBeTruthy();
    expect(primaryButtons(dialog)).toEqual(["Tambah tahun ajaran"]);
    expectCleanScreen();
  });

  it("shows NIP, Guru BK, and Wakasek on /admin staff tab and dialog", async () => {
    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Akun staf" }));
    const staffTable = await screen.findByRole("table", { name: "Daftar akun staf" });
    expect(within(staffTable).getByText("NIP 198705142010012003")).toBeTruthy();
    expect(within(staffTable).getByText("Guru BK")).toBeTruthy();
    expect(within(staffTable).getByText("Wakasek")).toBeTruthy();

    const dialog = await openDialog("Tambah staf", "Tambah staf");
    expect(within(dialog).getByLabelText("NIP (opsional)")).toBeTruthy();
    expect(within(dialog).getByLabelText("Guru BK")).toBeTruthy();
    expect(within(dialog).getByLabelText("Wakasek")).toBeTruthy();
    expect(primaryButtons(dialog)).toEqual(["Tambah staf"]);
    expectCleanScreen();
  });

  it("validates parent WA and submits optional address, parent name, and normalized WA on /students", async () => {
    await openScreen("/students", "Data siswa");
    await screen.findAllByText("Bima Adi Nugraha");
    const dialog = await openDialog("Tambah siswa", "Tambah siswa");

    fireEvent.change(within(dialog).getByLabelText("Nama lengkap"), {
      target: { value: "Citra Lestari" },
    });
    fireEvent.change(within(dialog).getByLabelText("NISN"), { target: { value: "0091234563" } });
    fireEvent.change(within(dialog).getByLabelText("Alamat (opsional)"), {
      target: { value: "Desa Cranggang RT 01 RW 02" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nama orang tua/wali (opsional)"), {
      target: { value: "Nurhayati" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nomor WA orang tua/wali (opsional)"), {
      target: { value: "12345" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tambah siswa" }));

    await within(dialog).findByText(/Nomor WA orang tua\/wali harus diawali 08 atau 628/);
    expect(requests.filter((request) => request.method === "POST")).toEqual([]);

    fireEvent.change(within(dialog).getByLabelText("Nomor WA orang tua/wali (opsional)"), {
      target: { value: "0812-3456-7890" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tambah siswa" }));

    await waitFor(() =>
      expect(requests).toContainEqual(
        expect.objectContaining({ path: "/api/students", method: "POST" }),
      ),
    );
    const sent = requests.find((request) => request.method === "POST");
    expect(JSON.parse(String(sent?.body))).toMatchObject({
      name: "Citra Lestari",
      nisn: "0091234563",
      address: "Desa Cranggang RT 01 RW 02",
      parentName: "Nurhayati",
      parentWhatsapp: "6281234567890",
    });
  });

  it("explains optional columns, 5 MB / 2.000 rows, and no-formula rule in Impor Excel dialog", async () => {
    await openScreen("/students", "Data siswa");
    await screen.findAllByText("Bima Adi Nugraha");
    const dialog = await openDialog("Impor Excel", "Impor siswa dari Excel");
    expect(within(dialog).getByText(/Nomor WA Orang Tua\/Wali/)).toBeTruthy();
    expect(within(dialog).getByText(/5 MB/)).toBeTruthy();
    expect(within(dialog).getByText(/2\.000 siswa/)).toBeTruthy();
    expect(within(dialog).getByText(/Jangan pakai rumus di sel data/)).toBeTruthy();
    expect(primaryButtons(dialog)).toEqual(["Pilih berkas Excel"]);
    expectCleanScreen();
  });

  it("switches all 3 /calendar tabs with scoped holidays and opens clean dialogs", async () => {
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : String(input);
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/admin/holidays" && (init?.method ?? "GET") === "GET") {
        return Response.json({
          holidays: [
            {
              date: "2026-08-17",
              name: "Hari Kemerdekaan",
              type: "holiday",
              kind: "national",
              source: "kalender",
              groupId: null,
              updatedAt: "2026-07-15T06:45:00+07:00",
              updatedBy: "staff-admin",
            },
            {
              date: "2026-09-10",
              name: "Asesmen kelas 9",
              type: "holiday",
              kind: "school",
              source: "manual",
              groupId: null,
              scope: "grade",
              grades: [9],
              scopedHolidays: [
                {
                  id: "scoped-g9",
                  name: "Asesmen kelas 9",
                  kind: "school",
                  scope: "grade",
                  grades: [9],
                },
                {
                  id: "scoped-7b",
                  name: "Kunjungan belajar 7B",
                  kind: "school",
                  scope: "class",
                  classIds: ["2026-2027_7b"],
                  classNames: ["7B"],
                },
              ],
              updatedAt: "2026-07-15T06:45:00+07:00",
              updatedBy: "staff-admin",
            },
          ],
        });
      }
      return baseFetch(input, init);
    });

    await openScreen("/calendar", "Kalender sekolah");
    await screen.findByText("Hari Kemerdekaan");
    expect(screen.getByText("Asesmen kelas 9")).toBeTruthy();
    expect(screen.getByText("Kelas 9")).toBeTruthy();
    expect(screen.getByText("Kunjungan belajar 7B")).toBeTruthy();
    expect(screen.getByText("Kelas 7B")).toBeTruthy();
    expect(primaryButtons()).toEqual(["Tambah hari libur"]);
    expectCleanScreen();

    const addHolidayDialog = await openDialog("Tambah hari libur", "Tambah hari libur");
    fireEvent.change(within(addHolidayDialog).getByLabelText("Cakupan libur"), {
      target: { value: "grade" },
    });
    expect(within(addHolidayDialog).getByLabelText("Kelas 9")).toBeTruthy();
    fireEvent.change(within(addHolidayDialog).getByLabelText("Cakupan libur"), {
      target: { value: "class" },
    });
    await within(addHolidayDialog).findByLabelText("7A");
    expect(primaryButtons(addHolidayDialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
    fireEvent.click(within(addHolidayDialog).getByRole("button", { name: "Batal" }));

    fireEvent.click(screen.getByRole("tab", { name: "Pola jam mingguan" }));
    await screen.findByRole("table", { name: "Daftar pola jam mingguan" });
    expect(primaryButtons()).toEqual(["Tambah pola mingguan"]);
    expectCleanScreen();

    const weeklyDialog = await openDialog("Tambah pola mingguan", "Tambah pola jam mingguan");
    expect(within(weeklyDialog).getByLabelText("Berlaku mulai")).toBeTruthy();
    expect(within(weeklyDialog).getByLabelText("Senin")).toBeTruthy();
    expect(within(weeklyDialog).getByLabelText("Minggu")).toBeTruthy();
    expect(primaryButtons(weeklyDialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
    fireEvent.click(within(weeklyDialog).getByRole("button", { name: "Batal" }));

    fireEvent.click(screen.getByRole("tab", { name: "Jadwal khusus" }));
    const specialTable = await screen.findByRole("table", { name: "Daftar jadwal khusus" });
    expect(within(specialTable).getByText("Jam masuk Ramadan")).toBeTruthy();
    expect(primaryButtons()).toEqual(["Tambah jadwal khusus"]);
    expectCleanScreen();

    const specialDialog = await openDialog("Tambah jadwal khusus", "Tambah jadwal khusus");
    expect(within(specialDialog).getByLabelText("Nama jadwal")).toBeTruthy();
    expect(within(specialDialog).getByLabelText("Buka hari non-sekolah")).toBeTruthy();
    expect(primaryButtons(specialDialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
  });

  it("opens Ubah jam hari ini modal from /calendar and /scan with one primary button", async () => {
    await openScreen("/calendar", "Kalender sekolah");
    await screen.findByText("Hari Kemerdekaan");
    const calDialog = await openDialog("Ubah jam hari ini", "Ubah jam hari ini");
    await within(calDialog).findByLabelText("Jam buka scan");
    expect(within(calDialog).getByLabelText("Alasan perubahan")).toBeTruthy();
    expect(within(calDialog).getByText("Batas tepat waktu: 07.00")).toBeTruthy();
    expect(primaryButtons(calDialog)).toEqual(["Simpan jam hari ini"]);
    expectCleanScreen();
    cleanup();

    await openScreen("/scan", "Pindai QR");
    await screen.findAllByText("Aisyah Putri Ramadhani");
    const scanDialog = await openDialog("Ubah jam hari ini", "Ubah jam hari ini");
    await within(scanDialog).findByLabelText("Jam tutup scan");
    expect(primaryButtons(scanDialog)).toEqual(["Simpan jam hari ini"]);
    expectCleanScreen();
  });

  it("keeps /leaves read-only for headmaster and vice_headmaster", async () => {
    const baseFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = input instanceof Request ? input.url : String(input);
      const path = new URL(raw, "http://localhost").pathname;
      if (path === "/api/leaves") {
        const list = API_RESPONSES["/api/leaves"] as Record<string, unknown>;
        return Response.json({ ...list, canManage: false });
      }
      if (path === "/api/leaves/options") {
        const options = API_RESPONSES["/api/leaves/options"] as Record<string, unknown>;
        return Response.json({ ...options, canManage: false, canBulkAllClasses: false });
      }
      return baseFetch(input, init);
    });

    for (const role of ["headmaster", "vice_headmaster"] as const) {
      roles = [role];
      await openScreen("/leaves", "Izin dan Dispensasi");
      await screen.findAllByText("Aisyah Putri Ramadhani");
      expect(screen.queryByRole("button", { name: "Catat izin" })).toBeNull();
      expect(screen.queryByRole("tab", { name: "Dispensasi massal" })).toBeNull();
      expect(primaryButtons()).toEqual([]);
      expectCleanScreen();
      cleanup();
    }
  });

  it("opens Catat izin dialog and switches to Dispensasi massal tab with clean copy", async () => {
    await openScreen("/leaves", "Izin dan Dispensasi");
    await screen.findAllByText("Aisyah Putri Ramadhani");
    const createDialog = await openDialog("Catat izin", "Catat izin siswa");
    expect(within(createDialog).getByLabelText("Siswa")).toBeTruthy();
    expect(within(createDialog).getByLabelText("Jenis")).toBeTruthy();
    expect(within(createDialog).getByLabelText("Keterangan")).toBeTruthy();
    expect(primaryButtons(createDialog).length).toBeLessThanOrEqual(1);
    expectCleanScreen();
    fireEvent.click(within(createDialog).getByRole("button", { name: "Batal" }));

    fireEvent.click(screen.getByRole("tab", { name: "Dispensasi massal" }));
    await screen.findByLabelText("Cakupan");
    expect(primaryButtons().length).toBeLessThanOrEqual(1);
    expectCleanScreen();
  });

  it("opens Rekap rapor semester tab on /reports with Excel/PDF only and clean copy", async () => {
    await openScreen("/reports", "Rekap kehadiran");
    fireEvent.click(screen.getByRole("tab", { name: "Rekap rapor semester" }));
    const table = await screen.findByRole("table", { name: "Rekap rapor semester" });
    expect(within(table).getByRole("link", { name: "Aisyah Putri Ramadhani" })).toBeTruthy();
    expect(within(table).getByText("Pindah dari 7B")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unduh Excel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unduh PDF" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /CSV/i })).toBeNull();
    expectCleanScreen();
  });

  it("opens student history route /reports/students/:id with summary, conflict notice, and no CSV", async () => {
    await openScreen("/reports/students/student-1", "Aisyah Putri Ramadhani");
    expect(screen.getByRole("region", { name: "Ringkasan periode" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Riwayat kehadiran siswa" });
    expect(within(table).getByText("Perlu diperiksa: ada izin dan scan masuk.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unduh Excel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unduh PDF" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /CSV/i })).toBeNull();
    expectCleanScreen();
  });

  it("opens Log aktivitas and Log lampiran tabs on /admin with clean copy", async () => {
    await openScreen("/admin", "Administrasi");
    fireEvent.click(await screen.findByRole("tab", { name: "Log aktivitas" }));
    const activityTable = await screen.findByRole("table", { name: "Log aktivitas" });
    expect(within(activityTable).getByText("Ekspor laporan")).toBeTruthy();
    expect(within(activityTable).getByText("Rina Kusuma, S.Pd.")).toBeTruthy();
    expectCleanScreen();

    fireEvent.click(screen.getByRole("tab", { name: "Log lampiran" }));
    const attachmentTable = await screen.findByRole("table", { name: "Log akses lampiran" });
    expect(within(attachmentTable).getByText("Pratinjau")).toBeTruthy();
    expect(within(attachmentTable).getByText("Aisyah Putri Ramadhani")).toBeTruthy();
    expectCleanScreen();
  });
});
