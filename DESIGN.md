# Design guide: PRIMA Absensi

Staff screens use [Carbon](https://carbondesignsystem.com/) in the white theme (D-67). Carbon decides how a control looks and behaves. This guide holds only what Carbon does not decide.

Use Carbon first, plain HTML second, and a component of our own last. Do not add another component library, icon set, colour, shadow, or rounded corner.

## Where things are

| File                                            | Holds                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/web/carbon.scss`                           | The Carbon parts we load, the white theme, attendance colours, and the `type-*` classes                                                                            |
| `src/web/styles.css`                            | Fonts and the Tailwind names that point at Carbon tokens                                                                                                           |
| `src/web/components/`                           | The few shared parts: `PageHeader`, `Notice`, `AppModal`, `AttendanceStatus`, `EmptyState`, `Facts`, `SortHeader`, `CursorPagination`, `BrandMark`, `StudentPhoto` |
| `src/web/__tests__/screens.test.tsx`            | Opens every screen with fictional data and checks the rules marked "tested" below                                                                                  |
| `src/web/__tests__/scan-camera.test.tsx`        | Tests the Carbon `/scan` camera lifecycle, QR decode, camera switching, denied permission, holiday lockout, and single-primary-button network retry                |
| `src/web/__tests__/scan-offline.test.tsx`       | Tests ABS-28 local-first scan queueing, reload flush, `"Perlu diperiksa"`, colleague isolation, stale next-day transition, and sign-out warning modal              |
| `src/web/__tests__/dashboard.test.tsx`          | Tests ABS-30 Beranda dashboard questions, `"Lihat sebagai tabel"` toggles, closed-day mode, empty state, and duty-teacher scope                                    |
| `src/web/__tests__/attendance-absence.test.tsx` | Tests ABS-32 single and bulk unrecorded absence recording modal, permissions, and Indonesian copy                                                                  |
| `src/web/__tests__/reports-flyer.test.tsx`      | Tests ABS-31 closed-day and range-mode flyer button disabling, Indonesian hints, and `downloadFlyerJpg` rejection on closed days                                   |

A Carbon part needs its styles in `carbon.scss` before it can be used (including sub-modules such as `data-table/sort` and `data-table/skeleton`, which `data-table` does not bundle, and `progress-bar` for bulk photo upload). Load only the parts a screen uses.

## Layout

- The shell is Carbon UI Shell: a white header, a side menu on a laptop, and a menu button below 66rem.
- A page is one column of sections with space between them. Do not put a box inside a box. A border or a grey surface is for a thing that needs an edge, such as a table or a scan result.
- Breakpoints are the Carbon ones: `md` 42rem, `lg` 66rem, `xl` 82rem.
- Controls are 48px tall, so they can be used with a thumb.
- A table stays a table on a laptop. On a phone, the attendance list and the recap become a list with the same facts.

## Colour

- Blue 60 (`#0f62fe`) is for the main action, links, and focus. Everything else is grey.
- Green 60 (Hadir, `#198038`), orange 60 (Terlambat, `#ba4e00`), cyan 70 (Izin, `#00539a`), purple 60 (Sakit, `#8a3ffc`), red 60 (Alfa and rejected, `#da1e28`), and gray 60 (Belum ada catatan, `#6f6f6f`) are for attendance status and errors only. Each keeps a contrast of at least 4.5:1 as text on white and on its own `-10` tint.
- Status always has an icon and a word. Never use colour alone.
- Charts on Beranda load `@carbon/charts-react` lazily inside `src/web/routes/dashboard/dashboard-charts.tsx` only after figures arrive. Keep `toolbar: { enabled: false }`, `animations: false`, `theme: "white"`, `truncation: { type: TruncationTypes.NONE }` on legends, straight lines with visible points, and an Indonesian `"Lihat sebagai tabel"` toggle beside every chart.
- Work pages are light only. The app is read in a bright corridor.

## Type

IBM Plex Sans for all staff screens, the Option C recap flyer (D-86), and the report PDFs (embedded static TTF files in `public/fonts/ibm-plex-sans-{regular,semibold}.ttf`). Use the `type-*` classes: `type-student` for the name on a scan result, `type-page` for the page title, `type-section`, `type-item`, `type-body`, and `type-help`. Do not set a font size by hand.

Plus Jakarta Sans stays loaded for student QR cards (`src/web/lib/student-qr-cards.ts`) only.

## Actions

- One filled blue button per view, and one per dialog (tested). Other actions are `tertiary` or `ghost`.
- A button says what it does: "Simpan perubahan", not "OK".
- Rare actions go in a menu.
- Deleting or replacing data uses a red button inside a dialog that says what will be lost. Restore stays locked until the school name is typed (tested).
- Hide what a role cannot open. Do not show it disabled.

## Dialogs, messages, and empty lists

- Use `AppModal` for every dialog. Its contents exist only while it is open, and focus returns to the button that opened it.
- Use `Notice` for a problem that stays on the page. It says what happened and what to do next. Do not put a button inside a Carbon notification, because Carbon throws an error. `Notice` places "Coba lagi" below it.
- Use a toast only for something that has already worked, or that staff cannot fix on this page.
- An empty list says it is empty and offers the first step.

## Words

- Plain Indonesian, sentence case, and "Anda" (D-68).
- Dates look like 4 Juni 2026. Times look like 07.00.
- Carbon has English default labels, such as "Close" and "Show password". Give each part its Indonesian label (tested).
- Do not show Firestore, R2, Hono, or task IDs.

## Scan result

This is the screen that matters most (D-43). The student name, class, and status are the largest things on it. On a phone the result comes before the camera. The tint of the result shows the status, together with the icon and the word. No illustration goes here.

## Brand

- The transparent square emblem `public/brand/logo-smp-1-dawe-square.png` is in the header. The PRIMA landscape logo `public/brand/logo-prima-landscape.png` is on the sign-in page. Both can be replaced by an Admin upload.
- Do not draw a new version of either logo.
