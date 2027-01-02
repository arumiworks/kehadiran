# Reports, exports, and student data

Reports, Beranda summaries, Excel/PDF/flyer exports, student XLSX import, QR cards, and bulk student photos share one recap data contract (`D-10`, `D-11`, `D-51`, `D-78`, `D-86`, `D-109`, `D-121`). **CSV export does not exist (`D-121`).**

## Recap rules and formulas (`REK`)

- **`BR-REK-01` (Disjoint counts and absence total):** On effective school days, daily statuses are disjoint: `present` (`Hadir`), `late` (`Terlambat`), `excused` (`Izin`), `sick` (`Sakit`), `dispensasi` (`Dispensasi`), `absent` (`Alfa`), plus temporary `belum_hadir` (today before `closeScanTime` only). `ketidakhadiran` (total absences) = `sick + excused + absent`. `dispensasi` is excluded from absences (`D-109`).
- **`BR-REK-02` (Attendance percentage, updates `D-50`):** `attendancePercent = roundHalfUp(((present + late + dispensasi) / effectiveSchoolDays) * 100)`, whole integer `0%..100%` (rendered as `"-"` in React DOM or `"—"` on the JPG flyer when `effectiveSchoolDays === 0`). Summary/total rows compute from summed counts, never by averaging row percentages. School, grade, and class holidays are excluded from `effectiveSchoolDays`.
- **`BR-REK-03` (Today-not-final marker):** While `T == today` and `now < closeScanTime`, students without a record stay `belum_hadir` and today is omitted from their `effectiveSchoolDays` denominator so percentages do not drop mid-morning. Every recap screen, XLSX, PDF, flyer, and public summary covering today before close displays `"Data hari ini belum final (pukul JJ.MM WIB)"`.
- **`BR-REK-04` (Class-at-date vs semester report card):** Standard class recaps count each student-day under the class the student belonged to on that date (`D-33`). The **Semester Report Card Recap** (`LP-03`) sums all effective school days of each student currently placed in the selected class across the semester — including days before an intra-school class transfer — and notes `"Pindah dari [kelas]"`.

## Report matrix (`LP-01`–`LP-07`)

All formats are generated in the browser from Worker API data, then optionally archived to R2 `exports/` via `POST /api/exports` (failed archiving never cancels the download). Student-named exports write `export_report` metadata to `activityLogs`.

- **`LP-01` (Class recap) & `LP-02` (All-classes recap):** XLSX and PDF via `GET /api/reports/attendance`. Roles: `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor` (school-wide); `homeroom_teacher` (assigned class/period).
- **`LP-03` (Semester report card recap):** XLSX and PDF via `GET /api/reports/semester-recap`. Ongoing semesters cap at today. Same role scope as `LP-01`/`LP-02`.
- **`LP-04` (Daily class attendance list):** XLSX and PDF for one class on one date. Same role scope as `LP-01`/`LP-02`.
- **`LP-05` (Student attendance history):** XLSX and PDF via `GET /api/reports/student-history/:studentId` (default 30 days, max 185 days) showing daily timeline, leaves, corrections, conflict markers, and scoped closed days. Same role scope as `LP-01`/`LP-02`.
- **`LP-06` (Student and class operational lists):** XLSX and PDF for `admin` and `tu` only. Parent WhatsApp numbers appear in student XLSX exports for `admin`/`tu` only.
- **`LP-07` (Daily recap JPG flyer):** Option C `Matriks Dua Zona` (`1080x1350`, expanding height above 24 classes, `< 1 MB`, quality `0.88` retry `0.80`), white background, IBM Plex Sans preloaded (`D-86`), PRIMA landscape logo, date/time, large integer percentage, 2×3 status matrix (+ conditional `Belum hadir` and not-final subtitle), proportional status bar, and class summary table (zero student names or NISN, `D-10`). Disabled with an Indonesian reason on school-wide closed days, single-class scoped holidays (`scopedClosedReason`), and date ranges.

## Beranda, subrequest budgets, and tables

- Beranda (`/`) answers daily arrival progress, per-class status breakdown, 30-school-day trend (omitting closed days and grade/class holiday students), and 10-minute arrival buckets via lazy Recharts with `"Lihat sebagai tabel"` toggles (`D-79`). Duty teachers see today's arrivals only (`D-42`).
- **Workers Free 50-subrequest budget (`K9`, `D-126`):** `/api/dashboard` and `/api/reports/attendance` load stored summaries in one `dateKey` range query and approved leaves once per request; rebuild at most `MAX_SUMMARY_REBUILDS_PER_REQUEST = 8` past days per dashboard request (newest first, exposing `trendPendingDays` or `trendUnavailable` while keeping today's figures); and persist rebuilt summaries in one batched `:commit`. `LP-03` semester recap reads only `(openDay, classStudent)` entries via `FirestoreClient.getDocuments` (`batchGet`, max `500`), and `LP-05` student history reads all days in one batch.
- **Row numbers (`D-78`):** Main staff tables include automatic `No.` (`src/shared/row-numbers.ts`, visually `1..N` after sort; Restore dialog excluded). Excel uses `ROW()-6` (recap) and `ROW()-1` (student template) with `Jumlah` col A blank. All 4 PDFs include right-aligned `No.`; the JPG flyer does not.
- **Tables and paging:** Filter and sort run server-side with stable tie-breakers and cursor pagination. `limit=all` fetches every accessible filtered row for exports.

## Excel, PDF, QR cards, and photos

- **Student XLSX template & diff import (`D-21`, `D-30`, `D-115`):** `exceljs` runs lazily in the browser only (never in `src/worker`). Template uses `@` text formatting on NISN, NIS, and `parentWhatsapp`, `applyQuotePrefixSafety`, and optional `Alamat`, `Nama Orang Tua/Wali`, and `Nomor WA Orang Tua/Wali` columns. Limits: max `5 MB` compressed, `50 MB` declared uncompressed ZIP size (checked before `exceljs` loads; ZIP64 rejected), and `2,000` data rows. Non-`No.` formula cells are rejected with `"Sel berisi rumus. Salin sebagai nilai, lalu unggah lagi."`. Existing NISNs show field-level diffs before save.
- **Report PDFs (`D-86`, `D-87`):** `jspdf` + `jspdf-autotable` retain the white palette (`#0f62fe`, `#161616`, `#525252`, `#e0e0e0`, `#f4f4f4`), embed static IBM Plex Sans TTFs (`public/fonts/ibm-plex-sans-{regular,semibold}.ttf`, fallback `helvetica`), repeat table headers across pages, and add an optional homeroom signature block (`schoolCity, dateLabel`, `"Wali kelas,"`, bold name, optional `"NIP ..."`).
- **QR cards (`D-06`, `D-31`):** Generated strictly in the browser (never stored in R2) as A4 PDF and PNG/ZIP using `qrcode` (NISN string only), Plus Jakarta Sans, and `public/brand/logo-smp-1-dawe-square.png`.
- **Official logos (`D-28`, `D-46`, `D-77`, `D-81`):** `public/brand/logo-prima-landscape.png` (sign-in, PDF, flyer) and transparent square `public/brand/logo-smp-1-dawe-square.png` (nav, favicon, QR cards). Admin may upload replacements (`<= 2 MB`) to R2 `school-assets/`.
- **Student photos (`D-60`, `D-76`):** Single or bulk upload (files, folder, or `.zip` via lazy `fflate`, up to 200 matched NISNs via `POST /api/students/photos/match`), upright EXIF resize (`<= 600x800` JPEG), 3-way concurrency with retry, and Excel report of skipped files. Stored in R2 `students/`; any signed-in staff may view.
