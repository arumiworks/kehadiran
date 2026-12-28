# Spensada adaptation gap map

This map compares [`arumiforge/spensada` `docs/`](https://github.com/arumiforge/spensada/tree/main/docs) with the live PRIMA Absensi product. Labels follow the [adaptation index](README.md).

The live app still follows D-01 through D-95. A `TARGET` or `CONFLICT` row is a documentation candidate, not a shipped change.

## Product shape

| Topic    | Spensada                                                                 | PRIMA Absensi now                                             | Label     | Notes                                                           |
| -------- | ------------------------------------------------------------------------ | ------------------------------------------------------------- | --------- | --------------------------------------------------------------- |
| School   | One junior high school; admin fills official name, address, and logo     | One school, SMP Negeri 1 Dawe Kudus; admin settings and logos | `SHIPPED` | Keep official logos.                                            |
| Main job | Daily in and out attendance from OSIS QR cards                           | Arrival scan from NISN QR                                     | `TARGET`  | Checkout scan is selected (D-97).                               |
| Students | Student accounts, portal, leave requests                                 | Students have no accounts (D-02)                              | `SHIPPED` | D-102 keeps no student accounts. Staff record and verify leave. |
| Parents  | WhatsApp recipients, not app users                                       | No parent channel                                             | `TARGET`  | Gateway choice is still open (W-18).                            |
| Public   | Announcements, school info, aggregate counts                             | No public attendance page                                     | `TARGET`  | Public pages must not show names, NISN, or photos.              |
| Releases | R1 core, R2 WhatsApp and extra exports, R3 schedule, public pages, cards | Arrival product already shipped                               | `TARGET`  | Rewrite the release split for this repo in batch 5.             |

## Stack and hosting

| Topic            | Spensada                                      | PRIMA Absensi now                          | Label     | Notes                                                 |
| ---------------- | --------------------------------------------- | ------------------------------------------ | --------- | ----------------------------------------------------- |
| Runtime          | CodeIgniter 4, PHP 8.3, MySQL 8.4             | Hono on Cloudflare Workers, Firestore REST | `SKIP`    | D-07, D-15.                                           |
| Frontend         | Server-rendered HTML, Vanilla JS, Bootstrap 5 | React 19, Vite, shadcn/studio              | `SKIP`    | D-16, D-87.                                           |
| Hosting          | Windows, Laragon, Nginx, Task Scheduler       | Cloudflare Workers, GitHub Actions         | `SKIP`    | Keep `docs/deployment.md`.                            |
| Sessions         | CI4 file sessions, bcrypt passwords           | Firebase Auth, `jose` cookies              | `SKIP`    | Keep current sign-in.                                 |
| Files            | `writable/` outside `public/`                 | Private R2 via the Worker                  | `SKIP`    | Map later uploads to R2 prefixes.                     |
| QR reader        | zxing-wasm                                    | `barcode-detector` with zxing-wasm         | `SHIPPED` | Keep the current reader.                              |
| Local-first scan | IndexedDB queue, clock offset, later sync     | IndexedDB queue, batch sync, review list   | `SHIPPED` | Reuse this path for checkout if checkout is approved. |
| Jobs             | Minute and daily `spark` cron                 | Daily summary cron, monthly backup cron    | `SHIPPED` | Add Workers cron only after a rule needs it.          |
| Tests and CI     | PHPUnit, no automatic CI                      | Vitest, `pnpm verify`, GitHub Actions      | `SKIP`    | Keep current verify and deploy.                       |

## Attendance rules

| Topic                   | Spensada                                                             | PRIMA Absensi now                                                       | Label      | Conflict                                                   |
| ----------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------- | ---------------------------------------------------------- |
| One arrival per day     | First in-scan wins; later in-scans stored as duplicates              | One record per student per day (D-01)                                   | `CONFLICT` | Checkout needs a second event, or a wider daily record.    |
| Present and Late        | Arrival at or before late limit is Present                           | Same threshold rule (D-23)                                              | `SHIPPED`  | Keep unless weekly hours replace the single threshold.     |
| Checkout                | Out-scan in a leave window; early leave is an event                  | No checkout                                                             | `TARGET`   | Needs a D-01 replacement proposal.                         |
| Time windows            | Open in, start, late tolerance, close in, open out, leave, close out | One late threshold (D-03)                                               | `TARGET`   | Weekly pattern plus special days.                          |
| After in-session closes | Scanner rejects late arrival; student becomes Alfa                   | Scan still records arrival; unrecorded stays unrecorded until staff act | `CONFLICT` | D-01, D-82.                                                |
| Automatic Alfa          | After in-session close, if no approved leave and no arrival          | `"Belum ada catatan"` never becomes Alfa automatically (D-82)           | `CONFLICT` | Selected in D-97. Needs owner approval.                    |
| Unrecorded vs Alfa      | Temporary "belum hadir", then Alfa                                   | Unrecorded stays separate from Alfa (D-50, D-82)                        | `CONFLICT` | Recap counts will change if Alfa becomes automatic.        |
| Dispensasi              | Sixth daily status; not an absence                                   | Present, Late, Izin, Sakit, Alfa, unrecorded                            | `TARGET`   | Recap, flyer, and D-50 need a proposal.                    |
| Leave wins over arrival | Approved Izin, Sakit, or Dispensasi beats a scan                     | A later scan overrides an absence with no arrival time                  | `CONFLICT` | Current override rule is the opposite of Spensada.         |
| Manual reason           | Reason list plus note                                                | Free text 3 to 300 characters, no chips (D-35)                          | `CONFLICT` | Keep D-35 unless the owner replaces it.                    |
| Correction              | Homeroom, duty teacher, BK, admin; can delete a correction           | Active homeroom teacher and admin (D-48, D-49)                          | `OPEN`     | D-103 added counselor teacher. Write rights wait for W-33. |
| Backdate limit          | Today plus 7 previous calendar days; admin unlimited                 | No automatic lock (D-22)                                                | `OPEN`     | Not selected in W-12.                                      |
| Emergency mode          | Duty teacher or admin; class roll-call; no Alfa while active         | Not present                                                             | `OPEN`     | Not selected in W-12.                                      |
| Holiday scan            | Rejected                                                             | Rejected (D-23, D-74)                                                   | `SHIPPED`  | Richer holidays may add grade or class scope.              |
| Closed days             | No Alfa                                                              | Closed days skip Alfa and unrecorded (D-74)                             | `SHIPPED`  | Keep this safety rule.                                     |

## Calendar and hours

| Topic                  | Spensada                                        | PRIMA Absensi now                                  | Label     | Notes                                               |
| ---------------------- | ----------------------------------------------- | -------------------------------------------------- | --------- | --------------------------------------------------- |
| Weekly pattern         | Monday to Saturday by default; admin can change | Calendar exceptions on top of ordinary school days | `TARGET`  | Selected in D-97.                                   |
| National holidays      | School calendar                                 | Import from `arumiworks/kalender` (D-74)           | `SHIPPED` | Keep the import.                                    |
| Grade or class holiday | Holiday can apply to one grade or class         | School-wide closed days                            | `TARGET`  | Selected as richer calendar.                        |
| Special schedule       | Date or range overrides weekly hours            | Not present                                        | `TARGET`  | Example: Ramadan hours.                             |
| Change today's hours   | Admin or duty teacher, with a reason            | Not present                                        | `TARGET`  | Who may change today's hours is still W-24.         |
| Replacement school day | Special schedule can open a Sunday              | Admin can mark a day open                          | `SHIPPED` | Current `"Tetap masuk"` already opens a closed day. |

## Roles and accounts

| Topic           | Spensada                                                    | PRIMA Absensi now                                    | Label     | Notes                                                                                          |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| Staff roles     | Admin, staff, homeroom, duty teacher, BK, leadership        | Admin, TU, duty teacher, homeroom, headmaster (D-02) | `TARGET`  | D-103 adds counselor teacher and vice headmaster. Live roles stay until a later approved plan. |
| All teachers    | Every teacher gets a staff account and sees counts          | Five roles only                                      | `OPEN`    | D-103 does not add a basic staff role for every teacher.                                       |
| Station account | One kiosk account per laptop; admin does not open the kiosk | Duty teacher or admin scans (D-47)                   | `SHIPPED` | D-104 keeps duty-teacher or admin scan.                                                        |
| Student account | NISN login, first-password slip                             | No student accounts (D-02)                           | `SHIPPED` | D-102 keeps no student accounts.                                                               |
| Google sign-in  | Username only                                               | Username or allowed Google email (D-04)              | `SHIPPED` | Keep Google sign-in.                                                                           |
| First admin     | CLI command                                                 | `/api/auth/setup` (D-27)                             | `SHIPPED` | Keep the web setup.                                                                            |
| Homeroom scope  | One homeroom teacher per class; rights follow assignment    | Same idea (D-24, D-48)                               | `SHIPPED` | Keep assignment periods.                                                                       |

## Master data, photos, import

| Topic                   | Spensada                                                                                | PRIMA Absensi now                                      | Label     | Notes                                                    |
| ----------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------- | -------------------------------------------------------- |
| Student fields          | NISN, name, class, optional NIS, sex, birth date, address, parent name, parent WhatsApp | NISN, NIS, name, class, sex, birth date, active (D-30) | `TARGET`  | WhatsApp needs a parent number. Address is optional.     |
| Extra attributes        | Admin-defined fields                                                                    | Not present                                            | `OPEN`    | Not required for the selected topics.                    |
| Class placement history | Placement rows with start and end dates                                                 | Class stored on the attendance record (D-33)           | `SHIPPED` | Current history rule is enough unless reports need more. |
| Import                  | XLSX or CSV; existing NISN skipped                                                      | XLSX with existing-NISN diff preview (D-21)            | `SHIPPED` | Keep the preview. CSV is optional later.                 |
| Photos                  | Single and bulk by NISN filename                                                        | Single and bulk, including `.zip` (D-60, D-76)         | `SHIPPED` | Keep current photo flow.                                 |
| Active periods          | Start and end dates; reactivation allowed                                               | Deactivate; delete only if never recorded (D-32)       | `SHIPPED` | Revisit only if automatic Alfa needs start dates.        |

## Leave, sick, and attachments

| Topic                       | Spensada                                      | PRIMA Absensi now                                     | Label     | Notes                                                             |
| --------------------------- | --------------------------------------------- | ----------------------------------------------------- | --------- | ----------------------------------------------------------------- |
| Staff records Izin or Sakit | Direct input, already approved                | Homeroom and admin record Izin, Sakit, or Alfa (D-82) | `SHIPPED` | Keep staff recording.                                             |
| Student request             | Student submits; staff verify                 | Not present                                           | `SKIP`    | D-102 keeps no student accounts. Requests arrive outside the app. |
| Verification                | Pending, approved, rejected, cancelled        | Staff entry is the record                             | `TARGET`  | Selected in D-97. Staff verify paper or chat requests.            |
| Attachments                 | Up to 3 private files; staff opens are logged | Not present                                           | `TARGET`  | Store in private R2. Sick notes are health data.                  |
| Date range                  | One date or a range of school days            | One date per absence record                           | `TARGET`  | Needed for multi-day sick leave.                                  |
| Dispensasi bulk             | Whole class or grade                          | Bulk Izin, Sakit, Alfa for unrecorded students        | `TARGET`  | Reuse bulk UI later.                                              |

## Reports, flyer, cards

| Topic              | Spensada                                     | PRIMA Absensi now                                 | Label      | Notes                                                                   |
| ------------------ | -------------------------------------------- | ------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| Recap              | Per class, all classes, semester report card | Date or range recap, class report                 | `SHIPPED`  | Add Dispensasi and checkout counts only after those rules are approved. |
| Attendance percent | (Present + Late + Dispensasi) / school days  | Arrival counts; unrecorded separate (D-50)        | `CONFLICT` | Formula waits on Dispensasi and automatic Alfa.                         |
| Excel, PDF, flyer  | XLSX, CSV, PDF; PNG flyer with counts only   | Excel, PDF, Option C JPG flyer (D-10, D-51, D-86) | `SHIPPED`  | Keep current files. CSV is optional.                                    |
| Flyer names        | Counts only                                  | Counts only, no names or NISN (D-10)              | `SHIPPED`  | Keep this privacy rule.                                                 |
| QR cards           | R3 reprint of OSIS layout                    | Browser A4 PDF and PNG/ZIP (D-31)                 | `SHIPPED`  | Card redesign was not selected.                                         |
| Row numbers        | Not a Spensada rule                          | `No.` on tables, Excel, and PDF (D-78)            | `SHIPPED`  | Keep.                                                                   |

## WhatsApp, public pages, schedules

| Topic                     | Spensada                                               | PRIMA Absensi now           | Label    | Notes                                                              |
| ------------------------- | ------------------------------------------------------ | --------------------------- | -------- | ------------------------------------------------------------------ |
| WhatsApp                  | Third-party gateway; default in-scan notice            | Not present                 | `TARGET` | Workers can call an HTTPS gateway. Do not build a WhatsApp engine. |
| Notice types              | In, out, late, absent, no checkout, leave, early leave | Not present                 | `TARGET` | Default in Spensada is in-scan only.                               |
| Safety for absent notices | Delay, all stations synced, 50% arrival floor          | Daily summary cron at 17:00 | `TARGET` | Automatic Alfa and sync state must exist first.                    |
| Class schedule            | Information only; does not change attendance           | Not present                 | `TARGET` | Selected with public pages.                                        |
| Announcements             | Public or student audience                             | Not present                 | `TARGET` | D-102 keeps no student accounts, so there is no student audience.  |
| Public recap              | Counts per class, no personal data                     | Not present                 | `TARGET` | Keep names and NISN off the public page.                           |

## Security and privacy

| Topic            | Spensada                                   | PRIMA Absensi now                                     | Label      | Notes                                                 |
| ---------------- | ------------------------------------------ | ----------------------------------------------------- | ---------- | ----------------------------------------------------- |
| HTTPS            | Required for camera                        | Workers HTTPS                                         | `SHIPPED`  | Keep.                                                 |
| Permission check | Server checks every request                | Worker checks every operation                         | `SHIPPED`  | Keep.                                                 |
| Login throttle   | 5 fails / 15 min; 20 / 24 h; IP cap        | Username login is rate limited                        | `SHIPPED`  | Compare exact limits in batch 4.                      |
| CSRF             | Cookie token                               | `prima_csrf`                                          | `SHIPPED`  | Keep.                                                 |
| Upload limits    | 10 MB photos and letters; 5 MB import      | Logo <= 2 MB; photo flow has its own resize           | `OPEN`     | Set limits in batch 4.                                |
| Personal data    | Child data; sick notes are health data     | Photos in private R2; fictional data in development   | `SHIPPED`  | Attachments and WhatsApp numbers raise the same duty. |
| Retention        | No delete until school policy exists       | Keep records at least 3 years (D-25)                  | `CONFLICT` | Keep D-25 unless the owner replaces it.               |
| Activity log     | Admin activity log, including letter opens | Attendance `changes` audit                            | `TARGET`   | Letter-open logging belongs with attachments.         |
| Live data        | Fake data until go-live                    | Never use production data in development (D-65, D-72) | `SHIPPED`  | Keep.                                                 |

## Already stronger here

These shipped items should stay, even if Spensada describes a weaker or different path:

- Local-first arrival scan with review of rejected items (D-75).
- Existing-NISN import preview (D-21).
- National holiday import and closed-day handling (D-74).
- Deduplicated photo backup and admin restore (D-55, D-59, D-76).
- Dashboard charts from real records (D-79).
- Google sign-in beside username (D-04).
- Docs-only CI skip, SHA-pinned Actions, and production health check (D-88 to D-90).

## Recommended documentation order

1. Student accounts, roles, and station accounts are closed (D-102 through D-104).
2. Product overview and roles are written in batch 2.
3. Answer remaining rule questions, then write business rules for the selected topics, with explicit D-xx replacement proposals.
4. Write Firestore, R2, Hono, security, and report docs for those rules.
5. Write feature plans. Only then start implementation.
