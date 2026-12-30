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

Roles, tasks, and limits for the live app follow decisions D-01 through D-122, with **Phase 1 (`ADP-P1`)** (`D-103`, `D-113`, `D-115`, `D-118`), **Phase 2 (`ADP-P2`)** (`D-105`, `D-110`, `D-111`, `D-112`), and **Phase 3 (`ADP-P3`)** (`D-102`, `D-109`, `D-113`, `D-119`) of the Spensada adaptation (`docs/adaptasi/`) now shipped. Remaining adaptation phases (`ADP-P4` through `ADP-P7`) remain postponed until the owner opens each phase (D-122). The usage scenes, a bright corridor, a duty-teacher phone, and a TU or admin laptop, come from the UI brief and are marked as inference.

## Product Purpose

PRIMA Absensi records student arrival. The duty teacher scans a QR code that contains only the NISN, or enters the NISN manually with a reason when the camera fails or the card was left behind. The system stores one record per student per school day. Arrival hours resolve from today's override, special schedule, versioned weekly pattern, or the legacy threshold fallback. Arrival at or before the effective late cutoff stays Present; after the cutoff, the status is Late. Non-school days, out-of-window QR scans (when a schedule is active), and school, grade, or class holidays reject recording with plain Indonesian messages; manual arrival stays available after close on effective school days.

Success means the duty teacher can record the next student without losing the name, class, and status on screen, even when the connection drops briefly, and adjust today's arrival hours with a required reason during exceptions (such as heavy rain). The homeroom teacher (assigned class), counselor teacher (school-wide), and admin can manage leave, sick, and Dispensasi requests with attachments, plus view, correct, and record Izin, Sakit, or Alfa for unrecorded students on effective school days. TU, the headmaster, and the vice headmaster can read the dashboard, recap, and download the files their role allows. Admin can keep school settings, academic years, the school calendar, weekly and special schedules, backups, and restore.

## Positioning

One school, seven staff roles, a NISN QR code, and one arrival record per day. Students do not sign in. QR cards are printed from school data, not from a student account.

## Operating Context

- Sign-in: username and password, or a Google account allowed by admin, with an editable plain-Indonesian school privacy notice displayed below the form. First-admin setup appears only when no staff account exists.
- Home dashboard: answers daily arrival progress, per-class status breakdown, 30-school-day trend (omitting closed days), and 10-minute arrival distribution using real records and lazy-loaded Recharts with `"Lihat sebagai tabel"` fallbacks. Duty teachers see today's arrivals only.
- Scan QR: laptop or phone camera, device picker, name, class, time, and status, the last 20 scans, manual NISN entry with a reason of 3 to 300 characters, `"Ubah jam hari ini"` override modal (`admin` and `duty_teacher`, today only, mandatory reason 5 to 255 characters), window/override/scoped-holiday banners, and local-first scanning backed by an IndexedDB queue, device clock offset correction, `"Perlu diperiksa"` review list, colleague isolation, and sign-out warning modal. Scans outside `[openScanTime, closeScanTime)` (when a schedule is configured) or for a student covered by a grade/class holiday are rejected locally before queueing and re-verified on the server; manual arrival remains enabled after close. A homeroom correction that already has an arrival time is shown as already recorded and is not queued. An absence with no arrival time can still be overridden.
- Leave and Dispensasi (`/leaves`): staff-entered **Izin**, **Sakit**, and **Dispensasi** workflow with three tabs (**Daftar izin**, **Menunggu verifikasi**, **Dispensasi massal**). Admin, counselor (school-wide), and active homeroom teacher (assigned class; cannot create grade-wide bulk Dispensasi) record single requests (approved directly or pending verification, preventing overlapping dates) or bulk Dispensasi (up to 200 students, one class, or one grade, skipping overlapping students), verify/reject (with mandatory note), cancel/shorten/overturn (including group cancel/shorten), and manage up to 3 private attachments (JPG/PNG/WebP/PDF, max 10 MB, max 24 MP, client upright resize & metadata stripping + server verification). Headmaster and vice headmaster view records and attachments read-only. Every inline view (deduplicated within 10 minutes per staff member) and download is logged.
- Student data: table with `No.` row numbers, filters, classes (with normalized numeric grade 7, 8, or 9), optional parent WhatsApp (normalized `628...`), parent name, address, and active-period tracking, single or bulk student photo upload named by NISN (files, folder, or `.zip`), formula-safe XLSX import (max 5 MB / 2,000 rows) with a difference preview, and ID-card PDF and PNG QR cards.
- School calendar (`/calendar`): admin menu with three tabs — **Hari libur** (national holidays and joint leave imported from `arumiworks/kalender`, school-wide/grade/class scoped holidays with multi-scoped coexistence, and `"Tetap masuk"` overrides), **Pola jam mingguan** (versioned effective-dated Monday–Sunday arrival hours), and **Jadwal khusus** (special schedules such as Ramadan, exams, or replacement school days) — plus the `"Ubah jam hari ini"` modal. Closed days and scoped holidays omit covered students from unrecorded rows and summary denominators.
- Administration: school settings (including optional address/city, editable privacy notice, and D-118 no-auto-delete retention notice), academic year and odd/even semester management, logo upload, staff accounts (7 roles + optional NIP), homeroom assignment, backups (with deduplicated `backups/photo-store/`, `backups/leave-attachment-store/`, `schoolYears`, `weeklySchedules`, `specialSchedules`, `todayScheduleOverrides`, scoped holidays, class grades, `leaveRequests`, `leaveGroups`, `attachmentAccessLogs`, and `activityLogs`), and restore (including legacy pre-P1, pre-P2, and pre-P3 backups). Admin can create a backup now, see the latest backup, and download files. The system also creates a backup on the last day of each month at 22:00 without deleting live school records (D-118). Admin can restore a stored backup after a safety backup and by typing the school name. A backup does not claim a student photo that was not copied. Restore stops before changing school data if a backup photo or leave attachment cannot be read, and returns school data from the safety backup if a later step fails.
- Class attendance: a table with `No.` row numbers for one date, class and status filters, URL search params (`dateKey`, `classId`), sort by name or arrival time, homeroom/counselor/admin correction form, and single or bulk Izin, Sakit, or Alfa recording for unrecorded students on effective school days (rejecting scoped holidays, with arrival override if scanned later).
- Recap: counts for Present, Late, Excused, Sick, Absent, and students with no record, reading the same daily summaries as the dashboard. Staff can download Excel, PDF (clean white palette with embedded IBM Plex Sans TTF, `No.` row numbers, and closed-day notes), and the Option C **Matriks Dua Zona** JPG flyer (disabled with a reason on closed days) for the current filter. A homeroom archive of a class recap or class report uses the same assignment dates as the report.
- Class report PDF from `/attendance`. Student list and class list PDFs from `/students` for TU and admin.

## Capabilities and Constraints

Already shipped: sign-in with privacy notice, bootstrap, shell, home dashboard with lazy Recharts, 7-role RBAC (including Guru BK and Wakasek) with optional staff NIP, academic years & odd/even semesters, D-118 no-auto-delete live-record retention guard, versioned weekly arrival hours, special schedules, today overrides (Admin and Duty Teacher, recalculating today's arrival statuses), school/grade/class scoped holidays with normalized numeric class grades, staff leave/Sakit/Dispensasi workflow with bulk Dispensasi and private R2 attachments + access logging (`/leaves`), scan (with lighter parallel prefetch, aggregation counts, scan-window/holiday enforcement, and local-first offline queue), student data with optional parent contact/address/active periods and formula-safe XLSX import, single and bulk student photos, 3-tab school calendar with national holiday import, administration, class attendance, correction and unrecorded absence recording (single/bulk) with a required reason, attendance recap with closed-day and scoped-holiday handling and dashboard parity, automatic `No.` row numbers across tables/Excel/PDF, Option C recap flyer (closed-day guarded), IBM Plex Sans report PDFs, and Excel downloads, all on the **shadcn/studio** full React neutral monochrome UI (D-87). Class report PDF, student list PDF, and class list PDF can be downloaded by the allowed roles. Admin can create a backup, see the backup list, download files, and restore a stored backup (including legacy backups). The system creates a daily attendance summary at 17:00 and a monthly backup with deduplicated student photos and leave attachments.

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
