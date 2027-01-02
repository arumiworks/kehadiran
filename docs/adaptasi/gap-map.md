# Spensada adaptation gap map

This map compares [`arumiforge/spensada` `docs/`](https://github.com/arumiforge/spensada/tree/main/docs) with the live PRIMA Absensi product after all adaptation interviews (`W-12` through `W-33`) closed in decisions `D-96` through `D-122`. Labels follow the [adaptation index](README.md).

`ADP-P1` through `ADP-P7` are in production (PRs #58 to #64, D-123), so `TARGET` and `APPROVED` rows now describe shipped behavior. WhatsApp parent notices are built but switched off in production until the owner enables them (D-126). The live app follows `D-01` through `D-95` only where a later decision did not replace them (see [Decisions](../agent/DECISIONS.md)).

## Product shape

| Topic    | Spensada                                                                 | PRIMA Absensi now                                             | Label      | Resolution                                                              |
| -------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| School   | One junior high school; admin fills official name, address, and logo     | One school, SMP Negeri 1 Dawe Kudus; admin settings and logos | `SHIPPED`  | Keep official logos.                                                    |
| Main job | Daily in and out attendance from OSIS QR cards                           | Arrival scan from NISN QR (D-01)                              | `SHIPPED`  | D-105 keeps arrival-only attendance; checkout scan dropped.             |
| Students | Student accounts, portal, leave requests                                 | Students have no accounts (D-02)                              | `SHIPPED`  | D-102 keeps no student accounts. Staff record and verify leave.         |
| Parents  | WhatsApp recipients, not app users                                       | No parent channel                                             | `APPROVED` | D-106 adopts Fonnte HTTPS outbox with owner-accepted risk & safeguards. |
| Public   | Announcements, school info, aggregate counts, schedules                  | No public attendance page                                     | `APPROVED` | D-116 & D-117 approve public info, announcements, counts, & schedules.  |
| Releases | R1 core, R2 WhatsApp and extra exports, R3 schedule, public pages, cards | Arrival product already shipped                               | `APPROVED` | Rewritten as 7 Workers implementation phases in `implementation-plan`.  |

## Stack and hosting

| Topic            | Spensada                                      | PRIMA Absensi now                          | Label     | Notes                                                  |
| ---------------- | --------------------------------------------- | ------------------------------------------ | --------- | ------------------------------------------------------ |
| Runtime          | CodeIgniter 4, PHP 8.3, MySQL 8.4             | Hono on Cloudflare Workers, Firestore REST | `SKIP`    | D-07, D-15.                                            |
| Frontend         | Server-rendered HTML, Vanilla JS, Bootstrap 5 | React 19, Vite, shadcn/studio              | `SKIP`    | D-16, D-87.                                            |
| Hosting          | Windows, Laragon, Nginx, Task Scheduler       | Cloudflare Workers, GitHub Actions         | `SKIP`    | Keep `docs/deployment.md`.                             |
| Sessions         | CI4 file sessions, bcrypt passwords           | Firebase Auth, `jose` cookies              | `SKIP`    | Keep current sign-in.                                  |
| Files            | `writable/` outside `public/`                 | Private R2 via the Worker                  | `SKIP`    | Add `leave-attachments/` prefix in private R2 (D-119). |
| QR reader        | zxing-wasm                                    | `barcode-detector` with zxing-wasm         | `SHIPPED` | Keep the current reader.                               |
| Local-first scan | IndexedDB queue, clock offset, later sync     | IndexedDB queue, batch sync, review list   | `SHIPPED` | Extend with arrival-window checks and drift flags.     |
| Jobs             | Minute and daily `spark` cron                 | Daily summary cron, monthly backup cron    | `SHIPPED` | Add Workers cron triggers for auto-Alfa & WA outbox.   |
| Tests and CI     | PHPUnit, no automatic CI                      | Vitest, `pnpm verify`, GitHub Actions      | `SKIP`    | Keep current verify and deploy.                        |

## Attendance rules

| Topic                   | Spensada                                                             | PRIMA Absensi now                                                       | Label      | Resolution                                                              |
| ----------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| One arrival per day     | First in-scan wins; later in-scans stored as duplicates              | One arrival record per student per day (D-01)                           | `SHIPPED`  | D-105 keeps arrival-only; one daily record stays.                       |
| Present and Late        | Arrival at or before late limit is Present                           | Same threshold rule (D-23)                                              | `APPROVED` | Keep on-threshold Present; threshold comes from weekly/special hours.   |
| Checkout                | Out-scan in a leave window; early leave is an event                  | No checkout                                                             | `SKIP`     | Dropped by D-105 (W-17).                                                |
| Time windows            | Open in, start, late tolerance, close in, open out, leave, close out | One late threshold (D-03)                                               | `APPROVED` | D-105 + D-110: arrival-only weekly pattern + special schedules.         |
| After in-session closes | Scanner rejects late arrival; student becomes Alfa                   | Scan still records arrival; unrecorded stays unrecorded until staff act | `APPROVED` | D-107 + D-110: scanner rejects after close; duty teacher uses manual.   |
| Automatic Alfa          | After in-session close, if no approved leave and no arrival          | `"Belum ada catatan"` never becomes Alfa automatically (D-82)           | `APPROVED` | D-107 approves automatic Alfa after session close, never on closed day. |
| Unrecorded vs Alfa      | Temporary "belum hadir", then Alfa                                   | Unrecorded stays separate from Alfa (D-50, D-82)                        | `APPROVED` | D-107: `"Belum hadir"` is temporary before arrival close, then Alfa.    |
| Dispensasi              | Sixth daily status; not an absence                                   | Present, Late, Izin, Sakit, Alfa, unrecorded                            | `APPROVED` | D-109 adds Dispensasi; counts as attendance, excluded from absences.    |
| Leave wins over arrival | Approved Izin, Sakit, or Dispensasi beats a scan                     | A later scan overrides an absence with no arrival time                  | `APPROVED` | D-108 adopts Spensada priority with a staff conflict marker.            |
| Manual/corr. reason     | Reason list plus optional note ("Lainnya" requires note)             | Free text 3 to 300 characters, no chips (D-35, D-49)                    | `APPROVED` | D-120 adopts standardized Spensada reason lists + optional note.        |
| Correction              | Homeroom, duty teacher, BK, admin; can delete a correction           | Active homeroom teacher and admin (D-48, D-49)                          | `APPROVED` | D-113 adds counselor teacher (`Guru BK`) school-wide; deletion audited. |
| Backdate limit          | Today plus 7 previous calendar days; admin unlimited                 | No automatic lock (D-22)                                                | `SKIP`     | D-114 keeps no backdate lock (D-22 stays).                              |
| Emergency mode          | Duty teacher or admin; class roll-call; no Alfa while active         | Not present                                                             | `SKIP`     | D-114 keeps emergency mode out of scope.                                |
| Holiday scan            | Rejected                                                             | Rejected (D-23, D-74)                                                   | `SHIPPED`  | D-111 extends holiday checks to grade and class scope.                  |
| Closed days             | No Alfa                                                              | Closed days skip Alfa and unrecorded (D-74)                             | `SHIPPED`  | Keep safety rule across school, grade, and class holidays.              |

## Calendar and hours

| Topic                  | Spensada                                        | PRIMA Absensi now                                  | Label      | Resolution                                                            |
| ---------------------- | ----------------------------------------------- | -------------------------------------------------- | ---------- | --------------------------------------------------------------------- |
| Weekly pattern         | Monday to Saturday by default; admin can change | Calendar exceptions on top of ordinary school days | `APPROVED` | D-110: versioned weekly arrival-hours pattern (effective-dated).      |
| National holidays      | School calendar                                 | Import from `arumiworks/kalender` (D-74)           | `SHIPPED`  | Keep the import.                                                      |
| Grade or class holiday | Holiday can apply to one grade or class         | School-wide closed days                            | `APPROVED` | D-111 adds grade (7/8/9) and class-scoped holidays.                   |
| Special schedule       | Date or range overrides weekly hours            | Not present                                        | `APPROVED` | D-110 adds school-wide special arrival schedules (e.g., Ramadan).     |
| Change today's hours   | Admin or duty teacher, with a reason            | Not present                                        | `APPROVED` | D-112 allows Admin and Duty Teacher to override today's hours only.   |
| Replacement school day | Special schedule can open a Sunday              | Admin can mark a day open                          | `SHIPPED`  | Keep `"Tetap masuk"` and pair with special arrival hours when needed. |

## Roles and accounts

| Topic           | Spensada                                                    | PRIMA Absensi now                                    | Label      | Resolution                                                         |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------- | ---------- | ------------------------------------------------------------------ |
| Staff roles     | Admin, staff, homeroom, duty teacher, BK, leadership        | Admin, TU, duty teacher, homeroom, headmaster (D-02) | `APPROVED` | D-103 + D-113 add counselor teacher and vice headmaster (7 roles). |
| All teachers    | Every teacher gets a staff account and sees counts          | Five roles only                                      | `SKIP`     | D-103 does not add a basic staff role for every teacher.           |
| Station account | One kiosk account per laptop; admin does not open the kiosk | Duty teacher or admin scans (D-47)                   | `SKIP`     | D-104 keeps duty-teacher or admin scan; no station account.        |
| Student account | NISN login, first-password slip                             | No student accounts (D-02)                           | `SKIP`     | D-102 keeps no student accounts.                                   |
| Google sign-in  | Username only                                               | Username or allowed Google email (D-04)              | `SHIPPED`  | Keep Google sign-in.                                               |
| First admin     | CLI command                                                 | `/api/auth/setup` (D-27)                             | `SHIPPED`  | Keep the web setup.                                                |
| Homeroom scope  | One homeroom teacher per class; rights follow assignment    | Same idea (D-24, D-48)                               | `SHIPPED`  | Keep assignment periods.                                           |

## Master data, photos, import

| Topic                   | Spensada                                                                                | PRIMA Absensi now                                      | Label      | Resolution                                                               |
| ----------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------- | ------------------------------------------------------------------------ |
| Student fields          | NISN, name, class, optional NIS, sex, birth date, address, parent name, parent WhatsApp | NISN, NIS, name, class, sex, birth date, active (D-30) | `APPROVED` | D-115 adds optional `parentWhatsapp`, `parentName`, and `address`.       |
| Extra attributes        | Admin-defined fields                                                                    | Not present                                            | `SKIP`     | Not selected (D-101).                                                    |
| Class placement history | Placement rows with start and end dates                                                 | Class stored on the attendance record (D-33)           | `SHIPPED`  | Keep class-at-recording-time; support semester report-card aggregation.  |
| Import                  | XLSX or CSV; existing NISN skipped                                                      | XLSX with existing-NISN diff preview (D-21)            | `SHIPPED`  | Keep XLSX with diff preview + formula-cell rejection; no CSV (D-121).    |
| Photos                  | Single and bulk by NISN filename                                                        | Single and bulk, including `.zip` (D-60, D-76)         | `SHIPPED`  | Keep current photo flow.                                                 |
| Active periods          | Start and end dates; reactivation allowed                                               | Deactivate; delete only if never recorded (D-32)       | `APPROVED` | Track `activeFrom`/`activeUntil` periods so auto-Alfa skips before join. |

## Leave, sick, and attachments

| Topic                       | Spensada                                      | PRIMA Absensi now                                     | Label      | Resolution                                                             |
| --------------------------- | --------------------------------------------- | ----------------------------------------------------- | ---------- | ---------------------------------------------------------------------- |
| Staff records Izin or Sakit | Direct input, already approved                | Homeroom and admin record Izin, Sakit, or Alfa (D-82) | `APPROVED` | Staff input approves immediately; verification queue for drafts/chat.  |
| Student request             | Student submits; staff verify                 | Not present                                           | `SKIP`     | D-102 keeps no student accounts. Requests arrive outside the app.      |
| Verification                | Pending, approved, rejected, cancelled        | Staff entry is the record                             | `APPROVED` | Support `pending`, `approved`, `rejected`, `cancelled` + change audit. |
| Attachments                 | Up to 3 private files; staff opens are logged | Not present                                           | `APPROVED` | D-119: <=3 files (<=10 MB) in private R2 + append-only open log.       |
| Date range                  | One date or a range of school days            | One date per absence record                           | `APPROVED` | Support single date or range across effective school days.             |
| Dispensasi bulk             | Whole class or grade                          | Bulk Izin, Sakit, Alfa for unrecorded students        | `APPROVED` | Bulk Dispensasi by student selection, class, or grade with group ID.   |

## Reports, flyer, cards

| Topic              | Spensada                                     | PRIMA Absensi now                                 | Label      | Resolution                                                              |
| ------------------ | -------------------------------------------- | ------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| Recap              | Per class, all classes, semester report card | Date or range recap, class report                 | `APPROVED` | Add Dispensasi, semester report-card recap, and student history report. |
| Attendance percent | (Present + Late + Dispensasi) / school days  | Arrival counts; unrecorded separate (D-50)        | `APPROVED` | D-109 adopts `(Present + Late + Dispensasi) / school days` (half-up).   |
| Excel, PDF, flyer  | XLSX, CSV, PDF; PNG flyer with counts only   | Excel, PDF, Option C JPG flyer (D-10, D-51, D-86) | `SHIPPED`  | Keep XLSX, PDF, and Option C JPG flyer; no CSV export (D-121).          |
| Flyer names        | Counts only                                  | Counts only, no names or NISN (D-10)              | `SHIPPED`  | Keep strict privacy rule; add Dispensasi count & not-final notice.      |
| QR cards           | R3 reprint of OSIS layout                    | Browser A4 PDF and PNG/ZIP (D-31)                 | `SHIPPED`  | Card redesign remains out of scope (D-101).                             |
| Row numbers        | Not a Spensada rule                          | `No.` on tables, Excel, and PDF (D-78)            | `SHIPPED`  | Keep automatic `No.` row numbers on all tables, XLSX, and PDFs.         |

## WhatsApp, public pages, schedules

| Topic                     | Spensada                                               | PRIMA Absensi now           | Label      | Resolution                                                                    |
| ------------------------- | ------------------------------------------------------ | --------------------------- | ---------- | ----------------------------------------------------------------------------- |
| WhatsApp                  | Third-party gateway; default in-scan notice            | Not present                 | `APPROVED` | D-106: Fonnte HTTPS adapter via outbox; token in Worker secrets.              |
| Notice types              | In, out, late, absent, no checkout, leave, early leave | Not present                 | `APPROVED` | Arrival-only types (D-105): `scan_masuk`, `terlambat`, `tidak_hadir`, `izin`. |
| Safety for absent notices | Delay, all stations synced, 50% arrival floor          | Daily summary cron at 17:00 | `APPROVED` | Delay (60 min default), sync check, 50% floor, hold/release/cancel UI.        |
| Class schedule            | Information only; does not change attendance           | Not present                 | `APPROVED` | D-117: subjects & class schedules visible on staff and public pages.          |
| Announcements             | Public or student audience                             | Not present                 | `APPROVED` | Public audience only (no student accounts per D-102).                         |
| Public recap              | Counts per class, no personal data                     | Not present                 | `APPROVED` | D-116: today's per-class aggregate counts on public page, zero PII.           |

## Security and privacy

| Topic            | Spensada                                   | PRIMA Absensi now                                     | Label      | Resolution                                                              |
| ---------------- | ------------------------------------------ | ----------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| HTTPS            | Required for camera                        | Workers HTTPS                                         | `SHIPPED`  | Keep.                                                                   |
| Permission check | Server checks every request                | Worker checks every operation                         | `SHIPPED`  | Extend to 7 roles (`roles.md`) and public zero-PII endpoints.           |
| Login throttle   | 5 fails / 15 min; 20 / 24 h; IP cap        | Username login is rate limited                        | `SHIPPED`  | Keep existing throttle and align public endpoint rate limits.           |
| CSRF             | Cookie token                               | `prima_csrf`                                          | `SHIPPED`  | Keep on all mutating staff endpoints.                                   |
| Upload limits    | 10 MB photos and letters; 5 MB import      | Logo <= 2 MB; photo flow has its own resize           | `APPROVED` | D-119: leave attachments <=10 MB, max 3 files, EXIF stripped on images. |
| Personal data    | Child data; sick notes are health data     | Photos in private R2; fictional data in development   | `SHIPPED`  | Extend protections to attachments, parent WA numbers, and exports.      |
| Retention        | No delete until school policy exists       | Keep records at least 3 years (D-25)                  | `APPROVED` | D-118: no auto-delete of school/attendance data until school policy.    |
| Activity log     | Admin activity log, including letter opens | Attendance `changes` audit                            | `APPROVED` | Add append-only `attachmentAccessLogs` and `activityLogs` collections.  |
| Live data        | Fake data until go-live                    | Never use production data in development (D-65, D-72) | `SHIPPED`  | Keep.                                                                   |

## Already stronger here

These shipped items stay as the foundation:

- Local-first arrival scan with review of rejected items (D-75).
- Existing-NISN import preview (D-21).
- National holiday import and closed-day handling (D-74).
- Deduplicated photo backup and admin restore (D-55, D-59, D-76).
- Dashboard charts from real records (D-79).
- Google sign-in beside username (D-04).
- Docs-only CI skip, SHA-pinned Actions, and production health check (D-88 to D-90).
