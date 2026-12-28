# Next session context

This file is the **only mandatory read** when starting a session (D-91). Read [Decisions](DECISIONS.md) (index), [Open tasks](TASKS.md), and the relevant sections of [Attendance design](../absensi/rancangan.md) as needed for your task.

## Product and status

- **PRIMA Absensi** is the student arrival app for **SMP Negeri 1 Dawe Kudus** (`arumiworks/kehadiran`).
- **Decisions through D-104** are binding. W-03 through W-16 are closed. Adaptation questions W-17 onward stay open in [open questions](../adaptasi/open-questions.md).
- **Spensada adaptation (D-96 to D-104):** The owner chose the Spensada product scope as the target, rewritten for Workers. Batches 1 and 2 are merged on `main` (PR #52 and PR #53). Documents: [index](../adaptasi/README.md), [gap map](../adaptasi/gap-map.md), [open questions](../adaptasi/open-questions.md), [product overview](../adaptasi/product-overview.md), and [roles](../adaptasi/roles.md). Students still have no accounts. Scanning stays with the duty teacher or admin. Target roles add counselor teacher and vice headmaster; vice headmaster matches headmaster. Live attendance rules stay unchanged until the owner approves each proposed replacement. Implementation stays closed until the agreed documents are complete. Next batch is business rules, after W-17 and W-33.
- **ABS-01 through ABS-33** are merged on `main` (through PR #37). Shipped features: online + local-first offline QR scanning (`prima-absensi-scan-v1` IndexedDB queue, batch sync, 5-wave scan prefetch), single/bulk unrecorded Izin/Sakit/Alfa on school days (arrival overrides with `changes` audit), daily `attendanceSummaries/{date}` (17:00 Asia/Jakarta cron) + lazy Recharts dashboard on Beranda, `/calendar` school calendar with `arumiworks/kalender` import and closed-day handling, class correction, recap parity, automatic `No.` row numbers, Excel/PDF/Option C JPG flyer exports, deduplicated monthly backups (`backups/photo-store/`, last day of month at 22:00 Asia/Jakarta), admin-only restore, and single/bulk student photos.
- **Audit remediation series (D-88 to D-95):** All 8 PRs are merged on `main`: PR #38 (`AUD-01`), PR #46 (`AUD-02`, replacing auto-closed #39), PR #40 (`AUD-03`), PR #41 (`AUD-04`), PR #42 (`AUD-05`), PR #43 (`AUD-06`), PR #44 (`AUD-07`), and PR #45 (`AUD-08`). ADP-01 and ADP-02 are merged. Open adaptation tasks ADP-03 through ADP-05 are in [TASKS.md](TASKS.md).
- **Local scan gate:** On the device, a homeroom correction that already has an arrival time is already recorded. A later scan can still override an absence that has no arrival time.
- **Backup and restore honesty:** A backup snapshot does not claim a student photo that was not copied. Restore checks backup photo files before changing school data, and returns data from the safety backup if a later step fails.
- **Export archive period:** A homeroom teacher can archive a class recap or class report only for dates their assignment covers, matching the attendance report.
- **Living docs:** The decision index, README, deployment classifier note, changelog image notes, and dashboard plan match `arumiworks/kehadiran` and the shadcn/studio screens. `changelog-cover` remains an open visual layer and is not installed in the app.

## Stack and design

- **Runtime & tooling:** Node.js 26.15.1, pnpm 12.31.0, React 19, Vite 8, TypeScript 7, Hono 5 on Cloudflare Workers, private R2 (`STORAGE`), Cloud Firestore REST, Firebase Auth, `jose`, Biome, Vitest.
- **UI system (D-87):** **shadcn/studio** full React (`radix-ui`, `lucide-react`, `class-variance-authority`, `tw-animate-css`, lazy `recharts` in `dashboard-charts.tsx`) in the **neutral monochrome** light theme with semantic attendance status colors only. Carbon Design is completely removed — do not reintroduce it. Read [`DESIGN.md`](../../DESIGN.md) before changing any staff screen (`DESIGN.md` + `deslop-ui` win over Impeccable).
- **Exports & brand assets:** Option C recap flyer (`report-flyer.ts`), IBM Plex Sans report PDFs (`report-pdf.ts`), browser-generated QR cards (`student-qr-cards.ts`), square emblem (`public/brand/logo-smp-1-dawe-square.png`), PRIMA landscape logo (`public/brand/logo-prima-landscape.png`), and existing PNG covers (`public/og-login.png`, `public/changelog/*/cover.png`) stay unchanged.
- **Visuals:** Managed through `visuals/` (D-71). Image models must never generate the emblem, a QR code, a student photo, or an invented `attendance-chart`.

## Access, safety, and operations

- **Roles:** Live rights stay scan (`duty_teacher`, `admin`); view attendance (`homeroom_teacher`, `tu`, `headmaster`, `admin`); correction & unrecorded absence (`active homeroom teacher` per D-48 + `admin`); reports (`headmaster`, `tu`, `homeroom_teacher`, `admin`); restore (`admin` only, after safety backup and typing school name). Target docs add counselor teacher and vice headmaster (D-103); vice headmaster matches headmaster. Counselor write rights wait for W-33.
- **Live data:** Never use production Firebase, production R2, or live snapshots in development or tests (D-65, D-72). The owner restores live school data themselves. Always use fictional student/staff data.
- **Closed field checks:** The owner already confirmed laptop/phone cameras (ABS-15) and printed PDF/flyer/QR cards (ABS-16) work at school; do not reopen unless asked.
- **CI/CD:** Pull requests run `Test` (full `pnpm verify` on code/config/visuals; light `docs-lint` on docs-only PRs). Merges to `main` deploy straight to production via one `Verify and deploy` job with `/api/health` check (`vars.PRODUCTION_URL`), skipping docs-only pushes (`workflow_dispatch` always deploys). No PR preview (D-72). Never auto-merge.
