# Plan: school calendar (ABS-23)

National holidays and joint leave come from `arumiworks/kalender`. Admin adds the school's own days off. On a closed day no student is Alfa and no student is "Belum ada catatan" (D-74).

## Today

- Admin adds one date at a time under Administrasi, Pengaturan. There is no range, kind, or import.
- A scan or manual entry on a holiday or a non-effective weekday is refused (422). This stays.
- The app never sets Alfa by itself. A student without a record is "Belum ada catatan" (D-49).
- The recap skips a closed day only when it has no record at all. One stray record makes every other student count as "Belum ada catatan" for that day.
- The daily list does not look at the calendar. On a holiday it shows every student as "Belum ada catatan".
- A recap range that reaches past today counts future days as "Belum ada catatan".

## What the source has

Checked at commit `9cdb9ab` of `arumiworks/kalender`:

- `data/holidays.json`: national holidays and joint leave for 2026 and 2027, from the SKB of three ministers.
- `data/regional.json`: no extra local day for Kabupaten Kudus (33.19). No Kudus circular was found by that project.
- `data/school.json`: the Jawa Tengah 2026/2027 school calendar with semester breaks, for five and six school days. It binds SMA, SMK, and SLB. For an SMP it is a reference only, so its breaks are suggestions that Admin confirms.
- Some 2027 Ramadan and Idul Fitri dates are marked as estimates.

## How the data gets here

Keep a copy in this repository: `src/shared/calendar/kalender.json`, written by `pnpm calendar:pull` from a named commit of the public repository, with the commit and date inside the file. A test checks its shape. The app then offers those days to Admin.

Why a copy and not a live call: scanning must not depend on another site, no address or secret is needed, and tests use the same file. The national list changes about once a year. A live link can come later without changing the stored days.

`calendar:pull` keeps only what the school needs: national rows, local rows for 33 and 33.19, and breaks for province 33.

## Data

`schoolDays/{date}` stays one document per date. New fields are optional, so old documents and backups still load.

| Field     | Values                                               | Old documents |
| --------- | ---------------------------------------------------- | ------------- |
| `type`    | `holiday` closes the day, `open` forces a school day | `holiday`     |
| `kind`    | `national`, `joint_leave`, `regional`, `school`      | `school`      |
| `source`  | `kalender` or `manual`                               | `manual`      |
| `groupId` | Same value for every date of one range               | none          |

`open` serves two cases: the school works on a joint-leave day, or it holds a school day on a Sunday. An imported day that Admin opened or renamed is never overwritten by a later import.

One shared function decides the day: `open` wins, then `holiday`, then the effective weekdays. Scan, daily list, recap, dashboard, and flyer all call it.

## Screens

A new side-menu item for Admin, "Kalender sekolah". The holiday section leaves Pengaturan. The effective weekdays stay there.

- A list by month for the active school year: date, name, and kind in plain words (Libur nasional, Cuti bersama, Libur daerah, Libur sekolah). A filter for kind.
- "Tambah hari libur": first date, last date, and name. One date is a range of one.
- "Ambil libur nasional": shows what would be added, what is already there, and what Admin changed. Nothing is saved before Admin confirms. Suggested school breaks are listed apart and are not ticked.
- "Tetap masuk" on a day marks it open. Deleting a range asks once and names the number of days.
- Adding a day off that already has attendance records says how many records exist. The records stay.

Joint leave is ticked by default. Admin can untick a date.

## What other screens show

| Screen        | On a closed day                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------- |
| Pindai QR     | As today: closed, with the name of the day                                                     |
| Absensi kelas | "Hari libur: {nama}". No student rows, except real records                                     |
| Rekap         | The day is left out of the counts. Real records still count, and nobody is "Belum ada catatan" |
| Excel, PDF    | Same numbers as the recap, plus a line with the days off in the period                         |

Days after today are left out of every count.

## API

| Route                              | Change                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/admin/holidays`          | Adds `kind`, `source`, `type`, `groupId`, and a school-year filter       |
| `POST /api/admin/holidays`         | Accepts a range of up to 62 days                                         |
| `POST /api/admin/holidays/import`  | `preview: true` returns the difference. Otherwise saves the chosen dates |
| `DELETE /api/admin/holidays/:date` | Stays. A query can delete the whole group                                |
| `GET /api/attendance`              | Adds the day status                                                      |
| `GET /api/reports/attendance`      | Adds the closed days in the period                                       |

Load the school days of a period with one query instead of one read per date.

## Tests

- Old document without `kind` still closes the day. An old backup restores.
- Import twice adds nothing. An opened or renamed day survives an import.
- Recap on a closed day with one stray record: that record counts, nobody is "Belum ada catatan".
- Daily list on a holiday, on a Sunday, and on a Sunday marked open.
- A range that crosses a month and one that ends in the future.

Done when Admin can fill the 2026/2027 year in one visit, and a recap for 21 December 2026 to 5 January 2027 shows no missing student.

## Not in this stage

Days off for one class or one grade only, and activities that are not days off.
