# Adaptation feature plans and implementation phases (ADP-05)

This is batch 5 of the [Spensada adaptation](README.md). It breaks the complete approved specification (`D-96` through `D-122`) into **7 sequential, production-safe implementation phases** (`ADP-P1` through `ADP-P7`).

**Implementation status (D-73, D-96, D-122, D-123, D-126):** **All seven phases (`ADP-P1` through `ADP-P7`) DONE** and in production. WhatsApp parent notices (`ADP-P7`) are built but switched off in production until the owner enables them. Every merge to `main` deploys directly to production (`docs/deployment.md`), so each phase shipped as its own PR from `main` with full backward compatibility and verification.

## 1. Phase overview and dependency order

```mermaid
flowchart LR
    P1["ADP-P1: Roles, student fields, retention"] --> P2["ADP-P2: Weekly hours, overrides, scoped holidays"]
    P2 --> P3["ADP-P3: Leave, Dispensasi, R2 attachments"]
    P3 --> P4["ADP-P4: Status engine, auto-Alfa, reasons"]
    P4 --> P5["ADP-P5: Reports, semester recap, flyer"]
    P4 --> P6["ADP-P6: Public pages, announcements, schedules"]
    P4 --> P7["ADP-P7: Fonnte WhatsApp & safety guards"]
```

| Phase    | Scope                                                                                                                        | Decisions                         | Depends on | Status |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------- | ------ |
| `ADP-P1` | Seven staff roles, student contact/active periods, XLSX import guard, academic years, no-auto-delete retention               | D-103, D-113, D-115, D-118        | None       | Done   |
| `ADP-P2` | Versioned weekly arrival hours, special schedules, today overrides (Admin + Duty Teacher), grade/class holidays              | D-110, D-111, D-112               | `ADP-P1`   | Done   |
| `ADP-P3` | Staff leave/sick/Dispensasi workflow, bulk Dispensasi, private R2 attachments + access audit, backup/restore parity          | D-102, D-109, D-113, D-119        | `ADP-P2`   | Done   |
| `ADP-P4` | Strict status priority (leave wins + conflict marker), automatic Alfa after close, standardized reasons, sync telemetry      | D-105, D-107, D-108, D-114, D-120 | `ADP-P3`   | Done   |
| `ADP-P5` | Updated Beranda/recap/XLSX/PDF/Option C flyer with Dispensasi, semester report card, student history, activity logs          | D-109, D-121                      | `ADP-P4`   | Done   |
| `ADP-P6` | Public zero-PII pages (school info, announcements, today's class counts, class schedules) & Admin schedule/announcement CRUD | D-116, D-117                      | `ADP-P4`   | Done   |
| `ADP-P7` | Fonnte HTTPS outbox, templates, absent-notice delay/sync/50%-floor safeguards, and Admin/Duty Teacher hold banner            | D-106                             | `ADP-P4`   | Done   |

_(After `ADP-P4` ships, phases `ADP-P5`, `ADP-P6`, and `ADP-P7` are independent and may ship in any order the owner chooses.)_

## 2. Universal rules for every implementation phase

Before merging any phase PR:

1. **Read design rules first:** Read `DESIGN.md`, `deslop-ui`, and `bahasa-indonesia-plain` before touching any React screen. Keep shadcn/studio neutral monochrome UI (D-87) and plain Indonesian copy addressing staff as `"Anda"` (D-41).
2. **Fictional data only:** Never touch production Firebase, production R2, live school snapshots, or real student/parent numbers during development or tests (D-65, D-72).
3. **Legacy compatibility & restore test:** Every phase that adds Firestore collections, document fields, or R2 prefixes must keep legacy documents readable and pass a Vitest restore test against a pre-change backup fixture.
4. **No scope creep:** Do not introduce checkout scans (D-105), emergency mode or 7-day backdate locks (D-114), student/station accounts (D-102, D-104), or CSV export (D-121).
5. **Verification gate:** Run `pnpm docs:check` (syncing `docs/absensi/rancangan.md`, `PRODUCT.md`, `CONTEXT.md`, `TASKS.md`, `PROGRESS.md`), `impeccable detect --json` (on UI changes), and `pnpm verify` (Biome, Worker types, `tsc`, Vitest, `pnpm visuals`, `vite build`). Wait for GitHub `Test` check; never auto-merge.

## 3. Detailed phase plans

### `ADP-P1` — Roles, student master data, academic years, and retention guard

- **Goal:** Establish the 7-role foundation, parent contact fields, student active periods, semester bounds, and D-118 retention rule without changing live attendance scoring yet.
- **Backend & shared (`src/shared`, `src/worker`):**
  - Extend role enum with `counselor` and `vice_headmaster` and enforce the matrix from [roles.md](roles.md) (counselor view/recap/correct/verify; vice headmaster = headmaster).
  - Add `schoolYears/{id}` CRUD (`GET/POST/PATCH /api/admin/school-years`) with odd/even semester bounds.
  - Extend `students/{id}` schema with optional `parentWhatsapp` (normalized `628...`, 10–15 digits), `parentName`, `address`, and `activePeriods`; keep legacy student docs readable by defaulting `activePeriods` from `createdAt`/`active`.
  - Update XLSX import preview (`POST /api/students/imports/preview`) to support the 3 new optional columns, reject formula cells, and preserve D-21 diff preview.
  - Implement D-118 retention guard (`settings/school.retentionPolicyStatus = "hold_until_policy"`, ensure no scheduled job deletes live school/attendance records) and editable `privacyNoticeText`.
- **Frontend (`src/web`):**
  - Update `/admin` staff role checkboxes to include `Guru BK` and `Wakasek`, add Academic Year & Privacy Notice settings, and display the privacy notice on `/login`.
  - Update `/students` add/edit modal and XLSX template download with optional parent WhatsApp, parent name, and address fields.
- **Acceptance criteria:**
  - Role matrix tests verify `counselor` cannot scan or restore, `vice_headmaster` matches `headmaster`, and `tu` cannot correct.
  - Invalid phone numbers (e.g., `12345`) are rejected; `0812-3456-7890` and `+62 812 3456 7890` normalize to `6281234567890`.
  - XLSX files with formula cells are rejected with plain Indonesian error text; leading zeros on NISN remain intact.

### `ADP-P2` — Weekly arrival hours, special schedules, today overrides, and scoped holidays

- **Goal:** Replace the single global late threshold (`D-03`) with arrival-only weekly patterns, special schedules, today overrides, and grade/class holidays (`D-110`, `D-111`, `D-112`).
- **Backend & shared:**
  - Add schedule resolver (`src/shared/schedule.ts`) implementing precedence `todayOverride > specialSchedule > versioned weeklySchedule > legacy lateThresholdTime` and validating `BR-JAM-02` ordering.
  - Add `weeklySchedules`, `specialSchedules`, `todayScheduleOverrides`, and scoped holidays (`school`, `grade`, `class`) routes per [data-model-and-api.md](data-model-and-api.md#41-calendar-and-arrival-hours).
  - Update `GET /api/attendance/roster`, `POST /api/attendance/scans`, and `POST /api/attendance/scans/batch` to include today's `[openScanTime, closeScanTime)` window and grade/class holiday flags, rejecting out-of-window and scoped-holiday scans.
- **Frontend:**
  - Upgrade `/calendar` with tabs for **Hari Libur** (with school/grade/class scope picker), **Pola Jam Mingguan**, and **Jadwal Khusus** (e.g., Ramadan).
  - Add a compact **"Ubah jam hari ini"** panel accessible to `admin` and `duty_teacher` (today only, mandatory reason `5–255` chars) from `/scan` and `/calendar`.
  - Show plain Indonesian rejection banners on `/scan` before open time, after close time, or on grade/class holidays.
- **Acceptance criteria:**
  - `duty_teacher` receives `403` when attempting to edit weekly patterns, special schedules, holidays, or any date other than today.
  - Changing today's `lateToleranceMinutes` recalculates today's arrival statuses and summary without affecting other dates.
  - Grade 9 holiday rejects Grade 9 QR scans while Grades 7–8 scan normally.

### `ADP-P3` — Leave, sick, Dispensasi, verification, and private R2 attachments

- **Goal:** Ship the staff-entered Izin, Sakit, and Dispensasi workflow with verification states, bulk Dispensasi, and private R2 attachments with append-only open logging (`D-102`, `D-109`, `D-119`).
- **Backend & shared:**
  - Add `leaveRequests`, `leaveGroups`, and `attachmentAccessLogs` collections plus all `/api/leaves/*` routes per [data-model-and-api.md](data-model-and-api.md#43-leave-sick-dispensasi-and-attachments).
  - Enforce non-overlap (`BR-IZN-05`), transactional verification (`BR-IZN-06`), and bulk Dispensasi conflict skipping (`BR-IZN-04`).
  - Implement private R2 `leave-attachments/` upload validation (<=3 files, <=10 MB, magic bytes for JPG/PNG/WebP/PDF, EXIF-stripped image re-encoding) and streaming proxy (`Cache-Control: no-store`, strict CSP, 10-min inline view dedup, always log `?download=1`).
  - Extend backup and restore to archive/restore `leaveRequests`, `leaveGroups`, `attachmentAccessLogs`, and R2 `leave-attachments/` while remaining backward-compatible with pre-P3 backups.
- **Frontend:**
  - Add lazy-loaded `/leaves` route (**Izin & Dispensasi**) for `admin`, `counselor`, `homeroom_teacher`, `headmaster` (RO), and `vice_headmaster` (RO): tabs for **Daftar Izin**, **Menunggu Verifikasi**, and **Dispensasi Massal**, plus attachment viewer modal (PDF iframe / image preview + download link).
- **Acceptance criteria:**
  - Uploading a 4th file, an `.svg`/`.exe` renamed to `.jpg`, or a >10 MB file is rejected by the Worker.
  - Opening an attachment writes one `attachmentAccessLogs` entry; re-opening within 10 min does not duplicate; `?download=1` always writes an entry.
  - Headmaster and Vice headmaster can view attachments (logged) and receive `403` on approve/reject/create/delete.

### `ADP-P4` — Status engine, automatic Alfa, leave priority, and standardized reasons

- **Goal:** Activate the deterministic daily status engine (`Approved leave > Correction > Arrival > Belum hadir / Automatic Alfa`), conflict markers, standardized Spensada reason lists, and scanner sync telemetry (`D-107`, `D-108`, `D-114`, `D-120`).
- **Backend & shared:**
  - Implement deterministic status evaluator in `src/shared/attendance-status.ts` enforcing `BR-STS-01`..`07`, setting `hasLeaveScanConflict` when approved leave and arrival coexist, and protecting active corrections from late offline scans.
  - Add arrival-close finalizer in `scheduled()` cron (`*/5 0-10 * * *` UTC) and read-time `belum_hadir` -> `alfa` resolution after `closeScanTime` (never on holidays or outside `activePeriods`).
  - Replace free-text-only reason validation on manual arrival and corrections with standardized `manualReasonCode` and `correctionReasonCode` enums + optional note (`5–255` chars mandatory for `lainnya`); add manual cancellation (`POST /api/attendance/:date/:studentId/manual/cancel`) and correction deletion (`DELETE /api/attendance/:date/:studentId/correction`).
  - Add `syncSessions` heartbeat updates from `/scan` and clock-drift review queue (`/api/attendance/flagged-scans`).
- **Frontend:**
  - Update `/scan` manual form and `/attendance` correction modal with standardized reason dropdowns + note field, conflict-marker badges (`"Perlu diperiksa: ada izin dan scan masuk"`), and link to `/leaves` for Izin/Sakit/Dispensasi changes.
  - Surface `"Belum hadir"` before `closeScanTime` and finalized `"Alfa"` after `closeScanTime` with no 7-day lock (`D-114`).
- **Acceptance criteria:**
  - Approved `sakit` stays `sakit` after a QR scan, preserves the scan in history, and sets `hasLeaveScanConflict: true` until staff cancel the leave.
  - After `closeScanTime`, unrecorded non-holiday active students evaluate to `alfa`; holiday students and not-yet-active students never become `alfa`.
  - Selecting `lainnya` without a 5–255 char note fails validation on both client and Worker.

### `ADP-P5` — Reports, Dispensasi analytics, semester report card, student history, and Option C flyer

- **Goal:** Align every screen chart, recap table, XLSX, PDF, and Option C JPG flyer with `Dispensasi`, `(Present + Late + Dispensasi) / school days`, semester report cards, student history, and export audit logs (`D-109`, `D-121`).
- **Backend & shared:**
  - Update `attendanceSummaries/{date}`, `/api/dashboard`, and `/api/reports/attendance` with `dispensasi`, `belumHadir`, `isFinal`, and `effectiveSchoolStudents`.
  - Add `GET /api/reports/semester-recap` (`LP-03`, aggregating across intra-school class transfers) and `GET /api/reports/student-history/:studentId` (`LP-05`).
  - Log student-named exports to `activityLogs` and expose `/api/admin/logs/activity` and `/api/admin/logs/attachments`.
- **Frontend:**
  - Update Beranda lazy Recharts charts, `/reports` tables, `report-excel.ts` (with `quotePrefix` formula guard), `report-pdf.ts` (IBM Plex Sans white palette, optional homeroom signature block with NIP), and `report-flyer.ts` (Option C `Matriks Dua Zona` with `Dispensasi` and `"Data hari ini belum final"` notice; zero names/NISN).
  - Add **Rekap Rapor Semester** tab on `/reports`, **Riwayat Siswa** view accessible from `/attendance` & `/students`, and Admin **Log Aktivitas & Lampiran** tabs.
- **Acceptance criteria:**
  - Screen, XLSX, PDF, and Option C JPG flyer produce byte-consistent counts for the same date/scope; no CSV download exists (`D-121`).
  - `Dispensasi` increases `Kehadiran (%)` and does not increase `Ketidakhadiran`; `roundHalfUp` tests pass (`87.5% -> 88%`, `87.4% -> 87%`).
  - Student who moved from `7A` to `7B` mid-semester has all semester school days combined in `LP-03` with `"Pindah dari 7A"`.

### `ADP-P6` — Public pages, announcements, and class schedules

- **Goal:** Publish unauthenticated school info, announcements, today's per-class aggregate counts, and read-only class schedules with zero student PII (`D-116`, `D-117`).
- **Backend & shared:**
  - Add `announcements`, `subjects`, and `classSchedules` CRUD routes for `admin`, plus staff read route `GET /api/schedules/classes`.
  - Add unauthenticated `GET /api/public/overview` and `GET /api/public/schedules` with strict Zod allowlist DTOs, `Cache-Control: public, max-age=60, stale-while-revalidate=300`, and IP rate limiting (`60 req/min/IP`).
- **Frontend:**
  - Add lazy-loaded public routes (`/publik` or landing route beside `/login`) displaying official school logo/info, active announcements, today's per-class count cards (with `"Data hari ini belum final"` notice before close), and class timetable viewer.
  - Add staff schedule viewer (`/schedules`) and Admin management tabs for announcements, subjects, and class schedules.
- **Acceptance criteria:**
  - Automated negative-PII tests confirm public API payloads never contain `nisn`, `nis`, `fullName`, `studentName`, `parentWhatsapp`, `photoUpdatedAt`, `allowedGoogleEmail`, or leave descriptions.
  - Announcement HTML/script payloads render strictly as escaped plain text (zero XSS).

### `ADP-P7` — Fonnte WhatsApp parent notices and safety guards

- **Goal:** Ship asynchronous parent WhatsApp notices via Fonnte with full absent-notice safeguards and Admin/Duty Teacher hold controls (`D-106`).
- **Backend & shared:**
  - Add `FONNTE_API_TOKEN` optional secret to Worker Zod env, `.dev.vars.example`, `scripts/sync-cf-secrets.mjs`, and `docs/deployment.md`.
  - Build `src/worker/lib/fonnte.ts` HTTPS adapter (8 s timeout, masked phone logs, max 30 msgs/tick rate smoothing, exponential retry up to 3 attempts same day).
  - Add `waTemplates`, `waOutbox`, `waHolds` routes and enqueue hooks on arrival scan/manual (`scan_masuk`, `terlambat`), leave approval (`izin`), and scheduled absent evaluation (`tidak_hadir`) enforcing all four `BR-WA-05` guards (`delay`, `syncSessions`, `arrivalFloor`, same day).
- **Frontend:**
  - Add Admin **Notifikasi WhatsApp** panel: master toggle, delay/floor config, per-event template toggles & editors (`scan_masuk` default on), test-send form, and outbox monitor with retry/cancel actions.
  - Add prominent held-absent-notice warning banner on `/scan` and Beranda for `admin` and `duty_teacher` with **Lepas & kirim sekarang** and **Batalkan hari ini** actions.
- **Acceptance criteria:**
  - Mocked Fonnte failure or timeout never fails QR scan or batch sync (`200` scan response, outbox item retries asynchronously).
  - When arrival ratio is below `waArrivalFloorPercent` or an active scanner reports `pendingCount > 0`, zero `tidak_hadir` messages are queued and `waHolds/{today}_tidak_hadir` is created; releasing later queues messages only for students still `alfa` at release time.
  - `FONNTE_API_TOKEN` never appears in any API response, Firestore doc, or Worker log.

## 4. Pre-go-live school preparation checklist (when implementation finishes)

Before enabling new rules for live school use:

1. Owner sets academic year and odd/even semester dates, verifies weekly arrival hours (Monday–Saturday), and enters any grade/class holidays.
2. Owner assigns `counselor` and `vice_headmaster` roles to designated staff accounts and reviews `privacyNoticeText`.
3. TU updates optional `parentWhatsapp` numbers via XLSX diff import if WhatsApp notices will be used.
4. Owner adds `FONNTE_API_TOKEN` as a GitHub Actions secret and runs the Deploy workflow by hand (deploys sync Worker secrets with `--force`, so do not set it in the Cloudflare dashboard; see [deployment](../../../deployment.md)), tests one message to an owner phone, and enables `scan_masuk` first before turning on `tidak_hadir`. The full rollout order is tracked as `OWN-04` in [Tasks](../../TASKS.md) (D-126).
5. Owner runs a dry-run backup and restore check in a non-production environment (never touching live data from an agent session, D-65).
