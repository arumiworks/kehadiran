# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Staff of SMP Negeri 1 Dawe Kudus. Students have no accounts and do not open the app. Seven staff roles share one sign-in page (D-103, D-113):

- The duty teacher scans arrival QR codes in a bright school corridor, often on a phone and sometimes on a laptop.
- The homeroom teacher sees their class attendance, corrects an existing record with a required reason, and manages leave, sick, and Dispensasi records (with optional attachments) for their assigned class.
- The counselor teacher (`Guru BK`) sees school-wide attendance and recaps, downloads recap/class/flyer files, manages and verifies leave, sick, and Dispensasi records (including bulk Dispensasi across classes/grades), and corrects attendance records across classes; does not scan QR codes, edit student master data, or restore backups.
- TU finds and maintains student records on a laptop, including optional student photos and optional parent contact/address details. TU also views attendance and reports, and does not correct records or open leaves. TU can download Excel, PDF, a JPG flyer, and the student and class list PDFs.
- The headmaster sees school-wide attendance, recaps, and leave/Dispensasi records (including logged attachment views) and can download Excel, a recap PDF, and a JPG flyer (read-only).
- The vice headmaster (`Wakasek`) has the same read-only school-wide view and download rights as the headmaster.
- Admin manages the school, academic years and semester bounds, holidays, logos, privacy notice, staff accounts (with optional NIP), leaves/Dispensasi, backups, and restore on a laptop. Admin can also correct records for every class.

One staff member may hold several roles at once.

Roles, tasks, and limits for the live app follow decisions D-01 through D-122, with **Phase 1 (`ADP-P1`)**, **Phase 2 (`ADP-P2`)**, **Phase 3 (`ADP-P3`)**, **Phase 4 (`ADP-P4`)**, and **Phase 5 (`ADP-P5`; `D-109`, `D-121`)** of the Spensada adaptation (`docs/adaptasi/`) now shipped. Remaining adaptation phases (`ADP-P6` and `ADP-P7`) remain postponed until the owner opens each phase (D-122). Preserved exclusions: arrival-only attendance (no checkout, D-105), no 7-day backdate lock and no emergency mode (D-114, D-22), and no CSV export (D-121). The usage scenes, a bright corridor, a duty-teacher phone, and a TU or admin laptop, come from the UI brief and are marked as inference.

## Product Purpose

PRIMA Absensi records student arrival. The duty teacher scans a QR code that contains only the NISN, or enters the NISN manually with a standardized reason when the camera fails, the card was left behind, or the student arrives after close. The system stores one record per student per school day using a deterministic priority engine (`Approved leave > Correction > Arrival > Belum hadir / Alfa otomatis`). Arrival hours resolve from today's override, special schedule, versioned weekly pattern, or the legacy threshold fallback. Arrival at or before the effective late cutoff stays Present; after the cutoff, the status is Late. Non-school days, out-of-window QR scans (when a schedule is active), and school, grade, or class holidays reject recording with plain Indonesian messages; manual arrival stays available after close on effective school days.

Success means the duty teacher can record the next student without losing the name, class, and status on screen, even when the connection drops briefly, and adjust today's arrival hours with a required reason during exceptions (such as heavy rain). The homeroom teacher (assigned class), counselor teacher (school-wide), and admin can manage leave, sick, and Dispensasi requests with attachments, plus view, correct, review clock-drift flagged scans, delete corrections, and record Alfa for unrecorded students on effective school days (with Izin, Sakit, and Dispensasi routed exclusively through `/leaves`). TU, the headmaster, and the vice headmaster can read the dashboard, recap, semester report card recap, student history, and download the files their role allows. Admin can keep school settings, academic years, the school calendar, weekly and special schedules, activity and attachment-access logs, backups, and restore.

## Positioning

One school, seven staff roles, a NISN QR code, and one arrival record per day. Students do not sign in. QR cards are printed from school data, not from a student account.

## Operating Context

- Sign-in: username and password, or a Google account allowed by admin, with an editable plain-Indonesian school privacy notice displayed below the form. First-admin setup appears only when no staff account exists.
- Home dashboard: answers daily attendance progress (`(Hadir + Terlambat + Dispensasi)` divided by effective school students, showing `"Data hari ini belum final"` before `closeScanTime`), per-class status breakdown (including `Dispensasi` and `Belum hadir`), 30-school-day trend (omitting closed days), and 10-minute arrival distribution using real records and lazy-loaded Recharts with `"Lihat sebagai tabel"` fallbacks. Duty teachers see today's arrivals only.
- Scan QR: laptop or phone camera, device picker, name, class, time, and status, the last 20 scans (with `"Batalkan manual"` for eligible manual arrivals), manual NISN entry with standardized Spensada reasons (D-120; optional `arrivalTime` and note, required 5–255 chars for `"Lainnya"`), `"Ubah jam hari ini"` override modal (`admin` and `duty_teacher`, today only, mandatory reason 5 to 255 characters), window/override/scoped-holiday banners, and local-first scanning backed by an IndexedDB queue, device clock offset correction, sync heartbeat telemetry, `"Perlu diperiksa"` review list, colleague isolation, and sign-out warning modal. Scans outside `[openScanTime, closeScanTime)` (when a schedule is configured) or for a student covered by a grade/class holiday are rejected locally before queueing and re-verified on the server; manual arrival remains enabled after close. Approved leaves stay dominant if scanned, recording a conflict marker; active corrections stay final against late offline scans.
- Leave and Dispensasi (`/leaves`): staff-entered **Izin**, **Sakit**, and **Dispensasi** workflow with three tabs (**Daftar izin**, **Menunggu verifikasi**, **Dispensasi massal**). Admin, counselor (school-wide), and active homeroom teacher (assigned class; cannot create grade-wide bulk Dispensasi) record single requests (approved directly or pending verification, preventing overlapping dates) or bulk Dispensasi (up to 200 students, one class, or one grade, skipping overlapping students), verify/reject (with mandatory note), cancel/shorten/overturn (including group cancel/shorten), and manage up to 3 private attachments (JPG/PNG/WebP/PDF, max 10 MB, max 24 MP, client upright resize & metadata stripping + server verification). Headmaster and vice headmaster view records and attachments read-only. Every inline view (deduplicated within 10 minutes per staff member) and download is logged. Cancelling or shortening an approved leave syncs affected attendance entries and promotes preserved scans.
- Student data: table with `No.` row numbers, filters, student history links (`Riwayat` menu item and clickable student names linking to `/reports/students/$studentId`), classes (with normalized numeric grade 7, 8, or 9), optional parent WhatsApp (normalized `628...`), parent name, address, and active-period tracking, single or bulk student photo upload named by NISN (files, folder, or `.zip`), formula-safe XLSX import (max 5 MB / 2,000 rows) with a difference preview, and ID-card PDF and PNG QR cards.
- School calendar (`/calendar`): admin menu with three tabs — **Hari libur** (national holidays and joint leave imported from `arumiworks/kalender`, school-wide/grade/class scoped holidays with multi-scoped coexistence, and `"Tetap masuk"` overrides), **Pola jam mingguan** (versioned effective-dated Monday–Sunday arrival hours), and **Jadwal khusus** (special schedules such as Ramadan, exams, or replacement school days) — plus the `"Ubah jam hari ini"` modal. Closed days and scoped holidays omit covered students from unrecorded rows and summary denominators.
- Administration: school settings (including optional address/city, editable privacy notice, and D-118 no-auto-delete retention notice), academic year and odd/even semester management, logo upload, staff accounts (7 roles + optional NIP), homeroom assignment, **Log aktivitas** (filterable action/actor/date audit trail including `export_report`, redacting secrets), **Log lampiran** (filterable attachment preview/download access log), backups (with deduplicated `backups/photo-store/`, `backups/leave-attachment-store/`, `schoolYears`, `weeklySchedules`, `specialSchedules`, `todayScheduleOverrides`, scoped holidays, class grades, `leaveRequests`, `leaveGroups`, `attachmentAccessLogs`, `activityLogs`, and `flaggedScans`, excluding ephemeral `syncSessions`), and restore (including legacy pre-P1, pre-P2, pre-P3, and pre-P4 backups). Admin can create a backup now, see the latest backup, and download files. The system also creates a backup on the last day of each month at 22:00 without deleting live school records (D-118). Admin can restore a stored backup after a safety backup and by typing the school name. A backup does not claim a student photo that was not copied. Restore stops before changing school data if a backup photo or leave attachment cannot be read, and returns school data from the safety backup if a later step fails.
- Class attendance: a table with `No.` row numbers for one date, class and status filters (`"Belum hadir"` before close, finalized `"Alfa otomatis"` after `closeScanTime`), URL search params (`dateKey`, `classId`), sort by name or arrival time, clickable student names linking to `/reports/students/$studentId`, **Unduh Excel** and **Unduh PDF** class reports (`LP-04`), homeroom/counselor/admin correction modal with standardized D-120 reasons (limited to Hadir, Terlambat, or Alfa with link to `/leaves` for Izin/Sakit/Dispensasi), `"Hapus koreksi"` (recomputes from remaining facts), `"Batalkan manual"`, leave/scan conflict notices linking to `/leaves`, pending clock-drift review panel (`FlaggedScansPanel`), and single or bulk Alfa recording for unrecorded students on effective school days (no 7-day backdate lock, D-114).
- Recap (`/reports`): two tabs — **Rekap harian dan rentang** (`LP-01`/`LP-02` with `Hadir`, `Terlambat`, `Izin`, `Sakit`, `Dispensasi`, `Alfa`, conditional `Belum hadir`, `Ketidakhadiran`, and exact integer half-up `Kehadiran (%)` reading the same daily summaries as Beranda, plus `"Data hari ini belum final"` notice before close) and **Rekap rapor semester** (`LP-03`, aggregating intra-school class transfers with `"Pindah dari [kelas]"` notes, ongoing semester notice, and links to student history). Staff can download `quotePrefix`-safe Excel, PDF (clean white palette with embedded IBM Plex Sans TTF, `No.` row numbers, closed-day notes, and optional homeroom NIP signature block), and the Option C **Matriks Dua Zona** JPG flyer with `Dispensasi`, `"Belum hadir"`, and not-final subtitle (disabled with a reason on school-wide holidays and single-class scoped holidays; zero names/NISN; no CSV export per D-121). Student history (`/reports/students/$studentId`, `LP-05`) provides a single-student daily timeline (up to 185 days), period summary, leave/correction summaries, conflict notice, and Excel + PDF exports. Student list and class list PDFs remain on `/students` for TU and admin.

## Capabilities and Constraints

Already shipped: sign-in with privacy notice, bootstrap, shell, home dashboard with lazy Recharts (`Dispensasi`, `Belum hadir`, `(Hadir + Terlambat + Dispensasi) / Hari sekolah`), 7-role RBAC (including Guru BK and Wakasek) with optional staff NIP, academic years & odd/even semesters, D-118 no-auto-delete live-record retention guard, versioned weekly arrival hours, special schedules, today overrides (Admin and Duty Teacher, recalculating today's arrival statuses), school/grade/class scoped holidays with normalized numeric class grades, staff leave/Sakit/Dispensasi workflow with bulk Dispensasi and private R2 attachments + access logging (`/leaves`), deterministic status engine with automatic Alfa after close (`*/5 0-10 * * *` cron + read-time), approved-leave precedence with conflict markers, standardized D-120 manual/correction reason dropdowns, manual cancel and correction delete, `BR-KOR-07` leave-workflow routing, `syncSessions` heartbeat, `flaggedScans` clock-drift review, scan (with lighter parallel prefetch, aggregation counts, scan-window/holiday enforcement, and local-first offline queue), student data with optional parent contact/address/active periods and formula-safe XLSX import, single and bulk student photos, 3-tab school calendar with national holiday import, administration (with **Log aktivitas** and **Log lampiran** tabs), class attendance (`LP-04` Excel + PDF), 2-tab attendance recap (`LP-01`/`LP-02` + `LP-03` semester report card recap with transfer aggregation), single-student history (`LP-05`, `/reports/students/$studentId`), automatic `No.` row numbers across tables/Excel/PDF, Option C recap flyer with `Dispensasi` (closed-day and scoped-holiday guarded; zero names/NISN), IBM Plex Sans report PDFs with optional homeroom NIP signature block, and `quotePrefix`-safe Excel downloads (no CSV per D-121), all on the **shadcn/studio** full React neutral monochrome UI (D-87). Student list PDF and class list PDF remain available to TU and admin. Admin can create a backup, see the backup list, download files, and restore a stored backup (including legacy backups). The system runs arrival-close finalization every 5 minutes (07:00–17:55 WIB), creates a daily attendance summary at 17:00, and creates a monthly backup with deduplicated student photos and leave attachments.

The user confirmed the laptop and phone camera field test and the school print check already worked. The full task list is in `docs/agent/TASKS.md`.

Technical limits that stay: React and Hono, API contracts, RBAC, attendance rules, XLSX import, QR cards, and scanner behavior. The transparent square emblem `public/brand/logo-smp-1-dawe-square.png` is the school mark, favicon, BrandMark fallback, and QR-card fallback. The PRIMA landscape logo is `public/brand/logo-prima-landscape.png` and is used on the sign-in page. Do not invent a copy.

Staff interface copy is plain Indonesian and addresses staff as "Anda". Dates look like "4 Juni 2026". Times look like "10.00". Repository documents are English.

Sample data in screens, logs, and screenshots must be fictional. Do not create a video unless the user explicitly asks for one.

Inference for this product: the app is used outdoors and in classrooms, so the interface is light. Staff screens use the shadcn/studio neutral monochrome theme with semantic attendance status colors, Radix UI primitives, IBM Plex Sans, and Lucide icons (D-87). The Option C recap flyer and report PDFs keep IBM Plex Sans and their ABS-31 styling (D-86, D-87); Plus Jakarta Sans stays for student QR cards only. [DESIGN.md](DESIGN.md) holds the screen rules.

## Brand Commitments

- Product name: PRIMA Absensi
- School: SMP Negeri 1 Dawe Kudus
- Official square emblem: `public/brand/logo-smp-1-dawe-square.png`
- Official PRIMA landscape logo: `public/brand/logo-prima-landscape.png`
- Voice: plain Indonesian, address "Anda", sentence case
- Do not invent testimonials, customer logos, or usage numbers

## Evidence on Hand

- Square emblem: `public/brand/logo-smp-1-dawe-square.png`, `public/favicon.png`, `public/apple-touch-icon.png`
- Fonts: IBM Plex Sans from Fontsource for staff screens and the recap flyer, static `public/fonts/ibm-plex-sans-regular.ttf` plus `ibm-plex-sans-semibold.ttf` for report PDFs, and `public/fonts/plus-jakarta-sans-latin.woff2` plus `plus-jakarta-sans-latin-ext.woff2` for student QR cards
- PRIMA landscape logo: `public/brand/logo-prima-landscape.png`
- Testimonials and usage numbers: none, and they must not be invented
- Student photos: only files uploaded by TU or admin. Do not invent a student photo.

## Product Principles

1. The staff task comes before decoration. The duty teacher must read the scan result while the next student steps up.
2. One record per student per day. Status and reason must be honest.
3. Students do not use the app. Student data is only for authorized staff.
4. An unfinished screen says it is not available. Do not show a fake table or fake numbers.
5. The school brand uses official files. An image model does not replace the emblem, a QR code, or a photo.

## Accessibility and Inclusion

Touch targets must work on a phone. Keyboard focus must be visible. Body text contrast is at least 4.5:1. Attendance status is distinguished by text and icon, not by color alone. Respect `prefers-reduced-motion`.
