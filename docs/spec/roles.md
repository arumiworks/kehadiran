# Roles and access

PRIMA Absensi serves one school (SMP Negeri 1 Dawe Kudus) with **seven staff roles** (`src/shared/domain.ts`, `D-02`, `D-103`, `D-113`). Students have no accounts, no portal, and do not open the app (`D-102`). There is no station/kiosk account (`D-104`) and no basic role for unassigned teachers (`D-103`).

## Staff roles

- **`admin` (`Admin`):** Manages staff accounts (optional `nip`), roles, homeroom assignments, school settings, `privacyNoticeText`, school years, weekly/special schedules, today's arrival-hour override, school calendar, announcements, subjects, class schedules, WhatsApp settings/holds (off in production per `D-126`), activity and attachment logs, backups, restore, students, classes, leaves/Dispensasi, scanning, attendance corrections, and all exports.
- **`headmaster` (`Kepala Sekolah`):** Read-only school-wide view of attendance, leaves/Dispensasi (with logged attachment access), recap, semester report card, student history, and class schedules. Downloads Excel, recap PDF, class report PDF, student history PDF, and JPG flyer.
- **`vice_headmaster` (`Wakasek`):** Identical read-only school-wide view and export rights to `headmaster` (`D-103`).
- **`counselor` (`Guru BK`):** School-wide view of attendance, recaps, semester report card, student history, class schedules, and exports. Creates, verifies, updates, and cancels leaves/Dispensasi including grade-wide bulk Dispensasi; corrects attendance (`present`, `late`, `absent`) and records `absent` (`Alfa`) for unrecorded students; resolves `flaggedScans`. Cannot scan QR, edit students/classes, manage settings/calendar, or run backup/restore (`D-113`).
- **`tu` (`Tata Usaha (TU)`):** Manages students (including optional parent contact/address fields and `activePeriods`), classes, single and bulk student photos, formula-safe XLSX diff import, and student/class PDF lists. Views school-wide attendance, recap, semester report card, student history, and class schedules; downloads Excel, PDF, and JPG flyer. Cannot correct attendance or open `/leaves`.
- **`duty_teacher` (`Guru Piket`):** Scans QR codes, enters NISN manually with D-120 reason, cancels their own manual arrival today, overrides today's arrival hours with a required reason (today only, `D-112`), manages today's WhatsApp absent-notice holds (`D-106`), and reads `/schedules`. On `/` (`Home`), users holding `duty_teacher` alongside other roles prioritize Scan QR (`D-42`).
- **`homeroom_teacher` (`Wali Kelas`):** Views, corrects, and records `absent` (`Alfa`) for assigned classes only; manages leaves/Dispensasi for assigned classes (no grade-wide bulk Dispensasi); views/downloads class report PDF, student history PDF, semester recap, and JPG flyer for assigned classes; reads `/schedules`.

## Capability groups (`ROLE_CAPABILITY_GROUPS`)

- `scan`: `admin`, `duty_teacher`
- `overrideTodaySchedule`: `admin`, `duty_teacher`
- `manageWaHolds`: `admin`, `duty_teacher`
- `viewAttendance` / `viewReports`: `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor`, `homeroom_teacher`
- `viewAttendanceSchoolWide` / `viewReportsSchoolWide`: `admin`, `tu`, `headmaster`, `vice_headmaster`, `counselor`
- `correctAttendance`: `admin`, `counselor`, `homeroom_teacher`
- `correctAttendanceSchoolWide`: `admin`, `counselor`
- `viewLeaves`: `admin`, `counselor`, `homeroom_teacher`, `headmaster`, `vice_headmaster`
- `verifyLeave`: `admin`, `counselor`, `homeroom_teacher`
- `verifyLeaveSchoolWide`: `admin`, `counselor`
- `manageStudents`: `admin`, `tu`
- `manageAdmin` / `restoreBackup`: `admin`
- Class schedule viewing (`/schedules`): all 7 signed-in roles (`D-117`).

## Homeroom scope and multi-role accounts

- Staff may hold multiple roles on one profile and one Firebase UID (`D-24`).
- Homeroom visibility follows `classAssignments/{id}` (`staffUid`, `classId`, `academicYear`, `startDate`, `endDate`, `active`).
- An active homeroom teacher sees full history of their assigned class in the active school year and can correct/verify leaves inside that class.
- A former homeroom teacher sees history only during `[startDate, endDate]` and cannot correct attendance or modify leaves after the assignment ends (`D-24`, `D-48`).
- The same assignment-period check governs class exports and R2 `exports/` archiving.

## Authentication and server enforcement

- First admin bootstrap runs once through `GET /api/auth/setup-status` and `POST /api/auth/setup`, locking atomically (`D-27`).
- Username login normalizes the username, reads private index `staffUsernames/{username}`, verifies the password through Firebase Identity Toolkit, and enforces rate limiting with uniform error text (`D-04`).
- Google login verifies the Firebase ID token server-side, requires `emailVerified`, checks `staffGoogleEmails/{email}`, and matches `allowedGoogleEmail` on the active staff profile (`D-04`).
- Sessions use encrypted cookies via `jose`: `prima_session` (`HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`) and `prima_csrf`. Mutating staff routes verify same-origin and `x-csrf-token`.
- The Worker checks permissions from the active Firestore staff profile on every request (reads, writes, downloads, and exports). UI menus hide routes a role cannot open instead of disabling them.
