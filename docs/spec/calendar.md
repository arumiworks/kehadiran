# Calendar and arrival hours

Single arrival window per effective school day (`D-105`, `D-110`, `D-111`, `D-112`), replacing the single global `lateThresholdTime` (`D-03`). All date keys (`YYYY-MM-DD`) and times (`HH:mm`) evaluate in the school time zone (`settings/school.timezone`, default `Asia/Jakarta`).

## Calendar, school days, and active periods (`KAL`)

- **`BR-KAL-01` (Weekly school-day pattern):** Default school days are Monday–Saturday; Sunday is non-school. Admin creates effective-dated versions (`weeklySchedules/{versionId}`, `effectiveFrom`) so changing weekdays or hours never rewrites past dates retroactively.
- **`BR-KAL-02` (Scoped holidays):** Admin marks a single date or range (up to 62 days in `/calendar`) as a holiday with label (`1–100` chars) and scope: `school`, `grade` (`7`, `8`, `9`), or `class` (specific `classId`s). Multiple scoped holidays may coexist on the same date (`?scopedId=` deletes one; `?group=true` deletes a range). National holidays and joint leave pulled from pinned `arumiworks/kalender` (`src/shared/calendar/kalender.json` via `pnpm calendar:pull`, `D-74`) import as `school` scope while preserving `adminModified` and scoped dates.
- **`BR-KAL-03` (Special arrival schedules):** Admin manages school-wide date-range overrides (`specialSchedules/{id}`, e.g., Ramadan or exams) with a complete 4-field arrival window (`BR-JAM-01`) and optional `opensNonSchoolDays`.
- **`BR-KAL-04` (Replacement school days):** Marking a non-school day (such as Sunday) as `"Tetap masuk"` or attaching a special schedule with `opensNonSchoolDays` makes it an effective school day for students not covered by a holiday.
- **`BR-KAL-05` (Effective school day for a student):** Date `T` is an effective school day for student `S` iff: (1) `T` falls inside an active school year/semester range (`schoolYears/{id}`); (2) `T` is a school day under the effective weekly pattern or special/open override; (3) no holiday covers `school`, `S`'s normalized grade (`7`/`8`/`9`), or `S`'s class on `T`; (4) `S` is active on `T` (`BR-KAL-06`) and placed in a class on `T`. Outside effective school days, `S` gets no status and never receives automatic `Alfa`.
- **`BR-KAL-06` (Student active periods):** In code (`src/shared/students.ts`, `src/shared/attendance-status.ts`), student records store `activePeriods: Array<{ startDate: string; endDate: string | null; cancelled?: boolean; reason?: string }>`. Legacy docs without `activePeriods` fall back safely from `active`. Cancelled periods and dates outside `[startDate, endDate]` never receive automatic `Alfa`. Graduated/transferred students are deactivated without deleting history; permanent deletion is allowed only when `lastAttendanceDate` is null (`D-32`).
- **`BR-KAL-07` (Calendar recalculation):** Creating, editing, or deleting a holiday or special schedule invalidates/recalculates derived `attendanceSummaries/{date}` up to today and writes `activityLogs`. Editing weekly patterns applies from `effectiveFrom` onward.

## School years and semesters

- `schoolYears/{id}` stores `name` (e.g., `"2026/2027"`), `startDate`, `endDate`, `oddSemesterStart`, `oddSemesterEnd`, `evenSemesterStart`, `evenSemesterEnd`, and `isActive` (`GET/POST /api/admin/school-years`, `PATCH /api/admin/school-years/:id`, admin only).
- Non-overlapping year ranges and semester containment within `[startDate, endDate]` are validated server-side.
- Classes (`classes/{id}`) belong to an academic year with normalized numeric `grade` (`7`, `8`, `9`, or `null` derived from class name with legacy fallback).

## Arrival hours and session windows (`JAM`)

Implemented in `src/shared/schedule.ts` and `src/worker/lib/school-schedule.ts`. Each non-legacy arrival window defines four fields:

- `openScanTime` (`HH:MM`): earliest time QR scans are accepted.
- `arrivalStartTime` (`HH:MM`): official start of school.
- `lateToleranceMinutes` (integer `0..240`): grace minutes after `arrivalStartTime` (`lateCutoff = arrivalStartTime + lateToleranceMinutes`).
- `closeScanTime` (`HH:MM`): end of QR scan window and trigger boundary for automatic `Alfa`.

Rules:

- **`BR-JAM-01` (Precedence):** For date `T`, resolve strictly as: (1) `todayScheduleOverrides/{today}` (if `T == today`), (2) `specialSchedules` covering `T`, (3) latest `weeklySchedules` with `effectiveFrom <= T`, (4) legacy `settings/school.lateThresholdTime` fallback for pre-migration dates.
- **`BR-JAM-02` (Ordering validation):** Every non-legacy schedule satisfies `openScanTime <= arrivalStartTime <= lateCutoff < closeScanTime <= 23:59`, with `0 <= lateToleranceMinutes <= 240`.
- **`BR-JAM-03` (Present vs Late boundary):** An arrival whose minute is `<= lateCutoff` (e.g., `07:00:59` when `lateCutoff` is `07:00`) is `present` (`Hadir`). Starting at the next minute (`07:01:00`) is `late` (`Terlambat`), preserving `D-23`.
- **`BR-JAM-04` (Scan window enforcement):** Non-legacy schedules accept QR scans only when `openScanTime <= scanTime < closeScanTime` on an effective school day for that student. Legacy schedules skip open/close rejection.
- **`BR-JAM-05` (Automatic session close):** The arrival session closes automatically at `closeScanTime` with no manual close button. Unrecorded eligible students evaluate to `absent` (`auto_alfa`). Late students arriving after close are entered manually (`BR-KOR-02`).
- **`BR-JAM-06` (Today's hours override):** `admin` and `duty_teacher` may save or revert `todayScheduleOverrides/{today}` with a mandatory reason (`5–255` chars; non-today returns `403` for `duty_teacher` and `422` for `admin`). Saving or reverting recalculates only today's `present`/`late` `qr_scan`/`manual` entries (preserving corrections and leaves), invalidates `attendanceSummaries/{today}`, and writes `activityLogs`.
- **`BR-JAM-07` (Server authority):** Offline scanners compute immediate visual status from the cached schedule and clock offset, but the Worker recomputes authoritative status from the current server schedule on sync.

## Scanner rejection messages (plain Indonesian, `D-41`)

- Before `openScanTime`: `"Scan masuk dibuka pukul [HH.MM]."`
- At or after `closeScanTime`: `"Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba."`
- Non-school day: `"Hari ini bukan hari sekolah."`
- Grade or class holiday: `"[Nama libur] untuk [cakupan] hari ini."`
- Unknown NISN: `"NISN tidak terdaftar. Periksa kartu atau hubungi TU."`
- Already recorded: `"Sudah tercatat masuk pukul [HH.MM]."`
