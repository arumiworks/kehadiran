# Design guide: PRIMA Absensi

Staff screens use **shadcn/studio** (full React with Radix UI, Lucide icons, `class-variance-authority`, `tw-animate-css`, and lazy Recharts) in the **default neutral monochrome** light theme (D-87, replacing Carbon from D-67). Clean every screen with `deslop-ui` (`.agents/skills/deslop-ui/SKILL.md`). This guide wins when Impeccable conflicts.

Use the local shadcn/studio primitives in `src/web/components/ui/` first, plain semantic HTML second, and custom components last. Do not reintroduce Carbon (`@carbon/*`, `carbon.scss`, `sass`, `.cds--*`), another UI library, gradients, decorative badges, or colored left-border accents.

## Where things are

| File                                              | Holds                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components.json`                                 | shadcn/studio config (`style: "new-york"`, `baseColor: "neutral"`, `iconLibrary: "lucide"`, `tailwind.css: "src/web/styles.css"`)                                                                                                                                                                                                                                            |
| `src/web/styles.css`                              | Font faces, neutral monochrome variables, semantic attendance status tokens, `@theme inline`, `.type-*` classes, `.app-scroller` scrollbar styling, and `prefers-reduced-motion`                                                                                                                                                                                             |
| `src/web/components/ui/`                          | 21 Radix-backed shadcn/studio primitives: `alert`, `badge`, `button`, `card`, `chart`, `checkbox`, `dialog`, `dropdown-menu`, `input`, `label`, `native-select`, `progress`, `radio-group`, `separator`, `sheet`, `skeleton`, `spinner`, `table`, `tabs`, `textarea`, `tooltip`                                                                                              |
| `src/web/components/form-fields.tsx`              | Composed accessible form fields: `TextField`, `PasswordField`, `SearchField`, `SelectField`, `TextareaField`, `CheckboxField`, `FilePickerButton`                                                                                                                                                                                                                            |
| `src/web/components/`                             | Shared domain parts: `PageHeader`, `Notice`, `WaHoldBanner`, `AppModal`, `AttendanceStatus`, `EmptyState`, `Facts`, `SortHeader`, `CursorPagination`, `BrandMark`, `StudentPhoto`, `ClassScheduleViewer`, `toast`, and `layout/app-shell`                                                                                                                                    |
| `src/web/__tests__/screens.test.tsx`              | Opens every screen (including `/schedules`, `/login` -> `/publik` link, `/leaves`, `/reports` 2-tab view, `/reports/students/$studentId`, and `/admin` log tabs) with fictional data and checks plain Indonesian copy, single primary action, zero `.cds--*` remnants, zero CSV buttons, labels, duplicate IDs, `/calendar` 3-tab flows, and the `"Ubah jam hari ini"` modal |
| `src/web/__tests__/public-and-schedules.test.tsx` | Tests ADP-P6 `/publik` zero-PII overview, `"Data hari ini belum final"`, closed-day and scoped-holiday notices, read-only timetable rendering, strict plain-text XSS escaping (`<script>`, `<img onerror>`, `<b>`), `/schedules` for staff and admin, and `/admin` **Pengumuman**, **Mata pelajaran**, and **Jadwal kelas** tabs                                             |
| `src/web/__tests__/whatsapp-ui.test.tsx`          | Tests ADP-P7 `/admin` **Notifikasi WhatsApp** tab (missing-key state, settings save, template edit modal + live fictional preview, test send with masked phone toast, outbox filter/retry/cancel, single primary action, plain Indonesian copy) and `WaHoldBanner` on `/` and `/scan` (admin/duty teacher only, release/cancel modals, `<= 1` primary button)                |
| `src/web/__tests__/scan-camera.test.tsx`          | Tests the `/scan` camera lifecycle, QR decode, camera switching, denied permission, holiday/before-open/after-close lockouts (keeping manual entry enabled after close with D-120 reasons), Grade 9 scoped holiday rejection, and single-primary-button network retry                                                                                                        |
| `src/web/__tests__/scan-offline.test.tsx`         | Tests ABS-28/ADP-P4 local-first scan queueing, D-120 manual reasons (`Catatan (opsional)`), reload flush, `"Perlu diperiksa"`, colleague isolation, stale next-day transition, sign-out warning modal, already-recorded timed homeroom gate, and offline rejection for scoped holidays / out-of-window scans                                                                 |
| `src/web/__tests__/dashboard.test.tsx`            | Tests ABS-30/ADP-P5 Beranda dashboard questions, `Dispensasi`, `Belum hadir`, `"Data hari ini belum final"` notice, `(Hadir + Terlambat + Dispensasi)` formula caption, `"Lihat sebagai tabel"` toggles, closed-day mode, empty state, and duty-teacher scope                                                                                                                |
| `src/web/__tests__/attendance-absence.test.tsx`   | Tests ABS-32/ADP-P4 Alfa-only unrecorded recording modal (`BR-KOR-07`), D-120 correction dropdowns, `"Catat Alfa"`, leave links, permissions, and plain Indonesian copy (wrapped in minimal TanStack Router context for student-history links)                                                                                                                               |
| `src/web/__tests__/reports-flyer.test.tsx`        | Tests ABS-31/ADP-P5 closed-day, scoped-holiday (`scopedClosedReason`), and range-mode flyer button disabling, Indonesian hints, and `downloadFlyerJpg` rejection                                                                                                                                                                                                             |
| `src/web/__tests__/student-xlsx.test.ts`          | Tests ADP-P1 student XLSX template (`No.` `ROW()-1`, text `@` format, `quotePrefix` safety), 3 optional parent/address columns, formula rejection, and 5 MB / 2,000-row limits                                                                                                                                                                                               |

## Layout

- The shell (`src/web/components/layout/app-shell.tsx`) has a light `h-14` top header, a desktop sidebar rail from `lg` (`66rem`), and a Radix `Sheet` mobile drawer below `lg` (rendered only when open). Active navigation links use subtle surface contrast (`bg-accent`), never a colored left border.
- A page is one column of sections with space between them. Do not nest boxes inside boxes. Use borders or subtle muted surfaces only where a container needs an edge (tables, dialogs, or scan results).
- Breakpoints: `md` 42rem, `lg` 66rem, `xl` 82rem.
- Controls use generous touch height (`h-11` / 44px default on `Button` and inputs, `h-12` `lg`) and readable input font sizing (`text-[max(1rem,1em)]`) to avoid mobile zoom.
- Tables stay tables on laptops. On phones, attendance and recap switch to readable cards/lists with the same facts.
- Scroll containers use `.app-scroller` with standard `scrollbar-width: thin` and `scrollbar-color`, plus an `@supports not (scrollbar-color: auto)` WebKit fallback.

## Colour

- Neutral monochrome palette for chrome and actions: `--background: #ffffff`, `--foreground: #09090b`, `--primary: #18181b`, `--primary-foreground: #fafafa`, `--secondary`/`--muted`/`--accent: #f4f4f5`, `--muted-foreground: #52525b`, `--border: #e4e4e7`, `--border-strong: #a1a1aa`, `--input: #71717a`, `--ring: #18181b`, and `--destructive: #dc2626`.
- Semantic colors are reserved strictly for attendance status and errors (contrast at least 4.5:1 as text on white and on its own tint):
  - Hadir: `--status-present: #15803d` on `#f0fdf4`
  - Terlambat: `--status-late: #b45309` on `#fffbeb`
  - Izin: `--status-excused: #0369a1` on `#f0f9ff`
  - Sakit: `--status-sick: #7e22ce` on `#faf5ff`
  - Dispensasi: `--status-dispensasi: #0f766e` on `#f0fdfa`
  - Alfa and rejected: `--status-reject: #b91c1c` on `#fef2f2`
  - Belum ada catatan: `--status-unrecorded: #52525b` on `#f4f4f5`
- Status always has a Lucide icon and a word. Never use colour alone.
- Charts on Beranda load `recharts` lazily via `src/web/components/ui/chart.tsx` inside `src/web/routes/dashboard/dashboard-charts.tsx` only after figures arrive (`isAnimationActive={false}`, `radius={0}`, straight lines with dots, Indonesian tooltips/legends, and a `"Lihat sebagai tabel"` toggle beside every chart).
- Work pages are light only (`color-scheme: light`). The app is read in a bright corridor.

## Type

IBM Plex Sans (variable Fontsource) for all staff screens and the Option C recap flyer (D-86). Report PDFs embed static TTF files (`public/fonts/ibm-plex-sans-{regular,semibold}.ttf`). Use the `type-*` classes in `src/web/styles.css`: `type-student`, `type-page`, `type-section`, `type-item`, `type-body`, and `type-help`.

Plus Jakarta Sans stays loaded for student QR cards (`src/web/lib/student-qr-cards.ts`) only.

**Token discipline (D-95):** shadcn/studio primitives, semantic CSS tokens from `src/web/styles.css`, and `.type-*` classes provide components, color, and typography. Use Tailwind utilities for layout, spacing, and semantic token classes only; do not add new raw Tailwind palette utilities (for example `text-blue-600`, `bg-emerald-50`) or ad-hoc typography overrides.

## Actions and anti-slop rules

- One primary `Button` (`variant="default"`, `data-primary-action="true"`) per view, and one per dialog (tested). `Button` defaults to `type="button"`. Other actions use `outline`, `secondary`, or `ghost`.
- A button says what it does: "Simpan perubahan", not "OK".
- Rare actions go in a Radix `DropdownMenu`.
- Deleting or replacing data uses `variant="destructive"` inside a dialog that says what will be lost. Restore stays locked until the school name is typed (tested).
- Hide what a role cannot open. Do not show it disabled.
- Avoid `deslop-ui` anti-patterns: no colored left/start borders (`border-l-2`/`4`), no decorative `Sparkles` icons, no background gradients, no heavy shadows (`shadow-lg`/`shadow-xl`), and no redundant wrapper boxes.

## Dialogs, messages, and empty lists

- Use `AppModal` (Radix `Dialog`, `data-modal-dialog="true"`) for every dialog. Its contents mount only while open, focus returns to the trigger, and outside clicks are prevented when locked.
- Use `Notice` (flat `Alert` without colored left borders) for a problem that stays on the page. It states what happened and what to do next, with `"Coba lagi"` placed below it.
- A failed restore says whether school data was returned from the safety backup, or that data may be incomplete and names that backup. It does not say data was unchanged after writes have started.
- Use a flat `sonner` toast (`src/web/components/toast.tsx` with Lucide icons) only for something that already succeeded or that staff cannot fix on this page.
- An empty list says it is empty and offers the first step.

## Words

- Plain Indonesian, sentence case, and "Anda" (D-68).
- Dates look like 4 Juni 2026. Times look like 07.00.
- Every UI primitive uses explicit Indonesian labels (for example `"Tutup"`, `"Tutup menu"`, `"Tampilkan sandi"`, `"Hapus pencarian"`). Automated tests forbid English defaults and `.cds--*` classes.
- Do not show Firestore, R2, Hono, or task IDs.
- **ADP-P4 status and reason controls:** Unrecorded students on active school days before `closeScanTime` show `"Belum hadir"` (`pendingLabel` prop on `AttendanceStatus`); finalized automatic absences show `"Alfa otomatis"`. Manual arrival (`/scan`) and attendance corrections (`/attendance`) use standardized D-120 reason `<select>` dropdowns with `"Catatan (opsional)"` (mandatory 5–255 chars for `"Lainnya"`). Corrections limit targets to Hadir/Terlambat/Alfa and link to `/leaves` for Izin/Sakit/Dispensasi (`BR-KOR-07`). Rare/destructive actions (`"Batalkan manual"`, `"Hapus koreksi"`, clock-drift `"Terima"`/`"Tolak"` in `FlaggedScansPanel`) use `outline` buttons and a single non-nested `AppModal`.
- **ADP-P5 reporting, history, and log screens:** Beranda and `/reports` show `Dispensasi` (`#0f766e`), conditional `Belum hadir` (when `!isFinal` or any `belumHadir > 0`), `Ketidakhadiran` (excluding `Dispensasi`), exact integer half-up `Kehadiran (%)` (using `"-"` in React DOM for null, never `\u2014`), and `"Data hari ini belum final"` notices. `/reports` uses 2 shadcn `Tabs` (**Rekap harian dan rentang**, **Rekap rapor semester**); `/reports/students/$studentId` provides single-student history linked from `/reports`, `/attendance`, and `/students`; `/admin` adds lazy-mounted **Log aktivitas** and **Log lampiran** tabs. All export buttons use `variant="outline"` (no CSV per D-121).
- **ADP-P6 public info, schedules, and admin tabs:** `/publik` is unauthenticated (linked from `/login` via an outline `<Link>` so `"Masuk"` remains the sole primary button) and displays official school info, strictly escaped plain-text announcements (`splitAnnouncementParagraphs`, zero `dangerouslySetInnerHTML`), today's per-class aggregate counts with `"Data hari ini belum final"` and closed-day/scoped-holiday notices, the shared read-only `ClassScheduleViewer` (desktop semantic `<Table>`, mobile stacked list), and the privacy notice footer. `/schedules` reuses `ClassScheduleViewer` for all 7 signed-in staff roles (with an admin-only outline `"Kelola jadwal"` link). `/admin` uses a single-row scrollable `TabsList` (`max-w-full`) across 9 tabs, adding **Pengumuman**, **Mata pelajaran**, **Jadwal kelas**, and **Notifikasi WhatsApp**, plus the `publicRecapEnabled` toggle in **Pengaturan**.
- **ADP-P7 WhatsApp notifications and hold banner:** `/admin` **Notifikasi WhatsApp** uses flat monochrome sections (settings with sole primary `"Simpan pengaturan"`, 4 event templates with non-nested `AppModal` editor & live fictional preview, test send showing masked phone in toast, and outbox monitor with desktop `<Table>` + mobile stacked list and same-day `"Kirim ulang"` / `"Batalkan"` outline buttons). Missing server key wording never leaks `"token"`, `"secret"`, `"Cloudflare"`, or `"Worker"`. `WaHoldBanner` renders below `<PageHeader>` on `/` and `/scan` for `admin` and `duty_teacher` only, using `variant="outline"` buttons (`"Lepas dan kirim sekarang"`, `"Batalkan hari ini"`) with non-nested confirmation `AppModal` dialogs so `/` and `/scan` keep `<= 1` primary action.

## Scan result

This is the screen that matters most (D-43). The student name, class, and status are the largest things on it. On a phone the result comes before the camera. The tint of the result shows the status, together with the Lucide icon and the word. No illustration goes here.

## Exports and brand

- **ADP-P5 exports (`D-109`, `D-121`):** `report-xlsx.ts` (`quotePrefix`-safe `LP-01`–`LP-05`), `report-pdf.ts` (IBM Plex Sans white palette with optional homeroom NIP signature block), and Option C `report-flyer.ts` (`Dispensasi`, conditional `"Belum hadir"`, not-final subtitle, scoped-holiday guard, zero student names/NISN). Student QR cards (`src/web/lib/student-qr-cards.ts`), existing cover PNGs (`public/og-login.png`, `public/changelog/*/cover.png`), and official logos stay unchanged. Strictly XLSX, PDF, and JPG flyer (no CSV).
- The transparent square emblem `public/brand/logo-smp-1-dawe-square.png` is in the header. The PRIMA landscape logo `public/brand/logo-prima-landscape.png` is on the sign-in page. Both can be replaced by an Admin upload. Do not draw a new version of either logo.
- Illustrations follow [`visuals/MASTER.md`](visuals/MASTER.md), which uses this neutral shadcn/studio look instead of Carbon (D-127). The 7 delivered images stay; `visuals/out/` keeps how they were made.
