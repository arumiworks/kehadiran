# School attendance design

The first version serves one school. The duty teacher scans a student QR code on arrival. The system stores one record per student per day. Admin sets the school time zone and the late threshold during initial setup.

Students carry a QR code that contains only the NISN. Students have no accounts and do not open the app. Five staff roles use the same sign-in page with a username and password, or a Google account allowed by admin.

Binding decisions are in [Decisions](../agent/DECISIONS.md). Remaining work is in the [task list](../agent/TASKS.md). Planned features are in the [feature plans](plans/README.md).

## App logos

The PRIMA landscape logo and SMP 1 Dawe Kudus are in `public/brand/logo-prima-landscape.png`. Use it on the Sign-in page and on flyer and PDF headers. The transparent square SMP 1 Dawe emblem is in `public/brand/logo-smp-1-dawe-square.png` (900×900 RGBA, black exterior removed without altering interior artwork per D-81). Use it in compact navigation, the favicon (`public/favicon.png`), and QR cards. Keep each logo's proportions. Admin may replace logos by uploading them to file storage.

## Staff access

| Role             | Task                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin            | Manages staff accounts, access, homeroom assignment, the school calendar (`/calendar`), time zone, late threshold, data backups, and restore.                                       |
| Headmaster       | Views school and class recap. Downloads Excel, recap PDF, and JPG flyer for the scope they can see.                                                                                 |
| TU               | Manages student and class data, single and bulk student photos, Excel import, attendance, recap, and downloads according to permission. TU does not correct records.                |
| Duty teacher     | Scans the QR and checks the student identity from the result. When the camera fails or a student forgot the QR, the duty teacher may enter the NISN and a reason to record arrival. |
| Homeroom teacher | Views and corrects records for assigned classes. Includes a reason when correcting. Downloads the class report PDF and JPG flyer for assigned classes.                              |
| Student          | Carries the QR card. Student data is managed by TU.                                                                                                                                 |

The Worker checks permission on every operation, including reads and export. Homeroom access uses class assignment and the assignment period. Menu visibility follows the permission granted by the Worker.

A new homeroom teacher sees the full history of their class in the active school year. A former homeroom teacher sees history only during the assignment period, and cannot correct after the assignment ends (D-24, D-48).

Scan and manual entry: duty teacher and admin. View attendance: homeroom teacher, TU, headmaster, admin. Recap: headmaster, TU, homeroom teacher, admin (D-47).

## Main screens

| Screen           | Function                                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in          | Username and password form, Sign in with Google, and staff account access status. This page also explains that students do not sign in. First-admin setup appears only when no staff account exists.                                                                                                 |
| Home (Dashboard) | Answers daily arrival progress, per-class status breakdown, 30-school-day trend (omitting closed days), and 10-minute arrival distribution from real records via lazy-loaded Recharts and `"Lihat sebagai tabel"` toggles. Duty teachers see today's arrivals only (D-42, D-79).                     |
| Scan QR          | Start camera, laptop webcam or phone camera preview, local-first roster and IndexedDB queue (`"N menunggu dikirim"`, colleague isolation, `"Perlu diperiksa"`), and the student, class, time, and status result. On a phone, the result appears first. Manual NISN entry asks for NISN and a reason. |
| Class attendance | Record table with `No.` row numbers, URL search params (`dateKey`, `classId`), sort, and filter. Closed days and future dates omit unrecorded rows. Active homeroom teachers and admin can correct existing records or record single/bulk Izin, Sakit, or Alfa on unrecorded school-day rows (D-82). |
| Student data     | Student search, class management, single and bulk student photo upload named by NISN (files, folder, or `.zip`), XLSX template and diff import, QR output, and student-list and class-list PDFs for TU and admin.                                                                                    |
| Recap            | Summary table with `No.` row numbers by date, class, and status reading the same daily summaries as the dashboard. Closed days are omitted from Alfa and unrecorded counts and listed in an info notice. Staff download Excel, PDF, or a daily JPG flyer according to permission.                    |
| School calendar  | Month-grouped calendar table with `No.` row numbers, range add/edit (up to 62 days), grouped delete, quick `"Tetap masuk"` override, and national holiday/joint-leave import from bundled `arumiworks/kalender` data (preserving admin-modified days). Admin only.                                   |
| Administration   | School settings, logo upload, staff accounts, homeroom assignment, data backups, and restore. Admin only.                                                                                                                                                                                            |

The scan screen can be used with one hand on a phone and can hold a wider preview on a laptop. On a phone, the name, class, and status result appears first so the duty teacher can read it while preparing the next student. Use text and icons to distinguish results. Announce result changes through a status area that a screen reader can read.

## Scanning, local-first queue, correction, and absence recording

1. The duty teacher signs in and opens Scan QR. After the teacher presses Start camera, the browser asks for camera permission. Use the built-in or USB webcam on a laptop. On a phone, prefer the rear camera when available. Show a camera choice after permission if the device has more than one camera.
2. `barcode-detector` (native `BarcodeDetector` with the `zxing-wasm` polyfill) reads the QR in the browser through `getUserMedia`. The app releases the camera when the user closes the scanner, changes camera, leaves the page, or the tab becomes hidden.
3. On open, Scan QR loads `GET /api/attendance/roster` (active students only; no `birthDate`, `nis`, or `photoUpdatedAt`; `duty_teacher` and `admin` only) and stores it with the RTT-midpoint `clockOffsetMs` in IndexedDB (`prima-absensi-scan-v1`, with in-memory fallback). For a known student who is still unrecorded, or who has only an ABS-32 absence (`source: "correction"` and no arrival time), the browser writes the scan to the IndexedDB queue before showing the result immediately and playing the tone, then flushes up to 25 items per batch to `POST /api/attendance/scans/batch`. Any other existing status, including a homeroom correction that already has an arrival time, is shown as already recorded and is not queued.
4. The server validates batch device timestamps (rejecting future times beyond 60 s tolerance and wrong school dates), recomputes status from corrected device time and `lateThresholdTime`, applies earlier-wins for concurrent non-correction arrivals, and stores `serverReceivedAt` and `timeSource: "device"`. Unsent scans stay safely in IndexedDB across reloads, `401`/`403`, and restore locks (`409`). Scans rejected after optimistic display or left over from a previous school day move to `"Perlu diperiksa"` and are never silently deleted. A colleague signing into the same device sees a notice and cannot send another teacher's scans. Signing out warns before leaving unsent scans and always wipes the local student roster.
5. Online fallback single scans and manual entries use `createScanPrefetchMiddleware` before JSON validation to load `[staff, restoreLock, settings, speculative schoolDay]` in parallel (5-wave path, 9 Firestore calls). `/api/attendance/today` uses `:runAggregationQuery` counts plus `limit: 20`. Hot scan paths call in-memory `clearDashboardSummaryCache(dateKey)` (no extra Firestore DELETE) because today's dashboard is computed live.
6. The active homeroom teacher or admin submits a correction on an existing record (`PATCH /api/attendance/:date/:studentId`) or records Izin, Sakit, or Alfa on an unrecorded active student on an effective, non-future school day (`POST /api/attendance/:date/:studentId/absence` or bulk `POST /api/attendance/:date/absences`, D-82). Reasons are required free text (3 to 300 characters). `"Belum ada catatan"` never auto-converts to Alfa. If a student with an ABS-32 absence record (`source: "correction"`, `arrivalTime: null`) is scanned later that same day, the arrival wins and the prior status is preserved in `changes` (`before.status: null` supported for initial absence creation).

Distinguish denied permission, no camera found, and camera in use by another app. When offline with a cached same-day roster, scanning continues and shows `"N menunggu dikirim"`. Unknown NISNs offline show guidance to reconnect.

### Manual entry

The duty teacher opens Manual entry when the camera fails or a student forgot the QR. The teacher enters the NISN and a reason of 3 to 300 characters. Manual entry shares the local-first queue when a same-day roster is loaded, and otherwise posts directly to `POST /api/attendance/manual`.

## Tables and filters

Use TanStack Table (`@tanstack/react-table`) for React tables and shadcn/studio components (`src/web/components/ui/table.tsx`) for appearance. TanStack Table manages order, column filters, and pages. TanStack Query fetches data and caches results.

All main staff tables (`/attendance`, `/reports`, `/students`, `/calendar`, `/admin` staff and backups, and the student XLSX diff modal) include an automatic `No.` column (`src/shared/row-numbers.ts`; staff table renumbers visually 1..N after sorting). The Restore dialog does not have a `No.` column. Excel exports use `ROW()-6` (recap) and `ROW()-1` (student template) formulas with `Jumlah` col A blank. All 4 PDFs include a right-aligned `No.` column; the daily JPG flyer does not.

| Table      | Main filter and sort                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Students   | Search name or NISN according to permission. Filter class and active status. Sort by name, NISN, or class. |
| Attendance | Filter date, class, and status. Sort by arrival time or student name.                                      |
| Recap      | Filter date or date range and class. Sort by class, date, or an available count column.                    |

Place active filters above the table and provide a Clear filters action. Show sort direction in the column header. On a phone, prefer the columns needed for the task and provide access to row detail.

For lists that span several pages, send filter and sort columns to the API before fetching a page. The Worker decides which columns are supported and checks permission. Use a cursor, a marker to continue from the previous page. Set a stable tie-breaker so rows with the same sort value stay readable. Export reads every result that matches the filter and permission, including rows on other pages. The `limit=all` parameter fetches every filtered row.

## Architecture

```mermaid
flowchart LR
    Browser["React + TanStack Router/Query/Table"] -->|"HTTPS + Hono RPC on one domain"| Worker["Hono.js + TypeScript API on Cloudflare Workers"]
    Browser -->|"Sign in with Google"| Auth["Firebase Authentication"]
    Worker -->|"Username login and session check (jose)"| Auth
    Worker -->|"Firestore REST with a service account"| DB["Cloud Firestore"]
    Worker -->|"Private R2 binding (STORAGE)"| R2["Cloudflare R2"]
```

| Part                  | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure and tooling | Single package (`src/web`, `src/worker`, `src/shared`), `pnpm`, Biome (lint and format), Vitest (unit and Workers tests), GitHub Actions, Node.js 26.                                                                                                                                                                                                                                                                                                                                             |
| Frontend              | React 19, TypeScript, Vite 8, TanStack Router, TanStack Query, TanStack Table, React Hook Form + Zod, and Sonner.                                                                                                                                                                                                                                                                                                                                                                                 |
| Interface             | shadcn/studio full React neutral monochrome theme (`radix-ui`, `lucide-react`, `class-variance-authority`, `tw-animate-css`, lazy `recharts` on Beranda), semantic attendance colors only, IBM Plex Sans, and Tailwind CSS v4. Rules are in `DESIGN.md` (D-87).                                                                                                                                                                                                                                   |
| API                   | Hono.js 5 with TypeScript on Cloudflare Workers. Input validation with Zod + `@hono/zod-validator` and an end-to-end contract with Hono RPC (`hc<AppType>`). Serve React assets and the API on the same origin.                                                                                                                                                                                                                                                                                   |
| Database and time     | Cloud Firestore through REST (the Worker is the only path for student and attendance data). Time and time zone use `date-fns` + `@date-fns/tz`. Calendar data is pulled into `src/shared/calendar/kalender.json` via `pnpm calendar:pull` (pinned `arumiworks/kalender` commit `9cdb9ab`). Daily summaries live in `attendanceSummaries/{date}` (cron `0 10 * * *` at 17:00 WIB) and are regenerated lazily or on invalidation.                                                                   |
| Auth and session      | Firebase Authentication + `jose` (Web Crypto). Encrypted session cookies `prima_session` and `prima_csrf` (`HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`). The Worker applies access from the active staff profile on every request.                                                                                                                                                                                                                                                              |
| Object storage        | Cloudflare R2 (1 private bucket, `STORAGE` binding). Access goes through the Hono Worker: `school-assets/` (logos, publicly cached), `exports/` (PDF, XLSX, and JPG flyer archives), `imports/` (TU Excel import staging), `students/` (uploaded student photos), and `backups/` (JSON/CSV backups plus deduplicated `backups/photo-store/`). QR cards are created in the browser and are not stored.                                                                                             |
| QR                    | `barcode-detector` (`zxing-wasm` polyfill) to read the camera and `qrcode` to create a QR from the NISN string.                                                                                                                                                                                                                                                                                                                                                                                   |
| Files                 | `exceljs` (lazy) for XLSX, `fflate` (lazy) for bulk photo `.zip` extraction, `jspdf` and `jspdf-autotable` for PDF, and Canvas `toBlob` with type `image/jpeg` for the JPG flyer in the browser. After download, the file can be archived to R2 `exports/`. A failed archive does not cancel the download.                                                                                                                                                                                        |
| Backup                | Admin creates a manual backup. The Worker creates a backup on the last day of each month at 22:00 Asia/Jakarta (`0 15 28-31 * *`). JSON/CSV files can be downloaded. Student photos are deduplicated into `backups/photo-store/{studentId}__{version}` with `photoRefs` in `manifest.json`; unreferenced objects are pruned when backups older than 1,095 days are deleted. Restore reads both `manifest.photoRefs` and legacy `backups/{id}/photos/`, and deletes derived `attendanceSummaries`. |

Load the scanner, chart, and output libraries when the feature is opened. The camera requires HTTPS in the environment the school uses. Limit import and download size using tests with a student count that represents the school.

### Configuration and secrets

- **Worker secrets** (`.dev.vars` locally, Cloudflare Workers Secrets in production, example in `.dev.vars.example`): `FIREBASE_SERVICE_ACCOUNT_JSON` (contains `project_id`, `client_email`, `private_key`, optional `FIREBASE_PROJECT_ID` fallback), `FIREBASE_WEB_API_KEY`, and `SESSION_SECRET`.
- **R2 and CI/CD configuration** (GitHub repository secrets): `CLOUDFLARE_API_TOKEN`, `R2_ACCOUNT_ID` (also `CLOUDFLARE_ACCOUNT_ID`), `R2_BUCKET_NAME`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. `cloudflare.config.ts` reads `R2_BUCKET_NAME` at build/deploy, with a local fallback for development.
- **Public frontend variables** (`.env.local` / build time, example in `.env.example`): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`.
- Validate every environment variable with a Zod schema at startup or request so a configuration error is detected immediately. Provide a helper script to sync secrets to Cloudflare Workers without storing real values in Git.

### Sign in with username and Google

Admin sets a unique username and the allowed Google email for staff. The username may differ from the email address. One staff profile and one Firebase UID are used for both paths. Admin grants and revokes roles on that profile.

- Username. The Worker normalizes the username and looks up the login account through a private index. The Worker forwards the password check to Firebase Authentication. Rate limiting applies. Failed sign-in messages are the same. Passwords and tokens are not logged.
- Google. The browser uses Firebase Auth to sign in with Google. The Worker checks the token, verified email, and the email allowed by admin before granting access. Linking to an existing account keeps the same UID.
- First-admin setup runs only while the staff collection is empty, then locks.

Sessions use the `prima_session` cookie and a CSRF token on operations that change data.

### Data model

| Firestore path                                                          | Contents                                                                                                                                                                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings/school` and `settings/bootstrap`                              | School configuration and the first-admin setup lock.                                                                                                                                              |
| `schoolDays/{date}`                                                     | Calendar exceptions per date (`type`: `holiday`/`open`, `kind`: `national`/`joint_leave`/`regional`/`school`, `source`: `manual`/`kalender`, `groupId`, `name`). Legacy docs remain readable.     |
| `staff/{uid}`, `staffUsernames/{username}`, `staffGoogleEmails/{email}` | Active status, permissions, allowed Google email, and private username and email indexes.                                                                                                         |
| `classes/{id}` and `classAssignments/{id}`                              | Classes per school year, plus the homeroom teacher UID and assignment period.                                                                                                                     |
| `students/{id}` and `studentNisns/{nisn}`                               | Student data, optional `photoUpdatedAt`, and a unique NISN index. Registration and index changes happen in a transaction. Photo files live in R2 `students/`.                                     |
| `attendanceDays/{date}/entries/{studentId}`                             | One record per day. Stores time, status, source, actor, class at recording time, optional `reason`, `serverReceivedAt`, and `timeSource` (`"server"` or `"device"`).                              |
| `attendanceDays/{date}/entries/{studentId}/changes/{id}`                | Correction, absence creation (`before.status: null`), and arrival-override audit history with actor, reason, and change snapshots.                                                                |
| `attendanceSummaries/{date}`                                            | Derived per-class status counts and 10-minute arrival buckets (school-wide and per class) shared by `/api/dashboard` and `/api/reports/attendance`. Excluded from backups and deleted on restore. |

Store a class change without changing the class on older records. If the threshold time changes, earlier records keep their original status. Store Firebase credentials for the Worker as secrets. Firestore Security Rules close direct browser data paths. The Worker service account receives only the permissions each operation needs.

A student who transfers or graduates is deactivated. Attendance history stays intact. Permanent delete is allowed only when the student has never had an attendance record (D-32).

### API routes

| Route                                                                                                 | Function                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/health`                                                                                     | Worker status and configuration readiness.                                                                                                 |
| `GET /api/auth/setup-status`, `POST /api/auth/setup`                                                  | Status and creation of the first admin.                                                                                                    |
| `POST /api/auth/username`, `POST /api/auth/google`, `POST /api/auth/logout`                           | Start or end a staff session.                                                                                                              |
| `GET /api/me`                                                                                         | Fetch the active staff profile, capabilities, and homeroom assignment.                                                                     |
| `GET /api/dashboard`                                                                                  | Fetch role-scoped daily overview, class breakdown, 30-school-day trend (closed days omitted), and 10-minute arrival buckets (`?classId=`). |
| `GET /api/admin/settings`, `PUT /api/admin/settings`                                                  | Read and save school settings (clears summary cache).                                                                                      |
| `GET/POST /api/admin/holidays`, `POST /api/admin/holidays/import`, `DELETE /api/admin/holidays/:date` | Manage calendar ranges, preview/import national holidays (preserving `adminModified`), and delete single or grouped dates (`?group=true`). |
| `GET/POST /api/admin/staff`, `PATCH/api/admin/staff/:uid`                                             | Manage staff accounts.                                                                                                                     |
| `PUT /api/admin/assets/school/:filename`                                                              | Admin uploads a school logo.                                                                                                               |
| `GET /api/assets/school/:filename`                                                                    | Read a cached school logo.                                                                                                                 |
| `GET/POST /api/admin/backups`, `GET /api/admin/backups/:backupId/:filename`                           | Admin lists, creates, and downloads backups.                                                                                               |
| `GET /api/admin/backups/:backupId/restore-preview`, `POST /api/admin/backups/:backupId/restore`       | Admin preview and restore of a stored backup (clears `attendanceSummaries`).                                                               |
| `GET/POST /api/classes`, `PATCH/DELETE /api/classes/:id`                                              | Manage classes for the active school year.                                                                                                 |
| `GET/POST /api/students`, `PATCH/DELETE /api/students/:id`, `POST /api/students/move`                 | Manage student data and bulk class moves.                                                                                                  |
| `POST /api/students/photos/match`                                                                     | TU and admin batch-match up to 200 NISN filenames against students before bulk upload.                                                     |
| `PUT/DELETE /api/students/:id/photo`, `GET /api/assets/students/:studentId`                           | TU and admin upload or remove a photo (also stored in `backups/photo-store/`). Any signed-in staff may view it.                            |
| `POST /api/students/imports/preview`, `POST /api/students/imports/:id/commit`                         | Check the file, show per-row results, and save the import.                                                                                 |
| `GET /api/attendance/today`                                                                           | School-day context, aggregation counts (`present`, `late`), and latest 20 arrivals.                                                        |
| `GET /api/attendance/roster`                                                                          | Minimal active-student roster and server clock for local-first scanning (`duty_teacher` and `admin` only).                                 |
| `POST /api/attendance/scans`                                                                          | Record attendance from an NISN, override ABS-32 absence, or return the previous result.                                                    |
| `POST /api/attendance/scans/batch`                                                                    | Batch-sync up to 25 queued offline scans/manual entries with corrected device timestamps.                                                  |
| `POST /api/attendance/manual`                                                                         | Record attendance from an NISN and a reason.                                                                                               |
| `GET /api/attendance`, `PATCH /api/attendance/:date/:studentId`                                       | View and correct existing records according to access scope.                                                                               |
| `POST /api/attendance/:date/:studentId/absence`, `POST /api/attendance/:date/absences`                | Record single or bulk Izin, Sakit, or Alfa for unrecorded students on effective non-future school days (D-82).                             |
| `GET /api/reports/attendance`                                                                         | Fetch recap by date or date range and class filter from shared summaries, returning `closedDays`.                                          |
| `POST /api/exports`                                                                                   | Archive a downloaded file to `exports/` after staff download.                                                                              |

## Import, export, and backup

- Excel. TU downloads a template with `No.` in column A (`ROW()-1` formula) and the NISN column as text. The app shows a preview of valid rows, duplicate NISN, unknown class, and data that needs correction. If the NISN is already registered, TU sees the difference and chooses update or skip before save (D-21). The Worker checks again before saving. Recap export uses the date range and class filter, adds `No.` in column A (`ROW()-6` formula, `Jumlah` col A blank) and optional closed-day note, and downloads every filtered result.
- PDF is available for daily recap, date-range recap, class report, and student and class lists. PDFs retain the ABS-31 white palette (`#0f62fe`, `#161616`, `#525252`, `#e0e0e0`, `#f4f4f4`, unchanged by ABS-33 per D-87) and embed static IBM Plex Sans TTF fonts (`public/fonts/ibm-plex-sans-{regular,semibold}.ttf`, falling back safely to `helvetica` when unavailable). Show the landscape logo, report title, scope (including closed-day note on recap), right-aligned `No.` column (and right-aligned numeric recap columns), and creation time. For long tables, repeat the column titles on every page. TU exports operational data and reports, the headmaster exports recap, and the homeroom teacher exports the assigned class report for dates the assignment covers (D-24), including a date range that overlaps that period. School-wide roles are unchanged. The same date check applies when those class files are archived.
- Bulk student photos. TU and admin open "Unggah foto sekaligus" from `/students`, choose photo files, a folder, or a `.zip` archive (extracted lazily via `fflate`), preview NISN matches via `POST /api/students/photos/match`, resize upright via EXIF orientation (≤600×800 JPEG), upload with 3-way concurrency and retry, and download an Excel report of skipped files.
- JPG is a one-date recap flyer in the **Matriks Dua Zona** (Option C, D-86) layout (`1080×1350`, expanding height automatically when more than 24 classes are shown): white background, IBM Plex Sans preloaded before drawing, PRIMA landscape logo with weekday date and WIB/WITA/WIT timestamp, large arrival percentage next to a 2×3 status matrix, full-width proportional status bar, and thin-ruled class table (1 column up to 16 classes, 2 columns with grade-break dividers above 16 classes) or single-class status breakdown. Files stay below 1 MB (quality `0.88`, retry `0.80`). **Per class** shows the selected class recap. **All classes** includes the school total and a summary of each class for the same date. The flyer does not include student names or NISN. On closed days, `"Unduh flyer"` is disabled with a plain Indonesian reason and `downloadFlyerJpg` rejects generation. TU, the headmaster, and admin can create an all-classes flyer. The homeroom teacher can create a flyer for an assigned class.
- Use the same recap data for the table, PDF, and flyer so the counts match. Present and Late are two non-overlapping counts. Total arrivals add them. The no-record count is distinct from Absent. Closed days and future dates never add students to Alfa or no-record counts.
- Backup. Admin opens Administration, Data backup tab. The system creates a backup on the last day of each month. Admin can create a backup now and download files. Student photos are deduplicated in `backups/photo-store/` and referenced via `manifest.photoRefs`; pruning deletes unreferenced photo objects older than 1,095 days. If a student record has `photoUpdatedAt` but the photo file was not copied, the backup snapshot clears that timestamp and does not change the live record. Admin can restore a stored backup (both `manifest.photoRefs` and legacy `backups/{id}/photos/`). Restore first creates a safety backup, shows a summary, and requires the current school name. If a referenced backup photo cannot be read, restore stops before school data changes. Restore replaces settings, staff, classes, students, attendance, and student photos. If a later step fails, school data is returned from the safety backup when that rollback succeeds; otherwise the message names that safety backup. CSV files are not a restore source.

## First-version acceptance criteria

- The duty teacher can scan a card in the browser from a laptop webcam and a phone camera. The result includes name, class, time, and status. Test camera permission, device selection, and camera release when closing the scanner.
- The duty teacher can enter an NISN manually with a stored reason. The API rejects an empty reason and a request from staff without duty-teacher permission.
- A concurrent scan and manual entry for the same NISN produce one record on the same school day.
- School time and time zone produce the correct date and status, including around a day change.
- Allowed username and Google sign-in open the same staff profile. Google without permission and an inactive staff account cannot open data.
- A homeroom teacher can open and correct records only according to assignment. Correction stores the reason and actor.
- The Excel template keeps a leading zero on NISN. Per-row errors are visible before TU saves.
- Filter and sort apply to the full accessible list. The same row can be found after the user changes pages.
- A daily recap JPG flyer can be created for one class or all classes according to permission. Totals and class details match the recap for the selected date. Test that every class is visible and that names and NISN do not appear on the flyer.
- Each report and operational PDF includes every result according to filter and access. Tables stay readable when the PDF is opened and printed.
- Admin can create a backup, see the backup list, and download files. The monthly backup runs. Backups older than 3 years are deleted.
- Admin can restore a stored backup after a safety backup and by typing the school name. TU and admin can upload a student photo (single or bulk by NISN). QR cards stay generated in the browser.

The user confirmed the laptop and phone camera field test and the school print check already worked. See the [task list](../agent/TASKS.md).

References: [Hono.js on Cloudflare Workers](https://hono.dev/docs/getting-started/cloudflare-workers), [Workers and static assets](https://developers.cloudflare.com/workers/static-assets/), [Firestore REST](https://firebase.google.com/docs/firestore/use-rest-api), [Firebase Auth and Google](https://firebase.google.com/docs/auth/web/google-signin), [TanStack Table](https://tanstack.com/table), and [browser camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
