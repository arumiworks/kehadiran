# Feature plans

The user asked on 27 December 2026 for the full planning set before any code, then a build in stages (D-73). Stages 1, 2 (ABS-24), 3, 4, and 6 shipped together in one PR (D-81); their rules now live in the [attendance design](../rancangan.md).

## Stages

Each stage is usable on its own. ABS-23, ABS-24, ABS-26, ABS-27, and ABS-29 shipped together per D-81.

| Stage | Task   | Plan                                          | Status | Staff notice                                                                    | Needs first   |
| ----- | ------ | --------------------------------------------- | ------ | ------------------------------------------------------------------------------- | ------------- |
| 1     | ABS-23 | [School calendar](school-calendar.md)         | Done   | Days off are filled in, and no student looks missing on them                    | -             |
| 2     | ABS-24 | [Emblem and covers](emblem-and-covers.md)     | Done   | The emblem has no black square                                                  | -             |
| 2     | ABS-25 | [Emblem and covers](emblem-and-covers.md)     | Open   | Release covers and the share image show the Carbon look                         | W-10          |
| 3     | ABS-26 | [Row numbers](row-numbers.md)                 | Done   | Tables, Excel, and PDF have a "No." column                                      | -             |
| 4     | ABS-27 | [Faster scanning](scan.md), part A            | Done   | A result appears sooner, with the same rules                                    | -             |
| 5     | ABS-28 | [Faster scanning](scan.md), part B            | Open   | The result appears at once, also when the internet drops                        | -             |
| 6     | ABS-29 | [Bulk student photos](student-photos.md)      | Done   | A folder of photos named by NISN lands on the right students                    | -             |
| 7     | ABS-30 | [Dashboard](dashboard.md)                     | Open   | Home shows charts for the day and the last 30 school days                       | -             |
| 8     | ABS-31 | [Recap flyer](flyer.md)                       | Open   | The flyer is cleaner and leads with one number                                  | Layout choice |
| -     | ABS-32 | [Students who did not arrive](not-arrived.md) | Open   | A homeroom teacher can record Izin, Sakit, or Alfa for a student with no record | W-09          |

## Rules for every stage

- Use fictional data only. Do not touch or restore live school data (D-65, D-72).
- One record per student per day stays (D-01). The Worker stays the only path to Firestore.
- Roles stay as in D-47 and D-48, unless the plan names a decision that changes one.
- Staff copy follows `bahasa-indonesia-plain`. Screens follow `DESIGN.md`, then `deslop-ui`.
- A change to a stored document must still read old documents and old backups. Test a restore from a snapshot made before the change.
- Run `pnpm verify`. Merge only on the user's word, because a merge deploys to the school.

## Questions for the user

Open questions W-09 and W-10 are in [decisions](../../agent/DECISIONS.md) under "Open interview" (W-11 is closed in D-81). Only the stages named in the table wait for them.
