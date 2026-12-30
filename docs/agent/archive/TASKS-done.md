# Completed tasks archive

Back to [Open task list](../TASKS.md). All completed tasks preserved verbatim.

## ABS-01 — Interview arrival rules, roles, and sign-in

- **Status:** Done
- **Owner and acceptance:** Coordinator. Decisions D-01 through D-05 recorded.

## ABS-02 — Initial design, workflow, and decision log

- **Status:** Done
- **Owner and acceptance:** Coordinator. Design-stage documents stored in the app repository.

## ABS-03 — Install local Impeccable in the app repository

- **Status:** Done
- **Owner and acceptance:** Coordinator. Codex skill 4.13.16 is in `.agents/skills/impeccable`.

## ABS-04 — Continue the operational-rules interview

- **Status:** Done
- **Owner and acceptance:** Decisions D-21 through D-26 recorded. Closed W-03 through W-08.

## ABS-05 — Set up React and the Hono.js API on Cloudflare Workers. Test Firebase Auth and Firestore in development

- **Status:** Done
- **Owner and acceptance:** Worker foundation, username and Google auth, `jose` session and CSRF, multi-role RBAC, Firestore rules, school assets, `/login`, app shell, and `/admin`. Passed lint, typecheck, test, build, and browser checks.

## ABS-06 — Build student data, classes, and XLSX import

- **Status:** Done
- **Owner and acceptance:** Class and student CRUD, transactional NISN index, delete guard D-32, bulk class move, XLSX diff import, QR cards, and the `/students` table. Passed lint, typecheck, Vitest, build, Impeccable detect, and browser checks at 1280x800 and 390x844.

## ABS-07 — Build the laptop and phone QR scanner, manual NISN entry, and daily attendance writes

- **Status:** Done
- **Owner and acceptance:** `/api/attendance/today`, `/scans`, and `/manual`. On-threshold arrival is Present. Holidays return 422. One record per day. Scanner UI with tones, a 3-second client pause, and a manual form.

## ABS-08 — Build homeroom correction and the headmaster report

- **Status:** Done
- **Owner and acceptance:** `/attendance` table, required correction reason, transactional audit, and `/reports`. Later verified with fictional staff in ABS-10.

## ABS-09 — Build XLSX, PDF, and daily JPG flyer export

- **Status:** Done
- **Owner and acceptance:** Recap Excel and PDF, class report PDF, student and class list PDFs, JPG flyer without names or NISN, `limit=all`, and R2 `exports/` archive.

## ABS-10 — Test access, laptop and phone camera, tables, import, and print output

- **Status:** Done
- **Owner and acceptance:** Role access, no-camera device, manual entry, tables, XLSX import, and print files with fictional data. Remaining camera checks used a fake Chrome camera. Physical laptop and phone cameras were not available.

## ABS-11 — Install the landscape logo and square emblem on the app and outputs

- **Status:** Done
- **Owner and acceptance:** Landscape logo at `public/brand/logo-prima-landscape.png`. Square emblem originally installed as `public/brand/logo-smp-1-dawe-square.jpg`, later replaced with transparent PNG in ABS-24. PDF and flyer use the same files.

## ABS-12 — Build student, attendance, and report tables with TanStack Table

- **Status:** Done
- **Owner and acceptance:** Student table from ABS-06, plus attendance and report tables from ABS-08.

## ABS-13 — Migrate repository stack and configuration

- **Status:** Done
- **Owner and acceptance:** Follows D-14 through D-20 and D-26. Passed lint, typecheck, test, build, and a dry-run secret sync.

## ABS-14 — Build periodic school-data backup

- **Status:** Done
- **Owner and acceptance:** Follows D-17, D-25, D-53, and D-55. Admin can create a manual backup. The Worker creates a backup on the last day of each month. JSON and CSV can be downloaded. Retention is 1,095 days. Restore shipped later as ABS-17.

## ABS-15 — Field-test laptop and phone cameras at school

- **Status:** Done
- **Owner and acceptance:** Follows D-61 and D-65. The user confirmed the laptop and phone camera field test was already tried and works. Treat that check as done.

## ABS-16 — Check printed PDF, JPG flyer, and QR cards at school

- **Status:** Done
- **Owner and acceptance:** Follows D-62 and D-65. The user confirmed the printed PDF, JPG flyer, and QR card check was already tried and works. Treat that check as done.

## ABS-17 — Restore school data from a backup

- **Status:** Done
- **Owner and acceptance:** Follows D-59 and D-65. Admin restores a stored backup after a safety backup and by typing the school name. Full Firestore snapshot plus student photos. Worker tests cover restore. The user restores live school data themselves. Agents do not run that restore.

## ABS-18 — Store student photos under the `students/` prefix

- **Status:** Done
- **Owner and acceptance:** Follows D-60. TU and admin upload photos. QR cards stay in the browser. Photos enter backups. Verified upload, view, backup copy, restore preview counts, and that a generated image is not used as a student photo.

## ABS-19 — Monthly backup, drop required videos, and write repository documents in English

- **Status:** Done
- **Owner and acceptance:** Follows D-54 through D-57. Automatic backup runs on the last day of the month at 22:00 Asia/Jakarta. The UI overhaul prompt is deleted. Progress history is summarized. Staff UI stays Indonesian.

## ABS-20 — Write changelog notes for backup, restore, and student photos

- **Status:** Done
- **Owner and acceptance:** Follows D-66. Notes in `changelog/cadangan-pemulihan.mdx` and `changelog/foto-siswa.mdx`. Covers use fictional data and initials, not a generated student photo. Cover routes `/cover/cadangan-pemulihan` and `/cover/foto-siswa` recaptured at 2400×1260.

## ABS-21 — Correct stale restore, photo, and decision-range documentation

- **Status:** Done
- **Owner and acceptance:** Follows D-66. ABS-14 no longer says restore is unavailable. `PRODUCT.md` cites D-01 through D-66. `.impeccable/design.json` shows attendance and recap tables from school data.

## ABS-22 — Restyle staff screens to Carbon and adapt the referensiweb workflow, skills, and visuals

- **Status:** Done
- **Owner and acceptance:** Follows D-67 through D-72. Owner: coordinator. Carbon installed; every staff screen, dialog, share card, and cover restyled; `deslop-ui` (PR #28) applied across screens plus Carbon `data-table/sort` and `data-table/skeleton` styles; `visuals/` pipeline and Test/Deploy workflows active. Verified with `pnpm verify`, Vitest screen and camera-lifecycle tests (`scan-camera.test.tsx`), headless Chrome checks at 1280×800 and 390×844 across all screens, and a fake-camera QR video scan on a simulated school day with fictional data. User checked live screens on phone and laptop on 27 December 2026; new covers moved to ABS-25. Did not restore live school data.

## ABS-23 — School calendar: holidays and joint leave from kalender, school days off, and closed days in every count

- **Status:** Done
- **Owner and acceptance:** Follows D-74 and D-81. [Plan](../../absensi/plans/school-calendar.md). Stage 1. Bundled `src/shared/calendar/kalender.json` via `pnpm calendar:pull` (pinned commit `9cdb9ab`), `/calendar` route with month tables, range add/edit, grouped delete, quick `"Tetap masuk"`, and national import preview/save (`POST /api/admin/holidays/import`, preserves `adminModified`). Closed days and future dates omit unrecorded rows on `/attendance` and `/reports`, skip Alfa/unrecorded in Excel & PDF with scope notes. Verified by Vitest (`calendar.test.ts`, `auth-and-admin.test.ts`, `reports.test.ts`, `screens.test.tsx`) and headless Chrome at 1280×800 and 390×844.

## ABS-24 — Square emblem with a transparent background

- **Status:** Done
- **Owner and acceptance:** Follows D-77 and D-81 (W-11 closed). [Plan](../../absensi/plans/emblem-and-covers.md). Stage 2. Removed only the black exterior from the square emblem JPG without altering interior artwork; saved `public/brand/logo-smp-1-dawe-square.png` (900×900 RGBA), `public/favicon.png` (192×192 RGBA), and `public/apple-touch-icon.png` (180×180 RGB on `#ffffff`); deleted `.jpg`. Verified in `brand-assets.test.ts` and headless Chrome header/admin views.

## ABS-25 — New captures of the four release covers and the share image

- **Status:** Done
- **Owner and acceptance:** Follows D-83 and D-85 (W-10 closed). [Plan](../../absensi/plans/emblem-and-covers.md). Stage 2. Recaptured `public/og-login.png` and all four `public/changelog/*/cover.png` files at exact `2400×1260` using local headless Google Chrome with IBM Plex Sans and the transparent PNG square emblem. Fixed `Masuk` bottom clipping in `src/web/routes/og-login-page.tsx`. Visually inspected all 5 PNGs.

## ABS-26 — Automatic row numbers in tables, Excel, and PDF

- **Status:** Done
- **Owner and acceptance:** Follows D-78 and D-81. [Plan](../../absensi/plans/row-numbers.md). Stage 3. Added `No.` across screen tables (`/attendance`, `/reports`, `/students`, `/calendar`, `/admin` staff renumbered visually after sort & backups, import diff modal; excluded Restore dialog), Excel (`ROW()-6` / `ROW()-1` formulas, `Jumlah` col A blank), and all 4 PDFs (excluded flyer). Verified in `row-numbers.test.ts`, `students.test.ts`, `export-generators.test.ts`, `screens.test.tsx`, and headless Chrome.

## ABS-27 — Lighter server path for a scan

- **Status:** Done
- **Owner and acceptance:** Follows D-75 and D-81. [Plan](../../absensi/plans/scan.md), part A. Stage 4. Added typed `createScanPrefetchMiddleware` (parallel Wave 1 `[staff, restoreLock, settings, speculative schoolDay]` before validation), `countQuery` (`:runAggregationQuery`), `limit: 20` on `/today`, parallel student + entry reads in `recordDailyArrival`, and removed redundant `/today` invalidation on `/scan`. Measured 9 Firestore calls at 40ms simulated latency in 207ms (5 waves); `/today` on 700 entries ran `aggregationCalls=2, limit=20`. Verified in `attendance.test.ts` and `scan-camera.test.tsx`.

## ABS-28 — Local-first scanning

- **Status:** Done
- **Owner and acceptance:** Follows D-75 and D-85. [Plan](../../absensi/plans/scan.md), part B. Stage 5. Added `GET /api/attendance/roster` (active students only, no `birthDate`/`nis`/`photoUpdatedAt`, `duty_teacher`/`admin` only), `POST /api/attendance/scans/batch` (max 25, device clock correction, earlier-wins unless corrected, arrival overrides ABS-32 absence with `changes` audit), IndexedDB queue `prima-absensi-scan-v1` with in-memory fallback, `QueueStatusPanel` (`"N menunggu dikirim"`, colleague notice, `"Perlu diperiksa"`), `beforeunload` warning, and sign-out modal clearing roster on logout. Verified in `scan-offline.test.ts`, `scan-batch.test.ts`, `scan-offline.test.tsx`, `scan-camera.test.tsx`, `routes-abs-28-30-32.test.ts`, and headless Chrome.

## ABS-29 — Bulk student photos named by NISN, and the backup change they need

- **Status:** Done
- **Owner and acceptance:** Follows D-76 and D-81. [Plan](../../absensi/plans/student-photos.md). Stage 6. Added `POST /api/students/photos/match` (TU/admin, max 200 NISNs), 4-step `BulkPhotoDialog` (files/folder/lazy `.zip`, EXIF upright ≤600×800 JPEG, 3-way concurrency, skip Excel export, Carbon `ProgressBar`), and deduplicated `backups/photo-store/` with `manifest.photoRefs` + GC + legacy restore support. Verified in `bulk-photos.test.ts`, `student-photos.test.ts`, `backups.test.ts` (0 photo gets/puts on backup #2 across 700 photos), `restore.test.ts`, `screens.test.tsx`, and Chrome.

## ABS-30 — Dashboard with charts

- **Status:** Done
- **Owner and acceptance:** Follows D-79 and D-85. [Plan](../../absensi/plans/dashboard.md). Stage 7. Added `attendanceSummaries/{date}`, daily cron `0 10 * * *` (17:00 WIB), 60s live today cache (hot scan paths clear memory cache without extra Firestore DELETE calls, preserving ABS-27's 9-call budget), join-date unrecorded filter, `GET /api/dashboard`, recap parity via `getOrCreateDailySummary`, restore clearing `attendanceSummaries`, colorblind-safe tokens (`Izin`, `Sakit`, `Belum ada catatan`), and lazy-loaded `@carbon/charts-react` on Beranda with `"Lihat sebagai tabel"` toggles and drill-down links to `/attendance?dateKey=...&classId=...`. Verified in `dashboard.test.ts`, `dashboard.test.tsx`, `reports.test.ts`, `restore.test.ts`, `screens.test.tsx`, and headless Chrome.

## ABS-31 — New look for the recap flyer

- **Status:** Done
- **Owner and acceptance:** Follows D-80, D-84, and D-86; ABS-23 and ABS-24 are done. [Plan](../../absensi/plans/flyer.md). Stage 8. Implemented **Opsi C (Matriks Dua Zona)** in `src/web/lib/report-flyer.ts` with deterministic `computeFlyerLayout` (`1080×1350`, 1-column table up to 16 classes, 2-column matrix above 16 classes, expanding height above 24 classes, single-class breakdown view), IBM Plex Sans font preloading, `< 1 MB` JPEG cap, weekday dates + WIB/WITA/WIT timestamps, and closed-day disabling with Indonesian reason on `/reports` and `downloadFlyerJpg`. Aligned `src/web/lib/report-pdf.ts` to Carbon white palette and embedded static IBM Plex Sans TTF fonts (`public/fonts/ibm-plex-sans-{regular,semibold}.ttf`). Verified in `export-generators.test.ts`, `reports-flyer.test.tsx`, `pnpm verify`, and headless Chrome (6 flyer JPGs 88–134 KB, 360px phone previews, HTTP 200 font fetches + `IBMPlexSans` PDF embed, `/reports` closed-day UI at `1280×800` and `390×844`).

## ABS-32 — Record Izin, Sakit, or Alfa for a student with no record

- **Status:** Done
- **Owner and acceptance:** Follows D-82 and D-85 (W-09 closed). [Plan](../../absensi/plans/not-arrived.md). Added `POST /api/attendance/:date/:studentId/absence` and `POST /api/attendance/:date/absences` (active homeroom teacher per D-48 + admin, school days only, not future, required 3 to 300 character reason, `changes` audit with `before.status: null`), arrival-wins override on later scan, `"Catat status"` ghost button and bulk checkboxes on `/attendance`, and `RecordAbsenceDialog`. `"Belum ada catatan"` never auto-converts to Alfa. Verified in `attendance-absence.test.ts`, `attendance-absence.test.tsx`, `routes-abs-28-30-32.test.ts`, and headless Chrome.

## ABS-33 — Remove Carbon Design completely and migrate staff UI to shadcn/studio full React

- **Status:** Done
- **Owner and acceptance:** Follows D-87. Owner: coordinator + 4 parallel subagents. Removed `@carbon/*`, `src/web/carbon.scss`, and `sass` (`-161` packages); installed `radix-ui`, `lucide-react`, `class-variance-authority`, `recharts`, and `tw-animate-css`. Added `components.json`, neutral monochrome `src/web/styles.css` (with semantic attendance colors only and Modern Web Guidance form/scrollbar rules), 21 Radix-backed primitives in `src/web/components/ui/`, `src/web/components/form-fields.tsx`, and migrated all shared components, router, and routes (Beranda charts on lazy Recharts). Verified `SKILL_(5).md` is byte-identical to `.agents/skills/deslop-ui/SKILL.md`. Kept flyer Option C, report PDFs, QR cards, and PNG covers unchanged. Verified strictly via `pnpm verify` (35/35 files, 210/210 tests), zero-Carbon grep audit (only the negative `.cds--` assertion in `screens.test.tsx`), and `deslop-ui` pattern audit. No design preview, preview build, video, or screenshots were run per D-87.

## AUD-01 — Remove double install/build in Deploy, add composite setup action, and add post-deploy `/api/health` check

- **Status:** Done
- **Owner and acceptance:** Follows D-88. Added `.github/actions/setup/action.yml`, split `verify:static`, changed `build` to `vite build`, set `engines.pnpm` to `>=12.0.0`, consolidated `deploy.yml` into single job `Verify and deploy` with `PRODUCTION_URL` health check, removed `workflow_call` from `test.yml`, and updated `docs/deployment.md` with rollback steps. Verified clean `vite build` without `.cloudflare/types` and `pnpm verify` (35/35 files, 210/210 tests).

## AUD-02 — Pin all GitHub Actions to commit SHAs and add weekly grouped Dependabot config

- **Status:** Done
- **Owner and acceptance:** Follows D-89. Pinned `actions/checkout` (`v7.0.1`), `pnpm/action-setup` (`v6.1.1`), and `actions/setup-node` (`v7.2.0`) to full commit SHAs across `.github/workflows/` and `.github/actions/`, added `.github/dependabot.yml` (`github-actions` + `npm`, weekly, grouped minor+patch, limit 5, `chore(deps)`), and documented deliberate merging in `docs/deployment.md`. Verified `grep -R "uses: .*@v" .github` returns no matches and `pnpm verify` passes.

## AUD-03 — Skip heavy CI verification and deploy steps on documentation-only changes

- **Status:** Done
- **Owner and acceptance:** Follows D-90. Added `changes` path-classifier job and `docs-lint` fast path (`pnpm lint` + `pnpm docs:check` to `$GITHUB_STEP_SUMMARY`) in `test.yml`, and matching docs-only skip in `deploy.yml` (`workflow_dispatch` always deploys). Verified classifier cases locally and `pnpm verify` passes.

## AUD-04 — Slim agent read path and archive historical decisions, tasks, and progress

- **Status:** Done
- **Owner and acceptance:** Follows D-91. Converted `docs/agent/DECISIONS.md` to a compact index with verbatim archives under `docs/agent/decisions/`, moved Done tasks to `docs/agent/archive/TASKS-done.md`, moved older progress history to `docs/agent/archive/PROGRESS-history.md`, kept `docs/agent/CONTEXT.md` under 8 KB, made `AGENTS.md` the single rule source, and updated `scripts/doc-sync.ts` plus `doc-sync.test.ts`.

## AUD-05 — Prune 13 unused skills from `.agents/skills/` (keep `deslopify-ui` per D-68)

- **Status:** Done
- **Owner and acceptance:** Follows D-92. Removed 13 owner-approved unused skills (`og-image-animated`, `og-image-live`, `product-demo`, `narrated-feature-video`, `website-scroll`, `website-screenshot-reel`, `saas-logo`, `saas-dashboard`, `landing-page`, `bento-features`, `pulse-repo-stats`, `article-image`, `low-res-mockup`), kept 9 skills (`bahasa-indonesia-plain`, `deslop-ui`, `deslopify-ui`, `impeccable`, `install-visual`, `og-image`, `request-visual`, `sync-docs`, `write-changelog`), updated `AGENTS.md`, `DECISIONS.md` (D-38 updated, D-92 added), and verified zero remaining references to removed skills outside archives plus `pnpm verify`.

## AUD-06 — Add Claude Code support (`CLAUDE.md`, `.claude/`, `scripts/agent-setup.sh`)

- **Status:** Done
- **Owner and acceptance:** Follows D-93. Added `CLAUDE.md`, relative symlink `.claude/skills -> ../.agents/skills`, `.claude/settings.json` (`SessionStart`, `PostToolUse` `Edit|Write|MultiEdit`, `Stop` verified with `impeccable hooks status` showing `wiring .claude: wired`), `"!.claude"` in `biome.json`, Windows `git config core.symlinks true` note in `README.md`, and extracted `.agents/environment.json` into idempotent `scripts/agent-setup.sh` (verified running twice in a row).

## AUD-07 — Route-level code splitting for non-hot pages and CI bundle size summary

- **Status:** Done
- **Owner and acceptance:** Follows D-94. Kept `LoginPage`, `HomePage`, and `ScanPage` eager in `src/web/router.tsx` and lazily loaded `AdminPage`, `ReportsPage`, `StudentsPage`, `AttendancePage`, `CalendarPage`, `OgLoginPage`, and changelog cover pages with `React.lazy` + shadcn `Skeleton` `Suspense` fallback. Cut initial entry JS on `/scan` from `1,026.52 kB` (`312.40 kB` gzip) to `757.07 kB` (`232.74 kB` gzip) (`-269.45 kB` raw / `-79.66 kB` gzip). Added report-only client JS/CSS gzip summary step in `.github/workflows/test.yml`. Verified via `pnpm verify` (35/35 files, 211/211 tests).

## AUD-08 — Alias deduplication, shadcn/studio token discipline rule, and secret-mapping docs

- **Status:** Done
- **Owner and acceptance:** Follows D-95. Removed unused `@web` alias (confirmed 0 `@web/` imports), centralized `@`, `@worker`, and `@shared` in `config/aliases.ts` imported by `vite.config.ts` and `vitest.config.ts` (included in `tsconfig.json`), removed missing `tests/**/*.test.ts` glob from `vitest.config.ts`, added shadcn/studio token-discipline rule to `DESIGN.md` (adapted from Carbon per D-87 and owner approval), and documented `CLOUDFLARE_ACCOUNT_ID <- R2_ACCOUNT_ID` and `FIREBASE_PROJECT_ID <- VITE_FIREBASE_PROJECT_ID` secret mappings with suggested owner renames in `docs/deployment.md`. Verified via `pnpm verify` (35/35 files, 211/211 tests).

## ADP-01 — Write the Spensada adaptation index, gap map, and open questions

- **Status:** Done
- **Owner and acceptance:** Agent. Pull request #52 merged. Documentation only (D-96 through D-100). Live attendance rules unchanged.

## ADP-02 — Write adaptation product overview and roles

- **Status:** Done
- **Owner and acceptance:** Agent. Pull request #53 merged. English docs only. W-13 through W-16 closed (D-101 through D-104). Live roles unchanged.

## ADP-03 — Write business rules for the selected adaptation topics

- **Status:** Done
- **Owner and acceptance:** Agent. Closed W-17 through W-33 (D-105 through D-122), aligned Batch 1–2 docs (`README.md`, `gap-map.md`, `open-questions.md`, `product-overview.md`, `roles.md`), and wrote `docs/adaptasi/business-rules.md`. Documentation only; live attendance rules unchanged.

## ADP-04 — Write data, Worker API, security, and report docs for approved rules

- **Status:** Done
- **Owner and acceptance:** Agent. Rewrote Spensada MySQL and CI4 designs onto Cloud Firestore REST, private R2, Hono Workers, and Cron Triggers in `docs/adaptasi/data-model-and-api.md`, `docs/adaptasi/security-and-privacy.md`, and `docs/adaptasi/reports-and-exports.md` (no CSV per D-121, Fonnte outbox per D-106, attachment audit per D-119, retention rule per D-118). Documentation only.

## ADP-05 — Write feature plans and implementation phases

- **Status:** Done
- **Owner and acceptance:** Agent. Wrote 7-phase Workers implementation roadmap (`ADP-P1` through `ADP-P7`) in `docs/adaptasi/implementation-plan.md`. Full implementation stays postponed until the owner starts each phase (D-73, D-96, D-122).

## ADP-P1 — Seven staff roles, student contact/active periods, XLSX formula guard, academic years, and D-118 retention guard

- **Status:** Done
- **Owner and acceptance:** Agent (coordinator + 3 parallel subagents) on branch `feat/adp-p1-roles-students-retention` after owner opened Phase 1 (`D-103`, `D-113`, `D-115`, `D-118`, `D-122`). Added 7-role RBAC (`counselor` / `Guru BK` school-wide view/recap/correct/verify, no scan/student-edit/restore; `vice_headmaster` / `Wakasek` = `headmaster` read-only; `tu` denied correction), optional staff `nip`, `schoolYears/{id}` CRUD (`GET/POST/PATCH /api/admin/school-years`) with semester bounds and overlap checks, extended `settings/school` (`schoolAddress`, `schoolCity`, `activeSchoolYearId`, editable `privacyNoticeText` exposed safely via `/api/auth/setup-status` and shown on `/login`, `retentionPolicyStatus: "hold_until_policy"`), D-118 no-auto-delete guard for live Firestore records, backup/restore parity with legacy pre-P1 restore tests, optional student `parentWhatsapp` (normalized `628...`), `parentName`, `address`, and `activePeriods` with legacy document fallback, and formula-safe XLSX template/import (5 MB / 2,000 rows, rejecting non-`No.` formula cells with `"Sel berisi rumus. Salin sebagai nilai, lalu unggah lagi."`). Live arrival scoring, scanning windows, and QR/PDF/flyer layouts unchanged.

## ADP-P2 — Versioned weekly arrival hours, special schedules, today overrides, and scoped holidays

- **Status:** Done
- **Owner and acceptance:** Agent (coordinator + 3 parallel subagents) on branch `feat/adp-p2-schedules-scoped-holidays` after owner opened Phase 2 (`D-105`, `D-110`, `D-111`, `D-112`, `D-122`). Shipped `src/shared/schedule.ts` (`BR-JAM-01` precedence `todayOverride > specialSchedule > versioned weeklySchedule > legacy settings.lateThresholdTime`, `BR-JAM-02` ordering validator, `computeLateCutoff`, `BR-JAM-04` scan-window evaluator with exact plain-Indonesian messages and legacy/manual compatibility), scoped holidays (`school`, `grade`, `class` with multi-scoped coexistence on `schoolDays/{date}` and `resolveStudentHolidayForDate`), normalized numeric `classes.grade` (`7 | 8 | 9 | null` inferred via `inferGradeFromClassName`, persisted on class create/rename and XLSX import), `GET /api/schedule/effective`, `GET/PUT/DELETE /api/schedule/today-override` (`admin` + `duty_teacher`, today only, mandatory reason 5–255 chars, recalculating `present`/`late` `qr_scan`/`manual` entries and invalidating summary without altering corrections or absences), `GET/POST /api/admin/schedules/weekly`, `GET/POST/PATCH/DELETE /api/admin/schedules/special`, extended `/api/admin/holidays` (`scope`, `grades`, `classIds`, `?scopedId=`, `arumiworks/kalender` import guard), attendance/roster/batch/absence/list/summary/report parity (device-time batch window check, Grade 9 holiday omits Grade 9 from unrecorded rows and summary denominators), backup/restore parity (including pre-P2 legacy restore tests), typed Hono RPC (`apiClient`) across `settings-tab.tsx` and `src/web/routes/calendar/schedule-api.ts`, 3-tab `/calendar` upgrade (**Hari libur**, **Pola jam mingguan**, **Jadwal khusus**), `"Ubah jam hari ini"` modal from `/scan` and `/calendar`, and `/scan` window/override/scoped-holiday banners and offline queue rejection. No `ADP-P3`+ features, checkout, auto-Alfa cron, standardized reason dropdowns, or QR/PDF/flyer changes included.

## ADP-P3 — Staff leave/Sakit/Dispensasi workflow, bulk Dispensasi, private R2 attachments, and backup/restore parity

- **Status:** Done
- **Owner and acceptance:** Agent on branch `feat/adp-p3-leaves-dispensasi-attachments` after owner opened Phase 3 (`D-102`, `D-109`, `D-113`, `D-119`, `D-122`). Shipped `src/shared/leaves.ts`, `dispensasi` status & `leave` source & `leave-attachments/` R2 prefix & `viewLeaves` capability, `src/worker/lib/{activity-log,leave-attachments,leave-store}.ts`, and `src/worker/routes/leaves.ts` (`GET /options`, `GET /`, `POST /`, `POST /bulk-dispensasi`, `POST /:id/verify`, `PATCH /:id/decision`, `PATCH /groups/:groupId/decision`, `POST /:id/attachments`, `POST /groups/:groupId/attachments`, `GET /attachments/:attachmentId`, `DELETE /attachments/:attachmentId`) with RBAC (`admin`/`counselor` school-wide, `homeroom_teacher` assigned class only & no grade bulk, `headmaster`/`vice_headmaster` read-only with logged attachment access, `tu`/`duty_teacher` 403), `BR-IZN-05` non-overlap, `BR-IZN-04` bulk conflict skipping, `BR-IZN-06` transactional verify/reject/cancel/shorten/overturn, `D-119` magic-byte/extension/MIME/<=10 MB/<=24 MP validation + pure-TS EXIF/XMP/IPTC/COM/trailing-byte stripping + strict serving headers, `BR-IZN-08` 10-min deduped inline view access logs (`?download=1` always logged), backup/restore parity (including `backups/leave-attachment-store/`, `leaveAttachmentIndex` rebuild, missing-attachment abort check, and pre-P3 legacy restore), `--status-dispensasi` tokens, and lazy-loaded `/leaves` screen (3 tabs, create modal, detail modal with viewer transition, no nested modals, client upright image resize & EXIF stripping). No `ADP-P4`+ status engine, auto-Alfa cron, checkout, or QR/PDF/flyer changes included.

## ADP-P4 — Deterministic status engine, automatic Alfa after close, leave priority, standardized reasons, and flagged scans

- **Status:** Done
- **Owner and acceptance:** Agent on stacked branch `feat/adp-p4-status-engine-auto-alfa-reasons` (based on `feat/adp-p3-leaves-dispensasi-attachments`, PR #60) per `D-105`, `D-107`, `D-108`, `D-114`, `D-120`, `D-122`. Shipped acyclic `src/shared/attendance-status.ts` (`BR-STS-01`..`07`, `evaluateDailyAttendanceStatus`, `extractEntryFacts`, `isStudentActiveOnDate`, D-120 manual/correction reason codes & note validator, `CORRECTION_TARGET_STATUSES`), `src/worker/lib/attendance-engine.ts` (`loadApprovedLeavesCoveringDate`, `materializeEntryFromFacts`, `syncApprovedLeaveToAttendanceEntries`, `runArrivalCloseFinalizer`, `upsertSyncSessionHeartbeat`), `ARRIVAL_CLOSE_CRON_UTC` (`*/5 0-10 * * *` UTC) in `cloudflare.config.ts` and `scheduled.ts`, read-time approved-leave priority & `auto_alfa` across list/summary/reports, `hasLeaveScanConflict` conflict marker + leave-cancellation promotion, `BR-STS-04` correction protection against late offline scans, `BR-KOR-06` correction delete & manual arrival cancel (`POST /api/attendance/:date/:studentId/manual/cancel`, `DELETE /api/attendance/:date/:studentId/correction`) with append-only `changes` and `activityLogs`, `BR-KOR-07` (`422 USE_LEAVE_WORKFLOW` for `excused`/`sick` on `/absence` and `/absences`, `PATCH` limited to `present`/`late`/`absent` with `leavePrecedenceWarning`), `syncSessions` heartbeat (`POST /api/attendance/sync-heartbeat` + batch telemetry), `flaggedScans` clock-drift queue (`GET /api/attendance/flagged-scans`, `POST /api/attendance/flagged-scans/:scanId/resolve` guarding newer `clientScanId`), backup/restore parity for `flaggedScans` (excluding ephemeral `syncSessions`, plus pre-P4 legacy restore test), and UI updates across `/scan` and `/attendance` (`Belum hadir`, `Alfa otomatis`, D-120 reason dropdowns, conflict notice, `FlaggedScansPanel`, cancel-manual/delete-correction modals). Preserved exclusions: no checkout (`D-105`), no 7-day backdate lock or emergency mode (`D-114`, `D-22`), and no CSV export (`D-121`).

## ADP-P5 — Reports, Dispensasi analytics, semester report card, student history, Option C flyer, activity logs

- **Status:** Done
- **Owner and acceptance:** Agent on stacked branch `feat/adp-p5-reports-semester-history-logs` (based on `feat/adp-p3-leaves-dispensasi-attachments`, PR #60 which includes `ADP-P4`) per `D-109`, `D-121`, `D-122`. Shipped shared exact integer half-up percentage formulas (`computeEffectiveAttendanceCount`, `computeAbsenceTotal` excluding `dispensasi`, `computeAttendancePercent`, `formatTodayNotFinalNotice`), `applyQuotePrefixSafety` in `src/shared/exports.ts`, `src/shared/logs.ts`, extended `attendanceSummaries`/dashboard/report contracts (`dispensasi`, `belumHadir`, `effectiveSchoolStudents`, `attendancePercent`, `isFinal`, `todayNotFinalNotice`, `homeroomSigner`, `schoolCity`, `scopedClosedReason`), new Worker APIs (`GET /api/reports/semester-recap` for `LP-03` with intra-school transfer aggregation, `GET /api/reports/student-history/:studentId` for `LP-05` max 185 days, `GET /api/admin/logs/activity`, `GET /api/admin/logs/attachments`), `export_report` metadata logging on student-named exports in `POST /api/exports`, updated browser export generators (`report-xlsx.ts` with `quotePrefix` safety + `LP-03`/`LP-04`/`LP-05`, `report-pdf.ts` with optional homeroom NIP signature block + `LP-03`/`LP-05`, Option C `report-flyer.ts` with `Dispensasi`, `"Belum hadir"`, not-final notice, and zero names/NISN), updated Beranda charts/tables, 2-tab `/reports` (**Rekap harian dan rentang**, **Rekap rapor semester** + scoped-holiday flyer guard), lazy `/reports/students/$studentId` route linked from `/reports`, `/attendance`, and `/students`, `/attendance` **Unduh Excel** + **Unduh PDF** (`LP-04`), and lazy-mounted Admin **Log aktivitas** and **Log lampiran** tabs. Strictly XLSX, PDF, and JPG flyer (no CSV per `D-121`); `public/brand/`, `student-qr-cards.ts`, and `firestore.rules` unchanged.

## ADP-P6 — Public zero-PII pages (school info, announcements, today's class counts, class schedules) & Admin CRUD

- **Status:** Done
- **Owner and acceptance:** Agent on branch `feat/adp-p6-public-pages-announcements-schedules` (from `origin/main`) after owner opened Phase 6 (`D-116`, `D-117`, `D-122`). Shipped `src/shared/public-info.ts` (announcement, subject, and class-schedule Zod schemas/validators, publish-date window checks, `splitAnnouncementParagraphs`, strict zero-PII allowlist DTOs `PublicOverviewSchema`/`PublicSchedulesResponseSchema`, `StaffClassSchedulesResponseSchema`, and `FORBIDDEN_PUBLIC_PII_KEYS`), optional `settings/school.publicRecapEnabled` (default `true`), 7 new `ACTIVITY_ACTION_LABELS` in `src/shared/logs.ts`, optional backup counts for `announcements`/`subjects`/`classSchedules`, Worker public/staff/admin routes (`GET /api/public/overview`, `GET /api/public/schedules?classId=` unauthenticated with `Cache-Control: public, max-age=60, stale-while-revalidate=300`, `X-Content-Type-Options: nosniff`, and 60 req/min/IP sliding-window rate limiting returning `429` + `Retry-After`; `GET /api/schedules/classes` for all 7 signed-in staff roles; admin-only `GET/POST/PATCH/DELETE /api/admin/announcements`, `GET/POST/PATCH/DELETE /api/admin/subjects`, `PUT /api/admin/schedules/classes/:classId` with `activityLogs` audit and `409` duplicate/in-use guards), backup/restore parity (including pre-P6 legacy backup restore tests), shared `ClassScheduleViewer`, lazy-loaded `/publik` (linked from `/login` via outline link, strictly escaped plain-text announcements with zero `dangerouslySetInnerHTML`, today's aggregate counts with `"Data hari ini belum final"` before `closeScanTime`, closed-day & scoped-holiday handling, and privacy footer), lazy-loaded `/schedules` (read-only timetable for all 7 staff roles with admin shortcut), Admin 8-tab scrollable `TabsList` (**Pengumuman**, **Mata pelajaran**, **Jadwal kelas**) plus `publicRecapEnabled` toggle in **Pengaturan**, and automated negative-PII, XSS escaping, rate-limit, RBAC, legacy backup restore, and clean Indonesian screen tests. Protected files (`public/brand/`, `src/web/lib/student-qr-cards.ts`, `firestore.rules`, Firebase config) unchanged; no `ADP-P7` or excluded features added.

## ADP-P7 — Fonnte WhatsApp parent notices, outbox cron, absent-notice safeguards, and hold controls

- **Status:** Done
- **Owner and acceptance:** Agent (coordinator + 3 parallel subagents) on branch `feat/adp-p7-fonnte-whatsapp-guards` (from `origin/main`) implementing `D-106`. Shipped `src/shared/whatsapp.ts` (4 arrival-only event types with `scan_masuk` default on, Zod schemas, `maskWhatsappPhone`, `renderWaTemplate`, `evaluateAbsentNoticeGuards` for all four `BR-WA-05` checks, `computeWaNextRetryIso`, deterministic idempotency keys), `manageWaHolds` capability (`admin`, `duty_teacher`), optional `settings/school` WA fields (`waEnabled: false`, `waDelayMinutes: 60`, `waArrivalFloorPercent: 50`), optional `FONNTE_API_TOKEN` in `src/worker/lib/env.ts` (excluded from public `/api/health` and `cloudflare.config.ts` required bindings), `.dev.vars.example`, `scripts/sync-cf-secrets.mjs`, `scripts/deploy-cf.mjs`, and `.github/workflows/deploy.yml`, Fonnte HTTPS adapter `src/worker/lib/fonnte.ts` (8 s timeout, secret/phone scrubbing, retry classification, masked logs), `src/worker/lib/whatsapp-store.ts` & `src/worker/routes/whatsapp.ts` (`/api/admin/wa/*` and `/api/wa/holds/*` with CSRF, RBAC, missing-key `422`, minimal-PII `izin` notices without description/attachments, `BR-WA-06` transactional release/cancel, and `BR-WA-07` outbox dispatcher capped at 30 msgs/tick with `2m -> 10m` backoff up to 3 attempts same day), isolated cron orchestration in `src/worker/lib/scheduled.ts`, non-blocking post-commit hooks in `attendance-store.ts` (0 extra Firestore calls when `waEnabled` is false), `scan-batch.ts`, and `leave-store.ts` (4 approval paths; zero correction notices per `BR-WA-04`), backup/restore parity for `waTemplates`, `waOutbox`, and `waHolds` (keeping `unsyncedSessions` out of secret scrubbing, plus pre-P7 legacy restore tests), Admin 9-tab **Notifikasi WhatsApp** panel (`whatsapp-tab.tsx`, `wa-api.ts`), and `WaHoldBanner` on `/` and `/scan` with outline buttons and non-nested confirmation modals. Protected files (`public/brand/`, `src/web/lib/student-qr-cards.ts`, `firestore.rules`) unchanged.
