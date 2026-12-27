# Feature plans

The user asked on 27 December 2026 for the full planning set before any code, then a build in stages (D-73). These files are that set. Nothing here is built yet. The [attendance design](../rancangan.md) describes the app as it is today. When a stage ships, move its rules into that file and mark the stage done here.

## Stages

Each stage is one task and at least one pull request. A stage is usable on its own.

| Stage | Task   | Plan                                          | Staff notice                                                                    | Needs first    |
| ----- | ------ | --------------------------------------------- | ------------------------------------------------------------------------------- | -------------- |
| 1     | ABS-23 | [School calendar](school-calendar.md)         | Days off are filled in, and no student looks missing on them                    | -              |
| 2     | ABS-24 | [Emblem and covers](emblem-and-covers.md)     | The emblem has no black square                                                  | -              |
| 2     | ABS-25 | [Emblem and covers](emblem-and-covers.md)     | Release covers and the share image show the Carbon look                         | ABS-24, W-10   |
| 3     | ABS-26 | [Row numbers](row-numbers.md)                 | Tables, Excel, and PDF have a "No." column                                      | -              |
| 4     | ABS-27 | [Faster scanning](scan.md), part A            | A result appears sooner, with the same rules                                    | -              |
| 5     | ABS-28 | [Faster scanning](scan.md), part B            | The result appears at once, also when the internet drops                        | ABS-23, ABS-27 |
| 6     | ABS-29 | [Bulk student photos](student-photos.md)      | A folder of photos named by NISN lands on the right students                    | -              |
| 7     | ABS-30 | [Dashboard](dashboard.md)                     | Home shows charts for the day and the last 30 school days                       | ABS-23, ABS-27 |
| 8     | ABS-31 | [Recap flyer](flyer.md)                       | The flyer is cleaner and leads with one number                                  | ABS-23, ABS-24 |
| -     | ABS-32 | [Students who did not arrive](not-arrived.md) | A homeroom teacher can record Izin, Sakit, or Alfa for a student with no record | W-09           |

Stage 1 goes first. By the Jawa Tengah calendar the semester break runs from 21 December 2026 to 2 January 2027, and 5 January 2027 is a national holiday. For each of these days that Admin has not entered by hand, the recap counts every student under "Belum ada catatan".

## Rules for every stage

- Use fictional data only. Do not touch or restore live school data (D-65, D-72).
- One record per student per day stays (D-01). The Worker stays the only path to Firestore.
- Roles stay as in D-47 and D-48, unless the plan names a decision that changes one.
- Staff copy follows `bahasa-indonesia-plain`. Screens follow `DESIGN.md`, then `deslop-ui`.
- A change to a stored document must still read old documents and old backups. Test a restore from a snapshot made before the change.
- Run `pnpm verify`. Merge only on the user's word, because a merge deploys to the school.

## Questions for the user

They are in [decisions](../../agent/DECISIONS.md) under "Open interview", W-09 to W-11. Only the stages named in the table wait for them.
