# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Staff of SMP Negeri 1 Dawe Kudus. Students have no accounts and do not open the app. Five staff roles share one sign-in page:

- The duty teacher scans arrival QR codes in a bright school corridor, often on a phone and sometimes on a laptop.
- The homeroom teacher sees their class attendance and corrects an existing record with a required reason.
- TU finds and maintains student records on a laptop, including optional student photos. TU also views attendance and reports, and does not correct records. TU can download Excel, PDF, a JPG flyer, and the student and class list PDFs.
- The headmaster sees the attendance recap and can download Excel, a recap PDF, and a JPG flyer.
- Admin manages the school, holidays, logos, staff accounts, backups, and restore on a laptop. Admin can also correct records for every class.

One staff member may hold several roles at once.

Roles, tasks, and limits for the live app come from decisions D-01 through D-95. D-96 through D-122 complete the documentation-only adaptation specification toward the selected Spensada product scope (`docs/adaptasi/`); they do not change shipped behavior until the owner opens each implementation phase. The usage scenes, a bright corridor, a duty-teacher phone, and a TU or admin laptop, come from the UI brief and are marked as inference.

## Product Purpose

PRIMA Absensi records student arrival. The duty teacher scans a QR code that contains only the NISN, or enters the NISN manually with a reason when the camera fails or the card was left behind. The system stores one record per student per school day. Arrival exactly at the threshold stays Present. After the threshold, the status is Late. A holiday rejects recording.

Success means the duty teacher can record the next student without losing the name, class, and status on screen, even when the connection drops briefly. The homeroom teacher can view, correct, and record Izin, Sakit, or Alfa for unrecorded students in their class on school days. TU and the headmaster can read the dashboard, recap, and download the files their role allows. Admin can keep school settings, the school calendar, backups, and restore.

## Positioning

One school, five staff roles, a NISN QR code, and one arrival record per day. Students do not sign in. QR cards are printed from school data, not from a student account.

## Operating Context

- Sign-in: username and password, or a Google account allowed by admin. First-admin setup appears only when no staff account exists.
- Home dashboard: answers daily arrival progress, per-class status breakdown, 30-school-day trend (omitting closed days), and 10-minute arrival distribution using real records and lazy-loaded Recharts with `"Lihat sebagai tabel"` fallbacks. Duty teachers see today's arrivals only.
- Scan QR: laptop or phone camera, device picker, name, class, time, and status, the last 20 scans, manual NISN entry with a reason of 3 to 300 characters, and local-first scanning backed by an IndexedDB queue, device clock offset correction, `"Perlu diperiksa"` review list, colleague isolation, and sign-out warning modal. A homeroom correction that already has an arrival time is shown as already recorded and is not queued. An absence with no arrival time can still be overridden.
- Student data: table with `No.` row numbers, filters, classes, single or bulk student photo upload named by NISN (files, folder, or `.zip`), XLSX import with a difference preview, and ID-card PDF and PNG QR cards.
- School calendar: admin menu (`/calendar`) for national holidays and joint leave imported from `arumiworks/kalender`, school-policy days off, and `"Tetap masuk"` overrides. Closed days never count students as Alfa or unrecorded.
- Administration: school settings, logo upload, staff accounts, homeroom assignment, backups (with deduplicated `backups/photo-store/`), and restore (including legacy backups). Admin can create a backup now, see the latest backup, and download files. The system also creates a backup on the last day of each month at 22:00. Backups are kept for 3 years. Admin can restore a stored backup after a safety backup and by typing the school name. A backup does not claim a student photo that was not copied. Restore stops before changing school data if a backup photo cannot be read, and returns school data from the safety backup if a later step fails.
- Class attendance: a table with `No.` row numbers for one date, class and status filters, URL search params (`dateKey`, `classId`), sort by name or arrival time, homeroom correction form, and single or bulk Izin, Sakit, or Alfa recording for unrecorded students on school days (with arrival override if scanned later).
- Recap: counts for Present, Late, Excused, Sick, Absent, and students with no record, reading the same daily summaries as the dashboard. Staff can download Excel, PDF (clean white palette with embedded IBM Plex Sans TTF, `No.` row numbers, and closed-day notes), and the Option C **Matriks Dua Zona** JPG flyer (disabled with a reason on closed days) for the current filter. A homeroom archive of a class recap or class report uses the same assignment dates as the report.
- Class report PDF from `/attendance`. Student list and class list PDFs from `/students` for TU and admin.

## Capabilities and Constraints

Already shipped: sign-in, bootstrap, shell, home dashboard with lazy Recharts, scan (with lighter parallel prefetch, aggregation counts, and local-first offline queue), student data, single and bulk student photos, school calendar with national holiday import, administration, class attendance, correction and unrecorded absence recording (single/bulk) with a required reason, attendance recap with closed-day handling and dashboard parity, automatic `No.` row numbers across tables/Excel/PDF, Option C recap flyer (closed-day guarded), IBM Plex Sans report PDFs, and Excel downloads, all on the **shadcn/studio** full React neutral monochrome UI (D-87). Class report PDF, student list PDF, and class list PDF can be downloaded by the allowed roles. Admin can create a backup, see the backup list, download files, and restore a stored backup. The system creates a daily attendance summary at 17:00 and a monthly backup with deduplicated student photos kept for 3 years.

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
